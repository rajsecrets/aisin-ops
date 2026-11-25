// UI strings (docs/migration/plan-data.md section 4; decisions D3 and D4). Two jobs, run before every astro build
// (tools/astro-build.mjs, tools/astro-check.mjs and the golden fixture build call compileMessages()):
//
// 1. Compile messages/en.json and messages/hi.json (the inlang message format: flat "key": "text", "{name}" for a
//    variable; settings in project.inlang/settings.json) with Paraglide JS into src/astro/paraglide/ (generated, not
//    in git). The project is loaded in memory from the two files, so the build needs no network and no inlang plugin
//    from a CDN, and the same files give the same output on every system. Pages call m.key({}, { locale }) at build
//    time, so no Paraglide code reaches the browser.
// 2. The translation check (D4). Paraglide falls back to English without a word, so this script is the guard: for a
//    page marked translated (TRANSLATED below: today home and Technical AI Safety), every message its parts use must
//    have Hindi, and its Hindi content files must exist. A gap fails the build. Every other page is on the exclusion
//    list, which every build prints: its language switch points at /hi/, as today. A Hindi text equal to the English
//    is allowed (a name, or a string kept in English on purpose today) and counted in the report.
//
// Hindi is parked (v2.1.3, HINDI_PARKED below): no Hindi page is built and /hi/* redirects to English, so step 2
// checks only that messages/ is well formed (no empty string, no em dash); the completeness check and the exclusion
// list are off. Set HINDI_PARKED to false when Hindi comes back (docs/RUNBOOK.md, branch archive/hindi-v2.1.2).
//
//   node tools/i18n.mjs            compile and check
//   node tools/i18n.mjs --check    check only
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'src', 'astro', 'paraglide');
const settings = JSON.parse(readFileSync(join(ROOT, 'project.inlang', 'settings.json'), 'utf8'));
const read = (locale) => {
  const t = JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'));
  delete t.$schema;
  return t;
};

// The one switch: true while Hindi is parked (no /hi pages, no language switch, no completeness check).
export const HINDI_PARKED = true;

// Pages whose Hindi must be complete (only when HINDI_PARKED is false). keys: the messages their parts use, a key or a prefix ending in _ (shell_ =
// header, footer and tab bar);
// content: their Hindi content files. Both are Astro pages (home since Phase 3d: views/HomePage.astro, the home_
// messages for what the Hindi homepage shows in Hindi, src/content/home/hi/home.json for its title, description and
// ending line).
export const TRANSLATED = {
  index: {
    url: '/hi/',
    // the shell, and the hero, the numbers and the fellows strip (home_*; D3: today's partial page)
    keys: ['shell_', 'home_'],
    content: ['src/content/home/hi/home.json'],
  },
  'technical-ai-safety': {
    url: '/hi/technical-ai-safety',
    // the shell, and the controls the Hindi page shows (hero, glance strip, product bar, ending; D3: today's page)
    keys: ['shell_', 'prog_open', 'prog_apply_cohort', 'prog_see_weeks', 'prog_glance', 'prog_apply'],
    content: ['src/content/programmes/hi/technical.json'],
  },
};

const DASH = new RegExp(`[${String.fromCharCode(0x2014)}]`);

