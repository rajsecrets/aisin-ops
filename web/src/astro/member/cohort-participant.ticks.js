// Participant Today A: the ticks she makes on "Before Wednesday" (readings and her row), saved in the background on her
// own member record (members/{cohortId}_{uid}.readingsDone, tick id -> true; firebase/firestore.rules readingsDoneOk).
//
//   tickQueue({ send, store, delays, timer })   the save queue. set(id, done) shows at once (the caller draws it) and
//     is kept in `store` (this browser) until saved; send(changes) is one write of the changed ids. A failure keeps the
//     ticks and tries again after delays (2, 5, 15, 30 s, then every 60 s), and at once on retry() (back online).
//     overlay(saved) is the saved map with the unsaved ticks on top, for the next draw.
//   firestoreTicks({ db, fs, memberId })        send() over the Firestore web SDK module `fs` (passed in, so this file
//     never imports Firebase): readingsDone.<id> true, or deleted on an untick, and updatedAt the server time.
//   localStore(key)                             a store over localStorage that never throws (private mode, blocked)

export const RETRY_DELAYS = Object.freeze([2000, 5000, 15000, 30000, 60000]);
const TICK = /^c([1-9]|1[0-9]|20)(r([1-9]|1[0-9]|20)|row)$/; // V2_PATTERNS.READING_TICK

/** A store over localStorage under one key; reads and writes never throw. */
export function localStore(key, ls = globalThis.localStorage) {
  return {
    read() {
      try {
        const v = JSON.parse(ls?.getItem(key) || '{}');
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
      } catch {
        return {};
      }
    },
    write(map) {
      try {
        if (Object.keys(map).length) ls?.setItem(key, JSON.stringify(map));
        else ls?.removeItem(key);
      } catch {
        /* the ticks stay for this visit */
      }
    },
  };
}

/** A store that lives only as long as the page (the sample). */
export const memoryStore = () => {
  let m = {};
  return { read: () => ({ ...m }), write: (x) => (m = { ...x }) };
};

export function tickQueue({ send, store = memoryStore(), delays = RETRY_DELAYS, timer = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) }, onChange } = {}) {
  // id -> the wanted state (true ticked, false unticked), until a send of that state succeeds
  const pending = new Map(Object.entries(store.read()).filter(([id, v]) => TICK.test(id) && typeof v === 'boolean'));
  let busy = false;
  let failures = 0;
  let wait = null;
  const save = () => store.write(Object.fromEntries(pending));
  const state = () => ({ unsaved: pending.size, failures, busy });

  function schedule(ms) {
    if (wait != null) timer.clear(wait);
    wait = timer.set(() => {
      wait = null;
      flush();
    }, ms);
  }

  async function flush() {
    if (busy || !pending.size) return;
    busy = true;
    const batch = new Map(pending);
    let ok = false;
    try {
      await send(Object.fromEntries(batch));
      ok = true;
    } catch {
      ok = false;
    }
    busy = false;
    if (ok) {
      failures = 0;
      // a tick changed again while the write was out stays pending, with its new state
      for (const [id, v] of batch) if (pending.get(id) === v) pending.delete(id);
      save();
      if (pending.size) schedule(0);
    } else {
      failures += 1;
      schedule(delays[Math.min(failures - 1, delays.length - 1)]);
    }
    onChange?.(state());
  }

  return {
    set(id, done) {
      if (!TICK.test(id)) return;
      pending.set(id, !!done);
      save();
      onChange?.(state());
      if (!busy) schedule(0);
    },
    overlay(saved) {
      const out = {};
      for (const [id, v] of Object.entries(saved && typeof saved === 'object' ? saved : {})) if (v === true && TICK.test(id)) out[id] = true;
      for (const [id, v] of pending) {
        if (v) out[id] = true;
        else delete out[id];
      }
      return out;
    },
    retry() {
      if (pending.size && !busy) schedule(0);
    },
    flush,
    state,
  };
}

/** send() for the live page: one update of the changed ticks on her own record. */
export function firestoreTicks({ db, fs, memberId }) {
  const { doc, updateDoc, deleteField, serverTimestamp } = fs;
  return async (changes) => {
    if (!memberId) throw new Error('no-member');
    const data = { updatedAt: serverTimestamp() };
    for (const [id, v] of Object.entries(changes)) if (TICK.test(id)) data[`readingsDone.${id}`] = v ? true : deleteField();
    await updateDoc(doc(db, 'members', memberId), data);
  };
}
