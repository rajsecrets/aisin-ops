// npm test   The cohort job runner (src/cohort/jobs.js), offline: an in-memory Firestore with transactions, a fake
// Cloud Tasks queue and a fake event writer. No network, no emulator, no Google.
// Covers: one task per key, old versions do nothing (I42), the three modes, Ask me first approvals (I30), dry run,
// test mode (LOGIC 3.3 rule 8), rate limits, retries with backoff and their 24 hour limit (E72), the 30 day hop,
// leases, cancel and the once-per-period scheduler.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createJobRunner, MODE, STATUS, LIMITS, RetryLater, PermanentError, backoffMs, retryAfterMs, isRetryable,
  normaliseMode, automationMode, testModeOn, testModeMessage, testAddress, takeRate, toMs, MAX_AHEAD_MS,
} from '../src/cohort/jobs.js';
import { jobKey, taskName, eventIdFor } from '../src/cohort/keys.js';
// the repo's settings table (the functions get a copy through tools/bundle-shared.mjs)
import { getSetting as realGetSetting } from '../../../shared/settings.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2026-11-03T04:00:00Z');

// ---------- fakes ----------

const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const merge = (a, b) => {
  const out = isObj(a) ? clone(a) : {};
  for (const [k, v] of Object.entries(b)) out[k] = clone(v);
  return out;
};

function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  let auto = 0;
  const snap = (path) => {
    const has = store.has(path);
    const d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), data: () => d };
  };
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const db = {
    store,
    commits: 0,
    doc: ref,
    collection: (c) => ({ doc: (id) => ref(`${c}/${id ?? `auto${++auto}`}`) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return snap(r.path);
        },
        set: (r, data, opts) => writes.push(['set', r.path, data, opts]),
        update: (r, data) => writes.push(['update', r.path, data]),
        create: (r, data) => writes.push(['create', r.path, data]),
      };
      const out = await fn(tx);
      for (const [op, p] of writes) {
        if (op === 'create' && store.has(p)) throw Object.assign(new Error(`already exists: ${p}`), { code: 6 });
        if (op === 'update' && !store.has(p)) throw Object.assign(new Error(`no document: ${p}`), { code: 5 });
      }
      for (const [op, p, d, o] of writes) {
        if (op === 'set') store.set(p, o?.merge && store.has(p) ? merge(store.get(p), d) : clone(d));
        else if (op === 'update') store.set(p, merge(store.get(p), d));
        else store.set(p, clone(d));
      }
      if (writes.length) db.commits += 1;
      return out;
    },
  };
  return db;
}

function fakeQueue() {
  const tasks = new Map();
  return {
    tasks,
    deleted: [],
    async enqueue(payload, { id, scheduleTime }) {
      assert.match(id, /^[A-Za-z0-9_-]{1,500}$/, 'a Cloud Tasks id');
      assert.ok(scheduleTime instanceof Date);
      if (tasks.has(id)) throw Object.assign(new Error(`A task with ID ${id} already exists`), { code: 'functions/task-already-exists' });
      tasks.set(id, { payload: clone(payload), at: scheduleTime.getTime() });
    },
    async delete(id) {
      this.deleted.push(id);
      if (!tasks.delete(id)) throw Object.assign(new Error('not found'), { code: 'functions/not-found' });
    },
  };
}

// the shape of events.js writeEvent: queued in the transaction, keyed entries created (never twice)
function fakeWriteEvent(tx, input, { db }) {
  assert.ok(input.cohortId && input.type && input.object && input.actor, 'event has cohortId, type, object, actor');
  const ref = input.key ? db.collection('events').doc(eventIdFor(input.key)) : db.collection('events').doc();
  tx.create(ref, clone(input));
  return { id: ref.id };
}

const events = (db) => [...db.store].filter(([k]) => k.startsWith('events/')).map(([, v]) => v);
const ledger = (db, key) => db.store.get(`jobs/${taskName(key)}`);

// modes per key for the tests that pick them; the real table for defaults and locks
const modeStub = (modes) => (cohort, trackId, key) => (key in modes ? modes[key] : realGetSetting(cohort, trackId, key));

function setup({ modes = {}, cohort = {}, testRecipients, objects = {}, ...o } = {}) {
  const clock = { t: T0 };
  const db = fakeDb({
    'cohorts/c3': { name: 'Test cohort', ...cohort },
    'cohortPrivate/c3': { testRecipients: ['team@example.org'], ...(testRecipients ? { testRecipients } : {}) }, // server only
    'sessions/s1': { version: 2 },
    'sessions/s2': { version: 0 },
    ...objects,
  });
  const queue = fakeQueue();
  const logs = [];
  const runner = createJobRunner({
    db, queue, writeEvent: fakeWriteEvent, getSetting: modeStub(modes),
    now: () => clock.t, random: () => 0.5, logger: { info() {}, warn: (...a) => logs.push(a), error: (...a) => logs.push(a) }, ...o,
  });
  return { db, queue, runner, clock, logs };
}

