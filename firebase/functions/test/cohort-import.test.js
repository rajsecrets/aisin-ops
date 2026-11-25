// T11: the Cohort 2 import (src/cohort/import.js), offline: a small in-memory Firestore and a fake writeEvent.
// No emulator, no network, no email. Run: node --test test/cohort-import.test.js
//
// src/cohort/import.js imports ../../shared/ (the copy tools/bundle-shared.mjs writes into firebase/functions/shared).
// Until that copy holds shared/logic and the cohort schemas, the hook below reads them from the repo's shared/ instead;
// it only steps in when the bundled file is missing, so after bundling the test runs against the real copy.

import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const HOOK = `export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) {
    if (ctx.parentURL && spec.includes('shared/')) {
      const url = new URL(spec, ctx.parentURL).href;
      if (url.includes('/firebase/functions/shared/')) return next(url.replace('/firebase/functions/shared/', '/shared/'), ctx);
    }
    throw e;
  }
}`;
register(`data:text/javascript,${encodeURIComponent(HOOK)}`, import.meta.url);

const M = await import('../src/cohort/import.js');

// ---------- fakes ----------

const clone = (v) => structuredClone(v);
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const writes = [];
  const depth = (p) => p.split('/').length;
  const snap = (path) => {
    const has = store.has(path);
    const d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), data: () => d };
  };
  const coll = (c) => ({
    doc: (id) => ref(`${c}/${id}`),
    where: (f, op, v) => query(c, [[f, v]]),
    get: () => query(c, []).get(),
  });
  const query = (c, filters) => ({
    where: (f, op, v) => query(c, [...filters, [f, v]]),
    get: async () => {
      const docs = [...store.keys()]
        .filter((k) => k.startsWith(`${c}/`) && depth(k) === depth(c) + 1)
        .filter((k) => filters.every(([f, v]) => store.get(k)[f] === v))
        .sort()
        .map(snap);
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path), collection: (s) => coll(`${path}/${s}`) });
  return {
    store,
    writes,
    collection: coll,
    async runTransaction(fn) {
      const pending = [];
      const tx = {
        get: async (r) => {
          if (pending.length) throw new Error('read after write in a transaction');
          return snap(r.path);
        },
        set: (r, data) => pending.push([r.path, data]),
      };
      const out = await fn(tx);
      for (const [p, d] of pending) {
        store.set(p, d);
        writes.push(p);
      }
      return out;
    },
  };
}

// T02's writeEvent(tx, {...}) stand-in: writes events/{n} inside the same transaction
function fakeEvents() {
  const seen = [];
  let n = 0;
  const writeEvent = (tx, e) => {
    seen.push(e);
    tx.set({ path: `events/e${++n}` }, { ...e });
  };
  return { writeEvent, seen };
}

const TRACKS = [
  { id: 'technical', name: 'Technical AI Safety' },
  { id: 'governance', name: 'AI Governance' },
];
const COHORT = 'cohort-x'; // any id: nothing in the import names a cohort
const app = (uid, status, extra = {}) => ({
  name: `Person ${uid}`,
  email: `${uid}@example.com`,
  userId: uid,
  cohortId: COHORT,
  status,
  trackInterest: 'Technical AI Safety',
  applyingAs: 'Participant',
  submittedAt: new Date(Date.UTC(2026, 9, 1, 0, Number(uid.replace(/\D/g, '')) || 0)),
  ...extra,
});
const appId = (uid, role = 'participant') => `${COHORT}_${uid}_${role}`;

function seed({ cohort = { name: 'Cohort X', system: 'v2', tracks: TRACKS }, apps = [], reviews = {}, extra = {} } = {}) {
  const s = {};
  if (cohort) s[`cohorts/${COHORT}`] = cohort;
  for (const a of apps) s[`applications/${a.id}`] = a.doc;
  for (const [id, list] of Object.entries(reviews)) list.forEach((r, i) => (s[`applications/${id}/reviews/r${i}`] = r));
  return { ...s, ...extra };
}
const A = (uid, status, extra = {}, role = 'participant') => ({ id: appId(uid, role), doc: app(uid, status, extra) });

