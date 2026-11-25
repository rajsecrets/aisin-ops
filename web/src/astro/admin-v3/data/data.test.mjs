// Backend steps 1 and 2: the seats and saved replies stores (data/seats.js, data/replies.js) and the Settings hookup
// (settings.prefs.js pullFromServer, pushSeats, pushReplies), against an in-memory stand-in for Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seatsStore, checkSeats, withSeats, seatsOf } from './seats.js';
import { repliesStore, toDoc, fromDoc } from './replies.js';
import * as P from '../settings.prefs.js';

function fakeFirebase({ uid = 'boss', admin = true, role = 'admin' } = {}) {
  const docs = new Map();
  const writes = [];
  const F = {
    doc: (_db, col, id) => ({ col, id, key: `${col}/${id}` }),
    collection: (_db, col) => ({ col }),
    getDoc: async (r) => ({ exists: () => docs.has(r.key), data: () => structuredClone(docs.get(r.key)) }),
    getDocs: async (c) => ({ docs: [...docs].filter(([k]) => k.startsWith(`${c.col}/`)).map(([k, v]) => ({ id: k.split('/')[1], data: () => structuredClone(v) })) }),
    updateDoc: async (r, d) => { writes.push(['update', r.key, d]); docs.set(r.key, { ...docs.get(r.key), ...structuredClone(d) }); },
    setDoc: async (r, d) => { writes.push(['set', r.key, d]); docs.set(r.key, structuredClone({ ...d, updatedAt: 'now' })); },
    deleteDoc: async (r) => { writes.push(['delete', r.key]); docs.delete(r.key); },
    serverTimestamp: () => 'SERVER_TIME',
  };
  const user = { uid, getIdTokenResult: async () => ({ claims: { admin } }) };
  const fb = { auth: { currentUser: user }, db: {}, F };
  docs.set(`staff/${uid}`, { role });
  docs.set('cohorts/cohort-2', { name: 'Cohort 2', tracks: [{ id: 'technical', name: 'Technical AI Safety', seats: 20 }, { id: 'governance', name: 'AI Governance' }] });
  return { load: async () => fb, docs, writes };
}

test('checkSeats: 1 to 500 whole numbers, empty means no limit', () => {
  assert.equal(checkSeats(20), 20);
  assert.equal(checkSeats(null), null);
  assert.equal(checkSeats(''), null);
  for (const bad of [0, 501, 2.5, 'x', -1]) assert.throws(() => checkSeats(bad), /whole number from 1 to 500/);
});

