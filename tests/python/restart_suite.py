"""Restarting from the web UI: run.sh becomes a new instance of itself, and the
page can tell the two apart. The programs it starts are stand-ins."""

from __future__ import annotations

import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UI = ROOT / "src" / "python" / "ui"

STAND_IN = """import os, signal, sys, time
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
with open(os.environ["TEST_LOG"], "a") as log:
    log.write(" ".join([{name!r}, str(os.getpid()), os.environ.get("NEAT_RUN_PID", "-"),
                        os.environ.get("NEAT_RUN_CAN_RESTART", "-"), *sys.argv[1:]]) + "\\n")
while True:
    time.sleep(.1)
"""


@unittest.skipUnless(shutil.which("bash") and shutil.which("setsid"), "needs bash and setsid")
class RestartTests(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home, True)
        shutil.copy(ROOT / "run.sh", self.home)
        shutil.copytree(ROOT / "src" / "common", self.home / "src" / "common")
        for name in ("server", "ui"):
            (self.home / "src" / "python" / name).mkdir(parents=True)
            (self.home / "src" / "python" / name / "main.py").write_text(STAND_IN.format(name=name))
        (self.home / ".venv" / "bin").mkdir(parents=True)
        (self.home / ".venv" / "bin" / "python").symlink_to(sys.executable)
        (self.home / "config.local.yaml").write_text("server:\n  openai:\n    port: 1\napp:\n  web:\n    port: 2\n")
        (self.home / "lib").mkdir()
        (self.home / "lib" / "yaml.py").write_text("")
        self.log = self.home / "started.log"
        self.log.write_text("")

    def _started(self, count):
        deadline = time.time() + 25
        while time.time() < deadline:
            lines = [line.split() for line in self.log.read_text().splitlines()]
            ui = [line for line in lines if line[0] == "ui"]
            if len(ui) >= count:
                return ui
            time.sleep(.1)
        self.fail(f"the web UI did not start {count} times: {self.log.read_text()}\n{(self.home / 'out').read_text()}")

    def test_restart_and_then_stop(self):
        env = {k: v for k, v in os.environ.items() if k not in ("CONFIG_PATH", "APP_PYTHON", "RUN_PID_FILE", "OPEN_BROWSER")}
        env.update(TEST_LOG=str(self.log), PYNEAT_PYTHON=sys.executable, AUTO_SETUP="0", SHOW_SYSTEM_INFO="0",
                   PYTHONPATH=str(self.home / "lib"), KEPT="a b\nc")
        with open(self.home / "out", "w") as out:
            studio = subprocess.Popen(["bash", str(self.home / "run.sh"), "run"], env=env, stdout=out,
                                      stderr=subprocess.STDOUT, start_new_session=True)
        self.addCleanup(lambda: studio.poll() is None and studio.kill())
        first = self._started(1)[0]
        self.assertEqual(first[2:4], [str(studio.pid), "1"])
        studio.send_signal(signal.SIGUSR1)
        second = self._started(2)[1]
        self.assertNotEqual(first[1], second[1])
        self.assertEqual(first[2:], second[2:])                     # same supervisor, same arguments
        with self.assertRaises(ProcessLookupError):
            os.kill(int(first[1]), 0)
        self.assertEqual((self.home / ".neat-genai-studio.pid").read_text().strip(), str(studio.pid))
        studio.send_signal(signal.SIGTERM)                          # the new instance still stops
        studio.wait(timeout=20)
        with self.assertRaises(ProcessLookupError):
            os.kill(int(second[1]), 0)
        self.assertFalse((self.home / ".neat-genai-studio.pid").exists())

    def test_only_a_supervisor_that_can_restart_is_signalled(self):
        route = (UI / "flask_app.py").read_text(encoding="utf-8")
        route = route[route.index("'/restart'"):]
        route = route[:route.index("@self.app.route(")]
        self.assertIn("os.environ.get('NEAT_RUN_CAN_RESTART') == '1'", route)
        self.assertIn("409", route)

    def test_not_part_of_the_backend_only_api(self):
        if str(UI) not in sys.path:
            sys.path.insert(0, str(UI))
        from backend_mode import cors_path, path_allowed
        self.assertFalse(path_allowed("/restart"))
        self.assertFalse(cors_path("/restart"))


class SplashTests(unittest.TestCase):
    def test_the_splash_always_ends(self):
        page = (UI / "templates" / "newui.html").read_text(encoding="utf-8")
        self.assertIn('id="splash"', page)
        self.assertIn("splash.js", page)
        script = (UI / "static" / "splash.js").read_text(encoding="utf-8")
        self.assertIn("setTimeout(leave, 7000)", script)
        self.assertIn("splash-gone .6s 9s forwards", (UI / "static" / "splash.css").read_text(encoding="utf-8"))