const JOB = { job: 'feedbackOpen', objectRef: 'sessions/s1', version: 2, cohortId: 'c3', trackId: 'technical' };
const KEY = jobKey('s1', 'feedbackOpen', 2);

// ---------- helpers ----------

test('modes: both spellings read the same; locked keys and defaults come from the settings table', () => {
  assert.equal(normaliseMode('automatic'), MODE.AUTOMATIC);
  assert.equal(normaliseMode('AskFirst'), MODE.ASK);
  assert.equal(normaliseMode('ask'), MODE.ASK);
  assert.equal(normaliseMode('Off'), MODE.OFF);
  assert.throws(() => normaliseMode('sometimes'), PermanentError);
  assert.equal(automationMode({}, null, 'auto.decisionEmails', realGetSetting), MODE.ASK);
  assert.equal(automationMode({}, null, 'auto.facilitatorTraining', realGetSetting), MODE.OFF);
  assert.equal(automationMode({}, null, 'auto.feedbackOpen', realGetSetting), MODE.AUTOMATIC);
  assert.equal(automationMode({}, null, undefined, realGetSetting), MODE.AUTOMATIC, 'a rule, not an automation');
});

test('test mode: on unless the cohort turns it off, per automation when it says so', () => {
  assert.equal(testModeOn({}, 'auto.welcome'), true);
  assert.equal(testModeOn({ testMode: false }, 'auto.welcome'), false);
  assert.equal(testModeOn({ testMode: { all: false, 'auto.welcome': true } }, 'auto.welcome'), true);
  assert.equal(testModeOn({ testMode: { all: false } }, 'auto.digest'), false);
  assert.equal(testModeOn({ testMode: { 'auto.digest': false } }, 'auto.welcome'), true);
});

test('test mode message: to the team only, marked TEST, never the real person', () => {
  const m = testModeMessage({ to: 'asha@example.com', cc: ['x@example.com'], subject: 'Your group' }, ['team@example.org']);
  assert.deepEqual(m.to, ['team@example.org']);
  assert.deepEqual(m.cc, []);
  assert.equal(m.subject, 'TEST: Your group');
  assert.deepEqual(m.originalTo, ['asha@example.com']);
  assert.equal(testModeMessage(m, ['team@example.org']).subject, 'TEST: Your group', 'never TEST: TEST:');
  assert.throws(() => testModeMessage({ to: 'a@example.com' }, []), PermanentError);
  assert.throws(() => testModeMessage({ to: 'a@example.com' }, ['not an email']), PermanentError);
});

test('test address: the admin address with a plus tag', () => {
  assert.equal(testAddress('boss@example.org', 'Asha 1'), 'boss+asha1@example.org');
  assert.equal(testAddress('boss+old@example.org', 'p2'), 'boss+p2@example.org');
  assert.throws(() => testAddress('nope', 'p'), TypeError);
  assert.throws(() => testAddress('boss@example.org', '!!'), TypeError);
});

test('backoff: grows, stays under the cap, jitter inside the bounds', () => {
  const lo = backoffMs(1, { random: () => 0 });
  const hi = backoffMs(1, { random: () => 0.999 });
  assert.ok(lo >= 15000 && hi <= 30000);
  assert.ok(backoffMs(5, { random: () => 0.999 }) > backoffMs(2, { random: () => 0.999 }));
  assert.ok(backoffMs(40, { random: () => 0.999 }) <= 6 * HOUR);
});

test('retry after: ours, HTTP seconds, an HTTP date, Slack', () => {
  assert.equal(retryAfterMs(new RetryLater('x', { retryAfterMs: 5000 })), 5000);
  assert.equal(retryAfterMs({ headers: { 'retry-after': '30' } }), 30000);
  assert.equal(retryAfterMs({ response: { headers: new Map([['retry-after', '2']]) } }), 2000);
  assert.equal(retryAfterMs({ headers: { 'retry-after': new Date(T0 + 10000).toUTCString() } }, T0), 10000);
  assert.equal(retryAfterMs({ data: { retryAfter: 3 } }), 3000);
  assert.equal(retryAfterMs(new Error('x')), 0);
});