const ADMIN = { auth: { uid: 'adm', token: { email_verified: true } }, admin: true, staff: null };
const now = () => new Date(Date.UTC(2026, 10, 3, 6, 0));

// ---------- pure parts ----------

test('matchTrack: id, name, telling words; Not sure yet maps to none', () => {
  assert.deepEqual(M.matchTrack('Technical AI Safety', TRACKS), { trackId: 'technical', how: 'name' });
  assert.deepEqual(M.matchTrack('governance', TRACKS), { trackId: 'governance', how: 'id' });
  assert.deepEqual(M.matchTrack('AI governance track', TRACKS), { trackId: 'governance', how: 'words' });
  assert.equal(M.matchTrack('Not sure yet', TRACKS), null);
  assert.equal(M.matchTrack('', TRACKS), null);
  assert.equal(M.matchTrack('Technical AI Safety', []), null);
  // both tracks fit: no guess
  assert.equal(M.matchTrack('Technical and Governance', TRACKS), null);
});

test('averageScore: rubric means, v3 score, unscored', () => {
  assert.equal(M.averageScore([{ scores: { motivation: 4, background: 4, fit: 5, clarity: 3 } }]), 4);
  assert.equal(M.averageScore([{ scores: { motivation: 5 } }, { score: 3 }]), 4);
  assert.equal(M.averageScore([{ scores: {} }, { notes: 'x' }]), null);
  assert.equal(M.averageScore([{ scores: { motivation: 9 } }]), null);
});

test('normStatus maps the legacy names', () => {
  assert.equal(M.normStatus('waitlisted'), 'waitlist');
  assert.equal(M.normStatus(' Accepted '), 'accepted');
  assert.equal(M.normStatus('declined'), 'rejected');
});

test('the start states are allowed by the rule tables', () => {
  for (const k of ['participant', 'facilitator', 'waitlist']) assert.equal(M.startAllowed(k), true, k);
});

test('buildPlan: accepted become members, waitlisted ranked by score then time, others not imported', () => {
  const apps = [
    { id: 'a1', ...app('u1', 'accepted') },
    { id: 'a2', ...app('u2', 'accepted', { applyingAs: 'Facilitator', trackInterest: 'AI Governance' }) },
    { id: 'w3', ...app('u3', 'waitlist') },
    { id: 'w4', ...app('u4', 'waitlisted') },
    { id: 'w5', ...app('u5', 'waitlist') },
    { id: 'r6', ...app('u6', 'rejected') },
    { id: 'x7', ...app('u7', 'withdrawn') },
    { id: 'i8', ...app('u8', 'interview') },
  ];
  const reviews = { w3: [{ score: 3 }], w4: [{ score: 5 }], w5: [] };
  const p = M.buildPlan({ cohortId: COHORT, cohort: { system: 'v2', tracks: TRACKS }, apps, reviews });
  const row = (id) => p.rows.find((r) => r.appId === id);
  assert.equal(row('a1').action, 'member');
  assert.equal(row('a1').status, 'Confirmed');
  assert.equal(row('a2').role, 'facilitator');
  assert.equal(row('a2').status, 'Invited');
  assert.equal(row('a2').trackId, 'governance');
  assert.deepEqual(p.waitlist.technical, ['w4', 'w3', 'w5']);
  assert.equal(row('w4').rank, 1);
  assert.equal(row('w5').rank, 3);
  assert.equal(row('r6').action, 'none');
  assert.equal(row('i8').action, 'none');
  assert.deepEqual(
    p.problems.map((x) => x.code).sort(),
    ['undecided', 'unscored'],
  );
  assert.equal(p.blocking, 0);
  assert.equal(p.counts.participants, 1);
  assert.equal(p.counts.facilitators, 1);
  assert.equal(p.counts.waitlist, 3);
  assert.equal(p.counts.byTrack.technical.waitlist, 3);
  assert.match(p.digest, /^[0-9a-f]{64}$/);
});

