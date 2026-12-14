#!/usr/bin/env node
/**
 * sync-design-tokens — keep apps/web/src/styles/tokens.css in step with the
 * Innovic ERP design system.
 *
 * WHY THIS EXISTS
 * The app does not read the design system at runtime. Nothing on
 * innovicerp.com fetches from Claude Design or from the erp-design-system repo:
 * the design system is a SPECIFICATION, and every value in it has to be carried
 * into tokens.css by hand. That is how the field-width change sat unnoticed for
 * two days — nothing compared the two.
 *
 * WHAT IT DOES
 *   --check   (default) report drift and exit 1 if any. Safe to run in CI.
 *   --write   patch the drifted values into tokens.css, in place.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 * It never regenerates tokens.css. That file carries the reasoning behind its
 * values — most importantly the shadcn-collision warning at the top — and a
 * generated file would throw all of it away. Instead it rewrites ONE declaration
 * at a time and leaves every comment, every blank line and every ordering
 * decision exactly as it found them.
 *
 * It never invents a token. A value in the design system that the app has no
 * name for is REPORTED, not inserted: where a new token belongs in the file, and
 * whether the app should adopt it at all, is a judgement call. `--field-date`
 * and `--field-doc` arrived that way.
 *
 * It never writes a name that apps/web/src/index.css defines. Those are shadcn's
 * slots (--accent, --primary, --ring, …). Tailwind hoists index.css's
 * `@layer base :root` AFTER the imported tokens.css, so a value written here
 * would lose the cascade and every `var()` would resolve to an HSL triplet,
 * which is not a colour. tokens.css's own header documents this; the deny list
 * is read from index.css rather than hard-coded so it cannot drift.
 *
 * USAGE
 *   node scripts/sync-design-tokens.mjs                 # check, default paths
 *   node scripts/sync-design-tokens.mjs --write
 *   node scripts/sync-design-tokens.mjs --design ../erp-design-system
 *   DESIGN_SYSTEM_DIR=/path/to/erp-design-system node scripts/sync-design-tokens.mjs
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');

const argv = process.argv.slice(2);
const WRITE = argv.includes('--write');
const QUIET = argv.includes('--quiet');

function argValue(flag) {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
}

/** The design system checkout. Default: a sibling of the repo, which is where
 *  `git clone` of erp-design-system lands next to the worktrees. */
const DESIGN_DIR = resolve(
  argValue('--design') ?? process.env.DESIGN_SYSTEM_DIR ?? join(REPO, '..', 'erp-design-system'),
);

const APP_TOKENS = join(REPO, 'apps/web/src/styles/tokens.css');
const APP_INDEX = join(REPO, 'apps/web/src/index.css');

/** The design system's token files, in the order styles.css imports them.
 *  components.css, print.css and po-compact.css are NOT here on purpose: they
 *  are component rules, not :root tokens, and belong to innovic-theme.css. */
const DESIGN_TOKEN_FILES = ['tokens/colors.css', 'tokens/typography.css', 'tokens/spacing.css'];

const RED = (s) => `\u001b[31m${s}\u001b[0m`;
const GREEN = (s) => `\u001b[32m${s}\u001b[0m`;
const YELLOW = (s) => `\u001b[33m${s}\u001b[0m`;
const DIM = (s) => `\u001b[2m${s}\u001b[0m`;

function die(msg) {
  console.error(RED(`sync-design-tokens: ${msg}`));
  process.exit(2);
}

/**
 * Pull `--name: value;` declarations out of a stylesheet.
 *
 * Comments are stripped FIRST, so a token that is commented out — the way
 * tokens.css records `--accent` as deliberately absent — is not read as live.
 * Values keep their `calc(...)` and `var(...)` text verbatim; the point is to
 * compare what the two files SAY, not what a browser would compute.
 */
function readTokens(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = new Map();
  const re = /(--[A-Za-z0-9-]+)\s*:\s*([^;{}]+);/g;
  let m;
  while ((m = re.exec(withoutComments)) !== null) {
    out.set(m[1], m[2].trim().replace(/\s+/g, ' '));
  }
  return out;
}

// ── Load ────────────────────────────────────────────────────────────────────

if (!existsSync(DESIGN_DIR)) {
  die(
    `design system not found at ${DESIGN_DIR}\n` +
      `  Clone it:  git clone https://github.com/vinay181186/erp-design-system.git\n` +
      `  Or point at it:  --design <path>  /  DESIGN_SYSTEM_DIR=<path>`,
  );
}
if (!existsSync(APP_TOKENS)) die(`app tokens not found at ${APP_TOKENS}`);

const design = new Map();
for (const rel of DESIGN_TOKEN_FILES) {
  const p = join(DESIGN_DIR, rel);
  if (!existsSync(p)) die(`design system is missing ${rel} — is ${DESIGN_DIR} really the export?`);
  for (const [k, v] of readTokens(readFileSync(p, 'utf8'))) design.set(k, v);
}

