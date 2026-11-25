// 2.12 load speed: the per-tab cache (/cohort/cache.js), the cached admin shell source, the service worker's new
// routes and app.json, and the modulepreload lists in the layouts (one Firebase SDK version everywhere). node --test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const C = await import(pathToFileURL(join(ROOT, 'src/static/cohort/cache.js')).href);
const S = await import(pathToFileURL(join(ROOT, '../firebase/firebase-cohort-shell.js')).href);

class Store {
  constructor() { this.m = new Map(); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

test('cache: one person per tab, never another person\'s data', () => {
  const s = new Store();
  assert.equal(C.write('today:c1', 'alice', { n: 1 }, { storage: s, now: 1000 }), true);
  assert.deepEqual(C.read('today:c1', 'alice', { storage: s, now: 2000 }).data, { n: 1 });
  assert.equal(C.read('today:c1', 'bob', { storage: s, now: 2000 }), null, 'bob never sees alice');
  assert.equal(s.length, 0, 'reading as someone else wipes the tab');
  C.write('a', 'alice', 1, { storage: s, now: 1 });
  C.write('b', 'bob', 2, { storage: s, now: 1 });
  assert.equal(C.read('b', 'bob', { storage: s, now: 2 }).data, 2);
  assert.equal(s.getItem(`${C.PREFIX}a`), null, 'writing for bob dropped alice');
  C.forget(s);
  assert.equal(s.length, 0);
  assert.equal(C.write('x', '', 1, { storage: s }), false, 'no uid, nothing kept');
  assert.equal(C.read('x', null, { storage: s }), null);
});

test('cache: old, oversized and broken entries are not painted', () => {
  const s = new Store();
  C.write('k', 'u', { a: 1 }, { storage: s, now: 0 });
  assert.equal(C.read('k', 'u', { storage: s, now: C.MAX_AGE_MS + 1 }), null);
  assert.ok(C.read('k', 'u', { storage: s, now: 10, maxAge: 100 }));
  assert.equal(C.write('big', 'u', 'x'.repeat(C.MAX_BYTES + 10), { storage: s }), false);
  s.setItem(`${C.PREFIX}bad`, '{not json');
  assert.equal(C.read('bad', 'u', { storage: s }), null);
  s.setItem(`${C.PREFIX}forged`, JSON.stringify({ uid: 'other', at: Date.now(), data: 1 }));
  assert.equal(C.read('forged', 'u', { storage: s }), null, 'an entry for another uid is ignored');
  // a store that throws (blocked storage) never breaks a page
  const bad = { get length() { throw new Error('x'); }, getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() {}, key() { return null; } };
  assert.equal(C.write('k', 'u', 1, { storage: bad }), false);
  assert.equal(C.read('k', 'u', { storage: bad }), null);
});

test('cache: paint shows the last data at once, then the fresh data', async () => {
  const s = new Store();
  const seen = [];
  const r1 = await C.paint('p', 'u', async () => ({ v: 1 }), (d, o) => seen.push([d.v, o.stale]), { storage: s });
  assert.deepEqual(r1, { v: 1 });
  assert.deepEqual(seen, [[1, false]], 'nothing cached: one fresh paint');
  seen.length = 0;
  await C.paint('p', 'u', async () => ({ v: 2 }), (d, o) => seen.push([d.v, o.stale, !!o.same]), { storage: s });
  assert.deepEqual(seen, [[1, true, false], [2, false, false]]);
  seen.length = 0;
  await C.paint('p', 'u', async () => ({ v: 2 }), (d, o) => seen.push([d.v, o.stale, !!o.same]), { storage: s });
  assert.deepEqual(seen, [[2, true, false], [2, false, true]], 'same data: the page may skip the redraw');
  // a failed refresh keeps the stale paint and reports; with nothing painted the error reaches the page
  let err = null;
  const kept = await C.paint('p', 'u', async () => { throw new Error('offline'); }, () => {}, { storage: s, onError: (e) => { err = e; } });
  assert.deepEqual(kept, { v: 2 });
  assert.equal(err.message, 'offline');
  await assert.rejects(C.paint('none', 'u', async () => { throw new Error('offline'); }, () => {}, { storage: s }));
  // another person's paint never shows the first person's data
  seen.length = 0;
  await C.paint('p', 'other', async () => ({ v: 9 }), (d, o) => seen.push([d.v, o.stale]), { storage: s });
  assert.deepEqual(seen, [[9, false]]);
});

const ME = (uid, role = 'admin') => ({ uid, role, name: 'A', email: 'a@x', tz: null, facilitates: false, allCohorts: true });
function fakeInner(answers) {
  const calls = { load: 0, prime: [] };
  return {
    calls,
    async load() { calls.load++; const a = answers.shift(); if (a instanceof Error) throw a; return a; },
    prime(d) { calls.prime.push(d); },
    async badges() { return {}; },
    async signOut() { return 'out'; },
  };
}
const fakeWin = () => {
  const ev = []; let reloads = 0;
  return { ev, get reloads() { return reloads; }, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    dispatchEvent(e) { ev.push(e.type); }, location: { reload() { reloads++; } } };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
function cacheOn(s) {
  return { read: (k, u) => C.read(k, u, { storage: s }), write: (k, u, d) => C.write(k, u, d, { storage: s }), forget: () => C.forget(s) };
}

test('shell source: no cache, it reads and keeps the answer for the next page', async () => {
  const s = new Store();
  const d = { org: { homeZone: 'Asia/Kolkata' }, me: ME('u1'), cohorts: [{ id: 'c1', counts: {} }] };
  const inner = fakeInner([d]);
  const src = S.cachedShellSource(async () => inner, { uidOf: async () => 'u1', cache: cacheOn(s), win: fakeWin() });
  assert.deepEqual(await src.load(), d);
  assert.deepEqual(C.read(S.SHELL_CACHE_KEY, 'u1', { storage: s }).data, d);
});

test('shell source: the next page paints the kept answer, refreshes quietly and tells the shell when it changed', async () => {
  const s = new Store();
  const old = { org: {}, me: ME('u1'), cohorts: [{ id: 'c1', counts: { people: 3 } }] };
  const now = { org: {}, me: ME('u1'), cohorts: [{ id: 'c1', counts: { people: 4 } }] };
  C.write(S.SHELL_CACHE_KEY, 'u1', old, { storage: s });
  const inner = fakeInner([now]);
  const win = fakeWin();
  const src = S.cachedShellSource(async () => inner, { uidOf: async () => 'u1', cache: cacheOn(s), win });
  assert.deepEqual(await src.load(), old, 'painted at once from the tab');
  assert.equal(inner.calls.prime.length, 1, 'badges work for the cached person');
  await tick();
  assert.deepEqual(win.ev, ['admin:cohort-created'], 'the shell is asked to read again');
  assert.deepEqual(await src.load(), now, 'that read gets the fresh answer without a second trip');
  assert.equal(inner.calls.load, 1);
  assert.deepEqual(C.read(S.SHELL_CACHE_KEY, 'u1', { storage: s }).data, now);
});

test('shell source: lost team access or someone else: the cache goes and the page reloads', async () => {
  const s = new Store();
  C.write(S.SHELL_CACHE_KEY, 'u1', { org: {}, me: ME('u1'), cohorts: [] }, { storage: s });
  const inner = fakeInner([{ org: {}, me: { ...ME('u1'), role: null }, cohorts: [] }]);
  const win = fakeWin();
  const src = S.cachedShellSource(async () => inner, { uidOf: async () => 'u1', cache: cacheOn(s), win });
  await src.load();
  await tick();
  assert.equal(win.reloads, 1);
  assert.equal(C.read(S.SHELL_CACHE_KEY, 'u1', { storage: s }), null);
});

test('shell source: a cached answer for another uid is never used', async () => {
  const s = new Store();
  C.write(S.SHELL_CACHE_KEY, 'u1', { org: {}, me: ME('u1'), cohorts: [] }, { storage: s });
  const fresh = { org: {}, me: ME('u2'), cohorts: [] };
  const inner = fakeInner([fresh]);
  const src = S.cachedShellSource(async () => inner, { uidOf: async () => 'u2', cache: cacheOn(s), win: fakeWin() });
  assert.deepEqual(await src.load(), fresh);
  assert.equal(inner.calls.prime.length, 0);
  const nobody = fakeInner([{ org: {}, me: null, cohorts: [] }]);
  const src2 = S.cachedShellSource(async () => nobody, { uidOf: async () => null, cache: cacheOn(s), win: fakeWin() });
  assert.equal((await src2.load()).me, null, 'signed out: read as before');
});

test('shell source: admins read the org, the facilitator check and the counts at the same time', async () => {
  let open = 0, peak = 0;
  const slow = (v) => async () => { open++; peak = Math.max(peak, open); await tick(); open--; return v; };
  const store = {
    user: async () => ({ uid: 'u1' }),
    whoAmI: async () => ({ uid: 'u1', verified: true, role: 'admin', source: 'owner', email: 'a@x' }),
    staff: async () => null,
    cohorts: async () => [{ id: 'c1', data: { status: 'Reviewing' } }],
    org: slow({ homeZone: 'Asia/Kolkata' }),
    facilitates: slow(false),
    count: slow(5),
    waiting: async () => 0,
    signOut: async () => {},
  };
  const d = await S.createShellSource(store, { now: () => 0 }).load();
  assert.equal(d.cohorts[0].counts.applications, 5);
  assert.ok(peak >= 3, `org, facilitates and counts overlap (peak ${peak})`);
});

test('firebase-auth clears the tab cache on sign-out and when the person changes', () => {
  const src = read('../firebase/firebase-auth.js');
  assert.match(src, /async signOut\(\) \{\s*clearDrafts\(\);\s*clearTabCache\(\);/);
  assert.match(src, /onAuthStateChanged\(auth, u => \{\s*clearTabCache\(u \? u\.uid : null\);/);
  assert.match(src, new RegExp(`TAB_CACHE_PREFIX = '${C.PREFIX}'`));
});

function loadSw() {
  const self = { location: { origin: 'https://test.aisafetyindia.org' }, addEventListener() {}, clients: {}, registration: {} };
  vm.runInNewContext(read('src/static/sw.js'), { self, URL, Response, Request, caches: {}, fetch: () => Promise.reject(new Error('no')), console, setTimeout });
  return self.__aisinApp;
}

test('service worker: admin pages and shared modules are app files; sign-in, data and the API never are', () => {
  const sw = loadSw();
  const config = sw.cleanConfig(JSON.parse(read('src/static/app/app.json')));
  const r = (u, o = {}) => sw.routeFor(u.startsWith('http') ? u : `https://test.aisafetyindia.org${u}`, { method: 'GET', ...o }, config);
  assert.equal(r('/admin-v2/today', { mode: 'navigate' }), 'shell');
  assert.equal(r('/admin-v2/shell.js'), 'asset');
  assert.equal(r('/cohort/cache.js'), 'asset');
  assert.equal(r('/__/auth/handler', { mode: 'navigate' }), 'pass');
  assert.equal(r('/__/auth/iframe.js'), 'pass');
  assert.equal(r('/dev/switcher.js'), 'pass');
  assert.equal(r('/api/luma-events'), 'pass');
  assert.equal(r('/healthz'), 'pass');
  assert.equal(r('https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel'), 'pass');
  assert.equal(r('https://identitytoolkit.googleapis.com/v1/accounts:lookup'), 'pass');
  assert.equal(r('https://securetoken.googleapis.com/v1/token'), 'pass');
  assert.equal(r('https://asia-south1-aisafetyindia-web.cloudfunctions.net/x'), 'pass');
  assert.equal(r('https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js'), 'immutable');
  assert.equal(r('/admin-v2/today', { method: 'POST' }), 'pass');
});

test('one Firebase SDK version: firebase-auth.js, the layouts and app.json agree', () => {
  const sdk = read('../firebase/firebase-auth.js').match(/const SDK = '([^']+)'/)[1];
  for (const f of ['src/astro/layouts/AdminV2.astro', 'src/astro/views/MemberPage.astro', 'src/astro/layouts/Bare.astro', 'src/astro/pages/account/course.astro']) {
    assert.equal(read(f).match(/const FIREBASE_SDK = '([^']+)'/)[1], sdk, f);
  }
  const app = JSON.parse(read('src/static/app/app.json'));
  const gs = app.precache.filter((u) => u.startsWith('https://www.gstatic.com/'));
  assert.ok(gs.length >= 4);
  for (const u of gs) assert.ok(u.startsWith(`${sdk}/`), u);
  for (const u of app.precache.filter((x) => x.startsWith('/') && /\.js$/.test(x))) {
    const src = /^\/(firebase|shared)\//.test(u) ? `..${u}` : u.startsWith('/admin-v2/') ? `src/astro${u}` : `src/static${u}`;
    assert.doesNotThrow(() => read(src), u);
  }
});

test('course page: asks for the Firebase glue, the SDK and the cache from the head', () => {
  const src = read('src/astro/pages/account/course.astro');
  for (const f of ['/firebase/firebase-auth.js', '/firebase/firebase-config.js', '/cohort/cache.js']) assert.ok(src.includes(f), f);
  assert.match(src, /firebase-\$\{m\}\.js/);
  assert.match(src, /rel="modulepreload"/);
});

test('admin layout: fonts after the head slot on admin v2 pages, the service worker registered there only', () => {
  const src = read('src/astro/layouts/Admin.astro');
  assert.match(src, /\{!v2 && <Fragment set:html=\{fontLinks\} \/>\}\s*<link rel="stylesheet" href=\{`\$\{base\}brand.css`\}>\s*<slot name="head" \/>\s*\{v2 && <Fragment set:html=\{fontLinks\} \/>\}/);
  assert.match(src, /\{v2 && <script is:inline type="module" set:html=\{register\} \/>\}/);
  assert.match(src, /import\('\/app\/register\.js'\)/);
  assert.ok(read('src/static/app/app.json').includes('/app/register.js'));
});

test('pages paint the last known data through cache.js and never for review states', () => {
  for (const f of ['src/astro/admin-v2/today.client.js', 'src/astro/admin-v2/feedback.client.js', 'src/astro/member/cohort-participant.client.js']) {
    const src = read(f);
    assert.match(src, /\/cohort\/cache\.js/, f);
    assert.match(src, /\.paint\(/, f);
    assert.match(src, /AUTH\.ready\(\)\)\?\.uid|user\.uid/, `${f}: keyed to the signed-in person`);
  }
  const people = read('src/astro/admin-v2/people.client.js');
  assert.match(people, /if \(review\?\.mock\) return Promise\.resolve\(null\)/);
  assert.match(people, /AUTH\.ready\(\)/);
  assert.match(read('src/astro/member/cohort-facilitator.main.html'), /CACHE\.paint\(/);
  // the data modules ship with the page script (static imports), not as a second round trip
  assert.doesNotMatch(read('src/astro/admin-v2/today.client.js'), /import\('\.\/today\.data\.js'\)/);
  assert.doesNotMatch(read('src/astro/admin-v2/feedback.client.js'), /import\('\.\/feedback\.data\.js'\)/);
});
