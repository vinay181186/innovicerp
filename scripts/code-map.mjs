// The code map: which files and lines belong to a screen, a function or a figure.
// Made from the code of this work folder each time it is asked. Nobody keeps it up to date.
//
//   node scripts/code-map.mjs "job card edit"            a screen, by its words or its address
//   node scripts/code-map.mjs updateJobCard              a function: what it uses and who uses it
//   node scripts/code-map.mjs apps/web/src/x/y.tsx      a file: its parts and who uses them
//   node scripts/code-map.mjs job_cards.due_date         a figure: who writes it, who reads it, which screens
//   options: --all (no cut in long lists), --root <work folder>, --json
//
// How: every file under apps/ and packages/ is read with the TypeScript parser. Links followed:
// import -> name used, apiFetch(address) -> server route, service function -> tables, plus the
// triggers and views of the migrations. A saved result is kept per file in the temp folder and is used
// only while the file's size and time are the same.
// Each answer is noted in ~/.claude/code-map.tsv (time, folder, documents covered): the rules gate asks
// for it before the first change to the code of a document.
// Limits, always shown in the answer: names or addresses built while running are not followed.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const FORMAT = 11; // raise it when the saved form changes
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const rootArg = args.indexOf('--root');
const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = (rootArg >= 0 ? args[rootArg + 1] : here).replace(/\\/g, '/').replace(/\/$/, '');
const query = args
  .filter((a, i) => !a.startsWith('--') && (rootArg < 0 || i !== rootArg + 1))
  .join(' ')
  .trim();
