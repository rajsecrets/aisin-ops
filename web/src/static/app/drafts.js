// Offline drafts and the outbox (task T29; LOGIC G-A3, case 26; SPEC "Writing offline is saved on the phone and sent
// when the connection is back"). A plain ES module with no imports.
//
//   import { createDrafts } from '/app/drafts.js';
//   const drafts = createDrafts();                       // IndexedDB; memory when IndexedDB is missing (private mode)
//   await drafts.save('feedback:inst_123', answers);      // every change, so a restart or update loses nothing
//   const item = await drafts.enqueue({ kind: 'feedback', key: 'inst_123', payload: answers });
//   await drafts.flush(async (item) => callFn('submitFeedback', item.payload, item.meta));
//   await drafts.ready; drafts.status('feedback', 'inst_123')               // 'waiting' (show "Not sent yet") | 'sent' | 'rejected' | null
//
// Drafts are the person's own unsent text: they live only on this phone and go away on sign-out (clearAll).
// The outbox holds answers waiting for the server. Each item carries the device time it was written and the clock
// offset measured at the last server contact, so the server can judge G-A3 (written inside the window, device time
// corrected by an offset measured within 24 hours, received before close + feedback.offlineGraceHours). The server
// decides; this file never decides whether an answer counts. "Not sent yet" stays until the server confirms.
//
// Idempotent: one outbox item per kind and key. Editing again before it is sent replaces the payload (the latest
// answer wins, as "edit until close" says) and keeps the first write time beside the latest one.

const DB = 'aisin-app';
const DB_VERSION = 1;
const STORES = ['drafts', 'outbox', 'meta'];
const OFFSET_FRESH_MS = 24 * 60 * 60 * 1000;
const BACKOFF_MS = [5000, 30000, 120000, 600000, 1800000];

