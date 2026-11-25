// T25 facilitator check-in (src/cohort/checkin.js) with fakes only: no Firebase, no email, no push. node --test.
//
// The functions import ../../shared/, the copy tools/bundle-shared.mjs writes. Until that copy holds shared/logic,
// time.js and settings.js, the hook below reads them from the repo's shared/ instead (test only).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /\/shared\//.test(spec) && ctx.parentURL.includes('/firebase/functions/')) {
      const url = new URL(spec, ctx.parentURL);
      const p = fileURLToPath(url);
      if (!existsSync(p)) {
        const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
        if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
      }
    }
    return next(spec, ctx);
  },
});

const ci = await import('../src/cohort/checkin.js');
const { formatDateTime } = await import('../../../shared/time.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const START = Date.parse('2030-03-05T13:30:00Z'); // any instant; everything below is derived from it
const END = START + 120 * MIN;
const CLOSE = START + 6 * HOUR; // feedback.windowHours default 6
const DEADLINE = CLOSE + 24 * HOUR; // checkin.deadlineHours default 24
const HOME = 'Asia/Kolkata';
const DEL = Symbol('delete');

// ---------- fakes ----------

function fakeDb(seed) {
  const data = new Map(Object.entries(structuredClone(seed)));
  const snap = (path) => ({ id: path.split('/').pop(), exists: data.has(path), data: () => structuredClone(data.get(path)) });
  const ref = (path) => ({ path, get: async () => snap(path) });
  const patchIn = (path, patch) => {
    const next = { ...data.get(path) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === DEL) delete next[k];
      else next[k] = structuredClone(v);
    }
    data.set(path, next);
  };
  const query = (name, filters) => ({
    where: (f, op, v) => query(name, [...filters, [f, op, v]]),
    get: async () => ({
      docs: [...data.keys()]
        .filter((p) => p.startsWith(`${name}/`) && p.split('/').length === 2)
        .filter((p) =>
          filters.every(([f, op, v]) => {
            const x = data.get(p)[f];
            if (op === '==') return x === v;
            if (op === 'in') return v.includes(x);
            if (op === 'array-contains') return Array.isArray(x) && x.includes(v);
            throw new Error(`fake: ${op}`);
          }),
        )
        .map(snap),
    }),
  });
  return {
    data,
    doc: ref,
    collection: (name) => query(name, []),
    async runTransaction(fn) {
      const backup = new Map([...data].map(([k, v]) => [k, structuredClone(v)]));
      const tx = {
        get: async (r) => snap(r.path),
        set: (r, d) => data.set(r.path, structuredClone(d)),
        update: (r, patch) => patchIn(r.path, patch),
        delete: (r) => data.delete(r.path),
      };
      try {
        return await fn(tx);
      } catch (e) {
        data.clear();
        for (const [k, v] of backup) data.set(k, v);
        throw e;
      }
    },
  };
}

function makeDeps(seed, { now = END + 10 * MIN, share = null, staff = {} } = {}) {
  const log = { events: [], jobs: [], cancelled: [], approvals: [], resolved: [], mail: [], push: [] };
  const deps = {
    db: fakeDb(seed),
    clock: now,
    now: () => deps.clock,
    org: { homeZone: HOME },
    deleteField: () => DEL,
    writeEvent: async (_tx, e) => log.events.push(e),
    jobs: { enqueue: async (j) => log.jobs.push(j), cancel: async (k) => log.cancelled.push(k) },
    approvals: { add: async (_tx, a) => log.approvals.push(a), resolve: async (_tx, r) => log.resolved.push(r) },
    mail: { send: async (m) => log.mail.push(m) },
    push: { send: async (p) => log.push.push(p) },
    actorFor: async (auth) => staff[auth.uid] || null,
    nameOf: async (uid) => ({ nisha: 'Nisha', priya: 'Priya' })[uid] || '',
    ...(share ? { formShare: async () => share } : {}),
  };
  return { deps, log };
}

