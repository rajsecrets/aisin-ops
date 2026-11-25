// node --test web/src/astro/docs/yprovider.test.mjs
// The Docs Yjs provider: two clients merge, offline keeps writing and merges on reconnect, a closed tab keeps its
// words, batches stay under the size cap (review Y2), writes keep a minimum gap (Y4), a refused write is read only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { memoryHub, memoryStore } from './mock-log.js';
import { YLogProvider } from './yprovider.js';

const fast = { debounceMs: 5, maxWaitMs: 20, minGapMs: 0, retryMs: 10 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 2000) {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await sleep(5);
  }
}
const text = (doc) => doc.getText('t').toString();

async function client(hub, opts = {}) {
  const c = hub.client(opts.net);
  const ydoc = new Y.Doc();
  const p = new YLogProvider({ ydoc, log: c.log, network: c.network, ...fast, ...opts.p });
  await p.start();
  return { c, ydoc, p };
}

test('two clients typing at the same time end up with the same text', async () => {
  const hub = memoryHub();
  const a = await client(hub);
  const b = await client(hub);
  a.ydoc.getText('t').insert(0, 'Ananya ');
  b.ydoc.getText('t').insert(0, 'Rohan ');
  for (let i = 0; i < 20; i++) {
    a.ydoc.getText('t').insert(text(a.ydoc).length, 'a');
    b.ydoc.getText('t').insert(0, 'b');
  }
  await until(() => text(a.ydoc) === text(b.ydoc) && a.p.status === 'saved' && b.p.status === 'saved');
  const t = text(a.ydoc);
  assert.match(t, /Ananya/);
  assert.match(t, /Rohan/);
  assert.equal(t.replace(/[^a]/g, '').length, 20 + 3); // the 20 typed a's, two in "Ananya", one in "Rohan"
  assert.equal(t.replace(/[^b]/g, '').length, 20);
  // a third client that opens later loads the same text from the log
  const c = await client(hub);
  assert.equal(text(c.ydoc), t);
  [a, b, c].forEach((x) => x.p.destroy());
});

test('offline: writing keeps going, nothing is sent, and it merges on reconnect', async () => {
  const hub = memoryHub();
  const a = await client(hub);
  const b = await client(hub);
  a.ydoc.getText('t').insert(0, 'shared start. ');
  await until(() => text(b.ydoc) === 'shared start. ');

  const statuses = [];
  a.p.on('status', (s) => statuses.push(s));
  a.c.setOnline(false);
  assert.equal(a.p.status, 'offline');
  const before = hub.size;
  a.ydoc.getText('t').insert(text(a.ydoc).length, 'written on the train.');
  b.ydoc.getText('t').insert(0, 'B was online. ');
  await sleep(60);
  assert.equal(a.p.status, 'offline');
  assert.ok(a.p.unsent, 'the page should warn on close while offline words are unsent');
  assert.ok(!text(b.ydoc).includes('train'), 'nothing left the offline device');
  assert.ok(hub.size > before, 'B kept saving');

  a.c.setOnline(true);
  await until(() => text(a.ydoc) === text(b.ydoc) && a.p.status === 'saved');
  assert.match(text(a.ydoc), /B was online\. /);
  assert.match(text(a.ydoc), /written on the train\./);
  assert.ok(!a.p.unsent);
  assert.ok(statuses.includes('offline') && statuses.at(-1) === 'saved');
  a.p.destroy();
  b.p.destroy();
});

test('a closed tab keeps unsent words on the device and sends them next time', async () => {
  const hub = memoryHub();
  const store = memoryStore();
  const key = 'aisin.docs.pending:d1:row:u1';
  const first = await client(hub, { p: { store, storeKey: key } });
  first.c.setOnline(false);
  first.ydoc.getText('t').insert(0, 'kept on this device');
  await sleep(20);
  assert.ok(store.getItem(key), 'pending words are in the device store');
  first.p.destroy(); // the tab closes before the network comes back
  assert.equal(hub.size, 0);

  const again = await client(hub, { p: { store, storeKey: key } });
  await until(() => again.p.status === 'saved' && hub.size === 1);
  assert.equal(text(again.ydoc), 'kept on this device');
  assert.equal(store.getItem(key), null, 'cleared once the server has it');
  const other = await client(hub);
  assert.equal(text(other.ydoc), 'kept on this device');
  again.p.destroy();
  other.p.destroy();
});

