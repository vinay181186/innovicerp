// Test suite for erp-agent-guard.mjs and check-loop-block.mjs — pipes sample hook inputs.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Tests the repo copy by default; pass a folder to test another copy (e.g. ~/.claude/hooks).
const DIR = process.argv[2] || fileURLToPath(new URL('../hooks/', import.meta.url));
const G = DIR + '/erp-agent-guard.mjs';
const L = DIR + '/check-loop-block.mjs';
const SID = 'guardtest-' + Date.now();
// Tests never read the LIVE agent files (stamps / report sections); 7b and 6b point this at their own temp files.
const NO_AGENTS = path.join(os.tmpdir(), 'guardtest-no-agents');
process.env.ERP_GUARD_AGENTS_DIR = NO_AGENTS;
let pass = 0, fail = 0;
function readJsonSafe(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function run(script, mode, obj) {
  const r = spawnSync('node', mode ? [script, mode] : [script], { input: JSON.stringify(obj), encoding: 'utf8' });
  return r.stdout || '';
}
function t(name, expect, mode, obj) {
  const out = run(G, mode, obj);
  const r = out.includes('"deny"') ? 'BLOCK' : out.includes('additionalContext') ? 'WARN' : 'ALLOW';
  const ok = r === expect; ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${r.padEnd(6)} ${name}${ok ? '' : '   <-- expected ' + expect + ' ' + out.slice(0, 200)}`);
}
function x(name, expect, obj) {
  const out = run(L, null, obj);
  const r = out.includes('"block"') ? 'SENTBACK' : 'ACCEPT';
  const ok = r === expect; ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${r.padEnd(8)} ${name}${ok ? '' : '   <-- expected ' + expect}`);
}
const card = (type, prompt) => ({ session_id: SID, tool_name: 'Agent', tool_input: { subagent_type: type, prompt } });
// Builder briefs carry file:line, PATTERN and CONTRACT (owner D3, 2026-12-11).
const PRECISE = '\nPATTERN: apps/web/src/modules/so/list.tsx:40\nCONTRACT: none — style-only change, no data crosses api/web';
const CARD = 'GOAL: add column\nFILES: apps/web/src/a.tsx:12\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\nDONE TEST: shows on TEST\nLIMITS: no api' + PRECISE;
const CARD_MD = '**GOAL:** add column\n**FILES:** `apps/web/src/a.tsx:12`\n**WORKTREE:** `C:\\Innovic_projects\\innovic-erp\\wt-layout`\n**DONE TEST:** shows\n**LIMITS:** none\n**PATTERN:** `apps/web/src/b.tsx:9`\n**CONTRACT:** none — no shared data involved here';

console.log('--- 1. task card (agent start)');
t('ERP agent, full card', 'ALLOW', 'card', card('erp-frontend', CARD));
t('ERP agent, card in bold markdown', 'ALLOW', 'card', card('erp-backend', CARD_MD));
t('ERP agent, no card', 'BLOCK', 'card', card('erp-backend', 'add a column to clients'));
t('ERP agent, DONE TEST missing', 'BLOCK', 'card', card('erp-test', 'GOAL: x\nFILES: y\nWORKTREE: C:/a\nLIMITS: z'));
t('ERP agent, WORKTREE = innovicerp', 'BLOCK', 'card', card('erp-frontend', CARD.replace('wt-layout', 'innovicerp')));
t('Explore helper, no card', 'ALLOW', 'card', card('Explore', 'find x'));
t('general-purpose helper, no card', 'ALLOW', 'card', card('general-purpose', 'find x'));
// bind brief → agent A1 (erp-frontend, wt-layout)
run(G, 'start', { session_id: SID, agent_id: 'A1-' + SID, agent_type: 'erp-frontend', hook_event_name: 'SubagentStart' });

const A = (tool, ti) => ({ session_id: SID, agent_id: 'A1-' + SID, agent_type: 'erp-frontend', tool_name: tool, tool_input: ti });
const B = (tool, ti) => ({ session_id: SID, agent_id: 'B1-' + SID, agent_type: 'erp-backend', tool_name: tool, tool_input: ti });
const W = 'C:/Innovic_projects/innovic-erp/wt-layout/';