const session = (extra = {}) => ({
  cohortId: 'c1',
  groupId: 'g1',
  trackId: 'technical',
  number: 3,
  startsAt: new Date(START),
  durationMin: 120,
  status: 'Ended',
  version: 1,
  checkInDeadlineAt: new Date(DEADLINE),
  createdAt: new Date(START - 30 * DAY),
  updatedAt: new Date(START - 30 * DAY),
  ...extra,
});
const seed = (s = {}, more = {}) => ({
  'cohorts/c1': { name: 'Cohort Test', tracks: [{ id: 'technical', name: 'Technical AI Safety' }] },
  'groups/g1': { cohortId: 'c1', trackId: 'technical', name: 'Group A', status: 'Running', facilitatorUids: ['priya', 'nisha'], memberUids: ['ana', 'dev'], capacity: 8, schedule: { weekday: 1, startLocal: '19:00', tz: HOME, durationMin: 120 } },
  'sessions/s1': session(s),
  'members/c1_ana': { tz: 'Europe/London' },
  ...more,
});
const PRIYA = { uid: 'priya' };
const NISHA = { uid: 'nisha' };
const TEAM = { admin: false, powers: ['sessions'] };
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof ci.CheckinError && e.code === code);
const sess = (deps, id = 's1') => deps.db.data.get(`sessions/${id}`);
const types = (log) => log.events.map((e) => e.type);

// ---------- the pure rule ----------

test('plan: a check-in opens 15 minutes before the end, and not before', () => {
  const times = ci.timesOf(session(), {});
  assert.equal(times.opensAt, END - 15 * MIN);
  assert.equal(times.deadlineAt, DEADLINE);
  const base = { session: session({ status: 'Live' }), log: null, input: { result: 'Held', by: 'priya', at: 0 }, role: 'facilitator', times };
  assert.equal(ci.planCheckIn({ ...base, now: END - 16 * MIN }).code, 'too-early');
  const ok = ci.planCheckIn({ ...base, now: END - 10 * MIN });
  assert.equal(ok.ok, true);
  assert.equal(ok.to, 'Held');
});

test('plan: wrong statuses, bad input and a facilitator after the deadline are refused', () => {
  const times = ci.timesOf(session(), {});
  const p = (o) => ci.planCheckIn({ session: session(), log: null, input: { result: 'Held', by: 'priya', at: 0 }, role: 'facilitator', times, now: END, ...o });
  assert.equal(p({ session: session({ status: 'Scheduled' }) }).code, 'not-open');
  assert.equal(p({ session: session({ status: 'Cancelled' }) }).code, 'not-open');
  assert.equal(p({ input: { result: 'Maybe', by: 'priya' } }).code, 'bad-input');
  assert.equal(p({ input: { result: 'Held', note: 'x'.repeat(501), by: 'priya' } }).code, 'bad-input');
  assert.equal(p({ now: DEADLINE }).code, 'deadline-passed');
  assert.equal(p({ role: 'team' }).code, 'note-needed');
  assert.equal(p({ role: 'team', input: { result: 'Held', note: 'Asked Priya', by: 't' }, now: DEADLINE + DAY }).ok, true);
});

test('plan: Moved with a start in the future or far before the scheduled one is a bad time', () => {
  const times = ci.timesOf(session(), {});
  const p = (h) => ci.planCheckIn({ session: session(), log: null, input: { result: 'Moved', happenedAt: h, by: 'priya' }, role: 'facilitator', times, now: END });
  assert.equal(p(END + MIN).code, 'bad-time');
  assert.equal(p(START - 8 * DAY).code, 'bad-time');
  const ok = p(START - DAY);
  assert.equal(ok.to, 'NotHeld');
  assert.equal(ok.newInstance, true);
  assert.equal(ok.notHeldNotice, false);
});

// ---------- the callable ----------

test('Held: the instance is Held, history and one event are written, attendance is told', async () => {
  const { deps, log } = makeDeps(seed());
  const r = await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held', note: ' Good talk ' });
  assert.equal(r.status, 'Held');
  assert.equal(sess(deps).status, 'Held');
  assert.equal(sess(deps).checkIn.note, undefined); // members read sessions: the note is kept in checkins/
  assert.equal(deps.db.data.get('checkins/s1').current.note, 'Good talk');
  assert.equal(sess(deps).checkIn.by, 'priya');
  const L = deps.db.data.get('checkins/s1');
  assert.equal(L.history.length, 1);
  assert.equal(L.history[0].fromStatus, 'Ended');
  assert.deepEqual(types(log), ['session.checkIn']);
  assert.equal(log.events[0].actor.role, 'facilitator');
  assert.deepEqual(log.jobs.map((j) => j.name), [ci.ATTENDANCE_HOOK]);
});

