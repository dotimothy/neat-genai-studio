"""Kokoro (MLA text-to-speech): the client, the worker protocol, the vendored
engine's own logic, the router and the installer.

No board, network, PyNeat or PyTorch: the worker tests run the real client and
the real worker process around a stand-in engine that returns silence.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import stat
import subprocess
import sys
import tempfile
import textwrap
import types
import unittest
import wave
from pathlib import Path
from unittest import mock

import kokoro_tts
from audio_api import AudioApiError, build_voices_listing, speech_model

EXAMPLE = Path(__file__).resolve().parents[2]
UI = EXAMPLE / "src" / "python" / "ui"
PACKAGE = UI / "kokoro_sima"
ASSETS = json.loads((PACKAGE / "model_assets.json").read_text(encoding="utf-8"))

# Runs kokoro_worker.main() around an engine that speaks 0.01 s per character.
FAKE_WORKER = """
import os, sys
sys.path.insert(0, {ui!r})
import numpy as np
import kokoro_worker
from kokoro_sima.errors import NoSpeech, SentenceTooLong

class Engine:
    sample_rate = 24000
    g2p = {{"a": None, "b": None, "j": None}}
    language_errors = {{"z": "ImportError: jieba"}}
    def synthesize(self, text, *, voice, speed=1.0):
        print("noise on stdout must not reach the protocol")
        os.write(1, b"nor from native code")
        if "crash" in text and not os.path.exists({flag!r}):
            open({flag!r}, "w").close()
            raise RuntimeError("accelerator_execution_failed")
        if "badvalue" in text:
            raise ValueError("nonfinite")
        if text.startswith("7"):
            raise NoSpeech("nothing to say")
        if len(text) > 20:
            raise SentenceTooLong(text)
        return np.zeros(240 * len(text), dtype=np.float32)
    def close(self):
        open({flag!r} + ".closed", "w").close()

