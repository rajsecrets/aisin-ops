// Tests for the installable app (task T29): the service worker (/sw.js, run in a sandbox with fake caches, clients
// and network), offline drafts, push, install and the update rules. node --test. Runs here or after the coordinator
// moves it to test/cohort-app.test.mjs: the repo root is found by walking up to src/static/sw.js.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

let root = dirname(fileURLToPath(import.meta.url));
while (!existsSync(join(root, 'src', 'static', 'sw.js'))) {
  const up = dirname(root);
  if (up === root) throw new Error('repo root not found');
  root = up;
}
const STATIC = join(root, 'src', 'static');
const APP = join(STATIC, 'app');
const mod = (f) => import(pathToFileURL(join(APP, f)).href);
const drafts = await mod('drafts.js');
const push = await mod('push.js');
const install = await mod('install.js');
const register = await mod('register.js');
const ORIGIN = 'https://test.aisafetyindia.org';

/* ---------- a sandbox for the service worker ---------- */

class FakeCache {
  constructor() { this.m = new Map(); }
  key(r) { const u = new URL(typeof r === 'string' ? r : r.url, ORIGIN); return u.href; }
  async match(r, o = {}) {
    const k = this.key(r);
    for (const [kk, v] of this.m) {
      const a = new URL(kk), b = new URL(k);
      if (o.ignoreSearch ? a.origin + a.pathname === b.origin + b.pathname : kk === k) return v.clone();
    }
    return undefined;
  }
  async put(r, res) { this.m.set(this.key(r), res.clone()); }
  async keys() { return [...this.m.keys()].map((u) => ({ url: u })); }
  async delete(r) { return this.m.delete(this.key(r)); }
}
class FakeCaches {
  constructor() { this.c = new Map(); }
  async open(n) { if (!this.c.has(n)) this.c.set(n, new FakeCache()); return this.c.get(n); }
  async keys() { return [...this.c.keys()]; }
  async delete(n) { return this.c.delete(n); }
  async has(n) { return this.c.has(n); }
  async match(r, o) { for (const c of this.c.values()) { const h = await c.match(r, o); if (h) return h; } return undefined; }
}

const basic = (body, init = {}) => {
  const r = new Response(body, { status: 200, ...init });
  Object.defineProperty(r, 'type', { value: init.type || 'basic' });
  return r;
};

function sandbox({ files = {}, version = '2.11.0', config = null } = {}) {
  const net = { version, files: { ...files }, down: false, fail: new Set(), calls: [] };
  const caches = new FakeCaches();
  const listeners = {};
  const posted = [];
  const windows = [];
  const shown = [];
  const opened = [];
  const mkClient = (id, url) => ({ id, url, postMessage: (m) => posted.push({ id, m }), focus: async function () { return this; }, navigate: async (u) => { const c = mkClient(id, u); return c; } });
  const conf = config || { scopes: ['/account', '/app/'], precache: ['/app/offline', '/account', '/brand.css'], critical: [], rolloutPercent: 100 };
  const fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    net.calls.push(url.pathname);
    if (net.down) throw new TypeError('Failed to fetch');
    if (url.pathname === '/healthz') return basic(JSON.stringify({ ok: true, version: net.version }));
    if (url.pathname === '/app/app.json') return basic(JSON.stringify(conf));
    if (net.fail.has(url.pathname)) return basic('no', { status: 500 });
    const f = net.files[url.pathname] ?? net.files[url.href];
    if (f === undefined) return basic('missing', { status: 404 });
    return basic(typeof f === 'function' ? f() : `${f}@${net.version}`);
  };
  class SwRequest extends Request { constructor(u, o) { super(typeof u === 'string' ? new URL(u, ORIGIN).href : u, o); } }
  const self = {
    location: new URL(ORIGIN + '/sw.js'),
    navigator: {},
    addEventListener: (t, fn) => { listeners[t] = fn; },
    skipWaiting: async () => {},
    registration: { showNotification: async (t, o) => { shown.push({ t, o }); } },
    clients: {
      matchAll: async () => windows,
      claim: async () => {},
      openWindow: async (u) => { opened.push(u); return mkClient('new', u); },
      get: async (id) => windows.find((w) => w.id === id),
    },
  };
  const ctx = vm.createContext({ self, caches, fetch, Request: SwRequest, Response, Headers, URL, JSON, Math, Date, Promise, Set, Map, Number, String, Array, Object, Error, TypeError, console });
  vm.runInContext(readFileSync(join(STATIC, 'sw.js'), 'utf8'), ctx, { filename: 'sw.js' });
  const ext = (extra) => { const waits = []; return { waits, waitUntil: (p) => waits.push(p), ...extra }; };
  const fire = async (type, extra) => { const e = ext(extra); listeners[type](e); await Promise.all(e.waits); return e; };
  const navigate = async (path, clientId = 'c' + Math.random()) => {
    let res;
    const e = ext({ request: new Request(ORIGIN + path, { mode: 'same-origin' }), resultingClientId: clientId, respondWith: (p) => { res = p; } });
    Object.defineProperty(e.request, 'mode', { value: 'navigate' });
    listeners.fetch(e);
    const r = res ? await res : null;
    await Promise.all(e.waits);
    return r;
  };
  const get = async (path, clientId) => {
    let res;
    const e = ext({ request: new Request(ORIGIN + path), clientId, respondWith: (p) => { res = p; } });
    listeners.fetch(e);
    return res ? await res : 'pass';
  };
  const message = (data, id = 'w1') => fire('message', { data, source: mkClient(id, ORIGIN + '/account'), ports: [] });
  return { self, sw: self.__aisinApp, caches, net, listeners, posted, windows, shown, opened, fire, navigate, get, message, mkClient };
}

