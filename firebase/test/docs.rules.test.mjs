// Firestore rules for AISIN Docs (the AISIN DOCS block in firestore.rules, docs/build/DOCS-DATA.md). Emulator only
// (demo-aisin). Covers the design's rules cases and the security review must-fixes: one path per part (Y1), update
// size and shape (Y2), server-only state (Y3), the rate doc (Y4), comment and presence anchors (R2, R3), links (R1, L1).
// Run from the repo root: npm run test:rules (this file must be listed in firebase/test/package.json).

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch, serverTimestamp, Bytes, Timestamp,
} from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

const DAY = 86400e3;
const ts = (ms) => Timestamp.fromMillis(ms);
const D1 = 's_se1';   // group g1, session se1
const D2 = 's_se2';   // group g2
const docBase = (o = {}) => ({
  kind: 'session', title: 'Week 1', cohortId: 'c1', trackId: 't1', groupId: 'g1', sessionId: 'se1', week: 1,
  sessionStartsAt: ts(Date.now()), templateId: null, people: {}, memberRole: 'comment', membersFrom: null,
  membersEditUntil: ts(Date.now() + 7 * DAY), access: {}, shareUids: [], links: {}, accessOpen: true,
  trashed: false, trashedAt: null, trashedBy: null, createdBy: 'boss', createdAt: ts(Date.now()), updatedAt: ts(Date.now()), version: 1,
  ...o,
});
const part = (o = {}) => ({ state: null, upTo: null, stateAt: null, text: '', pending: 0, ...o });

async function seed(over = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (p, d) => setDoc(doc(db, p), d);
    await put('staff/boss', { role: 'admin', email: 'boss@example.com' });
    await put('staff/op', { role: 'operator', email: 'op@example.com', powers: { c1: ['docs'] } });
    await put('staff/op2', { role: 'operator', email: 'op2@example.com', powers: { c1: ['groups'] } });
    await put('cohorts/c1', { name: 'Cohort 2', accessEndsAt: ts(Date.now() + 90 * DAY) });
    await put('groups/g1', { cohortId: 'c1', facilitatorUids: ['fac'], memberUids: ['m1', 'm2'] });
    await put('groups/g2', { cohortId: 'c1', facilitatorUids: ['fac2'], memberUids: ['m3'] });
    await put('sessions/se1', { cohortId: 'c1', groupId: 'g1', substituteUids: ['sub'] });
    await put('sessions/se2', { cohortId: 'c1', groupId: 'g2', substituteUids: ['sub2'] });
    await put(`docs/${D1}`, docBase(over.d1));
    await put(`docs/${D2}`, docBase({ groupId: 'g2', sessionId: 'se2', ...(over.d2 || {}) }));
    for (const d of [D1, D2]) await put(`docs/${d}/parts/main`, part());
    for (const u of ['m1', 'm2', 'fac']) await put(`docs/${D1}/rows/${u}`, part({ uid: u }));
    await put(`docs/${D2}/rows/m3`, part({ uid: 'm3' }));
    await put(`docPrivate/${D1}`, part({ kind: 'session', cohortId: 'c1', groupId: 'g1', sessionId: 'se1' }));
    await put(`docPrivate/${D2}`, part({ kind: 'session', cohortId: 'c1', groupId: 'g2', sessionId: 'se2' }));
    await put(`docs/${D1}/comments/c0`, { part: 'main', body: 'First', authorUid: 'm1', parentId: null, createdAt: ts(Date.now()), resolved: false });
    await put(`docs/${D1}/history/h0`, { kind: 'created', by: 'boss', at: ts(Date.now()) });
    await put(`docPrivate/${D1}/history/h0`, { kind: 'version', part: 'private', state: Bytes.fromUint8Array(new Uint8Array([1])), by: 'server', at: ts(Date.now()) });
    await put('docLinks/abc', { docId: D1, role: 'view', expiresAt: ts(Date.now() + DAY), off: false });
    for (const [k, v] of Object.entries(over.extra || {})) await put(k, v);
  });
}
beforeEach(async () => { await env.clearFirestore(); });

