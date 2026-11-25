// The app's Content Security Policy allows no inline script and no inline <style> block (firebase.json "hosting"
// headers: script-src and style-src name no hash and no 'unsafe-inline'). The pages were written with inline blocks,
// so the last build step moves each one into its own file, named by the hash of its text, and links it in its place:
//   <script>...</script>              ->  <script src="/_inline/<hash>.js"></script>          (same attributes)
//   <script type="module">...</script> ->  <script type="module" src="/_inline/<hash>.js"></script>
//   <style>...</style>                 ->  <link rel="stylesheet" href="/_inline/<hash>.css">
// A classic external script without async or defer runs at the same point in the page as the inline one did, and a
// module script is deferred either way, so the order of execution does not change. Data blocks (JSON-LD,
// application/json) stay inline: they never run.
//   node tools/csp.mjs --write   rewrite web/dist/ (npm run build does this)
//   node tools/csp.mjs --check   fail when web/dist/ holds an inline script, style block or on* handler, or when
//                                firebase/firebase.json's policy allows inline scripts
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
export const DIST = join(REPO, 'web', 'dist');
const OUT = '_inline';
const RUNS = /^(|module|text\/javascript|application\/javascript)$/i;

const files = (d) =>
  readdirSync(d)
    .sort()
    .flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? files(p) : [p];
    });
const typeOf = (attrs) => ((attrs.match(/\btype\s*=\s*["']?([^"'\s>]*)/i) || [])[1] || '').trim();
const hash = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);

export function externalize(html, save) {
  let out = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (all, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs) || !RUNS.test(typeOf(attrs))) return all;
    if (!body.trim()) return all;
    const name = `${hash(body)}.js`;
    save(name, body);
    return `<script${attrs} src="/${OUT}/${name}"></script>`;
  });
  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (all, attrs, body) => {
    const name = `${hash(body)}.css`;
    save(name, body);
    const media = (attrs.match(/\bmedia\s*=\s*("[^"]*"|'[^']*')/i) || [])[1];
    return `<link rel="stylesheet" href="/${OUT}/${name}"${media ? ` media=${media}` : ''}>`;
  });
  return out;
}

export function findInline(html) {
  const found = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc\s*=/i.test(m[1]) && RUNS.test(typeOf(m[1])) && m[2].trim()) found.push('inline script');
  }
  for (const _ of html.matchAll(/<style\b[^>]*>/gi)) found.push('inline style block');
  for (const m of html.matchAll(/<[a-z][^>]*?\s(on[a-z]+)\s*=/gi)) found.push(`${m[1]} handler`);
  return found;
}

export function policyAllowsInline(firebaseJson) {
  const bad = [];
  for (const h of firebaseJson.hosting?.headers || []) {
    for (const x of h.headers || []) {
      if (x.key.toLowerCase() !== 'content-security-policy') continue;
      const script = (x.value.match(/(?:^|;)\s*script-src\s+([^;]*)/) || [])[1] || '';
      const def = (x.value.match(/(?:^|;)\s*default-src\s+([^;]*)/) || [])[1] || '';
      for (const v of [script || def]) if (/'unsafe-inline'|'unsafe-eval'|'sha(256|384|512)-|'nonce-|\*/.test(v)) bad.push(`${h.source}: script-src ${v}`);
      if (!/frame-ancestors 'none'/.test(x.value)) bad.push(`${h.source}: no frame-ancestors 'none'`);
    }
  }
  return bad;
}

const mode = process.argv[2];
if (mode === '--write') {
  const dir = join(DIST, OUT);
  mkdirSync(dir, { recursive: true });
  let pages = 0;
  let blocks = 0;
  const written = new Set();
  const save = (name, body) => {
    blocks++;
    if (written.has(name)) return;
    written.add(name);
    writeFileSync(join(dir, name), body);
  };
  for (const f of files(DIST).filter((p) => p.endsWith('.html'))) {
    const html = readFileSync(f, 'utf8');
    const next = externalize(html, save);
    if (next !== html) {
      writeFileSync(f, next);
      pages++;
    }
  }
  console.log(`csp: ${blocks} inline blocks moved out of ${pages} pages into ${written.size} files in dist/${OUT}/`);
} else if (mode === '--check') {
  const errors = [];
  for (const f of files(DIST).filter((p) => p.endsWith('.html'))) {
    for (const what of findInline(readFileSync(f, 'utf8'))) errors.push(`${relative(DIST, f).split(sep).join('/')}: ${what}`);
  }
  errors.push(...policyAllowsInline(JSON.parse(readFileSync(join(REPO, 'firebase', 'firebase.json'), 'utf8'))));
  for (const e of errors) console.error(`csp: ${e}`);
  if (errors.length) process.exitCode = 1;
  else console.log('csp: no inline script, style block or handler in dist/; the policy allows no inline script');
}
