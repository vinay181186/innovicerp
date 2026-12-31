// ERP agent guard — owner-approved locks for THE AGENT LOOP (2026-11-25).
// One script, four modes (argv[2]):
//   card   PreToolUse  Agent|Task  → refuse an ERP agent whose brief lacks the 5-line card,
//                                    or whose BUILT agent file has a stale RULES-STAMP
//   start  SubagentStart           → bind the brief's WORKTREE to the new agent id
//   action PreToolUse  Edit|Write|NotebookEdit|Bash (inside ERP agents only)
//                                  → block git writes, PROD, innovicerp, ~/.claude, other
//                                    agents' folders, files outside the briefed WORKTREE
//   fail   PostToolUseFailure      → same error a 2nd time: warn; 3rd time: tell it to stop
//   budget PostToolUse             → at the warn limit tell it to finish and report BUDGET
//                                    SIZE: M brief → warn 80, hard stop 120 (action mode refuses tools);
//                                    otherwise warn 150 (deploy-gate 80), maxTurns 200 / 100 hard-stops
// Builder agents (erp-backend, erp-frontend, form-behaviour, legacy-page-refactor) also need a
// precise brief (owner D3, 2026-12-11): FILES with file:line, PATTERN (file:line to copy),
// CONTRACT (the packages/shared type, committed = locked; or "none — <reason>").
// Only the 11 ERP agents are guarded; the main session and built-in helpers are untouched.
// Any internal error → allow (a broken guard must never stop real work). Blocks are logged
// to ~/.claude/agent-guard-log.tsv.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const HOME = os.homedir();
const STATE = path.join(HOME, '.claude', 'hooks', 'state');
const LOG = path.join(HOME, '.claude', 'agent-guard-log.tsv');
const ERP_ROOT = 'c:/innovic_projects/innovic-erp/';

const ERP_AGENTS = new Set([
  'bug-tracer', 'erp-backend', 'erp-deploy-gate', 'erp-frontend', 'erp-module-auditor',
  'erp-test', 'erp-work-orchestrator', 'form-behaviour', 'legacy-canonical-mapper',
  'legacy-page-refactor', 'page-registry-builder',
]);

// Folder each agent may EDIT, relative to its worktree root. null = anywhere in the worktree.
const OWN = {
  'erp-frontend': { allow: ['apps/web/'], deny: ['apps/web/e2e/'] },
  'legacy-page-refactor': { allow: ['apps/web/src/'] },
  'form-behaviour': { allow: ['apps/web/src/'] },
  'erp-backend': { allow: ['apps/api/'] },
  // page-open.spec.ts is the release script's safety check (docs/BUILD-GUIDE.md §23) — erp-test may not weaken it (2026-12-01).
  'erp-test': { allow: ['apps/web/e2e/'], deny: ['apps/web/e2e/page-open.spec.ts'] },
  'page-registry-builder': { allow: ['docs/page-registry.yaml'] },
  'erp-work-orchestrator': { allow: ['docs/page-registry.yaml'] },
  'bug-tracer': { allow: null },
};

const CARD = ['GOAL', 'FILES', 'WORKTREE', 'DONE TEST', 'LIMITS'];
// Agents that write app code: their brief must carry the plan's trace (owner D3, 2026-12-11).
const BUILDERS = new Set(['erp-backend', 'erp-frontend', 'form-behaviour', 'legacy-page-refactor']);
const FILE_LINE = /[\w@./\\-]+\.[a-z]{1,5}:\d+/i; // apps/web/src/x.tsx:42
// Action limits per job size (owner D3): a fuse, not a target.
const LIMITS = { M: { warn: 80, stop: 120 } };
const CARD_TEMPLATE =
  'GOAL:      <one sentence>\nFILES:     <exact files / folders>\nWORKTREE:  <absolute path, never innovicerp>\n' +
  'DONE TEST: <how we know it works>\nLIMITS:    <what it must not touch>';

