// node --test test/cohort-undo.test.js   (offline: the in-memory Firestore from fake.js, a fake scheduler, fake events)
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeDb, quiet } from './fake.js';
import { createUndoService, holdIdFor, taskKey, callables, UNDO, UndoError } from '../src/cohort/undo.js';
import { getSetting } from '../../../shared/settings.js';

const T0 = Date.parse('2026-11-03T10:00:00Z');

function setup({ seed = {}, executors, enqueueFails = false } = {}) {
  const db = fakeDb(seed);
  let t = T0;
  const clock = { now: () => new Date(t), add: (ms) => (t += ms) };
  const tasks = [];
  const cancelled = [];
  const scheduler = {
    enqueue: async (task) => {
      if (enqueueFails) throw new Error('queue down');
      tasks.push(task);
    },
    cancel: async (key) => cancelled.push(key),
  };
  const events = [];
  const writeEvent = async (_tx, e) => events.push(e);
  const calls = [];
  const ex = executors ?? {
    'decision.batch': async (job) => {
      calls.push(job);
      return { sent: 3 };
    },
  };
  const undo = createUndoService({ db, scheduler, writeEvent, getSetting, executors: ex, now: clock.now, log: quiet });
  return { db, clock, tasks, cancelled, events, calls, undo };
}

const cohort = { id: 'c3', settings: {} };
const admin = { uid: 'adminUid', role: 'admin' };
const base = (o = {}) => ({
  cohort,
  trackId: 'technical',
  actor: admin,
  kind: 'decision.batch',
  objectRef: 'decisionBatches/b1',
  payload: { appIds: ['a1', 'a2', 'a3'] },
  jobKey: 'decision.batch:c3:technical:v1',
  ...o,
});
const stored = (db, holdId) => db.data(`${UNDO.collection}/${holdId}`);

test('hold waits undo.seconds (10 by default) and schedules one task', async () => {
  const s = setup();
  const h = await s.undo.hold(base());
  assert.equal(h.status, 'held');
  assert.equal(h.seconds, 10);
  assert.equal(h.secondsLeft, 10);
  assert.equal(h.runAt, new Date(T0 + 10000).toISOString());
  assert.equal(h.holdId, holdIdFor('decision.batch:c3:technical:v1'));
  assert.equal(s.tasks.length, 1);
  assert.equal(s.tasks[0].key, taskKey(h.holdId));
  assert.deepEqual(s.tasks[0].data, { holdId: h.holdId });
  assert.equal(s.events[0].type, 'undo.hold');
  assert.equal(s.events[0].object, `undoHolds/${h.holdId}`);
  assert.equal(s.events[0].cohortId, 'c3');
  assert.equal(s.calls.length, 0, 'nothing runs at hold time');
});

test('the hold length follows the cohort and track setting', async () => {
  const s = setup();
  const c = { id: 'c3', settings: { windows: { 'undo.seconds': 30 } }, tracks: [{ id: 'governance', overrides: { 'undo.seconds': 60 } }] };
  assert.equal((await s.undo.hold(base({ cohort: c, trackId: 'technical' }))).seconds, 30);
  assert.equal((await s.undo.hold(base({ cohort: c, trackId: 'governance', jobKey: 'k2' }))).seconds, 60);
  const bad = { id: 'c3', settings: { windows: { 'undo.seconds': 2 } } };
  assert.equal((await s.undo.hold(base({ cohort: bad, jobKey: 'k3' }))).seconds, 10, 'below 5 is not allowed: default');
});

test('holding the same job key twice returns the first hold (idempotent)', async () => {
  const s = setup();
  const a = await s.undo.hold(base());
  s.clock.add(3000);
  const b = await s.undo.hold(base());
  assert.equal(b.holdId, a.holdId);
  assert.equal(b.reused, true);
  assert.equal(b.secondsLeft, 7);
  assert.equal(s.tasks.length, 1);
  assert.equal(s.events.filter((e) => e.type === 'undo.hold').length, 1);
});

test('Undo inside the window cancels; the task then does nothing', async () => {
  const s = setup();
  const h = await s.undo.hold(base());
  s.clock.add(4000);
  const r = await s.undo.cancel({ holdId: h.holdId, caller: { uid: 'adminUid' } });
  assert.deepEqual(r, { ok: true, status: 'cancelled' });
  assert.deepEqual(s.cancelled, [taskKey(h.holdId)]);
  assert.equal(stored(s.db, h.holdId).status, 'cancelled');
  assert.ok(s.events.some((e) => e.type === 'undo.cancel' && e.after.status === 'cancelled'));
  s.clock.add(10000);
  assert.deepEqual(await s.undo.run({ holdId: h.holdId }), { ran: false, reason: 'cancelled' });
  assert.equal(s.calls.length, 0);
  // a second Undo is fine
  assert.equal((await s.undo.cancel({ holdId: h.holdId, caller: { uid: 'adminUid' } })).already, true);
});