test('retryable: quotas and busy services yes, refusals and bad input no', () => {
  assert.equal(isRetryable(new RetryLater('x')), true);
  assert.equal(isRetryable(new PermanentError('x')), false);
  assert.equal(isRetryable({ status: 429 }), true);
  assert.equal(isRetryable({ status: 503 }), true);
  assert.equal(isRetryable({ code: 14 }), true, 'gRPC UNAVAILABLE');
  assert.equal(isRetryable({ status: 403, errors: [{ reason: 'rateLimitExceeded' }] }), true, 'Google quota');
  assert.equal(isRetryable({ status: 403, errors: [{ reason: 'forbidden' }] }), false);
  assert.equal(isRetryable({ data: { error: 'ratelimited' } }), true, 'Slack');
  assert.equal(isRetryable({ code: 'ECONNRESET' }), true);
  assert.equal(isRetryable({ status: 400 }), false);
  assert.equal(isRetryable(new Error('boom')), false);
});

test('time values: numbers, Dates, Timestamps and ISO strings', () => {
  assert.equal(toMs(T0), T0);
  assert.equal(toMs(new Date(T0)), T0);
  assert.equal(toMs({ toMillis: () => T0 }), T0);
  assert.equal(toMs(new Date(T0).toISOString()), T0);
  assert.equal(toMs(null), null);
});

test('register: refuses typos at start up, not at fire time', () => {
  const { runner } = setup();
  assert.throws(() => runner.register('Bad-name', { run() {} }), TypeError);
  assert.throws(() => runner.register('x', {}), TypeError);
  assert.throws(() => runner.register('x', { run() {}, automation: 'auto.nope' }), RangeError);
  assert.throws(() => runner.register('x', { run() {}, provider: 'fax' }), TypeError);
  assert.throws(() => runner.register('x', { run() {}, retries: 3 }), TypeError, 'unknown option');
  assert.throws(() => runner.register('x', { run() {}, approval: { kind: 'removal' } }), TypeError);
  runner.register('x', { run() {} });
  assert.throws(() => runner.register('x', { run() {} }), TypeError, 'twice');
});

// ---------- schedule ----------

test('schedule: one ledger entry and one task per key, however often it is called', async () => {
  const { db, queue, runner } = setup();
  runner.register('feedbackOpen', { run() {} });
  const a = await runner.schedule({ ...JOB, runAt: T0 + HOUR });
  const b = await runner.schedule({ ...JOB, runAt: T0 + HOUR });
  assert.equal(a.key, KEY);
  assert.equal(a.id, taskName(KEY));
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(queue.tasks.size, 1);
  assert.equal(queue.tasks.get(a.id).at, T0 + HOUR);
  assert.equal(ledger(db, KEY).status, STATUS.SCHEDULED);
  await assert.rejects(runner.schedule({ ...JOB, runAt: undefined }), PermanentError);
  await assert.rejects(runner.schedule({ ...JOB, objectRef: 'not a ref', runAt: T0 }), PermanentError);
  await assert.rejects(runner.schedule({ ...JOB, job: 'unknownJob', runAt: T0 }), PermanentError);
});

test('schedule: more than 30 days ahead hops until its time, then runs', async () => {
  const { queue, runner, clock } = setup();
  let runs = 0;
  runner.register('feedbackOpen', { run: () => { runs += 1; } });
  const runAt = T0 + 60 * DAY;
  const { id } = await runner.schedule({ ...JOB, runAt });
  assert.equal(queue.tasks.get(id).at, T0 + MAX_AHEAD_MS);
  clock.t = T0 + MAX_AHEAD_MS;
  const hop = await runner.dispatch(queue.tasks.get(id).payload);
  assert.equal(hop.status, 'hop');
  assert.equal(runs, 0);
  const next = [...queue.tasks.values()].find((t) => t.payload.hop === 1);
  assert.equal(next.at, T0 + 2 * MAX_AHEAD_MS);
  clock.t = runAt;
  const res = await runner.dispatch(next.payload);
  assert.equal(res.status, STATUS.DONE);
  assert.equal(runs, 1);
});

// ---------- dispatch ----------