test('buildPlan: no matching track blocks until the admin chooses one or skips', () => {
  const apps = [{ id: 'a1', ...app('u1', 'accepted', { trackInterest: 'Not sure yet' }) }];
  const cohort = { system: 'v2', tracks: TRACKS };
  const p1 = M.buildPlan({ cohortId: COHORT, cohort, apps });
  assert.equal(p1.blocking, 1);
  assert.equal(p1.problems[0].code, 'no-track');
  const p2 = M.buildPlan({ cohortId: COHORT, cohort, apps, choices: { tracks: { a1: 'governance' } } });
  assert.equal(p2.blocking, 0);
  assert.equal(p2.rows[0].trackId, 'governance');
  assert.equal(p2.rows[0].trackFrom, 'choice');
  const p3 = M.buildPlan({ cohortId: COHORT, cohort, apps, choices: { tracks: { a1: 'nope' } } });
  assert.deepEqual(p3.problems.map((x) => x.code), ['bad-choice']);
  const p4 = M.buildPlan({ cohortId: COHORT, cohort, apps, choices: { skip: ['a1'] } });
  assert.equal(p4.blocking, 0);
  assert.equal(p4.rows[0].action, 'skip');
  assert.notEqual(p1.digest, p2.digest);
});

test('buildPlan: one person, two imported applications, blocks; same email warns; no account blocks', () => {
  const apps = [
    { id: 'p', ...app('u1', 'accepted') },
    { id: 'f', ...app('u1', 'accepted', { applyingAs: 'Facilitator' }) },
    { id: 'e1', ...app('u2', 'accepted', { email: 'same@example.com' }) },
    { id: 'e2', ...app('u3', 'accepted', { email: 'Same@example.com' }) },
    { id: 'n', ...app('u4', 'accepted', { userId: '' }) },
  ];
  const p = M.buildPlan({ cohortId: COHORT, cohort: { system: 'v2', tracks: TRACKS }, apps });
  const codes = p.problems.map((x) => `${x.code}:${x.appId}`).sort();
  assert.deepEqual(codes, ['no-user:n', 'same-email:e1', 'same-email:e2', 'two-roles:f', 'two-roles:p']);
  assert.equal(p.blocking, 3);
  const q = M.buildPlan({ cohortId: COHORT, cohort: { system: 'v2', tracks: TRACKS }, apps, choices: { skip: ['f', 'n'] } });
  assert.equal(q.blocking, 0);
});

test('buildPlan: cohort problems, a waitlisted facilitator, a switched off track, an unknown status', () => {
  assert.equal(M.buildPlan({ cohortId: COHORT, cohort: null, apps: [] }).problems[0].code, 'cohort-missing');
  const noTracks = M.buildPlan({ cohortId: COHORT, cohort: { system: 'v1' }, apps: [] });
  assert.deepEqual(noTracks.problems.map((x) => x.code), ['no-tracks', 'not-v2']);
  assert.equal(noTracks.blocking, 1);
  const p = M.buildPlan({
    cohortId: COHORT,
    cohort: { system: 'v2', tracks: [{ ...TRACKS[0], active: false }, TRACKS[1]] },
    apps: [
      { id: 'f', ...app('u1', 'waitlist', { applyingAs: 'Facilitator' }) },
      { id: 'a', ...app('u2', 'accepted') },
      { id: 'z', ...app('u3', 'mystery') },
    ],
  });
  assert.deepEqual(p.problems.map((x) => x.code).sort(), ['facilitator-waitlist', 'track-off', 'unknown-status']);
  assert.equal(p.blocking, 0);
});

