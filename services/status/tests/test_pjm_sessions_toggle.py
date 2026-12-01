"""Every tmux sessions view hides pjm sessions behind a toggle (static check)."""
import pathlib
import shutil
import subprocess
import unittest

STATIC = pathlib.Path(__file__).resolve().parent.parent / "cockpit" / "static"


class PjmToggle(unittest.TestCase):
    def test_helpers_and_views_wired(self):
        common = (STATIC / "common.js").read_text()
        self.assertIn("function isPjmSession", common)
        for name in ("tmux.js", "terminal.js"):
            js = (STATIC / name).read_text()
            self.assertIn("isPjmSession", js, name)
            self.assertIn("pjm sessions", js, name)

    @unittest.skipUnless(shutil.which("node"), "node missing")
    def test_matcher(self):
        src = (STATIC / "common.js").read_text()
        code = src + ';console.log(JSON.stringify(["pjm-a-0001-x","cockpit-pjm-claude","cockpit-foo","pjmx"].map(isPjmSession)))'
        out = subprocess.run(["node", "-e", code], capture_output=True, text=True).stdout.strip()
        self.assertEqual(out, "[true,false,false,false]")


if __name__ == "__main__":
    unittest.main()
