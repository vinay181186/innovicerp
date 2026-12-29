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
    copied = [l for l in goals_text.splitlines() if len(l.strip()) >= 60 and l.strip() in env.guide]
    ok("goals.md copies no the build guide text", not copied, "; ".join(copied)[:200])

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
    ok("stamp = the build guide + _house-rules.md on origin/test",
       f"RULES-STAMP: guide={env.guide_blob} house={env.house_blob}" in fresh)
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
    # a precise brief (owner D3, 2026-12-11): builders need file:line, PATTERN and CONTRACT
    card = ("GOAL: x\nFILES: apps/web/src/a.tsx:12\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\n"
            "DONE TEST: y\nLIMITS: z\nPATTERN: apps/web/src/b.tsx:9\n"
            "CONTRACT: none — check.py sample, no data crosses api/web")
    hook_in = json.dumps({"session_id": "check-py", "tool_name": "Agent",
                          "tool_input": {"subagent_type": name, "prompt": card}})

    def guard_says(agents_dir):
        r = subprocess.run(["node", guard, "card"], input=hook_in, capture_output=True, text=True,
                           encoding="utf8", env=dict(os.environ, ERP_GUARD_AGENTS_DIR=agents_dir))
        return "BLOCK" if '"deny"' in r.stdout else "ALLOW"

    ok("guard starts the fresh built file", guard_says(os.path.dirname(built)) == "ALLOW")
    tmp = tempfile.mkdtemp(dir=HERE)     # inside the repo, so git sees origin/test
    try:
        old = fresh.replace(f"guide={env.guide_blob}", "guide=" + "0" * 40)
        open(os.path.join(tmp, f"{name}.md"), "w", encoding="utf8").write(old)
        ok("guard refuses a stale stamp (RULES STALE)", guard_says(tmp) == "BLOCK")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def check_mcp():
    """Step 5: the MCP server answers like Claude Code will ask it (stdio JSON-RPC)."""
    print("--- ERP tools MCP server (step 5)")
    msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "erp_rule", "arguments": {"section": 20}}},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "erp_rule", "arguments": {"section": 99}}},
            {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "naming_lookup", "arguments": {"words": "drawing rev"}}},
            {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "code_map", "arguments": {"ask": "job card edit", "worktree": os.path.abspath(os.path.join(HERE, "..", ".."))}}},
            {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "find_writers", "arguments": {"field": "approvedQty"}}},
            {"jsonrpc": "2.0", "id": 8, "method": "tools/call", "params": {"name": "rm_rf", "arguments": {}}}]
    r = subprocess.run([sys.executable, os.path.join(HERE, "mcp_server.py")], capture_output=True, text=True, encoding="utf8",
                       input="\n".join(json.dumps(m) for m in msgs) + "\n", timeout=60)
    out = {o.get("id"): o for o in (json.loads(l) for l in r.stdout.splitlines() if l.strip())}
    text = lambda i: out.get(i, {}).get("result", {}).get("content", [{}])[0].get("text", "")
    spec = json.load(open(os.path.join(HERE, "common", "mcp-tools.json"), encoding="utf8"))
    names = [t["name"] for t in out.get(2, {}).get("result", {}).get("tools", [])]
    ok("one reply per request, none for the notification", sorted(out) == [1, 2, 3, 4, 5, 6, 7, 8], str(sorted(out)))
    ok("tools/list = common/mcp-tools.json", names == spec["tools"], str(names))
    ok("every tool is marked read-only", all(t["annotations"]["readOnlyHint"] for t in out[2]["result"]["tools"]))
    ok("erp_rule 20 returns §20 from origin/test", "Section 20" in text(3) and "origin/test" in text(3))
    ok("erp_rule 99 is an error, not a crash", out[4]["result"]["isError"] is True)
    ok("naming_lookup finds a row", "row(s) in docs/NAMING.md" in text(5))
    ok("code_map answers for the named worktree", "/job-cards/$id/edit" in text(6) and "updateJobCardTx" in text(6), text(6)[:200])
    ok("find_writers searches code, not migrations", "line(s) mention" in text(7) and "/migrations/" not in text(7))
    ok("unknown tool refused", "error" in out[8])


def check_refusals():
    print("--- refusals (never build with half the rules)")
    env = bp.RulesSource()
    try:
        env.guide_section(99); ok("missing the build guide section refused", False, "built anyway")
    except bp.BuildError as e:
        ok("missing the build guide section refused", "Section 99" in str(e))
    env.guide = env.guide.replace("## Section 24 —", "## Section 24 renamed")
    try:
        env.guide_section(24); ok("renamed the build guide heading refused", False, "built anyway")
    except bp.BuildError:
        ok("renamed the build guide heading refused", True)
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
    check_mcp()
    check_refusals()
    print(f"\nRESULT: {sum(results)} passed, {len(results) - sum(results)} failed")
    sys.exit(0 if all(results) else 1)
