// Firebase Hosting (firebase/firebase.json "hosting"): web/dist with clean URLs and strict headers. The policy allows no
// inline script (security review F8), and the built pages hold none (tools/csp.mjs moves them into files).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { externalize, findInline, policyAllowsInline } from '../../tools/csp.mjs';

const REPO = join(import.meta.dirname, '..', '..');
const FB = JSON.parse(readFileSync(join(REPO, 'firebase', 'firebase.json'), 'utf8'));
const H = FB.hosting;
const all = Object.fromEntries(H.headers.find((h) => h.source === '**').headers.map((h) => [h.key.toLowerCase(), h.value]));
const csp = Object.fromEntries(
  all['content-security-policy']
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .map(([k, ...v]) => [k, v]),
);

test('serves the built app with clean addresses, never the local test tools', () => {
  assert.equal(H.public, '../web/dist');
  assert.equal(H.cleanUrls, true);
  assert.equal(H.trailingSlash, false);
  assert.ok(H.ignore.includes('dev/**'), 'the dev switcher (src/static/dev) is never published');
  // Docs (suite 1.0): /docs/<docId> opens the doc page; files (docs/doc, docs/join) are served before any rewrite
  assert.deepEqual(H.rewrites, [{ source: '/docs/:id', destination: '/docs/doc.html' }]);
  // The bare app address has no page of its own: it sends people to their account (sign in when signed out)
  assert.deepEqual(H.redirects, [{ source: '/', destination: '/account', type: 302 }]);
});

test('the policy: no inline or eval script, nobody frames us, only our hosts', () => {
  assert.deepEqual(policyAllowsInline(FB), []);
  assert.deepEqual(csp['default-src'], ["'self'"]);
  assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'self'"]);
  assert.deepEqual(csp['form-action'], ["'self'"]);
  const SCRIPT = /^https:\/\/(www\.gstatic\.com\/(firebasejs|recaptcha\/releases)\/|apis\.google\.com\/(js\/api\.js|_\/scs\/)|www\.google\.com\/recaptcha\/(enterprise|api)\.js)$/;
  for (const v of csp['script-src']) assert.ok(v === "'self'" || SCRIPT.test(v), v);
  assert.ok(!csp['style-src'].includes("'unsafe-inline'"), 'style blocks are files too');
  for (const v of csp['font-src']) assert.ok(["'self'", 'https://fonts.gstatic.com', 'https://cdn.fontshare.com'].includes(v), v);
  const HOSTS = /^('self'|data:|https:\/\/([a-z0-9-]+\.)*(googleapis\.com|cloudfunctions\.net|firebaseapp\.com|google\.com|gstatic\.com|pwnedpasswords\.com|lumacdn\.com|lu\.ma)(\/[a-z0-9/._-]*)?)$/;
  for (const v of [...csp['connect-src'], ...csp['frame-src'], ...csp['img-src']]) assert.ok(HOSTS.test(v) || v === 'https://www.aisafetyindia.org', v);
  // the public website only as a place to read from (its events feed), never as a frame or an image host
  assert.ok(csp['connect-src'].includes('https://www.aisafetyindia.org'));
  assert.ok(!csp['frame-src'].includes('https://www.aisafetyindia.org'));
});

test('the other headers', () => {
  assert.match(all['strict-transport-security'], /^max-age=\d{8,}; includeSubDomains$/);
  assert.equal(all['x-content-type-options'], 'nosniff');
  assert.equal(all['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.match(all['permissions-policy'], /camera=\(\)/);
  assert.match(all['permissions-policy'], /geolocation=\(\)/);
  assert.equal(all['cross-origin-opener-policy'], 'same-origin-allow-popups');
  assert.equal(all['x-frame-options'], 'DENY');
  // a doc address can hold a private link token (/docs/join#t=...): Docs pages send no referrer at all
  const docs = H.headers.find((h) => h.source === '/docs/**');
  assert.deepEqual(docs?.headers, [{ key: 'Referrer-Policy', value: 'no-referrer' }]);
});

test('csp.mjs moves inline blocks into files and keeps data blocks', () => {
  const saved = new Map();
  const out = externalize(
    '<script>a()</script><script type="module">b()</script><script type="application/ld+json">{}</script><style>p{}</style><script src="/x.js"></script>',
    (n, b) => saved.set(n, b),
  );
  assert.equal(findInline(out).length, 0);
  assert.match(
    out,
    /<script src="\/_inline\/[0-9a-f]{16}\.js"><\/script><script type="module" src="\/_inline\/[0-9a-f]{16}\.js"><\/script><script type="application\/ld\+json">\{\}<\/script><link rel="stylesheet" href="\/_inline\/[0-9a-f]{16}\.css"><script src="\/x\.js"><\/script>/,
  );
  assert.deepEqual([...saved.values()], ['a()', 'b()', 'p{}']);
  assert.deepEqual(findInline('<button onclick="x()">'), ['onclick handler']);
});

const files = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]));
const DIST = join(REPO, 'web', 'dist');
test('the built pages hold no inline script, style block or handler (after npm run build)', { skip: !existsSync(DIST) && 'no web/dist yet' }, () => {
  const pages = files(DIST).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 30, `${pages.length} pages`);
  for (const p of pages) assert.deepEqual(findInline(readFileSync(p, 'utf8')), [], p);
  assert.ok(!existsSync(join(DIST, 'index.html')), 'no public homepage in the app');
});
