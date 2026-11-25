// RULES-ATTACK C1: every cohort callable goes through ONE team check (wire.js teamActorOf, the team.js rule): an
// operator whose cohort access ended, who signed in without 2-step, or whose email is not verified is refused.
// Offline: the wiring is built on the test kit's in-memory Firestore; nothing reaches Google, Slack or Cloud Tasks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { memDb } from '../src/cohort/testkit/memdb.js';
import { createCohortWiring, teamActorOf } from '../src/cohort/wire.js';

const NOW = Date.parse('2030-03-10T06:00:00Z');
const OPEN = 'cohort-open';
const OLD = 'cohort-old';
const DAY = 864e5;
const ALL_POWERS = ['people', 'groups', 'sessions', 'attendance', 'feedback', 'approve', 'decide', 'settings', 'automations', 'reports'];
const quiet = { info() {}, warn() {}, error() {} };

function seed() {
  const s = {
    'settings/org': { homeZone: 'Asia/Kolkata' },
    'staff/op': { role: 'operator', email: 'op@example.org', powers: { [OPEN]: ALL_POWERS, [OLD]: ALL_POWERS } },
  };
  for (const [c, end] of [[OPEN, NOW + 90 * DAY], [OLD, NOW - DAY]]) {
    s[`cohorts/${c}`] = { name: c, system: 'v2', status: 'Running', homeZone: 'Asia/Kolkata', accessEndsAt: new Date(end), tracks: [{ id: 't1', name: 'Track one' }] };
    s[`groups/${c}-g1`] = { cohortId: c, trackId: 't1', name: 'Group A', status: 'Published', facilitatorUids: ['fac'], memberUids: ['p1'] };
    s[`sessions/${c}-g1-s1`] = { cohortId: c, groupId: `${c}-g1`, trackId: 't1', number: 1, status: 'Ended', startsAt: new Date(NOW - 3 * 3600e3), version: 0 };
    s[`members/${c}_p1`] = { cohortId: c, uid: 'p1', role: 'participant', trackId: 't1', status: 'NotPlaced', groupId: null };
    s[`requests/${c}-r1`] = { cohortId: c, kind: 'switchTrack', status: 'WaitingForTeam', requesterUid: 'p1', payload: { groupId: `${c}-g1`, toTrackId: 't1' }, version: 0 };
  }
  return s;
}

function build() {
  const db = memDb({ seed: seed(), now: () => NOW });
  const auth = { getUser: async (uid) => ({ uid, email: `${uid}@example.org`, displayName: uid }), getUsers: async () => ({ users: [] }) };
  const isAdminCaller = async (a) => a?.token?.email_verified === true && a?.token?.admin === true;
  return { db, isAdminCaller, cw: createCohortWiring({ db, auth, FieldValue, FieldPath, HttpsError, isAdminCaller, logger: quiet, now: () => NOW }) };
}

