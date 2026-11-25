// The real-life test kit (task G13; mockups/cohort-admin/TEST-BRIEF.md section 3). One fake clock that every cohort
// module takes, recording fakes for Google Calendar and Meet, Slack, the mail outbox, push and Cloud Tasks, the real
// cohort modules wired to them, and runScenario(steps) to walk a cohort with a fast clock.
//
//   const kit = await createKit({ mode: 'memory', start: '2030-03-01T04:30:00Z' })
//   kit.clock        clock.js: now(), advance(), day(n)
//   kit.db           memDb (memory) or the emulator Firestore (emulator, project demo-aisin only)
//   kit.tasks        tasks.js: the queue you step (runNext, runDue({ until }), runUntilDay(n))
//   kit.outbox       outbox.js: every email, rendered, kept for review
//   kit.push, kit.google (T20 fake: calendar, meet), kit.slack (T21 fake workspace), kit.approvals, kit.undo
//   kit.deps         the deps object of the function style modules (onboarding, checkin, feedback)
//   kit.m            the real modules, wired: onboarding, checkin, feedback (modules), attendance, notplaced,
//                    waitlist, calendar, slackBot, runner (instances); their timers are registered on kit.tasks
//   kit.problems     what the real event schema refused (the entry is still written so the run goes on)
//   kit.eventLog()   every event entry, oldest first
//   kit.report()     a short text summary of the run: tasks, emails, problems
//
// Safety (guard.js): memory mode refuses any db but its own; emulator mode refuses to start unless
// FIRESTORE_EMULATOR_HOST is local and the project is demo-aisin. Nothing here calls Google, Slack, mail or a real
// Firebase project: every client is a fake.
//
// The cohort modules import ../../shared/ through shared-hook.js, so they are loaded with import() after the hook.

import { createClock, toMs, DAY, HOUR, MINUTE } from './clock.js';
import { assertSafeEnv, DEMO_PROJECT, TestkitEnvError } from './guard.js';
import { isMemDb, memDb, MemFieldValue } from './memdb.js';
import { createOutbox, reviewRender } from './outbox.js';
import { createTaskQueue } from './tasks.js';

export { createClock, toMs, DAY, HOUR, MINUTE, assertSafeEnv, DEMO_PROJECT, TestkitEnvError, isMemDb, memDb, createOutbox, reviewRender, createTaskQueue };
export { runScenario, ScenarioError, ACTIONS } from './scenario.js';
export { exampleScenario } from './example.js';

export const TEST_CALENDAR_ID = 'aisin-test-cohorts@group.calendar.google.com';

async function emulatorDb() {
  const [{ initializeApp, getApps }, { getFirestore }] = await Promise.all([import('firebase-admin/app'), import('firebase-admin/firestore')]);
  const app = getApps().find((a) => a.name === 'aisin-testkit') || initializeApp({ projectId: DEMO_PROJECT }, 'aisin-testkit');
  return getFirestore(app);
}

