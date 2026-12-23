"""The agent view: its page, its events and its sculpt fit together.

The view is browser code with no build step, so nothing else would notice a
renamed element id, an event nobody listens to, or a bust.json whose lips the
rig cannot find. The lip-sync itself is tested in tests/js (run here when Node
is installed).
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UI = ROOT / "src" / "python" / "ui"
PERSONA = UI / "static" / "persona"


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


class AgentPageTests(unittest.TestCase):
    def test_every_element_the_stage_uses_is_in_the_page(self):
        page = _read(UI / "templates" / "newui.html")
        ids = set(re.findall(r"\$\('([A-Za-z]+)'\)", _read(PERSONA / "stage.js")))
        self.assertGreater(len(ids), 8)
        missing = [i for i in sorted(ids) if f'id="{i}"' not in page]
        self.assertEqual(missing, [])

    def test_page_assets_exist_and_are_local(self):
        page = _read(UI / "templates" / "newui.html")
        for name in ("persona/stage.css", "persona/stage.js", "vendor/three/three.module.min.js"):
            self.assertIn(name, page)
            self.assertTrue((UI / "static" / name).is_file(), name)
        for script in ("stage.js", "persona.js", "lipsync.js", "livewords.js", "mic-tap.js",
                       "gestures.js", "arms.js", "space.js", "person.js", "looks.js"):
            self.assertNotRegex(_read(PERSONA / script), r"https?://", script)   # the Studio works offline

    def test_announced_events_and_listeners_match(self):
        announced = set(re.findall(r"announce\('([a-z]+)'", _read(UI / "static" / "newui.js")))
        heard = set(re.findall(r"\bon\('([a-z]+)'", _read(PERSONA / "stage.js")))
        self.assertEqual(announced, heard)


class BustTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bust = json.loads(_read(PERSONA / "bust.json"))
        cls.count = len(cls.bust["positions"]) // 3

    def test_geometry_is_consistent(self):
        b = self.bust
        self.assertEqual(len(b["positions"]) % 3, 0)
        self.assertEqual(len(b["tag"]), self.count)
        self.assertEqual(len(b["triangles"]), 3 * len(b["region"]))
        self.assertLess(max(b["triangles"]), self.count)
        self.assertGreaterEqual(min(b["triangles"]), 0)
        self.assertLess(self.count, 65536)          # the rig indexes with 16 bits

    def test_lips_and_lids_the_rig_moves_are_present(self):
        names = [self.bust["tags"][t] for t in self.bust["tag"]]
        for ring in ("in", "mid", "out"):
            self.assertEqual(names.count(f"lip:{ring}:c"), 2)
            self.assertEqual(names.count(f"lip:{ring}:u"), names.count(f"lip:{ring}:l"))
        self.assertEqual(names.count("eye:in:c"), 4)

    def test_mouth_and_eyes_are_open_holes(self):
        names = [self.bust["tags"][t] for t in self.bust["tag"]]
        tri = self.bust["triangles"]
        for i in range(0, len(tri), 3):
            tags = [names[v] for v in tri[i:i + 3]]
            for loop in ("lip:in", "eye:in"):
                self.assertFalse(all(t.startswith(loop) for t in tags), f"shard {i // 3} covers {loop}")


class PersonTests(BustTests):
    """The realistic character moves on the same rig, so the same rules hold."""

    @classmethod
    def setUpClass(cls):
        cls.bust = json.loads(_read(PERSONA / "person.json"))
        cls.count = len(cls.bust["positions"]) // 3

    def test_every_vertex_says_whether_it_is_hair(self):
        self.assertEqual(self.bust["style"], "person")
        self.assertEqual(len(self.bust["mask"]), self.count)


class CastTests(unittest.TestCase):
    """Every character on offer is complete: a sculpt on the rig, a look, a voice."""

    @classmethod
    def setUpClass(cls):
        stage = _read(PERSONA / "stage.js")
        block = stage[stage.index("const CHARACTERS = {"):]
        block = block[:block.index("\n};")]
        cls.cast = dict(re.findall(r"^  (\w+): \{.*?file: './(\w+\.json)'", block, re.M))

    def test_the_cast(self):
        self.assertEqual(list(self.cast), ["neat", "nova", "timothy", "tessa", "butler", "winifred", "hero"])

    def test_sculpts_fit_the_rig(self):
        loops = {f"{part}:{ring}:{side}" for part, rings in (("lip", ("in", "mid", "out")), ("eye", ("in", "out")))
                 for ring in rings for side in "ulc"}
        looks = _read(PERSONA / "looks.js")
        for name, file in self.cast.items():
            with self.subTest(character=name):
                bust = json.loads(_read(PERSONA / file))
                count = len(bust["positions"]) // 3
                self.assertEqual(len(bust["tag"]), count)
                self.assertLess(count, 65536)                      # indices are 16 bit
                self.assertLess(max(bust["triangles"]), count)
                self.assertEqual(len(bust["region"]) * 3, len(bust["triangles"]))
                self.assertLessEqual(loops, set(bust["tags"]))
                self.assertEqual((bust["mouth"], bust["eye"]), ({"y": -.565}, {"x": .278, "y": -.004}))
                if bust.get("style") == "person":
                    self.assertEqual(len(bust["mask"]), count)
                    self.assertIn(f"  {bust.get('look', 'person')}: look({{", looks)

    def test_the_polo_opens_in_a_v(self):
        for file in ("bust.json", "nova.json", "person.json", "tessa.json"):
            with self.subTest(sculpt=file):
                bust = json.loads(_read(PERSONA / file))
                collar = {v for t, r in enumerate(bust["region"]) if r == 7 for v in bust["triangles"][t * 3:t * 3 + 3]}
                points = [bust["positions"][v * 3:v * 3 + 3] for v in collar]
                # High behind the neck, down to a point in front.
                top = lambda side: max(y for x, y, z in points if abs(x) < 60 and (z + 200) * side > 0)
                self.assertGreater(top(-1) - top(1), 400)          # thousandths
        # The painted opening follows the sculpted fold.
        for script, sculptor in (("persona.js", "build_bust.mjs"), ("person.js", "build_person.mjs")):
            back, dip = re.search(r"belowNeckline\('\w+', (-[\d.]+), ([\d.]+)\)", _read(PERSONA / script)).groups()
            made = _read(ROOT / "scripts" / "persona" / sculptor)
            self.assertEqual([float(back), float(dip)], [float(x) for x in re.search(r"back: (-[\d.]+), dip: ([\d.]+)", made).groups()])

    def test_hands_rest_unless_asked_for(self):
        self.assertIn("hands.checked = localStorage.getItem(HANDS_KEY) === 'on'", _read(PERSONA / "stage.js"))
        self.assertIn("this.hands = false;", _read(PERSONA / "persona.js"))

    def test_the_language_is_asked_for_last(self):
        # The other way round, the butlers answered Japanese and Spanish in English.
        route = _read(UI / "flask_app.py")
        self.assertRegex(route, r"ask_for_language\(\s*ask_for_manner\(conversation_history, character\), answer_language\)")

    def test_every_character_knows_about_sima(self):
        import sys
        if str(UI) not in sys.path:
            sys.path.insert(0, str(UI))
        from characters import CHARACTERS, tell_about_sima
        self.assertIn("tell_about_sima(conversation_history, character)", _read(UI / "flask_app.py"))
        question = {"role": "user", "content": "What is Modalix?"}
        for character, about in CHARACTERS.items():
            with self.subTest(character=character):
                system, asked = tell_about_sima([question], character)
                self.assertEqual((system["role"], asked), ("system", question))
                self.assertIn(f"You are {about['name']},", system["content"])
                self.assertIn("50 TOPS", system["content"])
                self.assertLess(len(system["content"]), 2200)      # every reply reads it first
        # The prompt from Settings stays first, and the stored history is left alone.
        history = [{"role": "system", "content": "Be brief."}, question]
        self.assertTrue(tell_about_sima(history, "neat")[0]["content"].startswith("Be brief.\n\nYou are Neat"))
        self.assertEqual(history[0]["content"], "Be brief.")
        # Vision models take a list of parts.
        parts = [{"type": "text", "text": "Be brief."}]
        seen = {"role": "user", "content": [{"type": "text", "text": "What is this?"}]}
        self.assertEqual([p["type"] for p in tell_about_sima([seen], "neat")[0]["content"]], ["text"])
        self.assertEqual(len(tell_about_sima([{"role": "system", "content": parts}, seen], "neat")[0]["content"]), 2)
        self.assertEqual(len(parts), 1)
        for nobody in ("", None, "someone"):                       # the chat view has no character
            self.assertIs(tell_about_sima(history, nobody), history)

    def test_voices_and_manners_belong_to_characters(self):
        import sys
        if str(UI) not in sys.path:
            sys.path.insert(0, str(UI))
        from characters import CHARACTERS, ask_for_manner, voice_of
        self.assertEqual(set(CHARACTERS), set(self.cast))
        voices = [voice_of(c) for c in CHARACTERS]
        self.assertEqual(len(set(voices)), len(voices), "every character sounds different")
        self.assertTrue(all(voice_of(c) in {f"{s}{i}" for s in "FM" for i in range(1, 6)} for c in CHARACTERS))
        for female in ("nova", "tessa", "winifred"):
            self.assertTrue(voice_of(female).startswith("F"))
        question = [{"role": "user", "content": "Is tea ready?"}]
        self.assertIn("butler", ask_for_manner(question, "butler")[0]["content"])
        self.assertEqual(question[0]["content"], "Is tea ready?")
        self.assertIs(ask_for_manner(question, "neat"), question)
        for unknown in ("", None, "<script>"):
            self.assertIs(ask_for_manner(question, unknown), question)
            self.assertIsNone(voice_of(unknown))


@unittest.skipUnless(shutil.which("node"), "Node.js is not installed")
class LipSyncTests(unittest.TestCase):
    def _run(self, name):
        result = subprocess.run(["node", str(ROOT / "tests" / "js" / name)],
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_lipsync_suite(self):
        self._run("lipsync.test.mjs")

    def test_live_words_suite(self):
        self._run("livewords.test.mjs")

    def test_gestures_suite(self):
        self._run("gestures.test.mjs")