const git = (...a) =>
  execFileSync('git', ['-C', root, ...a], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
const isTest = (f) => /\.(test|spec|fixture)\.[jt]sx?$|\/(e2e|test|tests)\//.test(f);
const SCHEMA = 'apps/api/src/db/schema.ts';
const snake = (s) => s.replace(/(?<!^)(?=[A-Z])/g, '_').toLowerCase();

// ---------------------------------------------------------------- one file -> its parts

let ts;
function parse(file, text) {
  if (!ts) {
    // the folder's own copy, else the script's, else that of another work folder of this project
    const others = () =>
      spawnSync('git', ['-C', root, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
        .stdout.split('\n')
        .filter((l) => l.startsWith('worktree '))
        .map((l) => l.slice(9).trim());
    function* bases() {
      yield root;
      yield here;
      if (!ts) yield* others();
    }
    for (const base of bases()) {
      if (ts) break;
      for (const p of ['package.json', 'apps/api/package.json', 'apps/web/package.json']) {
        try {
          ts ??= createRequire(join(base, p))('typescript');
        } catch {
          /* next */
        }
      }
    }
    if (!ts) throw new Error('TypeScript is not installed here: run pnpm install');
  }
  const K = ts.SyntaxKind;
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind);
  const line = (pos) => src.getLineAndCharacterOfPosition(pos).line + 1;
  const imports = {}; // local name -> [from, name there]
  const stars = []; // export * from
  const decls = [];
  const routes = [];
  const tables = {};

  // A string or a template as an address: "/x/:x/y". Text after ? is dropped.
  const address = (n) => {
    if (!n) return null;
    if (ts.isStringLiteralLike(n)) return n.text.split('?')[0];
    if (!ts.isTemplateExpression(n)) return null;
    let out = n.head.text;
    for (const s of n.templateSpans) {
      if (out.includes('?')) break;
      // `/x${qs}`: a value glued to a word is the query part
      out += (out.endsWith('/') || out === '' ? ':x' : '') + s.literal.text;
    }
    return out.split('?')[0];
  };

  function scan(node) {
    const d = {
      refs: new Set(),
      props: new Set(),
      urls: [],
      writes: [],
      reads: new Set(),
      sql: new Set(),
      sqlWrites: new Set(),
      unsure: [],
    };
    const aliases = {};
    const objects = {}; // const patch = {...}; patch.x = ...: the fields it gets
    const calls = (n) =>
      ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)
        ? n.expression.name.text
        : null;
    const keysOf = (n) => {
      if (!n) return null;
      if (ts.isObjectLiteralExpression(n)) {
        const keys = [];
        for (const p of n.properties) {
          if (ts.isSpreadAssignment(p)) {
            const inner = [];
            const dig = (x) => {
              if (ts.isObjectLiteralExpression(x)) inner.push(...(keysOf(x) ?? []));
              else ts.forEachChild(x, dig);
            };
            dig(p.expression);
            keys.push(...(inner.length ? inner : ['?']));
          } else if (p.name) keys.push(p.name.text ?? '?');
        }
        return keys;
      }
      if (ts.isArrayLiteralExpression(n)) return n.elements.flatMap((e) => keysOf(e) ?? ['?']);
      if (calls(n) === 'map') {
        let found = null;
        const dig = (x) => {
          if (found) return;
          if (ts.isObjectLiteralExpression(x)) found = keysOf(x);
          else ts.forEachChild(x, dig);
        };
        n.arguments.forEach(dig);
        return found ?? ['?'];
      }
      return [ts.isIdentifier(n) ? `?${n.text}` : '?'];
    };
    const sqlText = (t) => {
      for (const m of t.matchAll(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)*\b/g)) d.sql.add(m[0]);
      for (const m of t.matchAll(
        /\b(?:insert\s+into|update|delete\s+from)\s+(?:public\.)?"?([a-z_0-9]+)"?/gi,
      ))
        d.sqlWrites.add(m[1].toLowerCase());
    };
    const visit = (n) => {
      if (
        ts.isTaggedTemplateExpression(n) &&
        /^sql\b/.test(n.tag.expression?.text ?? n.tag.text ?? '')
      ) {
        const t = n.template;
        sqlText(
          ts.isTemplateExpression(t)
            ? t.head.text + t.templateSpans.map((s) => ' ' + s.literal.text).join('')
            : t.text,
        );
      }
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
        const c = n.initializer;
        if (ts.isObjectLiteralExpression(c)) (objects[n.name.text] ??= []).push(...keysOf(c));
        if (
          ts.isCallExpression(c) &&
          /^(alias|aliasedTable)$/.test(c.expression.text ?? '') &&
          c.arguments[0]?.text
        )
          aliases[n.name.text] = c.arguments[0].text;
      }
      if (ts.isCallExpression(n)) {
        const callee = ts.isIdentifier(n.expression) ? n.expression.text : null;
        if (callee && /^api(Fetch|Download|Upload|Get|Post|Blob)/.test(callee)) {
          const u = address(n.arguments[0]);
          let method = 'GET';
          const o = n.arguments[1];
          if (o && ts.isObjectLiteralExpression(o))
            for (const p of o.properties)
              if (p.name?.text === 'method') method = p.initializer?.text ?? '?';
          if (u?.startsWith('/')) d.urls.push([method, u, line(n.pos)]);
          else d.unsure.push([method, u, line(n.pos)]);
        }
        const name = calls(n);
        if (name === 'set' || name === 'values') {
          const inner = n.expression.expression;
          const op = calls(inner);
          if ((op === 'update' && name === 'set') || (op === 'insert' && name === 'values')) {
            const t = inner.arguments[0]?.text;
            if (t)
              d.writes.push([
                op,
                t,
                [...new Set(keysOf(n.arguments[0]))],
                line(n.expression.name.pos),
              ]);
          }
        }
        if (name === 'delete' && n.arguments[0] && ts.isIdentifier(n.arguments[0]))
          d.writes.push(['delete', n.arguments[0].text, [], line(n.expression.name.pos)]);
        if (
          /^(from|leftJoin|innerJoin|rightJoin|fullJoin)$/.test(name ?? '') &&
          n.arguments[0]?.text
        )
          d.reads.add(`${n.arguments[0].text}.`);
      }
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === K.EqualsToken &&
        ts.isPropertyAccessExpression(n.left) &&
        ts.isIdentifier(n.left.expression)
      )
        (objects[n.left.expression.text] ??= []).push(n.left.name.text);
      // patch['x'] = ...; a name chosen while running, or Object.assign, leaves the object open: '?'
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === K.EqualsToken &&
        ts.isElementAccessExpression(n.left) &&
        ts.isIdentifier(n.left.expression)
      )
        (objects[n.left.expression.text] ??= []).push(
          n.left.argumentExpression.text && ts.isStringLiteralLike(n.left.argumentExpression)
            ? n.left.argumentExpression.text
            : '?',
        );
      if (calls(n) === 'assign' && n.arguments[0]?.text)
        (objects[n.arguments[0].text] ??= []).push(
          ...n.arguments.slice(1).flatMap((a) => keysOf(a)),
        );
      if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression))
        d.props.add(n.argumentExpression.text);
      if (ts.isPropertyAccessExpression(n)) d.props.add(n.name.text);
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
        d.refs.add(`${n.expression.text}.${n.name.text}`);
        d.refs.add(n.expression.text);
        return;
      }
      if (ts.isPropertyAssignment(n)) {
        if (ts.isComputedPropertyName(n.name)) visit(n.name);
        visit(n.initializer);
        return;
      }
      if (ts.isIdentifier(n)) d.refs.add(n.text);
      ts.forEachChild(n, visit);
    };
    visit(node);
    for (const w of d.writes)
      w[2] = [
        ...new Set(
          w[2]
            .flatMap((k) => (k.startsWith('?') ? (objects[k.slice(1)] ?? ['?']) : [k]))
            .map((k) => (k.startsWith('?') ? '?' : k)),
        ),
      ];
    return { d, aliases };
  }
  const pack = (name, node, exported, from = node) => {
    const { d, aliases } = scan(node);
    return {
      n: name,
      s: line(from.getStart(src)),
      e: line(from.end),
      x: exported,
      refs: [...d.refs],
      p: file.startsWith('apps/web/') ? [...d.props] : [],
      urls: d.urls,
      un: d.unsure,
      w: d.writes.map((w) => [w[0], aliases[w[1]] ?? w[1], w[2], w[3]]),
      r: [...d.reads],
      al: aliases,
      q: [...d.sql],
      qw: [...d.sqlWrites],
    };
  };

  for (const st of src.statements) {
    const mods = st.modifiers?.map((m) => m.kind) ?? [];
    const exported = mods.includes(K.ExportKeyword);
    if (ts.isImportDeclaration(st)) {
      const from = st.moduleSpecifier.text;
      const c = st.importClause;
      if (c?.name) imports[c.name.text] = [from, 'default'];
      if (c?.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) imports[c.namedBindings.name.text] = [from, '*'];
        else
          for (const e of c.namedBindings.elements)
            imports[e.name.text] = [from, (e.propertyName ?? e.name).text];
      }
    } else if (ts.isExportDeclaration(st)) {
      const from = st.moduleSpecifier?.text;
      if (!from) {
        for (const e of st.exportClause?.elements ?? [])
          if (e.propertyName) imports[`=${e.name.text}`] = [null, e.propertyName.text];
      } else if (!st.exportClause) stars.push(from);
      else if (st.exportClause.elements)
        for (const e of st.exportClause.elements)
          imports[`=${e.name.text}`] = [from, (e.propertyName ?? e.name).text];
    } else if (ts.isVariableStatement(st)) {
      for (const v of st.declarationList.declarations) {
        const names = ts.isIdentifier(v.name)
          ? [v.name.text]
          : v.name.elements.map((e) => e.name?.text).filter(Boolean);
        const one = st.declarationList.declarations.length === 1;
        for (const nm of names) {
          const d = pack(nm, v, exported, one ? st : v);
          // pgTable(...).enableRLS() is still the table
          let c = v.initializer;
          while (
            c &&
            ts.isCallExpression(c) &&
            ts.isPropertyAccessExpression(c.expression) &&
            ts.isCallExpression(c.expression.expression)
          )
            c = c.expression.expression;
          // a table: its name and columns
          if (c && ts.isCallExpression(c) && /^pg(Table|View)/.test(c.expression.text ?? '')) {
            const cols = {};
            const o = c.arguments[1];
            if (o && ts.isObjectLiteralExpression(o))
              for (const p of o.properties) {
                let x = p.initializer;
                while (x && !(ts.isCallExpression(x) && ts.isIdentifier(x.expression)))
                  x =
                    ts.isCallExpression(x) || ts.isPropertyAccessExpression(x)
                      ? x.expression
                      : null;
                if (p.name?.text)
                  cols[p.name.text] = [
                    x?.arguments[0]?.text ?? snake(p.name.text),
                    line(p.getStart(src)),
                  ];
              }
            tables[nm] = [c.arguments[0]?.text ?? nm, cols];
            d.refs = [];
          }
          // a page: its address
          if (
            c &&
            ts.isCallExpression(c) &&
            /^create(Route|RootRoute)$/.test(c.expression.text ?? '')
          ) {
            const p = c.arguments[0]?.properties?.find((q) => q.name?.text === 'path')?.initializer;
            if (p?.text !== undefined) d.path = `/${p.text.replace(/^\//, '')}`;
          }
          decls.push(d);
        }
      }
    } else if (ts.isExportAssignment(st)) decls.push(pack('default', st, true));
    else if (st.name?.text) {
      const d = pack(mods.includes(K.DefaultKeyword) ? 'default' : st.name.text, st, exported);
      if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) d.ty = 1;
      decls.push(d);
      // server routes inside a plugin function
      if (file.startsWith('apps/api/')) {
        const find = (n) => {
          if (
            ts.isCallExpression(n) &&
            ts.isPropertyAccessExpression(n.expression) &&
            /^(get|post|put|patch|delete)$/.test(n.expression.name.text) &&
            n.arguments.length > 1
          ) {
            const a = address(n.arguments[0]);
            if (a?.startsWith('/')) {
              const r = pack(`${n.expression.name.text.toUpperCase()} ${a}`, n, false);
              routes.push(r);
              return;
            }
          }
          ts.forEachChild(n, find);
        };
        find(st);
      }
    }
  }
  return { imports, stars, decls, routes, tables };
}