test('the task runs the executor once after the hold, with the job key and test mode', async () => {
  const s = setup();
  const h = await s.undo.hold(base({ cohort: { id: 'c3', testMode: true } }));
  s.clock.add(10000);
  const r = await s.undo.run({ holdId: h.holdId });
  assert.deepEqual(r, { ran: true, result: { sent: 3 } });
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].jobKey, 'decision.batch:c3:technical:v1');
  assert.equal(s.calls[0].testMode, true);
  assert.deepEqual(s.calls[0].payload, { appIds: ['a1', 'a2', 'a3'] });
  assert.equal(stored(s.db, h.holdId).status, 'done');
  // delivered twice: no second run
  assert.deepEqual(await s.undo.run({ holdId: h.holdId }), { ran: false, reason: 'done' });
  assert.equal(s.calls.length, 1);
  assert.deepEqual(
    s.events.map((e) => e.type),
    ['undo.hold', 'undo.start', 'undo.run'],
  );
});

test('Undo after the action started says too late', async () => {
  const s = setup();
  const h = await s.undo.hold(base());
  s.clock.add(10000);
  await s.undo.run({ holdId: h.holdId });
  const r = await s.undo.cancel({ holdId: h.holdId, caller: { uid: 'adminUid' } });
  assert.deepEqual(r, { ok: false, status: 'done', reason: 'too-late' });
});

test('a task that fires early does not run and is put back', async () => {
  const s = setup();
  const h = await s.undo.hold(base());
  s.clock.add(5000);
  assert.deepEqual(await s.undo.run({ holdId: h.holdId }), { ran: false, reason: 'early' });
  assert.equal(s.calls.length, 0);
  assert.equal(s.tasks.length, 2);
  assert.equal(s.tasks[1].key, taskKey(h.holdId, 1));
});

test('only the person who started it, or an admin, can undo', async () => {
  const s = setup();
  const h = await s.undo.hold(base({ actor: { uid: 'opUid', role: 'operator' } }));
  await assert.rejects(s.undo.cancel({ holdId: h.holdId, caller: { uid: 'someoneElse' } }), (e) => e instanceof UndoError && e.code === 'permission-denied');
  const r = await s.undo.cancel({ holdId: h.holdId, caller: { uid: 'adminUid', isAdmin: true } });
  assert.equal(r.ok, true);
  assert.equal(s.events.at(-1).actor.role, 'admin');
  await assert.rejects(s.undo.cancel({ holdId: 'nope', caller: { uid: 'x' } }), /Unknown hold/);
});

test('an automation turned Off during the hold skips the action', async () => {
  const s = setup({ seed: { 'cohorts/c3': { settings: {} } } });
  const h = await s.undo.hold(base({ automation: 'auto.decisionEmails' }));
  s.db.store.set('cohorts/c3', { settings: { automations: { 'auto.decisionEmails': 'Off' } } });
  s.clock.add(10000);
  assert.deepEqual(await s.undo.run({ holdId: h.holdId }), { ran: false, reason: 'skipped' });
  assert.equal(s.calls.length, 0);
  assert.equal(stored(s.db, h.holdId).status, 'skipped');
  assert.equal(s.events.at(-1).type, 'undo.skip');
});

test('a failing executor is retried by the queue, then marked failed', async () => {
  let n = 0;
  const s = setup({
    executors: {
      'decision.batch': async () => {
        n++;
        throw new Error('smtp down');
      },
    },
  });
  const h = await s.undo.hold(base());
  s.clock.add(10000);
  for (let i = 1; i < UNDO.maxAttempts; i++) {
    await assert.rejects(s.undo.run({ holdId: h.holdId }), /smtp down/);
    assert.equal(stored(s.db, h.holdId).status, 'running');
    assert.equal(stored(s.db, h.holdId).lastError, 'smtp down');
  }
  const last = await s.undo.run({ holdId: h.holdId });
  assert.equal(last.reason, 'failed');
  assert.equal(n, UNDO.maxAttempts);
  assert.equal(stored(s.db, h.holdId).status, 'failed');
  assert.equal(s.events.at(-1).type, 'undo.fail');
  assert.ok(s.events.some((e) => e.type === 'undo.retry'));
  // Undo after a failure is too late (something may have gone out)
  assert.equal((await s.undo.cancel({ holdId: h.holdId, caller: { uid: 'adminUid' } })).reason, 'too-late');
});

test('a run in progress is not run again by a second delivery', async () => {
  let release;
  const s = setup({
    executors: {
      'decision.batch': () =>
        new Promise((r) => {
          release = r;
        }),
    },
  });
  const h = await s.undo.hold(base());
  s.clock.add(10000);
  const first = s.undo.run({ holdId: h.holdId });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await s.undo.run({ holdId: h.holdId }), { ran: false, reason: 'busy' });
  release({ ok: true });
  assert.equal((await first).ran, true);
});

test('a system actor is not held (no one sees a toast) but goes through the same path', async () => {
  const s = setup();
  const h = await s.undo.hold(base({ actor: { uid: 'system' } }));
  assert.equal(h.seconds, 0);
  assert.equal(h.secondsLeft, 0);
  assert.equal(s.tasks[0].runAt.getTime(), T0);
  assert.equal((await s.undo.run({ holdId: h.holdId })).ran, true);
  assert.equal(s.events[0].actor.role, 'system');
});