test('dispatch: runs once; a second delivery of the same task does nothing', async () => {
  const { db, runner } = setup({ modes: { 'auto.feedbackReminder': 'automatic' } });
  const seen = [];
  runner.register('feedbackOpen', { automation: 'auto.feedbackReminder', run: (ctx) => { seen.push(ctx); return { opened: true }; } });
  const p = { ...JOB, runAt: T0 };
  const a = await runner.dispatch(p);
  const b = await runner.dispatch(p);
  assert.equal(a.status, STATUS.DONE);
  assert.deepEqual(a.result, { opened: true });
  assert.equal(b.status, STATUS.DONE);
  assert.equal(b.reason, 'duplicate');
  assert.equal(seen.length, 1);
  const ctx = seen[0];
  assert.equal(ctx.key, KEY);
  assert.equal(ctx.mode, MODE.AUTOMATIC);
  assert.equal(ctx.testMode, true);
  assert.equal(ctx.attempt, 1);
  assert.equal(ctx.cohort.name, 'Test cohort');
  assert.deepEqual(ctx.teamEmails, ['team@example.org']);
  assert.equal(ctx.actor, 'system');
  const l = ledger(db, KEY);
  assert.equal(l.status, STATUS.DONE);
  assert.deepEqual(l.result, { opened: true });
  assert.equal(l.attempts, 1);
});

test('dispatch: an old version or a deleted object does nothing (I42)', async () => {
  const { db, runner } = setup();
  let runs = 0;
  runner.register('feedbackOpen', { run: () => { runs += 1; } });
  const stale = await runner.dispatch({ ...JOB, version: 1, runAt: T0 });
  assert.equal(stale.status, STATUS.SKIPPED);
  assert.equal(stale.reason, 'stale');
  const gone = await runner.dispatch({ ...JOB, objectRef: 'sessions/nope', version: 0, runAt: T0 });
  assert.equal(gone.reason, 'gone');
  assert.equal(runs, 0);
  assert.equal(ledger(db, jobKey('s1', 'feedbackOpen', 1)).status, STATUS.SKIPPED);
});

test('dispatch: the object without a version field counts as version 0', async () => {
  const { runner } = setup({ objects: { 'sessions/s3': { startAt: T0 } } });
  runner.register('feedbackOpen', { run: () => 'ok' });
  assert.equal((await runner.dispatch({ ...JOB, objectRef: 'sessions/s3', version: 0, runAt: T0 })).status, STATUS.DONE);
});

test('dispatch: a custom version reader', async () => {
  const { runner } = setup();
  runner.register('weeklyEmail', { version: async () => 7, run: () => 'sent' });
  const p = { ...JOB, job: 'weeklyEmail', runAt: T0 };
  assert.equal((await runner.dispatch({ ...p, version: 6 })).reason, 'stale');
  assert.equal((await runner.dispatch({ ...p, version: 7 })).status, STATUS.DONE);
});

test('dispatch: mode Off does nothing; the mode is read when the job fires', async () => {
  const modes = { 'auto.missedEmail': 'off' };
  const { runner } = setup({ modes });
  let runs = 0;
  runner.register('missedEmail', { automation: 'auto.missedEmail', run: () => { runs += 1; } });
  const off = await runner.dispatch({ ...JOB, job: 'missedEmail', runAt: T0 });
  assert.equal(off.status, STATUS.SKIPPED);
  assert.equal(off.reason, 'off');
  assert.equal(runs, 0);
  modes['auto.missedEmail'] = 'Automatic';
  const on = await runner.dispatch({ ...JOB, job: 'missedEmail', objectRef: 'sessions/s2', version: 0, runAt: T0 });
  assert.equal(on.status, STATUS.DONE);
  assert.equal(runs, 1);
});

test('dispatch: a Locked automation stored as Off still runs (the real settings table)', async () => {
  const { runner } = setup({ cohort: { settings: { 'auto.feedbackOpen': 'off', automations: { 'auto.feedbackOpen': 'Off' } } } });
  let runs = 0;
  runner.register('feedbackOpen', { automation: 'auto.feedbackOpen', run: () => { runs += 1; } });
  assert.equal((await runner.dispatch({ ...JOB, runAt: T0 })).status, STATUS.DONE);
  assert.equal(runs, 1);
});

test('dispatch: a bad payload is dropped without a write; a missing cohort fails for good', async () => {
  const { db, runner } = setup();
  runner.register('feedbackOpen', { run() {} });
  const before = db.commits;
  assert.equal((await runner.dispatch({ job: 'feedbackOpen' })).status, 'invalid');
  assert.equal((await runner.dispatch(null)).status, 'invalid');
  assert.equal(db.commits, before);
  const res = await runner.dispatch({ ...JOB, cohortId: 'c9', runAt: T0 });
  assert.equal(res.status, STATUS.FAILED);
  const noHandler = await runner.dispatch({ ...JOB, job: 'neverRegistered', runAt: T0 });
  assert.equal(noHandler.status, STATUS.FAILED);
});

// ---------- Ask me first ----------