// ---------------------------------------------------------------- the whole folder

function load() {
  const list = git('ls-files', '-co', '--exclude-standard', '--', 'apps', 'packages')
    .split('\n')
    .filter((f) => /\.(ts|tsx|sql)$/.test(f) && !f.endsWith('.d.ts'));
  const dir = join(tmpdir(), 'innovic-code-map');
  const store = join(
    dir,
    `${createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 12)}.json`,
  );
  let old = {};
  let links = null;
  try {
    const j = JSON.parse(readFileSync(store, 'utf8'));
    if (j.format === FORMAT) [old, links] = [j.files, j.links];
  } catch {
    /* first time */
  }
  const files = {};
  const broken = [];
  let fresh = 0;
  for (const f of new Set(list)) {
    if (isTest(f)) continue;
    let st;
    try {
      st = statSync(`${root}/${f}`);
    } catch {
      continue; // deleted here
    }
    const stamp = `${st.mtimeMs}/${st.size}`;
    if (old[f]?.t === stamp) {
      files[f] = old[f];
      continue;
    }
    fresh++;
    try {
      const text = readFileSync(`${root}/${f}`, 'utf8');
      files[f] = f.endsWith('.sql')
        ? { t: stamp, sql: sqlObjects(text) }
        : { t: stamp, ...parse(f, text) };
    } catch (e) {
      broken.push(`${f}: ${e.message}`);
      if (/not installed/.test(e.message)) throw e;
    }
  }
  if (broken.length > 20)
    throw new Error(`${broken.length} files could not be read, so no map: ${broken[0]}`);
  const same = !fresh && Object.keys(old).length === Object.keys(files).length;
  const save = (l) => {
    try {
      mkdirSync(dir, { recursive: true });
      // written beside it, then swapped: two terminals never read half a file
      const tmp = `${store}.${process.pid}`;
      writeFileSync(tmp, JSON.stringify({ format: FORMAT, files, links: l }));
      renameSync(tmp, store);
    } catch {
      /* the saved result only makes the next answer faster */
    }
  };
  return { files, fresh, broken, tests: list.filter(isTest), links: same ? links : null, save };
}

/** Views, functions and triggers a migration makes or drops, with the words in their text. */
function sqlObjects(text) {
  const clean = text.replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
  const out = [];
  const at = (i) => text.slice(0, i).split('\n').length;
  const re =
    /\b(create\s+(?:or\s+replace\s+)?|drop\s+)(materialized\s+view|view|function|(?:constraint\s+)?trigger)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?"?([a-z_0-9]+)"?/gi;
  const hits = [...clean.matchAll(re)];
  for (const m of hits) {
    const kind = /trigger/i.test(m[2]) ? 'trigger' : /function/i.test(m[2]) ? 'function' : 'view';
    const drop = /^drop/i.test(m[1]);
    const rest = clean.slice(m.index);
    let body = rest.slice(0, rest.search(/;/) + 1 || undefined);
    if (kind === 'function' && !drop) {
      const q = /\$(\w*)\$/.exec(rest);
      const end = q ? rest.indexOf(q[0], q.index + q[0].length) : -1;
      if (end > 0) body = rest.slice(0, end);
    }
    const on =
      kind === 'trigger'
        ? /\bon\s+(?:public\.)?"?([a-z_0-9]+)"?/i.exec(body.slice(m[0].length))?.[1]
        : null;
    const run =
      kind === 'trigger'
        ? /\bexecute\s+(?:function|procedure)\s+(?:public\.)?"?([a-z_0-9]+)/i.exec(body)?.[1]
        : null;
    out.push({
      k: kind,
      n: m[3].toLowerCase(),
      drop,
      on: on?.toLowerCase() ?? null,
      run: run?.toLowerCase() ?? null,
      l: at(m.index),
      w: drop ? [] : [...new Set(body.toLowerCase().match(/\b[a-z][a-z0-9_]*\b/g) ?? [])],
    });
  }
  return out;
}

const t0 = performance.now();
const marks = [];
const mark = (n) => marks.push(`${n} ${Math.round(performance.now() - t0)}`);
const { files, fresh, broken, tests, links, save } = load();
mark('files');
const has = (f) => Object.hasOwn(files, f);

const resolved = new Map();
function resolve(from, spec) {
  const key = `${from.slice(0, from.lastIndexOf('/'))}|${spec}`;
  if (resolved.has(key)) return resolved.get(key);
  let base = null;
  if (spec.startsWith('.')) base = posix.join(posix.dirname(from), spec);
  else if (spec.startsWith('@/'))
    base = `${from.split('/').slice(0, 2).join('/')}/src/${spec.slice(2)}`;
  else if (spec === '@innovic/shared') base = 'packages/shared/src/index';
  else if (spec.startsWith('@innovic/shared/')) base = `packages/shared/src/${spec.slice(16)}`;
  let hit = null;
  if (base) {
    const b = base.replace(/\.js$/, '');
    hit = [b, `${b}.ts`, `${b}.tsx`, `${b}/index.ts`, `${b}/index.tsx`].find(has) ?? null;
  }
  resolved.set(key, hit);
  return hit;
}

