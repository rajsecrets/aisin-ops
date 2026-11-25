// The Docs Yjs provider on the Firestore emulator with the real rules (firebase/firestore.rules, AISIN DOCS block).
// Emulator only (demo-aisin). Run from firebase/:
//   npx --yes firebase-tools@15.34.0 emulators:exec --only firestore,auth --project demo-aisin "node --test ../web/src/astro/docs/part-log.emulator.test.mjs"
// Uses the rules test kit already installed in firebase/test (no new dependency).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { makeGate, makePartLog } from './part-log.js';
import { YLogProvider } from './yprovider.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
// one copy of the Firebase SDK for the test kit and the part log (both loaded from firebase/test)
const kit = createRequire(`${ROOT}firebase/test/package.json`);
const { initializeTestEnvironment } = kit('@firebase/rules-unit-testing');
const F = kit('firebase/firestore');

const PROJECT = 'demo-aisin';
const DAY = 86400e3;
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(`${ROOT}firebase/firestore.rules`, 'utf8') } });
});
after(async () => env?.cleanup());
// the emulator can answer 500 to a clear while it closes a listen stream from the test before (the part document
// watch, review N3): wait a moment and clear again
beforeEach(async () => {
  try {
    await env.clearFirestore();
  } catch {
    await new Promise((r) => setTimeout(r, 500));
    await env.clearFirestore();
  }
});

const ts = (ms) => F.Timestamp.fromMillis(ms);
const D = 's_se1';
const part = (o = {}) => ({ state: null, upTo: null, stateAt: null, text: '', pending: 0, ...o });
async function seed(over = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (p, d) => F.setDoc(F.doc(db, p), d);
    await put('cohorts/c1', { name: 'Cohort 2' });
    await put('groups/g1', { cohortId: 'c1', facilitatorUids: ['fac'], memberUids: ['m1', 'm2'] });
    await put('sessions/se1', { cohortId: 'c1', groupId: 'g1', substituteUids: [] });
    await put(`docs/${D}`, {
      kind: 'session', title: 'Week 1', cohortId: 'c1', trackId: 't1', groupId: 'g1', sessionId: 'se1', week: 1, sessionStartsAt: ts(Date.now()),
      templateId: null, people: { fac: { name: 'Rahul', initials: 'R', role: 'facilitator' }, m1: { name: 'Ananya', initials: 'A', role: 'member' }, m2: { name: 'Rohan', initials: 'R', role: 'member' } },
      memberRole: 'edit', membersFrom: null, membersEditUntil: ts(Date.now() + 7 * DAY), access: {}, shareUids: [], links: {}, accessOpen: true,
      trashed: false, trashedAt: null, trashedBy: null, createdBy: 'boss', createdAt: ts(Date.now()), updatedAt: ts(Date.now()), version: 1, ...(over.doc || {}),
    });
    await put(`docs/${D}/parts/main`, part(over.main));
    for (const u of ['fac', 'm1', 'm2']) await put(`docs/${D}/rows/${u}`, part({ uid: u }));
    await put(`docPrivate/${D}`, part({ kind: 'session', cohortId: 'c1', groupId: 'g1', sessionId: 'se1' }));
  });
}

const dbOf = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await sleep(25);
  }
}
const text = (d) => d.getText('t').toString();
const fast = { debounceMs: 30, maxWaitMs: 100, minGapMs: 0, retryMs: 300 };

function open(uid, partName, rowUid, { db = dbOf(uid), gate = makeGate(), network, ...opts } = {}) {
  const ydoc = new Y.Doc();
  const log = makePartLog({ F, db, uid, docId: D, part: partName, rowUid, gate });
  const p = new YLogProvider({ ydoc, log, network, ...fast, ...opts });
  return { ydoc, p, db, gate, start: () => p.start() };
}
async function stored(path) {
  let n = 0;
  await env.withSecurityRulesDisabled(async (ctx) => {
    n = (await F.getDocs(F.collection(ctx.firestore(), path))).size;
  });
  return n;
}

test('two people typing in the shared top at the same time merge through the real rules', async () => {
  await seed();
  const a = open('fac', 'main');
  const b = open('m1', 'main', null, { maxBytes: 65536 }); // memberRole edit
  await a.start();
  await b.start();
  a.ydoc.getText('t').insert(0, 'Rahul writes. ');
  b.ydoc.getText('t').insert(0, 'Ananya writes. ');
  for (let i = 0; i < 10; i++) {
    a.ydoc.getText('t').insert(text(a.ydoc).length, 'a');
    b.ydoc.getText('t').insert(0, 'b');
    await sleep(20);
  }
  await until(() => text(a.ydoc) === text(b.ydoc) && a.p.status === 'saved' && b.p.status === 'saved');
  assert.match(text(a.ydoc), /Rahul writes\./);
  assert.match(text(a.ydoc), /Ananya writes\./);
  // a third screen loads the same text from the log
  const c = open('m2', 'main');
  await c.start();
  assert.equal(text(c.ydoc), text(a.ydoc));
  [a, b, c].forEach((x) => x.p.destroy());
});