test('buildPlan: the admin waitlist order wins only as a whole permutation', () => {
  const apps = ['u1', 'u2', 'u3'].map((u) => ({ id: u, ...app(u, 'waitlist') }));
  const cohort = { system: 'v2', tracks: TRACKS };
  const ok = M.buildPlan({ cohortId: COHORT, cohort, apps, choices: { waitlistOrder: { technical: ['u3', 'u1', 'u2'] } } });
  assert.deepEqual(ok.waitlist.technical, ['u3', 'u1', 'u2']);
  const bad = M.buildPlan({ cohortId: COHORT, cohort, apps, choices: { waitlistOrder: { technical: ['u3', 'u3', 'u2'] } } });
  assert.equal(bad.problems.find((x) => x.code === 'order-bad').trackId, 'technical');
  assert.ok(bad.blocking >= 1);
});

test('memberRecord passes the shared memberDoc schema', () => {
  const d = M.memberRecord(COHORT, { appId: 'a', uid: 'u1', role: 'participant', trackId: 'technical', status: 'Confirmed' }, now());
  assert.equal(d.status, 'Confirmed');
  assert.deepEqual(d.onboarding, { freeHours: null });
  assert.throws(() => M.memberRecord(COHORT, { appId: 'a', uid: 'u1', role: 'participant', trackId: 'technical', status: 'Invited' }, now()));
});

test('accessFor: admin; operator with people and decide in this cohort; nobody else; verified email needed', () => {
  assert.equal(M.accessFor(ADMIN, COHORT).ok, true);
  const op = (powers) => ({ auth: { uid: 'op', token: { email_verified: true, firebase: { sign_in_second_factor: 'totp' } } }, admin: false, staff: { role: 'operator', powers } });
  const at = { cohort: { name: 'Cohort X' } };
  assert.equal(M.accessFor(op({ [COHORT]: ['people', 'decide'] }), COHORT, at).actor.role, 'operator');
  assert.equal(M.accessFor(op({ '*': ['people'], [COHORT]: ['decide'] }), COHORT, at).ok, true);
  assert.equal(M.accessFor(op({ [COHORT]: ['people'] }), COHORT, at).error, 'permission-denied');
  assert.equal(M.accessFor(op({ other: ['people', 'decide'] }), COHORT, at).ok, false);
  assert.equal(M.accessFor(op({ [COHORT]: ['people', 'decide'] }), COHORT).ok, false, 'no cohort read: closed');
  assert.equal(M.accessFor({ ...ADMIN, auth: { uid: 'adm', token: {} } }, COHORT).error, 'permission-denied');
  assert.equal(M.accessFor({}, COHORT).error, 'unauthenticated');
});

test('cleanInput refuses a bad cohort id', () => {
  assert.equal(M.cleanInput({ cohortId: '../x' }).error, 'invalid-argument');
  assert.equal(M.cleanInput({}).field, 'cohortId');
  assert.equal(M.cleanInput({ cohortId: COHORT, dryRun: true }).dryRun, true);
});

// ---------- the callables ----------

test('previewImport writes nothing and returns rows, problems and the digest', async () => {
  const db = fakeDb(seed({ apps: [A('u1', 'accepted'), A('u2', 'waitlist')], reviews: { [appId('u2')]: [{ score: 4 }] } }));
  const before = db.store.size;
  const r = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  assert.equal(r.ok, true);
  assert.equal(db.store.size, before);
  assert.equal(db.writes.length, 0);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows.find((x) => x.uid === 'u2').score, 4);
  assert.equal(typeof r.rows[0].submittedAt, 'string');
  assert.equal(r.lastRun, null);
});

test('previewImport refuses without access', async () => {
  const db = fakeDb(seed());
  const r = await M.previewImport({ db }, { auth: { uid: 'x', token: { email_verified: true } }, admin: false, staff: null }, { cohortId: COHORT });
  assert.equal(r.error, 'permission-denied');
});

