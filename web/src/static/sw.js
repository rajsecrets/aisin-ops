/* The AI Safety India app service worker (task T29, SPEC 9 "The installable app", DECISIONS-v3 on updates).
 *
 * Served at /sw.js with scope /. A classic script with no imports, so it runs in every browser that has service
 * workers (module service workers are still missing in some). It only takes over the app's own pages (the scopes in
 * /app/app.json, /account and /app/ by default); public pages go to the network as before, with a saved copy used
 * only when the network fails.
 *
 * Versions. The release version is what /healthz says (the server's package.json version, so nothing has to be
 * stamped at release). Each version gets its own cache, `aisin-app-v-<version>`. The app's pages, scripts and styles
 * are served from the current version's cache, so a phone always runs one whole version, never a mix.
 *
 * Updates, calm and quiet (DECISIONS-v3):
 *   1. On each open (at most every 5 minutes) the worker asks /healthz. A new version is fetched in the background
 *      into its own cache, over Wi-Fi when the phone says it is on mobile data or saving data (for at most 24
 *      hours), and only for phones inside the rollout share (app.json rolloutPercent, a fixed random bucket per
 *      phone). The files in app.json `required` (the offline page and the app's own scripts) must all arrive, or
 *      the download is thrown away and the last good version stays. Everything else (the rest of the precache list,
 *      and the pages and images the old version picked up) is best effort: a file that is gone (404) or fails is
 *      left out, so one renamed page never blocks every later version, a rollback or a must-have fix
 *      (REVIEW-CODE-3 H1). A failed download is kept in the state (`failed`) for the page to see.
 *   2. The switch happens at a calm moment: on the next open of an app page, when no other app window is open, no
 *      page says a live session is on (until its end time) and nobody is typing. Pages report that with a "busy"
 *      message (/app/register.js does it for them). A "promote" from a page checks the same (only the person's own
 *      Restart tap skips it, and even that waits while another window has a live session), and a window keeps the
 *      version it opened with until it closes, so no open page ever runs a mix (REVIEW-CODE-3 M3).
 *   3. A must-have fix (its version listed in app.json critical) is fetched at once and the page asks once, with
 *      Restart; drafts live in IndexedDB (/app/drafts.js), so they survive the restart.
 *   4. A rollback is just another version: whatever /healthz says becomes the target, older or newer.
 *
 * Load speed (2.12). The admin pages (/admin-v2, in app.json scopes) are app pages too, and app.json precaches the
 * modules every cohort page shares (the admin shell, shared/, cohort/, the Firebase glue in /firebase/ and the
 * Firebase SDK files from gstatic), so the second open of any app page loads its code from this phone, not the
 * network. Only code and pages: sign-in (/__/ on this site, and every Google host but the versioned SDK files), the
 * Firestore and Functions answers, /api/ and /healthz always go to the network and are never stored.
 *
 * Push (Firebase Cloud Messaging). The page gets an FCM token with this worker's registration (/app/push.js), so
 * FCM's Web Push messages arrive here as plain push events and no FCM code runs in the worker. Every push shows a
 * notification (iPhone requires it). The text is written by the server in the person's own zone; nothing here
 * formats a time. A click opens the message's own page on this site, never another site.
 *
 * Offline drafts. Answers written offline wait in IndexedDB; a "sync" event (Background Sync, where the browser has
 * it) and the "online" event ask the open pages to send them.
 */
'use strict';