kokoro_worker.load_engine = Engine
kokoro_worker.main()
"""


def _function(name, script="setup.sh"):
    lines = (EXAMPLE / script).read_text(encoding="utf-8").splitlines()
    start = lines.index(f"{name}() {{")
    end = next(i for i in range(start + 1, len(lines)) if lines[i] == "}")
    return "\n".join(lines[start:end + 1])


def _seconds(buffer):
    with wave.open(buffer, "rb") as wav_file:
        return wav_file.getnframes() / wav_file.getframerate()


class TextTests(unittest.TestCase):
    def test_sentences(self):
        split = kokoro_tts.split_sentences
        self.assertEqual(split("Dr. Smith paid $3.50 to J. R. Hall. \"Really?\" Yes!"),
                         ["Dr. Smith paid $3.50 to J. R. Hall.", '"Really?"', "Yes!"])
        self.assertEqual(split("これは文です。次です！"), ["これは文です。", "次です！"])
        self.assertEqual(split("no  end\nmark"), ["no end mark"])
        for blank in ("", None, " \n", "... !!! —"):
            self.assertEqual(split(blank), [])

    def test_halves_prefer_clause_marks_then_spaces_and_lose_nothing(self):
        self.assertEqual(kokoro_tts.halves("one two three, four five six"), ("one two three,", "four five six"))
        self.assertEqual(kokoro_tts.halves("a, bcd efg hij klm nop"), ("a, bcd efg", "hij klm nop"))
        self.assertEqual(kokoro_tts.halves("abcdefgh"), ("abcd", "efgh"))
        self.assertIsNone(kokoro_tts.halves("a"))

    def test_a_long_text_is_halved_until_it_fits(self):
        def speak(text):
            if len(text) > 12:
                raise OverflowError
            return text
        for text in ("one two three four five six seven", "x" * 4096):
            pieces = list(kokoro_tts.synthesize_fitting(speak, text, OverflowError))
            self.assertEqual("".join(pieces).replace(" ", ""), text.replace(" ", ""))
        with self.assertRaises(OverflowError):
            list(kokoro_tts.synthesize_fitting(lambda t: speak("x" * 99), "hi there", OverflowError))


class VoiceTests(unittest.TestCase):
    def test_every_language_has_a_default_among_the_downloaded_voices(self):
        self.assertEqual(len(kokoro_tts.VOICES), 54)
        self.assertEqual(set(kokoro_tts.DEFAULT_VOICES), kokoro_tts.LANGUAGES)
        for language, voice in kokoro_tts.DEFAULT_VOICES.items():
            self.assertIn(voice, kokoro_tts.VOICES)
            self.assertEqual(kokoro_tts.voice_language(voice), language)
        self.assertEqual(kokoro_tts.voice_label("bf_emma"), "Emma (British female)")
        self.assertEqual(kokoro_tts.voice_label("jm_kumo"), "Kumo (male)")

    def test_speech_api_names(self):
        self.assertEqual(speech_model("Kokoro"), "kokoro")
        with self.assertRaisesRegex(AudioApiError, "kokoro"):
            speech_model("kokoroo")
        listing = build_voices_listing([{"key": "kokoro", "label": "Kokoro", "loaded": False}],
                                       kokoro={"languages": ["en"], "voices": [{"id": "af_heart"}]})
        self.assertEqual(listing["engines"][0]["voices"], [{"id": "af_heart"}])


class VendoredPackageTests(unittest.TestCase):
    def test_headers_and_docs_name_the_pinned_revision(self):
        for name in ("albert_inputs", "cpu_optimizations", "engine", "neat_backend",
                     "pipeline", "streaming_istft", "text"):
            head = (PACKAGE / f"{name}.py").read_text(encoding="utf-8")[:500]
            self.assertIn(ASSETS["revision"], head, name)
            self.assertIn("Local changes:", head, name)
        for doc in (PACKAGE / "README.md", EXAMPLE / "THIRD_PARTY_TTS_MODELS.md"):
            self.assertIn(ASSETS["revision"], doc.read_text(encoding="utf-8"), doc)

    def test_every_model_file_has_a_checksum(self):
        for name in ("models/vocab.json", "models/onnx/prosody.onnx",
                     "models/compiled/kokoro_albert_s480_l12_mpk.tar.gz",
                     "models/compiled/kokoro_decoder_t480_bf16_mpk.tar.gz"):
            self.assertIn(name, ASSETS["files"])
        for name, digest in ASSETS["files"].items():
            self.assertRegex(digest, r"^[0-9a-f]{64}$", name)

    def test_warmup_covers_every_voice(self):
        import kokoro_worker
        self.assertEqual(set(kokoro_worker.WARMUP), {v[0] for v in kokoro_tts.VOICES})
        for tag, (voice, _) in kokoro_worker.WARMUP.items():
            self.assertTrue(voice.startswith(tag) and voice in kokoro_tts.VOICES)


class EngineTests(unittest.TestCase):
    """kokoro_sima.engine with the phonemizers, PyTorch and the MLA replaced."""

    def setUp(self):
        import numpy as np
        self.np = np
        self.calls, self.closed = [], []
        test = self

        class Backend:
            def __init__(self, root, threads):
                test.calls.append("backend")

            def close(self):
                test.closed.append(True)

        def create_g2p(tag):
            if tag == "z":
                raise ImportError("jieba")
            test.calls.append(f"g2p {tag}")
            return lambda text: (text, None)

        def synthesize(backend, ids, style, speed, seed):
            test.calls.append(ids.tolist())
            return np.zeros(3, dtype=np.float32), {}

        import kokoro_sima
        torch = types.SimpleNamespace(set_num_threads=lambda n: None, set_num_interop_threads=lambda n: None)
        fakes = {
            "torch": torch,
            "kokoro_sima.text": types.SimpleNamespace(create_g2p=create_g2p),
            "kokoro_sima.neat_backend": types.SimpleNamespace(ModalixBackend=Backend),
            "kokoro_sima.pipeline": types.SimpleNamespace(synthesize=synthesize),
        }
        patcher = mock.patch.dict(sys.modules, fakes)
        patcher.start()
        self.addCleanup(patcher.stop)
        sys.modules.pop("kokoro_sima.engine", None)
        self.addCleanup(lambda: [vars(kokoro_sima).pop(n, None) for n in ("engine", "pipeline")])
        mock.patch.object(kokoro_sima, "pipeline", fakes["kokoro_sima.pipeline"], create=True).start()
        self.addCleanup(mock.patch.stopall)
        from kokoro_sima.engine import Kokoro
        self.Kokoro = Kokoro
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.models = Path(tmp.name)
        (self.models / "voices").mkdir()
        (self.models / "vocab.json").write_text(json.dumps({"h": 5, "i": 6}))
        for voice in ("af_heart", "ef_dora"):
            np.save(self.models / "voices" / f"{voice}.npy", np.zeros((510, 1, 256), dtype=np.float32))

    def _engine(self):
        return self.Kokoro(self.models, {"a": ("af_heart", "hi"), "e": ("ef_dora", "i"), "z": ("zf_xiaobei", "x")})

    def test_text_frontends_load_before_the_neat_backend(self):
        engine = self._engine()
        self.assertEqual(self.calls, ["g2p a", "g2p e", "backend", [[0, 5, 6, 0]]])   # then the warm-up
        self.assertEqual(sorted(engine.g2p), ["a", "e"])
        self.assertIn("jieba", engine.language_errors["z"])
        with self.assertRaisesRegex(ValueError, "jieba"):
            engine.synthesize("x", voice="zf_xiaobei")
        engine.close()
        engine.close()
        self.assertEqual(self.closed, [True])

    def test_limits_are_reported_by_type(self):
        from kokoro_sima.errors import NoSpeech, SentenceTooLong
        engine = self._engine()
        engine.synthesize("h" * 478, voice="af_heart")
        with self.assertRaises(SentenceTooLong):
            engine.synthesize("h" * 479, voice="af_heart")
        with self.assertRaises(SentenceTooLong):              # past the voice's style table
            engine.synthesize("h" + "?" * 600, voice="af_heart")
        with self.assertRaises(NoSpeech):
            engine.synthesize("???", voice="af_heart")


class WorkerProcessTests(unittest.TestCase):
    """The real client and worker over real pipes."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.flag = root / "crashed"
        script = root / "worker.py"
        script.write_text(FAKE_WORKER.format(ui=str(UI), flag=str(self.flag)), encoding="utf-8")
        python = root / "python"      # ignores the script path the client passes
        python.write_text(f'#!/bin/sh\nexec "{sys.executable}" -B "{script}" 2>/dev/null\n')
        python.chmod(python.stat().st_mode | stat.S_IXUSR)
        patcher = mock.patch.dict(os.environ, {"KOKORO_PYTHON": str(python)})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(kokoro_tts.shutdown_worker)
        self.tts = kokoro_tts.KokoroTTS(voices={"en": "bf_emma"})

    def test_load_reports_languages_and_voice_choice(self):
        self.assertEqual(self.tts.languages, {"en", "ja"})
        self.assertEqual(self.tts.voice_for("en"), "bf_emma")
        self.assertEqual(self.tts.voice_for("ja"), "jf_alpha")
        self.assertIsNone(self.tts.voice_for("zh"))
        self.assertTrue(self.tts.set_voice("jm_kumo"))
        self.assertEqual((self.tts.voice_for("ja"), self.tts.voice_for("en")), ("jm_kumo", "bf_emma"))
        self.assertFalse(self.tts.set_voice("zf_xiaobei"))
        self.assertEqual([self.tts.clamp_speed(s) for s in (0.1, 1.2, 9, "x")], [0.5, 1.2, 2.0, 1.0])

    def test_one_wav_per_sentence_and_joined_audio(self):
        chunks = list(self.tts.synthesize_stream("First one. Second!", language="en"))
        self.assertEqual([round(_seconds(c), 2) for c in chunks], [0.10, 0.07])
        self.assertAlmostEqual(_seconds(self.tts.synthesize("First one. Second!")), 0.17)
        self.assertEqual(self.tts.synthesize("...").getvalue(), b"")

    def test_long_and_unspeakable_sentences(self):
        text = "A sentence that is longer than twenty. 77! End."
        chunks = list(self.tts.synthesize_stream(text))
        self.assertGreater(len(chunks), 2)                    # split; "77!" skipped
        self.assertAlmostEqual(_seconds(chunks[-1]), 0.04)

    def test_errors_keep_the_worker_and_crashes_respawn_it(self):
        pid = kokoro_tts._worker.pid
        with self.assertRaisesRegex(RuntimeError, "nonfinite"):
            self.tts.synthesize("badvalue.")
        self.assertAlmostEqual(_seconds(self.tts.synthesize("Fine.")), 0.05)
        self.assertEqual(kokoro_tts._worker.pid, pid)
        self.assertAlmostEqual(_seconds(self.tts.synthesize("crash.")), 0.06)   # retried once
        self.assertNotEqual(kokoro_tts._worker.pid, pid)

    def test_leaving_a_reply_early_keeps_the_pipe_clean(self):
        pid = kokoro_tts._worker.pid
        stream = self.tts.synthesize_stream("One. Two. Three.")
        next(stream)
        stream.close()
        self.assertAlmostEqual(_seconds(self.tts.synthesize("Four.")), 0.05)
        self.assertEqual(kokoro_tts._worker.pid, pid)

    def test_termination_closes_the_engine(self):
        proc = kokoro_tts._worker
        kokoro_tts.terminate_worker()
        self.assertIsNotNone(proc.poll())
        self.assertTrue(Path(str(self.flag) + ".closed").exists())