test('Not held: group notice after undo.seconds, new date due in notHeld.newDateDays (E30, E34)', async () => {
  const { deps, log } = makeDeps(seed());
  const now = deps.clock;
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' });
  assert.equal(sess(deps).status, 'NotHeld');
  const notice = log.jobs.find((j) => j.name === 'checkinNotHeldNotice');
  const due = log.jobs.find((j) => j.name === 'checkinNewDateDue');
  assert.equal(notice.runAt, now + 10 * 1000);
  assert.equal(due.runAt, now + 2 * DAY);
  assert.equal(due.key, `s1:checkinNewDateDue:${now}`);
  // the notice goes to the members, each in their zone
  deps.clock = notice.runAt;
  const sent = await ci.jobs.notHeldNotice(deps, notice.payload);
  assert.equal(sent.sent, 2);
  const ana = log.mail.find((m) => m.uid === 'ana');
  assert.equal(ana.template, 'cohort/notHeldNotice');
  assert.equal(ana.zone, 'Europe/London');
  assert.equal(ana.data.startAt, START); // an instant: T22 build() writes it in Ana's zone (G3)
  assert.ok(!('when' in ana.data));
  assert.equal(log.mail.find((m) => m.uid === 'dev').zone, HOME);
  // run again: nobody gets it twice
  assert.equal((await ci.jobs.notHeldNotice(deps, notice.payload)).sent, 0);
});

test('Not held then Held again: the notice and the new date job stop', async () => {
  const { deps, log } = makeDeps(seed());
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' });
  const notice = log.jobs.find((j) => j.name === 'checkinNotHeldNotice');
  deps.clock += 5 * MIN;
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  assert.equal(sess(deps).status, 'Held');
  assert.ok(log.cancelled.includes(notice.key));
  assert.deepEqual(await ci.jobs.notHeldNotice(deps, notice.payload), { skipped: 'stale' });
});

test('E35: no new date in time gives the team notHeldNoDate; a new instance of the session settles it', async () => {
  const { deps, log } = makeDeps(seed());
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' });
  const due = log.jobs.find((j) => j.name === 'checkinNewDateDue');
  deps.clock = due.runAt;
  assert.deepEqual(await ci.jobs.newDateDue(deps, due.payload), { flagged: true });
  assert.equal(log.approvals.at(-1).kind, 'notHeldNoDate');
  assert.equal(log.approvals.at(-1).powerNeeded, 'sessions');
  deps.db.data.set('sessions/s2', session({ status: 'Scheduled', startsAt: new Date(START + 3 * DAY), createdAt: new Date(deps.clock - HOUR) }));
  assert.deepEqual(await ci.jobs.newDateDue(deps, due.payload), { skipped: 'has-new-date' });
});