const WORKED_OUT = new Set(['f', 'id', 'out', 'read', 'write', 'route']);
const bare = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !WORKED_OUT.has(k)));
const nodes = new Map(); // "file#name" -> part
for (const [f, x] of Object.entries(files)) {
  for (const d of x.decls ?? [])
    nodes.set(`${f}#${d.n}`, Object.assign(d, { f, id: `${f}#${d.n}` }));
  for (const d of x.routes ?? [])
    nodes.set(`${f}#${d.n}`, Object.assign(d, { f, id: `${f}#${d.n}`, route: true }));
}

/** Where a name of a file is really written, through every re-export. */
const origins = new Map();
function origin(file, name) {
  const k = `${file}#${name}`;
  if (!origins.has(k)) origins.set(k, find(file, name, new Set()));
  return origins.get(k);
}
function find(file, name, seen) {
  const k = `${file}#${name}`;
  if (seen.has(k) || !files[file]?.decls) return null;
  seen.add(k);
  if (nodes.has(k)) return k;
  const im = files[file].imports[`=${name}`] ?? files[file].imports[name];
  if (im) {
    const to = im[0] === null ? file : resolve(file, im[0]);
    const hit = to && find(to, im[1], seen);
    if (hit) return hit;
  }
  for (const s of files[file].stars) {
    const to = resolve(file, s);
    const hit = to && find(to, name, seen);
    if (hit) return hit;
  }
  return null;
}

const tableOf = new Map(); // node id -> [sql name, columns, code name]
for (const [f, x] of Object.entries(files))
  for (const [n, t] of Object.entries(x.tables ?? {})) tableOf.set(`${f}#${n}`, [...t, n]);
const tableNames = new Map([...tableOf.values()].map((t) => [t[0], t]));

for (const d of nodes.values()) {
  if (links) {
    const [out, read, write] = links[d.id];
    Object.assign(d, { out: new Set(out), read: new Set(read), write });
    continue;
  }
  const im = files[d.f].imports;
  const target = (name) => {
    if (d.al?.[name]) return target(d.al[name] === name ? '' : d.al[name]);
    if (nodes.has(`${d.f}#${name}`)) return `${d.f}#${name}`;
    const i = im[name];
    if (!i || i[1] === '*') return null;
    const to = resolve(d.f, i[0]);
    return to && origin(to, i[1]);
  };
  d.out = new Set();
  d.read = new Set();
  d.write = [];
  for (const r of d.refs) {
    const dot = r.indexOf('.');
    if (dot < 0) {
      const t = target(r);
      if (t && t !== d.id && !tableOf.has(t)) d.out.add(t);
      continue;
    }
    const [a, b] = [r.slice(0, dot), r.slice(dot + 1)];
    if (im[a]?.[1] === '*') {
      const to = resolve(d.f, im[a][0]);
      const t = to && origin(to, b);
      if (t && tableOf.has(t)) d.read.add(tableOf.get(t)[0]);
      else if (t) d.out.add(t);
      continue;
    }
    const t = target(a);
    if (t && tableOf.has(t)) {
      const [sqlName, cols] = tableOf.get(t);
      d.read.add(cols[b] ? `${sqlName}.${cols[b][0]}` : sqlName);
    }
  }
  for (const r of d.r) {
    const t = target(r.slice(0, -1));
    if (t && tableOf.has(t)) d.read.add(tableOf.get(t)[0]);
  }
  for (const [op, name, keys, line] of d.w) {
    const t = target(name);
    if (!t || !tableOf.has(t)) continue;
    const [sqlName, cols] = tableOf.get(t);
    d.write.push({ op, table: sqlName, cols: keys.map((k) => cols[k]?.[0] ?? '?'), line });
  }
  for (const q of d.q) if (tableNames.has(q) || /^v_/.test(q)) d.read.add(q);
  for (const q of d.qw)
    if (tableNames.has(q)) d.write.push({ op: 'sql', table: q, cols: ['?'], line: d.s });
}
if (!links) {
  const l = {};
  for (const d of nodes.values()) l[d.id] = [[...d.out], [...d.read], d.write];
  // only the parts as read, not what was worked out from them
  const plain = Object.fromEntries(
    Object.entries(files).map(([f, x]) => [
      f,
      x.sql ? x : { ...x, decls: x.decls.map(bare), routes: x.routes.map(bare) },
    ]),
  );
  Object.assign(files, plain);
  save(l);
}
const usedBy = new Map();
for (const d of nodes.values())
  for (const t of d.out) (usedBy.get(t) ?? usedBy.set(t, new Set()).get(t)).add(d.id);

mark('links');
// web address -> server route
const server = [...nodes.values()].filter((d) => d.route);
const bySize = new Map(); // 'GET 3' -> [route, its words]
for (const r of server) {
  const [m, p] = r.n.split(' ');
  const s = p.split('/').filter(Boolean);
  for (const k of [`${m} ${s.length}`, `? ${s.length}`])
    (bySize.get(k) ?? bySize.set(k, []).get(k)).push([r, s]);
}
const routeMemo = new Map();
function routeOf(method, url) {
  const k = `${method} ${url}`;
  if (!routeMemo.has(k)) routeMemo.set(k, matchRoute(method, url));
  return routeMemo.get(k);
}
function matchRoute(method, url) {
  const u = url.split('/').filter(Boolean);
  let best = null;
  let score = -1;
  for (const [r, s] of bySize.get(`${method} ${u.length}`) ?? []) {
    let n = 0;
    if (
      !s.every((x, i) =>
        x === u[i]
          ? ((n += 2), true)
          : x.startsWith(':')
            ? ((n += u[i] === ':x' ? 1 : 0), true)
            : u[i] === ':x' && x.startsWith(':'),
      )
    )
      continue;
    if (n > score) [best, score] = [r, n];
  }
  return best;
}

// Shared building blocks: named, not opened.
const isShared = (f) =>
  /^apps\/web\/src\/(ui|components|lib|styles|routes)\/|^apps\/web\/src\/router|^packages\//.test(
    f,
  ) || /^apps\/api\/src\/(lib|db|plugins)\//.test(f);

/** Everything reached from some parts. stop(node) = named but not opened. */
function reach(starts, stop = () => false) {
  const seen = new Map(starts.map((s) => [s, 0]));
  const q = [...starts];
  while (q.length) {
    const id = q.shift();
    const d = nodes.get(id);
    if (seen.get(id) > 0 && stop(d)) continue;
    for (const t of d.out)
      if (!seen.has(t)) {
        seen.set(t, seen.get(id) + 1);
        q.push(t);
      }
  }
  return seen;
}