class DiscoveryTests(unittest.TestCase):
    def test_available_needs_the_venv_and_every_model_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with mock.patch.dict(os.environ, {"KOKORO_VENV": str(root / "venv"), "KOKORO_MODELS_ROOT": tmp}):
                os.environ.pop("KOKORO_PYTHON", None)
                for name in ASSETS["files"]:
                    (root / name).parent.mkdir(parents=True, exist_ok=True)
                    (root / name).touch()
                self.assertFalse(kokoro_tts.available())
                (root / "venv/bin").mkdir(parents=True)
                (root / "venv/bin/python").touch()
                self.assertTrue(kokoro_tts.available())
                (root / "models/vocab.json").unlink()
                self.assertFalse(kokoro_tts.available())
        self.assertTrue((kokoro_tts.DEFAULT_VENV.parent / "setup.sh").is_file())

    def test_paths_persist_in_the_config(self):
        from shared.config import load_ui_config
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp) / "c.yaml"
            config.write_text("app:\n  tts:\n    kokoro:\n      models_root: /m\n      venv: /v\n")
            cfg = load_ui_config(config, Path(tmp))
            self.assertEqual((cfg.kokoro.models_root, cfg.kokoro.venv), ("/m", "/v"))
            for python in (sys.executable, "/nonexistent"):     # the loader, then the awk fallback
                out = subprocess.run(
                    ["bash", "-c", 'source "$1"; [[ -x "$STUDIO_CONFIG_PYTHON" ]] || _studio_config_python() { return 1; }; '
                     'kokoro_config_value "$2" models_root; kokoro_config_value "$2" venv',
                     "_", str(EXAMPLE / "src/common/config_value.sh"), str(config)],
                    env={**os.environ, "STUDIO_CONFIG_PYTHON": python}, capture_output=True, text=True, check=True)
                self.assertEqual(out.stdout.split(), ["/m", "/v"], python)
            config.write_text("app:\n  web:\n    port: 5000\n")
            self.assertEqual(load_ui_config(config, Path(tmp)).kokoro.models_root, "")