const as = (uid, extra = {}) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true, ...extra }).firestore();
const admin = () => as('boss', { admin: true });
const anon = () => env.unauthenticatedContext().firestore();
const bytes = (n) => Bytes.fromUint8Array(new Uint8Array(n).fill(7));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// one update batch: the rate doc {last, n, dayN} plus the update with id uid_n, as part-log.js writes it (review N1, N2)
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
async function nextRate(db, uid, docId) {
  const s = await getDoc(doc(db, `docs/${docId}/rate/${uid}`)).catch(() => null);
  const p = s?.exists() ? s.data() : null;
  if (!p) return { n: 0, dayN: 1 };
  return { n: p.n + 1, dayN: utcDay(p.last.toMillis()) === utcDay(Date.now()) ? p.dayN + 1 : 1 };
}
async function upd(who, path, docId = path.split('/')[1], { n = 10, data, rate = true, id, more = [] } = {}) {
  const [db, uid] = Array.isArray(who) ? who : [who === 'boss' ? admin() : as(who), who];
  const r = await nextRate(db, uid, docId);
  const b = writeBatch(db);
  if (rate) b.set(doc(db, `docs/${docId}/rate/${uid}`), { last: serverTimestamp(), ...r });
  b.set(doc(db, `${path}/updates/${id ?? `${uid}_${r.n}`}`), data || { u: bytes(n), by: uid, at: serverTimestamp(), v: 1 });
  for (const m of more) b.set(doc(db, `${m.path}/updates/${m.id ?? `${uid}_${r.n}`}`), { u: bytes(n), by: uid, at: serverTimestamp(), v: 1 });
  return b.commit();
}
const mainOf = (d) => `docs/${d}/parts/main`;
const rowOf = (d, u) => `docs/${d}/rows/${u}`;
const privOf = (d) => `docPrivate/${d}`;

describe('rows: one Y.Doc per row, a member writes only their own (Y1)', () => {
  test('a member writes an update to their own row inside the edit window', async () => {
    await seed();
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
  });
  test('a member cannot write a valid update into another member\'s row path (forged write)', async () => {
    await seed();
    await assertFails(upd('m1', rowOf(D1, 'm2')));
    await assertFails(upd('m1', rowOf(D1, 'fac')));
  });
  test('a member cannot write their row after membersEditUntil', async () => {
    await seed({ d1: { membersEditUntil: ts(Date.now() - 1000) } });
    await assertFails(upd('m1', rowOf(D1, 'm1')));
  });
  test('a member cannot write before membersFrom, and cannot read the parts', async () => {
    await seed({ d1: { membersFrom: ts(Date.now() + DAY) } });
    await assertFails(upd('m1', rowOf(D1, 'm1')));
    await assertFails(getDoc(doc(as('m1'), mainOf(D1))));
    await assertSucceeds(getDoc(doc(as('m1'), `docs/${D1}`)));   // the doc document: "Opens ..."
  });
  test('a member removed from the group loses get, list and row writes at once', async () => {
    await seed();
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'groups/g1'), { cohortId: 'c1', facilitatorUids: ['fac'], memberUids: ['m2'] }));
    const db = as('m1');
    await assertFails(upd('m1', rowOf(D1, 'm1')));
    await assertFails(getDoc(doc(db, `docs/${D1}`)));
    await assertFails(getDocs(query(collection(db, 'docs'), where('groupId', '==', 'g1'), where('trashed', '==', false))));
  });
  test('the group\'s facilitator and the session\'s substitute write any row; another group\'s cannot', async () => {
    await seed();
    await assertSucceeds(upd('fac', rowOf(D1, 'm1')));
    await assertSucceeds(upd('sub', rowOf(D1, 'm2')));
    await assertFails(upd('fac2', rowOf(D1, 'm1')));
    await assertFails(upd('sub2', rowOf(D1, 'm1')));
  });
  test('a row path with no row document is refused (late joiners go through docEnsureRow)', async () => {
    await seed();
    await assertFails(upd('fac', rowOf(D1, 'nobody')));
  });
  test('a member of another group cannot read rows', async () => {
    await seed();
    await assertFails(getDoc(doc(as('m3'), rowOf(D1, 'm1'))));
    await assertFails(getDocs(collection(as('m3'), `${rowOf(D1, 'm1')}/updates`)));
    await assertSucceeds(getDocs(collection(as('m2'), `${rowOf(D1, 'm1')}/updates`)));
  });
});