const FILES = { '/app/offline': 'offline', '/account': 'account', '/brand.css': 'css', '/app/register.js': 'reg' };

test('routes: app pages, assets, the SDK, and what is left alone', () => {
  const { sw } = sandbox();
  const c = sw.cleanConfig({});
  const r = (u, o = {}) => sw.routeFor(ORIGIN + u, { method: 'GET', ...o }, c);
  assert.equal(r('/account', { mode: 'navigate' }), 'shell');
  assert.equal(r('/account/confirm?x=1', { mode: 'navigate' }), 'shell');
  assert.equal(r('/account.html', { mode: 'navigate' }), 'shell');
  assert.equal(r('/accounts', { mode: 'navigate' }), 'pass');
  assert.equal(r('/about', { mode: 'navigate' }), 'pass');
  assert.equal(r('/app', { mode: 'navigate' }), 'shell');
  assert.equal(r('/brand.css'), 'asset');
  assert.equal(r('/_astro/x.abc.woff2'), 'immutable');
  assert.equal(r('/healthz'), 'pass');
  assert.equal(r('/sw.js'), 'pass');
  assert.equal(r('/app/app.json'), 'pass');
  assert.equal(r('/api/luma-events'), 'pass');
  assert.equal(r('/assets/clip.mp4', { destination: 'video' }), 'pass');
  assert.equal(r('/brand.css', { method: 'POST' }), 'pass');
  assert.equal(sw.routeFor('https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js', { method: 'GET' }, c), 'immutable');
  assert.equal(sw.routeFor('https://firestore.googleapis.com/v1/x', { method: 'GET' }, c), 'pass');
  assert.equal(sw.routeFor('https://www.gstatic.com/firebasejs/latest/firebase-app.js', { method: 'GET' }, c), 'pass');
});

test('config: bad values fall back, the offline page is always kept', () => {
  const { sw } = sandbox();
  const c = sw.cleanConfig({ scopes: ['//evil', '/account', 5], precache: 'x', rolloutPercent: 400, wifiOnly: false });
  assert.deepEqual([...c.scopes], ['/account']);
  assert.deepEqual([...c.precache], ['/app/offline']);
  assert.equal(c.rolloutPercent, 100);
  assert.equal(c.wifiOnly, false);
  assert.equal(sw.cleanConfig({ rolloutPercent: -3 }).rolloutPercent, 0);
});

test('rollout share and the Wi-Fi wait', () => {
  const { sw } = sandbox();
  assert.equal(sw.inRollout(9, 10), true);
  assert.equal(sw.inRollout(10, 10), false);
  assert.equal(sw.inRollout(99, 100), true);
  const day = 24 * 3600 * 1000;
  const cell = { type: 'cellular' };
  assert.equal(sw.shouldDownloadNow({ connection: cell, critical: false, firstSeenAt: 0, at: 1000, wifiOnly: true }), false);
  assert.equal(sw.shouldDownloadNow({ connection: cell, critical: false, firstSeenAt: 0, at: day, wifiOnly: true }), true);
  assert.equal(sw.shouldDownloadNow({ connection: cell, critical: true, firstSeenAt: 0, at: 1, wifiOnly: true }), true);
  assert.equal(sw.shouldDownloadNow({ connection: { saveData: true }, critical: false, firstSeenAt: 0, at: 1, wifiOnly: true }), false);
  assert.equal(sw.shouldDownloadNow({ connection: { type: 'wifi' }, critical: false, firstSeenAt: 0, at: 1, wifiOnly: true }), true);
  assert.equal(sw.shouldDownloadNow({ connection: null, critical: false, firstSeenAt: 0, at: 1, wifiOnly: true }), true);
});

