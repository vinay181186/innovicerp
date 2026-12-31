// Rules gate (owner 2026-12-29): no ERP code is changed before the rules of that document were read.
//   edit      PreToolUse  Edit|Write|MultiEdit  -> were docs/DECISIONS.md and the feature file read?
//             and Bash|PowerShell commands that change code files (sed -i, >, tee, cp, mv, rm, Set-Content,
//             git apply, a python/node script that writes). The common ways, not every possible one.
//             Then: was the code map (scripts/code-map.mjs) asked for these documents in the last day?
//             It also tells when test has newer rules than this folder (merge first).
//   read      PostToolUse Read                  -> remember what was read (by content, so a rule file
//                                                  that changed must be read again)
//   reset     SessionStart after a compaction   -> the text is gone from memory: read again
//   selftest  SessionStart                      -> says so when the gate does not work
// Which folder belongs to which feature file: docs/features/map.json in the same worktree.
// Switch: C:/Innovic_projects/innovic-erp/release/rules-mode.txt = off | warn | block (missing = block).
// An error inside the gate refuses changes to ERP code (apps/, packages/) and nothing else.
// Reading record: ~/.claude/rules-read.tsv (checked before a push to TEST by scripts/rules.mjs).
// Log: ~/.claude/rules-gate-log.tsv. Master copy: .claude/agent-loop/hooks/ in the repo.
// This file stays small and starts fast: the checks are in rules-gate-core.mjs.
import fs from 'node:fs';

const MODE_FILE = process.env.RULES_GATE_MODE_FILE || 'C:/Innovic_projects/innovic-erp/release/rules-mode.txt';
const WRITES = /(\bsed\b|\bperl\b|>|\btee\b|\bcp\b|\bmv\b|\brm\b|\btouch\b|\btruncate\b|\bpatch\b|\bgit\b[^\n]*\bapply\b|\bpython|\bpy\b|\bnode\b|-(?:Content|Item)\b|Out-File|WriteAll|\bdel\b|\bcopy\b|\bmove\b)/i;
const kind = process.argv[2];
let mode = 'block';
let raw = '';
try {
  mode = fs.readFileSync(MODE_FILE, 'utf8').trim().toLowerCase() || 'block';
} catch {
  /* no switch file = block */
}
if (kind === 'selftest') {
  // any failure here ends with an error code; the hook line then tells the AI
  const { shellTargets } = await import('./rules-gate-core.mjs');
  if (shellTargets('sed -i s/a/b/ apps/x.ts', 'C:/w')[0] !== 'C:/w/apps/x.ts') process.exit(1);
} else if (mode !== 'off' || kind !== 'edit') {
  try {
    raw = fs.readFileSync(0, 'utf8');
    const input = JSON.parse(raw);
    const cmd = input.tool_input?.command;
    const quick = kind === 'edit' && cmd !== undefined && !WRITES.test(cmd) && !/docs[\\/]|code-map/.test(cmd);
    if (!quick) (await import('./rules-gate-core.mjs')).run(kind, input, mode);
  } catch (e) {
    let ti = {};
    try {
      ti = JSON.parse(raw).tool_input ?? {};
    } catch {
      ti = { command: raw };
    }
    const code = /(^|[\\/\s"'=])(apps|packages)[\\/]/;
    const risky = ti.file_path ? code.test(ti.file_path) : WRITES.test(ti.command ?? '') && code.test(ti.command);
    if (kind === 'edit' && risky) {
      const text = `Rules gate: the gate itself has an error (${String(e?.message ?? e).slice(0, 200)}), so ERP code cannot be changed now. Tell the owner. Repair .claude/agent-loop/hooks/ and copy it to ~/.claude/hooks/. Only the owner may switch the gate off.`;
      const out = { hookEventName: 'PreToolUse' };
      if (mode === 'warn') out.additionalContext = text;
      else Object.assign(out, { permissionDecision: 'deny', permissionDecisionReason: text });
      process.stdout.write(JSON.stringify({ hookSpecificOutput: out }));
    }
  }
}
