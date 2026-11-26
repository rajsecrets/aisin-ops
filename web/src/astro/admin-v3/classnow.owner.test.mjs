// Security round 5, R5-4 (docs/build/NIGHT-SECURITY.md): Class now's kept attendance belongs to the signed in person.
// The live queue waits for the shell's uid (no "me" fallback), every item carries that uid, and an item that is not
// the signed in person's is kept, never sent as them. node --test web/src/astro/admin-v3/classnow.owner.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import { useEscape } from './sessions.view.js';
import * as C from './classnow.js';
import { QUEUE_PREFIX, makeQueue } from '../ui/queue.js';

useEscape(esc);
const memory = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const fakeDoc = () => {
  const on = new Map();
  return {
    addEventListener: (t, f) => on.set(t, [...(on.get(t) || []), f]),
    removeEventListener: (t, f) => on.set(t, (on.get(t) || []).filter((x) => x !== f)),
    emit: (t) => (on.get(t) || []).forEach((f) => f()),
  };
};
const detail = () => ({ now: 2000, session: { startsAt: 1000, endsAt: 9000, groupZone: 'Asia/Kolkata', version: 3 }, senders: [{ uid: 'u1', name: 'Ananya' }], checkIn: null });

test('R5-4: boot with aisinShell unset, then set to uid B: the queue name holds B', async () => {
  const win = {};
  const doc = fakeDoc();
  const waiting = C.whenMe({ win, doc, timeout: 1000 });
  win.aisinShell = { me: null }; // the frame's first stand in: no person yet
  doc.emit('v2:ready');
  win.aisinShell = { me: { uid: 'userB', name: 'B' } };
  doc.emit('v2:ready');
  const me = await waiting;
  assert.equal(me.uid, 'userB');
  const q = C.classQueue(me, false, { storage: memory() });
  assert.equal(C.queueName(me), 'classes:userB');
  assert.equal(q.owner, 'userB');
});

test('R5-4: no queue without a uid on a live page, no "me" or email fallback; the sample has its own', async () => {
  assert.throws(() => C.queueName(null), /no signed in person/);
  assert.throws(() => C.queueName({ email: 'a@example.org' }), /no signed in person/);
  assert.throws(() => C.classQueue({ uid: '' }, false, { storage: memory() }), /no signed in person/);
  assert.equal(C.queueName(null, true), 'classes:sample');
  await assert.rejects(C.whenMe({ win: {}, doc: fakeDoc(), timeout: 20 }), /Sign in first/);
  const src = readFileSync(new URL('./classnow.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /'me'\)/, 'no me fallback in the name');
});

test('R5-4: every item carries the uid; an item written by A is kept, not sent, while B is signed in', async () => {
  const storage = memory();
  const qa = C.classQueue({ uid: 'userA' }, false, { storage });
  C.putMark(qa, 'c1', 's1', 'u1', { here: true, at: 1500 });
  C.putCheckIn(qa, 'c1', 's1', 1700);
  for (const it of qa.list(() => true)) assert.equal(it.data.by, 'userA', it.key);

  // the attack: A's items in the queue B's page reads (the old shared name, or a copied store)
  const raw = storage.getItem(`${QUEUE_PREFIX}classes:userA`);
  storage.setItem(`${QUEUE_PREFIX}classes:userB`, raw);
  const qb = C.classQueue({ uid: 'userB' }, false, { storage });
  assert.equal(qb.size(), 2, 'A\'s items are in the store B reads');
  assert.deepEqual(C.marksOf(qb, 'c1', 's1'), {}, 'B\'s sheet never shows A\'s marks');
  assert.equal(C.inOf(qb, 'c1', 's1'), null, 'nor A\'s check-in');
  const sent = [];
  const api = { sessionDetail: async () => detail(), teamCheckIn: async (x) => (sent.push(x), { state: 'done' }) };
  await qb.flush(C.makeSender({ api, queue: qb, signedIn: () => 'userB' }), { lane: C.laneOf });
  assert.equal(sent.length, 0, 'never sent as B');
  assert.equal(qb.size(), 2, 'kept, not dropped');

  // A's own page, with A signed in, sends A's
  const qa2 = C.classQueue({ uid: 'userA' }, false, { storage });
  await qa2.flush(C.makeSender({ api, queue: qa2, signedIn: () => 'userA' }), { lane: C.laneOf });
  assert.equal(sent.length, 1);
  assert.equal(qa2.size(), 0);
});

test('R5-4: an item with no uid (kept before the fix), or a page whose sign in changed, is kept, not sent', async () => {
  const storage = memory();
  const legacy = makeQueue('classes:userA', { storage });
  legacy.put(C.inKey('c1', 's1'), { kind: 'in', cohortId: 'c1', sessionId: 's1', at: 1700 });
  const q = C.classQueue({ uid: 'userA' }, false, { storage });
  const api = { sessionDetail: async () => detail(), teamCheckIn: async () => assert.fail('must not send') };
  await q.flush(C.makeSender({ api, queue: q, signedIn: () => 'userA' }), { lane: C.laneOf });
  assert.equal(q.size(), 1);
  // the queue is A's but B is signed in now (another tab signed in as B)
  const q2 = C.classQueue({ uid: 'userA' }, false, { storage: memory() });
  C.putCheckIn(q2, 'c1', 's1', 1700);
  await q2.flush(C.makeSender({ api, queue: q2, signedIn: () => 'userB' }), { lane: C.laneOf });
  assert.equal(q2.size(), 1);
  // after sign out the page sends nothing more
  const send = C.makeSender({ api, queue: q2, signedIn: () => 'userA' });
  send.stop();
  await q2.flush(send, { lane: C.laneOf });
  assert.equal(q2.size(), 1);
});

test('R5-4: the pages wait for the uid on the live path, stop on sign out, and sign out drops the old shared queue', () => {
  for (const f of ['./sessions.client.js', './now.sheet.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.match(src, /const me = review\.mock \? window\.aisinShell\?\.me : await C\.whenMe\(\);/, f);
    assert.match(src, /signedIn: \(\) => window\.aisinShell\?\.me\?\.uid \|\| ''/, f);
    assert.match(src, /addEventListener\('v2:signout', \(\) => sendItem\.stop\(\)/, f);
  }
  const auth = readFileSync(new URL('../../../../firebase/firebase-auth.js', import.meta.url), 'utf8');
  assert.match(auth, /localStorage\.removeItem\('aisin:queue:v1:classes:me'\)/);
});