class InstallerTests(unittest.TestCase):
    QUIET = 'section() { :; }; info() { :; }; step() { :; }; ok() { echo "OK $*"; }; warn() { echo "WARN $*"; }\n'

    def _bash(self, script, **env):
        return subprocess.run(["bash", "-euo", "pipefail", "-c", self.QUIET + script], capture_output=True, text=True,
                              env={**os.environ, "C_DIM": "", "C_RESET": "", **env})

    def test_an_older_neat_library_skips_the_install(self):
        script = "\n".join(['_installed_pyneat_version() { echo "$VERSION"; }', "_kokoro_runtime_ok() { return 1; }",
                            "_kokoro_venv() { echo BUILD; return 1; }", _function("install_kokoro"), "install_kokoro"])
        for version, builds in (("0.6.0", False), ("0.5.12", False), ("0.6.1", True), ("0.10.0", True), ("", True)):
            out = self._bash(script, VERSION=version, KOKORO_MIN_PYNEAT="0.6.1")
            self.assertEqual(out.returncode, 0, out.stderr)
            self.assertEqual("BUILD" in out.stdout, builds, version)
            self.assertEqual("WARN Kokoro needs Neat Library 0.6.1" in out.stdout, not builds, version)

    def test_install_is_opt_in_and_kept_once_present(self):
        script = "kokoro_config_value() { :; }\n" + _function("resolve_kokoro_paths") + \
                 '\nresolve_kokoro_paths; echo "$INSTALL_KOKORO $KOKORO_VENV $KOKORO_MODELS_ROOT"'
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(INSTALL_KOKORO="", KOKORO_VENV="", KOKORO_MODELS_ROOT="", CONFIG_PATH="/none",
                       KOKORO_DEFAULT_VENV=tmp, KOKORO_DEFAULT_MODELS_ROOT="/models")
            self.assertEqual(self._bash(script, **env).stdout, f"0 {tmp} /models\n")
            (Path(tmp) / "bin").mkdir()
            (Path(tmp) / "bin/python").symlink_to(sys.executable)
            self.assertEqual(self._bash(script, **env).stdout, f"1 {tmp} /models\n")
            self.assertEqual(self._bash(script, **{**env, "INSTALL_KOKORO": "0"}).stdout, f"0 {tmp} /models\n")

    def test_only_missing_or_damaged_models_are_downloaded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pins = root / "app/src/python/ui/kokoro_sima/model_assets.json"
            pins.parent.mkdir(parents=True)
            names = ["models/a.bin", "models/voices/b.npy"]
            pins.write_text(json.dumps({"repo": "org/kokoro", "revision": "f" * 40, "files": {
                n: hashlib.sha256(n.encode()).hexdigest() for n in names}}))
            script = "\n".join([
                # hf_download <hf> <repo> <files…> --revision <r> --local-dir <dir>
                textwrap.dedent('''\
                    hf_download() {
                      echo "$*" >> "$CALLS"; shift 2
                      while [[ "$1" != --revision ]]; do
                        mkdir -p "$(dirname "$KOKORO_MODELS_ROOT/$1")"; printf '%s' "${BYTES:-$1}" > "$KOKORO_MODELS_ROOT/$1"; shift
                      done
                    }'''),
                _function("_kokoro_bad_files"), _function("_kokoro_models"),
                "if _kokoro_models; then echo DONE; else echo FAILED; fi"])
            calls = root / "calls"
            calls.touch()
            env = dict(EXAMPLE_DIR=str(root / "app"), KOKORO_MODELS_ROOT=str(root / "store"),
                       KOKORO_VENV="/venv", CALLS=str(calls))
            self.assertIn("DONE", self._bash(script, **env).stdout)
            self.assertIn("DONE", self._bash(script, **env).stdout)
            self.assertEqual(calls.read_text().splitlines(), [
                f"/venv/bin/hf org/kokoro {' '.join(names)} --revision {'f' * 40} --local-dir {root / 'store'}"])
            (root / "store" / names[1]).write_text("truncated")
            self.assertIn("DONE", self._bash(script, **env).stdout)
            self.assertIn(f"org/kokoro {names[1]} --revision", calls.read_text().splitlines()[1])
            (root / "store" / names[0]).unlink()
            out = self._bash(script, **env, BYTES="wrong").stdout
            self.assertIn("WARN Checksum mismatch after download: models/a.bin", out)
            self.assertIn("FAILED", out)

    def test_the_pyneat_link_helper_accepts_the_kokoro_venv(self):
        self.assertIn('_link_installed_pyneat "${KOKORO_VENV}" _kokoro_runtime_ok', _function("_kokoro_venv"))
        self.assertIn('"${2:-_supertonic_runtime_ok}"', _function("_link_installed_pyneat"))


