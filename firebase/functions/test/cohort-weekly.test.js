// FX6: weekly session email, session reminder, at risk (missed) email (src/cohort/weekly.js). Memory mode of the test
// kit only: no emulator, no Google, no mail server. node --test test/cohort-weekly.test.js
import assert from 'node:assert/strict';
import test from 'node:test';
import { createKit, HOUR, DAY, MINUTE } from '../src/cohort/testkit/index.js';

const weekly = await import('../src/cohort/weekly.js');
const time = await import('../shared/time.js');
const { makeCohortMail } = await import('../shared/emails/data.mjs');

const START = '2030-03-01T04:30:00Z'; // Friday
const T0 = Date.parse(START);
const SESSION = Date.parse('2030-03-05T13:30:00Z'); // Tuesday 19:00 IST, 17:30 Dubai, 13:30 London
const SUN_IST = Date.parse('2030-03-03T12:30:00Z'); // Sunday 18:00 IST
const SUN_DUBAI = Date.parse('2030-03-03T14:00:00Z');
const SUN_LONDON = Date.parse('2030-03-03T18:00:00Z');

const person = (uid, status, tz, extra = {}) => ({ cohortId: 'c1', uid, role: 'participant', status, trackId: 'technical', tz, groupId: 'g1', ...extra });

function seed(over = {}) {
  return {
    'cohorts/c1': { name: 'Demo Cohort', homeZone: 'Asia/Kolkata', format: 'weekly', testMode: false, tracks: [{ id: 'technical', name: 'Technical AI Safety', overrides: {} }], ...(over.cohort || {}) },
    'groups/g1': { cohortId: 'c1', trackId: 'technical', name: 'Group A', status: 'Published', facilitatorUids: ['f'], memberUids: ['a', 'b', 'c', 'd', 'e'], schedule: { weekday: 2, startLocal: '19:00', tz: 'Asia/Kolkata', durationMin: 120 }, calendar: { meetLink: 'https://meet.google.com/abc-defg-hij' }, ...(over.group || {}) },
    'sessions/g1-s1': { cohortId: 'c1', groupId: 'g1', trackId: 'technical', number: 1, startsAt: new Date(SESSION), durationMin: 120, status: 'Scheduled', version: 1, visitorUids: ['v'], ...(over.session || {}) },
    'members/c1_a': person('a', 'OnTrack', 'Asia/Kolkata'),
    'members/c1_b': person('b', 'OnTrack', 'Asia/Dubai'),
    'members/c1_c': person('c', 'Placed', 'Europe/London'),
    'members/c1_d': person('d', 'Removed', 'Asia/Kolkata'),
    'members/c1_e': person('e', 'OnTrack', 'Asia/Kolkata'),
    'members/c1_v': person('v', 'OnTrack', 'Asia/Kolkata', { groupId: 'g2' }),
    'members/c1_f': { cohortId: 'c1', uid: 'f', role: 'facilitator', status: 'Assigned', tz: 'Asia/Kolkata' },
    'visits/g1-s1_e': { cohortId: 'c1', uid: 'e', ownSessionId: 'g1-s1', hostSessionId: 'g2-s1', state: 'Booked' },
    'visits/g2-s1_v': { cohortId: 'c1', uid: 'v', ownSessionId: 'g2-s1', hostSessionId: 'g1-s1', state: 'Booked' },
    'users/f': { name: 'Ananya Rao' },
    ...(over.extra || {}),
  };
}

async function setup(over) {
  const kit = await createKit({ mode: 'memory', start: START, seed: seed(over) });
  const deps = { ...kit.deps, runner: kit.m.runner };
  weekly.register(kit.m.runner, deps);
  return { kit, deps };
}
const run = (kit, until) => kit.tasks.runDue({ until });
const mails = (kit, template) => kit.outbox.all().filter((m) => !template || m.template === template);

