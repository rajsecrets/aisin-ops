// Class now's shared marks and Check in (classnow.js): the same keys, queue and send for the Classes page and the Now
// strip's sheet (PHONE-PLAN.md sections 10 and 13).
//   node --test src/astro/admin-v3/classnow.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import { useEscape } from './sessions.view.js';
import * as C from './classnow.js';

useEscape(esc);
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const detail = (checkIn = null) => ({
  now: 2000,
  session: { startsAt: 1000, endsAt: 9000, groupZone: 'Asia/Kolkata', version: 3 },
  senders: [{ uid: 'u1', name: 'Ananya' }, { uid: 'u2', name: 'Rohan' }],
  checkIn,
});

test('one queue per person, the same keys as before', () => {
  assert.equal(C.queueName({ uid: 'abc' }), 'classes:abc');
  assert.equal(C.queueName(null, true), 'classes:sample');
  assert.equal(C.markKey('c 1', 's/1', 'u1'), 'c_1|s_1|u1');
  assert.equal(C.inKey('c1', 's1'), 'c1|s1|in');
});

test('a tap marks here, a second tap takes it back; Check in is kept once', () => {
  const q = C.classQueue({ uid: 'me' }, false, { storage: memory() });
  C.putMark(q, 'c1', 's1', 'u1', C.tapMark(null, 1500));
  assert.deepEqual(Object.keys(C.marksOf(q, 'c1', 's1')), ['u1']);
  assert.equal(C.marksOf(q, 'c1', 's1').u1.here, true);
  C.putMark(q, 'c1', 's1', 'u1', C.tapMark(C.marksOf(q, 'c1', 's1').u1, 1600));
  assert.equal(C.marksOf(q, 'c1', 's1').u1.here, false);
  assert.equal(C.putCheckIn(q, 'c1', 's1', 1700), true);
  assert.equal(C.putCheckIn(q, 'c1', 's1', 1800), false, 'a second press keeps the first time');
  assert.equal(C.inOf(q, 'c1', 's1').data.at, 1700);
});

test('the send: marks wait; Check in reads the class first, sends once with the note, and takes its marks with it', async () => {
  const q = C.classQueue({ uid: 'me' }, false, { storage: memory() });
  const sent = [];
  const api = { sessionDetail: async () => detail(sent[0] ? { note: sent[0].note } : null), teamCheckIn: async (x) => (sent.push(x), { state: 'done' }) };
  let confirmed = 0;
  const send = C.makeSender({ api, queue: q, onConfirmed: () => (confirmed += 1) });
  C.putMark(q, 'c1', 's1', 'u1', { here: true, at: 1500 });
  C.putCheckIn(q, 'c1', 's1', 1700);
  await q.flush(send, { lane: C.laneOf });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].result, 'Held');
  assert.match(sent[0].note, /Here: 1 of 2/);
  assert.equal(q.size(), 0, 'the check-in and its mark left the queue');
  assert.equal(confirmed, 1);
  // the same check-in kept again (its answer was lost): confirmed, not sent twice
  C.putCheckIn(q, 'c1', 's1', 1700);
  C.putMark(q, 'c1', 's1', 'u1', { here: true, at: 1500 });
  await q.flush(send, { lane: C.laneOf });
  assert.equal(sent.length, 1, 'never sent twice');
});

test('someone else checked in first: nothing is overwritten, the item stays with the clash', async () => {
  const q = C.classQueue({ uid: 'me' }, false, { storage: memory() });
  const api = { sessionDetail: async () => detail({ note: 'Other words', by: 'Nisha', at: 1900 }), teamCheckIn: async () => assert.fail('must not send') };
  C.putCheckIn(q, 'c1', 's1', 1700);
  await q.flush(C.makeSender({ api, queue: q }), { lane: C.laneOf }).catch(() => {});
  assert.equal(q.size(), 1);
});