const SW_CODE = 2; // bump when this file changes in a way pages should know about
const PREFIX = 'aisin-app-v-';
const META = 'aisin-app-meta';
const IMMUTABLE = 'aisin-app-immutable';
const STATE_KEY = '/app/__state__';
const CONFIG_URL = '/app/app.json';
const HEALTH_URL = '/healthz';
const OFFLINE_URL = '/app/offline';
const HOME_URL = '/account';
const ICON = '/logo/icon-192.png';
const CHECK_EVERY_MS = 5 * 60 * 1000;
const DEFER_MAX_MS = 24 * 60 * 60 * 1000;
const MAX_FILES = 250;
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/;
const FIREBASE_SDK = /^https:\/\/www\.gstatic\.com\/firebasejs\/\d+\.\d+\.\d+\/[a-z0-9-]+\.js$/;
const ASSET_EXT = /\.(css|js|json|webmanifest|woff2?|svg|png|jpe?g|webp|avif|ico)$/i;
const DEFAULT_CONFIG = Object.freeze({ scopes: ['/account', '/app/'], precache: [OFFLINE_URL], required: [OFFLINE_URL], critical: [], rolloutPercent: 100, wifiOnly: true });

const appClients = new Set(); // window client ids showing an app page
const clientVersion = new Map(); // window client id -> the version it opened with (its assets come from that cache)
const busy = new Map(); // `${clientId}:${reason}` -> { clientId, reason, until }
let checking = null;
let configCache = null;

const origin = () => self.location.origin;
const now = () => Date.now();

/* ---------- pure helpers (tests reach them through self.__aisinApp) ---------- */

function cleanConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const list = (v, d) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length < 300) : d);
  const pct = Number(c.rolloutPercent);
  const required = [...new Set([OFFLINE_URL, ...list(c.required, []).filter((u) => u.startsWith('/') && !u.startsWith('//'))])].slice(0, 40);
  return {
    scopes: list(c.scopes, DEFAULT_CONFIG.scopes).filter((s) => s.startsWith('/') && !s.startsWith('//')),
    precache: [...new Set([...required, ...list(c.precache, [])])].slice(0, MAX_FILES),
    required,
    critical: list(c.critical, []),
    rolloutPercent: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 100,
    wifiOnly: c.wifiOnly !== false,
  };
}

// '/account' covers /account, /account.html and everything under /account/; '/app/' covers /app and /app/*
function inScope(path, config) {
  return config.scopes.some((s) => {
    const base = s.endsWith('/') ? s.slice(0, -1) : s;
    return path === base || path === `${base}.html` || path.startsWith(`${base}/`);
  });
}

// What to do with a request: 'pass' (leave it alone), 'shell' (an app page), 'immutable' (a hashed or versioned
// file that never changes) or 'asset' (a same-origin file: cache first for app pages, network first for others)
function routeFor(url, req, config) {
  if ((req.method || 'GET') !== 'GET') return 'pass';
  let u;
  try { u = new URL(url, origin()); } catch { return 'pass'; }
  if (u.origin !== origin()) return FIREBASE_SDK.test(u.origin + u.pathname) && !u.search ? 'immutable' : 'pass';
  const p = u.pathname;
  if (p === '/sw.js' || p === HEALTH_URL || p === CONFIG_URL || p === STATE_KEY || p.startsWith('/api/')) return 'pass';
  if (p.startsWith('/__/') || p.startsWith('/dev/')) return 'pass'; // Firebase's own sign-in pages, the local test tools
  if (req.mode === 'navigate') return inScope(p, config) ? 'shell' : 'pass';
  if (req.range || req.destination === 'video' || req.destination === 'audio') return 'pass';
  if (p.startsWith('/_astro/')) return 'immutable';
  if (p === '/firebase/firebase-config.js') return 'asset';
  return ASSET_EXT.test(p) ? 'asset' : 'pass';
}

// A fixed bucket per phone, 0 to 99; a version reaches the phone when bucket < percent
const inRollout = (bucket, percent) => Number(bucket) < Number(percent);

// An older version than the one running: the server rolled back. Compared part by part, numbers as numbers.
function isRollback(version, current) {
  if (!current || version === current) return false;
  const pa = String(version).split(/[.+_-]/), pb = String(current).split(/[.+_-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) < Number(y);
    return x < y;
  }
  return false;
}

