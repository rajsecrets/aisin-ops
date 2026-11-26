// Shared part: a small queue kept on this device (docs/build/PHONE-PLAN.md section 11, "Attendance with no signal").
// A change is written here first, before any network call, and sent later, in the order it was made, when the signal is
// back. Nothing leaves the queue until the server has confirmed it, so a tap is never lost.
//
//   const q = makeQueue('classes:<uid>');
//   q.put('c1|s1|u7', { kind: 'mark', here: true, at });        same key again replaces it (the last tap wins)
//   await q.flush(async (item) => { await send(item); });       sent in order; dropped only when send resolves
//   q.flush(() => 'keep')                                        'keep': not sent yet (it waits for something else)
//
// The store is one JSON value in localStorage, read again on every call, so a reload, a second tab and a crash in the
// middle of a send all see the same list. Where the browser refuses storage (a private window, a full disk) the queue
// keeps the items in memory and says so (saved: false), so the page can tell the truth on screen.
//
// Lanes: a failed send stops the items after it in the same lane only (one class waits; other classes still go).

export const QUEUE_PREFIX = 'aisin:queue:v1:';
const KEY_RE = /^[A-Za-z0-9_|:.-]{1,300}$/;

const blank = () => ({ seq: 0, items: [] });

function tidy(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.items)) return blank();
  const items = v.items.filter((it) => it && typeof it.key === 'string' && KEY_RE.test(it.key) && Number.isInteger(it.seq));
  const seq = Math.max(Number.isInteger(v.seq) ? v.seq : 0, ...items.map((it) => it.seq), 0);
  return { seq, items: items.sort((a, b) => a.seq - b.seq) };
}

/** A queue named `name`, kept in `storage` (localStorage by default). */
export function makeQueue(name, { storage = globalThis.localStorage, now = () => Date.now(), win = globalThis.window } = {}) {
  const where = QUEUE_PREFIX + String(name || 'default');
  let memory = blank(); // used when storage is refused, and as the last good copy
  let saved = !!storage;
  const subs = new Set();
  let running = null; // the flush in progress: a second call waits for it, never sends the same items twice

  const read = () => {
    if (!saved) return memory;
    let raw = null;
    try {
      raw = storage.getItem(where);
    } catch {
      saved = false; // storage that throws: memory only, and the page says so
      return memory;
    }
    try {
      memory = raw ? tidy(JSON.parse(raw)) : blank();
    } catch {
      /* unreadable JSON: keep the last good copy */
    }
    return memory;
  };
  const write = (v) => {
    memory = v;
    if (saved) {
      try {
        storage.setItem(where, JSON.stringify(v)); // kept even when empty, so the order number never starts again
      } catch {
        saved = false;
      }
    }
    for (const fn of subs) {
      try {
        fn(api);
      } catch {
        /* a listener's mistake never stops the queue */
      }
    }
  };
  const find = (v, key) => v.items.findIndex((it) => it.key === key);

  const api = {
    /** false when this browser would not keep the items (they live until the page closes). */
    get saved() {
      return saved;
    },
    get busy() {
      return !!running;
    },
    /** Write one change. The same key replaces the older change and moves to the end of the order. */
    put(key, data) {
      if (!KEY_RE.test(String(key))) throw new TypeError(`queue: a bad key ${key}`);
      const v = read();
      const i = find(v, key);
      if (i >= 0) v.items.splice(i, 1);
      const item = { key, seq: v.seq + 1, at: now(), data: data ?? null, tries: 0, error: '' };
      v.seq = item.seq;
      v.items.push(item);
      write(v);
      return item;
    },
    get(key) {
      const v = read();
      const i = find(v, key);
      return i >= 0 ? { ...v.items[i] } : null;
    },
    /** The items in the order they were made, optionally only those match(item) keeps. */
    list(match = null) {
      return read().items.filter((it) => !match || match(it)).map((it) => ({ ...it }));
    },
    size(match = null) {
      return api.list(match).length;
    },
    /** Remove an item once the server has confirmed it. Only that version: a newer tap on the same key stays. */
    drop(key, seq) {
      const v = read();
      const i = find(v, key);
      if (i < 0 || v.items[i].seq !== seq) return false;
      v.items.splice(i, 1);
      write(v);
      return true;
    },
    /** Keep the item and note why it did not go (shown on screen). info: anything the page needs to explain it. */
    fail(key, seq, words, info = null) {
      const v = read();
      const i = find(v, key);
      if (i < 0 || v.items[i].seq !== seq) return false;
      v.items[i] = { ...v.items[i], tries: (v.items[i].tries || 0) + 1, error: String(words || 'Not sent'), info };
      write(v);
      return true;
    },
    /** Mark an item as tried once (before the call), so a replay knows the server may already have it. */
    tried(key, seq) {
      const v = read();
      const i = find(v, key);
      if (i < 0 || v.items[i].seq !== seq) return false;
      v.items[i] = { ...v.items[i], tries: (v.items[i].tries || 0) + 1, sentAt: now() };
      write(v);
      return true;
    },
    /**
     * Send what is waiting, oldest first. send(item) resolves: the item is confirmed and dropped (unless it changed
     * meanwhile), or 'keep' to leave it. A throw keeps it with the error and stops the rest of its lane.
     * Returns { sent, kept, failed }.
     */
    flush(send, { match = null, lane = () => '' } = {}) {
      if (running) return running.then(() => api.flush(send, { match, lane }));
      const job = (async () => {
        const out = { sent: 0, kept: 0, failed: 0 };
        const stopped = new Set();
        for (const snap of api.list(match)) {
          const l = lane(snap);
          const it = api.get(snap.key);
          if (!it || it.seq !== snap.seq) continue; // changed or confirmed while we were sending the one before
          if (stopped.has(l)) {
            out.kept += 1;
            continue;
          }
          let r;
          try {
            r = await send(it);
          } catch (err) {
            api.fail(it.key, it.seq, err?.message || String(err || 'Not sent'), err?.info ?? null);
            stopped.add(l);
            out.failed += 1;
            continue;
          }
          if (r === 'keep') out.kept += 1;
          else if (api.drop(it.key, it.seq)) out.sent += 1;
          else out.kept += 1; // tapped again while it was sending: the newer change waits for the next flush
        }
        return out;
      })();
      running = job;
      const clear = () => {
        if (running === job) running = null;
      };
      job.then(clear, clear);
      return job;
    },
    /** fn(queue) after every change, here or in another tab. Returns a function that stops it. */
    onChange(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };

  // another tab of this page changed the same queue
  win?.addEventListener?.('storage', (e) => {
    if (e.key !== where) return;
    read();
    for (const fn of subs) {
      try {
        fn(api);
      } catch {
        /* as above */
      }
    }
  });
  read();
  return api;
}

/** Calls fn when the signal comes back, and when the page is shown again. Returns a function that stops it. */
export function onReconnect(fn, { win = globalThis.window, doc = globalThis.document } = {}) {
  const on = () => fn();
  const vis = () => {
    if (doc?.visibilityState === 'visible') fn();
  };
  win?.addEventListener?.('online', on);
  doc?.addEventListener?.('visibilitychange', vis);
  return () => {
    win?.removeEventListener?.('online', on);
    doc?.removeEventListener?.('visibilitychange', vis);
  };
}
