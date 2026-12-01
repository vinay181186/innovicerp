"""
Checks for the agent framework. Run:  python check.py [agent ...]   (default: every agent folder)
Exit 1 on any failure.
"""
import json
import os
import re
import sys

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
        src = env._git("show", f"{env.ref}:.claude/agents/{name}.md")
        n = len(src.split("\n"))
        seen = {}
        for a, b in re.findall(r"^\| (\d+)(?:-(\d+))? \|", open(lm, encoding="utf8").read(), re.M):
            for i in range(int(a), int(b or a) + 1):
                seen[i] = seen.get(i, 0) + 1
        missing = [i for i in range(1, n + 1) if i not in seen]
        double = [i for i, c in seen.items() if c > 1]
        ok(f"line map covers all {n} lines of {name}.md once", not missing and not double,
           f"missing {missing[:15]} double {double[:15]}")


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
    check_refusals()
    print(f"\nRESULT: {sum(results)} passed, {len(results) - sum(results)} failed")
    sys.exit(0 if all(results) else 1)