test('restoring words the server already has sends nothing twice', async () => {
  const hub = memoryHub();
  const store = memoryStore();
  const key = 'k';
  const a = await client(hub, { p: { store, storeKey: key } });
  a.ydoc.getText('t').insert(0, 'hello');
  await until(() => a.p.status === 'saved');
  // a stale copy left in the store (for example a crash between the ack and the clear)
  const doc = new Y.Doc();
  Y.applyUpdate(doc, hub.entries[0].u);
  store.setItem(key, Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'));
  a.p.destroy();
  const b = await client(hub, { p: { store, storeKey: key } });
  await sleep(40);
  assert.equal(hub.size, 1);
  assert.equal(text(b.ydoc), 'hello');
  b.p.destroy();
});

test('each stored update stays under the size cap (review Y2)', async () => {
  const hub = memoryHub();
  const maxBytes = 2048;
  const a = await client(hub, { p: { maxBytes, debounceMs: 50, maxWaitMs: 50 } });
  for (let i = 0; i < 400; i++) a.ydoc.getText('t').insert(text(a.ydoc).length, `word${i} `);
  await until(() => a.p.status === 'saved', 4000);
  assert.ok(hub.size > 1, 'split into several updates');
  for (const e of hub.entries) assert.ok(e.u.length <= maxBytes, `update of ${e.u.length} bytes`);
  const b = await client(hub);
  assert.equal(text(b.ydoc), text(a.ydoc));
  a.p.destroy();
  b.p.destroy();
});

test('one change over the cap is never sent', async () => {
  const hub = memoryHub();
  const a = await client(hub, { p: { maxBytes: 1024 } });
  a.ydoc.getText('t').insert(0, 'x'.repeat(5000));
  await until(() => a.p.status === 'tooLarge');
  assert.equal(hub.size, 0);
  a.p.destroy();
});

test('typing is batched: many keystrokes, few writes, at least minGapMs apart (review Y4)', async () => {
  const hub = memoryHub();
  const times = [];
  const a = await client(hub, { p: { debounceMs: 30, maxWaitMs: 60, minGapMs: 40 } });
  const append = a.c.log.append;
  a.c.log.append = (u) => {
    times.push(Date.now());
    return append(u);
  };
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) {
    a.ydoc.getText('t').insert(text(a.ydoc).length, 'k');
    await sleep(3);
  }
  const typing = Date.now() - t0;
  await until(() => a.p.status === 'saved');
  // at most one write per maxWaitMs of typing, plus the last one (timers on Windows tick at about 15 ms)
  assert.ok(times.length <= Math.ceil(typing / 60) + 2 && times.length < 50, `${times.length} writes for 50 keystrokes in ${typing} ms`);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 35, 'writes keep the gap');
  a.p.destroy();
});

test('a refused write turns the part read only and keeps the words', async () => {
  const hub = memoryHub();
  const a = await client(hub);
  a.c.setRefuse('permission-denied');
  a.ydoc.getText('t').insert(0, 'after the window closed');
  await until(() => a.p.status === 'readOnly');
  assert.equal(hub.size, 0);
  assert.ok(a.p.unsent);
  assert.equal(text(a.ydoc), 'after the window closed');
  a.p.destroy();
});

test('a part this person can not write never queues or sends', async () => {
  const hub = memoryHub();
  const a = await client(hub, { p: { canWrite: false } });
  a.ydoc.getText('t').insert(0, 'forged locally');
  await sleep(30);
  assert.equal(hub.size, 0);
  assert.ok(!a.p.unsent);
  a.p.destroy();
});

test('loads the server snapshot plus the updates after it', async () => {
  const base = new Y.Doc();
  base.getText('t').insert(0, 'from the snapshot. ');
  const hub = memoryHub({ state: Y.encodeStateAsUpdate(base) });
  const a = await client(hub);
  a.ydoc.getText('t').insert(text(a.ydoc).length, 'then this.');
  await until(() => a.p.status === 'saved');
  const b = await client(hub);
  assert.equal(text(b.ydoc), 'from the snapshot. then this.');
  a.p.destroy();
  b.p.destroy();
});

test("today's saving limit (review N2): the words stay here, the status says so, and it tries again later", async () => {
  const sent = [];
  let capped = true;
  const log = {
    load: async () => ({ state: null, updates: [] }),
    subscribe: () => () => {},
    append: async (u) => {
      if (capped) throw Object.assign(new Error('day cap'), { code: 'docs/day-cap' });
      sent.push(u);
      return `x${sent.length}`;
    },
  };
  const ydoc = new Y.Doc();
  const p = new YLogProvider({ ydoc, log, ...fast, dayCapRetryMs: 30 });
  await p.start();
  ydoc.getText('t').insert(0, 'notes');
  await until(() => p.status === 'dayCap');
  assert.equal(sent.length, 0);
  assert.equal(p.unsent, true);
  capped = false;
  await until(() => p.status === 'saved');
  assert.equal(sent.length, 1);
  p.destroy();
});

test('a rebuilt part (review N3): a new epoch stops sending and asks for a reload; notSavedBy names the writer', async () => {
  let watcher = null;
  const sent = [];
  const store = memoryStore();
  const log = {
    load: async () => ({ state: null, updates: [], epoch: 2 }),
    subscribe: () => () => {},
    watch: (fn) => { watcher = fn; return () => {}; },
    append: async (u) => { sent.push(u); return `x${sent.length}`; },
  };
  const ydoc = new Y.Doc();
  const p = new YLogProvider({ ydoc, log, store, storeKey: 'k', ...fast, debounceMs: 200, maxWaitMs: 400 });
  await p.start();
  watcher({ epoch: 2, full: false, pending: 0, notSavedBy: [] });
  assert.equal(p.status, 'saved');
  assert.equal(p.notSaved('m1'), false);
  ydoc.getText('t').insert(0, 'typed before the rebuild');
  watcher({ epoch: 3, full: false, pending: 1, notSavedBy: ['m1'] });
  assert.equal(p.status, 'rebuilt');
  assert.equal(p.notSaved('m1'), true);
  assert.equal(store.getItem('k'), null, 'nothing built on the old part is kept to send later');
  ydoc.getText('t').insert(0, 'more ');
  await sleep(500);
  assert.equal(sent.length, 0, 'nothing is sent after a rebuild');
  p.destroy();
});
