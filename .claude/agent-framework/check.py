"""
Checks for the agent framework. Run:  python check.py [agent ...]   (default: every agent folder)
Exit 1 on any failure.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import build_prompt as bp

HERE = os.path.dirname(os.path.abspath(__file__))
results = []


def ok(name, cond, detail=""):
    results.append(bool(cond))
    print(f"{'PASS' if cond else 'FAIL'}  {name}{'' if cond else '   <-- ' + detail}")


def check_agent(name):
    print(f"--- {name}")
    prompt, goals = bp.build(name)
    roles = [m["role"] for m in prompt.messages]
    ok("4 parts built (G, A, L system + I user)", roles == ["system", "system", "system", "user"], str(roles))
    ok("G has the agent's own goals first", goals and sorted(goals, key=lambda g: g.priority)[0].priority == 1)
    ok("A lists every tool", all(f"- {t['name']}:" in prompt.messages[1]["content"]
                                 for t in json.load(open(os.path.join(HERE, "agents", name, "agent.json"), encoding="utf8"))["tools"]))
    ok("L ends with the LOOP block", "Proof:" in prompt.messages[2]["content"])
    size = sum(len(m["content"]) for m in prompt.messages)
    ok(f"prompt size {size:,} characters (limit 80,000)", size < 80000, "too big")

    env = bp.RulesSource()
    goals_text = open(os.path.join(HERE, "agents", name, "goals.md"), encoding="utf8").read()
    copied = [l for l in goals_text.splitlines() if len(l.strip()) >= 60 and l.strip() in env.claude_md]
    ok("goals.md copies no CLAUDE.md text", not copied, "; ".join(copied)[:200])

    # line map covers every line of the agent's current .md exactly once
    lm = os.path.join(HERE, "agents", name, "line-map.md")
    if os.path.exists(lm):
        src_ref = json.load(open(os.path.join(HERE, "agents", name, "agent.json"), encoding="utf8")).get("line_map_source", env.ref)
        src = env._git("show", f"{src_ref}:.claude/agents/{name}.md")   # the OLD hand-written file
        n = len(src.split("\n"))
        seen = {}
        for a, b in re.findall(r"^\| (\d+)(?:-(\d+))? \|", open(lm, encoding="utf8").read(), re.M):
            for i in range(int(a), int(b or a) + 1):
                seen[i] = seen.get(i, 0) + 1
        missing = [i for i in range(1, n + 1) if i not in seen]
        double = [i for i, c in seen.items() if c > 1]
        ok(f"line map covers all {n} lines of {name}.md once", not missing and not double,
           f"missing {missing[:15]} double {double[:15]}")


def check_built(name):
    """Step 2: the ready agent file is fresh, stamped, and the guard refuses it once rules move."""
    print(f"--- {name}: built agent file + RULES-STAMP")
    built = os.path.join(bp.BUILT_DIR, f"{name}.md")
    fresh = bp.agent_file(name)
    ok("built file exists", os.path.exists(built), "run: python build_prompt.py " + name + " --install")
    if not os.path.exists(built):
        return
    ok("built file = a fresh build (nobody edited it, nothing changed since)",
       open(built, encoding="utf8", newline="").read() == fresh, "rebuild with --install")
    ok("two builds give the same text", bp.agent_file(name) == fresh)
    env = bp.RulesSource()
    ok("stamp = CLAUDE.md + _house-rules.md on origin/test",
       f"RULES-STAMP: claude={env.claude_blob} house={env.house_blob}" in fresh)
    ok("frontmatter first (Claude Code can load it)", fresh.startswith("---\nname: " + name + "\n"))
    ok("no task card inside (it comes from the brief)", "TASK CARD:" not in fresh)
    cfg = json.load(open(os.path.join(HERE, "agents", name, "agent.json"), encoding="utf8"))
    keys = bp.report_keys(cfg)
    ok("REPORT-SECTIONS line = every L section (exit hook checks these)",
       "<!-- REPORT-SECTIONS: " + " | ".join(keys) + " -->" in fresh)
    ok("L tells the agent every section it will be checked for",
       all(f"{k}:" in fresh for k in keys if k != "RULES") and "RULES: loaded" in fresh)

    # the real guard against the real repo: fresh stamp starts, an old stamp is refused
    guard = os.path.join(HERE, "..", "agent-loop", "hooks", "erp-agent-guard.mjs")
    if not shutil.which("node"):
        ok("node found for the guard test", False, "node missing")
        return
    card = ("GOAL: x\nFILES: apps/web/src/a.tsx\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\n"
            "DONE TEST: y\nLIMITS: z")
    hook_in = json.dumps({"session_id": "check-py", "tool_name": "Agent",
                          "tool_input": {"subagent_type": name, "prompt": card}})

    def guard_says(agents_dir):
        r = subprocess.run(["node", guard, "card"], input=hook_in, capture_output=True, text=True,
                           encoding="utf8", env=dict(os.environ, ERP_GUARD_AGENTS_DIR=agents_dir))
        return "BLOCK" if '"deny"' in r.stdout else "ALLOW"

    ok("guard starts the fresh built file", guard_says(os.path.dirname(built)) == "ALLOW")
    tmp = tempfile.mkdtemp(dir=HERE)     # inside the repo, so git sees origin/test
    try:
        old = fresh.replace(f"claude={env.claude_blob}", "claude=" + "0" * 40)
        open(os.path.join(tmp, f"{name}.md"), "w", encoding="utf8").write(old)
        ok("guard refuses a stale stamp (RULES STALE)", guard_says(tmp) == "BLOCK")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def check_refusals():
    print("--- refusals (never build with half the rules)")
    env = bp.RulesSource()
    try:
        env.claude_section(99); ok("missing CLAUDE.md section refused", False, "built anyway")
    except bp.BuildError as e:
        ok("missing CLAUDE.md section refused", "Section 99" in str(e))
    env.claude_md = env.claude_md.replace("## Section 24 —", "## Section 24 renamed")
    try:
        env.claude_section(24); ok("renamed CLAUDE.md heading refused", False, "built anyway")
    except bp.BuildError:
        ok("renamed CLAUDE.md heading refused", True)
    try:
        env.house_section("NO SUCH RULE"); ok("missing house-rules section refused", False, "built anyway")
    except bp.BuildError:
        ok("missing house-rules section refused", True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    agents = sys.argv[1:] or sorted(os.listdir(os.path.join(HERE, "agents")))
    for a in agents:
        check_agent(a)
        check_built(a)
    check_refusals()
    print(f"\nRESULT: {sum(results)} passed, {len(results) - sum(results)} failed")
    sys.exit(0 if all(results) else 1)
