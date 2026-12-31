"""
Build an ERP agent's prompt the Coursera way: AgentLanguage.construct_prompt(actions, environment, goals, memory).

    G  goals.md (the agent's own goals, owner's words)
       + house-rules sections + docs/BUILD-GUIDE.md sections, read FRESH from origin/test  (organisation rules = G)
       + common/read-rules-first.md: the agent reads docs/DECISIONS.md and the feature files itself, at the
         start of each job, so a new Rev never leaves a built agent on old rules
       + extra-rules.md (UI standards not yet in the build guide)
    A  agent.json tools + folder           -> ActionRegistry
    I  the 5-line task card                 -> Memory (user message)
    L  common/report-format.json + report_extra

Usage:
    python build_prompt.py erp-frontend                 # print the built prompt
    python build_prompt.py erp-frontend --card card.txt # with a real task card
    python build_prompt.py erp-frontend --out p.md      # write it to a file
    python build_prompt.py erp-frontend --install       # write the LIVE agent file .claude/agents/<name>.md
Step 4: --install writes .claude/agents/<name>.md (what Claude Code runs) with a RULES-STAMP; the guard refuses
it when docs/BUILD-GUIDE.md or _house-rules.md changed on test after the build.
"""
import argparse
import json
import os
import re
import subprocess
import sys

from framework import Action, ActionRegistry, AgentLanguage, Goal, Memory, Prompt

HERE = os.path.dirname(os.path.abspath(__file__))
SEP = "\n-------------------\n"
SAMPLE_CARD = ("GOAL:      <one sentence — what the owner wants>\nFILES:     <exact files>\n"
               "WORKTREE:  <absolute path>\nDONE TEST: <how we know it works>\nLIMITS:    <what it must not touch>")


class BuildError(Exception):
    pass


# ---------------- Environment: where fresh rules come from ----------------

class RulesSource:
    """Reads docs/BUILD-GUIDE.md and _house-rules.md from origin/test — never a stale worktree copy."""

    def __init__(self, ref: str = None):
        # ERP_RULES_REF=HEAD builds from a local commit that is about to be pushed together with the
        # rebuilt agents (a build guide change). Same text = same git blob id, so the stamp matches test after the push.
        self.ref = ref or os.environ.get("ERP_RULES_REF", "origin/test")
        self.repo = self._git("rev-parse", "--show-toplevel", cwd=HERE).strip()
        ref = self.ref
        self.sha = self._git("rev-parse", "--short", ref).strip()
        self.guide = self._git("show", f"{ref}:docs/BUILD-GUIDE.md")
        self.house = self._git("show", f"{ref}:.claude/agents/_house-rules.md")
        # git blob ids of the two rule files: the RULES-STAMP the guard compares with origin/test (step 2)
        self.guide_blob, self.house_blob = self._git(
            "rev-parse", f"{ref}:docs/BUILD-GUIDE.md", f"{ref}:.claude/agents/_house-rules.md").split()

    @staticmethod
    def _git(*args, cwd=None):
        env = dict(os.environ, MSYS_NO_PATHCONV="1")
        r = subprocess.run(["git", *args], cwd=cwd or HERE, capture_output=True, text=True, encoding="utf8", env=env)
        if r.returncode != 0:
            raise BuildError(f"git {' '.join(args)} failed: {r.stderr.strip()[:200]}")
        return r.stdout

    def guide_section(self, n: int):
        """docs/BUILD-GUIDE.md '## Section N — title' up to the next top-level section."""
        lines = self.guide.splitlines()
        top = re.compile(r"^## (Section \d+\b|NEW FIELD\b)")
        start = next((i for i, l in enumerate(lines) if re.match(rf"^## Section {n} —", l)), None)
        if start is None:
            raise BuildError(f"docs/BUILD-GUIDE.md on {self.ref} has no '## Section {n} —' heading. Fix agent.json or the heading.")
        end = next((i for i in range(start + 1, len(lines)) if top.match(lines[i])), len(lines))
        title = lines[start][3:].strip()
        return title, "\n".join(lines[start + 1:end]).strip().rstrip("-").strip()

    def house_section(self, name: str):
        lines = self.house.splitlines()
        start = next((i for i, l in enumerate(lines) if l.startswith("## " + name)), None)
        if start is None:
            raise BuildError(f"_house-rules.md on {self.ref} has no '## {name}' heading. Fix agent.json or the heading.")
        end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
        return lines[start][3:].strip(), "\n".join(lines[start + 1:end]).strip().rstrip("-").strip()


# ---------------- loading the agent's parts ----------------