const pages = [...nodes.values()].filter((d) => d.path !== undefined);
const isPage = new Set(pages.map((p) => p.id));
const webStop = (d) => isShared(d.f) || isPage.has(d.id);
const apiStop = (d) => /^apps\/api\/src\/(db|plugins)\//.test(d.f) || d.f.startsWith('packages/');
const screenParts = new Map();
/** The web parts of a page and the server routes it calls. */
function screen(p) {
  if (screenParts.has(p.id)) return screenParts.get(p.id);
  const web = reach([p.id], webStop);
  const calls = [];
  const unsure = [];
  for (const id of web.keys()) {
    const d = nodes.get(id);
    if (isPage.has(id) && id !== p.id) continue;
    if (isShared(d.f) && !/^apps\/web\/src\/components\//.test(d.f)) continue;
    for (const [m, u, l] of d.urls) {
      const r = routeOf(m, u);
      if (r) calls.push([m, u, d, l, r]);
      else {
        const seg = u.split('/').filter(Boolean);
        const can = server.filter((r) => {
          const [rm, rp] = r.n.split(' ');
          const x = rp.split('/').filter(Boolean);
          return (
            rm === m &&
            x.length === seg.length &&
            x.every((y, i) => seg[i] === ':x' || y.startsWith(':') || y === seg[i])
          );
        });
        unsure.push(
          `${d.f}:${l} calls ${m} ${u.replaceAll(':x', '...')}: ${can.length ? `one of ${can.length} server routes, chosen while running` : 'no such server route found'}`,
        );
      }
    }
    for (const [m, , l] of d.un)
      unsure.push(`${d.f}:${l} calls an address built while running (${m})`);
  }
  const out = { web, calls, unsure };
  screenParts.set(p.id, out);
  return out;
}

// the database's own rules: the last migration that made each object counts
const db = new Map();
for (const f of Object.keys(files)
  .filter((f) => f.endsWith('.sql'))
  .sort())
  for (const o of files[f].sql) {
    const k = `${o.k}|${o.n}|${o.on ?? ''}`;
    if (o.drop)
      for (const x of [...db.keys()])
        if (x === k || (o.k === 'view' && x === `view|${o.n}|`)) db.delete(x);
    if (!o.drop) db.set(k, { ...o, f });
  }
const dbFor = (tables) => {
  const t = new Set(tables);
  const trig = [];
  const views = [];
  for (const o of db.values()) {
    if (o.k === 'trigger' && t.has(o.on)) trig.push(o);
    if (o.k === 'view' && o.w.some((w) => t.has(w))) views.push(o);
  }
  return { trig, views };
};

const map = (() => {
  try {
    return JSON.parse(readFileSync(`${root}/docs/features/map.json`, 'utf8'));
  } catch {
    return {};
  }
})();
const rulesOf = (fs) =>
  Object.keys(map).filter((k) => [...fs].some((f) => map[k].some((p) => f.startsWith(p))));

// ---------------------------------------------------------------- the answer

const lines = [];
const say = (s = '') => lines.push(s);
const CUT = flag('all') ? Infinity : 25;
const show = (title, items, cut = CUT) => {
  if (!items.length) return;
  say(`\n${title}`);
  for (const i of items.slice(0, cut)) say(`  ${i}`);
  if (items.length > cut) say(`  ... and ${items.length - cut} more (--all shows them)`);
};
const at = (d) => `${d.f}:${d.s}-${d.e}  ${d.n}`;
const pageName = (p) => `${p.path}  (${p.f})`;
const group = (ds) => {
  const by = new Map();
  for (const d of ds) (by.get(d.f) ?? by.set(d.f, []).get(d.f)).push(d);
  return [...by].map(
    ([f, l]) =>
      `${f}: ${l
        .sort((a, b) => a.s - b.s)
        .map((d) => `${d.n} ${d.s}-${d.e}`)
        .join(', ')}`,
  );
};
const isCode = (d) => !d.ty && !/^[A-Z][A-Z_0-9]+$/.test(d.n);
const testsFor = (fs) => {
  const dirs = new Set(
    [...fs].map((f) => /^apps\/\w+\/src\/modules\/[^/]+\//.exec(f)?.[0]).filter(Boolean),
  );
  return tests.filter((t) => [...dirs].some((x) => t.startsWith(x)));
};
function writesOf(ids) {
  const by = new Map();
  for (const id of ids) {
    const d = nodes.get(id);
    for (const w of d.write) {
      const l = by.get(w.table) ?? by.set(w.table, new Map()).get(w.table);
      l.set(d.id, `${d.n} (${d.f.replace('apps/api/src/', '')}:${w.line})`);
    }
  }
  return by;
}
/** Pages that reach any of these parts: through the web code, or through a server route. */
function pagesUsing(ids) {
  const want = new Set(ids);
  const back = new Set(want);
  const q = [...want];
  while (q.length)
    for (const u of usedBy.get(q.pop()) ?? [])
      if (!back.has(u)) {
        back.add(u);
        q.push(u);
      }
  return pages.filter((p) => {
    const s = screen(p);
    for (const id of s.web.keys()) if (want.has(id)) return true;
    return s.calls.some((c) => back.has(c[4].id));
  });
}

function top(kind, what) {
  say(`CODE MAP  ${kind}: ${what}`);
  let head = '';
  try {
    head = git('rev-parse', '--short=8', 'HEAD').trim();
  } catch {
    /* no commit yet */
  }
  say(
    `Folder ${root}, version ${head}, made ${fresh ? `now (${fresh} files read again)` : 'from unchanged code'}.`,
  );
  try {
    const n = Number(git('rev-list', '--count', 'HEAD..origin/test', '--', 'apps', 'packages'));
    if (n)
      say(
        `WARNING: this folder is ${n} code change(s) behind test. Merge origin/test first, then ask again.`,
      );
  } catch {
    /* test is not known here */
  }
  if (broken.length)
    say(`WARNING: ${broken.length} file(s) could not be read: ${broken.slice(0, 3).join('; ')}`);
}
const LIMIT =
  'This map shows where to look. Names or addresses built while the program runs are not followed. Before changing a quantity, status, date or money figure, also search the code for its name (git grep).';

const covered = new Set();
function rulesLine(fs) {
  const r = rulesOf(fs);
  r.forEach((x) => covered.add(x));
  show('RULES (read in full first)', [
    'docs/DECISIONS.md',
    ...r.map((x) => `docs/features/${x}.md`),
  ]);
}

function answerScreen(p) {
  const s = screen(p);
  const own = [...s.web.keys()].map((id) => nodes.get(id));
  const all = own.filter((d) => !isShared(d.f) && (!isPage.has(d.id) || d === p));
  // a file of names and types only is still a file to look at
  const withCode = new Set(all.filter(isCode).map((d) => d.f));
  const main = all.filter((d) => isCode(d) || !withCode.has(d.f));
  const shared = own.filter(
    (d) =>
      /^apps\/web\/src\/(ui|components)\//.test(d.f) &&
      /^[A-Z]/.test(d.n) &&
      !/^[A-Z_0-9]+$/.test(d.n),
  );
  top('screen', p.path);
  const routes = [...new Set(s.calls.map((c) => c[4]))];
  // rules: the page's own folder first, then every folder whose save it calls
  rulesLine(new Set([p.f, ...routes.filter((r) => !r.n.startsWith('GET')).map((r) => r.f)]));
  const folder = p.f.replace(/[^/]+\/[^/]+$/, '');
  const mine = main.filter((d) => d.f.startsWith(folder));
  const other = main.filter((d) => !d.f.startsWith(folder));
  // the files named like the page come first
  const pw = words(`${p.path} ${p.f.split('/').pop()}`).filter(
    (w) => w !== 'id' && !words(folder).includes(w),
  );
  const near = (f) => -pw.filter((w) => words(f.split('/').pop()).includes(w)).length;
  const sorted = group(mine).sort((a, b) => near(a.split(':')[0]) - near(b.split(':')[0]));
  show(
    `SCREEN (${folder}) file: part first line-last line`,
    sorted.map((x) => x.slice(folder.length)),
    flag('all') ? Infinity : 40,
  );
  show(
    'PARTS FROM OTHER FOLDERS (apps/web/src/modules/)',
    flag('all')
      ? group(other)
      : [...new Set(other.map((d) => d.f.replace('apps/web/src/modules/', '')))].sort(),
  );
  if (shared.length)
    show('SHARED PARTS it uses (a change there changes many screens)', [
      [...new Set(shared.map((d) => d.n))].sort().join(', '),
    ]);
  const routeLine = (r) => {
    const fns = [...r.out]
      .map((t) => nodes.get(t))
      .filter(
        (d) =>
          d &&
          d.f.startsWith('apps/api/') &&
          !/Schema$|Error$|^\w*(Param|Query|Body)s?$/.test(d.n) &&
          !d.ty &&
          !apiStop(d),
      );
    return `${r.n}  ${r.f.replace('apps/api/src/', '')}:${r.s} -> ${fns.map((d) => `${d.n} ${d.f.replace('apps/api/src/', '')}:${d.s}-${d.e}`).join(', ') || '(inside the route)'}`;
  };
  const saves = routes.filter((r) => !r.n.startsWith('GET'));
  show('SAVES (apps/api/src/)', saves.map(routeLine).sort());
  show(
    'READS (apps/api/src/)',
    routes
      .filter((r) => r.n.startsWith('GET'))
      .map(routeLine)
      .sort(),
  );
  // the document's own saves; Cancel, approval and so on have a map of their own
  const module = folder.replace('apps/web/', 'apps/api/');
  const ownSaves = saves.filter((r) => r.f.startsWith(module));
  const deep = reach(
    (ownSaves.length ? ownSaves : saves).map((r) => r.id),
    apiStop,
  );
  // the server files behind the addresses: the document's own with lines, the rest by name
  const behind = [
    ...reach(
      routes.map((r) => r.id),
      apiStop,
    ).keys(),
  ]
    .map((id) => nodes.get(id))
    .filter((d) => !d.route);
  const apiParts = behind.filter(
    (d) => d.f.startsWith('apps/api/') && !/^[A-Z]\w*Error$/.test(d.n),
  );
  const apiCode = new Set(apiParts.filter(isCode).map((d) => d.f));
  const code = apiParts.filter((d) => isCode(d) || !apiCode.has(d.f));
  show(
    `SERVER PARTS behind them (${module})`,
    group(code.filter((d) => d.f.startsWith(module))).map((x) => x.slice(module.length)),
  );
  const near2 = [...deep.keys()]
    .map((id) => nodes.get(id))
    .filter(
      (d) => d.f.startsWith('apps/api/src/') && isCode(d) && !d.route && !d.f.startsWith(module),
    );
  const byFile = (ds) =>
    [...new Set(ds.map((d) => d.f.replace('apps/api/src/', '')))]
      .filter((f) => f !== 'db/schema.ts')
      .sort();
  const first = byFile(near2);
  show('SERVER FILES outside it that its own saves run (apps/api/src/)', first, 40);
  const rest = byFile(code.filter((d) => !d.f.startsWith(module))).filter(
    (f) => !first.includes(f),
  );
  show(
    '... and that its other saves and reads run',
    flag('all') ? rest : [`${rest.length} files (--all lists them)`],
  );
  const types = [
    ...new Set(
      [...own, ...routes, ...code]
        .flatMap((d) => [...d.out])
        .map((t) => nodes.get(t).f)
        .filter((f) => f.startsWith('packages/shared/src/schemas/')),
    ),
  ].sort();
  const ownTypes = new Set(
    [...routes, ...code]
      .filter((d) => d.f.startsWith(module))
      .flatMap((d) => [...d.out])
      .map((t) => nodes.get(t).f),
  );
  show(
    'SHARED DATA SHAPES (packages/shared/src/schemas/)',
    (flag('all') ? types : types.filter((f) => ownTypes.has(f))).map((f) => f.split('/').pop()),
  );
  const w = writesOf(deep.keys());
  show(
    `TABLES ${ownSaves.length ? `the saves of ${module}` : 'these saves'} can write, and the function that does it`,
    [...w]
      .sort()
      .map(
        ([t, l]) =>
          `${t}: ${[...l.values()].slice(0, 4).join(', ')}${l.size > 4 ? `, +${l.size - 4} more` : ''}`,
      ),
  );
  const { trig, views } = dbFor(w.keys());
  show(
    'RULES INSIDE THE DATABASE on those tables (triggers)',
    trig
      .filter((o) => o.run !== 'set_updated_at')
      .map((o) => `${o.on}: ${o.n} runs ${o.run} (${o.f.split('/').pop()}:${o.l})`),
    flag('all') ? Infinity : 15,
  );
  show(
    'VIEWS that read those tables',
    [[...new Set(views.map((v) => `${v.n} (${v.f.split('/').pop()})`))].join(', ')].filter(Boolean),
  );
  const own1 = (id) =>
    /^[A-Z]\w*[a-z]/.test(nodes.get(id).n) &&
    !nodes.get(id).ty &&
    nodes.get(id).f.startsWith(folder) &&
    nodes.get(id).f.endsWith('x');
  const same = pages.filter(
    (q) =>
      q !== p &&
      [...screen(q).web.keys()].some((id) => s.web.has(id) && !isPage.has(id) && own1(id)),
  );
  show('OTHER SCREENS that use the same parts', same.map(pageName), flag('all') ? Infinity : 12);
  show(
    'TESTS of the page and of its saves',
    testsFor(new Set([p.f, ...saves.map((r) => r.f)])),
    flag('all') ? Infinity : 10,
  );
  show('NOT SURE (look by hand)', [...new Set(s.unsure)], 10);
  say(`\n${LIMIT}`);
}

function answerPart(d) {
  top('function', `${d.n}  ${d.f}:${d.s}-${d.e}`);
  rulesLine([d.f]);
  const users = [...(usedBy.get(d.id) ?? [])].map((id) => nodes.get(id));
  show('USED BY', group(users));
  show(
    'USES',
    group(
      [...d.out].map((t) => nodes.get(t)).filter((x) => isCode(x) && !x.f.startsWith('packages/')),
    ),
  );
  const deep = reach([d.id], apiStop);
  show(
    'TABLES it can write',
    [...writesOf(deep.keys())].map(([t, l]) => `${t}: ${[...l.values()].slice(0, 4).join(', ')}`),
  );
  show('SCREENS that reach it', pagesUsing([d.id]).map(pageName));
  show(
    'TESTS that name it',
    tests.filter((t) => {
      try {
        return readFileSync(`${root}/${t}`, 'utf8').includes(d.n);
      } catch {
        return false;
      }
    }),
  );
  say(`\n${LIMIT}`);
}

function answerFigure(table, col) {
  const t = tableNames.get(table);
  const key = `${table}.${col}`;
  const code = Object.entries(t[1]).find(([, c]) => c[0] === col);
  top('figure', `${key}  (in code ${t[2]}.${code[0]}, ${SCHEMA}:${code[1][1]})`);
  const w = [];
  const maybe = [];
  const r = [];
  for (const d of nodes.values()) {
    if (!d.f.startsWith('apps/api/')) continue;
    for (const x of d.write.filter((x) => x.table === table && x.op !== 'delete')) {
      if (x.cols.includes(col)) w.push({ d, x });
      else if (x.cols.includes('?') && x.op !== 'sql')
        maybe.push(`${d.f}:${x.line}  ${d.n} saves fields that are chosen while running`);
      else if (x.op === 'sql' && d.q.includes(col))
        maybe.push(`${d.f}:${d.s}-${d.e}  ${d.n} (SQL text)`);
    }
    if (d.read.has(key)) r.push(d);
    else if (d.q.includes(col) && d.read.has(table)) r.push(d);
  }
  rulesLine(new Set([...w.map((x) => x.d.f), `apps/api/src/modules/${table.replace(/_/g, '-')}/`]));
  show('WRITTEN BY', [...new Set(w.map(({ d, x }) => `${d.f}:${x.line}  ${d.n} (${x.op})`))]);
  show('MAY WRITE IT (look by hand)', [...new Set(maybe)]);
  show('READ BY (server)', group(r));
  const objs = [...db.values()].filter(
    (o) => o.w.includes(col) && (o.on === table || o.w.includes(table)),
  );
  show(
    'INSIDE THE DATABASE',
    objs.map((o) => `${o.k} ${o.n}${o.on ? ` on ${o.on}` : ''} (${o.f.split('/').pop()}:${o.l})`),
  );
  // a screen shows it when its own code uses a field of that name (dueDate, jcDueDate)
  const Cap = code[0][0].toUpperCase() + code[0].slice(1);
  const named = (d) =>
    d.p.some((x) => x === code[0] || x.endsWith(Cap)) || d.refs.includes(code[0]);
  const reached = pagesUsing([...r, ...w.map((x) => x.d)].map((d) => d.id));
  const places = new Set();
  const sure = reached.filter((q) => {
    const l = [...screen(q).web.keys()]
      .map((id) => nodes.get(id))
      .filter((d) => !isShared(d.f) && (!isPage.has(d.id) || d === q) && named(d));
    l.forEach((d) => places.add(d));
    return l.length;
  });
  rulesOf(new Set([...places].map((d) => d.f))).forEach((x) => covered.add(x));
  show(
    `WEB CODE with a field named ${code[0]} or ...${Cap}`,
    group([...places]).map((x) => x.replace('apps/web/src/modules/', '')),
  );
  show(
    'SCREENS that can show it or change it',
    sure.map((q) => q.path),
    flag('all') ? Infinity : 30,
  );
  if (reached.length > sure.length)
    say(
      `  (${reached.length - sure.length} more screens call a server function that reads it, but do not name it)`,
    );
  say(`\n${LIMIT}`);
}

function answerFile(f) {
  const parts = [...nodes.values()].filter((d) => d.f === f);
  top('file', `${f}${parts.length ? '' : ' (new, or no code in it yet)'}`);
  rulesLine([f]);
  show(
    'PARTS: name lines <- used by',
    parts
      .filter((d) => isCode(d) || parts.length < 15)
      .map((d) => {
        const u = [
          ...new Set(
            [...(usedBy.get(d.id) ?? [])].map((id) => nodes.get(id).f).filter((x) => x !== f),
          ),
        ];
        return `${d.n} ${d.s}-${d.e}${u.length ? ` <- ${u.slice(0, 4).join(', ')}${u.length > 4 ? `, +${u.length - 4} more` : ''}` : ''}`;
      }),
    flag('all') ? Infinity : 60,
  );
  show(
    'SCREENS that reach it',
    pagesUsing(parts.map((d) => d.id)).map((q) => q.path),
  );
  say(`\n${LIMIT}`);
}

const words = (s) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/ies$/, 'y').replace(/s$/, '') : w));
// the owner's short names
const SHORT = {
  jc: 'job card',
  so: 'sales order',
  jwso: 'job work order',
  po: 'purchase order',
  pr: 'purchase request',
  pro: 'production order',
  rc: 'route card',
  grn: 'goods receipt note',
  dc: 'delivery challan',
  nc: 'nc register',
  create: 'new',
  add: 'new',
  view: 'detail',
  customer: 'client',
};
// the names in the menu: "JC Operations" -> /jc-ops
const MENU = new Map();
try {
  const nav = readFileSync(join(root, 'apps/web/src/components/shared/nav-sections.ts'), 'utf8');
  for (const m of nav.matchAll(/to: '([^']+)',\s*label: (?:'([^']+)'|"([^"]+)")/g)) {
    const to = m[1].split('?')[0];
    MENU.set(to, [...(MENU.get(to) ?? []), m[2] ?? m[3]]);
  }
} catch {
  /* no menu file: the page addresses are enough */
}
const SKIP = new Set(['screen', 'page', 'the', 'of', 'a', 'in', 'on', 'change', 'master', 'form']);