test('weekly email: each person at 18:00 in their own zone, only people who should get it', async () => {
  const { kit, deps } = await setup();
  const out = await weekly.scheduleSession(deps, 'g1-s1');
  assert.equal(out.weekly.length, 2 + 0 + 1 - 0 === 3 ? 3 : 3); // Kolkata, Dubai, London
  assert.deepEqual(out.weekly.map((w) => w.runAt).sort(), [SUN_IST, SUN_DUBAI, SUN_LONDON]);
  await run(kit, SESSION - HOUR - MINUTE);
  const weeklyTo = mails(kit, 'weekly').map((m) => m.uid).sort();
  assert.deepEqual(weeklyTo, ['a', 'b', 'c', 'v']); // not d (removed), not e (visiting elsewhere)
  assert.deepEqual(mails(kit, 'facilitatorWeekly').map((m) => m.uid), ['f']);
  const at = (uid) => mails(kit).find((m) => m.uid === uid).at;
  assert.equal(at('a'), SUN_IST);
  assert.equal(at('b'), SUN_DUBAI);
  assert.equal(at('c'), SUN_LONDON);
  assert.equal(kit.outbox.duplicates.length, 0);
});

test('facts are instants and numbers, never finished text; the real T22 builder writes them in the zone', async () => {
  const { kit, deps } = await setup();
  await weekly.scheduleSession(deps, 'g1-s1');
  await run(kit, SUN_LONDON + HOUR);
  const mail = makeCohortMail(time);
  for (const m of mails(kit, 'weekly')) {
    assert.equal(typeof m.data.startAt, 'number');
    assert.equal(m.data.startAt, SESSION);
    assert.equal(m.data.windowHours, 6);
    assert.equal(m.data.joinUrl, 'https://meet.google.com/abc-defg-hij');
    const built = mail.build('weekly', { ...m.data, firstName: 'Test', zone: m.zone, testMode: false });
    assert.ok(built.name === 'cohort-weekly');
  }
  const fac = mails(kit, 'facilitatorWeekly')[0];
  assert.equal(mail.build('facilitatorWeekly', { ...fac.data, zone: fac.zone, testMode: false }).name, 'cohort-facilitator-weekly');
  const london = mails(kit, 'weekly').find((m) => m.uid === 'c');
  const built = mail.build('weekly', { ...london.data, zone: 'Europe/London', testMode: false });
  assert.match(JSON.stringify(built.data), /1:30/); // 1:30 pm in London
});

test('once per person: scheduling and the sweep again send nothing new; every run writes an event with the cohort id', async () => {
  const { kit, deps } = await setup();
  await weekly.scheduleSession(deps, 'g1-s1');
  await run(kit, SUN_LONDON + HOUR);
  const n = mails(kit).length;
  const r = await weekly.sweepSessions(deps);
  assert.equal(r.errors.length, 0);
  await run(kit, SESSION - 2 * HOUR);
  assert.equal(mails(kit, 'weekly').length, 4);
  assert.equal(mails(kit).length, n);
  const log = (await kit.eventLog()).filter((e) => e.type === 'email.weekly');
  assert.equal(log.length, 3);
  assert.ok(log.every((e) => e.cohortId === 'c1' && e.objectRef === 'sessions/g1-s1'));
});

test('reminder: one hour before, Join only, urgent, once per version', async () => {
  const { kit, deps } = await setup();
  await weekly.scheduleSession(deps, 'g1-s1');
  await run(kit, SESSION - 2 * HOUR);
  assert.equal(mails(kit, 'sessionReminder').length, 0);
  await run(kit, SESSION - 59 * MINUTE);
  const rem = mails(kit, 'sessionReminder');
  assert.deepEqual(rem.map((m) => m.uid).sort(), ['a', 'b', 'c', 'f', 'v']);
  assert.ok(rem.every((m) => m.at === SESSION - HOUR && m.data.minutesBefore === 60));
  assert.ok(rem[0].dedupeKey.includes(':1:'));
});