test('withSeats changes one track only and null removes the field', () => {
  const t = [{ id: 'a', name: 'A', seats: 3 }, { id: 'b', name: 'B', seats: 4 }];
  assert.deepEqual(withSeats(t, 'a', 9), [{ id: 'a', name: 'A', seats: 9 }, { id: 'b', name: 'B', seats: 4 }]);
  assert.deepEqual(withSeats(t, 'a', null), [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', seats: 4 }]);
  assert.throws(() => withSeats(t, 'zzz', 1), /not in this cohort/);
  assert.deepEqual(seatsOf(t), { a: 3, b: 4 });
});

test('seatsStore: an admin saves one track, reading the cohort again first', async () => {
  const f = fakeFirebase();
  const S = seatsStore({ firebase: f.load });
  assert.deepEqual(await S.loadSeats('cohort-2'), { technical: 20, governance: null });
  // a track renamed in Settings meanwhile is kept
  f.docs.get('cohorts/cohort-2').tracks[1].name = 'Governance (renamed)';
  assert.deepEqual(await S.saveSeats('cohort-2', 'governance', 15), { technical: 20, governance: 15 });
  const saved = f.docs.get('cohorts/cohort-2').tracks;
  assert.equal(saved[1].name, 'Governance (renamed)');
  assert.equal(saved[0].seats, 20);
  await S.saveSeats('cohort-2', 'governance', null);
  assert.equal('seats' in f.docs.get('cohorts/cohort-2').tracks[1], false, 'null takes the field away (Undo of a first set)');
});

test('seatsStore refuses anyone who is not an admin, before writing', async () => {
  const f = fakeFirebase({ uid: 'op', admin: false, role: 'operator' });
  const S = seatsStore({ firebase: f.load });
  await assert.rejects(S.saveSeats('cohort-2', 'technical', 5), (e) => e.code === 'not-admin');
  assert.equal(f.writes.length, 0);
});

test('saved replies: shape checks match the rules', () => {
  assert.deepEqual(toDoc({ title: ' Link ', text: 'Hello {first name}', keywords: ['link', '', 'x'.repeat(60)] }), { title: 'Link', body: 'Hello {first name}', keywords: ['link', 'x'.repeat(40)] });
  assert.throws(() => toDoc({ title: '', text: 'x' }), /title/);
  assert.throws(() => toDoc({ title: 'x'.repeat(81), text: 'x' }), /under 80/);
  assert.throws(() => toDoc({ title: 't', text: 'x'.repeat(5001) }), /under 5000/);
  assert.equal(fromDoc('a', { title: 'T' }), null, 'no body: dropped');
  assert.equal(fromDoc('a', { title: '<b>T</b>', body: 'x' }).title, '<b>T</b>', 'kept as text; pages escape it');
});

test('repliesStore: list, save with server time and my uid, delete', async () => {
  const f = fakeFirebase();
  const R = repliesStore({ firebase: f.load, newId: () => 'r-new' });
  const saved = await R.saveReply({ title: 'Deadline', text: 'It closes Sun 30 Nov.' });
  assert.equal(saved.id, 'r-new');
  const w = f.writes.at(-1);
  assert.equal(w[2].updatedAt, 'SERVER_TIME');
  assert.equal(w[2].updatedBy, 'boss');
  assert.deepEqual((await R.listReplies()).map((r) => r.title), ['Deadline']);
  await R.deleteReply('r-new');
  assert.deepEqual(await R.listReplies(), []);
  await assert.rejects(R.saveReply({ id: '../x', title: 't', text: 'b' }), /cannot be saved/);
});

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('Settings: pullFromServer fills the copy, pushSeats and pushReplies write only what changed', async () => {
  const f = fakeFirebase();
  const seats = seatsStore({ firebase: f.load });
  let n = 0;
  const replies = repliesStore({ firebase: f.load, newId: () => `r${++n}` });
  await replies.saveReply({ id: 'link', title: 'Link', text: 'Here is the link.' });
  const store = mem();
  const cohort = { id: 'cohort-2', name: 'Cohort 2', tracks: f.docs.get('cohorts/cohort-2').tracks };
  const r = await P.pullFromServer(cohort, store, { seats, replies });
  assert.deepEqual(r, { seats: true, replies: true });
  assert.deepEqual(P.seatsFor(P.loadPref('seats', store), 'cohort-2'), { Technical: 20, Governance: 15 }, 'governance not set: the default shows');
  assert.deepEqual(P.loadPref('replies', store).map((x) => x.id), ['link'], 'Email reads the same name, loadPref("replies")');

  f.writes.length = 0;
  await P.pushSeats(cohort, { Technical: 20, Governance: 15 }, { Technical: 24, Governance: 15 }, { seats });
  assert.equal(f.writes.length, 1, 'only the changed track is written');
  assert.equal(f.docs.get('cohorts/cohort-2').tracks[0].seats, 24);

  f.writes.length = 0;
  const was = P.loadPref('replies', store);
  const next = [...was, { id: 'cert', title: 'Certificate', text: 'After the last class.' }];
  await P.pushReplies(was, next, { replies });
  assert.deepEqual(f.writes.map((w) => w[0]), ['set'], 'only the new reply is saved');
  await P.pushReplies(next, [next[1]], { replies });
  assert.equal(f.docs.has('savedReplies/link'), false, 'a removed reply is deleted');
});

test('Settings: a failed pull keeps the copy', async () => {
  const store = mem();
  P.savePref('replies', [{ id: 'a', title: 'A', text: 'B' }], store);
  const broken = { listReplies: async () => { throw new Error('offline'); } };
  const r = await P.pullFromServer(null, store, { replies: broken });
  assert.equal(r.replies, false);
  assert.deepEqual(P.loadPref('replies', store).map((x) => x.id), ['a']);
});
