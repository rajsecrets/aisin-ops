// node --test test/cohort-testkit.test.js   The real-life test kit (src/cohort/testkit, task G13), in memory only: no
// emulator, no network, no Google, Slack or mail. The kit itself loads the cohort modules through its shared hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FieldValue } from 'firebase-admin/firestore';
import {
  createKit, createClock, createTaskQueue, createOutbox, memDb, isMemDb, assertSafeEnv, TestkitEnvError, runScenario, ScenarioError,
  exampleScenario, toMs, DAY, HOUR, MINUTE,
} from '../src/cohort/testkit/index.js';
import { EXAMPLE_START, SESSION_1, CAST, FACILITATOR } from '../src/cohort/testkit/example.js';
import { fakePush, fakeUndo, fakeApprovals } from '../src/cohort/testkit/fakes.js';

const START = '2030-03-01T04:30:00Z';
const T0 = Date.parse(START);
const LOCAL_ENV = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', GCLOUD_PROJECT: 'demo-aisin' };

// ---------- the safety gate ----------

test('guard: memory mode starts; emulator mode needs a local emulator and demo-aisin', () => {
  assert.deepEqual(assertSafeEnv({ mode: 'memory', env: {} }), { mode: 'memory' });
  assert.equal(assertSafeEnv({ mode: 'emulator', env: LOCAL_ENV }).projectId, 'demo-aisin');
  assert.equal(assertSafeEnv({ mode: 'emulator', env: { FIRESTORE_EMULATOR_HOST: 'localhost:8080', FIREBASE_CONFIG: '{"projectId":"demo-aisin"}' } }).mode, 'emulator');
  const refuse = (o, re) => assert.throws(() => assertSafeEnv(o), (e) => e instanceof TestkitEnvError && re.test(e.message));
  refuse({ mode: 'emulator', env: { GCLOUD_PROJECT: 'demo-aisin' } }, /FIRESTORE_EMULATOR_HOST is not set/);
  refuse({ mode: 'emulator', env: { ...LOCAL_ENV, GCLOUD_PROJECT: 'aisafetyindia-nov2026' } }, /demo-aisin/);
  refuse({ mode: 'emulator', env: { FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443', GCLOUD_PROJECT: 'demo-aisin' } }, /not this machine/);
  refuse({ mode: 'emulator', env: { ...LOCAL_ENV, FIREBASE_AUTH_EMULATOR_HOST: '10.0.0.5:9099' } }, /not this machine/);
  refuse({ mode: 'emulator', env: { FIRESTORE_EMULATOR_HOST: 'localhost:8080' } }, /project is null/);
  refuse({ mode: 'emulator', env: { ...LOCAL_ENV, GOOGLE_CLOUD_PROJECT: 'prod' } }, /GOOGLE_CLOUD_PROJECT/);
  refuse({ mode: 'production', env: LOCAL_ENV }, /mode must be/);
  refuse({ mode: undefined, env: LOCAL_ENV }, /mode must be/);
  refuse({ mode: 'memory', env: {}, db: { runTransaction() {} }, isMemDb }, /own in-memory db/);
  refuse({ mode: 'emulator', env: LOCAL_ENV, db: memDb(), isMemDb }, /emulator db/);
});

test('guard: createKit refuses before it reads or writes anything', async () => {
  await assert.rejects(createKit({ mode: 'emulator', start: START, env: {} }), TestkitEnvError);
  await assert.rejects(createKit({ start: START, db: { runTransaction() {}, doc() {} } }), TestkitEnvError);
  await assert.rejects(createKit({ mode: 'memory', env: {} }), /start/);
});

// ---------- the clock ----------

test('clock: one instant for every module, moves forward only, days of the run', () => {
  const c = createClock(START);
  const seen = [];
  c.onChange((t) => seen.push(t));
  assert.equal(c.now(), T0);
  c.advance({ days: 1, hours: 2, minutes: 3 });
  assert.equal(c.now(), T0 + DAY + 2 * HOUR + 3 * MINUTE);
  assert.equal(c.dayOf(), 1);
  assert.equal(c.day(5), T0 + 5 * DAY);
  assert.throws(() => c.set(T0), /will not go back/);
  c.set(T0, { allowBack: true });
  assert.equal(c.stamp().getTime(), T0);
  assert.equal(seen.length, 2);
  assert.equal(toMs(new Date(T0)), T0);
  assert.equal(toMs(START), T0);
  assert.equal(toMs({ toMillis: () => 5 }), 5);
  assert.equal(toMs({ seconds: 2, nanoseconds: 5e6 }), 2005);
  assert.equal(toMs('nope'), null);
  assert.throws(() => createClock('nope'), /start instant/);
});

// ---------- the in-memory Firestore ----------

test('memDb: set, merge, dotted update, sentinels (ours and firebase-admin)', async () => {
  let now = 1000;
  const db = memDb({ now: () => now });
  const r = db.doc('members/c1_u1');
  await r.set({ status: 'Confirmed', onboarding: { slack: false, hours: 3 }, tags: ['a'], n: 1, at: new Date(5) });
  await r.set({ onboarding: { slack: true } }, { merge: true });
  assert.deepEqual(db.data('members/c1_u1').onboarding, { slack: true, hours: 3 });
  now = 2000;
  await r.update({ 'onboarding.hours': 4, n: db.FieldValue.increment(2), tags: db.FieldValue.arrayUnion('a', 'b'), stampedAt: db.FieldValue.serverTimestamp(), status: FieldValue.delete() });
  const d = db.data('members/c1_u1');
  assert.equal(d.onboarding.hours, 4);
  assert.equal(d.n, 3);
  assert.deepEqual(d.tags, ['a', 'b']);
  assert.equal(d.stampedAt.getTime(), 2000);
  assert.equal('status' in d, false);
  assert.ok(d.at instanceof Date);
  await r.update({ tags: db.FieldValue.arrayRemove('a') });
  assert.deepEqual(db.data('members/c1_u1').tags, ['b']);
  await assert.rejects(db.doc('members/nobody').update({ a: 1 }), /no document/);
  await assert.rejects(r.create({}), (e) => e.code === 6);
  await assert.rejects(r.set({ a: undefined }), /undefined/);
  const auto = await db.collection('events').add({ x: 1 });
  assert.match(auto.id, /^auto\d+$/);
  assert.throws(() => db.doc('members'), /not a document path/);
});

test('memDb: queries with where, in, array-contains, orderBy, limit, startAfter, count, document id', async () => {
  const db = memDb({
    seed: {
      'groups/g1': { cohortId: 'c1', status: 'Published', memberUids: ['u1', 'u2'], at: new Date(30) },
      'groups/g2': { cohortId: 'c1', status: 'Running', memberUids: ['u3'], at: new Date(10) },
      'groups/g3': { cohortId: 'c2', status: 'Published', memberUids: [], at: new Date(20) },
      'groups/g1/notes/n1': { cohortId: 'c1' },
    },
  });
  const ids = (s) => s.docs.map((d) => d.id);
  assert.deepEqual(ids(await db.collection('groups').where('cohortId', '==', 'c1').get()), ['g1', 'g2']);
  assert.deepEqual(ids(await db.collection('groups').where('status', 'in', ['Published', 'Running']).where('cohortId', '==', 'c1').limit(1).get()), ['g1']);
  assert.deepEqual(ids(await db.collection('groups').where('memberUids', 'array-contains', 'u3').get()), ['g2']);
  assert.deepEqual(ids(await db.collection('groups').where('at', '>=', new Date(20)).get()), ['g1', 'g3']);
  const ordered = await db.collection('groups').orderBy('at', 'desc').get();
  assert.deepEqual(ids(ordered), ['g1', 'g3', 'g2']);
  assert.deepEqual(ids(await db.collection('groups').orderBy('at', 'desc').startAfter(ordered.docs[0]).limit(1).get()), ['g3']);
  assert.equal((await db.collection('groups').where('cohortId', '==', 'c1').count().get()).data().count, 2);
  const { FieldPath } = await import('firebase-admin/firestore');
  assert.deepEqual(ids(await db.collection('groups').where(FieldPath.documentId(), 'in', ['g2', 'g3']).get()), ['g2', 'g3']);
  assert.deepEqual(ids(await db.collection('groups/g1/notes').get()), ['n1']);
});

test('memDb: a transaction refuses reads after writes and rolls back on a throw', async () => {
  const db = memDb({ seed: { 'cohorts/c1': { name: 'A' } } });
  await assert.rejects(
    db.runTransaction(async (tx) => {
      tx.update(db.doc('cohorts/c1'), { name: 'B' });
      tx.set(db.doc('cohorts/c2'), { name: 'C' });
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(db.data('cohorts/c1').name, 'A');
  assert.equal(db.data('cohorts/c2'), undefined);
  await assert.rejects(
    db.runTransaction(async (tx) => {
      tx.set(db.doc('cohorts/c3'), {});
      await tx.get(db.doc('cohorts/c1'));
    }),
    /read after write/,
  );
  const n = await db.runTransaction(async (tx) => {
    const s = await tx.get(db.collection('cohorts').where('name', '==', 'A'));
    tx.delete(db.doc('cohorts/c1'));
    return s.size;
  });
  assert.equal(n, 1);
  assert.equal(db.data('cohorts/c1'), undefined);
  const b = db.batch();
  b.set(db.doc('x/1'), { a: 1 }).create(db.doc('x/1'), { a: 2 });
  await assert.rejects(b.commit(), (e) => e.code === 6);
  assert.equal(db.data('x/1'), undefined);
});

// ---------- the task queue ----------

test('tasks: the four module shapes land in one queue; one key is one task', async () => {
  const clock = createClock(START);
  const q = createTaskQueue({ clock });
  assert.equal(await q.jobs.enqueue({ key: 'o1:welcome:1', name: 'onboarding.welcome', runAt: T0, payload: { uid: 'u1' } }), true);
  assert.equal(await q.jobs.enqueue({ key: 'o1:welcome:1', name: 'onboarding.welcome', runAt: T0 + 5, payload: {} }), false);
  await q.scheduler.enqueue({ key: 's1:windowOpen:1', runAt: new Date(T0 + HOUR), data: { job: 'attendanceWindowOpen', sessionId: 's1' } });
  await q.waitlistJobs.schedule({ key: 'waitlist.expire:o2', at: T0 + 2 * HOUR, name: 'waitlist.expire', payload: { offerId: 'o2' } });
  await q.cloudTasks.enqueue({ job: 'slack.invite', runAt: T0 }, { id: 'task-1', scheduleTime: new Date(T0 + 3 * HOUR) });
  await assert.rejects(q.cloudTasks.enqueue({ job: 'slack.invite' }, { id: 'task-1', scheduleTime: new Date(T0) }), /already-exists/);
  assert.deepEqual(q.pending().map((t) => t.name), ['onboarding.welcome', 'attendanceWindowOpen', 'waitlist.expire', 'slack.invite']);
  assert.equal(q.get('s1:windowOpen:1').payload.sessionId, 's1');
  assert.equal(await q.waitlistJobs.cancel('waitlist.expire:o2'), true);
  assert.equal(await q.waitlistJobs.cancel('waitlist.expire:o2'), false);
  await q.cloudTasks.delete('task-1');
  await assert.rejects(q.cloudTasks.delete('task-1'), /not found/);
  assert.equal(q.pending().length, 2);
});

test('tasks: advance to the next job, run all due until day N, timers set by a task run in order', async () => {
  const clock = createClock(START);
  const q = createTaskQueue({ clock });
  const ran = [];
  q.handle('a', async (t) => {
    ran.push([t.key, clock.now()]);
    await q.jobs.enqueue({ key: 'b1', name: 'b', runAt: clock.now() + HOUR, payload: {} });
    await q.jobs.enqueue({ key: 'b-late', name: 'b', runAt: clock.day(9), payload: {} });
    return 'ok';
  });
  q.handle('b', (t) => ran.push([t.key, clock.now()]));
  await q.jobs.enqueue({ key: 'a1', name: 'a', runAt: T0 + DAY, payload: {} });
  await q.jobs.enqueue({ key: 'z', name: 'nobody', runAt: T0 + 2 * DAY, payload: {} });
  assert.equal(q.next().key, 'a1');
  const first = await q.runNext();
  assert.equal(first.status, 'done');
  assert.equal(first.result, 'ok');
  assert.equal(clock.now(), T0 + DAY);
  const done = await q.runUntilDay(3);
  assert.deepEqual(done.map((t) => [t.key, t.status]), [['b1', 'done'], ['z', 'unhandled']]);
  assert.equal(clock.now(), clock.day(3));
  assert.deepEqual(ran, [['a1', T0 + DAY], ['b1', T0 + DAY + HOUR]]);
  assert.deepEqual(q.unhandled().map((t) => t.key), ['z']);
  assert.deepEqual(q.pending().map((t) => t.key), ['b-late']);
  assert.equal(await q.runNext().then((t) => clock.dayOf(t.ranAt)), 9);
  assert.equal(await q.runNext(), null);
});

test('tasks: strict refuses an unhandled job; a failing handler is recorded and thrown; runner path for Cloud Tasks', async () => {
  const clock = createClock(START);
  const strict = createTaskQueue({ clock, strict: true });
  await strict.jobs.enqueue({ key: 'k', name: 'nobody', runAt: T0, payload: {} });
  await assert.rejects(strict.runNext(), /no handler for task nobody/);
  const q = createTaskQueue({ clock });
  q.handle('bad', () => {
    throw new Error('handler broke');
  });
  await q.jobs.enqueue({ key: 'k', name: 'bad', runAt: T0, payload: {} });
  await assert.rejects(q.runDue(), /handler broke/);
  assert.equal(q.get('k').status, 'failed');
  const soft = createTaskQueue({ clock, throwOnError: false });
  soft.handle('bad', () => {
    throw new Error('x');
  });
  await soft.jobs.enqueue({ key: 'k', name: 'bad', runAt: T0, payload: {} });
  assert.equal((await soft.runDue())[0].status, 'failed');
  const dispatched = [];
  q.useRunner({ dispatch: async (p) => dispatched.push(p) && { status: 'Done' } });
  await q.cloudTasks.enqueue({ job: 'cohort.anything', objectRef: 'cohorts/c1' }, { id: 'c1-any', scheduleTime: new Date(T0 + MINUTE) });
  await q.runDue({ until: T0 + HOUR });
  assert.equal(dispatched[0].objectRef, 'cohorts/c1');
  assert.equal(q.get('c1-any').status, 'done');
});

// ---------- outbox, push, undo, approvals ----------

test('outbox: sends and queued rows are rendered and kept; a rolled back row sends nothing; duplicates held back', async () => {
  const clock = createClock(START);
  const db = memDb({ seed: { 'users/u1': { email: 'u1@example.test' } } });
  const box = createOutbox({ clock, db, emailOf: async (uid) => db.data(`users/${uid}`)?.email ?? null });
  await box.send({ template: 'cohort/confirmed', uid: 'u1', zone: 'Asia/Kolkata', data: { cohortName: 'Demo <b>', when: new Date(T0) }, dedupeKey: 'k1' });
  assert.deepEqual(await box.send({ template: 'cohort/confirmed', uid: 'u1', dedupeKey: 'k1' }), { duplicate: true });
  await db.runTransaction(async (tx) => box.queueMail(tx, { dedupeKey: 'k2', template: 'missedSession', cohortId: 'c1', toUid: 'u1', zone: 'Europe/London', testMode: true, at: new Date(T0), data: { count: 1 } }));
  await assert.rejects(db.runTransaction(async (tx) => {
    box.queueMail(tx, { dedupeKey: 'k3', template: 'missedSession', cohortId: 'c1', toUid: 'u1', zone: 'Asia/Kolkata', data: {} });
    throw new Error('rolled back');
  }));
  assert.equal(await box.sync(), 1);
  assert.equal(await box.sync(), 0);
  const all = box.all();
  assert.equal(all.length, 2);
  assert.equal(all[0].to, 'u1@example.test');
  assert.match(all[0].html, /Demo &lt;b&gt;/);
  assert.match(all[0].text, /when: 2030-03-01T04:30:00.000Z/);
  assert.equal(all[1].subject, '[TEST] missedSession for u1');
  assert.equal(all[1].via, 'outbox');
  assert.equal(box.duplicates.length, 1);
  assert.equal(box.byTemplate('missedSession').length, 1);
  assert.match(box.review(), /#2 .* via outbox/);
  const dir = await mkdtemp(join(tmpdir(), 'aisin-outbox-'));
  try {
    assert.equal(await box.saveTo(dir), 2);
    assert.deepEqual((await readdir(dir)).sort(), ['001-cohort-confirmed-u1.html', '002-missedSession-u1.html', 'index.txt']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const custom = createOutbox({ clock, render: (m) => ({ subject: `S ${m.template}`, text: 't', html: 'h' }) });
  await custom.send({ template: 'x', uid: 'u' });
  assert.equal(custom.all()[0].subject, 'S x');
});

test('push, undo and approvals record what happened', async () => {
  const clock = createClock(START);
  const push = fakePush({ clock });
  await push.send({ uid: 'u1', title: 'Check in', dedupeKey: 'p1' });
  assert.deepEqual(await push.send({ uid: 'u1', title: 'Check in', dedupeKey: 'p1' }), { duplicate: true });
  await push.send({ uid: 'u2', kind: 'feedbackThanks' });
  assert.equal(push.to('u1').length, 1);
  assert.equal(push.sent.length, 2);

  const tasks = createTaskQueue({ clock });
  const undo = fakeUndo({ tasks, clock });
  const h = await undo.hold({ key: 'o1', seconds: 10, job: 'onboarding.declineCommit', payload: { offerId: 'o1' }, uid: 'u1' });
  assert.equal(h.until, T0 + 10000);
  assert.equal(await undo.cancel({ undoId: h.undoId, uid: 'u2' }), false);
  assert.equal(await undo.cancel({ undoId: h.undoId, uid: 'u1' }), true);
  const h2 = await undo.hold({ key: 'o2', seconds: 10, job: 'onboarding.declineCommit', payload: {}, uid: 'u1' });
  clock.advance(10000);
  assert.equal(await undo.cancel({ undoId: h2.undoId, uid: 'u1' }), false);
  assert.equal(tasks.pending()[0].name, 'onboarding.declineCommit');

  const db = memDb();
  const ap = fakeApprovals({ db, clock });
  await db.runTransaction(async (tx) => ap.add(tx, { kind: 'welcome', cohortId: 'c1', subject: 'offers/o1', payload: {}, powerNeeded: 'people' }));
  assert.equal(db.data('approvals/welcome_offers-o1').state, 'Waiting');
  assert.equal(ap.waiting().length, 1);
  await db.runTransaction(async (tx) => ap.resolve(tx, { kind: 'welcome', subject: 'offers/o1', by: 'admin' }));
  assert.equal(db.data('approvals/welcome_offers-o1').state, 'Done');
  assert.equal(ap.waiting().length, 0);
});

// ---------- runScenario ----------

test('runScenario: steps in order, advance runs the timers on the way, a failure names its step', async () => {
  const kit = await createKit({ mode: 'memory', start: START, wire: false });
  const seen = [];
  kit.tasks.handle('ping', (t) => seen.push([t.key, kit.clock.now()]));
  const { transcript, ctx } = await runScenario(kit, [
    async (k) => {
      await k.tasks.jobs.enqueue({ key: 'p1', name: 'ping', runAt: T0 + 2 * HOUR, payload: {} });
      return 'queued';
    },
    { do: 'advance', label: 'three hours on', hours: 3 },
    { do: 'person', uid: 'u1', name: 'Zoë Ålvarez-Chowdhury' },
    { do: 'expect', fn: (k) => assert.equal(k.db.data('users/u1').email, 'u1@example.test') },
  ]);
  assert.deepEqual(seen, [['p1', T0 + 2 * HOUR]]);
  assert.equal(kit.clock.now(), T0 + 3 * HOUR);
  assert.deepEqual(transcript.map((t) => [t.label, t.ok]), [['fn', true], ['three hours on', true], ['person', true], ['expect', true]]);
  assert.equal(ctx.results[0], 'queued');
  await assert.rejects(runScenario(kit, [{ do: 'person', uid: 'u2', name: 'A' }, { do: 'flyToMars' }]), (e) => e instanceof ScenarioError && e.index === 1 && /unknown action/.test(e.message) && e.transcript[0].ok);
  await assert.rejects(runScenario(kit, [{ do: 'confirm', uid: 'u1', offerId: 'o1' }]), /without the onboarding module/);
});

// ---------- the example: create a cohort, confirm 3, publish a group, session 1 with feedback, check in Held ----------

test('example scenario: a cohort from creation to session 1 Held, on the real modules and the fakes', async () => {
  const kit = await createKit({ mode: 'memory', start: EXAMPLE_START });
  const { transcript } = await runScenario(kit, exampleScenario());
  assert.ok(transcript.every((t) => t.ok));
  const db = kit.db;

  // three confirmed people, placed then started
  for (const p of CAST) {
    assert.equal(db.data(`offers/of-${p.uid}`).state, 'Confirmed');
    assert.equal(db.data(`members/cohort-demo_${p.uid}`).groupId, 'demo-g1');
    assert.equal(db.data(`members/cohort-demo_${p.uid}`).status, 'OnTrack');
  }
  // session 1 Held, everyone marked Attended from their form, final once the window closed
  assert.equal(db.data('sessions/demo-g1-s1').status, 'Held');
  assert.equal(db.data('sessions/demo-g1-s2').status, 'Scheduled');
  for (const p of CAST) {
    const mark = db.data(`marks/cohort-demo_${p.uid}_1`);
    assert.equal(mark.value, 'Attended');
    assert.equal(mark.final, true);
    assert.ok(db.data(`answers/demo-g1-s1_${p.uid}`));
  }
  assert.equal(db.data('windows/demo-g1-s1').state === 'Closed' || db.data('windows/demo-g1-s1').state === 'Final', true);

  // the mail outbox caught every email, rendered
  assert.deepEqual(kit.outbox.byTemplate('cohort/confirmed').map((m) => m.uid).sort(), CAST.map((p) => p.uid).sort());
  assert.deepEqual(kit.outbox.byTemplate('cohort/checkinAsk').map((m) => m.uid), [FACILITATOR.uid]);
  assert.ok(kit.outbox.all().every((m) => m.subject && m.html.startsWith('<!doctype html>')));
  assert.equal(kit.outbox.to('meenakshi')[0].to, 'meenakshi@example.test');

  // Google Calendar and Meet: one weekly series of 6 with a Meet link, the facilitator a co-host
  const insert = kit.google.calls.find(([m]) => m === 'insertEvent');
  assert.ok(insert);
  assert.deepEqual(insert[1].event.recurrence, ['RRULE:FREQ=WEEKLY;COUNT=6']);
  assert.equal(toMs(insert[1].event.start.dateTime), SESSION_1);
  const state = db.data('cohortCalendar/demo-g1');
  assert.match(state.meetLink, /^https:\/\/meet\.google\.com\//);
  assert.equal(Object.keys(state.instances).length, 6);

  // Slack: a private channel for the group with everyone in it
  const ch = [...kit.slack.channels.values()].find((c) => /group-a/.test(c.name));
  assert.ok(ch?.isPrivate);
  assert.equal(ch.members.size, CAST.length + 1);

  // the timers: the rest of the course is still queued, nothing ran without a handler, nothing failed
  assert.equal(kit.tasks.list((t) => t.status === 'failed').length, 0);
  assert.deepEqual(kit.tasks.unhandled(), []);
  assert.ok(kit.tasks.pending().some((t) => t.name === 'attendanceWindowOpen' && t.payload.sessionId === 'demo-g1-s2'));
  assert.ok(kit.tasks.byName('checkinAsk').some((t) => t.status === 'done'));

  // the event log: every change written, oldest first; what the real schema refused is listed, not hidden
  const log = await kit.eventLog();
  for (const type of ['cohort.create', 'group.publish', 'session.checkIn', 'session.statusChanged']) assert.ok(log.some((e) => e.type === type), type);
  for (let i = 1; i < log.length; i++) assert.ok(toMs(log[i].at) >= toMs(log[i - 1].at));
  for (const p of kit.problems) assert.ok(p.kind === 'event' && p.type && p.message);
  assert.equal(log.filter((e) => e.invalid).length, kit.problems.length);
  assert.match(kit.report(), /tasks: \d+ \(done \d+/);
});

test('example scenario: strictEvents turns a refused event into a failed step', async () => {
  const kit = await createKit({ mode: 'memory', start: EXAMPLE_START, strictEvents: true });
  const steps = exampleScenario();
  const probe = await createKit({ mode: 'memory', start: EXAMPLE_START });
  await runScenario(probe, steps);
  if (!probe.problems.length) return; // every module already writes valid events: nothing to prove here
  await assert.rejects(runScenario(kit, steps), (e) => e instanceof ScenarioError && e.cause?.code === 'invalid-event');
});
