// node --test test/cohort-decisions.test.js   Decisions in batches (src/cohort/decisions.js, task T12), offline: a small
// in-memory Firestore with transactions and queries, a fake scheduler, the real events.js check. No emulator, no network.
// Written by G19 for the REVIEW-CODE.md fixes: test mode by default (H1), the bound writeEvent (H7), 2-step and access
// end for operators (H6), T15's waitlist shape (H5, C14), facts in the outbox instead of mail/ (C16, C17).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/cohort/testkit/shared-hook.js';

const D = await import('../src/cohort/decisions.js');
const { strictEvents } = await import('./cohort-strict-events.js');
const { waitlistEntryDoc } = await import('../../../shared/schemas/cohort.js');
const W = await import('../src/cohort/waitlist.js');

const clone = (v) => structuredClone(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const merge = (a, b) => ({ ...(isObj(a) ? clone(a) : {}), ...clone(b) });

function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const depth = (p) => p.split('/').length;
  const snap = (path) => ({ exists: store.has(path), id: path.split('/').pop(), data: () => (store.has(path) ? clone(store.get(path)) : undefined) });
  const doc = (path) => ({ path, id: path.split('/').pop(), kind: 'doc', get: async () => snap(path) });
  const query = (c, filters = []) => ({
    kind: 'query',
    where: (f, op, v) => query(c, [...filters, [f, op, v]]),
    get: async () => {
      const docs = [...store.keys()]
        .filter((k) => k.startsWith(`${c}/`) && depth(k) === depth(c) + 1)
        .filter((k) => filters.every(([f, op, v]) => (op === 'in' ? v.includes(store.get(k)[f]) : store.get(k)[f] === v)))
        .sort()
        .map(snap);
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  return {
    store,
    doc,
    collection: (c) => ({ doc: (id) => doc(`${c}/${id}`), ...query(c) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return r.kind === 'doc' ? snap(r.path) : r.get();
        },
        set: (r, d, o) => writes.push(['set', r.path, d, o]),
        update: (r, d) => writes.push(['update', r.path, d]),
        create: (r, d) => writes.push(['create', r.path, d]),
      };
      const out = await fn(tx);
      for (const [op, p, d, o] of writes) {
        if (op === 'create' && store.has(p)) throw new Error(`exists: ${p}`);
        store.set(p, op === 'update' || o?.merge ? merge(store.get(p), d) : clone(d));
      }
      return out;
    },
  };
}

const NOW = Date.parse('2030-02-01T06:00:00Z');
const DAY = 86400000;
const C = 'c-dec';
const cohortDoc = (over = {}) => ({
  name: 'Test cohort',
  system: 'v2',
  homeZone: 'Asia/Kolkata',
  confirmDeadlineAt: new Date(NOW + 5 * DAY).toISOString(),
  tracks: [{ id: 'tech', name: 'Technical AI Safety' }],
  settings: {},
  ...over,
});
const app = (id, status, more = {}) => [`applications/${id}`, { cohortId: C, trackId: 'tech', personId: `u-${id}`, name: `Person ${id}`, email: `${id}@example.com`, status, score: 4, version: 1, ...more }];
const ADMIN = { uid: 'adm', token: { admin: true, email_verified: true, email: 'adm@example.org' } };

async function rig({ cohort = cohortDoc(), apps = [app('a1', 'Accepted'), app('w1', 'Waitlisted')], extra = {} } = {}) {
  const db = fakeDb({ [`cohorts/${C}`]: cohort, ...Object.fromEntries(apps), ...extra });
  const strict = await strictEvents();
  let clock = NOW;
  const jobs = [];
  const svc = D.createDecisions({ db, writeEvent: strict.writeEvent, schedule: async (j) => jobs.push(j), now: () => clock, logger: { info() {}, warn() {}, error() {} } });
  return { db, svc, strict, jobs, tick: (ms) => (clock += ms) };
}

async function sendAndRun(r, auth = ADMIN) {
  const p = await r.svc.preview({ auth, cohortId: C, trackId: 'tech' });
  const s = await r.svc.send({ auth, cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety', previewKey: p.previewKey });
  r.tick(20000);
  return r.svc.run({ batchId: s.batchId });
}

test('G19 H1: a cohort with no testMode field is in test mode (warning, batch and outbox rows)', async () => {
  const s = D.summarise({ cohort: cohortDoc(), cohortId: C, trackId: 'tech', apps: [], now: NOW });
  assert.equal(s.testMode, true);
  assert.ok(s.warnings.some((w) => w.code === 'testMode'));
  assert.equal(D.summarise({ cohort: cohortDoc({ testMode: false }), cohortId: C, trackId: 'tech', apps: [], now: NOW }).testMode, false);
  assert.equal(D.summarise({ cohort: cohortDoc({ testMode: { all: true, 'auto.decisionEmails': false } }), cohortId: C, trackId: 'tech', apps: [], now: NOW }).testMode, false);
  const r = await rig();
  await sendAndRun(r);
  const rows = [...r.db.store].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => v);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.testMode === true));
});

test('G19 H7 and C16: a sent batch logs every change through events.js and queues facts, not mail/', async () => {
  const r = await rig();
  const out = await sendAndRun(r);
  assert.equal(out.state, 'Sent');
  assert.ok(r.strict.seen.length >= 5);
  assert.ok(r.strict.seen.every((e) => e.cohortId === C));
  assert.equal([...r.db.store.keys()].some((k) => k.startsWith('mail/')), false, 'nothing straight to mail/');
  const acc = [...r.db.store.values()].find((v) => v.templateKey === 'cohort-decision-accepted');
  assert.equal(acc.toPersonId, 'u-a1');
  assert.equal(acc.data.confirmDeadlineAt, new Date(NOW + 5 * DAY).toISOString(), 'the instant');
  assert.match(acc.data.confirmPath, /^\/account\/confirm\?offer=/);
  assert.equal(acc.data.firstName, 'Person');
  assert.equal(r.jobs[0].task, 'decisionsRun', 'a T04 job name, no dots');
});

test('G19 C14: a Waitlisted decision writes T15\'s entry shape where waitlist.js reads it, and fillSeats can offer it', async () => {
  const r = await rig();
  await sendAndRun(r);
  const path = `waitlists/${C}_tech/entries/w1`;
  const e = r.db.store.get(path);
  assert.ok(waitlistEntryDoc.safeParse(e).success, JSON.stringify(waitlistEntryDoc.safeParse(e).error?.issues));
  assert.equal(e.offeredCount, 0);
  assert.equal(W.pickNext([{ id: 'w1', ...e }]).length, 1);
});

test('G19 H6: an operator needs a second factor in this sign-in and the cohort access still open', async () => {
  const staff = { 'staff/op': { role: 'operator', powers: { [C]: ['decide', 'approve'] } } };
  const op = (factor) => ({ uid: 'op', token: { email_verified: true, email: 'op@example.org', firebase: factor ? { sign_in_second_factor: 'totp' } : { sign_in_provider: 'password' } } });
  let r = await rig({ extra: staff });
  await assert.rejects(r.svc.preview({ auth: op(false), cohortId: C, trackId: 'tech' }), (e) => e.code === 'permission-denied');
  assert.equal((await r.svc.preview({ auth: op(true), cohortId: C, trackId: 'tech' })).track.id, 'tech');
  r = await rig({ cohort: cohortDoc({ accessEndsAt: new Date(NOW - DAY).toISOString() }), extra: staff });
  await assert.rejects(r.svc.preview({ auth: op(true), cohortId: C, trackId: 'tech' }), (e) => e.code === 'permission-denied');
});

// sim S1: a cohort made on the setup screens has no homeZone of its own; the org zone lives in settings/org
test('FX5: the home zone comes from settings/org (else Asia/Kolkata), never a noZone block', async () => {
  const noZone = cohortDoc({ homeZone: undefined });
  assert.equal(D.summarise({ cohort: noZone, cohortId: C, trackId: 'tech', apps: [app('a1', 'Accepted')[1]].map((a) => ({ id: 'a1', ...a })), now: NOW }).homeZone, 'Asia/Kolkata');
  assert.equal(D.summarise({ cohort: noZone, cohortId: C, trackId: 'tech', apps: [], now: NOW, homeZone: 'Europe/London' }).homeZone, 'Europe/London');
  const r = await rig({ cohort: noZone, extra: { 'settings/org': { homeZone: 'Asia/Dubai' } } });
  const p = await r.svc.preview({ auth: ADMIN, cohortId: C, trackId: 'tech' });
  assert.ok(!p.blocks.some((b) => b.code === 'noZone'), JSON.stringify(p.blocks));
  const out = await sendAndRun(r);
  assert.equal(out.state, 'Sent');
  assert.equal([...r.db.store.values()].find((v) => v.templateKey === 'cohort-decision-accepted').zoneUsed, 'Asia/Dubai');
});

// B9 and E22: an acceptance in week 1, after the cohort's confirm deadline, still goes out, with its own reply time
test('FX5: a week 1 late acceptance gets waitlist.replyHours to confirm; after week 1 the deadline blocks', async () => {
  const firstWeek = NOW + 2 * DAY;
  const late = cohortDoc({ confirmDeadlineAt: new Date(NOW - DAY).toISOString(), settings: { windows: { 'cohort.firstWeekStart': new Date(firstWeek).toISOString() } } });
  const s = D.summarise({ cohort: late, cohortId: C, trackId: 'tech', apps: [{ id: 'a1', ...app('a1', 'Accepted')[1] }], now: NOW });
  assert.deepEqual(s.blocks, []);
  assert.ok(s.warnings.some((w) => w.code === 'lateAcceptance'));
  assert.equal(s.deadlineAt, NOW + 48 * 3600e3);
  const after = D.summarise({ cohort: late, cohortId: C, trackId: 'tech', apps: [{ id: 'a1', ...app('a1', 'Accepted')[1] }], now: firstWeek + 8 * DAY });
  assert.ok(after.blocks.some((b) => b.code === 'deadlinePassed'));
  // the person's own zone (users/{uid}.tz) is the zone of the deadline in their email
  const r = await rig({ cohort: late, apps: [app('a1', 'Accepted')], extra: { 'users/u-a1': { tz: 'America/New_York' } } });
  await sendAndRun(r);
  const row = [...r.db.store.values()].find((v) => v.templateKey === 'cohort-decision-accepted');
  assert.equal(row.zoneUsed, 'America/New_York');
  assert.equal(row.data.confirmDeadlineAt, new Date(NOW + 48 * 3600e3).toISOString());
  assert.equal(r.db.store.get(`offers/${C}__a1__decision`).expiresAt.getTime?.() ?? +new Date(r.db.store.get(`offers/${C}__a1__decision`).expiresAt), NOW + 48 * 3600e3);
});