test('a moved session: the old timers do nothing, the weekly email is not sent twice, the reminder follows the new time', async () => {
  const { kit, deps } = await setup();
  await weekly.scheduleSession(deps, 'g1-s1');
  await run(kit, SUN_LONDON + HOUR);
  const moved = SESSION + 2 * HOUR;
  await kit.db.doc('sessions/g1-s1').update({ startsAt: new Date(moved), version: 2 });
  await weekly.onSessionWrite(deps, { before: { startsAt: new Date(SESSION), version: 1, status: 'Scheduled', groupId: 'g1' }, after: { id: 'g1-s1', startsAt: new Date(moved), version: 2, status: 'Scheduled', groupId: 'g1' } });
  await run(kit, moved);
  assert.equal(mails(kit, 'weekly').length, 4);
  const rem = mails(kit, 'sessionReminder');
  assert.equal(rem.length, 5);
  assert.ok(rem.every((m) => m.at === moved - HOUR && m.data.startAt === moved));
  assert.deepEqual(await weekly.onSessionWrite(deps, { before: { startsAt: new Date(moved), version: 2, status: 'Scheduled', groupId: 'g1' }, after: { id: 'g1-s1', startsAt: new Date(moved), version: 2, status: 'Scheduled', groupId: 'g1' } }), { skipped: 'unchanged' });
});

test('a person removed, or who left, before the timer fires gets nothing', async () => {
  const { kit, deps } = await setup();
  await weekly.scheduleSession(deps, 'g1-s1');
  await kit.db.doc('members/c1_a').update({ status: 'Removed' });
  await kit.db.doc('members/c1_b').update({ status: 'Withdrew' });
  await kit.db.doc('members/c1_f').update({ status: 'Past' });
  await run(kit, SESSION - 2 * HOUR);
  assert.deepEqual(mails(kit, 'weekly').map((m) => m.uid).sort(), ['c', 'v']);
  assert.equal(mails(kit, 'facilitatorWeekly').length, 0);
  assert.ok(mails(kit, 'sessionReminder').every((m) => !['a', 'b', 'f', 'd'].includes(m.uid)));
});

test('nothing for a cancelled session, an unpublished group or a session that has started', async () => {
  for (const over of [{ session: { status: 'Cancelled' } }, { group: { status: 'Suggested' } }]) {
    const { kit, deps } = await setup(over);
    const out = await weekly.scheduleSession(deps, 'g1-s1');
    assert.equal(out.scheduled, 0);
    await run(kit, SESSION);
    assert.equal(mails(kit).length, 0);
  }
  const { kit, deps } = await setup();
  await weekly.scheduleSession(deps, 'g1-s1');
  await kit.db.doc('sessions/g1-s1').update({ status: 'Cancelled' }); // after the timers were set, same version
  await run(kit, SESSION);
  assert.equal(mails(kit).length, 0);
});

test('automation modes: Off sends nothing, Ask me first waits for approval, test mode is on when missing', async () => {
  const off = await setup({ cohort: { settings: { automations: { 'auto.weeklyEmail': 'Off' } } } });
  const o = await weekly.scheduleSession(off.deps, 'g1-s1');
  assert.deepEqual(o.weekly, []);
  await run(off.kit, SESSION - 2 * HOUR);
  assert.equal(mails(off.kit, 'weekly').length, 0);

  const ask = await setup({ cohort: { settings: { automations: { 'auto.weeklyEmail': 'AskFirst' } } } });
  await weekly.scheduleSession(ask.deps, 'g1-s1');
  await run(ask.kit, SESSION - 2 * HOUR);
  assert.equal(mails(ask.kit, 'weekly').length, 0);
  const approvals = ask.kit.db.paths('approvals');
  assert.equal(approvals.length, 3);
  assert.ok(approvals.every((p) => p.startsWith('approvals/weeklyEmail_')));
  assert.equal(ask.kit.db.data(approvals[0]).powerNeeded, 'emails');

  const tm = await setup();
  await kit_unset(tm.kit);
  await weekly.scheduleSession(tm.deps, 'g1-s1');
  await run(tm.kit, SUN_LONDON + HOUR);
  assert.ok(mails(tm.kit).length > 0 && mails(tm.kit).every((m) => m.testMode === true));
});
async function kit_unset(kit) {
  const c = kit.db.data('cohorts/c1');
  delete c.testMode;
  await kit.db.doc('cohorts/c1').set(c);
}