test('Ask me first: makes one Waiting approval with the plan, runs nothing until the team decides', async () => {
  const { db, runner } = setup({ modes: { 'auto.removeOutOfReach': 'AskFirst' } });
  let runs = 0;
  runner.register('removeOutOfReach', {
    automation: 'auto.removeOutOfReach',
    approval: { kind: 'removal', power: 'people' },
    plan: (ctx) => ({ remove: ctx.objectId, dry: ctx.dryRun }),
    run: (ctx) => { runs += 1; assert.deepEqual(ctx.actor, { uid: 'adm1', role: 'admin' }); return 'removed'; },
  });
  const p = { ...JOB, job: 'removeOutOfReach', objectRef: 'sessions/s1', runAt: T0 };
  const a = await runner.dispatch(p);
  const b = await runner.dispatch(p);
  assert.equal(a.status, STATUS.WAITING);
  assert.equal(a.approvalId, 'removal_sessions_s1');
  assert.equal(b.reason, 'already waiting');
  assert.equal(runs, 0);
  const ap = db.store.get('approvals/removal_sessions_s1');
  assert.equal(ap.state, 'Waiting');
  assert.equal(ap.powerNeeded, 'people');
  assert.deepEqual(ap.prepared, { remove: 's1', dry: true });
  assert.equal(events(db).filter((e) => e.type === 'approval.create').length, 1);

  const done = await runner.approve('removal_sessions_s1', { uid: 'adm1', role: 'admin' });
  assert.equal(done.status, STATUS.DONE);
  assert.equal(runs, 1);
  assert.equal(db.store.get('approvals/removal_sessions_s1').state, 'Done');
  const ev = events(db).find((e) => e.type === 'approval.done');
  assert.deepEqual(ev.actor, { uid: 'adm1', role: 'admin' });
  assert.equal((await runner.approve('removal_sessions_s1', { uid: 'adm1' })).status, STATUS.SKIPPED, 'decided once');
  assert.equal(runs, 1);
  assert.equal((await runner.dispatch(p)).status, STATUS.DONE, 'a late redelivery does nothing');
  assert.equal(runs, 1);
});

test('Ask me first: a newer version replaces the Waiting item instead of adding a second (I30)', async () => {
  const { db, runner } = setup({ modes: { 'auto.publishGroups': 'AskFirst' } });
  runner.register('publishGroups', { automation: 'auto.publishGroups', approval: { kind: 'publishGroups', power: 'groups' }, run: () => 'published' });
  await runner.dispatch({ ...JOB, job: 'publishGroups', version: 2, runAt: T0 });
  db.store.set('sessions/s1', { version: 3 });
  await runner.dispatch({ ...JOB, job: 'publishGroups', version: 3, runAt: T0 });
  const items = [...db.store.keys()].filter((k) => k.startsWith('approvals/'));
  assert.equal(items.length, 1);
  assert.equal(db.store.get(items[0]).version, 3);
  assert.equal(events(db).filter((e) => e.type === 'approval.update').length, 1);
});

test('Ask me first: turning the automation Off before the decision stops it', async () => {
  const modes = { 'auto.didNotComplete': 'AskFirst' };
  const { runner } = setup({ modes });
  let runs = 0;
  runner.register('didNotComplete', { automation: 'auto.didNotComplete', approval: { kind: 'didNotComplete', power: 'certificates' }, run: () => { runs += 1; } });
  const a = await runner.dispatch({ ...JOB, job: 'didNotComplete', runAt: T0 });
  modes['auto.didNotComplete'] = 'Off';
  const r = await runner.approve(a.approvalId, { uid: 'adm1' });
  assert.equal(r.reason, 'off');
  assert.equal(runs, 0);
});

test('Ask me first: an approval for another version does not run this one', async () => {
  const { db, runner } = setup({ modes: { 'auto.moveNextCohort': 'AskFirst' } });
  let runs = 0;
  runner.register('moveNextCohort', { automation: 'auto.moveNextCohort', approval: { kind: 'nextCohort', power: 'groups' }, run: () => { runs += 1; } });
  const a = await runner.dispatch({ ...JOB, job: 'moveNextCohort', runAt: T0 });
  db.store.set('sessions/s1', { version: 3 }); // the thing moved on after the item was made
  const r = await runner.approve(a.approvalId, { uid: 'adm1' });
  assert.equal(r.reason, 'stale');
  assert.equal(runs, 0);
  await assert.rejects(runner.approve('nope', { uid: 'adm1' }), PermanentError);
});

// ---------- dry run ----------

