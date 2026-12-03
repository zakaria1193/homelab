"""Tests for ai_routes_state.js (Node unit tests + static hygiene checks)."""
import json
import pathlib
import re
import shutil
import subprocess
import unittest

STATUS_DIR = pathlib.Path(__file__).resolve().parent.parent
STATIC = STATUS_DIR / "cockpit" / "static"
TEMPLATES = STATUS_DIR / "cockpit" / "templates"


def run_node_js(script: str) -> dict:
    common = (STATIC / "common.js").read_text(encoding="utf-8")
    state_js = (STATIC / "ai_routes_state.js").read_text(encoding="utf-8")
    full = f"{common}\n{state_js}\n{script}\n"
    proc = subprocess.run(
        ["node", "-e", full],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout.strip())


class TestAiRoutesStaticHygiene(unittest.TestCase):
    def test_state_module_has_no_dom_or_browser_globals(self):
        src = (STATIC / "ai_routes_state.js").read_text(encoding="utf-8")
        # Strip comments and string literals so e.g. 'reset window' does not false-positive.
        stripped = re.sub(r"//[^\n]*", "", src)
        stripped = re.sub(r"'[^'\\]*(?:\\.[^'\\]*)*'|\"[^\"\\]*(?:\\.[^\"\\]*)*\"", "", stripped)
        for forbidden in ("document", "window", "localStorage"):
            self.assertIsNone(
                re.search(rf"\b{forbidden}\b", stripped),
                f"ai_routes_state.js must not reference {forbidden}",
            )
        for fn in ("prompt", "alert", "confirm"):
            self.assertIsNone(
                re.search(rf"\b{fn}\s*\(", stripped),
                f"ai_routes_state.js must not call {fn}(",
            )

    def test_views_do_not_mutate_state_directly(self):
        assign_re = re.compile(
            r"\bstate\.(classes|clients|project_registry)(?:\s*\.\s*\w+|\s*\[[^\]]+\])*\s*(?<![=!<>])=(?![=>])"
        )
        delete_re = re.compile(r"\bdelete\s+state\.(classes|clients|project_registry)\b")
        for name in ("ai_routes.js", "ai_routes_board.js"):
            src = (STATIC / name).read_text(encoding="utf-8")
            self.assertIsNone(assign_re.search(src), f"Direct state assignment in {name}")
            self.assertIsNone(delete_re.search(src), f"Direct state delete in {name}")

    def test_main_js_and_html_dead_card_code_removed(self):
        main_js = (STATIC / "main.js").read_text(encoding="utf-8")
        for fn in ("altSession", "chip", "launcher", "card", "group"):
            self.assertIsNone(
                re.search(rf"\bfunction\s+{fn}\b", main_js),
                f"Dead function {fn} still in main.js",
            )
        for ident in ("RANK", "isOpen"):
            self.assertIsNone(
                re.search(rf"\b{ident}\b", main_js),
                f"Dead identifier {ident} still in main.js",
            )
        self.assertNotIn("#expand", main_js)
        self.assertNotIn('getElementById("expand")', main_js)

        main_html = (TEMPLATES / "main.html").read_text(encoding="utf-8")
        self.assertNotIn('id="expand"', main_html)