// A tiny store over IndexedDB: get, put, del, all, clear per object store
export function idbBackend(idb = globalThis.indexedDB) {
  if (!idb) return null;
  let opening = null;
  const open = () =>
    opening ||
    (opening = new Promise((resolve, reject) => {
      const req = idb.open(DB, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { opening = null; reject(req.error); };
    }));
  const run = async (store, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const os = tx.objectStore(store);
      let out;
      const r = fn(os);
      if (r) r.onsuccess = () => { out = r.result; };
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    get: (s, k) => run(s, 'readonly', (os) => os.get(k)),
    put: (s, k, v) => run(s, 'readwrite', (os) => os.put(v, k)),
    del: (s, k) => run(s, 'readwrite', (os) => os.delete(k)),
    all: (s) => run(s, 'readonly', (os) => os.getAll()),
    clear: (s) => run(s, 'readwrite', (os) => os.clear()),
  };
}

export function memoryBackend() {
  const m = new Map(STORES.map((s) => [s, new Map()]));
  const copy = (v) => (v === undefined ? undefined : structuredClone(v));
  return {
    get: async (s, k) => copy(m.get(s).get(k)),
    put: async (s, k, v) => { m.get(s).set(k, copy(v)); },
    del: async (s, k) => { m.get(s).delete(k); },
    all: async (s) => [...m.get(s).values()].map(copy),
    clear: async (s) => { m.get(s).clear(); },
  };
}

const okPart = (v, name) => {
  if (typeof v !== 'string' || !v || v.length > 200 || v.includes('|')) throw new TypeError(`${name} must be a short string`);
  return v;
};

// The device clock minus the server clock, from one round trip: the server's time is taken as the middle of the trip
export function offsetFrom(serverMs, sentAt, receivedAt) {
  const s = Number(serverMs), a = Number(sentAt), b = Number(receivedAt);
  if (![s, a, b].every(Number.isFinite) || b < a) return null;
  return Math.round((a + b) / 2 - s);
}

// The write time on the server's clock, or null when no offset was measured within 24 hours of the write (G-A3)
export function correctedTime(item) {
  const c = item && item.meta && item.meta.clock;
  if (!c || !Number.isFinite(c.offsetMs) || !Number.isFinite(c.measuredAt)) return null;
  if (Math.abs(item.meta.writtenAt - c.measuredAt) > OFFSET_FRESH_MS) return null;
  return item.meta.writtenAt - c.offsetMs;
}

export function createDrafts({ backend = idbBackend() || memoryBackend(), now = () => Date.now() } = {}) {
  const status = new Map(); // `${kind}|${key}` -> 'waiting' | 'sent' | 'rejected'
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) { try { fn(); } catch { /* a listener's own problem */ } } };
  let flushing = null;
  // what the outbox already holds from an earlier visit, so "Not sent yet" shows after a restart too
  const ready = Promise.resolve(backend.all('outbox')).then((items) => {
    for (const i of items) if (!status.has(i.id)) status.set(i.id, i.state);
    emit();
  }).catch(() => {});

  const api = {
    ready,
    async save(key, value) {
      okPart(key, 'key');
      const d = { key, value, savedAt: now() };
      await backend.put('drafts', key, d);
      return d;
    },
    async get(key) { return (await backend.get('drafts', key)) || null; },
    async remove(key) { await backend.del('drafts', key); },
    async list(prefix = '') { return (await backend.all('drafts')).filter((d) => d.key.startsWith(prefix)); },

    // Clock offset from a server reply that carries the server's time (serverTime in milliseconds)
    async noteServerTime(serverMs, sentAt, receivedAt) {
      const offsetMs = offsetFrom(serverMs, sentAt, receivedAt);
      if (offsetMs === null) return null;
      const clock = { offsetMs, measuredAt: Number(receivedAt) };
      await backend.put('meta', 'clock', clock);
      return clock;
    },

    async enqueue({ kind, key, payload }) {
      okPart(kind, 'kind');
      okPart(key, 'key');
      const id = `${kind}|${key}`;
      const old = await backend.get('outbox', id);
      const clock = (await backend.get('meta', 'clock')) || null;
      const t = now();
      const item = {
        id, kind, key, payload,
        meta: { idempotencyKey: id, writtenAt: t, firstWrittenAt: old ? old.meta.firstWrittenAt : t, clock, edits: old ? old.meta.edits + 1 : 0 },
        attempts: 0, nextTryAt: 0, state: 'waiting', reason: null,
      };
      await backend.put('outbox', id, item);
      status.set(id, 'waiting');
      emit();
      return item;
    },

    async pending(kind) {
      return (await backend.all('outbox')).filter((i) => i.state === 'waiting' && (!kind || i.kind === kind));
    },
    async outboxItem(kind, key) { return (await backend.get('outbox', `${kind}|${key}`)) || null; },
    status(kind, key) { return status.get(`${kind}|${key}`) || null; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    // send(item) resolves { ok: true } when the server saved it, { ok: false, final: true, reason } when the server
    // refused it for good (window closed, not a member), and throws or resolves { ok: false } to try again later.
    async flush(send, { force = false } = {}) {
      if (flushing) return flushing;
      flushing = (async () => {
        const out = { sent: 0, rejected: 0, waiting: 0 };
        const items = (await backend.all('outbox')).filter((i) => i.state === 'waiting').sort((a, b) => a.meta.writtenAt - b.meta.writtenAt);
        let offline = false;
        for (const item of items) {
          if (offline || (!force && item.nextTryAt > now())) { out.waiting++; continue; }
          let r;
          try { r = await send(item); } catch (e) { r = { ok: false, offline: !!(e && (e.offline || e.name === 'TypeError')) }; }
          // the item may have been edited while it was on its way: only settle the version we sent
          const latest = await backend.get('outbox', item.id);
          const same = latest && latest.meta.writtenAt === item.meta.writtenAt && latest.meta.edits === item.meta.edits;
          if (r && r.ok) {
            if (same) await backend.del('outbox', item.id);
            status.set(item.id, same ? 'sent' : 'waiting');
            out.sent++;
          } else if (r && r.final) {
            if (same) await backend.put('outbox', item.id, { ...item, state: 'rejected', reason: String(r.reason || 'refused') });
            status.set(item.id, same ? 'rejected' : 'waiting');
            out.rejected++;
          } else {
            const attempts = item.attempts + 1;
            if (same) await backend.put('outbox', item.id, { ...item, attempts, nextTryAt: now() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)] });
            out.waiting++;
            if (r && r.offline) offline = true;
          }
        }
        emit();
        return out;
      })();
      try { return await flushing; } finally { flushing = null; }
    },

    async dropRejected(kind, key) { await backend.del('outbox', `${kind}|${key}`); status.delete(`${kind}|${key}`); emit(); },

    // Sign-out on a shared phone: nothing of this person stays behind
    async clearAll() {
      for (const s of STORES) await backend.clear(s);
      status.clear();
      emit();
    },
  };
  return api;
}

// Send the outbox when the connection comes back, when the service worker asks (Background Sync) and once now.
// Returns a function that stops listening.
export function autoFlush(drafts, send, { win = globalThis.window, sw = globalThis.navigator && globalThis.navigator.serviceWorker } = {}) {
  const go = () => { drafts.flush(send).catch(() => {}); };
  const onMsg = (e) => { if (e.data && e.data.type === 'flush-outbox') go(); };
  win && win.addEventListener && win.addEventListener('online', go);
  sw && sw.addEventListener && sw.addEventListener('message', onMsg);
  go();
  return () => {
    win && win.removeEventListener && win.removeEventListener('online', go);
    sw && sw.removeEventListener && sw.removeEventListener('message', onMsg);
  };
}

// Ask the browser to wake the worker when the connection is back, where Background Sync exists (Chrome, Android)
export async function requestSync(sw = globalThis.navigator && globalThis.navigator.serviceWorker) {
  try {
    const reg = sw && (await sw.ready);
    if (reg && reg.sync) { await reg.sync.register('aisin-outbox'); return true; }
  } catch { /* not allowed here; the online event still works */ }
  return false;
}