// Wait for Wi-Fi on mobile data or Save-Data, but never longer than a day; a must-have fix never waits
function shouldDownloadNow({ connection, critical, firstSeenAt, at, wifiOnly }) {
  if (critical || !wifiOnly || !connection) return true;
  const metered = connection.saveData === true || connection.type === 'cellular';
  if (!metered) return true;
  return Number.isFinite(firstSeenAt) && at - firstSeenAt >= DEFER_MAX_MS;
}

// A path on this site, or null. Absolute URLs count only when they are this origin.
function safePath(u) {
  if (typeof u !== 'string' || !u || u.length > 500 || /[\\\s]/.test(u)) return null;
  try {
    const url = new URL(u, origin());
    if (url.origin !== origin()) return null;
    if (!u.startsWith('/') && !u.startsWith(origin())) return null;
    if (u.startsWith('//')) return null;
    return url.pathname + url.search + url.hash;
  } catch { return null; }
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');

// FCM Web Push payloads: { data: {...}, notification: { title, body }, fcmOptions: { link } }. We send data only
// (title, body, url, kind, emailId, tag), and read the notification block too in case a message carries one.
function notificationFromPush(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const d = p.data && typeof p.data === 'object' ? p.data : {};
  const n = p.notification && typeof p.notification === 'object' ? p.notification : {};
  const title = str(d.title || n.title, 120) || 'AI Safety India';
  const body = str(d.body || n.body, 400);
  const url = safePath(d.url) || safePath(d.link) || safePath(p.fcmOptions && p.fcmOptions.link) || HOME_URL;
  const kind = str(d.kind, 60);
  const emailId = str(d.emailId, 120);
  const tag = str(d.tag, 120) || (kind && emailId ? `${kind}:${emailId}` : kind) || undefined;
  const options = { body, icon: ICON, data: { url, kind, emailId }, lang: 'en-IN' };
  if (tag) options.tag = tag;
  return { title, options };
}

function busyNow(liveIds, at) {
  for (const [key, b] of busy) {
    const gone = !liveIds.has(b.clientId);
    if (b.until <= at || (gone && b.reason !== 'live')) busy.delete(key);
  }
  return busy.size > 0;
}

/* ---------- state, kept in Cache Storage (no localStorage in a worker) ---------- */

async function getState() {
  const meta = await caches.open(META);
  const res = await meta.match(STATE_KEY);
  let s = {};
  if (res) { try { s = await res.json(); } catch { s = {}; } }
  if (!Number.isInteger(s.bucket) || s.bucket < 0 || s.bucket > 99) {
    s.bucket = Math.floor(Math.random() * 100);
    await putState(s);
  }
  return s;
}

async function putState(s) {
  const meta = await caches.open(META);
  await meta.put(STATE_KEY, new Response(JSON.stringify(s), { headers: { 'Content-Type': 'application/json' } }));
}

async function loadConfig(fresh) {
  if (configCache && !fresh) return configCache;
  try {
    const r = await fetch(CONFIG_URL, { cache: 'no-store', credentials: 'same-origin' });
    if (r.ok) configCache = cleanConfig(await r.json());
  } catch { /* offline: keep the last one */ }
  return configCache || (configCache = cleanConfig(DEFAULT_CONFIG));
}

async function tell(msg) {
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of list) c.postMessage(msg);
}

const publicState = (s) => ({ type: 'app-state', code: SW_CODE, current: s.current || null, pending: s.pending || null, critical: !!s.pendingCritical, failed: s.failed || null });

/* ---------- download a version ---------- */

