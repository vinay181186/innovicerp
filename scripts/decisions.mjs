// Decision records: docs/decisions/ADR-*.md (one file each) are the history,
// docs/DECISIONS.md and docs/features/*.md are the rules of today.
//
//   node scripts/decisions.mjs           work out every Rev and write docs/decisions/INDEX.md
//   node scripts/decisions.mjs --check   change nothing; exit 1 when something does not agree
//
// Rev = place in the chain of replacements: a decision that replaces nothing is R0,
// one that replaces an R0 is R1, and so on.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = process.argv.indexOf('--docs'); // another copy of docs/, used by scripts/rules.mjs
const docs =
  at > 0 ? process.argv[at + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const dir = join(docs, 'decisions');
const check = process.argv.includes('--check');
const STATUS = ['Latest', 'Partly replaced', 'Replaced', 'Finished work', 'Proposed', 'Not clear'];
const problems = [];
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const ids = (v) => (v ?? '').match(/ADR-\d{3}b?/g) ?? [];

const all = new Map();
for (const file of readdirSync(dir).filter((f) => /^ADR-.*\.md$/.test(f))) {
  const text = read(join(dir, file));
  const head = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!head) {
    problems.push(`${file}: no header block`);
    continue;
  }
  const h = Object.fromEntries(
    head[1].split('\n').map((l) => {
      const i = l.indexOf(':');
      const v = l.slice(i + 1).trim();
      return [l.slice(0, i).trim(), v.startsWith("'") ? v.slice(1, -1).replaceAll("''", "'") : v];
    }),
  );
  if (!/^ADR-\d{3}b?$/.test(h.id ?? '')) problems.push(`${file}: bad id "${h.id}"`);
  if (!file.startsWith(`${h.id}-`)) problems.push(`${file}: file name does not match id ${h.id}`);
  if (all.has(h.id)) problems.push(`${h.id}: number used twice (${all.get(h.id).file}, ${file})`);
  if (!STATUS.includes(h.status)) problems.push(`${h.id}: status "${h.status}" is not allowed`);
  if (!h.topic) problems.push(`${h.id}: no topic`);
  all.set(h.id, { ...h, file, text });
}

const PAIRS = [
  ['replaces', 'replaced_by', 'Replaced'],
  ['partly_replaces', 'partly_replaced_by', 'Partly replaced'],
];
for (const d of all.values()) {
  // Not live yet: what it will replace is marked by the release (scripts/rules.mjs).
  if (d.status === 'Proposed') continue;
  for (const [forward, back, status] of PAIRS) {
    for (const id of ids(d[forward])) {
      const old = all.get(id);
      if (!old) problems.push(`${d.id}: ${forward} ${id}, which does not exist`);
      else if (!ids(old[back]).includes(d.id))
        problems.push(
          `${d.id} ${forward} ${id}, but ${id} does not say so (status: ${old.status})`,
        );
    }
    for (const id of ids(d[back])) {
      if (!all.has(id)) problems.push(`${d.id}: ${back} ${id}, which does not exist`);
      else if (!ids(all.get(id)[forward]).includes(d.id))
        problems.push(`${d.id} is ${back} ${id}, but ${id} does not say so`);
    }
    if (ids(d[back]).length && !(d.status === status || d.status === 'Replaced'))
      problems.push(`${d.id}: has ${back}, but its status is "${d.status}"`);
  }
}

const revs = new Map();
const rev = (id, path = []) => {
  if (path.includes(id)) {
    problems.push(`replacement goes in a circle: ${[...path, id].join(' > ')}`);
    return 0;
  }
  if (!revs.has(id)) {
    const d = all.get(id);
    const older = [...ids(d.replaces), ...ids(d.partly_replaces)].filter((x) => all.has(x));
    revs.set(id, older.length ? 1 + Math.max(...older.map((x) => rev(x, [...path, id]))) : 0);
  }
  return revs.get(id);
};
for (const d of all.values()) {
  const want = `R${rev(d.id)}`;
  if (d.rev === want) continue;
  if (check) problems.push(`${d.id}: Rev is ${d.rev || 'empty'}, should be ${want}`);
  else writeFileSync(join(dir, d.file), d.text.replace(/^rev:.*$/m, `rev: ${want}`));
  d.rev = want;
}

// A rule of today must not rest on a decision that is fully replaced.
const ruleFiles = [
  join(docs, 'DECISIONS.md'),
  ...readdirSync(join(docs, 'features'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(docs, 'features', f)),
];
for (const p of ruleFiles) {
  const today = read(p).split(/^## .*(?:Revision history|Old, not to be used).*$/m)[0];
  for (const line of today.split('\n')) {
    const cited = ids(line).filter((id) => all.has(id));
    if (cited.length && cited.every((id) => all.get(id).status === 'Replaced'))
      problems.push(
        `${p.slice(docs.length + 1)}: rests only on a replaced decision: ${line.slice(0, 110)}`,
      );
  }
}

const cell = (s) => (s ?? '').replaceAll('|', '/');
const rows = [...all.values()].sort((a, b) => a.id.localeCompare(b.id));
const count = STATUS.map((s) => [s, rows.filter((d) => d.status === s).length]).filter((x) => x[1]);
const index = `# Index of decisions

Made by \`node scripts/decisions.mjs\`. Do not type in this file.

The rules of today are in \`docs/DECISIONS.md\` and \`docs/features/\`. This is the history.

${count.map(([s, n]) => `- ${s}: ${n}`).join('\n')}

<!-- prettier-ignore -->
| ADR | Topic | Subject | Rev | Decided | Status | Replaced by |
|---|---|---|---|---|---|---|
${rows
  .map((d) => {
    const by = [...ids(d.replaced_by), ...ids(d.partly_replaced_by)].join(', ');
    return `| [${d.id}](${d.file}) | ${cell(d.topic)} | ${cell(d.subject)} | ${d.rev} | ${d.decided} | ${d.status} | ${by} |`;
  })
  .join('\n')}

${read(join(dir, 'NOT-WRITTEN.md')).trim()}
`;
const indexPath = join(dir, 'INDEX.md');
if (!check) writeFileSync(indexPath, index);
else if (read(indexPath) !== index)
  problems.push('INDEX.md is out of date: run node scripts/decisions.mjs');

if (problems.length) {
  console.error(problems.map((p) => `- ${p}`).join('\n'));
  console.error(`${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`${all.size} decisions agree${check ? '' : ', INDEX.md written'}`);