export function check({ quiet = false } = {}) {
  const en = read('en');
  const hi = read('hi');
  const problems = [];
  for (const k of Object.keys(hi)) if (!(k in en)) problems.push(`messages/hi.json: ${k} is not in messages/en.json`);
  for (const [loc, m] of [
    ['en', en],
    ['hi', hi],
  ])
    for (const [k, v] of Object.entries(m)) {
      if (typeof v !== 'string' || !v.trim()) problems.push(`messages/${loc}.json: ${k} is empty`);
      else if (DASH.test(v)) problems.push(`messages/${loc}.json: ${k} has an em dash`);
    }
  let same = 0;
  const report = [];
  for (const [page, spec] of Object.entries(HINDI_PARKED ? {} : TRANSLATED)) {
    const keys = Object.keys(en).filter((k) => spec.keys.some((p) => (p.endsWith('_') ? k.startsWith(p) : k === p)));
    for (const k of spec.keys) if (!k.endsWith('_') && !(k in en)) problems.push(`${page}: ${k} is not in messages/en.json`);
    const missing = keys.filter((k) => !(k in hi));
    for (const k of missing) problems.push(`${page} is marked translated, but messages/hi.json has no ${k}`);
    for (const f of spec.content) {
      if (!existsSync(join(ROOT, f))) problems.push(`${page} is marked translated, but ${f} is missing`);
      else if (DASH.test(readFileSync(join(ROOT, f), 'utf8'))) problems.push(`${f} has an em dash`);
    }
    const s = keys.filter((k) => hi[k] === en[k]).length;
    same += s;
    report.push(`${page} (${spec.url}): ${keys.length} messages, ${s} kept in English${spec.by ? `; page made by ${spec.by}` : ''}`);
  }
  // the exclusion list: every English page without a Hindi version (the Python pages in reference/, nested ones too)
  const pages = [];
  const pub = join(ROOT, 'reference');
  if (existsSync(pub)) {
    for (const f of readdirSync(pub)) if (f.endsWith('.html')) pages.push(f.slice(0, -5));
    for (const d of ['hiring', 'account'])
      if (existsSync(join(pub, d)))
        for (const f of readdirSync(join(pub, d))) if (f.endsWith('.html')) pages.push(`${d}/${f.slice(0, -5)}`);
  }
  const excluded = pages.filter((p) => !(p in TRANSLATED)).sort();
  if (HINDI_PARKED) {
    if (!quiet) console.log('i18n: Hindi is parked (branch archive/hindi-v2.1.2): no Hindi pages, completeness check off');
  } else if (!quiet) {
    console.log(`i18n: translated (Hindi must be complete): ${report.join('; ')}`);
    console.log(`i18n: not translated, the language switch points at /hi/ (${excluded.length}): ${excluded.join(', ')}`);
  }
  if (problems.length) {
    console.error(`i18n: ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
    return false;
  }
  return { same, excluded };
}

// "text {name} text" -> an inlang pattern
const pattern = (s) =>
  s
    .split(/(\{[a-zA-Z_][a-zA-Z0-9_]*\})/)
    .filter(Boolean)
    .map((p) =>
      /^\{[a-zA-Z_]\w*\}$/.test(p)
        ? { type: 'expression', arg: { type: 'variable-reference', name: p.slice(1, -1) } }
        : { type: 'text', value: p },
    );

export async function compileMessages() {
  if (!check()) process.exit(1);
  const { newProject, loadProjectInMemory, insertBundleNested } = await import('@inlang/sdk');
  const { compileProject } = await import('@inlang/paraglide-js');
  const project = await loadProjectInMemory({
    blob: await newProject({ settings: { baseLocale: settings.baseLocale, locales: settings.locales, modules: [] } }),
  });
  const messages = Object.fromEntries(settings.locales.map((l) => [l, read(l)]));
  for (const id of Object.keys(messages[settings.baseLocale]).sort()) {
    const vars = [...new Set([...messages[settings.baseLocale][id].matchAll(/\{([a-zA-Z_]\w*)\}/g)].map((m) => m[1]))];
    await insertBundleNested(project.db, {
      id,
      declarations: vars.map((name) => ({ type: 'input-variable', name })),
      messages: settings.locales
        .filter((l) => id in messages[l])
        .map((locale) => ({
          id: `${id}__${locale}`,
          bundleId: id,
          locale,
          selectors: [],
          variants: [{ id: `${id}__${locale}__v`, messageId: `${id}__${locale}`, matches: [], pattern: pattern(messages[locale][id]) }],
        })),
    });
  }
  // strategy baseLocale only: every call passes its locale, so the runtime never reads a cookie or the URL
  const files = await compileProject({
    project,
    compilerOptions: { strategy: ['baseLocale'], emitTsDeclarations: false, emitReadme: false, emitPrettierIgnore: false },
  });
  await project.close?.();
  rmSync(OUT, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(files)) {
    const p = join(OUT, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text.replace(/\r\n/g, '\n'));
  }
  console.log(`i18n: ${Object.keys(messages[settings.baseLocale]).length} messages compiled into src/astro/paraglide/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) process.exit(check() ? 0 : 1);
  await compileMessages();
}