// A redirected response can not answer a navigation; keep the body and headers only
async function clean(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

// Resolves { ok, missed: [{ url, status }] }. Required files must all arrive; the rest are best effort (H1).
async function download(version, config, oldName) {
  const name = PREFIX + version;
  const must = new Set(config.required);
  const urls = new Set(config.precache);
  if (oldName) {
    // refresh what the old version picked up while running too, so offline keeps working after the switch
    const old = await caches.open(oldName);
    for (const req of await old.keys()) {
      const u = new URL(req.url);
      if (u.origin === origin() && urls.size < MAX_FILES) urls.add(u.pathname + u.search);
    }
  }
  await caches.delete(name);
  const cache = await caches.open(name);
  const list = [...urls];
  const missed = [];
  const lost = () => missed.some((m) => must.has(m.url));
  for (let i = 0; i < list.length && !lost(); i += 4) {
    await Promise.all(list.slice(i, i + 4).map(async (u) => {
      const cross = !u.startsWith('/');
      let res = null;
      try { res = await fetch(new Request(u, { cache: 'no-cache', credentials: cross ? 'omit' : 'same-origin', mode: cross ? 'cors' : 'same-origin' })); } catch { res = null; }
      if (res && res.ok) { await cache.put(u, await clean(res)); return; }
      missed.push({ url: u, status: res ? res.status : 0 });
    }));
  }
  if (lost()) {
    await caches.delete(name); // a required file is missing: throw it away, the last good version stays
    return { ok: false, missed };
  }
  return { ok: true, missed };
}

async function checkForUpdate(force) {
  if (checking) return checking;
  checking = (async () => {
    const s = await getState();
    const at = now();
    if (!force && s.checkedAt && at - s.checkedAt < CHECK_EVERY_MS) return s;
    s.checkedAt = at;
    await putState(s);
    let version;
    try {
      const r = await fetch(HEALTH_URL, { cache: 'no-store', credentials: 'same-origin' });
      version = r.ok ? (await r.json()).version : null;
    } catch { return s; }
    if (typeof version !== 'string' || !VERSION_RE.test(version)) return s;
    if (version === s.pending) return s;
    if (version === s.current) {
      if (s.pending) { await caches.delete(PREFIX + s.pending); s.pending = null; s.pendingCritical = false; await putState(s); }
      return s;
    }
    const config = await loadConfig(true);
    const critical = config.critical.includes(version);
    // a must-have fix or a rollback never waits for the rollout share or for Wi-Fi (H1)
    const urgent = critical || isRollback(version, s.current);
    if (s.current && !urgent && !inRollout(s.bucket, config.rolloutPercent)) return s;
    if (s.seen !== version) { s.seen = version; s.seenAt = at; await putState(s); }
    const connection = self.navigator && self.navigator.connection;
    if (s.current && !shouldDownloadNow({ connection, critical: urgent, firstSeenAt: s.seenAt, at, wifiOnly: config.wifiOnly })) return s;
    const got = await download(version, config, s.current ? PREFIX + s.current : null);
    const fresh = await getState();
    if (!got.ok) {
      fresh.failed = { version, at, missing: got.missed.filter((m) => config.required.includes(m.url)).slice(0, 10).map((m) => `${m.url} ${m.status}`) };
      await putState(fresh);
      await tell({ type: 'app-update-failed', version });
      return fresh;
    }
    fresh.failed = null;
    fresh.skipped = got.missed.length; // best effort files left out of this version (gone, or failed)
    if (!fresh.current) {
      fresh.current = version;
      await putState(fresh);
      return fresh;
    }
    if (fresh.pending && fresh.pending !== version) await caches.delete(PREFIX + fresh.pending);
    fresh.pending = version;
    fresh.pendingCritical = critical;
    await putState(fresh);
    await tell({ type: 'app-update-ready', version, critical });
    return fresh;
  })();
  try { return await checking; } finally { checking = null; }
}

// The switch. Without force it waits for a calm moment (calmForSwitch). force is only the Restart the person tapped,
// and even that waits while another window shows a live session (M3).
async function promote({ force = false, from = null } = {}) {
  const s = await getState();
  if (!s.pending) return s;
  const list = await self.clients.matchAll({ type: 'window' });
  busyNow(new Set(list.map((c) => c.id)), now());
  if ([...busy.values()].some((b) => b.reason === 'live' && b.clientId !== from)) return s;
  if (!force && !(await calmForSwitch())) return s;
  const was = s.current;
  s.current = s.pending;
  s.pending = null;
  s.pendingCritical = false;
  await putState(s);
  if (from) clientVersion.set(from, s.current);
  await sweep(s);
  await tell({ type: 'app-updated', version: s.current, from: was || null });
  return s;
}

// Drop the versions nobody needs: keep the current one, the waiting one, and any an open window still runs
async function sweep(s) {
  const open = new Set((await self.clients.matchAll({ type: 'window' })).map((c) => c.id));
  for (const id of [...clientVersion.keys()]) if (!open.has(id)) clientVersion.delete(id);
  const keep = new Set([PREFIX + s.current, PREFIX + s.pending, ...[...clientVersion.values()].map((v) => PREFIX + v)]);
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && !keep.has(name)) await caches.delete(name);
  }
}