@unittest.skipUnless(shutil.which("node"), "node missing")
class TestAiRoutesStateNode(unittest.TestCase):
    def test_load_needs_no_dom(self):
        res = run_node_js("console.log(JSON.stringify({ hasState: typeof state === 'object' }));")
        self.assertTrue(res["hasState"])

    def test_client_model_override_and_clear(self):
        res = run_node_js("""
state.clients = {
  "pjm:dev": {
    class: "standard-dev",
    tool: "claude",
    tier: "deep",
    effort: "high",
    model_expires_at: "2099-01-01T00:00:00Z",
    temporary_override_expires_at: "2099-01-01T00:00:00Z"
  }
};
setClientModel("pjm:dev", "gemini-4-hydrogen-high");
const afterSet = JSON.parse(JSON.stringify(state.clients["pjm:dev"]));

setClientModel("pjm:dev", "");
const afterClearModel = JSON.parse(JSON.stringify(state.clients["pjm:dev"]));

setClientModel("pjm:dev", "gemini-4-argon-medium");
clearClientOverride("pjm:dev");
const afterClearOverride = JSON.parse(JSON.stringify(state.clients["pjm:dev"]));

console.log(JSON.stringify({ afterSet, afterClearModel, afterClearOverride }));
""")
        after_set = res["afterSet"]
        self.assertEqual(after_set["tool"], "agy")
        self.assertNotIn("tier", after_set)
        self.assertEqual(after_set["model"], "gemini-4-hydrogen-high")
        self.assertEqual(after_set["temporary_override"], "gemini-4-hydrogen-high")
        self.assertNotIn("model_expires_at", after_set)
        self.assertNotIn("temporary_override_expires_at", after_set)

        after_clear_model = res["afterClearModel"]
        self.assertEqual(after_clear_model["tool"], "agy")
        self.assertNotIn("model", after_clear_model)
        self.assertNotIn("temporary_override", after_clear_model)
        self.assertNotIn("model_expires_at", after_clear_model)
        self.assertNotIn("temporary_override_expires_at", after_clear_model)

        after_clear_override = res["afterClearOverride"]
        self.assertEqual(after_clear_override, {"class": "standard-dev", "effort": "high"})

    def test_fallback_step_edits_and_groups(self):
        res = run_node_js("""
state.classes = {
  dev: {
    tool: "claude",
    tier: "default",
    fallback: [
      { tool: "agy", model: "gemini-4-argon-medium", group: "Gemini 4 Argon", effort: "high", at: 90 },
      { tool: "claude", model: "claude-sonnet-5", effort: "low" }
    ]
  }
};
setClassFallbackStep("dev", 0, "agy", "gemini-4-hydrogen-high");
const afterAgy = JSON.parse(JSON.stringify(state.classes.dev.fallback));

setClassFallbackStep("dev", 0, "claude", "claude-opus-5-5");
const afterClaude = JSON.parse(JSON.stringify(state.classes.dev.fallback));

console.log(JSON.stringify({
  afterAgy,
  afterClaude,
  claudeHasGroup: "group" in state.classes.dev.fallback[0]
}));
""")
        step0_agy = res["afterAgy"][0]
        self.assertEqual(step0_agy["tool"], "agy")
        self.assertEqual(step0_agy["model"], "gemini-4-hydrogen-high")
        self.assertEqual(step0_agy["group"], "Gemini Models")
        self.assertEqual(step0_agy["effort"], "high")
        self.assertEqual(step0_agy["at"], 90)
        self.assertEqual(res["afterAgy"][1], {"tool": "claude", "model": "claude-sonnet-5", "effort": "low"})

        self.assertFalse(res["claudeHasGroup"])
        self.assertEqual(res["afterClaude"][0]["tool"], "claude")
        self.assertEqual(res["afterClaude"][0]["model"], "claude-opus-5-5")
        self.assertEqual(res["afterClaude"][0]["effort"], "high")
        self.assertEqual(res["afterClaude"][0]["at"], 90)

    def test_rewire_scoped_client(self):
        res = run_node_js("""
state.clients = {
  "pjm:x@a": { effort: "medium" },
  "pjm:x@c": { effort: "low" }
};
const noopRes = setClientClass("pjm:x@a", "a");
const conflictRes = setClientClass("pjm:x@a", "c");
const okRes = setClientClass("pjm:x@a", "b");
console.log(JSON.stringify({ noopRes, conflictRes, okRes, clients: state.clients }));
""")
        self.assertTrue(res["noopRes"]["ok"])
        self.assertFalse(res["noopRes"]["changed"])

        self.assertFalse(res["conflictRes"]["ok"])
        self.assertFalse(res["conflictRes"]["changed"])

        self.assertTrue(res["okRes"]["ok"])
        self.assertTrue(res["okRes"]["changed"])
        self.assertEqual(res["okRes"]["id"], "pjm:x@b")
        self.assertNotIn("pjm:x@a", res["clients"])
        self.assertIn("pjm:x@b", res["clients"])
        self.assertIn("pjm:x@c", res["clients"])

    def test_class_primary_at_precedence(self):
        res = run_node_js("""
state.fallback_status = { at: 95, reserve: 15, classes: {} };
state.classes = {
  crit: { tool: "claude", priority: "critical" },
  withOv: { tool: "claude", allowance: 80, allowance_override: { pct: 70, expires_at: "2099-01-01T00:00:00Z" } },
  withExpiredOv: { tool: "claude", allowance: 80, allowance_override: { pct: 70, expires_at: "2000-01-01T00:00:00Z" } },
  withBase: { tool: "claude", allowance: 80 },
  withReserve: { tool: "claude" },
  plainAgy: { tool: "agy" }
};
console.log(JSON.stringify({
  ov: classPrimaryAt("withOv", state.classes.withOv),
  expiredOv: classPrimaryAt("withExpiredOv", state.classes.withExpiredOv),
  base: classPrimaryAt("withBase", state.classes.withBase),
  reserve: classPrimaryAt("withReserve", state.classes.withReserve),
  crit: classPrimaryAt("crit", state.classes.crit),
  plain: classPrimaryAt("plainAgy", state.classes.plainAgy)
}));
""")
        self.assertEqual(res["ov"], 70)
        self.assertEqual(res["expiredOv"], 80)
        self.assertEqual(res["base"], 80)
        self.assertEqual(res["reserve"], 85)
        self.assertEqual(res["crit"], 95)
        self.assertEqual(res["plain"], 95)

    def test_compute_class_live_state(self):
        res = run_node_js("""
state.fallback_status = { at: 95, classes: {} };
state.classes = {
  cOk: { tool: "claude", tier: "default", fallback: [{ tool: "agy", model: "gemini-4-argon-medium" }] },
  cFb: { tool: "claude", tier: "default", fallback: [{ tool: "agy", model: "gemini-4-argon-medium" }] },
  cEx: { tool: "claude", tier: "default", fallback: [{ tool: "agy", model: "gemini-4-argon-medium" }] },
  cNoFb: { tool: "claude", tier: "default" }
};

state.usage = {
  claude: { state: "ok", bars: { five_hour: { pct: 40, reset: "2099-01-01T00:00:00Z" } } },
  agy: { state: "ok", groups: { "Gemini 4 Argon": { five_hour: { pct: 20, reset: "2099-01-01T00:00:00Z" } } } }
};
const okState = computeClassLiveState("cOk", state.classes.cOk);

state.usage.claude.bars.five_hour.pct = 96;
const fbState = computeClassLiveState("cFb", state.classes.cFb);

state.usage.agy.groups["Gemini 4 Argon"].five_hour.pct = 98;
const exState = computeClassLiveState("cEx", state.classes.cEx);
const noFbState = computeClassLiveState("cNoFb", state.classes.cNoFb);

console.log(JSON.stringify({ okState, fbState, exState, noFbState }));
""")
        self.assertEqual(res["okState"]["state"], "ok")
        self.assertEqual(res["fbState"]["state"], "fallback")
        self.assertEqual(res["exState"]["state"], "blocked")
        self.assertIn("ALL EXHAUSTED", res["exState"]["pillText"])
        self.assertEqual(res["noFbState"]["state"], "blocked")
        self.assertIn("NO FALLBACK", res["noFbState"]["pillText"])

    def test_allowance_validation_and_save_payload(self):
        res = run_node_js("""
state.classes = { dev: { tool: "claude" } };
state.clients = { "pjm:x": { class: "dev" } };
state.project_registry = { homelab: { enabled: true } };
const zero = setClassAllowanceOverrideValue("dev", 0);
const over = setClassAllowanceOverrideValue("dev", 101);
const nonNum = setClassAllowanceOverrideValue("dev", "abc");
const valid = setClassAllowanceOverrideValue("dev", "75");
const payload = buildSavePayload();
console.log(JSON.stringify({ zero, over, nonNum, valid, payloadKeys: Object.keys(payload).sort() }));
""")
        self.assertFalse(res["zero"]["ok"])
        self.assertFalse(res["over"]["ok"])
        self.assertFalse(res["nonNum"]["ok"])
        self.assertTrue(res["valid"]["ok"])
        self.assertEqual(res["payloadKeys"], ["classes", "clients", "project_registry"])


if __name__ == "__main__":
    unittest.main()
