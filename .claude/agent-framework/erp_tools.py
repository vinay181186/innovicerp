"""
Our own ERP tools — Coursera course 2, module 4 (@register_tool) + module 2 ("Tool Descriptions and Naming").
Served to Claude Code by mcp_server.py (step 5, owner 2026-12-01).

Every tool is READ-ONLY and reads origin/test through git (never a stale worktree copy), so any agent in
any worktree gets the same, current answer. Names say what the tool does; each description says when to
use it and what comes back (course M2: the model only knows a tool by its name and description).
"""
import re

from build_prompt import BuildError, RulesSource
from framework import register_tool

LIMIT = 8000          # characters per answer — keeps the agent's context small


def _src():
    return RulesSource()


def _cut(text: str) -> str:
    return text if len(text) <= LIMIT else text[:LIMIT] + f"\n… cut at {LIMIT} characters — ask a narrower question."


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
def page_lookup(name: str) -> str:
    """Find an ERP page in docs/page-registry.yaml by any part of its name, route or React file, e.g.
    "Vendor", "/grn" or "grn-list". Use it to learn which React file, route, module and legacy render
    function belong to a screen before you open files. Returns up to 10 matching registry entries."""
    src = _src()
    text = src._git("show", f"{src.ref}:docs/page-registry.yaml")
    blocks = re.split(r"(?m)^(?=  - )", text)
    key = name.lower()
    hits = [b.rstrip() for b in blocks[1:] if key in b.lower()]
    # entries whose page_name / route / react_file match come first; a match only in notes comes last
    hits.sort(key=lambda b: 0 if re.search(r"(?m)^\s+(page_name|route|react_file):.*" + re.escape(key), b.lower()) else 1)
    if not hits:
        return f'no page in docs/page-registry.yaml mentions "{name}".'
    return _cut(f"{len(hits)} page(s) match \"{name}\" (showing up to 10):\n\n" + "\n\n".join(hits[:10]))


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