def load_goals(path: str) -> list:
    text = open(path, encoding="utf8").read()
    goals = []
    for m in re.finditer(r"^## (\d+)\. (.+?)\n(.*?)(?=^## |\Z)", text, re.S | re.M):
        goals.append(Goal(int(m.group(1)), m.group(2).strip(), m.group(3).strip()))
    if not goals:
        raise BuildError(f"{path}: no goals found (expected '## 1. Name' headings)")
    return goals


def load_agent(name: str):
    d = os.path.join(HERE, "agents", name)
    if not os.path.isdir(d):
        raise BuildError(f"no agent folder {d}")
    cfg = json.load(open(os.path.join(d, "agent.json"), encoding="utf8"))
    goals = load_goals(os.path.join(d, "goals.md"))
    extra = ""
    if cfg.get("extra_rules"):
        extra = open(os.path.join(d, cfg["extra_rules"]), encoding="utf8").read()
    registry = ActionRegistry()
    for t in cfg["tools"]:
        registry.register(Action(t["name"], None, t["description"], {}))
    for name_, desc in mcp_tools():                  # our own ERP tools (step 5), same for every agent
        registry.register(Action(name_, None, desc, {}))
    return cfg, goals, extra, registry


def mcp_tools() -> list:
    """[(Claude Code tool name, first sentence of the @register_tool description)] from common/mcp-tools.json."""
    import erp_tools  # noqa: F401  (lazy: erp_tools imports this module)
    from framework import tools
    spec = json.load(open(os.path.join(HERE, "common", "mcp-tools.json"), encoding="utf8"))
    out = []
    for t in spec["tools"]:
        if t not in tools:
            raise BuildError(f"common/mcp-tools.json lists {t}, but erp_tools.py has no such tool")
        first = " ".join(tools[t]["description"].split())
        out.append((f"mcp__{spec['server']}__{t}", "(ERP tool, read-only, origin/test) " + first))
    return out


# ---------------- AgentLanguage (course M3) ----------------

class ErpAgentLanguage(AgentLanguage):
    def __init__(self, cfg: dict, report: dict):
        self.cfg = cfg
        self.report = report

    def format_goals(self, goals):
        # course: every goal -> one system message "name:\n----\ndescription\n----", priority order
        text = "\n\n".join(f"{g.name}:{SEP}{g.description}{SEP}" for g in sorted(goals, key=lambda g: g.priority))
        return [{"role": "system", "content": text}]

    def format_actions(self, actions):
        f = self.cfg["folder"]
        lines = ["ACTIONS — the only tools you have (Claude Code runs them; a guard checks every one):"]
        lines += [f"- {a.name}: {a.description}" for a in actions]
        allow = f.get("allow")
        if allow is None:      # e.g. bug-tracer: the fix may be anywhere
            lines += ["", "Your folder: any file inside the brief's WORKTREE — and only the files the brief names."]
        elif not allow:        # read-only agents
            lines += ["", "You are READ-ONLY: never create, edit or delete a project file (scratch files under %TEMP% only)."]
        else:
            lines += ["", f"Your folder: you may change only {', '.join(allow)}."]
        if f.get("deny"):
            lines += ["Never change: " + ", ".join(f["deny"]) + ".", f.get("deny_note", "")]
        lines += ["A `Blocked: …` reply from the guard is final — never work around it; report what the main session must do."]
        return [{"role": "system", "content": "\n".join(l for l in lines if l is not None)}]

    def format_language(self):
        r, extra = self.report, self.cfg.get("report_extra", [])
        out = ["REPORT FORMAT — your final report, in this exact shape:", "", r["first_line"]]
        for s in r["sections"]:
            items = extra if s["key"] == "@extra" else [s]
            for e in items:
                out += [f"{e['key']}:", f"  <{e['hint']}>"]
        out += [""] + [l.replace("<budget>", str(self.cfg.get("budget", 150))) for l in r["loop_block"]] + [""] + [f"- {x}" for x in r["rules"]]
        return [{"role": "system", "content": "\n".join(out)}]

    def format_memory(self, memory):
        return [{"role": "user", "content": i["content"]} for i in memory.get_memories()]

    def construct_prompt(self, actions, environment, goals, memory) -> Prompt:
        messages = []
        messages += self.format_goals(goals)        # G
        messages += self.format_actions(actions)    # A
        messages += self.format_language()          # L
        messages += self.format_memory(memory)      # I
        return Prompt(messages=messages, metadata={"rules": f"docs/BUILD-GUIDE.md + _house-rules.md @ {environment.ref} {environment.sha}",
                                                 "env": environment})


