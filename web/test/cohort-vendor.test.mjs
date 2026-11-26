// T01 (release 2.11): the vendored libraries, the Lucide icon module and the Notionists avatar helper.
//   node --test test/cohort-vendor.test.mjs
// Moved from src/static/vendor/.dev/t01-vendor.test.mjs (INTEGRATION-T01.md) so it is not published.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'src/static/vendor');
const imp = (rel) => import(pathToFileURL(join(ROOT, rel)).href);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const DASHES = new RegExp('[' + String.fromCharCode(0x2014, 0x2013) + ']');

test('every vendored file carries its licence header and its licence text is present', () => {
  const want = {
    'preact.js': ['Preact 10.29.8', 'MIT', 'licenses/preact-LICENSE.txt'],
    'preact-hooks.js': ['Preact hooks 10.29.8', 'MIT', 'licenses/preact-LICENSE.txt'],
    'htm.js': ['htm 3.1.1', 'Apache-2.0', 'licenses/htm-LICENSE.txt'],
    'dicebear-notionists.js': ['DiceBear core and Notionists 9.4.3', 'MIT', 'CC0 1.0', 'licenses/dicebear-LICENSE.txt'],
    'lucide-paths.js': ['lucide-static 1.55.0', 'ISC', 'licenses/lucide-LICENSE.txt'],
  };
  for (const [f, needles] of Object.entries(want)) {
    const top = readFileSync(join(VENDOR, f), 'utf8').slice(0, 600);
    assert.ok(top.startsWith('/*!'), `${f} starts with a kept licence comment`);
    for (const n of needles) assert.ok(top.includes(n), `${f} header names ${n}`);
  }
  for (const f of ['preact-LICENSE.txt', 'htm-LICENSE.txt', 'dicebear-LICENSE.txt', 'lucide-LICENSE.txt']) {
    const t = readFileSync(join(VENDOR, 'licenses', f), 'utf8');
    assert.ok(t.length > 500 && !t.includes('\r'), `${f} is the full text, LF`);
  }
});