function findScreens(q) {
  const plain = words(q).filter((w) => !SKIP.has(w));
  const ask = [...new Set(plain)];
  const last = plain.at(-1);
  return pages
    .map((p) => {
      const own = words(`${p.path} ${p.f.replace(/^apps\/web\/src\/modules\//, '')}`);
      const names = MENU.get(p.path) ?? MENU.get(`/${p.path.split('/')[1]}`) ?? [];
      const set = new Set([
        ...own,
        ...names.flatMap(words),
        ...(own.includes('id') && !own.includes('edit') ? ['detail', 'status'] : []),
        ...(/\/list\.tsx$/.test(p.f) ? ['list'] : []),
      ]);
      // the word itself, or its long name: "grn" is in party-grn, and it is goods-receipts
      const long = (w) => (SHORT[w] ? words(SHORT[w]) : []);
      const has = (w) => set.has(w) || (long(w).length && long(w).every((x) => set.has(x)));
      const exact =
        MENU.has(p.path) && names.some((x) => words(x).join(' ') === words(q).join(' '));
      const hit = ask.filter(has).length + (exact ? 2 : 0);
      const said = new Set(ask.flatMap((w) => [w, ...long(w)]));
      const extra = [...new Set(words(p.path))].filter((w) => !said.has(w) && w !== 'id').length;
      const list = /^(edit|new|create|detail|view|status|list)$/.test(last ?? '')
        ? 0
        : /\/list\.tsx$/.test(p.f)
          ? 0.2
          : 0;
      return { p, hit, score: hit - extra * 0.3 + list };
    })
    .filter((x) => ask.length && x.hit >= ask.length - 0.01)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p);
}