console.log('--- 2. erp-frontend actions (brief WORKTREE = wt-layout)');
t('edit apps/web/src file (Windows path)', 'ALLOW', 'action', A('Edit', { file_path: 'C:\\Innovic_projects\\innovic-erp\\wt-layout\\apps\\web\\src\\a.tsx' }));
t('edit apps/api (backend folder)', 'BLOCK', 'action', A('Edit', { file_path: W + 'apps/api/src/x.ts' }));
t('edit packages/shared', 'BLOCK', 'action', A('Edit', { file_path: W + 'packages/shared/src/x.ts' }));
t('write e2e spec (erp-test folder)', 'BLOCK', 'action', A('Write', { file_path: W + 'apps/web/e2e/x.spec.ts' }));
t('edit in a different worktree', 'BLOCK', 'action', A('Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-test/apps/web/src/a.tsx' }));
t('edit innovicerp', 'BLOCK', 'action', A('Edit', { file_path: 'C:/Innovic_projects/innovic-erp/innovicerp/apps/web/src/a.tsx' }));
t('edit ~/.claude/settings.json', 'BLOCK', 'action', A('Edit', { file_path: 'C:/Users/Asus/.claude/settings.json' }));
t('edit own agent file', 'BLOCK', 'action', A('Edit', { file_path: 'C:/Users/Asus/.claude/agents/erp-frontend.md' }));
t('write temp file', 'ALLOW', 'action', A('Write', { file_path: 'C:/Users/Asus/AppData/Local/Temp/x.txt' }));
t('read any file', 'ALLOW', 'action', A('Read', { file_path: W + 'apps/api/src/x.ts' }));
t('bash: git status', 'ALLOW', 'action', A('Bash', { command: 'git -C wt-layout status --short' }));
t('bash: git diff / log', 'ALLOW', 'action', A('Bash', { command: 'git diff HEAD -- apps/web && git log --oneline -3' }));
t('bash: git commit', 'BLOCK', 'action', A('Bash', { command: 'git add a.tsx && git commit -m x' }));
t('bash: git -C path push', 'BLOCK', 'action', A('Bash', { command: 'git -C C:/x push origin test' }));
t('bash: git stash', 'BLOCK', 'action', A('Bash', { command: 'git stash' }));
t('bash: git checkout -- file', 'BLOCK', 'action', A('Bash', { command: 'git checkout -- apps/web/src/a.tsx' }));
t('bash: pnpm build', 'ALLOW', 'action', A('Bash', { command: 'pnpm --filter web build' }));
t('bash: grep for "commit" word', 'ALLOW', 'action', A('Bash', { command: 'grep -rn "commit" apps/web/src | head' }));
t('bash: sed -i into innovicerp', 'BLOCK', 'action', A('Bash', { command: 'sed -i s/a/b/ ../innovicerp/x.ts' }));
t('bash: read file in innovicerp', 'ALLOW', 'action', A('Bash', { command: 'cat ../innovicerp/CLAUDE.md | head' }));
t('bash: read house rules', 'ALLOW', 'action', A('Bash', { command: 'cat C:/Users/Asus/.claude/agents/_house-rules.md' }));
t('bash: write into ~/.claude/hooks', 'BLOCK', 'action', A('Bash', { command: 'echo x > C:/Users/Asus/.claude/hooks/a.mjs' }));

console.log('--- 3. erp-backend actions (no brief bound → any wt-* worktree)');
t('edit apps/api file', 'ALLOW', 'action', B('Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/api/src/x.ts' }));
t('edit apps/web (frontend folder)', 'BLOCK', 'action', B('Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/web/src/a.tsx' }));
t('apply-sql on TEST', 'ALLOW', 'action', B('Bash', { command: 'cd apps/api && npx tsx src/db/apply-sql.ts migrations/0263.sql' }));
t('apply-sql DB_TARGET=PROD', 'BLOCK', 'action', B('Bash', { command: 'DB_TARGET=PROD npx tsx src/db/apply-sql.ts m.sql' }));
t('drizzle-kit migrate', 'BLOCK', 'action', B('Bash', { command: 'npx drizzle-kit migrate' }));
t('pnpm db:push', 'BLOCK', 'action', B('Bash', { command: 'pnpm db:push' }));
t('PROD project ref in a command', 'BLOCK', 'action', B('Bash', { command: 'psql postgres://x@db.ctbrlcdwfddhlscnoyos.supabase.co' }));
t('release-prod.sh', 'BLOCK', 'action', B('Bash', { command: 'sh release/release-prod.sh' }));
t('git push origin main', 'BLOCK', 'action', B('Bash', { command: 'git push origin test:main' }));