test('vendored files load nothing from outside and have no bare imports', () => {
  for (const f of readdirSync(VENDOR).filter((n) => n.endsWith('.js'))) {
    const s = readFileSync(join(VENDOR, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const m of s.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']/g)) assert.ok(m[1].startsWith('./') || m[1].startsWith('../'), `${f}: import "${m[1]}" is relative`);
    assert.ok(!/sourceMappingURL/.test(s), `${f}: no source map link (the maps are not vendored)`);
    assert.ok(!/\bnew Function\b|\beval\(/.test(s), `${f}: no eval (strict CSP)`);
  }
});

test('Preact, hooks and htm render through one Preact', async () => {
  const p = await imp('src/static/vendor/preact-htm.js');
  const core = await imp('src/static/vendor/preact.js');
  assert.equal(p.h, core.h, 'one Preact');
  for (const k of ['render', 'Component', 'Fragment', 'createContext', 'useState', 'useEffect', 'useMemo', 'useRef', 'useCallback', 'useReducer', 'html', 'htm']) assert.equal(typeof p[k], 'function', k);
  const v = p.html`<p class="x">Hi ${'<b>'}</p>`;
  assert.equal(v.type, 'p');
  assert.equal(v.props.class, 'x');
  assert.deepEqual(v.props.children, ['Hi ', '<b>']);
});

test('Lucide: every semantic name draws a known icon, in the deck style', async () => {
  const L = await imp('src/static/vendor/lucide.js');
  const names = Object.keys(L.ICONS);
  assert.ok(names.length >= 36);
  for (const k of ['today', 'overview', 'cohorts', 'apps', 'people', 'hours', 'groups', 'sessions', 'feedback', 'survey', 'emails', 'certs', 'orgs', 'analytics', 'settings', 'tracks', 'autos', 'calsync', 'attended', 'missed', 'live', 'fbopen', 'moved', 'notheld', 'risk', 'ask', 'auto', 'join', 'doc', 'read', 'move', 'skip', 'swap', 'next', 'remind', 'approve']) assert.ok(names.includes(k), `deck icon ${k}`);
  for (const k of ['docs', 'growth', 'menu', 'close', 'search']) assert.ok(names.includes(k), `shell icon ${k}`);
  for (const n of Object.values(L.ICONS)) assert.ok(L.PATHS[n], `drawing for ${n}`);
  assert.equal(Object.keys(L.PATHS).length, new Set(Object.values(L.ICONS)).size, 'no unused drawings shipped');
  for (const [n, d] of Object.entries(L.PATHS)) assert.ok(!/fill="(?!none)/.test(d) && !/<svg|<script|on\w+=/i.test(d), `${n}: plain line drawing`);
  assert.equal(L.ICONS.today, 'sun');
  assert.equal(L.ICONS.risk, 'triangle-alert');
});

test('Lucide: icon() markup, sizes, accessible names and escaping', async () => {
  const L = await imp('src/static/vendor/lucide.js');
  const s = L.icon('today');
  assert.match(s, /^<svg class="lc lc-sun" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true"><circle /);
  assert.ok(s.endsWith('</svg>'));
  assert.equal(L.icon('sun'), s, 'Lucide name works too');
  const lab = L.icon('missed', { size: 16, label: 'Missed "x" <y>', cls: 'chip-i' });
  assert.ok(lab.includes('role="img" aria-label="Missed &quot;x&quot; &lt;y&gt;"') && !lab.includes('aria-hidden'));
  assert.ok(lab.includes('class="lc lc-circle-x chip-i"') && lab.includes('width="16"'));
  assert.ok(L.icon('join', { size: 24 }).includes('height="24"'));
  assert.throws(() => L.icon('today', { size: 18 }), /size 18/);
  assert.throws(() => L.icon('nope'), /unknown name/);
  assert.throws(() => L.icon('__proto__'), /unknown name/);
  const pr = L.iconProps('remind', { label: 'Remind' });
  assert.equal(pr.role, 'img');
  assert.equal(pr.dangerouslySetInnerHTML.__html, L.PATHS.bell);
  const sp = L.iconSprite(['today', 'sun', 'join']);
  assert.equal((sp.match(/<symbol /g) || []).length, 2, 'one symbol per drawing');
  assert.ok(sp.includes('id="lc-sun"') && sp.includes('id="lc-video"') && sp.includes('aria-hidden="true"'));
  assert.equal(L.iconUse('join', { cls: 'a"b' }), '<svg class="lc lc-video a&quot;b" width="20" height="20" focusable="false" aria-hidden="true"><use href="#lc-video"/></svg>');
});

test('Lucide: Preact renders iconProps', async () => {
  const p = await imp('src/static/vendor/preact-htm.js');
  const L = await imp('src/static/vendor/lucide.js');
  const v = p.html`<svg ...${L.iconProps('settings')} />`;
  assert.equal(v.type, 'svg');
  assert.equal(v.props['stroke-width'], 1.75);
  assert.equal(v.props.dangerouslySetInnerHTML.__html, L.PATHS['sliders-horizontal']);
});

test('icons-lucide.ts is a thin typed face over vendor/lucide.js', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const ts = readFileSync(join(ROOT, 'src/astro/lib/icons-lucide.ts'), 'utf8');
  assert.ok(ts.includes("from '../../static/vendor/lucide.js'"));
  assert.ok(!/<path|<circle/.test(ts), 'no drawings copied into the TS module');
  assert.match(ts, /export type IconName = keyof typeof ICONS/);
});

test('avatar: the local DiceBear gives byte for byte what api.dicebear.com gave for the deck', async () => {
  const A = await imp('src/static/cohort/avatar.js');
  // mockups/cohort-admin/avatars/{Aditya,Meera}.svg, fetched from api.dicebear.com/9.x/notionists (backgroundColor=ede9e1, radius=50)
  assert.equal(sha(await A.avatarSvg('Aditya')), '42c771ac22fd39160a668484280f8e70fbdc8d14786d05e7c2459e347a504d5c');
  assert.equal(sha(await A.avatarSvg('Meera')), 'a50c936425a125b657bb6088998a5592f319fc7aaf51196851c9d39c3ac43009');
});

test('avatar: the seed is the user id; same id same face, other id other face', async () => {
  const A = await imp('src/static/cohort/avatar.js');
  const a = await A.avatarSvg('uid_9fK2xQ');
  assert.equal(await A.avatarSvg('uid_9fK2xQ'), a);
  assert.equal(await A.avatarSvg(' uid_9fK2xQ '), a, 'trimmed');
  assert.notEqual(await A.avatarSvg('uid_other'), a);
  assert.ok(a.startsWith('<svg') && a.includes('ede9e1') && a.includes('Notionists'));
  assert.ok((await A.avatarSvg('uid_9fK2xQ', { size: 32 })).includes('width="32"'));
  const i1 = await A.avatarSvg('uid_9fK2xQ', { inline: true });
  assert.ok(!i1.includes('id="viewboxMask"'), 'inline faces get unique ids');
  assert.match(await A.avatarDataUri('uid_9fK2xQ'), /^data:image\/svg\+xml;utf8,%3Csvg/);
});

test('avatar: local fallback when there is no seed or the library cannot load', async () => {
  const A = await imp('src/static/cohort/avatar.js');
  assert.equal(A.initials('Aditya Raj'), 'AR');
  assert.equal(A.initials('meera'), 'M');
  assert.equal(A.initials('  Kabir  van der  Berg '), 'KB');
  assert.equal(A.initials('Śrī Iyer'), 'ŚI');
  assert.equal(A.initials('123 !!'), '');
  assert.equal(A.initials(null), '');
  const f = A.fallbackSvg({ name: 'Aditya Raj', size: 32 });
  assert.ok(f.includes('>AR</text>') && f.includes('width="32"') && f.includes('#ede9e1'));
  assert.ok(A.fallbackSvg({ name: '<1>' }).includes('<circle cx="50" cy="40"'), 'no letters: head and shoulders');
  assert.equal(A.fallbackSvg({ name: 'x' }), A.fallbackSvg({ name: 'x' }));
  assert.equal(await A.avatarSvg('', { name: 'Isha' }), A.fallbackSvg({ name: 'Isha' }));
  assert.equal(await A.avatarSvg(undefined), A.fallbackSvg({}));
  assert.equal(await A.avatarSvg({ toString: () => 'x' }), A.fallbackSvg({}), 'objects are not seeds');
  let calls = 0;
  A._setLoader(async () => {
    calls++;
    throw new Error('offline');
  });
  assert.equal(await A.avatarSvg('uid_1', { name: 'Lina Das' }), A.fallbackSvg({ name: 'Lina Das' }));
  await A.avatarSvg('uid_2');
  assert.equal(calls, 1, 'a failed load is not retried on every face');
  A._setLoader(async () => ({ nothing: true }));
  assert.equal(await A.avatarSvg('uid_3', { name: 'Dev' }), A.fallbackSvg({ name: 'Dev' }), 'a broken module falls back');
  A._setLoader(null);
  assert.notEqual(await A.avatarSvg('uid_3'), A.fallbackSvg({}), 'real loader is back');
});

test('avatar: avatarImg is safe, sized and upgradeable', async () => {
  const A = await imp('src/static/cohort/avatar.js');
  const img = A.avatarImg('u"1<x>', { name: 'Karan "K" Shah', size: 32, alt: 'Karan <Shah>', cls: 'av"x' });
  assert.ok(img.startsWith('<img class="avatar av&quot;x" src="data:image/svg+xml;utf8,'));
  assert.ok(img.includes('width="32" height="32"') && img.includes('alt="Karan &lt;Shah&gt;"') && img.includes('data-avatar-seed="u&quot;1&lt;x&gt;"'));
  assert.ok(!/<img[^>]*<(?!\/?)/.test(img.slice(4)) && !img.includes('"K"'), 'nothing unescaped');
  assert.ok(A.avatarImg('u1').includes('alt=""'), 'decorative by default');
  assert.ok(!A.avatarImg('').includes('data-avatar-seed'), 'no seed, nothing to upgrade');
  // a tiny stand-in for the DOM
  const mk = (seed) => {
    const at = { 'data-avatar-seed': seed };
    return { src: 'fallback', getAttribute: (k) => at[k], removeAttribute: (k) => delete at[k], at };
  };
  const imgs = [mk('uid_a'), mk('uid_b')];
  const root = { querySelectorAll: (q) => (q === 'img[data-avatar-seed]' ? imgs.filter((i) => i.at['data-avatar-seed']) : []) };
  assert.equal(await A.upgradeAvatars(root), 2);
  assert.equal(imgs[0].src, await A.avatarDataUri('uid_a'));
  assert.equal(await A.upgradeAvatars(root), 0, 'done once');
  assert.equal(await A.upgradeAvatars(undefined), 0);
  A._setLoader(async () => {
    throw new Error('offline');
  });
  const keep = [mk('uid_c')];
  assert.equal(await A.upgradeAvatars({ querySelectorAll: () => keep }), 0);
  assert.equal(keep[0].src, 'fallback', 'the fallback stays when offline');
  A._setLoader(null);
});

test('T01 files: no em or en dashes', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const files = [
    'src/astro/lib/icons-lucide.ts',
    'src/static/cohort/avatar.js',
    'src/static/vendor/preact-htm.js',
    'src/static/vendor/lucide.js',
    'src/static/vendor/lucide-names.js',
    'src/static/vendor/lucide-paths.js',
    'src/static/vendor/README.md',
    'docs/cohort-integration/INTEGRATION-T01.md',
    'tools/vendor-build/build-vendor.mjs',
    'test/cohort-vendor.test.mjs',
  ];
  for (const f of files) assert.ok(!DASHES.test(readFileSync(join(ROOT, f), 'utf8')), f);
});

test('avatar: no grey head flash; the face at once once the drawing has loaded (phone review round 2, item 17)', async () => {
  const A = await imp('src/static/cohort/avatar.js');
  A._setLoader(null);
  const blank = A.avatarImg('uid_z', { size: 32, blank: true });
  assert.ok(blank.includes('data-avatar-seed="uid_z"') && !blank.includes('cy%3D%2240%22'), 'a plain paper circle, no head, until the face comes');
  await A.loadDiceBear();
  const now = A.avatarImg('uid_z', { size: 32, now: true, blank: true });
  assert.ok(!now.includes('data-avatar-seed'), 'nothing left to upgrade');
  assert.ok(now.includes(A.avatarSrcNow('uid_z').replace(/"/g, '&quot;').slice(0, 60)));
  assert.equal(A.avatarSrcNow(''), '');
});