test('push: FCM payloads become notifications; links stay on this site', () => {
  const { sw } = sandbox();
  const n = sw.notificationFromPush({ data: { title: 'Session in 1 hour', body: 'Tue 7:00 pm IST', url: '/account/feedback?i=1', kind: 'reminder', emailId: 'e1' } });
  assert.equal(n.title, 'Session in 1 hour');
  assert.equal(n.options.body, 'Tue 7:00 pm IST');
  assert.equal(n.options.data.url, '/account/feedback?i=1');
  assert.equal(n.options.tag, 'reminder:e1');
  assert.equal(sw.notificationFromPush({ notification: { title: 'Hi', body: 'b' } }).title, 'Hi');
  assert.equal(sw.notificationFromPush(null).title, 'AI Safety India');
  for (const bad of ['https://evil.example/x', '//evil.example/x', 'javascript:alert(1)', '/\\evil', ' /x']) {
    assert.equal(sw.notificationFromPush({ data: { url: bad } }).options.data.url, '/account', bad);
  }
  assert.equal(sw.notificationFromPush({ fcmOptions: { link: `${ORIGIN}/account/group` } }).options.data.url, '/account/group');
  assert.equal(sw.notificationFromPush({ data: { title: 'x'.repeat(500) } }).title.length, 120);
});

test('push event shows a notification and a click opens its page', async () => {
  const s = sandbox();
  await s.fire('push', { data: { json: () => ({ data: { title: 'Feedback is open', body: 'Open until 1:00 am IST', url: '/account/feedback' } }) } });
  assert.equal(s.shown.length, 1);
  assert.equal(s.shown[0].t, 'Feedback is open');
  await s.fire('push', { data: { json: () => { throw new Error('not json'); }, text: () => 'plain words' } });
  assert.equal(s.shown[1].o.body, 'plain words');
  let closed = false;
  await s.fire('notificationclick', { notification: { close: () => { closed = true; }, data: { url: 'https://evil.example/' } } });
  assert.equal(closed, true);
  assert.deepEqual(s.opened, [`${ORIGIN}/account`]);
});

test('install: the first version is downloaded and serves app pages offline', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  const st = await s.sw.getState();
  assert.equal(st.current, '2.11.0');
  assert.ok(st.bucket >= 0 && st.bucket < 100);
  s.net.down = true;
  const page = await s.navigate('/account?tab=me', 'p1');
  assert.equal(await page.text(), 'account@2.11.0');
  const missing = await s.navigate('/account/never-opened', 'p2');
  assert.equal(await missing.text(), 'offline@2.11.0');
  assert.equal(s.sw.appClients.has('p1'), true);
  assert.equal(await s.navigate('/about', 'p3'), null, 'public pages are left alone');
});

test('a new version waits in the background and switches on the next calm open', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  s.windows.push(s.mkClient('w1', `${ORIGIN}/account`));
  s.net.version = '2.11.1';
  await s.message({ type: 'check', force: true });
  let st = await s.sw.getState();
  assert.equal(st.current, '2.11.0');
  assert.equal(st.pending, '2.11.1');
  assert.ok(s.posted.some((p) => p.m.type === 'app-update-ready' && p.m.version === '2.11.1'));
  // two app windows open: no switch
  s.windows.push(s.mkClient('w2', `${ORIGIN}/account/group`));
  let page = await s.navigate('/account');
  assert.equal(await page.text(), 'account@2.11.0');
  // one window, but a live session: no switch
  s.windows.splice(1);
  await s.message({ type: 'busy', reason: 'live', until: Date.now() + 3600000 }, 'w1');
  page = await s.navigate('/account');
  assert.equal(await page.text(), 'account@2.11.0');
  // the class ends: the next open switches
  await s.message({ type: 'busy', reason: 'live', until: 0 }, 'w1');
  page = await s.navigate('/account');
  assert.equal(await page.text(), 'account@2.11.1');
  st = await s.sw.getState();
  assert.equal(st.current, '2.11.1');
  assert.equal(st.pending, null);
  assert.equal(await s.caches.has('aisin-app-v-2.11.0'), false, 'the old version is cleared');
});

test('typing in an open window holds the switch; the hold ends when that window closes', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  s.net.version = '2.12.0';
  await s.message({ type: 'check', force: true });
  s.windows.push(s.mkClient('w1', `${ORIGIN}/account`));
  await s.message({ type: 'busy', reason: 'typing', until: Date.now() + 20000 }, 'w1');
  assert.equal(await s.sw.calmForSwitch(), false);
  s.windows.splice(0);
  assert.equal(await s.sw.calmForSwitch(), true);
});

test('a failed download of a required file keeps the last good version, and says so', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  s.net.version = '2.11.1';
  s.net.fail.add('/app/offline');
  await s.message({ type: 'check', force: true });
  const st = await s.sw.getState();
  assert.equal(st.current, '2.11.0');
  assert.equal(st.pending ?? null, null);
  assert.equal(await s.caches.has('aisin-app-v-2.11.1'), false);
  assert.equal(st.failed.version, '2.11.1');
  assert.deepEqual([...st.failed.missing], ['/app/offline 500']);
});

/* ---------- REVIEW-CODE-3 H1: one missing file must not stop every later update ---------- */

