// Keeps the rule files in step with the code. How to write a change note: docs/changes/README.md.
//
//   node scripts/rules.mjs check --base origin/test [--block] [--reads]
//        Which feature files the code changes since <base> belong to, and whether a change note
//        names them. With --reads also whether the rules gate recorded, for this work folder, that
//        today's DECISIONS.md and those feature files were read (~/.claude/rules-read.tsv). Also tries the notes on a copy of docs/ and runs the decisions check on it.
//   node scripts/rules.mjs release --from <old main> --to <released commit> --version <sha> --live "dd-mm-yyyy hh:mm AM"
//        After a release: adds the next Rev to every feature file the release changed, applies the
//        rule lines of the notes, sets their decisions to Latest, and removes the used notes.
//        A changed feature without a note still gets its Rev, from the commit titles.
//        Running it twice for one version changes nothing the second time.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let docs = join(root, 'docs');
const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? undefined : (rest[i + 1] ?? '');
};
const git = (...a) =>
  execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const map = JSON.parse(read(join(docs, 'features', 'map.json')));
const isTest = (f) => /\.(test|spec)\.[jt]sx?$|\/e2e\//.test(f);
const featuresOf = (file) =>
  isTest(file)
    ? []
    : Object.keys(map).filter((f) => map[f].some((prefix) => file.startsWith(prefix)));

/** Features changed between two commits, each with the titles of its commits. */
function changed(from, to) {
  const out = new Map();
  const log = git(
    'log',
    '--no-merges',
    '--reverse',
    '--name-only',
    '--format=%x01%s',
    `${from}..${to}`,
  );
  for (const block of log.split('\x01').slice(1)) {
    const [title, ...files] = block.split('\n');
    for (const f of new Set(files.filter(Boolean).flatMap(featuresOf)))
      out.set(f, [...(out.get(f) ?? []), title.trim()]);
  }
  return out;
}

function parseNote(name, text) {
  const bad = (m) => {
    throw new Error(`docs/changes/${name}: ${m}`);
  };
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) bad('no header block');
  const head = Object.fromEntries(
    m[1]
      .split('\n')
      .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
  );
  const features = (head.features ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (!features.length) bad('"features:" is empty');
  for (const f of features) if (f !== 'common' && !map[f]) bad(`unknown feature "${f}"`);
  if (!head.what) bad('"what:" is empty');
  const lines = m[2]
    .replace(/\n {2,}(?=\S)/g, ' ')
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => {
      const r = /^- ([\w-]+) (add|change|remove) ?([A-Z]{3}(?:-\d+)?|\d+)?: (.+)$/.exec(l);
      if (!r) return bad(`cannot read the line "${l}"`);
      const [, feature, action, id, body] = r;
      if (!features.includes(feature)) bad(`"${feature}" is not in "features:"`);
      if (action !== 'add' && !id) bad(`"${action}" needs a rule number: ${l}`);
      if (feature === 'common' && !/^[A-Z]{3}/.test(id ?? ''))
        bad(`a common rule needs its code, such as ACC or ACC-3: ${l}`);
      return { feature, action, id, body: body.replaceAll('|', '/') };
    });
  const adrs = (head.adr ?? '').match(/ADR-\d{3}b?/g) ?? [];
  if (lines.length && !adrs.length && !head.owner)
    bad('a rule changes, so give "adr: ADR-nnn" or "owner: dd-mm-yyyy"');
  return { name, features, what: head.what, owner: head.owner, adrs, lines };
}

const cells = (line) =>
  line
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
const row = (list) => `| ${list.join(' | ')} |`;