describe('the private facilitator block', () => {
  test('a member can never read it: get, list, updates, history', async () => {
    await seed({ d1: { memberRole: 'edit' } });
    for (const who of ['m1', 'm3']) {
      const db = as(who);
      await assertFails(getDoc(doc(db, privOf(D1))));
      await assertFails(getDocs(collection(db, 'docPrivate')));
      await assertFails(getDocs(collection(db, `${privOf(D1)}/updates`)));
      await assertFails(getDocs(collection(db, `${privOf(D1)}/history`)));
      await assertFails(upd(who, privOf(D1), D1));
    }
    await assertFails(getDoc(doc(anon(), privOf(D1))));
  });
  test('a person share with edit and a link join never reach it', async () => {
    await seed({ d1: { access: { pat: { role: 'edit', via: 'person' }, lin: { role: 'comment', via: 'link', until: ts(Date.now() + DAY), linkId: 'x' } }, shareUids: ['pat', 'lin'] } });
    for (const who of ['pat', 'lin']) {
      await assertFails(getDoc(doc(as(who), privOf(D1))));
      await assertFails(upd(who, privOf(D1), D1));
    }
  });
  test('the facilitator, the substitute and an admin read and write it', async () => {
    await seed();
    for (const db of [as('fac'), as('sub'), admin()]) {
      await assertSucceeds(getDoc(doc(db, privOf(D1))));
      await assertSucceeds(getDocs(collection(db, `${privOf(D1)}/history`)));
    }
    await assertSucceeds(upd('fac', privOf(D1), D1));
    await assertSucceeds(upd('sub', privOf(D1), D1));
    await assertSucceeds(upd('boss', privOf(D1), D1));
  });
  test('another group\'s facilitator and substitute are refused; an operator with docs is refused', async () => {
    await seed();
    for (const who of ['fac2', 'sub2', 'op']) {
      await assertFails(getDoc(doc(as(who), privOf(D1))));
      await assertFails(upd(who, privOf(D1), D1));
    }
  });
  test('the private block takes at most 32,768 bytes an update', async () => {
    await seed();
    await assertSucceeds(upd('fac', privOf(D1), D1, { n: 32768 }));
    await sleep(250);
    await assertFails(upd('fac', privOf(D1), D1, { n: 32769 }));
  });
});

