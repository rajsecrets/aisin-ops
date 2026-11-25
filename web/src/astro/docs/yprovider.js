// AISIN Docs: a small Yjs provider that syncs ONE part of a doc (the main part, one member's row, or the private
// facilitator block) through an append only update log. No sync server: the log is Firestore in the browser
// (firestore-log.js) and an in-memory log in tests and in ?mock=1 (mock-log.js).
//
// One Y.Doc per part (security review Y1): the rules can not read Yjs bytes, so a part's guarantees (who may write,
// who may read) hold only because each part has its own log path. This provider never knows about other parts.
//
// The log interface (all async, all owned by the caller):
//   log.load()                  -> { state?: Uint8Array, updates: [{ id, u: Uint8Array }] }   server snapshot + tail
//   log.subscribe(onAdd, onErr) -> unsubscribe        onAdd([{ id, u }]) for updates written by anyone, any order
//   log.append(u)               -> Promise<id>        resolves when the server has the update; rejects { code }
// The network interface: { online(): boolean, onChange(fn): unsubscribe }.
//
// Writing: local changes are batched (a pause of debounceMs, at most maxWaitMs while typing, never closer than
// minGapMs apart: review Y4) and merged with Y.mergeUpdates up to maxBytes per stored update (review Y2: 32 KB for
// rows and the private block). A single change over maxBytes is never sent: the status becomes 'tooLarge' and the
// editor's paste cap is what keeps this from happening.
// Offline: nothing is lost. Pending changes stay in memory and in the device store (localStorage) under storeKey,
// so a reload or a closed tab keeps them; on reconnect they are sent and Yjs merges them with everyone else's.
//
// Status words: 'loading', 'saving', 'saved', 'offline', 'readOnly' (the server refused: no write access),
// 'tooLarge', 'error', 'dayCap' (today's saving limit in this doc, review N2: kept here, tried again every
// dayCapRetryMs), 'rebuilt' (the server tidied the part to make room, review N3: nothing more is sent; reload).
// The part document (log.watch, optional) tells the page about the part: { epoch, full, pending, notSavedBy }.

import * as Y from 'yjs';

const toB64 = (u) => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

export const DEFAULTS = Object.freeze({ maxBytes: 32768, debounceMs: 800, maxWaitMs: 3000, minGapMs: 250, retryMs: 4000, slowMs: 8000, dayCapRetryMs: 600000 });

export class YLogProvider {
  constructor({ ydoc, log, network, store = null, storeKey = '', canWrite = true, timers = globalThis, ...opts }) {
    this.ydoc = ydoc;
    this.log = log;
    this.network = network || { online: () => true, onChange: () => () => {} };
    this.store = store;
    this.storeKey = storeKey;
    this.canWrite = canWrite;
    this.t = timers;
    this.o = { ...DEFAULTS, ...opts };
    this.pending = []; // Uint8Array updates not yet acknowledged by the server, oldest first
    this.inflight = null;
    this.seen = new Set();
    this.applied = 0; // updates seen since the part loaded (the page asks the server to compact at 200)
    this.typed = false; // this person wrote here since the last compaction call
    this.status = 'loading';
    this.listeners = new Map();
    this.timer = null;
    this.firstPendingAt = 0;
    this.lastSentAt = -Infinity;
    this.destroyed = false;
    this.unsub = null;
    this.onLocal = (u, origin) => {
      if (origin === this || this.destroyed) return;
      if (!this.canWrite) return; // a read only part never queues (the editor is not editable either)
      if (this.rebuilt) return; // the part was rebuilt: nothing typed now can join it (the page says reload)
      this.pending.push(u);
      if (!this.firstPendingAt) this.firstPendingAt = this.now();
      this.persist();
      this.setStatus(this.network.online() ? 'saving' : 'offline');
      this.schedule();
    };
    this.onNet = () => {
      if (this.destroyed) return;
      if (this.network.online()) {
        this.setStatus(this.pending.length || this.inflight ? 'saving' : 'saved');
        this.schedule(0);
      } else this.setStatus('offline');
    };
  }

  now() {
    return typeof this.t.now === 'function' ? this.t.now() : Date.now();
  }

