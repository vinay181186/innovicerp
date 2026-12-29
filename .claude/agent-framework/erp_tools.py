"""
Our own ERP tools — Coursera course 2, module 4 (@register_tool) + module 2 ("Tool Descriptions and Naming").
Served to Claude Code by mcp_server.py (step 5, owner 2026-12-01).

Every tool is READ-ONLY and, except code_map (which reads the worktree you name), reads origin/test through git (never a stale worktree copy), so any agent in
any worktree gets the same, current answer. Names say what the tool does; each description says when to
use it and what comes back (course M2: the model only knows a tool by its name and description).
"""
import re
import subprocess
from pathlib import Path

from build_prompt import BuildError, RulesSource
from framework import register_tool

LIMIT = 8000          # characters per answer — keeps the agent's context small


def _src():
    return RulesSource()


def _cut(text: str, limit: int = LIMIT) -> str:
    return text if len(text) <= limit else text[:limit] + f"\n… cut at {limit} characters — ask a narrower question."


def _snake(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


@register_tool(tags=["rules"])
def erp_rule(section: int) -> str:
    """Return one section of the ERP build guide (docs/BUILD-GUIDE.md) exactly as it is on the test branch today.
    Use it when your instructions point to a section ("§20", "Section 24") and you need the full rule,
    or to check a rule before you act. Example: section=20 → the five write-safety rules.
    Returns the section title and text, or an error naming the section that does not exist."""
    try:
        title, body = _src().guide_section(int(section))
    except BuildError as e:
        return f"ERROR: {e}"
    return _cut(f"docs/BUILD-GUIDE.md {title} (origin/test)\n\n{body}")


@register_tool(tags=["names"])
def naming_lookup(words: str) -> str:
    """Look up the ONE approved name for a fact or document in docs/NAMING.md (§18) BEFORE you
    write a screen label, column header, field name or document code. Give one or more words, e.g.
    "client po line" or "drawing rev". Returns every register row containing ALL the words (screen label,
    field name, names that are banned), or "no row" — then the name is new and must be added to NAMING.md."""
    src = _src()
    text = src._git("show", f"{src.ref}:docs/NAMING.md")
    want = [w.lower() for w in words.split() if w.strip()]
    if not want:
        return "ERROR: give at least one word."
    rows, section = [], ""
    for line in text.splitlines():
        if line.startswith("## "):
            section = line[3:].strip()
        if line.startswith("|") and not re.match(r"^\|\s*-", line):
            low = line.lower()
            if all(w in low for w in want):
                cells = [c.strip() for c in line.strip().strip("|").split("|")]
                rows.append(f"[{section}] " + " | ".join(cells))
    if not rows:
        return f'no row in docs/NAMING.md has all of: {", ".join(want)}. If this is a new fact, add its row (§18).'
    return _cut(f"{len(rows)} row(s) in docs/NAMING.md (origin/test):\n" + "\n".join(rows[:25]))


@register_tool(tags=["pages"])
def code_map(ask: str, worktree: str) -> str:
    """Show which files and lines belong to a screen, function, file or figure, made from the code of the worktree
    now. Use it BEFORE you search or open files. ask = screen words ("job card edit"), a page address
    ("/plans"), a function name, a file path, or a figure as table.field ("job_cards.due_date"). worktree = the
    absolute path in your brief. Returns rules files, web parts, server functions with lines, tables written,
    database triggers and views, other screens and tests; or a list of close names to ask again with."""
    root = Path(worktree)
    script = root / "scripts" / "code-map.mjs"
    if not script.is_file():
        return f"ERROR: {script} does not exist. Give the absolute path of a worktree that has origin/test merged in."
    r = subprocess.run(["node", str(script), ask], capture_output=True, text=True, encoding="utf-8", timeout=90)
    return _cut(r.stdout.strip() or f"ERROR: {r.stderr.strip()[-600:]}", 20000)


@register_tool(tags=["writes"])
def find_writers(field: str) -> str:
    """List every place in the API code (apps/api/src on test; tests and SQL migrations left out) that mentions a business
    number or status field — both camelCase and snake_case, e.g. field="completedQty" also finds
    completed_qty. Use it BEFORE adding any write to that field (§20.1: one number, one writer):
    reuse the existing writer instead of adding a second. Lines that look like writes are marked WRITE?."""
    src = _src()
    names = sorted({field, _snake(field)})
    args = ["grep", "-n", "-w"]
    for n in names:
        args += ["-e", n]
    args += [src.ref, "--", "apps/api/src", ":!*.test.ts", ":!apps/api/src/db/migrations"]   # code only
    try:
        out = src._git(*args, cwd=src.repo)       # pathspecs are relative to the repo root
    except BuildError:
        return f"no line in apps/api/src mentions {' or '.join(names)}."
    lines = [l.split(":", 1)[1] if l.startswith(src.ref + ":") else l for l in out.splitlines()]
    # a write = the field used as a key in .set({...}) / .values({...}) ("completedQty: …"), assigned
    # ("completed_qty = …", "+=", "-="), but not compared (==, >=, <=, !=)
    alt = "|".join(re.escape(n) for n in names)
    write = re.compile(rf"\b({alt})\b\s*(:(?!:)|[+-]?=(?!=))(?<![<>!]=)", re.I)
    marked = [("WRITE? " if write.search(l.split(":", 2)[-1]) else "       ") + l.strip()[:220] for l in lines]
    marked.sort(key=lambda m: not m.startswith("WRITE?"))      # likely writers first
    head = f"{len(lines)} line(s) mention {' / '.join(names)} in apps/api/src (origin/test; tests + migrations excluded):\n"
    return _cut(head + "\n".join(marked[:120]))