describe('updates: size, shape and the rate doc (Y2, Y4)', () => {
  test('caps: 65,536 bytes on the shared top, 32,768 on a row', async () => {
    await seed();
    await assertSucceeds(upd('fac', mainOf(D1), D1, { n: 65536 }));
    await sleep(250);
    await assertFails(upd('fac', mainOf(D1), D1, { n: 65537 }));
    await sleep(250);
    await assertSucceeds(upd('m1', rowOf(D1, 'm1'), D1, { n: 32768 }));
    await sleep(250);
    await assertFails(upd('m1', rowOf(D1, 'm1'), D1, { n: 32769 }));
  });
  test('shape: bytes only, exactly u, by, at, v; by is me; at is server time; v is 1; not empty', async () => {
    await seed();
    const db = as('m1');
    const p = rowOf(D1, 'm1');
    const bad = [
      { u: 'text', by: 'm1', at: serverTimestamp(), v: 1 },
      { u: bytes(0), by: 'm1', at: serverTimestamp(), v: 1 },
      { u: bytes(4), by: 'm2', at: serverTimestamp(), v: 1 },
      { u: bytes(4), by: 'm1', at: ts(Date.now()), v: 1 },
      { u: bytes(4), by: 'm1', at: serverTimestamp(), v: 2 },
      { u: bytes(4), by: 'm1', at: serverTimestamp() },
      { u: bytes(4), by: 'm1', at: serverTimestamp(), v: 1, client: 'abcdefgh' },
    ];
    for (const data of bad) { await assertFails(upd('m1', p, D1, { data })); await sleep(220); }
  });
  test('an update without the rate doc in the same batch is refused', async () => {
    await seed();
    await assertFails(upd('m1', rowOf(D1, 'm1'), D1, { rate: false }));
  });
  test('two batches less than 200 ms apart: the second is refused; later it passes', async () => {
    await seed();
    const db = as('m1');
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
    await assertFails(upd('m1', rowOf(D1, 'm1')));
    await sleep(250);
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
  });
  test('N1: two updates in one batch to the same part are refused; one per part passes', async () => {
    await seed();
    const r = await nextRate(as('fac'), 'fac', D1);
    await assertFails(upd('fac', mainOf(D1), D1, { more: [{ path: mainOf(D1), id: `fac_${r.n + 1}` }] }));
    await assertFails(upd('fac', mainOf(D1), D1, { more: [{ path: mainOf(D1), id: 'fac_x' }] }));
    await assertSucceeds(upd('fac', mainOf(D1), D1));
  });
  test('N1: the update id must be uid_n with the new n; the counter steps by one', async () => {
    await seed();
    await assertFails(upd('m1', rowOf(D1, 'm1'), D1, { id: 'm1_1' }));
    await assertFails(upd('m1', rowOf(D1, 'm1'), D1, { id: 'm2_0' }));
    await assertFails(upd('m1', rowOf(D1, 'm1'), D1, { id: 'abc' }));
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
    await sleep(250);
    const db = as('m1');
    const b = writeBatch(db);
    b.set(doc(db, `docs/${D1}/rate/m1`), { last: serverTimestamp(), n: 2, dayN: 2 });
    b.set(doc(db, `${rowOf(D1, 'm1')}/updates/m1_2`), { u: bytes(4), by: 'm1', at: serverTimestamp(), v: 1 });
    await assertFails(b.commit());
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
  });
  test('N2: at most 3,000 batches a day per member per doc; a new UTC day starts again at 1', async () => {
    await seed();
    const rate = `docs/${D1}/rate/m1`;
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), rate), { last: ts(Date.now() - 1000), n: 5000, dayN: 3000 }));
    const db = as('m1');
    const over = writeBatch(db);
    over.set(doc(db, rate), { last: serverTimestamp(), n: 5001, dayN: 3001 });
    over.set(doc(db, `${rowOf(D1, 'm1')}/updates/m1_5001`), { u: bytes(4), by: 'm1', at: serverTimestamp(), v: 1 });
    if (utcDay(Date.now() - 1000) === utcDay(Date.now() + 2000)) await assertFails(over.commit());
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), rate), { last: ts(Date.now() - 2 * DAY), n: 5000, dayN: 3000 }));
    const reset = writeBatch(db);
    reset.set(doc(db, rate), { last: serverTimestamp(), n: 5001, dayN: 3001 });
    await assertFails(reset.commit());
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), rate), { last: ts(Date.now() - 1000), n: 7, dayN: 2999 }));
    await assertSucceeds(upd('m1', rowOf(D1, 'm1')));
  });
  test('the rate doc: only mine, only {last: server time, n, dayN}, never read by others, never deleted', async () => {
    await seed();
    const R = { last: serverTimestamp(), n: 0, dayN: 1 };
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/rate/m2`), R));
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/rate/m1`), { ...R, last: ts(Date.now()) }));
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/rate/m1`), { last: serverTimestamp() }));
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/rate/m1`), { ...R, n: 1 }));
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/rate/m1`), { ...R, dayN: 2 }));
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/rate/m1`), { ...R, x: 1 }));
    await assertSucceeds(setDoc(doc(as('m1'), `docs/${D1}/rate/m1`), R));
    await assertFails(getDoc(doc(as('m2'), `docs/${D1}/rate/m1`)));
    await assertFails(deleteDoc(doc(as('m1'), `docs/${D1}/rate/m1`)));
  });
  test('updates are never changed or deleted, admin included', async () => {
    await seed({ extra: { [`docs/${D1}/rows/m1/updates/u1`]: { u: Bytes.fromUint8Array(new Uint8Array([1])), by: 'm1', at: ts(Date.now()), v: 1 } } });
    for (const db of [as('m1'), as('fac'), admin()]) {
      await assertFails(updateDoc(doc(db, `docs/${D1}/rows/m1/updates/u1`), { v: 1 }));
      await assertFails(deleteDoc(doc(db, `docs/${D1}/rows/m1/updates/u1`)));
    }
  });
});