test('H1: a page the old version picked up and that is now gone does not block the next version', async () => {
  const s = sandbox({ files: { ...FILES, '/account/old-page': 'old' } });
  await s.fire('install', {});
  await s.navigate('/account/old-page', 'p1'); // shell() keeps it in the 2.11.0 cache
  assert.ok(await (await s.caches.open('aisin-app-v-2.11.0')).match('/account/old-page'));
  delete s.net.files['/account/old-page']; // the next release renamed it: 404
  s.net.version = '2.11.1';
  await s.message({ type: 'check', force: true });
  const st = await s.sw.getState();
  assert.equal(st.pending, '2.11.1');
  assert.equal(st.failed, null);
  assert.equal(st.skipped, 1);
  const next = await s.caches.open('aisin-app-v-2.11.1');
  assert.equal(await next.match('/account/old-page'), undefined, 'the gone page is left out');
  assert.ok(await next.match('/account'));
});

test('H1: a best effort precache file that fails is left out; required ones come from app.json', async () => {
  const conf = { scopes: ['/account'], precache: ['/account', '/brand.css', '/logo/gone.png'], required: ['/account'], critical: [], rolloutPercent: 100 };
  const s = sandbox({ files: FILES, config: conf });
  await s.fire('install', {});
  s.net.version = '2.11.1';
  s.net.fail.add('/brand.css');
  await s.message({ type: 'check', force: true });
  assert.equal((await s.sw.getState()).pending, '2.11.1');
  s.net.version = '2.11.2';
  s.net.fail.add('/account');
  await s.message({ type: 'check', force: true });
  const st = await s.sw.getState();
  assert.equal(st.pending, '2.11.1', 'a required page that fails keeps the version out');
  assert.deepEqual([...s.sw.cleanConfig(conf).required], ['/app/offline', '/account']);
});

test('H1: a must-have fix and a rollback get through a phone with a gone file in its cache', async () => {
  const conf = { scopes: ['/account', '/app/'], precache: ['/app/offline', '/account', '/brand.css'], critical: ['2.11.2'], rolloutPercent: 0 };
  const s = sandbox({ files: { ...FILES, '/assets/photo.abc.png': 'img' }, config: conf });
  await s.fire('install', {});
  await s.message({ type: 'hello' }, 'app1');
  await s.get('/assets/photo.abc.png', 'app1'); // appAsset keeps it
  delete s.net.files['/assets/photo.abc.png'];
  s.net.version = '2.11.2';
  await s.message({ type: 'check', force: true });
  let st = await s.sw.getState();
  assert.equal(st.pending, '2.11.2');
  assert.equal(st.pendingCritical, true);
  await s.message({ type: 'promote', force: true });
  assert.equal((await s.sw.getState()).current, '2.11.2');
  s.net.version = '2.11.0'; // rollback
  await s.message({ type: 'check', force: true });
  st = await s.sw.getState();
  assert.equal(st.pending, '2.11.0', 'a rollback skips the rollout share');
  assert.equal(s.sw.isRollback('2.11.0', '2.11.2'), true);
  assert.equal(s.sw.isRollback('2.10.9', '2.9.0'), false);
  assert.equal(s.sw.isRollback('2.11.2', null), false);
});

/* ---------- REVIEW-CODE-3 M3: no switch under another open tab ---------- */

test('M3: promote waits while another tab is live, and an open tab keeps its own version', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  s.windows.push(s.mkClient('A', `${ORIGIN}/account`), s.mkClient('B', `${ORIGIN}/account/group`));
  await s.message({ type: 'hello' }, 'A');
  await s.message({ type: 'hello' }, 'B');
  await s.message({ type: 'busy', reason: 'live', until: Date.now() + 3600000 }, 'B');
  s.net.version = '2.11.1';
  await s.message({ type: 'check', force: true });
  await s.message({ type: 'promote' }, 'A'); // tab A's calm return
  assert.equal((await s.sw.getState()).current, '2.11.0', 'two app tabs: not calm');
  await s.message({ type: 'promote', force: true }, 'A'); // the Restart tap in tab A
  assert.equal((await s.sw.getState()).current, '2.11.0', 'tab B is live: even a Restart waits');
  await s.message({ type: 'busy', reason: 'live', until: 0 }, 'B');
  await s.message({ type: 'promote', force: true }, 'A');
  assert.equal((await s.sw.getState()).current, '2.11.1');
  assert.equal(await s.caches.has('aisin-app-v-2.11.0'), true, 'tab B still runs 2.11.0');
  assert.equal(await (await s.get('/brand.css', 'B')).text(), 'css@2.11.0', 'no mix in tab B');
  assert.equal(await (await s.get('/brand.css', 'A')).text(), 'css@2.11.1');
  s.windows.splice(1); // tab B closes
  s.net.version = '2.11.2';
  await s.message({ type: 'check', force: true });
  await s.message({ type: 'promote', force: true }, 'A');
  assert.equal(await s.caches.has('aisin-app-v-2.11.0'), false, 'gone once no tab runs it');
});

