// The new Admin (v3), Applications on a phone, "Your ladder" (docs/build/PHONE-PLAN.md section 13): the part with no
// screen. It keeps a line, places a person, orders a step and sends, so the tests can run it without a browser.
//
//   Saves: through the existing save only (api.save, firebase-admin-db.js saveReview), with no new field:
//     a kept line   { notes }                                  the notes with the line as a quote on the first line
//     a placing     { verdict, scores, recommendation }        the existing four step verdict and its marks
//   Every save is written on this phone first, with the kit queue (ui/queue.js, as attendance), one item per
//   application, and sent when there is a signal. A verdict waits HOLD_MS before it goes, so Undo works before the
//   rules lock it. Nothing leaves the queue until the server has it.
//   Higher, About the same, Lower: only the order inside your own step, kept in this phone's storage. Never sent.
//   The other reads: asked for (api.reads) only once your verdict is sent, the blind rule (firestore.rules verdictGiven).

import * as L from './applications.ladder.js';

const safe = (v) => String(v ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120);
const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
const blankState = () => ({ v: 1, batch: null, placed: [], groups: {} });

/** The phone's own part of the ladder (the ten, the placing order, the order inside steps), in storage, never sent. */
export function ladderStore(name, storage = globalThis.localStorage) {
  const key = `aisin:ladder:v1:${safe(name)}`;
  let memory = blankState();
  const read = () => {
    try {
      const raw = storage?.getItem(key);
      if (raw) {
        const v = JSON.parse(raw);
        if (v && v.v === 1 && Array.isArray(v.placed) && v.groups && typeof v.groups === 'object') memory = { ...blankState(), ...v };
      }
    } catch {
      /* storage refused or unreadable: the last good copy */
    }
    return memory;
  };
  return {
    read,
    write(v) {
      memory = v;
      try {
        storage?.setItem(key, JSON.stringify(v));
      } catch {
        /* kept in memory until the page closes */
      }
    },
  };
}

/**
 * o: { api: { save(a, patch), reads?(a), mock }, me, apps: () => [app], queue (ui/queue.js), store (ladderStore),
 *      online: () => bool, now, later: (fn, ms) => cancel, sampleRead?(a) (the review sample only), onChange?() }
 */