const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase()
  .replace(/^\/([a-z])\//, '$1:/');
const isTemp = (p) => /\/appdata\/local\/temp\//.test(p) || p.startsWith('/tmp/');

function log(cols) {
  try { fs.appendFileSync(LOG, [new Date().toISOString(), ...cols].join('\t').replace(/\n/g, ' ') + '\n'); } catch {}
}
function ensureState() { try { fs.mkdirSync(STATE, { recursive: true }); } catch {} }
function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
function cleanup() {
  try {
    const cut = Date.now() - 2 * 86400e3;
    for (const f of fs.readdirSync(STATE)) {
      const p = path.join(STATE, f);
      if (fs.statSync(p).mtimeMs < cut) fs.unlinkSync(p);
    }
  } catch {}
}

function deny(input, reason, rule) {
  log(['BLOCK', input.agent_type || 'main', rule, input.tool_name || '', reason.slice(0, 160), input.session_id || '']);
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }));
  process.exit(0);
}

// ---------- card ----------
function cardWorktree(prompt) {
  const m = prompt.match(/^\s*\**WORKTREE\**\s*:\s*\**\s*`?([^`\n*]+)`?/im);
  return m ? m[1].trim() : '';
}
// The text of one card line ("FILES: ..." up to the next card line or blank line).
function cardLine(prompt, key) {
  const re = new RegExp(`^\\s*[-*>]*\\s*\\**${key.replace(' ', '\\s+')}\\**\\s*:([\\s\\S]*?)(?=\\n\\s*\\n|\\n\\s*[-*>]*\\s*\\**[A-Z][A-Z ]{2,}\\**\\s*:|$(?![\\s\\S]))`, 'im');
  const m = prompt.match(re);
  return m ? m[1].replace(/[`*]/g, '').trim() : null;
}
function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] });
}
// D3 + P3: a builder brief names exact lines, the pattern to copy and the locked shared type.
function briefProblems(prompt, wt) {
  const bad = [];
  const files = cardLine(prompt, 'FILES') || '';
  if (!FILE_LINE.test(files)) bad.push('FILES has no file:line (e.g. apps/web/src/modules/x/list.tsx:42) — give the lines the plan traced');
  const pattern = cardLine(prompt, 'PATTERN');
  if (pattern === null) bad.push('PATTERN line missing — the existing code to copy, as file:line');
  else if (!FILE_LINE.test(pattern)) bad.push('PATTERN has no file:line');
  const contract = cardLine(prompt, 'CONTRACT');
  if (contract === null) bad.push('CONTRACT line missing — the packages/shared type both sides use, or "none — <reason>"');
  else if (/^none\b/i.test(contract)) { if (contract.replace(/^none\W*/i, '').length < 8) bad.push('CONTRACT "none" needs a reason'); }
  else if (!/packages[\\/]shared[\\/]/i.test(contract)) bad.push('CONTRACT must name the packages/shared file and type');
  else if (wt) {
    try { // locked = committed in the agent's worktree
      if (git(wt, ['status', '--porcelain', '--', 'packages/shared']).trim()) bad.push(`packages/shared has uncommitted changes in ${wt} — commit (lock) the contract before starting agents`);
      const sha = (contract.match(/\b[0-9a-f]{7,40}\b/) || [])[0];
      if (sha) { try { git(wt, ['merge-base', '--is-ancestor', sha, 'HEAD']); } catch { bad.push(`CONTRACT commit ${sha} is not in ${wt}`); } }
    } catch { /* not a git folder → no opinion */ }
  }
  return bad;
}
// Helpers an ERP agent may start: read-only ones. general-purpose (or no type) can edit and is
// not guarded, so an ERP agent must use the ERP agent that owns the folder instead (2026-12-01).
const READ_HELPERS = new Set(['Explore', 'Plan', 'claude-code-guide', 'web-fetch']);

