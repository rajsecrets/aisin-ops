// Class now's marks and Check in, kept on this phone first (docs/build/PHONE-PLAN.md section 11, Attendance with no
// signal). One copy for the two places that take attendance: the Classes page's class sheet (sessions.client.js) and
// the Now strip's sheet on every phone page (now.sheet.js, section 13). Both use the same queue (one per signed in
// person), the same keys and the same send, so a mark made in one is the mark the other shows and sends.
//
//   whenMe()                        the signed in person from the shell, waiting for it (v2:ready); never a guess
//   classQueue(me, mock)            the queue: ui/queue.js makeQueue('classes:<uid>'); queue.owner is that uid
//   markKey / inKey / ofClass       <cohort>|<class>|<uid> for a face, <cohort>|<class>|in for Check in
//   marksOf(q, cid, sid)            the faces' marks of one class: { uid: { here, at, onTime, left } }
//   inOf(q, cid, sid)               the kept Check in of one class, or null
//   putMark(q, cid, sid, uid, m)    one face's mark (the last tap wins)
//   tapMark(m, at)                  what a tap on a face does: here at this moment, or not here again
//   putCheckIn(q, cid, sid, at)     Check in, kept (once per class)
//   makeSender({ api, queue, ... }) the one send for queue.flush: a mark waits for its class's check-in; a check-in is
//                                   sent at most once (the class is read first; see below)
//   laneOf(item)                    one lane per class, so a failed class never holds up another
import { makeQueue } from '../ui/queue.js';
import { classNowNote } from './sessions.sheet.view.js';

export const SAMPLE_NO_SIGNAL = 'aisin:sample:nosignal'; // the sample's "no signal" switch (?mock=1 only), kept for the tab

export const safe = (v) => String(v ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 90);
export const markKey = (cid, sid, uid) => `${safe(cid)}|${safe(sid)}|${safe(uid)}`;
export const inKey = (cid, sid) => `${safe(cid)}|${safe(sid)}|in`;
export const ofClass = (cid, sid) => (it) => it.data?.cohortId === cid && it.data?.sessionId === sid;
export const laneOf = (it) => `${it.data?.cohortId}|${it.data?.sessionId}`;

// Security round 5, R5-4: a live queue is named by the signed in uid only (no 'me' or email fallback, which once put
// everyone on a shared phone in one queue), every item carries that uid (by), and the send keeps, never sends, an
// item that is not the signed in person's. The sample (?mock=1) has its own 'sample' queue.
const uidOf = (me) => (typeof me?.uid === 'string' && me.uid ? me.uid : '');

/** The signed in person from the shell (window.aisinShell.me with a uid), waiting for v2:ready when it is not there yet. */
export function whenMe({ win = globalThis.window, doc = globalThis.document, timeout = 30000 } = {}) {
  const me = () => (uidOf(win?.aisinShell?.me) ? win.aisinShell.me : null);
  if (me()) return Promise.resolve(me());
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(t);
      doc?.removeEventListener?.('v2:ready', on);
    };
    const on = () => {
      if (me()) {
        done();
        resolve(me());
      }
    };
    const t = setTimeout(() => {
      done();
      reject(new Error('Sign in first.'));
    }, timeout);
    doc?.addEventListener?.('v2:ready', on);
  });
}

/** The queue's name: one per signed in person, so a shared phone never sends someone else's marks. */
export const queueName = (me, mock = false) => {
  if (!uidOf(me) && !mock) throw new TypeError('classnow: no signed in person for the queue');
  return `classes:${safe(me?.uid || 'sample')}`;
};
export const classQueue = (me, mock = false, opts = undefined) => {
  const q = makeQueue(queueName(me, mock), opts);
  q.owner = uidOf(me) || 'sample';
  return q;
};
/** true for an item this queue's person wrote (an item with no uid, or another uid, is never theirs) */
export const ownItem = (queue, it) => !!queue?.owner && it?.data?.by === queue.owner;

