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
                       "gestures.js", "arms.js", "space.js"):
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