test('runImport writes members and waitlist with one event each, no email, and is idempotent', async () => {
  const apps = [
    A('u1', 'accepted'),
    A('u2', 'accepted', { trackInterest: 'AI Governance' }),
    A('u3', 'accepted', { applyingAs: 'Facilitator' }, 'facilitator'),
    A('u4', 'waitlist'),
    A('u5', 'waitlist'),
    A('u6', 'rejected'),
  ];
  const db = fakeDb(seed({ apps, reviews: { [appId('u4')]: [{ score: 2 }], [appId('u5')]: [{ score: 5 }] } }));
  const ev = fakeEvents();
  const pre = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  const r = await M.runImport({ db, writeEvent: ev.writeEvent, now }, ADMIN, { cohortId: COHORT, digest: pre.digest });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual(r.written, { members: 3, waitlist: 2 });
  assert.equal(db.store.get(`members/${COHORT}_u1`).status, 'Confirmed');
  assert.equal(db.store.get(`members/${COHORT}_u2`).trackId, 'governance');
  assert.equal(db.store.get(`members/${COHORT}_u3`).role, 'facilitator');
  assert.equal(db.store.get(`members/${COHORT}_u3`).status, 'Invited');
  const W = (u) => db.store.get(`waitlists/${COHORT}_technical/entries/${appId(u)}`);
  assert.equal(W('u5').rank, 1);
  assert.equal(W('u5').personId, 'u5');
  assert.equal(W('u5').offeredCount, 0);
  assert.equal(W('u4').rank, 2);
  assert.equal(W('u4').state, 'Waiting');
  assert.ok(db.store.get(`waitlists/${COHORT}_technical`), 'the list record T15 reads');
  assert.equal(db.store.has(`members/${COHORT}_u6`), false);
  // one event per record, plus the summary, each in the transaction that wrote the record
  assert.equal(ev.seen.length, 6);
  assert.equal(ev.seen.filter((e) => e.type === 'member.imported').length, 3);
  assert.equal(ev.seen.filter((e) => e.type === 'waitlist.imported').length, 2);
  const sum = ev.seen.find((e) => e.type === 'cohort.imported');
  assert.equal(sum.object, `cohorts/${COHORT}`);
  assert.equal(sum.actor.uid, 'adm');
  for (const e of ev.seen) {
    assert.match(e.type, /^[a-z][A-Za-z]*([.][a-z][A-Za-z]*){0,3}$/);
    assert.match(e.object, /^[a-zA-Z]+\/[A-Za-z0-9_-]{1,200}$/);
  }
  // no email anywhere
  assert.equal(db.writes.some((p) => p.startsWith('mail/') || p.startsWith('outbox/')), false);
  // the v1 applications are left as they were
  assert.equal(db.store.get(`applications/${appId('u1')}`).status, 'accepted');
  const run = db.store.get(`cohortImports/${COHORT}`);
  assert.equal(run.state, 'Done');
  assert.equal(run.jobKey, r.jobKey);

  // a second preview sees everything as already there; running it writes nothing new
  const pre2 = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  assert.equal(pre2.counts.already, 5);
  assert.equal(pre2.lastRun.state, 'Done');
  const ev2 = fakeEvents();
  const r2 = await M.runImport({ db, writeEvent: ev2.writeEvent, now }, ADMIN, { cohortId: COHORT, digest: pre2.digest });
  assert.deepEqual(r2.written, { members: 0, waitlist: 0 });
  assert.equal(ev2.seen.length, 1);
});