const appCss = readFileSync(APP_TOKENS, 'utf8');
const app = readTokens(appCss);

/** Names shadcn owns. Read from index.css so this can never go stale. */
const denied = existsSync(APP_INDEX)
  ? new Set(readTokens(readFileSync(APP_INDEX, 'utf8')).keys())
  : new Set();

// ── Compare ─────────────────────────────────────────────────────────────────

const changed = []; // same name, different value  -> patchable
const added = []; // in design, not in app       -> reported only
const skipped = []; // would collide with shadcn   -> never touched
const appOnly = []; // app has it, design does not  -> left alone

for (const [name, designValue] of design) {
  if (denied.has(name)) {
    skipped.push({ name, designValue });
    continue;
  }
  if (!app.has(name)) {
    added.push({ name, designValue });
    continue;
  }
  if (app.get(name) !== designValue) {
    changed.push({ name, from: app.get(name), to: designValue });
  }
}
for (const name of app.keys()) if (!design.has(name)) appOnly.push(name);

// ── Report ──────────────────────────────────────────────────────────────────

const rel = (p) =>
  p
    .replace(REPO + '\\', '')
    .replace(REPO + '/', '')
    .replace(/\\/g, '/');

if (!QUIET) {
  console.log(`design system : ${DESIGN_DIR}`);
  console.log(`app tokens    : ${rel(APP_TOKENS)}`);
  console.log(
    `compared      : ${design.size} design tokens vs ${app.size} app tokens` +
      `  (${DESIGN_TOKEN_FILES.join(', ')})\n`,
  );

  if (changed.length) {
    console.log(RED(`DRIFTED — ${changed.length} token${changed.length === 1 ? '' : 's'}:`));
    const w = Math.max(...changed.map((c) => c.name.length));
    for (const c of changed) console.log(`  ${c.name.padEnd(w)}  ${c.from}  ->  ${GREEN(c.to)}`);
    console.log('');
  }

  if (added.length) {
    console.log(
      YELLOW(`IN THE DESIGN SYSTEM, NOT IN THE APP — ${added.length}, reported not inserted:`),
    );
    const w = Math.max(...added.map((c) => c.name.length));
    for (const a of added) console.log(`  ${a.name.padEnd(w)}  ${a.designValue}`);
    console.log(
      DIM('  Adding a token is a judgement call: where it belongs, and whether the app\n') +
        DIM('  should adopt it at all. Place these by hand.\n'),
    );
  }

  if (skipped.length) {
    console.log(
      DIM(
        `NOT TOUCHED — ${skipped.length} name${skipped.length === 1 ? '' : 's'} that index.css owns ` +
          `(shadcn slots): ${skipped.map((s) => s.name).join(', ')}`,
      ),
    );
  }
  if (appOnly.length) {
    console.log(
      DIM(
        `APP-ONLY — ${appOnly.length} token${appOnly.length === 1 ? '' : 's'} the design system does not define, left alone.`,
      ),
    );
  }
  if (!changed.length && !added.length) console.log(GREEN('In step. No drift.'));
  console.log('');
}

// ── Patch ───────────────────────────────────────────────────────────────────

if (WRITE && changed.length) {
  let next = appCss;
  const failed = [];
  for (const c of changed) {
    // Anchor on the declaration itself so a name appearing inside a comment or
    // inside another token's value is never the thing rewritten.
    const re = new RegExp(`(^[ \\t]*${c.name}\\s*:\\s*)([^;{}]+)(;)`, 'm');
    if (!re.test(next)) {
      failed.push(c.name);
      continue;
    }
    next = next.replace(re, `$1${c.to}$3`);
  }
  if (failed.length) {
    die(
      `could not locate a declaration to patch for: ${failed.join(', ')}\n` +
        `  Nothing was written. Those tokens are probably defined somewhere other than\n` +
        `  a plain \`--name: value;\` line — patch them by hand.`,
    );
  }
  writeFileSync(APP_TOKENS, next, 'utf8');
  console.log(
    GREEN(
      `Wrote ${changed.length} value${changed.length === 1 ? '' : 's'} into ${rel(APP_TOKENS)}.`,
    ),
  );
  console.log(
    'Next: run `pnpm --filter web build`, look at the result, and commit tokens.css on its own\n' +
      'so it can be reverted independently of any screen work.',
  );
  if (added.length)
    console.log(YELLOW(`${added.length} new token(s) still need placing by hand — see above.`));
  process.exit(0);
}

if (WRITE) {
  console.log('Nothing to write.');
  process.exit(0);
}

// --check: drift is a failure, a token needing placement is not.
process.exit(changed.length ? 1 : 0);
