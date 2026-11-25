// The feedback form's offline side (task T23; LOGIC 5.7 G-A3, section 6 case 26, participant review G4). Pure: the
// storage (localStorage or a fake with getItem, setItem, removeItem) and the clock are passed in, so node --test
// covers it.
//
//   measureOffset({ sentAt, receivedAt, serverNow })   the device clock offset from one server reply: server time
//                         minus the device time at the middle of the round trip, measured at receivedAt
//   createQueue(storage, now)
//     .saveClock(m) .clock()            the last measured offset (kept on the device for G-A3)
//     .saveDraft(id, d) .draft(id) .clearDraft(id)     what the person has typed, so a reload keeps it
//     .enqueue(id, { answers, private, clientId })     an answer that could not be sent: stamped with the device time
//                         it was written and the last offset, so the server can tell whether it was written before
//                         the close (the device clock alone is never trusted)
//     .items() .get(id) .remove(id)
//   flush(queue, send)    sends every queued answer once; keeps the ones that still can not reach the server, drops
//                         the ones the server refused (with the reason), returns { sent, kept, refused }
//   isOffline(error)      true for "no network" errors, false for a refusal from the server
//
// Only this person's own words are kept, and only until the server confirms; the private note is kept too, since
// it is part of the answer, and removed with it.

export const QUEUE_KEY = 'aisin.feedback.queue.v1';
export const CLOCK_KEY = 'aisin.clock.v1';
export const DRAFT_PREFIX = 'aisin.feedback.draft.v1.';
// a queued answer older than this is dropped unsent: the server would refuse it anyway (window + 48 h grace at most)
export const QUEUE_MAX_AGE = 4 * 24 * 3600 * 1000;

const read = (storage, key, fallback) => {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};
const write = (storage, key, value) => {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};
const drop = (storage, key) => {
  try {
    storage.removeItem(key);
  } catch {
    /* storage blocked: nothing to remove */
  }
};

export function measureOffset({ sentAt, receivedAt, serverNow }) {
  if (![sentAt, receivedAt, serverNow].every((x) => typeof x === 'number' && Number.isFinite(x)) || receivedAt < sentAt) return null;
  return { offsetMs: Math.round(serverNow - (sentAt + receivedAt) / 2), measuredAt: receivedAt };
}

export function createQueue(storage, now = () => Date.now()) {
  const all = () => {
    const q = read(storage, QUEUE_KEY, {});
    return q && typeof q === 'object' && !Array.isArray(q) ? q : {};
  };
  return {
    saveClock: (m) => (m ? write(storage, CLOCK_KEY, m) : false),
    clock: () => {
      const c = read(storage, CLOCK_KEY, null);
      return c && Number.isFinite(c.offsetMs) && Number.isFinite(c.measuredAt) ? c : null;
    },
    saveDraft: (id, d) => write(storage, DRAFT_PREFIX + id, { ...d, at: now() }),
    draft: (id) => read(storage, DRAFT_PREFIX + id, null),
    clearDraft: (id) => drop(storage, DRAFT_PREFIX + id),
    enqueue(id, { answers, private: priv = '', clientId }) {
      const c = this.clock();
      const item = { sessionId: id, answers, private: priv, clientId, writtenAt: now() };
      // without a measured offset the server can not place the time: it is still sent, and counts only while open
      if (c) Object.assign(item, { offsetMs: c.offsetMs, offsetMeasuredAt: c.measuredAt });
      const q = all();
      q[id] = item;
      return write(storage, QUEUE_KEY, q) ? item : null;
    },
    items() {
      const t = now();
      return Object.values(all()).filter((x) => x && typeof x.sessionId === 'string' && t - x.writtenAt < QUEUE_MAX_AGE);
    },
    get: (id) => all()[id] || null,
    remove(id) {
      const q = all();
      delete q[id];
      if (Object.keys(q).length) write(storage, QUEUE_KEY, q);
      else drop(storage, QUEUE_KEY);
    },
  };
}

// The request a queued item becomes
export function requestOf(item) {
  const req = { sessionId: item.sessionId, answers: item.answers, private: item.private || '', clientId: item.clientId };
  if (Number.isFinite(item.offsetMs)) req.queued = { writtenAt: item.writtenAt, offsetMs: item.offsetMs, offsetMeasuredAt: item.offsetMeasuredAt };
  return req;
}

export function isOffline(e) {
  const code = String(e?.code || '').replace(/^functions\//, '');
  return e?.offline === true || code === 'unavailable' || code === 'deadline-exceeded' || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

export async function flush(queue, send) {
  const out = { sent: [], kept: [], refused: [] };
  for (const item of queue.items()) {
    try {
      const r = await send(requestOf(item));
      queue.remove(item.sessionId);
      queue.clearDraft(item.sessionId);
      out.sent.push({ sessionId: item.sessionId, result: r });
    } catch (e) {
      if (isOffline(e)) out.kept.push(item.sessionId);
      else {
        queue.remove(item.sessionId);
        out.refused.push({ sessionId: item.sessionId, code: String(e?.details?.code || e?.code || ''), message: e?.message || '' });
      }
    }
  }
  return out;
}