test('outside the rollout share nothing is fetched; a must-have fix comes anyway', async () => {
  const conf = { scopes: ['/account'], precache: ['/account'], critical: ['2.11.2'], rolloutPercent: 0 };
  const s = sandbox({ files: FILES, config: conf });
  await s.fire('install', {});
  s.windows.push(s.mkClient('w1', `${ORIGIN}/account`));
  s.net.version = '2.11.1';
  await s.message({ type: 'check', force: true });
  assert.equal((await s.sw.getState()).pending ?? null, null);
  s.net.version = '2.11.2';
  await s.message({ type: 'check', force: true });
  const st = await s.sw.getState();
  assert.equal(st.pending, '2.11.2');
  assert.equal(st.pendingCritical, true);
  assert.ok(s.posted.some((p) => p.m.type === 'app-update-ready' && p.m.critical === true));
  await s.message({ type: 'promote' });
  assert.equal((await s.sw.getState()).current, '2.11.2');
});

test('a rollback is followed, and checks are spaced five minutes apart', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  s.net.version = '2.11.1';
  await s.message({ type: 'check', force: true });
  await s.message({ type: 'promote' });
  s.net.version = '2.11.0';
  const before = s.net.calls.filter((c) => c === '/healthz').length;
  await s.message({ type: 'check' });
  assert.equal(s.net.calls.filter((c) => c === '/healthz').length, before, 'too soon: no network');
  await s.message({ type: 'check', force: true });
  assert.equal((await s.sw.getState()).pending, '2.11.0');
});

test('a junk version from the server is ignored', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  s.net.version = '<script>';
  await s.message({ type: 'check', force: true });
  const st = await s.sw.getState();
  assert.equal(st.current, '2.11.0');
  assert.equal(st.pending ?? null, null);
});

test('assets: cache first for app pages, network first for the public site', async () => {
  const s = sandbox({ files: FILES });
  await s.fire('install', {});
  await s.message({ type: 'hello' }, 'app1');
  s.net.version = '9.9.9'; // the network now has other bytes
  assert.equal(await (await s.get('/brand.css', 'app1')).text(), 'css@2.11.0');
  assert.equal(await (await s.get('/brand.css', 'public1')).text(), 'css@9.9.9');
  s.net.down = true;
  assert.equal(await (await s.get('/brand.css', 'public1')).text(), 'css@2.11.0', 'offline: the saved copy');
  assert.equal(await s.get('/page-without-ext', 'public1'), 'pass');
});

test('sync and subscription change tell the open pages', async () => {
  const s = sandbox();
  s.windows.push(s.mkClient('w1', `${ORIGIN}/account`));
  await s.fire('sync', { tag: 'aisin-outbox' });
  await s.fire('pushsubscriptionchange', {});
  assert.deepEqual(s.posted.map((p) => p.m.type), ['flush-outbox', 'push-resubscribe']);
});

/* ---------- drafts and the outbox ---------- */

test('drafts: save, read, list, clear', async () => {
  const d = drafts.createDrafts({ backend: drafts.memoryBackend(), now: () => 1000 });
  await d.save('feedback:i1', { q1: 'yes' });
  await d.save('doc:r2', 'text');
  assert.deepEqual((await d.get('feedback:i1')).value, { q1: 'yes' });
  assert.equal((await d.list('feedback:')).length, 1);
  await d.clearAll();
  assert.equal(await d.get('feedback:i1'), null);
  await assert.rejects(() => d.save('', 'x'), TypeError);
});

test('outbox: one item per answer, the latest edit wins, sent then gone', async () => {
  let t = 1000;
  const d = drafts.createDrafts({ backend: drafts.memoryBackend(), now: () => t });
  await d.enqueue({ kind: 'feedback', key: 'i1', payload: { a: 1 } });
  t = 2000;
  const item = await d.enqueue({ kind: 'feedback', key: 'i1', payload: { a: 2 } });
  assert.equal(item.meta.firstWrittenAt, 1000);
  assert.equal(item.meta.writtenAt, 2000);
  assert.equal(item.meta.idempotencyKey, 'feedback|i1');
  assert.equal((await d.pending()).length, 1);
  assert.equal(d.status('feedback', 'i1'), 'waiting');
  const sent = [];
  const out = await d.flush(async (i) => { sent.push(i.payload.a); return { ok: true }; });
  assert.deepEqual(sent, [2]);
  assert.equal(out.sent, 1);
  assert.equal(d.status('feedback', 'i1'), 'sent');
  assert.equal((await d.pending()).length, 0);
});