test('dry run: reads everything, writes nothing, says what would happen', async () => {
  const { db, queue, runner } = setup({ modes: { 'auto.weeklyEmail': 'automatic', 'auto.removeOutOfReach': 'ask', 'auto.digest': 'off' } });
  let runs = 0;
  runner.register('weeklyEmail', { automation: 'auto.weeklyEmail', plan: (ctx) => ({ to: 8, testMode: ctx.testMode, dry: ctx.dryRun }), run: () => { runs += 1; } });
  runner.register('removeOutOfReach', { automation: 'auto.removeOutOfReach', run: () => { runs += 1; } });
  runner.register('digest', { automation: 'auto.digest', run: () => { runs += 1; } });
  const before = JSON.stringify([...db.store]);
  const commits = db.commits;
  const a = await runner.dryRun({ ...JOB, job: 'weeklyEmail' });
  assert.equal(a.would, 'run');
  assert.deepEqual(a.plan, { to: 8, testMode: true, dry: true });
  assert.equal((await runner.dryRun({ ...JOB, job: 'removeOutOfReach' })).would, 'ask');
  assert.equal((await runner.dryRun({ ...JOB, job: 'digest' })).reason, 'off');
  assert.equal((await runner.dryRun({ ...JOB, job: 'weeklyEmail', version: 1 })).reason, 'stale');
  assert.equal(runs, 0);
  assert.equal(db.commits, commits);
  assert.equal(JSON.stringify([...db.store]), before);
  assert.equal(queue.tasks.size, 0);
});

test('dry run per automation: its timers record the plan and act on nothing', async () => {
  const { db, runner } = setup({ cohort: { dryRun: { 'auto.weeklyEmail': true } }, modes: { 'auto.weeklyEmail': 'automatic' } });
  let runs = 0;
  runner.register('weeklyEmail', { automation: 'auto.weeklyEmail', plan: () => ({ to: 8 }), run: () => { runs += 1; } });
  const r = await runner.dispatch({ ...JOB, job: 'weeklyEmail', runAt: T0 });
  assert.equal(r.status, STATUS.DRY_RUN);
  assert.equal(runs, 0);
  const l = ledger(db, jobKey('s1', 'weeklyEmail', 2));
  assert.equal(l.status, STATUS.DRY_RUN);
  assert.deepEqual(l.plan, { to: 8 });
});

// ---------- test mode in a run ----------

test('test mode in a run: ctx.message sends to the team; off sends to the person; no team address fails safe', async () => {
  const sent = [];
  const job = { run: (ctx) => { sent.push(ctx.message({ to: 'asha@example.com', subject: 'Session 2' })); } };

  let s = setup();
  s.runner.register('weeklyEmail', job);
  await s.runner.dispatch({ ...JOB, job: 'weeklyEmail', runAt: T0 });
  assert.deepEqual(sent.pop().to, ['team@example.org']);

  s = setup({ cohort: { testMode: false } });
  s.runner.register('weeklyEmail', job);
  await s.runner.dispatch({ ...JOB, job: 'weeklyEmail', runAt: T0 });
  const live = sent.pop();
  assert.equal(live.to, 'asha@example.com');
  assert.equal(live.testMode, false);

  s = setup({ testRecipients: [] });
  s.runner.register('weeklyEmail', job);
  const r = await s.runner.dispatch({ ...JOB, job: 'weeklyEmail', runAt: T0 });
  assert.equal(r.status, STATUS.FAILED, 'never falls back to the real person');
  assert.equal(sent.length, 0);
});

// ---------- retries ----------

test('retry: a quota error waits at least Retry-After, then the next delivery runs (attempt 2)', async () => {
  const { db, queue, runner, clock } = setup();
  let calls = 0;
  runner.register('calendarWrite', {
    run: (ctx) => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('quota'), { status: 429, headers: { 'retry-after': '120' } });
      return { attempt: ctx.attempt };
    },
  });
  const r = await runner.dispatch({ ...JOB, job: 'calendarWrite', runAt: T0 });
  assert.equal(r.status, 'retry');
  assert.ok(r.retryAt >= T0 + 120000);
  const k = jobKey('s1', 'calendarWrite', 2);
  assert.equal(ledger(db, k).status, STATUS.SCHEDULED);
  assert.match(ledger(db, k).lastError, /quota/);
  const task = [...queue.tasks.values()].find((t) => t.payload.job === 'calendarWrite');
  assert.equal(task.at, r.retryAt);
  clock.t = task.at;
  const ok = await runner.dispatch(task.payload);
  assert.equal(ok.status, STATUS.DONE);
  assert.deepEqual(ok.result, { attempt: 2 });
});