const token = (o = {}) => ({ email_verified: true, email: 'op@example.org', firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' }, ...o });
const CASES = {
  'access ended': { cohort: OLD, auth: { uid: 'op', token: token() } },
  'no 2-step': { cohort: OPEN, auth: { uid: 'op', token: token({ firebase: { sign_in_provider: 'password' } }) } },
  'unverified email': { cohort: OPEN, auth: { uid: 'op', token: token({ email_verified: false }) } },
};

test('teamActorOf: the good operator holds powers; the three refused cases hold none', async () => {
  const { db, isAdminCaller } = build();
  const deps = { db, isAdminCaller, now: () => NOW };
  const good = await teamActorOf(deps, { uid: 'op', token: token() }, OPEN);
  assert.ok(good && good.powers.includes('groups') && good.admin === false);
  for (const [name, c] of Object.entries(CASES)) assert.equal(await teamActorOf(deps, c.auth, c.cohort), null, name);
  // an admin claim with an unverified email is not an admin either
  assert.equal(await teamActorOf(deps, { uid: 'a', token: { admin: true, email_verified: false } }, OPEN), null);
  assert.equal((await teamActorOf(deps, { uid: 'a', token: { admin: true, email_verified: true } }, OPEN)).admin, true);
});

// The team callables of every module, each with a payload that reaches its team check
const CALLS = {
  notPlacedDecide: (c) => ({ memberId: `${c}_p1`, option: 'place', groupId: `${c}-g1` }),
  decideRequest: (c) => ({ requestId: `${c}-r1`, decision: 'approve', version: 0 }),
  submitCheckIn: (c) => ({ sessionId: `${c}-g1-s1`, result: 'NotHeld', note: 'The call did not happen this week.' }),
  digestPreview: (c) => ({ cohortId: c, groupId: `${c}-g1` }),
  digestList: (c) => ({ cohortId: c }),
  attendanceCorrect: (c) => ({ memberId: `${c}_p1`, number: 1, to: 'Attended', reason: 'Was on the call, checked.' }),
  cohortWaitlistList: null, // built by wireWaitlist (onCall inside); covered through its actorFor below
  feedbackOverview: (c) => ({ cohortId: c }),
  cohortPeopleList: (c) => ({ cohortId: c }),
  cohortSessionsWeek: (c) => ({ cohortId: c }),
};
const REFUSED = new Set(['permission-denied', 'unauthenticated']);

for (const [name, payload] of Object.entries(CALLS)) {
  if (!payload) continue;
  for (const [why, c] of Object.entries(CASES)) {
    test(`${name} refuses an operator: ${why}`, async () => {
      const { cw } = build();
      const call = cw.callables[name];
      assert.ok(call, `${name} is wired`);
      let err = null;
      try {
        await call.fn({ auth: c.auth, data: payload(c.cohort) });
      } catch (e) {
        err = call.err(e);
      }
      assert.ok(err, `${name} went through for ${why}`);
      assert.ok(err instanceof HttpsError && REFUSED.has(err.code), `${name} ${why}: ${err?.code} ${err?.message}`);
    });
  }
}

test('the waitlist gets the same team check', async () => {
  const { cw } = build();
  for (const [why, c] of Object.entries(CASES)) {
    await assert.rejects(() => cw.services.waitlist.list({ cohortId: c.cohort }, c.auth), (e) => REFUSED.has(e.code), why);
  }
});

// ---------- FX5: the bugs the whole-cohort simulation (test/sim-cohort) found in the wiring ----------
// The runner here is the real T04 runner on the test kit's stepped queue (createCohortWiring({ queue })).
const { createClock } = await import('../src/cohort/testkit/clock.js');
const { createTaskQueue } = await import('../src/cohort/testkit/tasks.js');
const { jobKey } = await import('../src/cohort/keys.js');

function buildRun(extra = {}, start = NOW) {
  const clock = createClock(start);
  const tasks = createTaskQueue({ clock });
  const s = seed();
  const C = OPEN;
  // one Published group with a session to come (version 3: a key of any other version is stale)
  s[`sessions/${C}-g1-s2`] = { cohortId: C, groupId: `${C}-g1`, trackId: 't1', number: 2, status: 'Scheduled', startsAt: new Date(start + 3600e3), durationMin: 120, version: 3 };
  s[`members/${C}_p1`] = { ...s[`members/${C}_p1`], status: 'Placed', groupId: `${C}-g1` };
  s['users/p1'] = { name: 'Pia One', email: 'p1@example.org', tz: 'Asia/Kolkata' };
  s[`cohortPrivate/${C}`] = { testRecipients: ['team@example.org'] };
  Object.assign(s, extra);
  const db = memDb({ seed: s, now: clock.now });
  const auth = { getUser: async (uid) => ({ uid, email: `${uid}@example.org`, displayName: uid }), getUsers: async () => ({ users: [] }) };
  const isAdminCaller = async (a) => a?.token?.email_verified === true && a?.token?.admin === true;
  const cw = createCohortWiring({ db, auth, FieldValue, FieldPath, HttpsError, isAdminCaller, logger: quiet, now: clock.now, queue: tasks.cloudTasks });
  tasks.useRunner(cw.runner);
  const data = async (p) => (await db.doc(p).get()).data();
  return { db, cw, clock, tasks, data, C };
}
const ADMIN_AUTH = { uid: 'adm', token: { admin: true, email_verified: true, email: 'adm@example.org', firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' } } };

test('FX5 bug 1: the attendance timers get the caller key, so the window opens on its version', async () => {
  const { cw, clock, tasks, data, C } = buildRun();
  const sid = `${C}-g1-s2`;
  const out = await cw.services.attendance.scheduleWindow({ sessionId: sid });
  assert.ok(out.timers.includes(jobKey(sid, 'windowOpen', 3)));
  await tasks.runDue({ until: clock.now() + 3600e3 + 60e3 });
  assert.equal((await data(`windows/${sid}`)).state, 'Open');
  assert.equal((await data(`members/${C}_p1`)).status, 'OnTrack', 'Placed -> OnTrack at the first own session');
});

test('FX5 bug 2: Approve on a removal item holds it for the 10 second Undo, then the person is Removed', async () => {
  const C = OPEN;
  const memberId = `${C}_p1`;
  const { cw, clock, tasks, data } = buildRun({
    [`members/${memberId}`]: { cohortId: C, uid: 'p1', role: 'participant', trackId: 't1', status: 'RemovalPending', groupId: `${C}-g1` },
    [`approvals/removal_${memberId}`]: { cohortId: C, kind: 'removal', subject: { memberId, uid: 'p1', trackId: 't1' }, payload: { finalMisses: 2, maxMissed: 1, sessionsToCome: 3 }, state: 'Waiting', powerNeeded: 'people', mode: 'ask', askAgainAt: null, version: 1, lockedBy: null, lockedAt: null },
  });
  const approve = cw.wireBuilt((o, h) => h, {}).approveApproval;
  const r = await approve({ auth: ADMIN_AUTH, data: { approvalId: `removal_${memberId}`, version: 1 } });
  assert.equal(r.state, 'Done');
  assert.equal((await data(`members/${memberId}`)).status, 'RemovalPending', 'held for the Undo');
  const hold = r.result;
  assert.equal(hold?.status, 'held');
  await tasks.runDue({ until: clock.now() + 11e3 });
  assert.equal((await data(`members/${memberId}`)).status, 'Removed');
  assert.ok(!(await data(`groups/${C}-g1`)).memberUids.includes('p1'));
  // the calendar half of the removal has a handler (T24 REMOVAL_JOBS.calendar)
  assert.ok(cw.runner.handlers.has('calendarRemoveGuest'));
});

test('FX5 bug 3: a one-week switch Lapses when its host is Not held (requests.onHostGone wired)', async () => {
  const C = OPEN;
  const host = `${C}-g1-s2`;
  const { cw, db, data } = buildRun({
    [`requests/${C}-w1`]: { cohortId: C, kind: 'switchWeek', status: 'Booked', requesterUid: 'p2', memberId: `${C}_p2`, payload: { sessionNumber: 2, fromGroupId: `${C}-g2`, toGroupId: `${C}-g1`, ownSessionId: `${C}-g2-s2`, hostSessionId: host }, version: 1 },
    [`members/${C}_p2`]: { cohortId: C, uid: 'p2', role: 'participant', trackId: 't1', status: 'OnTrack', groupId: `${C}-g2`, tz: 'Asia/Kolkata' },
  });
  // the host is checked in Not held: the T25 hook job runs attendance, then the switch Lapses (E39, LOGIC 2.9)
  await db.doc(`sessions/${host}`).set({ status: 'NotHeld' }, { merge: true });
  await cw.runner.handlers.get('attendanceCheckinChanged').run({ data: { cohortId: C, sessionId: host, from: 'Unconfirmed', to: 'NotHeld' } });
  assert.equal((await data(`requests/${C}-w1`)).status, 'Lapsed');
});

test('FX6 wiring: the weekly email, reminder and at risk jobs are registered on the runner', () => {
  const { cw } = buildRun();
  for (const n of ['weeklyEmail', 'sessionReminder', 'atRiskEmail']) assert.ok(cw.runner.handlers.has(n), n);
});