describe('server-only state (Y3): parts, the doc, history', () => {
  test('nobody writes the compacted state, the doc document or history from a browser', async () => {
    await seed();
    for (const db of [as('m1'), as('fac'), as('op'), admin()]) {
      await assertFails(updateDoc(doc(db, mainOf(D1)), { state: bytes(4) }));
      await assertFails(setDoc(doc(db, `docs/${D1}/rows/m1`), part({ uid: 'm1', state: bytes(4) })));
      await assertFails(updateDoc(doc(db, privOf(D1)), { text: 'x' }));
      await assertFails(updateDoc(doc(db, `docs/${D1}`), { title: 'New' }));
      await assertFails(updateDoc(doc(db, `docs/${D1}`), { trashed: true }));
      await assertFails(updateDoc(doc(db, `docs/${D1}`), { memberRole: 'edit' }));
      await assertFails(setDoc(doc(db, 'docs/new1'), docBase()));
      await assertFails(deleteDoc(doc(db, `docs/${D1}`)));
      await assertFails(deleteDoc(doc(db, mainOf(D1))));
      await assertFails(setDoc(doc(db, `docs/${D1}/history/h1`), { kind: 'version', by: 'x', at: serverTimestamp() }));
      await assertFails(setDoc(doc(db, 'docPrivate/new1'), part()));
    }
  });
  test('links, link rate and quarantine are server only, admin included', async () => {
    await seed();
    for (const db of [as('m1'), admin(), anon()]) {
      await assertFails(getDoc(doc(db, 'docLinks/abc')));
      await assertFails(getDocs(collection(db, 'docLinks')));
      await assertFails(setDoc(doc(db, 'docLinks/new'), { docId: D1, role: 'view' }));
      await assertFails(getDoc(doc(db, 'docLinkRate/m1')));
      await assertFails(getDoc(doc(db, 'docQuarantine/q1')));
    }
  });
});