test('retry: gives up after maxAttempts, logs job.fail once and calls onGiveUp', async () => {
  const { db, queue, runner, clock } = setup();
  const gaveUp = [];
  runner.register('slackInvite', {
    maxAttempts: 3,
    run: () => { throw new RetryLater('slack busy'); },
    onGiveUp: (ctx, err) => gaveUp.push([ctx.key, err.message]),
  });
  let p = { ...JOB, job: 'slackInvite', runAt: T0 };
  const out = [];
  for (let i = 0; i < 3; i++) {
    const r = await runner.dispatch(p);
    out.push(r.status);
    if (r.status === 'retry') {
      const ids = [...queue.tasks.keys()];
      p = queue.tasks.get(ids[ids.length - 1]).payload;
      clock.t = p.runAt;
    }
  }
  assert.deepEqual(out, ['retry', 'retry', STATUS.FAILED]);
  const k = jobKey('s1', 'slackInvite', 2);
  assert.equal(ledger(db, k).status, STATUS.FAILED);
  assert.equal(events(db).filter((e) => e.type === 'job.fail').length, 1);
  assert.deepEqual(gaveUp, [[k, 'slack busy']]);
  assert.equal(new Set(queue.tasks.keys()).size, queue.tasks.size, 'every retry has its own task id');
  assert.equal((await runner.dispatch(p)).reason, 'duplicate', 'a failed key never runs again by itself');
});

test('retry: stops after 24 hours of failure even with attempts left (E72)', async () => {
  const { queue, runner, clock } = setup();
  runner.register('calendarWrite', { maxAttempts: 100, backoff: { baseMs: 8 * HOUR, maxMs: 8 * HOUR }, run: () => { throw new RetryLater('down'); } });
  let p = { ...JOB, job: 'calendarWrite', runAt: T0 };
  let last;
  for (let i = 0; i < 10; i++) {
    last = await runner.dispatch(p);
    if (last.status !== 'retry') break;
    const ids = [...queue.tasks.keys()];
    p = queue.tasks.get(ids[ids.length - 1]).payload;
    clock.t = p.runAt;
  }
  assert.equal(last.status, STATUS.FAILED);
  assert.ok(clock.t - T0 <= DAY);
});

test('retry: a permanent error fails at once', async () => {
  const { runner } = setup();
  let calls = 0;
  runner.register('slackInvite', { run: () => { calls += 1; throw new PermanentError('missing scope'); } });
  const r = await runner.dispatch({ ...JOB, job: 'slackInvite', runAt: T0 });
  assert.equal(r.status, STATUS.FAILED);
  assert.equal(calls, 1);
});

// ---------- rate limits ----------

test('rate limit: over the window the job waits for the next window, without counting an attempt', async () => {
  const limits = { ...LIMITS, slack: [{ windowMs: MIN, max: 2 }] };
  const { db, queue, runner, clock } = setup({ limits, objects: { 'groups/g1': { version: 0 }, 'groups/g2': { version: 0 }, 'groups/g3': { version: 0 } } });
  let runs = 0;
  runner.register('slackChannel', { provider: 'slack', run: () => { runs += 1; } });
  const p = (g) => ({ ...JOB, job: 'slackChannel', objectRef: `groups/${g}`, version: 0, runAt: T0 });
  assert.equal((await runner.dispatch(p('g1'))).status, STATUS.DONE);
  assert.equal((await runner.dispatch(p('g2'))).status, STATUS.DONE);
  const third = await runner.dispatch(p('g3'));
  assert.equal(third.status, 'rateLimited');
  assert.ok(third.retryAt >= Math.floor(T0 / MIN + 1) * MIN);
  assert.equal(runs, 2);
  const k = jobKey('g3', 'slackChannel', 0);
  assert.equal(ledger(db, k).attempts, 0);
  clock.t = third.retryAt;
  const task = [...queue.tasks.values()].find((t) => t.payload.objectRef === 'groups/g3');
  const r = await runner.dispatch(task.payload);
  assert.equal(r.status, STATUS.DONE);
  assert.equal(ledger(db, k).attempts, 1);
});

test('rate limit: every window must have room (the email day cap)', async () => {
  const db = fakeDb();
  const limits = { email: [{ windowMs: MIN, max: 100 }, { windowMs: DAY, max: 3 }] };
  for (let i = 0; i < 3; i++) assert.equal(await takeRate(db, 'email', T0 + i * MIN, limits), 0);
  const wait = await takeRate(db, 'email', T0 + 5 * MIN, limits);
  assert.equal(wait, Math.floor(T0 / DAY + 1) * DAY - (T0 + 5 * MIN));
  assert.equal(await takeRate(db, 'none', T0, limits), 0, 'no limit set');
});

// ---------- leases ----------