def build(name: str, card: str = SAMPLE_CARD):
    env = RulesSource()
    cfg, own_goals, extra, registry = load_agent(name)
    report = json.load(open(os.path.join(HERE, "common", "report-format.json"), encoding="utf8"))

    goals = list(own_goals)                                            # priority 1..9: the agent's own goals
    for i, h in enumerate(cfg.get("house_rules_sections", [])):       # 20..: shared process (house rules)
        title, body = env.house_section(h)
        goals.append(Goal(20 + i, f"HOUSE RULE — {title}", body))
    title, body = open(os.path.join(HERE, "common", "read-rules-first.md"), encoding="utf8").read().split("\n", 1)
    goals.append(Goal(10, title.lstrip("# ").strip(), body.strip()))
    if extra:
        title, body = (extra.split("\n", 1) + [""])[:2]       # first line of extra-rules.md is its title
        goals.append(Goal(40, title.lstrip("# ").strip(), body.strip()))
    for n in cfg.get("guide_sections", []):                       # 100+N: ERP rules, fresh
        title, body = env.guide_section(int(n))
        goals.append(Goal(100 + int(n), f"BUILD GUIDE — {title}", body))

    memory = Memory()
    memory.add_memory({"type": "user", "content": "TASK CARD:\n" + card})

    lang = ErpAgentLanguage(cfg, report)
    prompt = lang.construct_prompt(registry.get_actions(), env, goals, memory)
    return prompt, goals


def as_text(prompt: Prompt) -> str:
    head = f"<!-- built by .claude/agent-framework/build_prompt.py — rules: {prompt.metadata['rules']} -->\n"
    return head + "\n\n".join(f"===== {m['role'].upper()} =====\n{m['content']}" for m in prompt.messages)


BUILT_DIR = os.path.normpath(os.path.join(HERE, "..", "agents"))   # the live agents folder (step 4)


def report_keys(cfg: dict) -> list:
    """L as data: the section headings a DONE report must have (checked by check-loop-block.mjs)."""
    report = json.load(open(os.path.join(HERE, "common", "report-format.json"), encoding="utf8"))
    keys = ["RULES"]
    for s in report["sections"]:
        keys += [e["key"] for e in cfg.get("report_extra", [])] if s["key"] == "@extra" else [s["key"]]
    return keys


def agent_file(name: str) -> str:
    """The ready Claude Code agent file: frontmatter + G + A + L (system part). The task card (I)
    arrives at run time as the brief. Deterministic: same rules + same agent folder = same text."""
    prompt, _ = build(name)
    env = prompt.metadata["env"]
    cfg = json.load(open(os.path.join(HERE, "agents", name, "agent.json"), encoding="utf8"))
    head = ["---", f"name: {cfg['name']}", "description: " + json.dumps(cfg["description"], ensure_ascii=False),
            "tools: " + ", ".join([t["name"] for t in cfg["tools"]] + [n for n, _ in mcp_tools()]), f"maxTurns: {cfg['maxTurns']}", "---",
            f"<!-- RULES-STAMP: guide={env.guide_blob} house={env.house_blob} -->",
            f"<!-- BUILT by .claude/agent-framework/build_prompt.py {name} --install. Do not edit by hand: "
            f"edit agents/{name}/ and rebuild. The guard refuses this file when docs/BUILD-GUIDE.md or _house-rules.md "
            "on test no longer match the stamp. -->",
            "<!-- REPORT-SECTIONS: " + " | ".join(report_keys(cfg)) + " -->", "", ""]
    body = "\n\n".join(m["content"] for m in prompt.messages if m["role"] == "system")
    return "\n".join(head) + body.rstrip() + "\n"


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("agent")
    ap.add_argument("--card")
    ap.add_argument("--out")
    ap.add_argument("--install", action="store_true", help="write .claude/agents/<agent>.md")
    a = ap.parse_args()
    try:
        card = open(a.card, encoding="utf8").read() if a.card else SAMPLE_CARD
        if a.install:
            text = agent_file(a.agent)
            os.makedirs(BUILT_DIR, exist_ok=True)
            out = os.path.join(BUILT_DIR, f"{a.agent}.md")
            with open(out, "w", encoding="utf8", newline="\n") as f:
                f.write(text)
            print(f"installed {out} ({len(text):,} characters)", file=sys.stderr)
            return 0
        prompt, goals = build(a.agent, card)
    except BuildError as e:
        print(f"REFUSED: {e}", file=sys.stderr)
        return 1
    text = as_text(prompt)
    if a.out:
        open(a.out, "w", encoding="utf8").write(text)
    else:
        print(text)
    parts = {m["role"]: 0 for m in prompt.messages}
    sizes = [len(m["content"]) for m in prompt.messages]
    print(f"built {a.agent}: {len(goals)} goals, {len(prompt.messages)} messages, {sum(sizes):,} characters "
          f"(G {sizes[0]:,} · A {sizes[1]:,} · L {sizes[2]:,} · I {sizes[3]:,}); {prompt.metadata['rules']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