console.log('--- 4. other agents + main session');
const G1 = (type, tool, ti) => ({ session_id: SID, agent_id: 'G1-' + SID, agent_type: type, tool_name: tool, tool_input: ti });
t('erp-deploy-gate tries an Edit', 'BLOCK', 'action', G1('erp-deploy-gate', 'Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/web/src/a.tsx' }));
t('erp-deploy-gate runs typecheck', 'ALLOW', 'action', G1('erp-deploy-gate', 'Bash', { command: 'pnpm -r typecheck' }));
t('erp-test writes e2e spec', 'ALLOW', 'action', G1('erp-test', 'Write', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/web/e2e/dc.spec.ts' }));
t('bug-tracer edits apps/api', 'ALLOW', 'action', G1('bug-tracer', 'Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/api/src/x.ts' }));
t('page-registry-builder writes registry', 'ALLOW', 'action', G1('page-registry-builder', 'Write', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/docs/page-registry.yaml' }));
t('MAIN session git commit (not guarded)', 'ALLOW', 'action', { session_id: SID, tool_name: 'Bash', tool_input: { command: 'git commit -m x' } });
t('Explore helper git commit (not guarded)', 'ALLOW', 'action', G1('Explore', 'Bash', { command: 'git commit -m x' }));

console.log('--- 4b. step 0 safety holes (2026-12-01)');
// 4. seed
t('pnpm seed', 'BLOCK', 'action', B('Bash', { command: 'pnpm seed' }));
t('pnpm --filter @innovic/api seed', 'BLOCK', 'action', B('Bash', { command: 'pnpm --filter @innovic/api seed' }));
t('cd apps/api && npm run seed', 'BLOCK', 'action', B('Bash', { command: 'cd apps/api && npm run seed' }));
t('tsx src/db/seed.ts', 'BLOCK', 'action', B('Bash', { command: 'npx tsx src/db/seed.ts' }));
t('grep seed (reading only)', 'ALLOW', 'action', B('Bash', { command: 'grep -rn seed apps/api/src/db' }));
// 5. api suite + drizzle-kit generate
t('pnpm --filter @innovic/api test', 'BLOCK', 'action', B('Bash', { command: 'pnpm --filter @innovic/api test' }));
t('pnpm -F api test', 'BLOCK', 'action', B('Bash', { command: 'pnpm -F api test' }));
t('cd apps/api && pnpm test', 'BLOCK', 'action', B('Bash', { command: 'cd apps/api && pnpm test' }));
t('cd apps/api && npx vitest run', 'BLOCK', 'action', B('Bash', { command: 'cd apps/api && npx vitest run' }));
t('pnpm -r test (whole suite)', 'BLOCK', 'action', B('Bash', { command: 'pnpm -r test' }));
t('api unit tests (no DB) allowed', 'ALLOW', 'action', B('Bash', { command: 'pnpm --filter @innovic/api test:unit' }));
t('TEST migration with a test.env path allowed', 'ALLOW', 'action', B('Bash', { command: 'DB_TARGET=TEST pnpm --filter @innovic/api exec dotenv -e ../../erp/test.env -- tsx src/db/apply-sql.ts src/db/migrations/0270_x.sql' }));
t('pnpm --filter @innovic/api run test', 'BLOCK', 'action', B('Bash', { command: 'pnpm --filter @innovic/api run test -- service' }));
t('pnpm --filter @innovic/api exec vitest', 'BLOCK', 'action', B('Bash', { command: 'pnpm --filter @innovic/api exec vitest run' }));
t('api exec dotenv … vitest', 'BLOCK', 'action', B('Bash', { command: 'pnpm --filter @innovic/api exec dotenv -e x.env -- vitest run' }));
t('web tests allowed', 'ALLOW', 'action', A('Bash', { command: 'pnpm --filter web test' }));
t('cd apps/web && pnpm test allowed', 'ALLOW', 'action', A('Bash', { command: 'cd apps/web && pnpm test' }));
t('typecheck allowed', 'ALLOW', 'action', A('Bash', { command: 'pnpm --filter web typecheck 2>&1 | tail -20' }));
t('drizzle-kit generate', 'BLOCK', 'action', B('Bash', { command: 'npx drizzle-kit generate' }));
t('pnpm db:generate', 'BLOCK', 'action', B('Bash', { command: 'pnpm db:generate' }));
// 6. shell writes into another agent's folder
t('frontend: cp into apps/api', 'BLOCK', 'action', A('Bash', { command: 'cp apps/web/src/a.ts apps/api/src/a.ts' }));
t('frontend: echo > apps/api file', 'BLOCK', 'action', A('Bash', { command: 'echo x > apps/api/src/x.ts' }));
t('frontend: sed -i on packages/shared', 'BLOCK', 'action', A('Bash', { command: "sed -i 's/a/b/' packages/shared/src/x.ts" }));
t('frontend: tee into e2e (erp-test folder)', 'BLOCK', 'action', A('Bash', { command: 'echo x | tee apps/web/e2e/x.spec.ts' }));
t('frontend: cp FROM apps/api into apps/web', 'ALLOW', 'action', A('Bash', { command: 'cp apps/api/src/a.ts apps/web/src/a.ts' }));
t('frontend: write own folder', 'ALLOW', 'action', A('Bash', { command: 'echo x > apps/web/src/x.ts' }));
t('frontend: output to temp', 'ALLOW', 'action', A('Bash', { command: 'grep -rn x apps/api > /tmp/out.txt' }));
t('frontend: 2>&1 is not a write', 'ALLOW', 'action', A('Bash', { command: 'cat apps/api/src/x.ts 2>&1 | head' }));
t('backend: rm apps/web file', 'BLOCK', 'action', B('Bash', { command: 'rm apps/web/src/a.tsx' }));
t('deploy-gate (read-only): echo > apps file', 'BLOCK', 'action', G1('erp-deploy-gate', 'Bash', { command: 'echo x > apps/web/src/a.ts' }));
t('bug-tracer: shell write anywhere in worktree', 'ALLOW', 'action', G1('bug-tracer', 'Bash', { command: 'echo x > apps/api/src/x.ts' }));
// 7. worktree on main (a temp git repo on branch main)
const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-main-'));
spawnSync('git', ['init', '-q', '-b', 'main', tmpRepo]);
spawnSync('git', ['-C', tmpRepo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x']);
t('card: WORKTREE on branch main', 'BLOCK', 'card', card('erp-frontend', CARD.replace('C:/Innovic_projects/innovic-erp/wt-layout', tmpRepo.replace(/\\/g, '/'))));
t('card: WORKTREE on a feature branch', 'ALLOW', 'card', card('erp-frontend', CARD));
fs.rmSync(tmpRepo, { recursive: true, force: true });
// 7b. fresh rules — RULES-STAMP on a BUILT agent file (step 2, 2026-12-01)
{
  const rr = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-rules-'));
  const g = (...a) => spawnSync('git', ['-C', rr, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
  spawnSync('git', ['init', '-q', '-b', 'test', rr]);
  fs.mkdirSync(path.join(rr, '.claude', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(rr, 'docs'));
  fs.writeFileSync(path.join(rr, 'docs', 'BUILD-GUIDE.md'), 'rules v1\n');
  fs.writeFileSync(path.join(rr, '.claude', 'agents', '_house-rules.md'), 'house v1\n');
  g('add', '-A'); g('commit', '-q', '-m', 'v1'); g('update-ref', 'refs/remotes/origin/test', 'HEAD');
  const blob = (p) => g('rev-parse', `origin/test:${p}`).stdout.trim();
  const c1 = blob('docs/BUILD-GUIDE.md'), h1 = blob('.claude/agents/_house-rules.md');
  const agents = path.join(rr, '.claude', 'agents');
  const put = (stamp) => fs.writeFileSync(path.join(agents, 'erp-frontend.md'), `---\nname: erp-frontend\n---\n${stamp}\nbody\n`);
  process.env.ERP_GUARD_AGENTS_DIR = agents;
  put(`<!-- RULES-STAMP: guide=${c1} house=${h1} -->`);
  const t0 = Date.now();
  t('stamp = origin/test rules → starts', 'ALLOW', 'card', card('erp-frontend', CARD));
  const ms = Date.now() - t0; const fast = ms < 1500; fast ? pass++ : fail++;
  console.log(`${fast ? 'PASS' : 'FAIL'} ${String(ms).padEnd(6)} card check with stamp takes ${ms} ms (limit 1500)`);
  put(`<!-- RULES-STAMP: guide=${c1.slice(0, 12)} house=${h1.slice(0, 12)} -->`);
  t('12-char stamp = origin/test → starts', 'ALLOW', 'card', card('erp-frontend', CARD));
  put(`<!-- RULES-STAMP: guide=${c1} house=${h1} -->`);
  fs.writeFileSync(path.join(rr, 'docs', 'BUILD-GUIDE.md'), 'rules v2\n'); g('commit', '-qam', 'v2'); g('update-ref', 'refs/remotes/origin/test', 'HEAD');
  t('BUILD-GUIDE.md changed on test → RULES STALE', 'BLOCK', 'card', card('erp-frontend', CARD));
  const msg = run(G, 'card', card('erp-frontend', CARD)); const says = msg.includes('build_prompt.py erp-frontend --install'); says ? pass++ : fail++;
  console.log(`${says ? 'PASS' : 'FAIL'} BLOCK  stale message gives the rebuild command`);
  put(`<!-- RULES-STAMP: guide=${blob('docs/BUILD-GUIDE.md')} house=${h1} -->`);
  t('rebuilt (new stamp) → starts again', 'ALLOW', 'card', card('erp-frontend', CARD));
  fs.writeFileSync(path.join(agents, '_house-rules.md'), 'house v2\n'); g('commit', '-qam', 'v3'); g('update-ref', 'refs/remotes/origin/test', 'HEAD');
  t('_house-rules.md changed on test → RULES STALE', 'BLOCK', 'card', card('erp-frontend', CARD));
  put('no stamp here (hand-written file)');
  t('hand-written file, no stamp → not checked', 'ALLOW', 'card', card('erp-frontend', CARD));
  put(`<!-- RULES-STAMP: guide=${c1} house=${h1} -->`);
  g('update-ref', '-d', 'refs/remotes/origin/test');
  t('origin/test missing → fail-open (starts)', 'ALLOW', 'card', card('erp-frontend', CARD));
  t('agent file missing → not checked', 'ALLOW', 'card', card('erp-backend', CARD));
  t('stale stamp never blocks Explore', 'ALLOW', 'card', card('Explore', 'find x'));
  process.env.ERP_GUARD_AGENTS_DIR = NO_AGENTS;
  fs.rmSync(rr, { recursive: true, force: true });
}
// 8. page-open.spec.ts
t('erp-test edits page-open.spec.ts', 'BLOCK', 'action', G1('erp-test', 'Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/web/e2e/page-open.spec.ts' }));
t('erp-test shell write page-open.spec.ts', 'BLOCK', 'action', G1('erp-test', 'Bash', { command: 'sed -i s/a/b/ apps/web/e2e/page-open.spec.ts' }));
t('erp-test edits another spec', 'ALLOW', 'action', G1('erp-test', 'Edit', { file_path: 'C:/Innovic_projects/innovic-erp/wt-x/apps/web/e2e/grn.spec.ts' }));
// 9 + 10. helpers started by ERP agents
const AUD = (sub, prompt) => ({ session_id: SID, agent_id: 'AU-' + SID, agent_type: 'erp-module-auditor', tool_name: 'Agent', tool_input: { subagent_type: sub, prompt } });
t('auditor starts general-purpose', 'BLOCK', 'card', AUD('general-purpose', 'implement the service'));
t('auditor starts agent with no type', 'BLOCK', 'card', AUD('', 'implement the service'));
t('auditor starts Explore (read-only)', 'ALLOW', 'card', AUD('Explore', 'find x'));
t('auditor starts erp-backend with card', 'ALLOW', 'card', AUD('erp-backend', CARD));
t('auditor starts erp-backend without card', 'BLOCK', 'card', AUD('erp-backend', 'implement the service'));
t('MAIN session starts general-purpose', 'ALLOW', 'card', card('general-purpose', 'find x'));
fs.mkdirSync(path.join(os.homedir(), '.claude', 'hooks', 'state'), { recursive: true });
fs.writeFileSync(path.join(os.homedir(), '.claude', 'hooks', 'state', `bind-ET-${SID}.json`), JSON.stringify({ worktree: 'c:/innovic_projects/innovic-erp/wt-layout', type: 'erp-test' }));
const ET = (prompt) => ({ session_id: SID, agent_id: 'ET-' + SID, agent_type: 'erp-test', tool_name: 'Agent', tool_input: { subagent_type: 'erp-frontend', prompt } });
t('erp-test starts erp-frontend in ITS worktree', 'ALLOW', 'card', ET(CARD));
t('erp-test starts erp-frontend in ANOTHER worktree', 'BLOCK', 'card', ET(CARD.replace('wt-layout', 'wt-test')));
fs.rmSync(path.join(os.homedir(), '.claude', 'hooks', 'state', `bind-ET-${SID}.json`), { force: true });

console.log('--- 5. same error repeated');
const F = { ...A('Bash', { command: 'pnpm build' }), error: 'Exit code 1\nTS2304: Cannot find name foo', duration_ms: 120 };
t('1st failure → nothing', 'ALLOW', 'fail', F);
t('2nd same failure → change approach', 'WARN', 'fail', F);
const third = run(G, 'fail', F); const ok3 = third.includes('STOP now'); ok3 ? pass++ : fail++;
console.log(`${ok3 ? 'PASS' : 'FAIL'} WARN   3rd same failure → "STOP now"`);
t('different error → nothing', 'ALLOW', 'fail', { ...F, error: 'Exit code 1\nother problem' });

console.log('--- 6. exit check (LOOP block)');
const S = (msg) => ({ agent_id: 'A1-' + SID, agent_type: 'erp-frontend', last_assistant_message: msg });
x('LOOP with real proof', 'ACCEPT', S('DONE\nLOOP\n  Actions used: 9\n  Stopped: DONE\n  Proof: column visible on TEST'));
x('LOOP, proof "not run — needs deploy"', 'ACCEPT', S('LOOP\n  Actions used: 9\n  Stopped: DONE\n  Proof: not run — needs deploy'));
x('DONE but proof "none"', 'SENTBACK', S('LOOP\n  Actions used: 9\n  Stopped: DONE\n  Proof: none'));
x('DONE but proof empty', 'SENTBACK', S('LOOP\n  Actions used: 9\n  Stopped: DONE\n  Proof:'));
x('no LOOP block', 'SENTBACK', S('all done'));
x('BLOCKED with proof none (fine)', 'ACCEPT', S('LOOP\n  Actions used: 3\n  Stopped: BLOCKED\n  Proof: none'));
x('Explore helper, no LOOP (not checked)', 'ACCEPT', { agent_id: 'E', agent_type: 'Explore', last_assistant_message: 'x' });

console.log('--- 6b. report sections — parse_response on BUILT agents (step 3, 2026-12-01)');
{
  const ad = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-report-'));
  fs.writeFileSync(path.join(ad, 'erp-frontend.md'), '---\nname: erp-frontend\n---\n<!-- REPORT-SECTIONS: RULES | DONE | FILES CHANGED | REFRESH (§22) | COULD NOT DO -->\nbody');
  process.env.ERP_GUARD_AGENTS_DIR = ad;
  const LOOPOK = '\nLOOP\n  Actions used: 9\n  Stopped: DONE\n  Proof: column visible on TEST';
  const FULL = 'RULES: loaded — b3290f5f\nDONE: added column\nFILES CHANGED: a.tsx — column\nREFRESH (§22): list root, live\nCOULD NOT DO: none' + LOOPOK;
  x('built agent, every section', 'ACCEPT', S(FULL));
  x('built agent, markdown headings (**DONE:**, ## FILES CHANGED:)', 'ACCEPT', S(FULL.replace('DONE:', '**DONE:**').replace('FILES CHANGED:', '## FILES CHANGED:')));
  x('heading alone on its line (FILES CHANGED + next line)', 'ACCEPT', S(FULL.replace('FILES CHANGED: a.tsx — column', '  FILES CHANGED\n    a.tsx — column')));
  x('heading word inside a sentence does not count', 'SENTBACK', S(FULL.replace('COULD NOT DO: none', 'I listed what I could not do above')));
  x('built agent, REFRESH (§22) missing', 'SENTBACK', S(FULL.replace('REFRESH (§22): list root, live\n', '')));
  x('built agent, RULES line missing', 'SENTBACK', S(FULL.replace(/^RULES.*\n/, '')));
  const second = run(L, null, { ...S(FULL.replace('COULD NOT DO: none\n', '')), stop_hook_active: true });
  const ok2 = !second.includes('"block"') && second.includes('COULD NOT DO'); ok2 ? pass++ : fail++;
  console.log(`${ok2 ? 'PASS' : 'FAIL'} WARN     2nd miss → let through, warning names the section`);
  x('built agent, BLOCKED report needs only LOOP', 'ACCEPT', S('Could not start\nLOOP\n  Actions used: 2\n  Stopped: BLOCKED\n  Proof: none'));
  x('hand-written agent (no sections line) → LOOP only', 'ACCEPT', { ...S('done' + LOOPOK), agent_type: 'erp-backend' });
  process.env.ERP_GUARD_AGENTS_DIR = NO_AGENTS;
  fs.rmSync(ad, { recursive: true, force: true });
}

console.log('--- 8. precise brief for builder agents (owner D3, 2026-12-11)');
{
  const base = 'GOAL: x\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\nDONE TEST: y\nLIMITS: z\n';
  t('builder, FILES without line numbers', 'BLOCK', 'card', card('erp-backend', base + 'FILES: apps/api/src/a.ts' + PRECISE));
  t('builder, PATTERN missing', 'BLOCK', 'card', card('erp-frontend', base + 'FILES: apps/web/src/a.tsx:3\nCONTRACT: none — style only change'));
  t('builder, PATTERN without file:line', 'BLOCK', 'card', card('erp-frontend', base + 'FILES: apps/web/src/a.tsx:3\nPATTERN: copy the SO list\nCONTRACT: none — style only change'));
  t('builder, CONTRACT missing', 'BLOCK', 'card', card('erp-frontend', base + 'FILES: apps/web/src/a.tsx:3\nPATTERN: apps/web/src/b.tsx:4'));
  t('builder, CONTRACT "none" with no reason', 'BLOCK', 'card', card('erp-frontend', base + 'FILES: apps/web/src/a.tsx:3\nPATTERN: apps/web/src/b.tsx:4\nCONTRACT: none'));
  t('builder, CONTRACT not in packages/shared', 'BLOCK', 'card', card('erp-backend', base + 'FILES: apps/api/src/a.ts:3\nPATTERN: apps/api/src/b.ts:4\nCONTRACT: IssueRow'));
  t('builder, multi-line FILES list with lines', 'ALLOW', 'card', card('erp-backend', 'GOAL: x\nFILES:\n  - apps/api/src/a.ts:3\n  - apps/api/src/b.ts:9\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\nDONE TEST: y\nLIMITS: z' + PRECISE));
  t('read-only agent (erp-deploy-gate) needs no file:line', 'ALLOW', 'card', card('erp-deploy-gate', 'GOAL: x\nFILES: read-only\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\nDONE TEST: y\nLIMITS: z'));
  t('erp-test needs no file:line', 'ALLOW', 'card', card('erp-test', 'GOAL: x\nFILES: apps/web/e2e/\nWORKTREE: C:/Innovic_projects/innovic-erp/wt-layout\nDONE TEST: y\nLIMITS: z'));
  t('SIZE: S → no agents', 'BLOCK', 'card', card('erp-frontend', CARD + '\nSIZE: S'));
  t('SIZE: M accepted', 'ALLOW', 'card', card('erp-frontend', CARD + '\nSIZE: M'));
  // CONTRACT lock: a temp repo on a feature branch with packages/shared
  const cr = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-contract-'));
  const g = (...a) => spawnSync('git', ['-C', cr, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
  spawnSync('git', ['init', '-q', '-b', 'feat', cr]);
  fs.mkdirSync(path.join(cr, 'packages', 'shared', 'src'), { recursive: true });
  fs.writeFileSync(path.join(cr, 'packages', 'shared', 'src', 'issue.ts'), 'export type IssueRow = { qty: number };\n');
  g('add', '-A'); g('commit', '-q', '-m', 'contract');
  const sha = g('rev-parse', '--short', 'HEAD').stdout.trim();
  const crp = cr.replace(/\\/g, '/');
  const cc = (contract) => card('erp-backend', `GOAL: x\nFILES: apps/api/src/a.ts:3\nWORKTREE: ${crp}\nDONE TEST: y\nLIMITS: z\nPATTERN: apps/api/src/b.ts:4\nCONTRACT: ${contract}`);
  t('CONTRACT shared type, committed → starts', 'ALLOW', 'card', cc('packages/shared/src/issue.ts IssueRow'));
  t('CONTRACT with its commit, in worktree → starts', 'ALLOW', 'card', cc(`packages/shared/src/issue.ts IssueRow ${sha}`));
  t('CONTRACT commit not in worktree', 'BLOCK', 'card', cc('packages/shared/src/issue.ts IssueRow deadbeefcafe'));
  fs.appendFileSync(path.join(cr, 'packages', 'shared', 'src', 'issue.ts'), 'export type X = 1;\n');
  t('packages/shared edited but not committed (not locked)', 'BLOCK', 'card', cc('packages/shared/src/issue.ts IssueRow'));
  fs.rmSync(cr, { recursive: true, force: true });
}

console.log('--- 9. size limits: M warns at 80, stops at 120 (owner D3)');
{
  const ST = path.join(os.homedir(), '.claude', 'hooks', 'state');
  // earlier sections leave briefs that never started an agent; clear them so the next start binds the SIZE M brief
  for (const f of fs.readdirSync(ST)) if (f.startsWith(`brief-${SID}-`)) fs.rmSync(path.join(ST, f), { force: true });
  run(G, 'card', card('erp-frontend', CARD + '\nSIZE: M'));
  run(G, 'start', { session_id: SID, agent_id: 'M1-' + SID, agent_type: 'erp-frontend', hook_event_name: 'SubagentStart' });
  const bindM = readJsonSafe(path.join(ST, `bind-M1-${SID}.json`));
  const okb = bindM && bindM.size === 'M'; okb ? pass++ : fail++;
  console.log(`${okb ? 'PASS' : 'FAIL'} BIND   SIZE M kept with the agent's start details`);
  const M = (tool, ti) => ({ session_id: SID, agent_id: 'M1-' + SID, agent_type: 'erp-frontend', tool_name: tool, tool_input: ti });
  const setCount = (id, n) => fs.writeFileSync(path.join(ST, `count-${id}.json`), JSON.stringify({ n }));
  setCount('M1-' + SID, 79); t('M: action 80 → warn', 'WARN', 'budget', (run(G, 'action', M('Read', { file_path: 'x' })), M('Read', {})));
  setCount('M1-' + SID, 85); t('M: action 86 → no repeat warning', 'ALLOW', 'budget', (run(G, 'action', M('Read', {})), M('Read', {})));
  setCount('M1-' + SID, 119); t('M: action 120 → still allowed', 'ALLOW', 'action', M('Read', { file_path: 'x' }));
  t('M: action 121 → tools refused', 'BLOCK', 'action', M('Grep', { pattern: 'x' }));
  t('M: final report (SubagentHandback) never refused', 'ALLOW', 'action', M('SubagentHandback', { message: 'report' }));
  const stopMsg = run(G, 'action', M('Read', {})); const says = /DONE[\s\S]*LEFT[\s\S]*BLOCKED/.test(stopMsg); says ? pass++ : fail++;
  console.log(`${says ? 'PASS' : 'FAIL'} BLOCK  stop message asks for DONE / LEFT / BLOCKED`);
  // no SIZE line → old limits (warn 150, no hard stop)
  setCount('A1-' + SID, 130); t('no SIZE: action 131 → allowed (old rule)', 'ALLOW', 'action', A('Read', { file_path: 'x' }));
  setCount('A1-' + SID, 149); t('no SIZE: action 150 → warn', 'WARN', 'budget', (run(G, 'action', A('Read', {})), A('Read', {})));
  for (const f of [`bind-M1-${SID}.json`, `count-M1-${SID}.json`]) fs.rmSync(path.join(ST, f), { force: true });
  fs.writeFileSync(path.join(ST, `count-A1-${SID}.json`), JSON.stringify({ n: 0 }));
}

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