export function makeLadderCore(o) {
  const { api, me, queue, store } = o;
  const now = o.now || (() => Date.now());
  const online = o.online || (() => globalThis.navigator?.onLine !== false);
  const later = o.later || ((fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  });
  const changed = () => o.onChange?.();
  const byId = (id) => o.apps().find((a) => a.id === id) || null;
  const keyOf = (a) => `rv|${safe(a.id)}`;
  const mine = (a) => (a.R ||= {})[me.uid] || null;
  const mineOrNew = (a) => ((a.R ||= {})[me.uid] ||= { scores: {}, rec: '', notes: '', name: me.name || 'You', verdict: '', conflict: false });
  let state = store.read();
  const save = () => store.write(state);
  let stopTimer = null;
  let retry = null;
  let lastError = '';

  // a patch as the screen keeps it (rec) and as the save takes it (recommendation)
  const applyPatch = (a, patch) => {
    const r = mineOrNew(a);
    if ('notes' in patch) r.notes = patch.notes;
    if ('verdict' in patch) r.verdict = patch.verdict;
    if ('scores' in patch) r.scores = { ...patch.scores };
    if ('recommendation' in patch) r.rec = patch.recommendation;
  };
  const put = (a, patch, hold) => {
    const was = queue.get(keyOf(a))?.data || null;
    const data = { appId: a.id, patch: { ...(was?.patch || {}), ...patch }, holdUntil: hold ? now() + L.HOLD_MS : was?.holdUntil || 0 };
    queue.put(keyOf(a), data);
    flushSoon();
  };

  /** Is this read waiting on the phone? */
  const pending = (a) => !!queue.get(keyOf(a));
  /** Is your verdict on this person sent (given, and not waiting on the phone)? */
  const sent = (a) => L.stepOf(mine(a)) >= 0 && !queue.get(keyOf(a))?.data?.patch?.verdict;
  const locked = (a) => sent(a) && !!mine(a)?.verdict;

  /** What a reload kept on this phone is put back on the screen, so the ladder shows it before it is sent. */
  function restore() {
    for (const it of queue.list()) {
      const a = byId(it.data?.appId);
      if (a && it.data?.patch) applyPatch(a, it.data.patch);
    }
  }

  /** Keep a sentence of the answer as your reason (line '' lets it go). Saves the notes. */
  function keep(a, line) {
    const r = mineOrNew(a);
    const notes = L.withKept(r.notes, line);
    r.notes = notes;
    put(a, { notes }, false);
    changed();
    return notes;
  }

  /** Place a person on a step: the verdict, through the queue. Returns { undo, anchor } or null when the read is locked. */
  function place(a, step) {
    if (!L.STEPS[step] || locked(a)) return null;
    const wasR = clone(mine(a));
    const wasItem = clone(queue.get(keyOf(a))?.data || null);
    const wasPlaced = [...state.placed];
    const wasGroups = clone(state.groups);
    const patch = L.patchFor(step);
    applyPatch(a, patch);
    put(a, patch, true);
    // the placing order (who you placed last on a step) and no stale order on the other steps
    state.placed = [...state.placed.filter((x) => x !== a.id), a.id];
    for (const s of Object.keys(state.groups)) if (Number(s) !== step) state.groups[s] = (state.groups[s] || []).map((g) => g.filter((x) => x !== a.id)).filter((g) => g.length);
    save();
    const on = stepIds(step);
    const anchor = L.anchorOf(on, state.placed, a.id);
    changed();
    return {
      anchor: anchor ? byId(anchor) : null,
      /** Undo, while the verdict still waits on the phone: everything as it was, nothing sent. */
      undo() {
        if (!queue.get(keyOf(a))?.data?.patch?.verdict) return false; // sent already: the verdict is locked
        if (wasR) a.R[me.uid] = wasR;
        else delete a.R[me.uid];
        const item = queue.get(keyOf(a));
        if (wasItem) queue.put(keyOf(a), wasItem);
        else if (item) queue.drop(item.key, item.seq);
        state.placed = wasPlaced;
        state.groups = wasGroups;
        save();
        changed();
        return true;
      },
    };
  }

  /** Higher, About the same or Lower than anchor, inside your own step. Only this phone's order changes; nothing is sent. */
  function order(a, anchor, cmp) {
    const step = L.stepOf(mine(a));
    if (step < 0 || L.stepOf(mine(anchor)) !== step) return false;
    state.groups[step] = L.placeWithin(state.groups[step] || [], a.id, anchor.id, cmp);
    save();
    changed();
    return true;
  }

  /** The ids on one step of your ladder in this cohort, in your own order. */
  function stepIds(step, cohort = o.cohort?.()) {
    const ids = L.stepsOf(o.apps(), me, cohort)[step].map((x) => x.id);
    return L.orderOn(ids, state.groups[step], state.placed);
  }
  const stepsNow = (cohort) => [0, 1, 2, 3].map((s) => stepIds(s, cohort).map(byId).filter(Boolean));

  // ----- the ten -----
  const placedHere = (id) => {
    const a = byId(id);
    return !!a && L.stepOf(mine(a)) >= 0;
  };
  function batch() {
    const b = state.batch;
    if (!b || !Array.isArray(b.ids)) return null;
    const ids = b.ids.filter((id) => byId(id));
    return ids.length ? { ...b, ids } : null;
  }
  /** The ten being read; a new ten from todo (your queue, ids) when there is none or the last is done. want: a person asked for by a tap. */
  function ensureBatch({ todo, done, all, want = null, fresh = false }) {
    let b = batch();
    const free = todo.filter((id) => !placedHere(id) && !mine(byId(id))?.verdict);
    if (!b || fresh || (b.ids.every(placedHere) && want)) b = L.newBatch(free, done, all);
    if (want && !b.ids.includes(want)) {
      const ids = [want, ...b.ids];
      // keep ten: the last one not read yet leaves (it comes in a later ten)
      if (ids.length > L.BATCH) {
        const k = ids.map(placedHere).lastIndexOf(false);
        ids.splice(k > 0 ? k : ids.length - 1, 1);
      }
      b = { ...b, ids };
    }
    state.batch = b;
    save();
    return b;
  }
  /** The person to read now: the one asked for, else the first of the ten not placed yet. */
  function current(want = null) {
    const b = batch();
    if (!b) return null;
    if (want && b.ids.includes(want) && !placedHere(want)) return byId(want);
    const id = b.ids.find((x) => !placedHere(x));
    return id ? byId(id) : null;
  }
  /** Later: this person goes to the end of the ten. */
  function putLater(a) {
    const b = batch();
    if (!b) return;
    state.batch = { ...b, ids: [...b.ids.filter((x) => x !== a.id), a.id] };
    save();
  }
  const inBatch = () => (batch()?.ids || []).map(byId).filter(Boolean);
  const placedInBatch = () => inBatch().filter((a) => L.stepOf(mine(a)) >= 0);

  // ----- sending -----
  async function send(it) {
    const x = it.data || {};
    const a = byId(x.appId);
    if (!a) return 'done'; // the application is gone (removed); nothing to send it to
    if ((x.holdUntil || 0) > now()) return 'keep';
    queue.tried(it.key, it.seq);
    await api.save(a, x.patch);
    if ('verdict' in (x.patch || {})) {
      // the blind rule: the other reads are asked for only now that yours is given
      try {
        if (api.reads) await api.reads(a);
        else if (o.sampleRead) o.sampleRead(a);
      } catch {
        /* the other reads come next time */
      }
    }
    return 'done';
  }
  function flushSoon() {
    stopTimer?.();
    stopTimer = null;
    flush();
  }
  /** Send what is waiting, when there is a signal; wakes again when the first held verdict may go. */
  async function flush() {
    if (!online() || !queue.size()) return changed();
    clearTimeout(retry);
    let r = null;
    lastError = '';
    try {
      r = await queue.flush(send);
    } catch {
      r = null;
    }
    const failed = queue.list((it) => it.error);
    lastError = failed[0]?.error || '';
    if (r?.failed) retry = setTimeout(flush, 20000);
    const held = queue.list((it) => (it.data?.holdUntil || 0) > now()).map((it) => it.data.holdUntil);
    if (held.length && !stopTimer) stopTimer = later(() => {
      stopTimer = null;
      flush();
    }, Math.max(50, Math.min(...held) - now() + 50));
    changed();
    return r;
  }

  /** The honest line: '' when nothing waits (or a verdict waits only for its Undo time, with a signal). */
  function stateWords() {
    const n = queue.size();
    if (!n) return '';
    if (!online()) return queue.saved ? 'No signal. Kept on this phone until it returns.' : 'No signal. Kept until this page closes.';
    if (lastError || queue.list((it) => it.error).length) return 'Not sent yet, kept on this phone. It tries again by itself.';
    if (queue.busy) return 'Sending';
    return '';
  }

  restore();
  return { keep, place, order, stepIds, stepsNow, ensureBatch, current, putLater, inBatch, placedInBatch, batch, flush, stateWords, sent, pending, locked, mine, keyOf, get state() { return state; } };
}