test('outbox: offline keeps it with backoff; a refusal is kept to show; status survives a restart', async () => {
  let t = 0;
  const backend = drafts.memoryBackend();
  const d = drafts.createDrafts({ backend, now: () => t });
  await d.enqueue({ kind: 'feedback', key: 'i1', payload: {} });
  await d.enqueue({ kind: 'feedback', key: 'i2', payload: {} });
  let r = await d.flush(async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(r.waiting, 2);
  const it = await d.outboxItem('feedback', 'i1');
  assert.equal(it.attempts, 1);
  assert.ok(it.nextTryAt > t);
  r = await d.flush(async () => ({ ok: true }));
  assert.equal(r.sent, 1, 'i2 was never tried while offline, so it goes now');
  assert.equal(r.waiting, 1, 'i1 waits for its backoff');
  t = 10 * 60 * 1000;
  r = await d.flush(async (i) => (i.key === 'i1' ? { ok: false, final: true, reason: 'closed' } : { ok: true }));
  assert.equal(r.rejected, 1);
  assert.equal(d.status('feedback', 'i1'), 'rejected');
  const again = drafts.createDrafts({ backend, now: () => t });
  await again.ready;
  assert.equal(again.status('feedback', 'i1'), 'rejected');
});

test('outbox: an edit made while sending is not lost', async () => {
  let t = 1;
  const d = drafts.createDrafts({ backend: drafts.memoryBackend(), now: () => t });
  await d.enqueue({ kind: 'feedback', key: 'i1', payload: { v: 1 } });
  await d.flush(async () => { t = 2; await d.enqueue({ kind: 'feedback', key: 'i1', payload: { v: 2 } }); return { ok: true }; });
  const left = await d.pending();
  assert.equal(left.length, 1);
  assert.equal(left[0].payload.v, 2);
});

test('clock offset and the 24 hour rule (G-A3)', async () => {
  assert.equal(drafts.offsetFrom(10000, 10500, 10700), 600);
  assert.equal(drafts.offsetFrom('x', 1, 2), null);
  assert.equal(drafts.offsetFrom(1, 5, 4), null);
  let t = 50000;
  const d = drafts.createDrafts({ backend: drafts.memoryBackend(), now: () => t });
  await d.noteServerTime(40000, 49000, 51000); // the phone is 10 s ahead
  const item = await d.enqueue({ kind: 'feedback', key: 'i1', payload: {} });
  assert.equal(drafts.correctedTime(item), 40000);
  t = 51000 + 25 * 3600 * 1000;
  const late = await d.enqueue({ kind: 'feedback', key: 'i2', payload: {} });
  assert.equal(drafts.correctedTime(late), null, 'offset older than 24 hours');
});

test('autoFlush sends on online and when the worker asks', async () => {
  const d = drafts.createDrafts({ backend: drafts.memoryBackend() });
  await d.enqueue({ kind: 'f', key: 'k', payload: {} });
  const on = {};
  const win = { addEventListener: (t, f) => { on[t] = f; }, removeEventListener: () => {} };
  const sw = { addEventListener: (t, f) => { on[`sw:${t}`] = f; }, removeEventListener: () => {} };
  let n = 0;
  const stop = drafts.autoFlush(d, async () => { n++; return { ok: false }; }, { win, sw });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(n, 1);
  assert.ok(on.online && on['sw:message']);
  stop();
});

/* ---------- push, install, update rules ---------- */

const fakeWin = ({ ua = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130', standalone = false, permission = 'default', answer = 'granted', push = true } = {}) => {
  const store = new Map();
  return {
    navigator: { userAgent: ua, serviceWorker: {}, maxTouchPoints: 5, standalone },
    matchMedia: () => ({ matches: standalone }),
    PushManager: push ? function () {} : undefined,
    Notification: { permission, requestPermission: async () => answer },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    addEventListener() {},
  };
};

test('push support: iPhone needs the Home Screen, denied stays denied', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
  assert.equal(push.pushSupport({ win: fakeWin() }).reason, 'ok');
  assert.equal(push.pushSupport({ win: fakeWin({ ua: iphone }) }).reason, 'ios-home-screen');
  assert.equal(push.pushSupport({ win: fakeWin({ ua: iphone, standalone: true }) }).reason, 'ok');
  assert.equal(push.pushSupport({ win: fakeWin({ permission: 'denied' }) }).reason, 'denied');
  assert.equal(push.pushSupport({ win: fakeWin({ push: false }) }).reason, 'no-push');
  assert.equal(push.pushSupport({ win: fakeWin(), offHere: true }).reason, 'off-here');
  const nosw = fakeWin();
  delete nosw.navigator.serviceWorker;
  assert.equal(push.pushSupport({ win: nosw }).reason, 'no-worker');
});

test('enablePush asks, takes the token with our worker and tells the server once', async () => {
  const win = fakeWin();
  const reg = { scope: '/' };
  const calls = [];
  const messaging = { getToken: async (o) => { assert.equal(o.serviceWorkerRegistration, reg); return 'tok-1'; } };
  const vapidKey = 'B'.repeat(40);
  let r = await push.enablePush({ messaging, registration: reg, vapidKey, register: async (d) => calls.push(d), win });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, 'tok-1');
  assert.equal(calls[0].platform, 'android');
  win.Notification.permission = 'granted';
  r = await push.refreshPush({ messaging, registration: reg, vapidKey, register: async (d) => calls.push(d), win });
  assert.equal(calls.length, 1, 'same token, no second call');
  const m2 = { getToken: async () => 'tok-2' };
  await push.refreshPush({ messaging: m2, registration: reg, vapidKey, register: async (d) => calls.push(d), win });
  assert.equal(calls[1].previous, 'tok-1');
  let dropped = null;
  await push.disablePush({ messaging: { deleteToken: async () => {} }, unregister: async (d) => { dropped = d.token; }, win });
  assert.equal(dropped, 'tok-2');
});