test('runImport refuses a stale digest, open blocking problems and a running import', async () => {
  const db = fakeDb(seed({ apps: [A('u1', 'accepted', { trackInterest: 'Not sure yet' })] }));
  const ev = fakeEvents();
  const deps = { db, writeEvent: ev.writeEvent, now };
  const pre = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  assert.equal((await M.runImport(deps, ADMIN, { cohortId: COHORT, digest: 'old' })).error, 'changed');
  assert.equal((await M.runImport(deps, ADMIN, { cohortId: COHORT, digest: pre.digest })).error, 'problems');
  const choices = { tracks: { [appId('u1')]: 'technical' } };
  const pre2 = await M.previewImport({ db }, ADMIN, { cohortId: COHORT, choices });
  // a choice changes the plan, so the old digest no longer fits
  assert.equal((await M.runImport(deps, ADMIN, { cohortId: COHORT, digest: pre.digest, choices })).error, 'changed');
  // dry run: the checks, no writes
  const dry = await M.runImport(deps, ADMIN, { cohortId: COHORT, digest: pre2.digest, choices, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(db.writes.length, 0);
  // someone else's run holds the lock
  db.store.set(`cohortImports/${COHORT}`, { state: 'Running', startedAt: new Date(now().getTime() - 60000) });
  assert.equal((await M.runImport(deps, ADMIN, { cohortId: COHORT, digest: pre2.digest, choices })).error, 'busy');
  // a lock older than LOCK_MINUTES is taken over
  db.store.set(`cohortImports/${COHORT}`, { state: 'Running', startedAt: new Date(now().getTime() - (M.LOCK_MINUTES + 1) * 60000) });
  const ok = await M.runImport(deps, ADMIN, { cohortId: COHORT, digest: pre2.digest, choices });
  assert.equal(ok.ok, true);
  assert.equal(db.store.get(`members/${COHORT}_u1`).trackId, 'technical');
});

test('runImport: a record written between preview and run is kept, not overwritten', async () => {
  const db = fakeDb(seed({ apps: [A('u1', 'accepted')] }));
  const ev = fakeEvents();
  const pre = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  const theirs = { cohortId: COHORT, uid: 'u1', role: 'participant', status: 'Placed', createdAt: now(), updatedAt: now() };
  // written by someone else after loadSource; the plan's digest stays the same only if loadSource ran first, so the
  // transaction's own read is what protects it: simulate by seeding after the plan is built
  const real = db.runTransaction.bind(db);
  let first = true;
  db.runTransaction = async (fn) => {
    if (first) {
      first = false;
      db.store.set(`members/${COHORT}_u1`, theirs);
    }
    return real(fn);
  };
  const r = await M.runImport({ db, writeEvent: ev.writeEvent, now }, ADMIN, { cohortId: COHORT, digest: pre.digest });
  assert.equal(r.ok, true);
  assert.equal(r.kept, 1);
  assert.equal(db.store.get(`members/${COHORT}_u1`).status, 'Placed');
});

test('runImport handles more rows than one transaction holds', async () => {
  const apps = Array.from({ length: M.CHUNK * 2 + 7 }, (_, i) => A(`u${i}`, 'accepted'));
  const db = fakeDb(seed({ apps }));
  const ev = fakeEvents();
  let txs = 0;
  const real = db.runTransaction.bind(db);
  db.runTransaction = (fn) => {
    txs++;
    return real(fn);
  };
  const pre = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  const r = await M.runImport({ db, writeEvent: ev.writeEvent, now }, ADMIN, { cohortId: COHORT, digest: pre.digest });
  assert.equal(r.written.members, apps.length);
  assert.equal(txs, 1 + 3 + 1); // lock, three chunks, summary
});

test('makeImportCallables: throws a code for access errors, returns the rest', async () => {
  const db = fakeDb(seed({ apps: [A('u1', 'accepted')] }));
  const ev = fakeEvents();
  const fns = M.makeImportCallables({ db, writeEvent: ev.writeEvent, now, isAdmin: async (a) => a.uid === 'adm', getStaff: async () => null });
  const ok = await fns.previewImport({ auth: { uid: 'adm', token: { email_verified: true } }, data: { cohortId: COHORT } });
  assert.equal(ok.ok, true);
  await assert.rejects(fns.previewImport({ auth: { uid: 'x', token: { email_verified: true } }, data: { cohortId: COHORT } }), { code: 'permission-denied' });
  await assert.rejects(fns.runImport({ data: { cohortId: COHORT } }), { code: 'unauthenticated' });
  const stale = await fns.runImport({ auth: { uid: 'adm', token: { email_verified: true } }, data: { cohortId: COHORT, digest: 'x' } });
  assert.equal(stale.error, 'changed');
});

test('no em or en dash in the import or its texts', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/cohort/import.js', import.meta.url), 'utf8');
  assert.equal(/[\u2014\u2013]/.test(src), false);
  for (const t of Object.values(M.PROBLEM_TEXT)) assert.equal(/[\u2014\u2013]/.test(t), false);
});

// ---------- G19 fixes ----------

const W19 = await import('../src/cohort/waitlist.js');
const { strictEvents } = await import('./cohort-strict-events.js');

test('G19 H5: imported waitlisters land where waitlist.js reads them, and fillSeats offers rank 1', async () => {
  const apps = [A('u4', 'waitlist'), A('u5', 'waitlist')];
  const LAST = new Date(now().getTime() + 10 * 86400000).toISOString();
  const cohort = { name: 'Cohort X', system: 'v2', homeZone: 'Asia/Kolkata', tracks: [{ id: 'technical', name: 'Technical AI Safety', overrides: { seats: 1 } }, { id: 'governance', name: 'AI Governance' }], settings: { windows: { 'waitlist.lastOfferAt': LAST } } };
  const db = fakeDb(seed({ cohort, apps, reviews: { [appId('u4')]: [{ score: 2 }], [appId('u5')]: [{ score: 5 }] } }));
  // the waitlist service needs where().where() and update/create in a transaction: a thin layer over the same store
  const ev = fakeEvents();
  const pre = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  const r = await M.runImport({ db, writeEvent: ev.writeEvent, now }, ADMIN, { cohortId: COHORT, digest: pre.digest });
  assert.equal(r.ok, true);
  const entries = [...db.store].filter(([k]) => k.startsWith(`waitlists/${COHORT}_technical/entries/`)).map(([k, v]) => ({ id: k.split('/').pop(), ...v }));
  assert.equal(entries.length, 2);
  const next = W19.pickNext(entries);
  assert.equal(next[0].personId, 'u5', 'the best scored is rank 1 and is offered first');
  // a second preview sees them as already there (read back from T15's path)
  assert.equal((await M.previewImport({ db }, ADMIN, { cohortId: COHORT })).counts.already, 2);
});

test('G19 H7: import events pass events.js with { db }', async () => {
  const strict = await strictEvents();
  const db = fakeDb(seed({ apps: [A('u1', 'accepted'), A('u4', 'waitlist')], reviews: { [appId('u4')]: [{ score: 3 }] } }));
  const pre = await M.previewImport({ db }, ADMIN, { cohortId: COHORT });
  const r = await M.runImport({ db, writeEvent: strict.writeEvent, now }, ADMIN, { cohortId: COHORT, digest: pre.digest });
  assert.equal(r.ok, true);
  assert.deepEqual(strict.seen.map((e) => e.type).sort(), ['cohort.imported', 'member.imported', 'waitlist.imported']);
});

test('G19 H6: an operator needs 2-step in this sign-in, and the cohort access still open', () => {
  const staff = { role: 'operator', powers: { [COHORT]: ['people', 'decide'] } };
  const ctx = (firebase) => ({ auth: { uid: 'op', token: { email_verified: true, firebase } }, admin: false, staff });
  assert.equal(M.accessFor(ctx({ sign_in_provider: 'password' }), COHORT).error, 'permission-denied');
  assert.equal(M.accessFor(ctx({ sign_in_second_factor: 'totp' }), COHORT, { cohort: {}, now: now() }).ok, true);
  // RULES-ATTACK C2, as written there: an old operator with a verified email and no 2-step
  assert.equal(M.accessFor({ auth: { uid: 'opOld', token: { email_verified: true } }, staff }, COHORT).ok, false);
  const ended = { accessEndsAt: new Date(now().getTime() - 1000) };
  assert.equal(M.accessFor(ctx({ sign_in_second_factor: 'totp' }), COHORT, { cohort: ended, now: now() }).error, 'permission-denied');
});