export async function createKit(opts = {}) {
  const { mode = 'memory', start, env = process.env, homeZone = 'Asia/Kolkata', seed = {}, strictTasks = false, strictEvents = false, render, slackUsers = {}, wire = true } = opts;
  // the gate comes first: nothing is read or written before it passes
  const safe = assertSafeEnv({ mode, env, projectId: opts.projectId, db: opts.db, isMemDb });
  if (start == null) throw new TypeError('createKit needs { start }: the first instant of the run');

  await import('./shared-hook.js');
  const [events, settings, fakes] = await Promise.all([import('../events.js'), import('../../../shared/settings.js'), import('./fakes.js')]);

  const clock = createClock(start);
  const db = opts.db || (mode === 'memory' ? memDb({ seed, now: clock.now }) : await emulatorDb());
  if (mode === 'emulator' && Object.keys(seed).length) for (const [p, d] of Object.entries(seed)) await db.doc(p).set(d);
  const deleteField = mode === 'memory' ? () => MemFieldValue.delete() : (await import('firebase-admin/firestore')).FieldValue.delete;

  const problems = [];
  const writeEvent = (tx, input, o = {}) => {
    const at = clock.stamp();
    try {
      return events.writeEvent(tx, input, { db, at, ...o });
    } catch (e) {
      if (e?.code !== 'invalid-event' || strictEvents) throw e;
      problems.push({ at: clock.now(), kind: 'event', type: input?.type ?? null, message: e.message, input: structuredClone(input ?? {}) });
      const ref = db.collection(events.EVENTS).doc();
      const { actor, object, ...rest } = input ?? {};
      rest.objectRef = typeof object === 'string' ? object : object?.path ?? (object?.collection ? `${object.collection}/${object.id}` : null);
      const kept = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && typeof v !== 'function'));
      tx.set(ref, { ...structuredClone(kept), actorUid: actor === 'system' || actor?.system ? 'system' : actor?.uid ?? 'unknown', at, invalid: e.message });
      return { id: ref.id, ref };
    }
  };

  const emailOf = async (uid) => {
    const s = await db.doc(`users/${uid}`).get();
    return s.exists ? s.data().email ?? null : null;
  };
  const nameOf = async (uid) => {
    const s = await db.doc(`users/${uid}`).get();
    return s.exists ? String(s.data().name ?? '').split(' ')[0] : '';
  };

  const outbox = createOutbox({ clock, db, render, emailOf });
  const tasks = createTaskQueue({ clock, strict: strictTasks, afterTask: () => outbox.sync() });
  const push = fakes.fakePush({ clock });
  const google = fakes.fakeGoogle({ insideDomain: 'aisafetyindia.org' });
  const slack = fakes.fakeSlack({ users: slackUsers });
  const approvals = fakes.fakeApprovals({ db, clock });
  const undo = fakes.fakeUndo({ tasks, clock });

  const deps = {
    db,
    now: clock.now,
    stamp: (t) => new Date(t),
    org: { homeZone },
    getSetting: settings.getSetting,
    writeEvent,
    jobs: tasks.jobs,
    mail: outbox,
    push,
    notify: push,
    approvals,
    undo,
    deleteField,
    emailOf,
    nameOf,
  };

  const kit = {
    mode: safe.mode,
    clock,
    db,
    tasks,
    outbox,
    push,
    google,
    slack,
    approvals,
    undo,
    deps,
    problems,
    writeEvent,
    m: {},
    async eventLog() {
      const snap = await db.collection(events.EVENTS).get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => toMs(a.at) - toMs(b.at));
    },
    report() {
      const all = tasks.list();
      const count = (s) => all.filter((t) => t.status === s).length;
      const lines = [
        `clock ${clock.iso()} (day ${clock.dayOf()})`,
        `tasks: ${all.length} (done ${count('done')}, queued ${count('queued')}, cancelled ${count('cancelled')}, failed ${count('failed')}, unhandled ${count('unhandled')})`,
        ...tasks.unhandled().map((t) => `  unhandled ${t.name} ${t.key}`),
        `emails: ${outbox.all().length}, duplicates held back: ${outbox.duplicates.length}`,
        `push: ${push.sent.length}, calendar calls: ${google.calls.length}, slack calls: ${slack.calls.length}`,
        `problems: ${problems.length}`,
        ...problems.map((p) => `  ${p.kind} ${p.type}: ${p.message}`),
      ];
      return lines.join('\n');
    },
  };
  if (wire) kit.m = await wireModules(kit, settings.getSetting);
  return kit;
}