test('dry run records the plan and sends nothing', async () => {
  const { kit, deps } = await setup({ cohort: { dryRun: { 'auto.weeklyEmail': true } } });
  await weekly.scheduleSession(deps, 'g1-s1');
  await run(kit, SUN_LONDON + HOUR);
  assert.equal(mails(kit, 'weekly').length, 0);
  const jobs = kit.db.paths('jobs').map((p) => kit.db.data(p)).filter((j) => j.job === 'weeklyEmail');
  assert.equal(jobs.length, 3);
  assert.ok(jobs.every((j) => j.status === 'DryRun' && Array.isArray(j.plan.to)));
});

test('intensive format sends the evening before; a quiet hour setting waits for the morning (night rule)', () => {
  const cohort = { format: 'intensive' };
  const t = weekly.weeklyDueAt({ startAt: SESSION, zone: 'Asia/Kolkata', cohort, trackId: null });
  assert.equal(t, Date.parse('2030-03-04T12:30:00Z')); // Monday 18:00 IST
  const late = { settings: { windows: { 'session.weeklyEmail': { days: 2, at: '23:00' } } } };
  const u = weekly.weeklyDueAt({ startAt: SESSION, zone: 'Asia/Kolkata', cohort: late, trackId: null });
  assert.equal(u, time.atLocalTime('2030-03-04', '09:00', 'Asia/Kolkata'));
  assert.equal(weekly.weeklyDueAt({ startAt: SESSION, zone: 'Asia/Kolkata', cohort: { settings: { windows: { 'session.weeklyEmail': 'off' } } }, trackId: null }), null);
  // a group published late: never earlier than now
  assert.equal(weekly.weeklyDueAt({ startAt: SESSION, zone: 'Asia/Kolkata', cohort: {}, trackId: null, now: SUN_IST + 3 * HOUR }), SUN_IST + 3 * HOUR);
});

test('recipientsOf: statuses, away, excused, visitors need a booked visit', () => {
  const members = {
    a: person('a', 'OnTrack', 'Asia/Kolkata'),
    b: person('b', 'Withdrew', 'Asia/Kolkata'),
    c: person('c', 'OnTrack', 'Asia/Kolkata', { notHeldForThem: [1] }),
    d: person('d', 'AtRisk', 'Asia/Kolkata'),
    v: person('v', 'OnTrack', 'Asia/Kolkata'),
    w: person('w', 'OnTrack', 'Asia/Kolkata'),
    f: { role: 'facilitator', status: 'Active', uid: 'f' },
  };
  const out = weekly.recipientsOf({
    session: { number: 1, visitorUids: ['v', 'w'], substituteUids: [] },
    group: { facilitatorUids: ['f'], memberUids: ['a', 'b', 'c', 'd'] },
    members,
    awayVisits: [{ uid: 'd', state: 'Booked' }],
    hostVisits: [{ uid: 'v', state: 'Booked' }],
  });
  assert.deepEqual(out.map((p) => `${p.role}:${p.uid}`), ['facilitator:f', 'participant:a', 'visitor:v']);
});

// ---------- at risk ----------

const mark = (over = {}) => ({ cohortId: 'c1', uid: 'a', memberId: 'c1_a', number: 1, value: 'Missed', final: false, sessionId: 'g1-s1', missJudgedAt: new Date(SESSION + 8 * HOUR), markFinalAt: new Date(SESSION + 4 * DAY), missedEmailAt: null, version: 1, ...over });

