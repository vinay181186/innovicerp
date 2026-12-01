"""
Build an ERP agent's prompt the Coursera way: AgentLanguage.construct_prompt(actions, environment, goals, memory).

    G  goals.md (the agent's own goals, owner's words)
       + house-rules sections + CLAUDE.md sections, read FRESH from origin/test  (organisation rules = G)
       + extra-rules.md (UI standards not yet in CLAUDE.md)
    A  agent.json tools + folder           -> ActionRegistry
    I  the 5-line task card                 -> Memory (user message)
    L  common/report-format.json + report_extra

Usage:
    python build_prompt.py erp-frontend                 # print the built prompt
    python build_prompt.py erp-frontend --card card.txt # with a real task card
    python build_prompt.py erp-frontend --out p.md      # write it to a file
Step 1 only BUILDS the prompt. The agent still runs from .claude/agents/<name>.md (Claude Code).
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
    """Reads CLAUDE.md and _house-rules.md from origin/test — never a stale worktree copy."""

    def __init__(self, ref: str = "origin/test"):
        self.ref = ref
        self.repo = self._git("rev-parse", "--show-toplevel", cwd=HERE).strip()
        self.sha = self._git("rev-parse", "--short", ref).strip()
        self.claude_md = self._git("show", f"{ref}:CLAUDE.md")
        self.house = self._git("show", f"{ref}:.claude/agents/_house-rules.md")

    @staticmethod
    def _git(*args, cwd=None):
        env = dict(os.environ, MSYS_NO_PATHCONV="1")
        r = subprocess.run(["git", *args], cwd=cwd or HERE, capture_output=True, text=True, encoding="utf8", env=env)
        if r.returncode != 0:
            raise BuildError(f"git {' '.join(args)} failed: {r.stderr.strip()[:200]}")
        return r.stdout

    def claude_section(self, n: int):
        """CLAUDE.md '## Section N — title' up to the next top-level section."""
        lines = self.claude_md.splitlines()
        top = re.compile(r"^## (Section \d+\b|NEW FIELD\b)")
        start = next((i for i, l in enumerate(lines) if re.match(rf"^## Section {n} —", l)), None)
        if start is None:
            raise BuildError(f"CLAUDE.md on {self.ref} has no '## Section {n} —' heading. Fix agent.json or the heading.")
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
    return cfg, goals, extra, registry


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
        lines += ["", f"Your folder: you may change only {', '.join(f['allow'])}."]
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
        out += [""] + [l.replace("<budget>", "150") for l in r["loop_block"]] + [""] + [f"- {x}" for x in r["rules"]]
        return [{"role": "system", "content": "\n".join(out)}]

    def format_memory(self, memory):
        return [{"role": "user", "content": i["content"]} for i in memory.get_memories()]

    def construct_prompt(self, actions, environment, goals, memory) -> Prompt:
        messages = []
        messages += self.format_goals(goals)        # G
        messages += self.format_actions(actions)    # A
        messages += self.format_language()          # L
        messages += self.format_memory(memory)      # I
        return Prompt(messages=messages, metadata={"rules": f"CLAUDE.md + _house-rules.md @ {environment.ref} {environment.sha}"})


def build(name: str, card: str = SAMPLE_CARD):
    env = RulesSource()
    cfg, own_goals, extra, registry = load_agent(name)
    report = json.load(open(os.path.join(HERE, "common", "report-format.json"), encoding="utf8"))

    goals = list(own_goals)                                            # priority 1..9: the agent's own goals
    for i, h in enumerate(cfg.get("house_rules_sections", [])):       # 20..: shared process (house rules)
        title, body = env.house_section(h)
        goals.append(Goal(20 + i, f"HOUSE RULE — {title}", body))
    if extra:
        goals.append(Goal(40, "UI STANDARDS (not yet in CLAUDE.md)", extra.split("\n", 1)[1].strip()))
    for n in cfg.get("claude_md_sections", []):                       # 100+N: ERP rules, fresh
        title, body = env.claude_section(int(n))
        goals.append(Goal(100 + int(n), f"ERP RULE — CLAUDE.md {title}", body))

    memory = Memory()
    memory.add_memory({"type": "user", "content": "TASK CARD:\n" + card})

    lang = ErpAgentLanguage(cfg, report)
    prompt = lang.construct_prompt(registry.get_actions(), env, goals, memory)
    return prompt, goals


def as_text(prompt: Prompt) -> str:
    head = f"<!-- built by .claude/agent-framework/build_prompt.py — rules: {prompt.metadata['rules']} -->\n"
    return head + "\n\n".join(f"===== {m['role'].upper()} =====\n{m['content']}" for m in prompt.messages)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("agent")
    ap.add_argument("--card")
    ap.add_argument("--out")
    a = ap.parse_args()
    try:
        card = open(a.card, encoding="utf8").read() if a.card else SAMPLE_CARD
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
