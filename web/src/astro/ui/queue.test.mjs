// The device queue (ui/queue.js): written before any network call, replayed in order, never sent twice, kept across a
// reload, cleared only when the server confirms, and honest when the browser will not keep it.
//   node --test web/src/astro/ui/queue.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { QUEUE_PREFIX, makeQueue, onReconnect } from './queue.js';

const store = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('a change is written to storage at once, before anything is sent', () => {
  const s = store();
  const q = makeQueue('t', { storage: s, win: null });
  q.put('c|s|u1', { here: true });
  const kept = JSON.parse(s.m.get(`${QUEUE_PREFIX}t`));
  assert.equal(kept.items.length, 1);
  assert.deepEqual(kept.items[0].data, { here: true });
  assert.equal(q.saved, true);
});

test('replay goes in the order the changes were made; the same key again moves to the end and replaces the older one', async () => {
  const q = makeQueue('t', { storage: store(), win: null });
  q.put('a', 1);
  q.put('b', 2);
  q.put('c', 3);
  q.put('a', 4); // tapped again: one item, the newest, last
  assert.equal(q.size(), 3);
  const seen = [];
  const r = await q.flush(async (it) => void seen.push([it.key, it.data]));
  assert.deepEqual(seen, [['b', 2], ['c', 3], ['a', 4]]);
  assert.deepEqual(r, { sent: 3, kept: 0, failed: 0 });
  assert.equal(q.size(), 0);
});

test('no double count: two flushes at once send each item once; a tap during the send stays for the next flush', async () => {
  const q = makeQueue('t', { storage: store(), win: null });
  q.put('a', 1);
  q.put('b', 2);
  const sent = [];
  let release;
  const gate = new Promise((r) => (release = r));
  const send = async (it) => {
    sent.push(it.key);
    if (it.key === 'a' && it.data === 1) {
      await gate;
      q.put('a', 9); // a newer tap on the same face while the old one was on its way
    }
  };
  const one = q.flush(send);
  const two = q.flush(send); // the online event and the page load fire together
  release();
  await Promise.all([one, two]);
  assert.deepEqual(sent.filter((k) => k === 'b').length, 1, 'b went once');
  // the first flush sent a (1); the second sent the newer a (9) once
  assert.deepEqual(sent, ['a', 'b', 'a']);
  assert.equal(q.size(), 0);
});

test('the queue survives a reload: a new page over the same storage finds every item and its order', () => {
  const s = store();
  const q1 = makeQueue('t', { storage: s, win: null });
  q1.put('x', { n: 1 });
  q1.put('y', { n: 2 });
  const q2 = makeQueue('t', { storage: s, win: null }); // the page loaded again
  assert.deepEqual(q2.list().map((it) => it.key), ['x', 'y']);
  const z = q2.put('z', { n: 3 });
  assert.ok(z.seq > q2.get('y').seq, 'the order goes on from where it was');
  assert.equal(makeQueue('other', { storage: s, win: null }).size(), 0, 'another name is another queue');
});

test('cleared only on confirm: a failed send keeps the item with its words and stops its own lane only', async () => {
  const q = makeQueue('t', { storage: store(), win: null });
  q.put('s1|in', 'check in 1');
  q.put('s1|late', 'after it');
  q.put('s2|in', 'another class');
  const sent = [];
  const r = await q.flush(
    async (it) => {
      if (it.key === 's1|in') throw new Error('No signal');
      sent.push(it.key);
    },
    { lane: (it) => it.key.split('|')[0] },
  );
  assert.deepEqual(r, { sent: 1, kept: 1, failed: 1 });
  assert.deepEqual(sent, ['s2|in'], 'the other class still went');
  assert.deepEqual(q.list().map((it) => it.key), ['s1|in', 's1|late']);
  assert.equal(q.get('s1|in').error, 'No signal');
  assert.equal(q.get('s1|in').tries, 1);
  // 'keep' leaves it without an error
  const k = await q.flush(async () => 'keep');
  assert.deepEqual(k, { sent: 0, kept: 2, failed: 0 });
  // drop needs the version that was sent
  const it = q.get('s1|late');
  assert.equal(q.drop('s1|late', it.seq + 1), false);
  assert.equal(q.drop('s1|late', it.seq), true);
});

test('storage the browser refuses: the queue still works in memory and says it is not saved', async () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
  const q = makeQueue('t', { storage: bad, win: null });
  q.put('a', 1);
  assert.equal(q.saved, false);
  assert.equal(q.size(), 1);
  const full = store();
  full.setItem = () => {
    throw new Error('QuotaExceeded');
  };
  const q2 = makeQueue('t', { storage: full, win: null });
  q2.put('a', 1);
  assert.equal(q2.saved, false, 'a full disk is said too');
  assert.equal(q2.size(), 1);
});

test('onChange tells the page; a bad key is refused; tried counts the attempt without moving the item', () => {
  const q = makeQueue('t', { storage: store(), win: null });
  let n = 0;
  const off = q.onChange(() => (n += 1));
  const it = q.put('a', 1);
  assert.equal(n, 1);
  assert.equal(q.tried('a', it.seq), true);
  assert.equal(q.get('a').tries, 1);
  assert.equal(q.get('a').seq, it.seq);
  off();
  q.put('b', 2);
  assert.equal(n, 2);
  assert.throws(() => q.put('<script>', 1), /bad key/);
});

test('onReconnect fires on the online event and when the page is shown again', () => {
  const on = {};
  const win = { addEventListener: (k, f) => (on[k] = f), removeEventListener: (k) => delete on[k] };
  const doc = { visibilityState: 'hidden', addEventListener: (k, f) => (on[k] = f), removeEventListener: (k) => delete on[k] };
  let n = 0;
  const off = onReconnect(() => (n += 1), { win, doc });
  on.online();
  on.visibilitychange();
  doc.visibilityState = 'visible';
  on.visibilitychange();
  assert.equal(n, 2);
  off();
  assert.deepEqual(Object.keys(on), []);
});