test('at risk: a missed mark whose email never went is mailed once, with the count; the mark is stamped', async () => {
  const { kit, deps } = await setup({ extra: { 'marks/c1_a_1': mark(), 'members/c1_a': person('a', 'AtRisk', 'Asia/Kolkata') } });
  kit.clock.set(SESSION + 9 * HOUR);
  assert.deepEqual(await weekly.sweepAtRisk(deps), { marks: 1, scheduled: 1 });
  await kit.tasks.runDue({ until: SESSION + 10 * HOUR });
  const m = mails(kit, 'missed');
  assert.equal(m.length, 1);
  assert.equal(m[0].uid, 'a');
  assert.equal(m[0].data.misses, 1);
  assert.equal(m[0].data.maxMissed, 1);
  assert.equal(m[0].data.startAt, SESSION);
  assert.equal(typeof m[0].data.markFinalAt, 'number');
  const built = makeCohortMail(time).build('missed', { ...m[0].data, zone: m[0].zone, testMode: false });
  assert.equal(built.name, 'cohort-missed');
  assert.ok(kit.db.data('marks/c1_a_1').missedEmailAt);
  assert.deepEqual(await weekly.sweepAtRisk(deps), { marks: 0, scheduled: 0 });
  const log = (await kit.eventLog()).filter((e) => e.type === 'email.atRisk');
  assert.equal(log.length, 1);
  assert.equal(log[0].cohortId, 'c1');
  assert.equal(log[0].after.atRisk, true);
});

test('at risk: never while a removal waits, for someone removed, with an approval already, or already mailed', async () => {
  const extra = {
    'marks/c1_a_1': mark(),
    'marks/c1_b_1': mark({ uid: 'b', memberId: 'c1_b' }),
    'marks/c1_c_1': mark({ uid: 'c', memberId: 'c1_c' }),
    'marks/c1_e_1': mark({ uid: 'e', memberId: 'c1_e', missedEmailAt: new Date(SESSION + 8 * HOUR) }),
    'members/c1_a': person('a', 'RemovalPending', 'Asia/Kolkata'),
    'members/c1_b': person('b', 'Removed', 'Asia/Dubai'),
    'approvals/missedEmail_c1_c_1': { state: 'Waiting', kind: 'missedEmail' },
  };
  const { kit, deps } = await setup({ extra });
  kit.clock.set(SESSION + 9 * HOUR);
  await weekly.sweepAtRisk(deps);
  await kit.tasks.runDue({ until: SESSION + 10 * HOUR });
  assert.equal(mails(kit, 'missed').length, 0);
});

test('at risk: waits out the grace period, and Off sends nothing', async () => {
  const { kit, deps } = await setup({ extra: { 'marks/c1_a_1': mark({ missJudgedAt: new Date(SESSION + 8 * HOUR) }) } });
  kit.clock.set(SESSION + 8 * HOUR + 5 * MINUTE);
  assert.deepEqual(await weekly.sweepAtRisk(deps), { marks: 0, scheduled: 0 });
  const off = await setup({ cohort: { settings: { automations: { 'auto.missedEmail': 'Off' } } }, extra: { 'marks/c1_a_1': mark() } });
  off.kit.clock.set(SESSION + 9 * HOUR);
  await weekly.sweepAtRisk(off.deps);
  await off.kit.tasks.runDue({ until: SESSION + 10 * HOUR });
  assert.equal(mails(off.kit, 'missed').length, 0);
});

test('job specs follow the T04 rules: names without dots, automation keys, approvals, unique registration', async () => {
  const specs = weekly.jobSpecs({});
  for (const [name, s] of Object.entries(specs)) {
    assert.match(name, /^[a-z][A-Za-z0-9]{0,59}$/);
    assert.equal(typeof s.run, 'function');
    assert.equal(typeof s.plan, 'function');
    assert.match(s.automation, /^auto\./);
  }
  assert.deepEqual(Object.keys(specs).sort(), ['atRiskEmail', 'sessionReminder', 'weeklyEmail']);
  const { kit, deps } = await setup();
  assert.throws(() => weekly.register(kit.m.runner, deps), /already registered/);
});