/** Applies the notes and adds one Rev to a feature file. Returns the new Rev, or null when it has this version. */
function stampFeature(feature, notes, titles, version, live) {
  const p = join(docs, 'features', `${feature}.md`);
  let text = read(p);
  const h3 = text.search(/^## 3\. Revision history/m);
  if (h3 < 0) throw new Error(`${feature}.md: no "## 3. Revision history"`);
  if (text.slice(h3).includes(version)) return null;
  let rules = text.slice(0, h3).split('\n');
  const old = [];
  const isRule = (l) => /^\| *\d+ *\|/.test(l);
  // Also numbers that were removed ("Rule 12 removed"): a rule number is never used again.
  let next =
    1 +
    Math.max(
      0,
      ...[...text.matchAll(/^\| *(\d+) *\||Rule (\d+) /gm)].map((x) => Number(x[1] ?? x[2])),
    );
  const said = [];
  for (const n of notes) {
    const source = n.adrs.join(', ') || 'Owner';
    const basis = n.owner ? `**Owner, ${n.owner}**` : 'Live code';
    for (const c of n.lines.filter((l) => l.feature === feature)) {
      if (c.action === 'add') {
        const last = rules.findLastIndex(isRule);
        rules.splice(last + 1, 0, row([next, c.body, source, basis]));
        said.push(`Rule ${next} new`);
        next++;
        continue;
      }
      const i = rules.findIndex((l) => isRule(l) && cells(l)[0] === c.id);
      if (i < 0) throw new Error(`docs/changes/${n.name}: ${feature} has no rule ${c.id}`);
      old.push([
        cells(rules[i])[1],
        c.action === 'change' ? `Rule ${c.id}` : `Removed: ${c.body}`,
        `${live.slice(0, 10)}, ${source}`,
      ]);
      if (c.action === 'change') rules[i] = row([c.id, c.body, source, basis]);
      else rules.splice(i, 1);
      said.push(`Rule ${c.id} ${c.action === 'change' ? 'changed' : 'removed'}`);
    }
  }
  let tail = text.slice(h3).split('\n');
  const end3 = tail.findIndex((l, i) => i > 0 && l.startsWith('## '));
  const stop = end3 < 0 ? tail.length : end3;
  const revRows = tail.slice(0, stop).flatMap((l, i) => (/^\|\W*R\d+/.test(l) ? [i] : []));
  if (!revRows.length) throw new Error(`${feature}.md: no Rev row`);
  const rev = `R${1 + Math.max(...revRows.map((i) => Number(/R(\d+)/.exec(tail[i])[1])))}`;
  const what = notes.length
    ? notes
        .map((n) =>
          [n.what.replace(/\.?$/, '.'), n.adrs.length ? `${n.adrs.join(', ')}.` : '']
            .join(' ')
            .trim(),
        )
        .join(' ')
    : `No change note was written. Commits: ${[...new Set(titles)].join('; ')}.`;
  tail.splice(
    revRows.at(-1) + 1,
    0,
    row([
      rev,
      `${live} (${version})`,
      `${said.length ? `${said.join(', ')}. ` : 'No rule changed. '}${what}`.replaceAll('|', '/'),
      old.length ? old.map((o) => o[0]).join(' ') : '-',
      'Release by the owner',
    ]),
  );
  if (old.length) {
    let h4 = tail.findIndex((l) => /^## .*Old, not to be used/.test(l));
    if (h4 < 0) {
      const at = tail.findIndex((l, i) => i > 0 && l.startsWith('## '));
      const block = [
        '## 4. Old, not to be used',
        '',
        '| Old rule | Replaced by | Replaced on |',
        '|---|---|---|',
        '',
      ];
      if (at < 0) tail.push(...block);
      else tail.splice(at, 0, ...block);
      h4 = tail.indexOf(block[0]);
    }
    const sep = tail.findIndex((l, i) => i > h4 && /^\|[\s:-]+\|/.test(l));
    tail.splice(sep + 1, 0, ...old.map(row));
  }
  text = [...rules, ...tail]
    .join('\n')
    .replace(/^\| \*\*Latest Rev\*\* *\|.*$/m, `| **Latest Rev** | ${rev} |`)
    .replace(
      /^\| \*\*Live on main site\*\* *\|.*$/m,
      `| **Live on main site** | ${live}, version ${version} |`,
    );
  writeFileSync(p, text);
  const count = rules.filter(isRule);
  const own = count.filter((l) => l.includes('**Owner')).length;
  const rp = join(docs, 'features', 'README.md');
  writeFileSync(
    rp,
    read(rp)
      .split('\n')
      .map((l) => {
        if (!l.includes(`\`${feature}.md\``) || !l.startsWith('|')) return l;
        const c = cells(l);
        return c.length === 5 ? row([c[0], c[1], rev, count.length, own]) : l;
      })
      .join('\n'),
  );
  return rev;
}

/** Common rules: DECISIONS.md keeps one Rev per topic heading. */
function stampCommon(notes, live) {
  const p = join(docs, 'DECISIONS.md');
  const lines = read(p).split('\n');
  const topics = new Set();
  const heading = (i) => {
    while (i >= 0 && !lines[i].startsWith('## ')) i--;
    return i;
  };
  for (const n of notes) {
    const source = n.adrs.length ? ` [${n.adrs.join(', ')}]` : ` (owner, ${n.owner})`;
    for (const c of n.lines.filter((l) => l.feature === 'common')) {
      const code = c.id.slice(0, 3);
      const own = lines.flatMap((l, i) => (l.startsWith(`- **${code}-`) ? [i] : []));
      if (!own.length) throw new Error(`docs/changes/${n.name}: no common topic ${code}`);
      topics.add(lines[heading(own[0])]);
      if (c.action === 'add') {
        const no = 1 + Math.max(...own.map((i) => Number(/-(\d+)/.exec(lines[i])[1])));
        lines.splice(own.at(-1) + 1, 0, `- **${code}-${no}** ${c.body}${source}`);
        continue;
      }
      const i = lines.findIndex((l) => l.startsWith(`- **${c.id}** `));
      if (i < 0) throw new Error(`docs/changes/${n.name}: no common rule ${c.id}`);
      if (c.action === 'change') lines[i] = `- **${c.id}** ${c.body}${source}`;
      else lines.splice(i, 1);
    }
  }
  const out = lines.map((l) =>
    topics.has(l)
      ? l.replace(
          /\(Rev R(\d+), [^)]*\)/,
          (_, r) => `(Rev R${Number(r) + 1}, ${live.slice(0, 10)})`,
        )
      : l,
  );
  writeFileSync(p, out.join('\n'));
  return [...topics].map((t) => t.replace(/^## | \(Rev.*$/g, ''));
}

/** A decision that went live: Proposed becomes Latest, and what it replaces is marked. */
function stampDecisions(notes, live, version) {
  const dir = join(docs, 'decisions');
  const file = (id) => readdirSync(dir).find((f) => f.startsWith(`${id}-`));
  const done = [];
  for (const id of new Set(notes.flatMap((n) => n.adrs))) {
    if (!file(id))
      throw new Error(`${id} is named in a change note but has no file in docs/decisions`);
    const p = join(dir, file(id));
    let t = read(p);
    if (!/^status: Proposed$/m.test(t)) continue;
    const get = (k) =>
      (new RegExp(`^${k}:(.*)$`, 'm').exec(t)?.[1] ?? '').match(/ADR-\d{3}b?/g) ?? [];
    for (const [key, back, status] of [
      ['replaces', 'replaced_by', 'Replaced'],
      ['partly_replaces', 'partly_replaced_by', 'Partly replaced'],
    ])
      for (const oldId of get(key)) {
        if (!file(oldId)) throw new Error(`${id} ${key} ${oldId}, which does not exist`);
        const op = join(dir, file(oldId));
        let o = read(op);
        const was = /^status: (.*)$/m.exec(o)[1];
        o = o.replace(
          new RegExp(`^${back}:(.*)$`, 'm'),
          (_, v) => `${back}: ${[v.trim(), id].filter(Boolean).join(', ')}`,
        );
        if (was !== 'Replaced') {
          const say =
            status === 'Replaced'
              ? 'The text below is old. Do not follow it.'
              : 'Some of the text below is old.';
          o = o
            .replace(/^status: .*$/m, `status: ${status}`)
            .replace(
              /^> \*\*[^*]+\*\* (?:This is still the rule\.|Some of the text below is old\.)?/m,
              `> **${status}.** ${say} Changed by ${id}.`,
            );
        }
        writeFileSync(op, o);
      }
    t = t
      .replace(/^status: Proposed$/m, 'status: Latest')
      .replace(/^checked:.*$/m, `checked: 'Live since ${live}, version ${version}'`)
      .replace(/^> \*\*Proposed\.\*\*.*$/m, '> **Latest.** This is still the rule.');
    writeFileSync(p, t);
    done.push(id);
  }
  return done;
}

const noteFiles = (names) => names.filter((n) => n.endsWith('.md') && n !== 'README.md');
const decisions = (...a) =>
  execFileSync(process.execPath, [join(root, 'scripts', 'decisions.mjs'), '--docs', docs, ...a], {
    encoding: 'utf8',
    stdio: 'pipe',
  });

function apply(notes, touched, version, live) {
  const report = [];
  const features = new Set([...touched.keys(), ...notes.flatMap((n) => n.features)]);
  features.delete('common');
  for (const f of [...features].sort()) {
    const mine = notes.filter((n) => n.features.includes(f));
    const rev = stampFeature(f, mine, touched.get(f) ?? [], version, live);
    report.push(
      rev
        ? `${f}.md: ${rev}${mine.length ? '' : ' (no change note, commit titles used)'}`
        : `${f}.md: already has ${version}`,
    );
  }
  if (notes.some((n) => n.lines.some((l) => l.feature === 'common')))
    report.push(`DECISIONS.md: ${stampCommon(notes, live).join(', ')}`);
  for (const id of stampDecisions(notes, live, version)) report.push(`${id}: Latest`);
  return report;
}

/** Rules files of the changed features that nobody read in this work folder for this work. */
function unread(features, base) {
  const log = process.env.RULES_READ_LOG || join(homedir(), '.claude', 'rules-read.tsv');
  const same = (p) => p.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const here = same(root);
  const print = (t) =>
    createHash('sha1').update(t.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
  // "For this work": from 3 days before its first commit, so an old job's reading does not count.
  const first = Math.min(
    ...git('log', '--no-merges', '--format=%at', `${base}..HEAD`).split('\n').map(Number),
  );
  const since = new Date((first - 3 * 86400) * 1000).toISOString();
  const lines = (existsSync(log) ? readFileSync(log, 'utf8') : '')
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((l) => l.length > 3 && l[0] >= since && same(l[1]) === here);
  return ['DECISIONS.md', ...features.map((f) => `features/${f}.md`)]
    .filter((f) => existsSync(join(docs, f)))
    .filter((f) => {
      // The version of today, here or on the base (this work may correct the file itself).
      const ok = [print(readFileSync(join(docs, f), 'utf8'))];
      try {
        ok.push(print(git('show', `${base}:docs/${f}`) + '\n'));
      } catch {
        /* a new file */
      }
      return !lines.some((l) => l[2] === f && ok.includes(l[3]));
    })
    .map(
      (f) =>
        `no record that today's docs/${f} was read in this work folder: read it in full (Read tool), check the change against it, then push again`,
    );
}

function check() {
  const base = opt('base') || 'origin/test';
  const touched = changed(git('merge-base', base, 'HEAD'), 'HEAD');
  const problems = [];
  const notes = [];
  for (const n of noteFiles(
    existsSync(join(docs, 'changes')) ? readdirSync(join(docs, 'changes')) : [],
  )) {
    try {
      notes.push(parseNote(n, read(join(docs, 'changes', n))));
    } catch (e) {
      problems.push(e.message);
    }
  }
  // Only the notes this work added or edited count for this work.
  const mine = new Set(
    git('diff', '--name-only', git('merge-base', base, 'HEAD'), 'HEAD', '--', 'docs/changes')
      .split('\n')
      .map((x) => x.split('/').pop()),
  );
  const named = new Set(notes.filter((n) => mine.has(n.name)).flatMap((n) => n.features));
  for (const f of touched.keys())
    if (!named.has(f))
      problems.push(
        `the code of "${f}" changed, but no new note in docs/changes names it (rules: docs/features/${f}.md)`,
      );
  // A new code folder that belongs to no rules file: nothing would ever be written about it.
  const homeless = new Set(
    git('diff', '--name-only', '--diff-filter=d', git('merge-base', base, 'HEAD'), 'HEAD')
      .split('\n')
      .filter((f) => !isTest(f) && !featuresOf(f).length)
      .map((f) => /^apps\/(?:api|web)\/src\/modules\/[^/]+\//.exec(f)?.[0])
      .filter(Boolean),
  );
  for (const d of homeless)
    problems.push(
      `the code folder ${d} belongs to no rules file: add it in docs/features/map.json, to an existing document or to a new docs/features/<document>.md (copy the sections of another one)`,
    );
  if (rest.includes('--reads') && touched.size) problems.push(...unread([...touched.keys()], base));
  if (!problems.length && notes.length) {
    const tmp = mkdtempSync(join(tmpdir(), 'rules-'));
    try {
      for (const d of ['DECISIONS.md', 'features', 'decisions'])
        cpSync(join(docs, d), join(tmp, d), { recursive: true });
      docs = tmp;
      apply(notes, new Map(), '00000000', '01-01-2000 12:00 AM');
      decisions();
    } catch (e) {
      problems.push((e.stderr || e.message).toString().trim());
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (!problems.length)
    return console.log(
      `[rules] OK: ${touched.size ? [...touched.keys()].join(', ') : 'no feature code changed'}`,
    );
  const block = rest.includes('--block');
  console.log(problems.map((p) => `[rules] ${block ? 'STOPPED' : 'WARNING'}: ${p}`).join('\n'));
  console.log('[rules] How to write a change note: docs/changes/README.md');
  if (block) process.exitCode = 1;
}

async function release() {
  const [from, to, version, live] = ['from', 'to', 'version', 'live'].map(opt);
  if (!from || !to || !version || !/^\d\d-\d\d-\d{4} \d\d:\d\d [AP]M$/.test(live ?? ''))
    throw new Error(
      'usage: release --from <sha> --to <sha> --version <sha> --live "dd-mm-yyyy hh:mm AM"',
    );
  // Only the notes inside the released commit: newer ones wait for their own release.
  const names = noteFiles(
    git('ls-tree', '--name-only', to, 'docs/changes/')
      .split('\n')
      .filter(Boolean)
      .map((x) => x.split('/').pop()),
  );
  const notes = [];
  for (const n of names) {
    if (!existsSync(join(docs, 'changes', n))) continue; // used by an earlier run
    try {
      notes.push(parseNote(n, git('show', `${to}:docs/changes/${n}`)));
    } catch (e) {
      console.log(`[rules] note left out, correct it by hand: ${e.message}`);
    }
  }
  const report = apply(notes, changed(from, to), version, live);
  for (const n of notes) rmSync(join(docs, 'changes', n.name));
  const prettier = await import('prettier');
  for (const p of [
    join(docs, 'DECISIONS.md'),
    ...readdirSync(join(docs, 'features'))
      .filter((f) => f.endsWith('.md'))
      .map((f) => join(docs, 'features', f)),
  ]) {
    const t = read(p);
    const nice = await prettier.format(t, { ...(await prettier.resolveConfig(p)), filepath: p });
    if (nice !== t) writeFileSync(p, nice);
  }
  console.log(
    report.map((r) => `[rules] ${r}`).join('\n') || '[rules] no feature changed in this release',
  );
  try {
    decisions();
  } catch (e) {
    console.log(`[rules] correct by hand:\n${(e.stderr || e.message).toString().trim()}`);
  }
}

try {
  if (cmd === 'check') check();
  else if (cmd === 'release') await release();
  else throw new Error('use: check | release');
} catch (e) {
  console.error(`[rules] ${e.message}`);
  process.exitCode = 1;
}