/* ---------- REVIEW-CODE-3 H2: push on a shared phone ---------- */

test('H2: the saved token belongs to a person; a new person on the phone is registered again', async () => {
  const win = fakeWin({ permission: 'granted' });
  const reg = { scope: '/' };
  const calls = [];
  const messaging = { getToken: async () => 'tok-same' };
  const vapidKey = 'B'.repeat(40);
  const register = async (d) => calls.push(d);
  await push.enablePush({ messaging, registration: reg, vapidKey, register, win, uid: 'asha' });
  await push.refreshPush({ messaging, registration: reg, vapidKey, register, win, uid: 'asha' });
  assert.equal(calls.length, 1, 'same person, same token: once');
  await push.refreshPush({ messaging, registration: reg, vapidKey, register, win, uid: 'ravi' });
  assert.equal(calls.length, 2, 'Ravi signed in on the same phone: the device moves to him');
  assert.equal(calls[1].token, 'tok-same');
  assert.equal(JSON.parse(win.localStorage.getItem('aisin-app-push')).uid, 'ravi');
});

test('H2: disablePush forgets the token, tells the server and drops the push subscription', async () => {
  const win = fakeWin({ permission: 'granted' });
  await push.enablePush({ messaging: { getToken: async () => 'tok-a' }, vapidKey: 'B'.repeat(40), register: async () => {}, win, uid: 'asha' });
  let dropped = null;
  let unsubscribed = false;
  const registration = { pushManager: { getSubscription: async () => ({ unsubscribe: async () => { unsubscribed = true; return true; } }) } };
  await push.disablePush({ unregister: async (d) => { dropped = d.token; }, registration, win });
  assert.equal(dropped, 'tok-a');
  assert.equal(unsubscribed, true);
  assert.equal(win.localStorage.getItem('aisin-app-push'), null);
});