// The next open of an app page, with no other app window open, no live session and no typing
async function calmForSwitch() {
  const list = await self.clients.matchAll({ type: 'window' });
  if (busyNow(new Set(list.map((c) => c.id)), now())) return false;
  const config = await loadConfig(false);
  const open = list.filter((c) => { try { return inScope(new URL(c.url).pathname, config); } catch { return false; } });
  return open.length <= 1;
}

/* ---------- answering requests ---------- */

async function currentCache() {
  const s = await getState();
  return s.current ? caches.open(PREFIX + s.current) : null;
}

async function matchShell(cache, url) {
  const u = new URL(url);
  const p = u.pathname;
  const tries = [p, p.endsWith('/') ? p.slice(0, -1) : `${p}/`, p.endsWith('.html') ? p.slice(0, -5) : `${p}.html`];
  for (const t of tries) {
    if (!t) continue;
    const hit = await cache.match(t, { ignoreSearch: true });
    if (hit) return hit;
  }
  return null;
}

async function offline() {
  const hit = await caches.match(OFFLINE_URL);
  return hit || new Response('You are offline. Your drafts are saved on this phone.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function shell(event) {
  if (event.resultingClientId) appClients.add(event.resultingClientId);
  let s = await getState();
  if (s.pending) s = await promote();
  if (event.resultingClientId && s.current) clientVersion.set(event.resultingClientId, s.current);
  event.waitUntil(checkForUpdate(false).catch(() => {}));
  const cache = await currentCache();
  const hit = cache && (await matchShell(cache, event.request.url));
  if (hit) return hit;
  try {
    const res = await fetch(event.request);
    if (cache && res.ok && res.type === 'basic' && !res.redirected) await cache.put(new URL(event.request.url).pathname, res.clone());
    return res;
  } catch {
    return offline();
  }
}

// The cache of the version this window opened with, while it is still there; else the current one
async function cacheFor(clientId) {
  const v = clientId && clientVersion.get(clientId);
  if (v && (await caches.has(PREFIX + v))) return caches.open(PREFIX + v);
  return currentCache();
}

async function appAsset(event) {
  const req = event.request;
  const cache = await cacheFor(event.clientId);
  const hit = (cache && (await cache.match(req))) || (await (await caches.open(IMMUTABLE)).match(req));
  if (hit) return hit;
  const res = await fetch(req);
  if (cache && res.ok && res.type === 'basic') await cache.put(req, res.clone());
  return res;
}

async function siteAsset(event) {
  try { return await fetch(event.request); } catch {
    const hit = await caches.match(event.request);
    if (hit) return hit;
    throw new Error('offline');
  }
}

async function immutable(event, isApp) {
  const store = await caches.open(IMMUTABLE);
  // a versioned file never changes: the precached copy in a version cache serves as well as the one kept here
  const hit = (await store.match(event.request)) || (await caches.match(event.request));
  if (hit) return hit;
  const res = await fetch(event.request);
  if (isApp && res.ok && (res.type === 'basic' || res.type === 'cors')) await store.put(event.request, res.clone());
  return res;
}

function onFetch(event) {
  const req = event.request;
  const config = configCache || cleanConfig(DEFAULT_CONFIG);
  const route = routeFor(req.url, { method: req.method, mode: req.mode, destination: req.destination, range: req.headers && req.headers.has && req.headers.has('range') }, config);
  if (route === 'pass') return;
  const isApp = appClients.has(event.clientId);
  if (route === 'shell') return event.respondWith(shell(event));
  if (route === 'immutable') return event.respondWith(immutable(event, isApp));
  event.respondWith(isApp ? appAsset(event) : siteAsset(event));
}

/* ---------- messages from pages ---------- */

async function onMessage(event) {
  const m = event.data && typeof event.data === 'object' ? event.data : {};
  const src = event.source;
  const id = src && src.id;
  const reply = (x) => (event.ports && event.ports[0] ? event.ports[0].postMessage(x) : src && src.postMessage(x));
  if (m.type === 'hello') {
    const s = await getState();
    if (id) { appClients.add(id); if (s.current && !clientVersion.has(id)) clientVersion.set(id, s.current); }
    return reply(publicState(s));
  }
  if (m.type === 'busy' && id && (m.reason === 'live' || m.reason === 'typing')) {
    const key = `${id}:${m.reason}`;
    const until = Number(m.until);
    if (Number.isFinite(until) && until > now()) busy.set(key, { clientId: id, reason: m.reason, until: Math.min(until, now() + 12 * 60 * 60 * 1000) });
    else busy.delete(key);
    return;
  }
  if (m.type === 'check') return reply(publicState(await checkForUpdate(!!m.force)));
  if (m.type === 'promote') return reply(publicState(await promote({ force: m.force === true, from: id || null })));
  if (m.type === 'state') return reply(publicState(await getState()));
}

/* ---------- push ---------- */

function onPush(event) {
  let payload = null;
  try { payload = event.data ? event.data.json() : null; } catch { payload = { data: { body: event.data ? event.data.text() : '' } }; }
  const { title, options } = notificationFromPush(payload);
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    tell({ type: 'push', kind: options.data.kind, emailId: options.data.emailId }),
  ]));
}