test('each member writes their own row; a forged write into another row is refused and stays local', async () => {
  await seed();
  const mine = open('m1', 'row', 'm1');
  const forged = open('m1', 'row', 'm2', { db: mine.db, gate: mine.gate });
  const reader = open('m2', 'row', 'm1');
  await Promise.all([mine.start(), forged.start(), reader.start()]);
  mine.ydoc.getText('t').insert(0, 'my own notes');
  forged.ydoc.getText('t').insert(0, 'words in Rohan\'s row');
  await until(() => mine.p.status === 'saved' && forged.p.status === 'readOnly');
  await until(() => text(reader.ydoc) === 'my own notes');
  assert.equal(await stored(`docs/${D}/rows/m2/updates`), 0);
  assert.ok(forged.p.unsent, 'the refused words are kept on the device');
  [mine, forged, reader].forEach((x) => x.p.destroy());
});

test('a member never gets the private block; a facilitator writes it', async () => {
  await seed();
  const fac = open('fac', 'private');
  await fac.start();
  fac.ydoc.getText('t').insert(0, 'Only facilitators see this');
  await until(() => fac.p.status === 'saved');
  const m = open('m1', 'private');
  await assert.rejects(m.start());
  fac.p.destroy();
});

test('offline: writing keeps going and merges on reconnect', async () => {
  await seed();
  let up = true;
  const fns = new Set();
  const network = { online: () => up, onChange: (f) => (fns.add(f), () => fns.delete(f)) };
  const a = open('m1', 'main', null, { network });
  const b = open('fac', 'main');
  await a.start();
  await b.start();
  a.ydoc.getText('t').insert(0, 'start. ');
  await until(() => text(b.ydoc) === 'start. ');
  up = false;
  await F.disableNetwork(a.db);
  fns.forEach((f) => f());
  a.ydoc.getText('t').insert(text(a.ydoc).length, 'written on the train.');
  b.ydoc.getText('t').insert(0, 'online meanwhile. ');
  await sleep(600);
  assert.equal(a.p.status, 'offline');
  assert.ok(!text(b.ydoc).includes('train'));
  await F.enableNetwork(a.db);
  up = true;
  fns.forEach((f) => f());
  await until(() => text(a.ydoc) === text(b.ydoc) && a.p.status === 'saved' && text(a.ydoc).includes('train') && text(a.ydoc).includes('online meanwhile'));
  a.p.destroy();
  b.p.destroy();
});

test('two parts of one doc saving at once keep the 200 ms rate rule (one gate per doc)', async () => {
  await seed();
  const db = dbOf('fac');
  const gate = makeGate();
  const parts = [open('fac', 'main', null, { db, gate }), open('fac', 'row', 'fac', { db, gate }), open('fac', 'private', null, { db, gate }), open('fac', 'row', 'm1', { db, gate })];
  await Promise.all(parts.map((x) => x.start()));
  for (let round = 0; round < 3; round++) {
    parts.forEach((x, i) => x.ydoc.getText('t').insert(0, `${i}${round} `));
    await sleep(40);
  }
  await until(() => parts.every((x) => x.p.status === 'saved'), 20000);
  assert.ok(parts.every((x) => !x.p.unsent));
  parts.forEach((x) => x.p.destroy());
});

test('an update over the cap is never sent, and the rules refuse one that is', async () => {
  await seed();
  const row = open('m1', 'row', 'm1', { maxBytes: 32768 });
  await row.start();
  row.ydoc.getText('t').insert(0, 'x'.repeat(40000));
  await until(() => row.p.status === 'tooLarge');
  assert.equal(await stored(`docs/${D}/rows/m1/updates`), 0);
  row.p.destroy();
  const forced = open('m1', 'row', 'm1', { maxBytes: 100000, retryMs: 50 });
  await forced.start();
  forced.ydoc.getText('t').insert(0, 'y'.repeat(40000));
  await until(() => forced.p.status === 'readOnly');
  assert.equal(await stored(`docs/${D}/rows/m1/updates`), 0);
  forced.p.destroy();
});

test('loads the server state, then only the updates after upTo', async () => {
  const base = new Y.Doc();
  base.getText('t').insert(0, 'compacted. ');
  await seed({ main: { state: F.Bytes.fromUint8Array(Y.encodeStateAsUpdate(base)), upTo: ts(Date.now() - 60000) } });
  const a = open('fac', 'main');
  await a.start();
  assert.equal(text(a.ydoc), 'compacted. ');
  a.ydoc.getText('t').insert(text(a.ydoc).length, 'then this.');
  await until(() => a.p.status === 'saved');
  const b = open('m2', 'main');
  await b.start();
  assert.equal(text(b.ydoc), 'compacted. then this.');
  a.p.destroy();
  b.p.destroy();
});