describe('roles from the cohort', () => {
  test('memberRole comment (default): a member reads and comments, but cannot write the shared top', async () => {
    await seed();
    const db = as('m1');
    await assertSucceeds(getDoc(doc(db, mainOf(D1))));
    await assertSucceeds(getDocs(collection(db, `${mainOf(D1)}/updates`)));
    await assertFails(upd('m1', mainOf(D1)));
    await assertSucceeds(setDoc(doc(db, `docs/${D1}/comments/k1`), { part: 'main', body: 'Hi', authorUid: 'm1', parentId: null, createdAt: serverTimestamp(), resolved: false }));
  });
  test('memberRole view: a member reads but cannot comment; edit: a member writes the shared top', async () => {
    await seed({ d1: { memberRole: 'view' }, d2: { memberRole: 'edit' } });
    await assertSucceeds(getDoc(doc(as('m1'), mainOf(D1))));
    await assertFails(setDoc(doc(as('m1'), `docs/${D1}/comments/k1`), { part: 'main', body: 'Hi', authorUid: 'm1', createdAt: serverTimestamp(), resolved: false }));
    await assertSucceeds(upd('m3', mainOf(D2)));
  });
  test('the facilitator edits the shared top; a member of another group cannot get the doc', async () => {
    await seed();
    await assertSucceeds(upd('fac', mainOf(D1)));
    await assertFails(getDoc(doc(as('m3'), `docs/${D1}`)));
    await assertFails(getDoc(doc(as('m3'), mainOf(D1))));
  });
  test('an operator with docs reads but cannot write; without the power, or after accessEndsAt, refused', async () => {
    await seed();
    await assertSucceeds(getDoc(doc(as('op'), `docs/${D1}`)));
    await assertSucceeds(getDoc(doc(as('op'), mainOf(D1))));
    await assertFails(upd('op', mainOf(D1)));
    await assertFails(getDoc(doc(as('op2'), `docs/${D1}`)));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'cohorts/c1'), { accessEndsAt: ts(Date.now() - 1000) }));
    await assertFails(getDoc(doc(as('op'), `docs/${D1}`)));
  });
  test('person shares: view, comment and edit give exactly their level; a row stays its owner\'s', async () => {
    await seed({ d1: { access: { pv: { role: 'view', via: 'person' }, pc: { role: 'comment', via: 'person' }, pe: { role: 'edit', via: 'person' } }, shareUids: ['pv', 'pc', 'pe'] } });
    const c = (uid) => ({ part: 'main', body: 'Hi', authorUid: uid, createdAt: serverTimestamp(), resolved: false });
    await assertSucceeds(getDoc(doc(as('pv'), mainOf(D1))));
    await assertFails(setDoc(doc(as('pv'), `docs/${D1}/comments/a`), c('pv')));
    await assertSucceeds(setDoc(doc(as('pc'), `docs/${D1}/comments/b`), c('pc')));
    await assertFails(upd('pc', mainOf(D1)));
    await assertSucceeds(upd('pe', mainOf(D1)));
    await assertFails(upd('pe', rowOf(D1, 'm1')));
    await assertSucceeds(getDocs(query(collection(as('pv'), 'docs'), where('shareUids', 'array-contains', 'pv'), where('trashed', '==', false))));
  });
  test('a link join past its until is refused', async () => {
    await seed({ d1: { access: { lin: { role: 'comment', via: 'link', until: ts(Date.now() - 1000), linkId: 'x' } }, shareUids: ['lin'] } });
    await assertFails(getDoc(doc(as('lin'), `docs/${D1}`)));
    await assertFails(getDoc(doc(as('lin'), mainOf(D1))));
  });
  test('accessOpen false: members cannot get or list; the facilitator and an admin can', async () => {
    await seed({ d1: { accessOpen: false } });
    await assertFails(getDoc(doc(as('m1'), `docs/${D1}`)));
    await assertFails(getDocs(query(collection(as('m1'), 'docs'), where('groupId', '==', 'g1'), where('trashed', '==', false))));
    await assertSucceeds(getDoc(doc(as('fac'), `docs/${D1}`)));
    await assertSucceeds(getDoc(doc(admin(), `docs/${D1}`)));
  });
  test('Trash: a member and a facilitator cannot get or write; an admin can, and lists Trash', async () => {
    await seed({ d1: { trashed: true, trashedAt: ts(Date.now()), trashedBy: 'boss' } });
    await assertFails(getDoc(doc(as('m1'), `docs/${D1}`)));
    await assertFails(getDoc(doc(as('fac'), `docs/${D1}`)));
    await assertFails(upd('fac', mainOf(D1)));
    await assertFails(getDoc(doc(as('fac'), privOf(D1))));
    await assertSucceeds(getDoc(doc(admin(), `docs/${D1}`)));
    await assertSucceeds(getDocs(query(collection(admin(), 'docs'), where('trashed', '==', true))));
  });
  test('lists: by group for members, by cohort for the team; no filter refused', async () => {
    await seed();
    await assertSucceeds(getDocs(query(collection(as('m1'), 'docs'), where('groupId', '==', 'g1'), where('trashed', '==', false), where('accessOpen', '==', true))));
    await assertFails(getDocs(query(collection(as('m1'), 'docs'), where('groupId', '==', 'g1'), where('trashed', '==', false))));
    await assertSucceeds(getDocs(query(collection(as('fac'), 'docs'), where('groupId', '==', 'g1'), where('trashed', '==', false))));
    await assertSucceeds(getDocs(query(collection(as('op'), 'docs'), where('cohortId', '==', 'c1'), where('trashed', '==', false))));
    await assertFails(getDocs(collection(as('m1'), 'docs')));
    await assertFails(getDocs(query(collection(as('m1'), 'docs'), where('groupId', '==', 'g2'), where('trashed', '==', false))));
  });
  test('an unverified email and a signed-out caller get nothing', async () => {
    await seed();
    const un = env.authenticatedContext('m1', { email: 'm1@example.com', email_verified: false }).firestore();
    for (const db of [un, anon()]) {
      await assertFails(getDoc(doc(db, `docs/${D1}`)));
      await assertFails(getDoc(doc(db, mainOf(D1))));
      await assertFails(getDocs(collection(db, `docs/${D1}/comments`)));
    }
    await assertFails(upd([un, 'm1'], rowOf(D1, 'm1')));
  });
});