test('Moved with the real start: old instance NotHeld, a new Held instance, no notice (case 8)', async () => {
  const { deps, log } = makeDeps(seed());
  // the facilitator types the real start in their zone (the group zone here: no member record)
  const r = await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Moved', happened: { date: '2030-03-04', time: '19:00' }, zone: HOME });
  const realStart = Date.parse('2030-03-04T13:30:00Z');
  assert.equal(r.newSessionId, 's1-m1');
  assert.equal(sess(deps).status, 'NotHeld');
  const m = sess(deps, 's1-m1');
  assert.equal(m.status, 'Held');
  assert.equal(m.startsAt.getTime(), realStart);
  assert.equal(m.movedFrom.getTime(), START);
  assert.equal(m.number, 3);
  assert.ok(types(log).includes('session.movedAfter'));
  assert.ok(!log.jobs.some((j) => j.name === 'checkinNotHeldNotice'));
  const hook = log.jobs.find((j) => j.name === ci.ATTENDANCE_HOOK);
  assert.equal(hook.payload.newSessionId, 's1-m1');
  assert.equal(hook.payload.closesAt, deps.clock + 6 * HOUR); // now + 6 hours is later than the real start + W
  // a second check-in on the old instance is refused
  await rejects(ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' }), 'moved-done');
});

test('Moved with a bad typed time is refused', async () => {
  const { deps } = makeDeps(seed());
  await rejects(ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Moved', happened: { date: '2030-3-4', time: '7pm' }, zone: HOME }), 'bad-time');
  await rejects(ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Moved', happened: { date: '2030-03-09', time: '19:00' }, zone: HOME }), 'bad-time');
});

test('Moved without a time is a Not held with a new date due', async () => {
  const { deps, log } = makeDeps(seed());
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Moved' });
  assert.equal(sess(deps).status, 'NotHeld');
  assert.ok(log.jobs.some((j) => j.name === 'checkinNewDateDue'));
});

test('only facilitators, substitutes or the team: anyone else is refused', async () => {
  const { deps } = makeDeps(seed({ substituteUids: ['sam'] }));
  await rejects(ci.submitCheckIn(deps, { uid: 'ana' }, { sessionId: 's1', result: 'Held' }), 'not-yours');
  await rejects(ci.submitCheckIn(deps, null, { sessionId: 's1', result: 'Held' }), 'unauthenticated');
  await rejects(ci.submitCheckIn(deps, PRIYA, { sessionId: '../x', result: 'Held' }), 'bad-input');
  assert.equal((await ci.submitCheckIn(deps, { uid: 'sam' }, { sessionId: 's1', result: 'Held' })).status, 'Held');
});

test('case 1: co-facilitators disagree, Unconfirmed and checkinConflict; agreeing settles it', async () => {
  const { deps, log } = makeDeps(seed());
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  deps.clock += MIN;
  const r = await ci.submitCheckIn(deps, NISHA, { sessionId: 's1', result: 'NotHeld' });
  assert.equal(r.conflict, true);
  assert.equal(sess(deps).status, 'Unconfirmed');
  assert.equal(log.approvals.at(-1).kind, 'checkinConflict');
  assert.deepEqual(log.approvals.at(-1).payload.results, { priya: 'Held', nisha: 'NotHeld' });
  // the view says what the other one said
  const v = await ci.checkInView(deps, PRIYA, { sessionId: 's1', zone: HOME });
  assert.equal(v.items[0].state, 'conflict');
  assert.deepEqual(v.items[0].others, [{ name: 'Nisha', result: 'NotHeld' }]);
  deps.clock += MIN;
  await ci.submitCheckIn(deps, NISHA, { sessionId: 's1', result: 'Held' });
  assert.equal(sess(deps).status, 'Held');
  assert.ok(log.resolved.some((x) => x.kind === 'checkinConflict'));
});

test('case 1: the team decides with a note; it is final for facilitators, and both are told', async () => {
  const { deps, log } = makeDeps(seed(), { staff: { team1: TEAM } });
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  await ci.submitCheckIn(deps, NISHA, { sessionId: 's1', result: 'NotHeld' });
  await rejects(ci.submitCheckIn(deps, { uid: 'team1' }, { sessionId: 's1', result: 'Held' }), 'note-needed');
  deps.clock += HOUR;
  await ci.submitCheckIn(deps, { uid: 'team1' }, { sessionId: 's1', result: 'Held', note: 'Spoke to both' });
  assert.equal(sess(deps).status, 'Held');
  const ev = log.events.filter((e) => e.type === 'session.checkIn').at(-1);
  assert.deepEqual(ev.actor, { uid: 'team1', role: 'operator', power: 'sessions' });
  assert.equal(ev.reason, 'Spoke to both');
  await rejects(ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' }), 'team-decided');
  const told = log.jobs.find((j) => j.name === 'checkinDecided');
  assert.equal((await ci.jobs.decided(deps, told.payload)).sent, 2);
  assert.deepEqual(log.mail.map((m) => [m.uid, m.template, m.data.result]), [
    ['priya', 'cohort/checkinDecided', 'Held'],
    ['nisha', 'cohort/checkinDecided', 'Held'],
  ]);
});

test('G-A4 (case 3): Held with too few forms asks once; keeping Held flags lowFormShare', async () => {
  const { deps, log } = makeDeps(seed(), { share: { sent: 1, expected: 8 } });
  const r = await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  assert.deepEqual(r, { ask: 'lowFormShare', sent: 1, expected: 8 });
  assert.equal(sess(deps).status, 'Ended'); // nothing written yet
  const ok = await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held', confirmLow: true });
  assert.equal(ok.status, 'Held');
  assert.equal(log.approvals.at(-1).kind, 'lowFormShare');
  assert.equal(log.approvals.at(-1).payload.sent, 1);
});

test('undo: within undo.seconds the last check-in goes back, Moved instance removed, jobs cancelled', async () => {
  const { deps, log } = makeDeps(seed());
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Moved', happened: { date: '2030-03-04', time: '19:00' }, zone: HOME });
  await rejects(ci.undoCheckIn(deps, NISHA, { sessionId: 's1' }), 'not-yours');
  deps.clock += 5000;
  assert.deepEqual(await ci.undoCheckIn(deps, PRIYA, { sessionId: 's1' }), { ok: true, status: 'Ended' });
  assert.equal(sess(deps).status, 'Ended');
  assert.equal(sess(deps).checkIn, undefined);
  assert.equal(sess(deps, 's1-m1'), undefined);
  assert.ok(types(log).includes('session.checkInUndone'));
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' });
  deps.clock += 11 * 1000;
  await rejects(ci.undoCheckIn(deps, PRIYA, { sessionId: 's1' }), 'undo-ended');
});

// ---------- the trigger (a write straight through the rules) ----------

test('trigger: a direct write is applied once; the callable write is not applied twice', async () => {
  const { deps, log } = makeDeps(seed());
  const before = sess(deps);
  const checkIn = { result: 'NotHeld', by: 'priya', at: new Date(deps.clock) };
  deps.db.data.set('sessions/s1', { ...before, checkIn });
  const after = sess(deps);
  const r = await ci.onSessionWrite(deps, { sessionId: 's1', before, after });
  assert.equal(r.status, 'NotHeld');
  assert.equal(sess(deps).status, 'NotHeld');
  // the same event delivered again, and the server's own write: skipped
  assert.deepEqual(await ci.onSessionWrite(deps, { sessionId: 's1', before, after }), { skipped: 'applied' });
  assert.deepEqual(await ci.onSessionWrite(deps, { sessionId: 's1', before: after, after: sess(deps) }), { skipped: 'server-write' });
  assert.equal(types(log).filter((t) => t === 'session.checkIn').length, 1);
});

test('trigger: a refused direct write is put back and logged', async () => {
  const { deps, log } = makeDeps(seed(), { staff: { team1: TEAM } });
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  const before = sess(deps);
  // a team write without a note (the rules would refuse it too; the trigger never trusts that alone)
  deps.db.data.set('sessions/s1', { ...before, checkIn: { result: 'NotHeld', by: 'team1', at: new Date(deps.clock + MIN) } });
  const r = await ci.onSessionWrite(deps, { sessionId: 's1', before, after: sess(deps) });
  assert.deepEqual(r, { refused: 'note-needed' });
  assert.equal(sess(deps).checkIn.result, 'Held');
  assert.ok(types(log).includes('session.checkInRefused'));
});

// ---------- the timers ----------

test('schedule: four jobs per version at the end, the reminder, the window close and the deadline', () => {
  const plan = ci.schedulePlan('s1', session({ version: 4 }), {});
  assert.deepEqual(plan.map((j) => [j.name, j.runAt]), [
    ['checkinAsk', END],
    ['checkinReminder', END + 2 * HOUR],
    ['checkinNoCheckin', CLOSE],
    ['checkinDeadline', DEADLINE],
  ]);
  assert.equal(plan[0].key, 's1:checkinAsk:4');
  const tracked = ci.schedulePlan('s1', session(), { tracks: [{ id: 'technical', overrides: { 'checkin.reminderHours': 3 } }] });
  assert.equal(tracked[1].runAt, END + 3 * HOUR);
});

test('E27: ask ends the instance and asks the substitute (not the regular facilitators), once, urgent', async () => {
  const { deps, log } = makeDeps(seed({ status: 'Live', substituteUids: ['sam'] }), { now: END });
  const r = await ci.jobs.ask(deps, { sessionId: 's1', version: 1 });
  assert.deepEqual(r, { sent: 1 });
  assert.equal(sess(deps).status, 'Ended');
  assert.equal(log.mail[0].uid, 'sam');
  assert.equal(log.mail[0].urgent, true);
  assert.equal(log.mail[0].testMode, true); // test mode is on until the team turns it off
  assert.equal(log.mail[0].data.path, '/account/checkin?session=s1');
  assert.equal(log.push.length, 1);
  // fired again (Cloud Tasks is at least once): the log says it went, nobody is asked twice
  assert.deepEqual(await ci.jobs.ask(deps, { sessionId: 's1', version: 1 }), { sent: 0 });
  assert.equal(log.mail.length, 1);
  assert.deepEqual(await ci.jobs.ask(deps, { sessionId: 's1', version: 2 }), { skipped: 'stale' });
});

test('E27 and E28 respect Off; the reminder skips once someone checked in', async () => {
  const off = seed();
  off['cohorts/c1'].settings = { automations: { 'auto.checkinAsk': 'Off' } };
  const a = makeDeps(off, { now: END });
  assert.deepEqual(await ci.jobs.ask(a.deps, { sessionId: 's1', version: 1 }), { skipped: 'off' });
  assert.equal(a.log.mail.length, 0);
  const b = makeDeps(seed(), { now: END + 2 * HOUR });
  assert.equal((await ci.jobs.reminder(b.deps, { sessionId: 's1', version: 1 })).sent, 2);
  assert.equal(b.log.mail[0].template, 'cohort/checkinReminder');
  const c = makeDeps(seed({ checkIn: { result: 'Held', by: 'priya', at: new Date(END) }, status: 'Held' }), { now: END + 2 * HOUR });
  assert.deepEqual(await ci.jobs.reminder(c.deps, { sessionId: 's1', version: 1 }), { skipped: 'not-due' });
});

test('E29 then the deadline: Unconfirmed with noCheckin, then PresumedHeld; a late check-in clears the flag', async () => {
  const { deps, log } = makeDeps(seed(), { now: CLOSE });
  assert.deepEqual(await ci.jobs.noCheckin(deps, { sessionId: 's1', version: 1 }), { status: 'Unconfirmed', flagged: true });
  assert.equal(log.approvals[0].kind, 'noCheckin');
  deps.clock = DEADLINE;
  assert.deepEqual(await ci.jobs.deadline(deps, { sessionId: 's1', version: 1 }), { status: 'PresumedHeld' });
  assert.equal(sess(deps).status, 'PresumedHeld');
  assert.ok(log.jobs.some((j) => j.name === ci.ATTENDANCE_HOOK && j.payload.to === 'PresumedHeld'));
  // the team says it was not held, any time before the eligibility check, with a note
  const t = makeDeps(seed({ status: 'PresumedHeld' }), { now: DEADLINE + DAY, staff: { team1: TEAM } });
  await ci.submitCheckIn(t.deps, { uid: 'team1' }, { sessionId: 's1', result: 'NotHeld', note: 'Facilitator was ill' });
  assert.equal(t.deps.db.data.get('sessions/s1').status, 'NotHeld');
  assert.ok(t.log.resolved.some((x) => x.kind === 'noCheckin'));
});

test('E29: a late facilitator check-in on Unconfirmed, before the deadline, resolves noCheckin', async () => {
  const { deps, log } = makeDeps(seed({ status: 'Unconfirmed' }), { now: CLOSE + HOUR });
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  assert.equal(sess(deps).status, 'Held');
  assert.ok(log.resolved.some((x) => x.kind === 'noCheckin'));
});

// ---------- the view ----------

test('view: lists what is due for this facilitator in their zone, with the form count', async () => {
  const more = {
    'members/c1_priya': { tz: 'Europe/London' },
    'sessions/old': session({ startsAt: new Date(START - 7 * DAY), checkInDeadlineAt: new Date(DEADLINE - 7 * DAY), status: 'Held' }),
    'sessions/later': session({ startsAt: new Date(START + 7 * DAY), checkInDeadlineAt: new Date(DEADLINE + 7 * DAY), status: 'Scheduled' }),
  };
  const { deps } = makeDeps(seed({}, more), { share: { sent: 6, expected: 8 } });
  const v = await ci.checkInView(deps, PRIYA, { zone: HOME });
  assert.equal(v.zone, 'Europe/London');
  assert.deepEqual(v.items.map((i) => i.sessionId), ['s1']);
  const it = v.items[0];
  assert.equal(it.state, 'due');
  assert.equal(it.when, formatDateTime(START, 'Europe/London'));
  assert.equal(it.changeUntil, formatDateTime(DEADLINE, 'Europe/London'));
  assert.deepEqual(it.formShare, { sent: 6, expected: 8, open: true });
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' });
  const v2 = await ci.checkInView(deps, PRIYA, {});
  assert.equal(v2.items[0].state, 'saved');
  assert.equal(v2.items[0].result, 'NotHeld');
  assert.match(v2.items[0].newDatePath, /kind=newDate&session=s1&cohort=c1$/);
  assert.equal(v2.items[0].newDateBy, formatDateTime(deps.clock + 2 * DAY, 'Europe/London'));
});

test('copy: no em or en dashes in the module', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/cohort/checkin.js', import.meta.url), 'utf8');
  assert.ok(!/[\u2014\u2013]/.test(src));
});

// ---------- W7 fixes (REVIEW-CODE-2 H4, H5; INTEGRATION-ALL C06, C16, C36; G11) ----------

test('H4: the attendance hook waits for undo.seconds, and an undo cancels it', async () => {
  const { deps, log } = makeDeps(seed({ status: 'Held' }));
  const now = deps.clock;
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'NotHeld' });
  const hook = log.jobs.find((j) => j.name === ci.ATTENDANCE_HOOK);
  assert.equal(ci.ATTENDANCE_HOOK, 'attendanceCheckinChanged');
  assert.equal(hook.runAt, now + 10 * 1000); // undo.seconds default 10
  deps.clock += 5000;
  await ci.undoCheckIn(deps, PRIYA, { sessionId: 's1' });
  assert.ok(log.cancelled.includes(hook.key));
});

test('H5: the default team check reads 2-step and accessEndsAt (team.js rule)', async () => {
  const s = seed({}, { 'staff/op': { role: 'operator', powers: { c1: ['sessions'] } } });
  const { deps } = makeDeps(s);
  delete deps.actorFor;
  const note = { sessionId: 's1', result: 'Held', note: 'Spoke to both' };
  await rejects(ci.submitCheckIn(deps, { uid: 'op', token: { email_verified: true } }, note), 'not-yours');
  const two = { uid: 'op', token: { email_verified: true, firebase: { sign_in_second_factor: 'phone' } } };
  await rejects(ci.submitCheckIn(deps, { uid: 'op', token: { firebase: { sign_in_second_factor: 'phone' } } }, note), 'not-yours'); // unverified email
  deps.db.data.set('cohorts/c1', { ...deps.db.data.get('cohorts/c1'), accessEndsAt: deps.clock - 1 });
  await rejects(ci.submitCheckIn(deps, two, note), 'not-yours');
  deps.db.data.set('cohorts/c1', { ...deps.db.data.get('cohorts/c1'), accessEndsAt: deps.clock + DAY });
  assert.equal((await ci.submitCheckIn(deps, two, note)).status, 'Held');
});

test('push carries cohortId and kind (G8 contract); emails carry instants; job names have no dots', async () => {
  const { deps, log } = makeDeps(seed({ status: 'Live' }), { now: END });
  await ci.jobs.ask(deps, { sessionId: 's1', version: 1 });
  assert.deepEqual([log.push[0].cohortId, log.push[0].kind, log.push[0].uid], ['c1', 'checkin', 'priya']);
  const d = log.mail[0].data;
  assert.deepEqual([d.number, d.startAt, d.sessionMinutes, d.groupZone, d.changeUntil, d.checkinPath], [3, START, 120, HOME, DEADLINE, '/account/checkin?session=s1']);
  for (const n of Object.values(ci.JOB_NAMES)) assert.match(n, /^[a-z][A-Za-z0-9]{0,59}$/);
  const specs = ci.jobSpecs(deps);
  assert.deepEqual(Object.keys(specs).sort(), Object.values(ci.JOB_NAMES).sort());
  assert.deepEqual(await specs[ci.JOB_NAMES.ask].run({ data: { sessionId: 's1', version: 1 } }), { sent: 0 });
});

test('G11: a conflict goes to Unconfirmed through the checkinConflict row (not after the deadline)', async () => {
  const { deps, log } = makeDeps(seed());
  await ci.submitCheckIn(deps, PRIYA, { sessionId: 's1', result: 'Held' });
  const r = await ci.submitCheckIn(deps, NISHA, { sessionId: 's1', result: 'NotHeld' });
  assert.equal(r.status, 'Unconfirmed');
  assert.ok(log.events.some((e) => e.type === 'session.checkIn' && e.after.status === 'Unconfirmed'));
  const p = ci.planCheckIn({ session: session({ status: 'Held' }), log: { history: [{ by: 'priya', role: 'facilitator', result: 'Held' }] }, input: { by: 'nisha', result: 'NotHeld', at: DEADLINE + 1 }, role: 'facilitator', times: ci.timesOf(session(), {}), now: DEADLINE - 1 });
  assert.equal(p.to, 'Unconfirmed');
});