export function marksOf(queue, cid, sid) {
  const out = {};
  for (const it of queue?.list(ofClass(cid, sid)) || []) if (it.data.kind === 'mark' && ownItem(queue, it)) out[it.data.uid] = it.data;
  return out;
}
export const inOf = (queue, cid, sid) => {
  const it = queue?.get(inKey(cid, sid)) || null;
  return it && ownItem(queue, it) ? it : null;
};

export function putMark(queue, cid, sid, uid, m) {
  queue.put(markKey(cid, sid, uid), { kind: 'mark', cohortId: cid, sessionId: sid, uid, here: !!m.here, at: m.at ?? null, onTime: !!m.onTime, left: m.left ?? null, by: queue.owner });
}
export const tapMark = (m, at) => (m?.here ? { here: false } : { here: true, at });

/** Check in, kept on this phone first; a second press on the same class keeps the first time. True when it was new. */
export function putCheckIn(queue, cid, sid, at) {
  if (inOf(queue, cid, sid)) return false;
  queue.put(inKey(cid, sid), { kind: 'in', cohortId: cid, sessionId: sid, at, by: queue.owner });
  return true;
}

/**
 * The send for queue.flush. api: sessionDetail and teamCheckIn (admin-v2/people.client.js backendFor). zoneOf(d): the
 * zone the note's times are written in when the class has none. onHeld(r): the server holds the check-in for some
 * seconds (Undo). onConfirmed(x): a check-in is confirmed (its marks have left the queue with it). signedIn(): the uid
 * signed in at the moment of the send (the shell's); an item is sent only when it is that person's and this queue's
 * (R5-4). send.stop(): after sign out nothing more is sent from this page.
 */
export function makeSender({ api, queue, zoneOf = () => undefined, onHeld = null, onConfirmed = null, signedIn = () => queue.owner }) {
  let stopped = false;
  // confirmed: the class's marks leave with it (only the versions that went in the note; a tap made since stays)
  const confirm = (x, marks) => {
    for (const m of queue.list(ofClass(x.cohortId, x.sessionId))) {
      const sent = marks[m.data.uid];
      if (m.data.kind === 'mark' && ownItem(queue, m) && sent && sent.at === m.data.at && sent.here === m.data.here && sent.left === m.data.left && sent.onTime === m.data.onTime) queue.drop(m.key, m.seq);
    }
    onConfirmed?.(x);
    return 'done';
  };
  async function sendItem(it) {
    const x = it.data || {};
    if (x.kind !== 'in') return 'keep';
    // R5-4: only the signed in person's own check-in, from their own queue; anything else waits, never sent as them
    if (stopped || !ownItem(queue, it) || x.by !== signedIn()) return 'keep';
    if (it.info?.clash && !x.force) return 'keep'; // waits for the person: Send mine or Keep theirs
    const d = await api.sessionDetail({ cohortId: x.cohortId, sessionId: x.sessionId });
    const marks = marksOf(queue, x.cohortId, x.sessionId);
    const note = classNowNote(d, marks, d.session.groupZone || zoneOf(d));
    // Not sent twice: the check-in call takes no id chosen here, so the class is read first. This exact check-in is
    // there already (an earlier send landed but its answer was lost): confirmed. Another one is there: ask, never overwrite.
    if (d.checkIn && !x.force) {
      if (String(d.checkIn.note || '').trim() === note.trim()) return confirm(x, marks);
      const err = new Error('Someone checked in first.');
      err.info = { clash: { by: d.checkIn.by || '', at: Number(d.checkIn.at) || null } };
      throw err;
    }
    queue.tried(it.key, it.seq);
    const r = await api.teamCheckIn({ cohortId: x.cohortId, sessionId: x.sessionId, result: 'Held', note, version: d.session.version });
    if (r?.state === 'held' && typeof r.holdId === 'string') onHeld?.(r);
    return confirm(x, marks);
  }
  sendItem.stop = () => {
    stopped = true;
  };
  return sendItem;
}