test('lease: a run in progress blocks a second delivery; a crashed run frees the job after the lease', async () => {
  const { db, runner, clock } = setup({ leaseMs: 5 * MIN });
  let runs = 0;
  runner.register('feedbackOpen', { run: () => { runs += 1; } });
  db.store.set(`jobs/${taskName(KEY)}`, { key: KEY, status: STATUS.RUNNING, attempts: 1, fires: 1, firstRunAt: T0, leaseUntil: T0 + 5 * MIN });
  assert.equal((await runner.dispatch({ ...JOB, runAt: T0 })).reason, 'busy');
  clock.t = T0 + 6 * MIN;
  const r = await runner.dispatch({ ...JOB, runAt: T0 });
  assert.equal(r.status, STATUS.DONE);
  assert.equal(runs, 1);
  assert.equal(ledger(db, KEY).attempts, 2);
});

// ---------- cancel ----------

test('cancel: deletes the task, marks the ledger, and a late delivery does nothing', async () => {
  const { db, queue, runner } = setup();
  let runs = 0;
  runner.register('feedbackOpen', { run: () => { runs += 1; } });
  const { id } = await runner.schedule({ ...JOB, runAt: T0 + HOUR });
  const c = await runner.cancel({ ...JOB, reason: 'session moved' });
  assert.equal(c.status, STATUS.CANCELLED);
  assert.deepEqual(queue.deleted, [id]);
  assert.equal(ledger(db, KEY).status, STATUS.CANCELLED);
  assert.equal((await runner.dispatch({ ...JOB, runAt: T0 })).reason, 'duplicate');
  assert.equal(runs, 0);
  assert.equal((await runner.cancel({ ...JOB })).status, STATUS.CANCELLED, 'twice is fine (the task is gone)');
});

// ---------- the scheduler ----------

test('cron: once per period however often it fires; a failure lets the retry run it', async () => {
  const { runner, clock } = setup();
  const runs = [];
  let fail = true;
  const handler = runner.cron('nightlyCheck', { everyMinutes: 60 }, (o) => {
    runs.push(o.periodStart);
    if (fail) throw new Error('flaky');
    return { checked: 1 };
  });
  await assert.rejects(handler(), /flaky/);
  fail = false;
  assert.equal((await handler()).status, STATUS.DONE);
  assert.equal((await handler()).status, 'duplicate');
  clock.t = T0 + 30 * MIN;
  assert.equal((await handler()).status, 'duplicate', 'same hour');
  clock.t = T0 + HOUR;
  assert.equal((await handler()).status, STATUS.DONE);
  assert.deepEqual(runs, [T0, T0, T0 + HOUR]);
  assert.throws(() => runner.cron('x', { everyMinutes: 0 }, () => {}), TypeError);
});

test('createJobRunner: refuses to start without its parts', () => {
  const db = fakeDb();
  const q = fakeQueue();
  assert.throws(() => createJobRunner({ queue: q, writeEvent: fakeWriteEvent, getSetting: realGetSetting }), TypeError);
  assert.throws(() => createJobRunner({ db, writeEvent: fakeWriteEvent, getSetting: realGetSetting }), TypeError);
  assert.throws(() => createJobRunner({ db, queue: q, getSetting: realGetSetting }), TypeError);
  assert.throws(() => createJobRunner({ db, queue: q, writeEvent: fakeWriteEvent }), TypeError);
});

// ---------- G19 fixes ----------

test('G19 M1: an approved job that is retried keeps its approval and runs, with the approver on the event', async () => {
  const { db, queue, runner, clock } = setup({ modes: { 'auto.slack': 'AskFirst' } });
  let runs = 0;
  runner.register('slackTry', {
    automation: 'auto.slack', provider: 'slack', approval: { kind: 'slackTry', power: 'groups' },
    run: () => { runs += 1; if (runs === 1) throw Object.assign(new Error('rate limited'), { status: 429 }); return 'ok'; },
  });
  const a = await runner.dispatch({ ...JOB, job: 'slackTry', runAt: T0 });
  assert.equal(a.status, STATUS.WAITING);
  const r1 = await runner.approve(a.approvalId, { uid: 'adm1', role: 'admin' });
  assert.equal(r1.status, 'retry');
  const retry = [...queue.tasks.values()].find((x) => x.at === r1.retryAt);
  assert.ok(retry, 'the retry was queued');
  assert.equal(retry.payload.approvalId, a.approvalId, 'the retry carries the approval');
  clock.t = r1.retryAt;
  const r2 = await runner.dispatch(retry.payload);
  assert.equal(r2.status, STATUS.DONE);
  assert.equal(runs, 2);
  assert.equal(db.store.get(`approvals/${a.approvalId}`).state, 'Done');
  const done = events(db).find((e) => e.type === 'approval.done');
  assert.equal(done.actor.uid, 'adm1');
});