try:
    import flask_app
except ImportError:            # the UI's dependencies are not in every test environment
    flask_app = None


@unittest.skipIf(flask_app is None, "the Studio UI dependencies are not installed")
class RouterTests(unittest.TestCase):
    def setUp(self):
        class Engine:
            def __init__(self, languages):
                self.languages = set(languages)

            def supports(self, language):
                return language in self.languages

        class Kokoro(Engine):
            voices = tuple(v for v in kokoro_tts.VOICES if v[0] != "z")
            speed = 1.0
            set_voice = kokoro_tts.KokoroTTS.set_voice
            voice_for = kokoro_tts.KokoroTTS.voice_for
            clamp_speed = kokoro_tts.KokoroTTS.clamp_speed

            def __init__(self, voices=None):
                super().__init__(kokoro_tts.LANGUAGES - {"zh"})
                self.selected = dict(voices)
                self.spoken = []

            def set_utterance_speed(self, speed):
                self.speed = speed

            def synthesize(self, text, language=None, voice=None, speed=None):
                self.spoken.append((language, voice, speed))
                out = io.BytesIO()
                with wave.open(out, "wb") as w:
                    w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(b"\0" * 480)
                return out

        control = flask_app.TalkController.__new__(flask_app.TalkController)
        control.pipers, control.pp, control.pp_current = {}, None, None
        control.st = Engine({"en", "de", "ja"})
        control.prefer_supertonic, control.prefer_piper_plus = True, False
        control.kk, control.prefer_kokoro = None, False
        control.kk_lock = flask_app.threading.Lock()
        control.kk_selected = dict(kokoro_tts.DEFAULT_VOICES)
        control.browser_tts, control.utterance_speed = False, 1.0
        control._installed_pipers = lambda language=None: []
        control._installed_piper_plus = lambda language=None: []
        self.control = control
        self.available = mock.patch.object(kokoro_tts, "available", return_value=True)
        self.available.start()
        self.addCleanup(mock.patch.stopall)
        mock.patch.object(kokoro_tts, "KokoroTTS", Kokoro).start()

    def _keys(self, language=None):
        return [e["key"] for e in self.control.voice_engine(language)["engines"]]

    def test_kokoro_loads_only_when_chosen_and_supertonic_covers_the_rest(self):
        c = self.control
        self.assertEqual(self._keys("en"), ["supertonic", "kokoro", "browser"])
        self.assertEqual(self._keys("de"), ["supertonic", "browser"])
        self.assertIsNone(c.kk)
        self.assertIs(c._get_piper("en")[1], c.st)
        self.assertTrue(c.set_voice_engine("kokoro"))
        self.assertIs(c._get_piper("en")[1], c.kk)
        self.assertIs(c._get_piper("de")[1], c.st)
        self.assertEqual(c.voice_engine("en")["current"], "kokoro")
        self.assertEqual(c.voice_engine("de")["current"], "supertonic")
        self.assertIs(c._get_piper("hi")[1], c.kk)
        self.assertTrue(c.set_voice_engine("supertonic"))
        self.assertIs(c._get_piper("en")[1], c.st)

    def test_languages_only_kokoro_speaks_are_spoken(self):
        c = self.control
        c.st = None
        self.assertEqual(c._spoken_languages(["en", "de"])[:2], ["en", "de"])
        self.assertIn("hi", c._spoken_languages(["en", "de"]))
        self.assertIsNone(c.kk)
        with mock.patch.object(kokoro_tts, "available", return_value=False):
            self.assertEqual(c._spoken_languages(["en", "de"]), ["en", "de"])

    def test_kokoro_alone_loads_for_the_first_reply(self):
        c = self.control
        c.st = None
        self.assertEqual(c._get_piper("en"), (None, None))       # looking does not load it
        self.assertEqual(c._get_piper("en", load=True), ("en", c.kk))
        self.assertIsNotNone(c.kk)

    def test_not_installed_and_failed_loads(self):
        with mock.patch.object(kokoro_tts, "available", return_value=False):
            self.assertEqual(self._keys("en"), ["supertonic", "browser"])
            self.assertFalse(self.control.set_voice_engine("kokoro"))
            with self.assertRaises(self.control.EngineUnavailable) as ctx:
                self.control.engine_for_request("kokoro", "en")
            self.assertEqual(ctx.exception.reason, "not-installed")
        with mock.patch.object(kokoro_tts, "KokoroTTS", side_effect=RuntimeError("MLA is full")), \
             mock.patch.object(kokoro_tts, "shutdown_worker") as shutdown, self.assertLogs(level="WARNING"):
            with self.assertRaises(self.control.EngineUnavailable) as ctx:
                self.control.engine_for_request("kokoro", "en")
            self.assertIn(ctx.exception.reason, self.control.ENGINE_REFUSALS)
            self.assertEqual(ctx.exception.reason, "load-failed")
            shutdown.assert_called_once()
        self.assertIs(self.control.engine_for_request("kokoro", "en")[1], self.control.kk)   # retried
        with self.assertRaises(self.control.EngineUnavailable) as ctx:
            self.control.engine_for_request("kokoro", "de")
        self.assertEqual(ctx.exception.reason, "no-voice")

    def test_voice_choice_is_per_language_and_survives_the_load(self):
        c = self.control
        self.assertTrue(c.set_kokoro_voice("BF_emma"))
        self.assertFalse(c.set_kokoro_voice("nobody"))
        self.assertEqual(c.kokoro_voices("en")["current"], "bf_emma")
        self.assertEqual(c.kokoro_voices("de"), {"voices": [], "current": None})
        c.set_voice_engine("kokoro")
        self.assertEqual(c._engine_voice(c.kk, "en"), "bf_emma")
        self.assertEqual({v["language"] for v in c.kokoro_voices("ja")["voices"]}, {"ja"})
        self.assertEqual(c.kokoro_voices("ja")["current"], "jf_alpha")

    def test_speech_requests(self):
        c = self.control
        result = c.tts_on_demand("Hello.", engine="kokoro", voice="am_puck", speed=3)
        self.assertEqual((result["engine"], result["voice"], result["speed"]), ("kokoro", "am_puck", 2.0))
        self.assertEqual(c.tts_on_demand("Bonjour.", language="fr", engine="kokoro")["voice"], "ff_siwis")
        self.assertEqual(c.kk.spoken, [("en", "am_puck", 3), ("fr", "ff_siwis", None)])
        with self.assertRaises(AudioApiError) as ctx:
            c.tts_on_demand("Hello.", engine="kokoro", voice="jf_alpha")
        self.assertEqual((ctx.exception.status, ctx.exception.param), (400, "voice"))


if __name__ == "__main__":
    unittest.main()