// The real modules on the kit's fakes, and every timer they set registered on the queue by its job name
async function wireModules(kit, getSetting) {
  const { db, clock, tasks, outbox, deps, writeEvent } = kit;
  const [onboarding, checkin, feedback, attendanceMod, notplacedMod, waitlistMod, calendarMod, slackMod, jobsMod] = await Promise.all([
    import('../onboarding.js'),
    import('../checkin.js'),
    import('../feedback.js'),
    import('../attendance.js'),
    import('../notplaced.js'),
    import('../waitlist.js'),
    import('../calendar.js'),
    import('../slack.js'),
    import('../jobs.js'),
  ]);
  const stamp = (t) => new Date(t);
  const homeZoneOf = async (cohort) => cohort?.homeZone ?? deps.org.homeZone;
  const quiet = { info() {}, warn() {}, error() {}, log() {} };

  const attendance = attendanceMod.createAttendance({ db, writeEvent, scheduler: tasks.scheduler, getSetting, now: clock.now, stamp, homeZoneOf, queueMail: outbox.queueMail, log: quiet });
  const notplaced = notplacedMod.createNotPlaced({ db, writeEvent, scheduler: tasks.scheduler, now: clock.now, stamp, homeZoneOf, queueMail: outbox.queueMail, log: quiet });
  const waitlist = waitlistMod.createWaitlist({
    db,
    now: clock.now,
    writeEvent,
    jobs: tasks.waitlistJobs,
    homeZone: deps.org.homeZone,
    notify: async (m) => outbox.send({ ...m, uid: m.toUid ?? m.uid }),
    people: { get: async (uid) => (await db.doc(`users/${uid}`).get()).data() ?? null },
  });
  const calendar = calendarMod.createCalendarService({ db, writeEvent, calendar: kit.google.calendar, meet: kit.google.meet, calendarId: TEST_CALENDAR_ID, now: clock.now, sleep: async () => {}, random: () => 0.5 });
  const slackBot = slackMod.createSlackService({ db, slack: kit.slack.client, writeEvent, getSetting, emailOf: deps.emailOf, now: clock.now, sleep: async () => {}, random: () => 0.5 });
  const runner = jobsMod.createJobRunner({ db, queue: tasks.cloudTasks, writeEvent, getSetting, now: clock.now, logger: quiet });
  tasks.useRunner(runner);

  // the feedback form reads the window attendance writes (windows/{sessionId})
  const fbDeps = { ...deps, paths: { ...feedback.PATHS, window: (id) => `windows/${id}` } };

  // timers, by the job name each module puts on the task
  // onboarding timers by their job names (onboarding.JOB, G19); the undo holds fire their kind (UNDO_KIND)
  tasks.handle(onboarding.JOB.nudge, (t) => onboarding.jobs.nudge(deps, t.payload));
  tasks.handle(onboarding.JOB.welcome, (t) => onboarding.jobs.welcome(deps, t.payload));
  for (const [kind, run] of Object.entries(onboarding.undoExecutors(deps))) tasks.handle(kind, (t) => run({ payload: t.payload }));
  for (const [k, name] of Object.entries(checkin.JOB_NAMES)) if (checkin.jobs[k]) tasks.handle(name, (t) => checkin.jobs[k](deps, t.payload));
  for (const [name, fn] of Object.entries(attendance.handlers)) tasks.handle(name, (t) => fn({ key: t.key, data: t.payload }));
  tasks.handle(checkin.ATTENDANCE_HOOK, (t) => attendance.onCheckin({ sessionId: t.payload.sessionId }));
  tasks.handle(notplacedMod.JOB_PICK_DUE, (t) => notplaced.onPickDue({ ...t.payload, key: t.payload?.key ?? t.key }));
  tasks.handle(onboarding.JOB.lateJoiner, (t) => notplaced.start({ memberId: `${t.payload.cohortId}_${t.payload.uid}`, reason: 'lateJoiner' }));
  for (const [name, fn] of Object.entries(waitlist.handlers)) tasks.handle(name, (t) => fn(t.payload));
  const cohortCtx = async (cohortId) => {
    const c = (await db.doc(`cohorts/${cohortId}`).get()).data() ?? {};
    const priv = (await db.doc(`cohortPrivate/${cohortId}`).get()).data() ?? {};
    return { cohort: { id: cohortId, ...c }, cohortId, testMode: jobsMod.testModeOn(c, 'auto.slack'), teamEmails: priv.testRecipients ?? [] };
  };
  const slackJoin = async (t) => slackBot.addToLogistics(await cohortCtx(t.payload.cohortId), { person: { uid: t.payload.uid } });
  tasks.handle(onboarding.JOB.slackJoin, slackJoin);
  tasks.handle('slack.invite', slackJoin);
  const slackLeave = async (t) => {
    const g = (await db.doc(`groups/${t.payload.groupId}`).get()).data();
    return slackBot.removeFromGroup(await cohortCtx(t.payload.cohortId), { group: { id: t.payload.groupId, ...g }, person: { uid: t.payload.uid } });
  };
  tasks.handle(onboarding.JOB.slackLeave, slackLeave);
  tasks.handle('slack.remove', slackLeave);

  return { onboarding, checkin, feedback, fbDeps, attendance, notplaced, waitlist, calendar, slackBot, runner, jobs: jobsMod };
}