test('H2: sign-out (firebase-auth.js) unregisters the phone through unregisterPushDevice before signing out', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const SOURCE = readFileSync(join(root, '..', 'firebase', 'firebase-auth.js'), 'utf8');
  const SDK_LINE = /const SDK = 'https:\/\/www\.gstatic\.com\/firebasejs\/[0-9.]+';/;
  assert.match(SOURCE, SDK_LINE);
  const d = mkdtempSync(join(tmpdir(), 'aisin-signout-'));
  try {
    for (const p of ['sdk', 'firebase', 'app']) mkdirSync(join(d, p));
    const rec = (n) => `(...a) => { globalThis.__calls.push(${JSON.stringify(n)}); return globalThis.__ret?.[${JSON.stringify(n)}]?.(...a); }`;
    const stub = (names) => names.map((n) => `export const ${n} = ${rec(n)};`).join('\n');
    writeFileSync(join(d, 'sdk', 'firebase-app.js'), stub(['initializeApp']));
    writeFileSync(join(d, 'sdk', 'firebase-auth.js'), stub(['getAuth', 'signInWithPopup', 'signInWithRedirect', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword', 'updateProfile', 'sendEmailVerification', 'sendPasswordResetEmail', 'onAuthStateChanged', 'signOut', 'connectAuthEmulator'])
      + `\nexport const getRedirectResult = async () => null;\nexport class GoogleAuthProvider { setCustomParameters() {} }`);
    writeFileSync(join(d, 'sdk', 'firebase-firestore.js'), stub(['getFirestore', 'doc', 'getDoc', 'setDoc', 'serverTimestamp', 'connectFirestoreEmulator']));
    writeFileSync(join(d, 'sdk', 'firebase-functions.js'), `${stub(['getFunctions', 'connectFunctionsEmulator'])}
export const httpsCallable = (f, name) => async (data) => { globalThis.__calls.push('callable:' + name + ':' + data.token); return { data: { ok: true } }; };`);
    writeFileSync(join(d, 'firebase', 'firebase-auth.js'), SOURCE.replace(SDK_LINE, `const SDK = ${JSON.stringify(pathToFileURL(join(d, 'sdk')).href)};`));
    writeFileSync(join(d, 'firebase', 'firebase-config.js'), `export const firebaseConfig = { projectId: 'demo' };\nexport const firestoreDatabaseId = '(default)';\nexport const APP_CHECK_SITE_KEY = '';\n// pickConfig for test.aisafetyindia.org, a test row with its own project (R5-5)\nexport const PICK = { live: false, local: false, emulator: false, liveAsked: false, demo: false };`);
    copyFileSync(join(APP, 'push.js'), join(d, 'app', 'push.js'));
    const store = new Map([['aisin-app-push', JSON.stringify({ uid: 'asha', token: 'tok-asha', at: Date.now() })], ['aisi:form:x@a', '1']]);
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: () => null };
    const keep = { window: globalThis.window, location: globalThis.location, localStorage: globalThis.localStorage, self: globalThis.self };
    globalThis.__calls = [];
    globalThis.__ret = { getAuth: () => ({ languageCode: '', currentUser: { uid: 'asha' }, authStateReady: async () => {} }), onAuthStateChanged: () => () => {} };
    globalThis.location = { hostname: 'test.aisafetyindia.org', search: '', origin: ORIGIN, pathname: '/account' };
    globalThis.window = { addEventListener() {}, dispatchEvent() {}, localStorage: storage };
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
    try {
      const m = await import(pathToFileURL(join(d, 'firebase', 'firebase-auth.js')).href);
      globalThis.__calls = [];
      await m.AUTH.signOut();
      const calls = [...globalThis.__calls];
      const un = calls.indexOf('callable:unregisterPushDevice:tok-asha');
      assert.ok(un >= 0, calls.join(','));
      assert.ok(un < calls.indexOf('signOut'), 'the callable needs the person still signed in');
      assert.equal(store.has('aisin-app-push'), false, 'the saved token is forgotten');
    } finally {
      for (const [k, v] of Object.entries(keep)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('enablePush: no key, a no and a failed token', async () => {
  const messaging = { getToken: async () => 't' };
  const register = async () => {};
  assert.equal((await push.enablePush({ messaging, vapidKey: '', register, win: fakeWin() })).reason, 'no-key');
  assert.equal((await push.enablePush({ messaging, vapidKey: 'B'.repeat(40), register, win: fakeWin({ answer: 'denied' }) })).reason, 'denied');
  assert.equal((await push.refreshPush({ messaging, vapidKey: 'B'.repeat(40), register, win: fakeWin() })).reason, 'not-now');
  const bad = { getToken: async () => { throw new Error('quota'); } };
  assert.equal((await push.enablePush({ messaging: bad, vapidKey: 'B'.repeat(40), register, win: fakeWin({ permission: 'granted' }) })).reason, 'token-failed');
});

test('install kinds', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
  const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  assert.equal(install.installKind({ standalone: true, hasPrompt: true }), 'installed');
  assert.equal(install.installKind({ hasPrompt: true }), 'prompt');
  assert.equal(install.installKind({ ua: iphone }), 'ios-hint');
  assert.equal(install.installKind({ ua: ipad, maxTouchPoints: 5 }), 'ios-hint');
  assert.equal(install.installKind({ ua: ipad, maxTouchPoints: 0 }), 'unsupported');
  assert.equal(install.installKind({ ua: `${iphone} Instagram 300` }), 'unsupported');
  assert.equal(install.installKind({ hasPrompt: true, laterUntil: 2000, now: 1000 }), 'later');
});

test('update rules: switch on a calm return, ask once for a must-have fix', () => {
  const now = 1e9;
  const base = { pending: '2.12.0', hiddenForMs: 20 * 60 * 1000, now };
  assert.equal(register.calmToSwitch(base), true);
  assert.equal(register.calmToSwitch({ ...base, pending: null }), false);
  assert.equal(register.calmToSwitch({ ...base, hiddenForMs: 60000 }), false);
  assert.equal(register.calmToSwitch({ ...base, liveUntil: now + 1 }), false);
  assert.equal(register.calmToSwitch({ ...base, typingUntil: now + 1 }), false);
  assert.equal(register.shouldAsk({ critical: true, version: '2.12.1', asked: null }), true);
  assert.equal(register.shouldAsk({ critical: true, version: '2.12.1', asked: '2.12.1' }), false);
  assert.equal(register.shouldAsk({ critical: false, version: '2.12.1', asked: null }), false);
});

/* ---------- files ---------- */

test('manifest and app.json are valid and point at real files', () => {
  const m = JSON.parse(readFileSync(join(APP, 'manifest.webmanifest'), 'utf8'));
  for (const k of ['name', 'short_name', 'id', 'start_url', 'scope', 'display', 'icons']) assert.ok(m[k], k);
  assert.equal(m.display, 'standalone');
  for (const i of m.icons) assert.ok(existsSync(join(STATIC, i.src)), i.src);
  assert.ok(m.icons.some((i) => i.sizes === '512x512'));
  const c = JSON.parse(readFileSync(join(APP, 'app.json'), 'utf8'));
  assert.ok(c.precache.includes('/app/offline'));
  for (const u of c.precache.filter((x) => x.startsWith('/app/'))) assert.ok(existsSync(join(STATIC, /\.[a-z]+$/.test(u) ? u : `${u}.html`)), u);
  assert.ok(c.rolloutPercent >= 0 && c.rolloutPercent <= 100);
  // H1: the required files are few, the app's own, and real (a missing one would block every update)
  assert.ok(c.required.includes('/app/offline'));
  for (const u of c.required) assert.ok(u.startsWith('/app/') && existsSync(join(STATIC, /\.[a-z]+$/.test(u) ? u : `${u}.html`)), u);
});

test('no em or en dashes in the app files', () => {
  const files = [join(STATIC, 'sw.js'), ...readdirSync(APP).map((f) => join(APP, f))];
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), new RegExp('[' + String.fromCharCode(0x2014, 0x2013) + ']'), f);
});