  on(ev, fn) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev).add(fn);
    return () => this.listeners.get(ev)?.delete(fn);
  }

  emit(ev, v) {
    for (const fn of this.listeners.get(ev) || []) fn(v);
  }

  setStatus(s) {
    if (this.status === s) return;
    this.status = s;
    this.emit('status', s);
  }

  /** True while something typed here has not reached the server (the page warns on close only then). */
  get unsent() {
    return this.pending.length > 0 || !!this.inflight;
  }

  async start() {
    const { state, updates, epoch } = await this.log.load();
    if (this.destroyed) return;
    this.epoch = epoch || 0;
    Y.transact(this.ydoc, () => {
      if (state?.length) Y.applyUpdate(this.ydoc, state, this);
      for (const { id, u } of updates || []) {
        this.seen.add(id);
        Y.applyUpdate(this.ydoc, u, this);
      }
    }, this);
    this.applied = (updates || []).length;
    this.ydoc.on('update', this.onLocal);
    // words written on this device that never reached the server (a closed tab, a reload while offline)
    const kept = this.restore();
    if (kept && this.canWrite) Y.applyUpdate(this.ydoc, kept, 'restore'); // fires onLocal only for what is new
    this.unsub = this.log.subscribe(
      (list) => this.receive(list),
      (e) => this.emit('error', e),
    );
    this.offNet = this.network.onChange(this.onNet);
    this.unwatch = this.log.watch?.((info) => this.partInfo(info));
    this.setStatus(!this.network.online() ? 'offline' : this.pending.length ? 'saving' : 'saved');
    this.emit('synced', true);
    if (this.pending.length) this.schedule(0);
  }

  /** The part document changed (review N3): a new epoch means the server rebuilt the part. */
  partInfo(info) {
    if (this.destroyed || !info) return;
    this.part = info;
    if ((info.epoch || 0) !== this.epoch && !this.rebuilt) {
      this.rebuilt = true;
      this.t.clearTimeout(this.timer);
      try {
        this.store?.removeItem(this.storeKey); // built on the old part, it could never join the new one
      } catch {
        // a blocked store
      }
      this.setStatus('rebuilt');
    }
    this.emit('part', info);
  }

  /** True when the server holds updates of mine it could not save (review N3). */
  notSaved(uid) {
    return !!uid && Array.isArray(this.part?.notSavedBy) && this.part.notSavedBy.includes(uid);
  }

  receive(list) {
    if (this.destroyed) return;
    const fresh = list.filter((x) => !this.seen.has(x.id));
    if (!fresh.length) return;
    Y.transact(this.ydoc, () => {
      for (const { id, u } of fresh) {
        this.seen.add(id);
        Y.applyUpdate(this.ydoc, u, this);
      }
    }, this);
    this.applied += fresh.length;
    this.emit('remote', fresh.length);
  }

  schedule(delay) {
    if (this.destroyed || !this.canWrite) return;
    this.t.clearTimeout(this.timer);
    let wait = delay ?? this.o.debounceMs;
    if (delay == null && this.firstPendingAt) wait = Math.min(wait, Math.max(0, this.firstPendingAt + this.o.maxWaitMs - this.now()));
    wait = Math.max(wait, this.lastSentAt + this.o.minGapMs - this.now());
    this.timer = this.t.setTimeout(() => this.flush(), Math.max(0, wait));
  }

  /** The next batch: consecutive pending updates merged while the result stays within maxBytes. */
  nextBatch() {
    let n = 0;
    let merged = null;
    for (let i = 0; i < this.pending.length; i++) {
      const next = i === 0 ? this.pending[0] : Y.mergeUpdates([merged, this.pending[i]]);
      if (next.length > this.o.maxBytes) break;
      merged = next;
      n = i + 1;
    }
    return { n, merged };
  }

  async flush() {
    if (this.destroyed || this.rebuilt || this.inflight || !this.pending.length) return;
    if (!this.network.online()) return this.setStatus('offline');
    const { n, merged } = this.nextBatch();
    if (!n) return this.setStatus('tooLarge');
    this.inflight = merged;
    this.lastSentAt = this.now();
    this.setStatus('saving');
    // the Firestore SDK holds a write while it can not reach the server: after slowMs say so (Offline, kept here)
    const slow = this.t.setTimeout(() => this.inflight === merged && this.setStatus('offline'), this.o.slowMs);
    try {
      const id = await this.log.append(merged);
      this.t.clearTimeout(slow);
      this.denied = 0;
      if (id) this.seen.add(id);
      this.applied += 1;
      this.typed = true;
      this.pending.splice(0, n);
      this.firstPendingAt = this.pending.length ? this.now() : 0;
      this.persist();
    } catch (e) {
      this.t.clearTimeout(slow);
      this.inflight = null;
      const code = String(e?.code || '').replace(/^firestore\//, '');
      if (code === 'docs/day-cap') {
        this.setStatus('dayCap');
        this.t.clearTimeout(this.timer);
        this.timer = this.t.setTimeout(() => this.flush(), this.o.dayCapRetryMs);
        return;
      }
      // one retry first: a batch that reached the server too soon after the last one is refused by the rate rule too
      this.denied = code === 'permission-denied' ? (this.denied || 0) + 1 : 0;
      if (this.denied > 1) return this.setStatus('readOnly');
      if (this.denied === 1) {
        this.t.clearTimeout(this.timer);
        this.timer = this.t.setTimeout(() => this.flush(), this.o.retryMs);
        return;
      }
      if (code === 'invalid-argument' || code === 'out-of-range') return this.setStatus('tooLarge');
      this.setStatus(this.network.online() ? 'error' : 'offline');
      this.t.clearTimeout(this.timer);
      this.timer = this.t.setTimeout(() => this.flush(), this.o.retryMs);
      return;
    }
    this.inflight = null;
    if (this.destroyed) return;
    if (this.pending.length) this.schedule(0);
    else this.setStatus(this.network.online() ? 'saved' : 'offline');
  }

  persist() {
    if (!this.store || !this.storeKey || this.rebuilt) return;
    try {
      if (this.pending.length) this.store.setItem(this.storeKey, toB64(Y.mergeUpdates(this.pending)));
      else this.store.removeItem(this.storeKey);
    } catch {
      // a full or blocked store: the words stay in memory while the tab is open
    }
  }

  restore() {
    if (!this.store || !this.storeKey) return null;
    try {
      const b = this.store.getItem(this.storeKey);
      return b ? fromB64(b) : null;
    } catch {
      return null;
    }
  }

  destroy() {
    this.destroyed = true;
    this.t.clearTimeout(this.timer);
    this.ydoc.off('update', this.onLocal);
    this.unsub?.();
    this.unwatch?.();
    this.offNet?.();
    this.listeners.clear();
  }
}

/** The browser's network signal. */
export function browserNetwork(win = globalThis) {
  return {
    online: () => win.navigator?.onLine !== false,
    onChange(fn) {
      win.addEventListener('online', fn);
      win.addEventListener('offline', fn);
      return () => {
        win.removeEventListener('online', fn);
        win.removeEventListener('offline', fn);
      };
    },
  };
}