function branchOf(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'branch', '--show-current'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return ''; } // not a git folder / git missing → no opinion
}

// ---------- fresh rules (step 2, owner 2026-12-01) ----------
// An agent file BUILT by .claude/agent-framework/build_prompt.py carries a RULES-STAMP line: the git
// blob ids of docs/BUILD-GUIDE.md and _house-rules.md it was built from. If origin/test has a different
// version, the agent would run on old rules → refuse until it is rebuilt. Hand-written agent files
// (no stamp) are not checked. Any error (no git, no ref) → allow.
function staleRules(type) {
  try {
    const dir = process.env.ERP_GUARD_AGENTS_DIR || path.join(HOME, '.claude', 'agents');
    const text = fs.readFileSync(path.join(dir, `${type}.md`), 'utf8');
    const m = text.match(/RULES-STAMP:\s*(?:guide|claude)=([0-9a-f]{7,40})\s+house=([0-9a-f]{7,40})/);
    if (!m) return '';
    const out = execFileSync('git', ['-C', fs.realpathSync(dir), 'rev-parse', 'origin/test:docs/BUILD-GUIDE.md',
      'origin/test:.claude/agents/_house-rules.md'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().split(/\s+/);
    if (out.length !== 2) return '';
    const bad = [];
    if (!out[0].startsWith(m[1])) bad.push('docs/BUILD-GUIDE.md');
    if (!out[1].startsWith(m[2])) bad.push('_house-rules.md');
    return bad.join(' and ');
  } catch { return ''; }
}

function modeCard(input) {
  const ti = input.tool_input || {};
  const type = ti.subagent_type || '';
  const caller = input.agent_type || '';
  if (ERP_AGENTS.has(caller) && !ERP_AGENTS.has(type) && !READ_HELPERS.has(type)) {
    deny(input, `Blocked: ${caller} may not start "${type || 'general-purpose'}" — it can edit files and the guard does not watch it. ` +
      'Send code work to the ERP agent that owns the folder (erp-backend for apps/api, erp-frontend for apps/web) with the 5-line task card. ' +
      `Read-only helpers allowed: ${[...READ_HELPERS].join(', ')}.`, 'HELPER');
  }
  if (!ERP_AGENTS.has(type)) return;
  const prompt = String(ti.prompt || '');
  const missing = CARD.filter((k) => !new RegExp(`^\\s*[-*>]*\\s*\\**${k.replace(' ', '\\s+')}\\**\\s*:`, 'im').test(prompt));
  if (missing.length) {
    deny(input, `ERP agent "${type}" not started: the brief is missing the task-card line(s) ${missing.join(', ')}. ` +
      `Start the brief with all five lines (owner rule, THE AGENT LOOP):\n${CARD_TEMPLATE}`, 'CARD');
  }
  const wt = norm(cardWorktree(prompt)).replace(/\/$/, '');
  const size = ((cardLine(prompt, 'SIZE') || '').match(/^[SML]\b/i) || [''])[0].toUpperCase();
  if (size === 'S') {
    deny(input, `ERP agent "${type}" not started: SIZE S jobs use no agents — the main session edits, typechecks the affected package, lints the changed files and runs /code-review low. Re-size to M if agents are needed.`, 'CARD-SIZE');
  }
  if (BUILDERS.has(type)) {
    const bad = briefProblems(prompt, wt);
    if (bad.length) deny(input, `ERP agent "${type}" not started: the brief is not precise enough (owner rule D3 — agents must not re-search what the plan traced):\n- ${bad.join('\n- ')}\n` +
      'Add to the card:\nFILES:     <file:line list from the plan>\nPATTERN:   <file:line of the code to copy>\nCONTRACT:  <packages/shared/src/schemas/x.ts TypeName [commit]>  (or "none — <reason>")\nSIZE:      M | L', 'CARD-BRIEF');
  }
  if (/\/innovicerp(\/|$)/.test(wt + '/')) {
    deny(input, `ERP agent "${type}" not started: WORKTREE is innovicerp (the main checkout). Use a wt-* worktree on test.`, 'CARD-WT');
  }
  if (wt && branchOf(wt) === 'main') {
    deny(input, `ERP agent "${type}" not started: WORKTREE ${wt} is on branch main. Work happens on test or a feature branch; main changes only through the release script.`, 'CARD-MAIN');
  }
  // A helper started by an ERP agent works in the SAME worktree as its parent.
  if (ERP_AGENTS.has(caller) && input.agent_id) {
    const parent = readJson(path.join(STATE, `bind-${input.agent_id}.json`), null);
    if (parent && parent.worktree && wt !== parent.worktree) {
      deny(input, `Blocked: ${caller} started ${type} with WORKTREE ${wt || '(none)'}; it must be your own WORKTREE ${parent.worktree}.`, 'CARD-WT');
    }
  }
  const stale = staleRules(type);
  if (stale) {
    deny(input, `ERP agent "${type}" not started: RULES STALE — ${stale} changed on test after its agent file was built, ` +
      'so it would work to old rules. Main session: run `python .claude/agent-framework/build_prompt.py ' + type +
      ' --install` in a worktree on test, commit + push to test, then re-pin wt-agents (git -C wt-agents checkout --detach origin/test).', 'RULES-STALE');
  }
  ensureState();
  const f = path.join(STATE, `brief-${input.session_id}-${type}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`);
  try { fs.writeFileSync(f, JSON.stringify({ worktree: wt, type, size, at: Date.now() })); } catch {}
  log(['CARD-OK', type, wt, input.session_id || '']);
}

// ---------- start ----------
function modeStart(input) {
  const type = input.agent_type || '';
  if (!ERP_AGENTS.has(type) || !input.agent_id) return;
  ensureState(); cleanup();
  let files = [];
  try {
    files = fs.readdirSync(STATE).filter((f) => f.startsWith(`brief-${input.session_id}-${type}-`)).sort();
  } catch {}
  for (const f of files) {
    try {
      fs.renameSync(path.join(STATE, f), path.join(STATE, `bind-${input.agent_id}.json`)); // atomic claim
      return;
    } catch { /* another agent claimed it */ }
  }
}

// ---------- action ----------
const GIT_WRITE = /\bgit\b(?:\s+-[cC]\s+\S+)*\s+(commit|push|reset|checkout|switch|stash|merge|rebase|add|restore|clean|cherry-pick|revert|tag|am|apply|rm|mv|worktree\s+(?:add|remove|move)|branch\s+-[dDmMfc])\b/;
const PROD = [
  [/DB_TARGET\s*=\s*['"]?PROD/i, 'DB_TARGET=PROD'],
  [/ctbrlcdwfddhlscnoyos/i, 'the PRODUCTION Supabase project'],
  [/drizzle-kit\s+(migrate|push|drop|up|generate)/i, 'drizzle-kit migrate/push/generate'],
  [/\bdb:(push|seed|migrate|reset|generate)\b/i, 'db:push / seed / migrate / generate'],
  [/release-prod\.sh/i, 'the PROD release script'],
];
// Never run by an agent (owner 2026-12-01): seeding refills the TEST database; the api suite
// writes to the TEST ledger (main session only). Web tests, typecheck and lint stay allowed.
const BANNED = [
  [/\b(pnpm|npm|yarn)\b[^|;&]*\b(run\s+)?seed\b/i, 'seeding the database (pnpm seed)'],
  [/\btsx\b[^|;&]*\bseed[\w.-]*\.ts\b/i, 'seeding the database (seed.ts)'],
  // "test" must be the script run right after the filter (a path like .../test.env is not the suite — 2026-12-01)
  [/\b(pnpm|npm|yarn)\b[^|;&]*(--filter|-F)\s+['"]?(@innovic\/)?api['"]?\s+((run\s+)?test(?!:unit)\b|(exec\s+)?vitest\b|exec\b[^|;&]*\bvitest\b)/i, 'the api test suite'],
  [/\bapps[\\/]+api\b[^|;&]*&&\s*(pnpm|npm|npx|yarn)\s+(run\s+)?(test(?!:unit)|vitest)\b/i, 'the api test suite'],
  [/\bpnpm\s+(-r|--recursive)\s+(run\s+)?test\b/i, 'the whole test suite (includes the api suite)'],
];
const SHELL_WRITE = /(\bsed\s+-i|\s>>?\s*\S|\btee\b|\bcp\b|\bmv\b|\brm\b|\bSet-Content\b|\bOut-File\b|\bAdd-Content\b|\bRemove-Item\b|\bNew-Item\b|writeFileSync|\bperl\s+-pi)/i;

function checkPath(input, raw) {
  const type = input.agent_type;
  const p = norm(raw);
  if (!p) return;
  if (isTemp(p)) return;
  if (p.includes('/innovicerp/') || p.endsWith('/innovicerp')) deny(input, `Blocked: ${type} may not change files in innovicerp (the main checkout, other terminal). Work in your WORKTREE.`, 'INNOVICERP');
  if (p.startsWith(norm(HOME) + '/.claude/')) deny(input, `Blocked: ${type} may not change Claude settings, hooks or agent files (${raw}).`, 'CLAUDE-DIR');
  if (!p.startsWith(ERP_ROOT)) deny(input, `Blocked: ${raw} is outside the ERP workspace. Agents edit only inside their WORKTREE (or a temp folder).`, 'OUTSIDE');

  const bind = readJson(path.join(STATE, `bind-${input.agent_id}.json`), null);
  let root = bind && bind.worktree ? bind.worktree + '/' : '';
  if (root && !p.startsWith(root)) deny(input, `Blocked: ${raw} is outside your WORKTREE (${bind.worktree}). Edit only inside the worktree named in your brief.`, 'WORKTREE');
  if (!root) { const m = p.match(/^c:\/innovic_projects\/innovic-erp\/[^/]+\//); root = m ? m[0] : ERP_ROOT; }
  const rel = p.slice(root.length);
  const own = OWN[type];
  if (!own) deny(input, `Blocked: ${type} is a read-only agent and may not edit files.`, 'READONLY');
  if (own.allow && !own.allow.some((a) => rel.startsWith(a))) deny(input, `Blocked: ${type} may edit only ${own.allow.join(', ')} (folder ownership). ${rel} belongs to another agent — STOP and report the exact edit you would make.`, 'OWNERSHIP');
  if (own.deny && own.deny.some((a) => rel.startsWith(a))) deny(input, `Blocked: ${rel} is owned by another agent (folder ownership). STOP and report the exact edit you would make.`, 'OWNERSHIP');
}

// Files a shell command WRITES to (not the ones it only reads).
function shellTargets(cmd) {
  const out = [];
  const unq = (s) => s.replace(/^['"]|['"]$/g, '');
  for (const seg of cmd.split(/&&|\|\||;|\|/)) {
    const s = seg.trim();
    for (const m of s.matchAll(/(?:^|[^0-9&>])>>?\s*([^\s;&|<>]+)/g)) if (!/^&\d|^\/dev\/null$|^nul$/i.test(m[1])) out.push(unq(m[1]));
    const words = s.split(/\s+/).map(unq).filter(Boolean);
    const cmdName = (words[0] || '').toLowerCase();
    const args = words.slice(1).filter((w) => !w.startsWith('-') && !/^[<>]/.test(w));
    if (['cp', 'mv'].includes(cmdName) && args.length >= 2) out.push(args[args.length - 1]);
    else if (cmdName === 'tee') out.push(...args);
    else if (['rm', 'remove-item', 'set-content', 'out-file', 'add-content', 'new-item'].includes(cmdName)) out.push(...args);
    else if (cmdName === 'sed' && /\s-i\b/.test(s)) out.push(...args.slice(1));
    else if (cmdName === 'perl' && /\s-p?i\b/.test(s)) out.push(...args.slice(1));
  }
  return out.filter((t) => /[\\/.]/.test(t));
}

// Same rules as checkPath, for a path that may be relative ("apps/api/x.ts").
function checkShellTarget(input, raw) {
  const p = norm(raw);
  if (/^[a-z]:\//.test(p) || p.startsWith('/')) return checkPath(input, raw);
  const m = p.match(/(?:^|\/)((?:apps|packages|docs|release|\.github|\.claude)\/.*)$/);
  if (!m) return; // a plain file name in the current folder: folder unknown, Edit/Write rules still apply
  const own = OWN[input.agent_type];
  const rel = m[1];
  if (!own) deny(input, `Blocked: ${input.agent_type} is a read-only agent and may not write files (${raw}).`, 'READONLY');
  if (own.allow && !own.allow.some((a) => rel.startsWith(a))) deny(input, `Blocked: shell write to ${rel} — ${input.agent_type} may change only ${own.allow.join(', ')} (folder ownership). STOP and report the exact change you would make.`, 'OWNERSHIP');
  if (own.deny && own.deny.some((a) => rel.startsWith(a))) deny(input, `Blocked: shell write to ${rel} — not yours to change (folder ownership). STOP and report the exact change you would make.`, 'OWNERSHIP');
}

function modeAction(input) {
  const type = input.agent_type || '';
  if (!ERP_AGENTS.has(type)) return; // main session + built-in helpers: not guarded
  const ti = input.tool_input || {};
  ensureState();
  // count real actions per agent (logged at SubagentStop)
  const cf = path.join(STATE, `count-${input.agent_id}.json`);
  const c = readJson(cf, { n: 0 }); c.n++; try { fs.writeFileSync(cf, JSON.stringify(c)); } catch {}
  const lim = limitsFor(input);
  // The final report itself is a tool call (SubagentHandback) — never block it.
  if (lim.stop && c.n > lim.stop && !/handback/i.test(input.tool_name || '')) {
    deny(input, `THE AGENT LOOP: BUDGET STOP — ${c.n - 1} actions used (hard limit ${lim.stop} for a SIZE ${lim.size} job). ` +
      'No more tools. Write your final report NOW: DONE (what is finished, with proof), LEFT (what is not done), ' +
      'BLOCKED (what stopped you), then the LOOP block with "Stopped: BUDGET". The main session continues the rest.', 'BUDGET-STOP');
  }

  if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell') {
    const cmd = String(ti.command || '');
    if (GIT_WRITE.test(cmd)) deny(input, `Blocked: agents never run git that changes the repo (${cmd.match(GIT_WRITE)[0]}). Leave the files changed and say in your report what the main session must commit.`, 'GIT');
    if (/\bgit\b[^|;&]*\bpush\b[^|;&]*\bmain\b/.test(cmd)) deny(input, 'Blocked: pushing to main. Production goes only through release/release-prod.sh, run by the main session.', 'PROD');
    for (const [re, what] of PROD) if (re.test(cmd)) deny(input, `Blocked: ${what} — agents never touch PRODUCTION or run schema push/seed. TEST migrations go through apply-sql.ts without DB_TARGET=PROD.`, 'PROD');
    if (/innovicerp/i.test(cmd) && SHELL_WRITE.test(cmd)) deny(input, 'Blocked: shell command writes into innovicerp (the main checkout). Work in your WORKTREE.', 'INNOVICERP');
    if (/\.claude[\\/](settings|hooks|agents|CLAUDE\.md)/i.test(cmd) && SHELL_WRITE.test(cmd)) deny(input, 'Blocked: agents may not change Claude settings, hooks or agent files.', 'CLAUDE-DIR');
    for (const [re, what] of BANNED) if (re.test(cmd)) deny(input, `Blocked: ${what} — agents never run this. Say in your report what should be run; the main session decides.`, 'BANNED');
    // A shell write is held to the same folder rules as Edit/Write (2026-12-01).
    if (SHELL_WRITE.test(cmd)) for (const tgt of shellTargets(cmd)) checkShellTarget(input, tgt);
    return;
  }
  if (['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(input.tool_name)) {
    checkPath(input, ti.file_path || ti.notebook_path || '');
  }
}

// ---------- budget ----------
const SOFT = { 'erp-deploy-gate': 80 };
// Limits for this agent: SIZE from its brief (bound at start), else the per-type default.
function limitsFor(input) {
  const type = input.agent_type || '';
  const bind = readJson(path.join(STATE, `bind-${input.agent_id}.json`), null);
  const size = (bind && bind.size) || '';
  if (LIMITS[size] && type !== 'erp-deploy-gate') return { size, warn: LIMITS[size].warn, stop: LIMITS[size].stop };
  return { size, warn: SOFT[type] || 150, stop: 0 };
}
function modeBudget(input) {
  const type = input.agent_type || '';
  if (!ERP_AGENTS.has(type) || !input.agent_id) return;
  const lim = limitsFor(input);
  const soft = lim.warn;
  const n = (readJson(path.join(STATE, `count-${input.agent_id}.json`), { n: 0 }).n) || 0;
  if (n < soft || (n - soft) % 10 !== 0) return; // at the limit, then every 10 actions after
  if (n === soft) log(['BUDGET', type, String(n), input.session_id || '']);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
    additionalContext: `THE AGENT LOOP: BUDGET reached — ${n} actions used (warn limit ${soft}` +
      (lim.stop ? `, tools stop at ${lim.stop}` : '') + '). Finish only the step you are on, ' +
      'then write your final report now: DONE (finished, with proof), LEFT (not done), BLOCKED (what stopped you), ' +
      'and end with the LOOP block (Stopped: BUDGET). The main session will continue the rest.' } }));
}

// ---------- fail ----------
function modeFail(input) {
  const type = input.agent_type || '';
  if (!ERP_AGENTS.has(type) || !input.agent_id) return;
  ensureState();
  const sig = String(input.error || '').replace(/\d+(\.\d+)?\s*ms/g, '').replace(/0x[0-9a-f]+/gi, '').slice(0, 300);
  const key = crypto.createHash('sha1').update(input.tool_name + '|' + sig).digest('hex').slice(0, 12);
  const f = path.join(STATE, `fail-${input.agent_id}.json`);
  const s = readJson(f, {}); s[key] = (s[key] || 0) + 1;
  try { fs.writeFileSync(f, JSON.stringify(s)); } catch {}
  const n = s[key];
  let msg = '';
  if (n === 2) msg = 'THE AGENT LOOP: this is the SAME error a 2nd time. Change your approach now — do not repeat the same action.';
  if (n >= 3) {
    msg = `THE AGENT LOOP: SAME ERROR ${n} times. STOP now. Do not try again. Write your final report with "Stopped: SAME ERROR", the error text, and what you tried.`;
    log(['SAME-ERROR', type, String(n), input.tool_name, sig.slice(0, 120), input.session_id || '']);
  }
  if (msg) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: msg } }));
}

let raw = '';
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch { process.exit(0); }
  try {
    const mode = process.argv[2];
    if (mode === 'card') modeCard(input);
    else if (mode === 'start') modeStart(input);
    else if (mode === 'action') modeAction(input);
    else if (mode === 'fail') modeFail(input);
    else if (mode === 'budget') modeBudget(input);
  } catch (e) {
    log(['GUARD-ERROR', input.agent_type || '', String(e && e.message).slice(0, 160)]);
  }
  process.exit(0);
});