async function openFrom(data) {
  const path = safePath(data && data.url) || HOME_URL;
  const target = new URL(path, origin()).href;
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const same = list.find((c) => c.url === target);
  const msg = { type: 'notification-click', kind: (data && data.kind) || '', emailId: (data && data.emailId) || '' };
  if (same) { same.postMessage(msg); return same.focus(); }
  const any = list.find((c) => { try { return new URL(c.url).origin === origin(); } catch { return false; } });
  if (any && any.navigate) {
    const c = await any.navigate(target);
    if (c) { c.postMessage(msg); return c.focus(); }
  }
  return self.clients.openWindow(target);
}

/* ---------- wiring ---------- */

self.addEventListener('install', (event) => {
  event.waitUntil(checkForUpdate(true).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => { await sweep(await getState()); await loadConfig(false); await self.clients.claim(); })());
});

self.addEventListener('fetch', onFetch);
self.addEventListener('message', (event) => { event.waitUntil(onMessage(event)); });
self.addEventListener('push', onPush);
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openFrom(event.notification.data));
});
self.addEventListener('pushsubscriptionchange', (event) => { event.waitUntil(tell({ type: 'push-resubscribe' })); });
self.addEventListener('sync', (event) => {
  if (event.tag === 'aisin-outbox') event.waitUntil(tell({ type: 'flush-outbox' }));
});

// For the tests (node --test runs this file in a sandbox); harmless in the browser
self.__aisinApp = { SW_CODE, cleanConfig, inScope, routeFor, inRollout, shouldDownloadNow, safePath, isRollback, notificationFromPush, getState, checkForUpdate, promote, calmForSwitch, appClients, busy, clientVersion };