test('sweep runs a hold whose task was lost', async () => {
  const s = setup({ enqueueFails: true });
  const h = await s.undo.hold(base());
  assert.equal(stored(s.db, h.holdId).status, 'held');
  s.clock.add(15000);
  assert.deepEqual(await s.undo.sweep(), [], 'waits 30 seconds past runAt for the real task');
  s.clock.add(30000);
  const out = await s.undo.sweep();
  assert.equal(out.length, 1);
  assert.equal(out[0].ran, true);
  assert.equal(s.calls.length, 1);
});

test('bad input is refused before anything is written', async () => {
  const s = setup();
  await assert.rejects(s.undo.hold(base({ kind: 'nothing.here' })), /No executor/);
  await assert.rejects(s.undo.hold(base({ jobKey: '' })), /job key/);
  await assert.rejects(s.undo.hold(base({ objectRef: 'not a ref' })), /object ref/);
  await assert.rejects(s.undo.hold(base({ cohort: { id: 'bad id!' } })), /cohort/);
  await assert.rejects(s.undo.hold(base({ actor: { uid: '' } })), /actor/);
  await assert.rejects(s.undo.hold(base({ automation: 'auto.typo' })), /unknown setting/);
  await assert.rejects(s.undo.hold(base({ payload: { big: 'x'.repeat(UNDO.maxPayloadChars) } })), /too large/);
  assert.equal(s.db.store.size, 0);
  assert.equal(s.events.length, 0);
  assert.throws(() => createUndoService({}), TypeError);
});

test('status and the callables check who is asking', async () => {
  const s = setup();
  const h = await s.undo.hold(base({ actor: { uid: 'opUid', role: 'operator' } }));
  s.clock.add(2000);
  const fns = callables(s.undo, { isAdminCaller: async (auth) => auth.uid === 'adminUid' });
  const st = await fns.undoStatus({ auth: { uid: 'opUid' }, data: { holdId: h.holdId } });
  assert.equal(st.secondsLeft, 8);
  await assert.rejects(fns.undoStatus({ auth: { uid: 'other' }, data: { holdId: h.holdId } }), /Not yours/);
  await assert.rejects(fns.cancelUndo({ data: { holdId: h.holdId } }), /Sign in/);
  assert.equal((await fns.cancelUndo({ auth: { uid: 'adminUid' }, data: { holdId: h.holdId } })).ok, true);
});

// ---------- G19 fixes ----------

test('G19 H1: a cohort with no testMode runs its executor in test mode; false turns it off', async () => {
  const s = setup();
  const h = await s.undo.hold(base({ cohort: { id: 'c3' } }));
  s.clock.add(10000);
  await s.undo.run({ holdId: h.holdId });
  assert.equal(s.calls[0].testMode, true);
  const off = setup();
  const h2 = await off.undo.hold(base({ cohort: { id: 'c3', testMode: false } }));
  off.clock.add(10000);
  await off.undo.run({ holdId: h2.holdId });
  assert.equal(off.calls[0].testMode, false);
});

test('G19 M7: an action held again after Undo gets a fresh hold that runs; a done hold is reused', async () => {
  const s = setup();
  const a = await s.undo.hold(base());
  await s.undo.cancel({ holdId: a.holdId, caller: { uid: admin.uid } });
  const b = await s.undo.hold(base());
  assert.notEqual(b.holdId, a.holdId);
  assert.equal(b.status, 'held');
  assert.equal(b.reused, false);
  s.clock.add(10000);
  assert.equal((await s.undo.run({ holdId: b.holdId })).ran, true);
  const c = await s.undo.hold(base());
  assert.equal(c.holdId, b.holdId, 'a done action is not held again');
  assert.equal(c.reused, true);
});

test('G19 H7: undo events pass events.js and go with { db }, also for an actor without a role', async () => {
  const { strictEvents } = await import('./cohort-strict-events.js');
  const strict = await strictEvents();
  const db = fakeDb({});
  let t = T0;
  const undo = createUndoService({
    db, scheduler: { enqueue: async () => {}, cancel: async () => {} }, writeEvent: strict.writeEvent, getSetting,
    executors: { 'decision.batch': async () => ({ sent: 1 }) }, now: () => new Date(t), log: quiet,
  });
  const h = await undo.hold(base({ actor: { uid: 'op1' } }));
  assert.equal(db.data(`${UNDO.collection}/${h.holdId}`).actorRole, undefined, 'no null role stored');
  t += 10000;
  await undo.run({ holdId: h.holdId });
  const h2 = await undo.hold(base({ jobKey: 'k-cancel' }));
  await undo.cancel({ holdId: h2.holdId, caller: { uid: admin.uid } });
  assert.deepEqual(strict.seen.map((e) => e.type), ['undo.hold', 'undo.start', 'undo.run', 'undo.hold', 'undo.cancel']);
});
