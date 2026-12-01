// SubagentStop hook — owner rule 2026-11-24 (THE AGENT LOOP).
// Every ERP agent report must end with the LOOP block. If it is missing, the agent is sent
// back once to add it; a second miss is let through with a warning. Every result is logged to
// ~/.claude/agent-loop-log.tsv so the follow-up check can count them.
// Step 3 (owner 2026-12-01, Coursera course 2 parse_response): an agent file BUILT by
// .claude/agent-framework carries a REPORT-SECTIONS line. For those agents a "Stopped: DONE" report
// is parsed into its sections and sent back once if any required section is missing.
// Hand-written agent files (no line) keep the LOOP-only check.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ERP_AGENTS = new Set([
  'bug-tracer', 'erp-backend', 'erp-deploy-gate', 'erp-frontend', 'erp-module-auditor',
  'erp-test', 'erp-work-orchestrator', 'form-behaviour', 'legacy-canonical-mapper',
  'legacy-page-refactor', 'page-registry-builder',
]);

// ---- parse_response (course M2/M3): report text -> { sections, missing } ----
function requiredSections(type) {
  try {
    const dir = process.env.ERP_GUARD_AGENTS_DIR || path.join(os.homedir(), '.claude', 'agents');
    const m = fs.readFileSync(path.join(dir, `${type}.md`), 'utf8').match(/REPORT-SECTIONS:\s*([^\n]*?)\s*-->/);
    return m ? m[1].split('|').map((x) => x.trim()).filter(Boolean) : [];
  } catch { return []; }
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function parseReport(text, keys) {
  const sections = {};
  const missing = [];
  for (const k of keys) {
    // a heading line: optional markdown (#, >, *, -, **) then the KEY then ":" (bold colon allowed)
    const re = new RegExp(`^[\\s#>*_-]*\\**${esc(k).replace(/ /g, '\\s+')}\\**[ \\t]*(?::\\**[ \\t]*([^\\n]*)|$)`, 'im');   // "KEY: text" or "KEY" alone on its line
    const m = text.match(re);
    if (m) sections[k] = (m[1] || '').trim(); else missing.push(k);
  }
  return { sections, missing };
}

function lastAssistantText(file) {
  let last = '';
  let readRules = false;
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      if (line.includes('_house-rules.md')) readRules = true;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const m = o.message || {};
      if (m.role !== 'assistant') continue;
      const c = m.content;
      // The final report may come as plain text or inside the SubagentHandback tool call.
      const t = typeof c === 'string' ? c
        : (c || []).map((x) => (x && x.type === 'text' ? x.text
          : x && x.type === 'tool_use' && x.name === 'SubagentHandback' ? String(x.input?.message || '')
          : '')).join('\n');
      if (t.trim()) last = t;
    }
  } catch { /* unreadable transcript → treat as unknown */ }
  return { last, readRules };
}

let raw = '';
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch { process.exit(0); }

  const type = input.agent_type || '';
  if (type && !ERP_AGENTS.has(type)) process.exit(0);

  const tPath = input.agent_transcript_path || '';
  const fromFile = tPath ? lastAssistantText(tPath) : { last: '', readRules: false };
  if (!type && !fromFile.readRules) process.exit(0); // not an ERP agent

  const text = input.last_assistant_message || fromFile.last;
  if (!text) process.exit(0);
  const hasLoop = /(^|\n)\s*`{0,3}\s*LOOP\s*\n[\s\S]*Actions used:/.test(text);
  const loopPart = hasLoop ? text.slice(text.search(/(^|\n)\s*`{0,3}\s*LOOP\s*\n/)) : '';
  const stopped = (loopPart.match(/Stopped:\s*([^\n]*)/) || [])[1] || '';
  const proof = ((loopPart.match(/Proof:\s*([^\n]*)/) || [])[1] || '').trim();
  const reported = (loopPart.match(/Actions used:\s*(\d+)/) || [])[1] || '';
  // DONE needs a real proof: empty, "none", "-" or the template placeholder is not proof.
  const proofEmpty = !proof || /^(none|n\/?a|-+|—|<.*>|tbd)\.?$/i.test(proof);
  const doneNoProof = hasLoop && /^\s*DONE\b/i.test(stopped) && proofEmpty;
  // Sections are required only for a DONE report from a BUILT agent (BLOCKED / UNCLEAR need only LOOP).
  const keys = type && hasLoop && /^\s*DONE\b/i.test(stopped) ? requiredSections(type) : [];
  const parsed = parseReport(text, keys);
  const ok = hasLoop && !doneNoProof && !parsed.missing.length;

  // Real action count, kept by erp-agent-guard.mjs (agents tend to under-report it).
  let real = '';
  try {
    const cf = path.join(os.homedir(), '.claude', 'hooks', 'state', `count-${input.agent_id}.json`);
    real = String(JSON.parse(fs.readFileSync(cf, 'utf8')).n || '');
  } catch { /* no count yet */ }

  try {
    const log = path.join(os.homedir(), '.claude', 'agent-loop-log.tsv');
    const row = [new Date().toISOString(), type || '?',
      ok ? 'LOOP' : doneNoProof ? 'NO-PROOF' : hasLoop ? `NO-SECTION:${parsed.missing.join('|')}` : 'MISSING',
      input.stop_hook_active ? 'retry' : 'first', input.session_id || '',
      `reported=${reported}`, `real=${real}`, `stopped=${stopped.trim().slice(0, 20)}`].join('\t');
    fs.appendFileSync(log, row + '\n');
  } catch { /* logging never blocks */ }

  if (ok) process.exit(0);
  if (doneNoProof && !input.stop_hook_active) {
    process.stdout.write(JSON.stringify({
      decision: 'block',
      reason: 'Your LOOP block says "Stopped: DONE" but "Proof:" is empty. "DONE" without proof is not done. ' +
        'Do not redo the work. Either write the DONE TEST result you actually saw, or write ' +
        '"Proof: not run — needs <who>" and change Stopped to say what is still open. Then print the final report again.',
    }));
    process.exit(0);
  }
  if (hasLoop && !doneNoProof && parsed.missing.length && !input.stop_hook_active) {
    process.stdout.write(JSON.stringify({
      decision: 'block',
      reason: `Your DONE report is missing these sections: ${parsed.missing.join(', ')}. ` +
        'Do not redo any work. Print your final report again in the REPORT FORMAT from your instructions ' +
        '(every section heading followed by a colon; write "none" when a section has nothing), ending with the LOOP block.',
    }));
    process.exit(0);
  }
  if (input.stop_hook_active) {
    process.stdout.write(JSON.stringify({
      systemMessage: hasLoop
        ? `Agent ${type || ''} finished with report sections still missing: ${parsed.missing.join(', ')} (after one reminder).`
        : `Agent ${type || ''} finished WITHOUT the LOOP block (after one reminder).`,
    }));
    process.exit(0);
  }
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: 'Your final report is missing the LOOP block (STEP 0b / _house-rules.md → THE AGENT LOOP). ' +
      'Do not redo any work. Print your final report again and end it with:\n' +
      'LOOP\n  Actions used:   <n>\n  Retries:        <n> — <what>\n' +
      '  Stopped:        DONE / BLOCKED / SAME ERROR / BUDGET / UNCLEAR\n' +
      '  Proof:          <DONE TEST result or "not run — needs <who>">\n  New rule found: <... or "none">',
  }));
});