describe('comments (R2)', () => {
  const c = (o = {}) => ({ part: 'main', body: 'Good point', authorUid: 'm1', parentId: null, createdAt: serverTimestamp(), resolved: false, ...o });
  test('a member comments with their own authorUid, a quote, an anchor and a reply to a real thread', async () => {
    await seed();
    const db = as('m1');
    await assertSucceeds(setDoc(doc(db, `docs/${D1}/comments/k1`), c({ quote: 'agenda', anchor: bytes(40), at: 12 })));
    await assertSucceeds(setDoc(doc(db, `docs/${D1}/comments/k2`), c({ parentId: 'c0' })));
    await assertSucceeds(setDoc(doc(db, `docs/${D1}/comments/k3`), c({ part: 'row', rowUid: 'm2' })));
  });
  test('refused: spoofed author, long body, extra key, resolved on create, missing parent or row, big anchor', async () => {
    await seed();
    const db = as('m1');
    const bad = [
      c({ authorUid: 'm2' }), c({ body: 'x'.repeat(2001) }), c({ body: '' }), c({ extra: 1 }), c({ resolved: true }),
      c({ parentId: 'nothere' }), c({ part: 'row', rowUid: 'nothere' }), c({ part: 'row' }), c({ part: 'private' }),
      c({ anchor: bytes(513) }), c({ quote: 'q'.repeat(301) }), c({ createdAt: ts(Date.now()) }),
    ];
    for (const [i, d] of bad.entries()) await assertFails(setDoc(doc(db, `docs/${D1}/comments/bad${i}`), d));
  });
  test('resolve: the author and the facilitator may; another member may not; body changes and replies refused', async () => {
    await seed({ extra: { [`docs/${D1}/comments/r1`]: { part: 'main', body: 'Reply', authorUid: 'm1', parentId: 'c0', createdAt: ts(Date.now()), resolved: false } } });
    const r = (uid, v = true) => ({ resolved: v, resolvedBy: uid, resolvedAt: serverTimestamp() });
    await assertFails(updateDoc(doc(as('m2'), `docs/${D1}/comments/c0`), r('m2')));
    await assertFails(updateDoc(doc(as('m1'), `docs/${D1}/comments/c0`), { ...r('m1'), body: 'changed' }));
    await assertFails(updateDoc(doc(as('m1'), `docs/${D1}/comments/r1`), r('m1')));
    await assertSucceeds(updateDoc(doc(as('m1'), `docs/${D1}/comments/c0`), r('m1')));
    await assertSucceeds(updateDoc(doc(as('fac'), `docs/${D1}/comments/c0`), r('fac', false)));
    await assertFails(deleteDoc(doc(as('fac'), `docs/${D1}/comments/c0`)));
  });
});

describe('presence (R3)', () => {
  const p = (uid, o = {}) => ({ docId: D1, uid, part: 'main', typing: false, at: serverTimestamp(), expiresAt: ts(Date.now() + 60e3), ...o });
  test('my own presence: allowed; in a real row: allowed; read by the group', async () => {
    await seed();
    await assertSucceeds(setDoc(doc(as('m1'), `docPresence/${D1}_m1`), p('m1')));
    await assertSucceeds(setDoc(doc(as('m1'), `docPresence/${D1}_m1`), p('m1', { part: 'row', rowUid: 'm1', typing: true })));
    await assertSucceeds(getDoc(doc(as('m2'), `docPresence/${D1}_m1`)));
    await assertSucceeds(getDocs(query(collection(as('m2'), 'docPresence'), where('docId', '==', D1))));
  });
  test('refused: another uid, part private, a row that does not exist, expiry over 2 minutes, a name, an outsider', async () => {
    await seed();
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `docPresence/${D1}_m1`), { docId: D1, uid: 'm1', part: 'main', typing: false, at: ts(Date.now()), expiresAt: ts(Date.now() + 60e3) }));
    await assertFails(setDoc(doc(as('m1'), `docPresence/${D1}_m2`), p('m2')));
    await assertFails(setDoc(doc(as('m1'), `docPresence/${D1}_m1`), p('m1', { part: 'private' })));
    await assertFails(setDoc(doc(as('m1'), `docPresence/${D1}_m1`), p('m1', { part: 'row', rowUid: 'ghost' })));
    await assertFails(setDoc(doc(as('m1'), `docPresence/${D1}_m1`), p('m1', { expiresAt: ts(Date.now() + 5 * 60e3) })));
    await assertFails(setDoc(doc(as('m1'), `docPresence/${D1}_m1`), p('m1', { name: 'Facilitator' })));
    await assertFails(setDoc(doc(as('m3'), `docPresence/${D1}_m3`), p('m3')));
    await assertFails(getDoc(doc(as('m3'), `docPresence/${D1}_m1`)));
    await assertFails(deleteDoc(doc(as('m1'), `docPresence/${D1}_m1`)));
  });
});

describe('budget: the heaviest requests stay inside the rules lookup limit', () => {
  test('a substitute row write (docs, groups, staff, sessions, rows, rate) and a substitute private write succeed', async () => {
    await seed();
    await assertSucceeds(upd('sub', rowOf(D1, 'm1')));
    await sleep(250);
    await assertSucceeds(upd('sub', privOf(D1), D1));
    await assertSucceeds(getDoc(doc(as('sub'), privOf(D1))));
  });
});