function answer(q) {
  const dotted = /^(\w+)\.(\w+)$/.exec(q);
  if (dotted) {
    const t = tableNames.get(dotted[1].toLowerCase()) ?? tableNames.get(snake(dotted[1]));
    if (t) {
      const c = Object.entries(t[1]).find(
        ([k, v]) => k === dotted[2] || v[0] === dotted[2] || v[0] === snake(dotted[2]),
      );
      if (c) return answerFigure(t[0], c[1][0]);
      say(
        `Table ${t[0]} has no "${dotted[2]}". Its fields: ${Object.values(t[1])
          .map((v) => v[0])
          .join(', ')}`,
      );
      return 1;
    }
  }
  const page = pages.find(
    (p) => p.path === q || p.path === `/${q.replace(/^\//, '')}` || p.f === q.replace(/\\/g, '/'),
  );
  if (page) return answerScreen(page);
  const path = q.replace(/\\/g, '/').replace(`${root}/`, '');
  if (/^(apps|packages)\//.test(path)) return answerFile(path);
  if (/^\w+$/.test(q)) {
    const parts = [...nodes.values()].filter((d) => d.n === q);
    if (parts.length === 1) return answerPart(parts[0]);
    if (parts.length > 1) {
      say(`${parts.length} parts are named "${q}":`);
      for (const d of parts) {
        say(`  ${at(d)}`);
        for (const u of group([...(usedBy.get(d.id) ?? [])].map((id) => nodes.get(id))).slice(0, 5))
          say(`      used by ${u}`);
      }
      return 0;
    }
  }
  // fields whose name has the asked words: "job card due date" -> job_cards.due_date
  const ask = new Set(words(q).flatMap((w) => (SHORT[w] ? words(SHORT[w]) : [w])));
  const figures = [];
  for (const [name, cols] of tableOf.values())
    for (const [c] of Object.values(cols)) {
      const cw = words(c);
      const tw = words(name);
      if (cw.every((w) => ask.has(w)) && [...ask].every((w) => cw.includes(w) || tw.includes(w)))
        figures.push(`${name}.${c}`);
    }
  const hits = findScreens(q);
  if (figures.length && !hits.length) {
    if (figures.length === 1) return answerFigure(...figures[0].split('.'));
    say(`"${q}" can be one of these figures. Ask again with one of them:`);
    figures.slice(0, 20).forEach((f) => say(`  ${f}`));
    return 0;
  }
  if (hits.length) {
    answerScreen(hits[0]);
    if (hits.length > 1)
      show(
        'NOT THIS SCREEN? Ask again with the address of one of these',
        hits.slice(1).map((p) => p.path),
        12,
      );
    if (figures.length) show('As a figure', figures);
    return 0;
  }
  const near = [...nodes.values()]
    .filter((d) => words(q).every((w) => words(d.n).includes(w)))
    .slice(0, 15);
  say(
    `Nothing found for "${q}". Use the words of the page address, a function name, or table.field.`,
  );
  show('Functions with these words', near.map(at));
  return 1;
}

if (flag('menu')) {
  for (const [to, names] of MENU)
    for (const x of names) {
      const got = findScreens(x)[0]?.path;
      say(`${x} -> ${got}${got === to ? '' : `   WRONG, menu says ${to}`}`);
    }
} else if (!query) {
  say(
    'Usage: node scripts/code-map.mjs "<screen words | page address | function | table.field>" [--all]',
  );
  say(
    `${pages.length} pages, ${server.length} server routes, ${tableOf.size} tables, ${db.size} database objects known.`,
  );
  process.exitCode = 1;
} else process.exitCode = answer(query) || 0;
mark('answer');
if (covered.size) {
  try {
    appendFileSync(
      process.env.CODE_MAP_LOG || join(homedir(), '.claude', 'code-map.tsv'),
      `${[new Date().toISOString(), root, [...covered].join(','), query.replace(/\s+/g, ' ')].join('\t')}\n`,
    );
  } catch {
    /* no note: the gate then asks again */
  }
}
if (flag('time')) say(`(ms: started at ${Math.round(t0)}, then ${marks.join(', ')})`);
console.log(flag('json') ? JSON.stringify(lines) : lines.join('\n'));
if (!existsSync(root)) process.exitCode = 1;
