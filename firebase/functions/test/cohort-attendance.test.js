// T24 attendance engine (src/cohort/attendance.js) with fakes only: no Firebase, no email, no emulator. node --test.
//
// The functions import ../../shared/, the copy tools/bundle-shared.mjs writes. Until that copy holds shared/logic,
// time.js and settings.js, the hook below reads them from the repo's shared/ instead (test only).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /\/shared\//.test(spec) && ctx.parentURL.includes('/firebase/functions/')) {
      const p = fileURLToPath(new URL(spec, ctx.parentURL));
      if (!existsSync(p)) {
        const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
        if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
      }
    }
    return next(spec, ctx);
  },
});

const A = await import('../src/cohort/attendance.js');
const { buildEvent } = await import('../src/cohort/events.js');
const { formatDateTime } = await import('../../../shared/time.js');
const { MARK, JOBS } = A;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HOME = 'Asia/Kolkata';
// any Tuesday evening; every expected value below is derived from it
const TUE = Date.parse('2030-03-05T13:30:00Z');
const THU = TUE + 2 * DAY;
const NEXT_TUE = TUE + 7 * DAY;

// ---------- fakes ----------

function fakeDb(seed) {
  const store = new Map(Object.entries(structuredClone(seed)));
  let auto = 0;
  const snap = (path) => ({ exists: store.has(path), id: path.split('/').pop(), data: () => structuredClone(store.get(path)) });
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const val = (d, f) => f.split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);
  const query = (coll, filters = []) => ({
    _query: true,
    where: (f, op, v) => query(coll, [...filters, [f, op, v]]),
    get: async () => run(coll, filters),
  });
  const run = (coll, filters) => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
      .filter((k) => filters.every(([f, op, v]) => (op === 'in' ? v.includes(val(store.get(k), f)) : val(store.get(k), f) === v)))
      .map(snap);
    return { docs, size: docs.length, empty: !docs.length };
  };
  const db = {
    store,
    get: (p) => structuredClone(store.get(p)),
    put: (p, d) => store.set(p, structuredClone(d)),
    patch: (p, d) => store.set(p, { ...store.get(p), ...structuredClone(d) }),
    collection: (c) => ({ doc: (id) => ref(`${c}/${id ?? `auto${++auto}`}`), ...query(c) }),
    async runTransaction(fn) {
      const backup = new Map([...store].map(([k, v]) => [k, structuredClone(v)]));
      let wrote = false;
      const w = () => {
        wrote = true;
      };
      const tx = {
        get: async (r) => {
          if (wrote) throw new Error('read after write in a transaction');
          return r._query ? r.get() : snap(r.path);
        },
        set: (r, d, o) => {
          w();
          store.set(r.path, o?.merge && store.has(r.path) ? { ...store.get(r.path), ...structuredClone(d) } : structuredClone(d));
        },
        update: (r, d) => {
          w();
          if (!store.has(r.path)) throw new Error(`update of a missing doc ${r.path}`);
          store.set(r.path, { ...store.get(r.path), ...structuredClone(d) });
        },
        create: (r, d) => {
          w();
          if (store.has(r.path)) throw Object.assign(new Error('exists'), { code: 6 });
          store.set(r.path, structuredClone(d));
        },
      };
      try {
        return await fn(tx);
      } catch (e) {
        store.clear();
        for (const [k, v] of backup) store.set(k, v);
        throw e;
      }
    },
  };
  return db;
}

function seed({ maxMissed, settings, format = 'weekly' } = {}) {
  const at = new Date(TUE - 30 * DAY).toISOString();
  const cohort = { name: 'Test cohort', system: 'v2', homeZone: HOME, format, testMode: true, tracks: [{ id: 'technical', name: 'Technical', overrides: maxMissed == null ? {} : { maxMissed } }] };
  if (settings) cohort.settings = settings;
  const s = { 'cohorts/c1': cohort };
  const member = (uid, groupId, role = 'participant', status = 'Placed', tz = undefined) => {
    s[`members/c1_${uid}`] = { cohortId: 'c1', uid, role, trackId: 'technical', status, groupId, ...(tz ? { tz } : {}), createdAt: at, updatedAt: at };
  };
  ['u1', 'u2', 'u3'].forEach((u) => member(u, 'gA'));
  member('u4', 'gA', 'participant', 'Placed', 'Europe/London');
  ['u5', 'u6', 'u7', 'u8'].forEach((u) => member(u, 'gB'));
  member('f1', 'gA', 'facilitator', 'Assigned');
  member('f2', 'gB', 'facilitator', 'Assigned');
  const group = (id, memberUids, fac) => ({ cohortId: 'c1', trackId: 'technical', name: id, status: 'Published', facilitatorUids: [fac], memberUids, capacity: 8, createdAt: at, updatedAt: at });
  s['groups/gA'] = group('gA', ['u1', 'u2', 'u3', 'u4'], 'f1');
  s['groups/gB'] = group('gB', ['u5', 'u6', 'u7', 'u8'], 'f2');
  const session = (groupId, number, startsAt) => ({ cohortId: 'c1', groupId, trackId: 'technical', number, startsAt: new Date(startsAt).toISOString(), durationMin: 120, status: 'Scheduled', version: 1, checkInDeadlineAt: new Date(startsAt + 30 * HOUR).toISOString(), createdAt: at, updatedAt: at });
  for (let k = 1; k <= 3; k += 1) {
    s[`sessions/sA${k}`] = session('gA', k, TUE + (k - 1) * 7 * DAY);
    s[`sessions/sB${k}`] = session('gB', k, THU + (k - 1) * 7 * DAY);
  }
  s['staff/admin1'] = { role: 'admin' };
  s['staff/op1'] = { role: 'operator', powers: { c1: ['people'] } };
  s['staff/op2'] = { role: 'operator', powers: { c1: ['attendance'] } };
  return s;
}

// an operator signed in with a second factor (LOGIC 4.2 twoStep)
const two = (uid) => ({ uid, token: { email_verified: true, firebase: { sign_in_second_factor: 'phone' } } });

function make(opts = {}) {
  const db = fakeDb(seed(opts));
  const clock = { t: TUE - DAY };
  const log = { events: [], jobs: [], holds: [], reruns: [] };
  const writeEvent = (tx, input) => {
    buildEvent(input, new Date(clock.t)); // the real shape check of T02
    log.events.push(input);
    return { id: `e${log.events.length}` };
  };
  const scheduler = { enqueue: async (j) => log.jobs.push(j) };
  const att = A.createAttendance({
    db,
    writeEvent,
    scheduler,
    now: () => clock.t,
    stamp: (t) => new Date(t).toISOString(),
    hooks: { holdRemoval: async (h) => log.holds.push(h), rerunEligibility: async (h) => log.reruns.push(h) },
    log: { warn() {}, error() {}, info() {} },
  });
  const job = (name, sessionId) => log.jobs.filter((j) => j.data.job === name && (!sessionId || j.data.sessionId === sessionId)).at(-1);
  const fire = (j) => att.handlers[j.data.job]({ key: j.key, data: j.data });
  const outbox = () => [...db.store.entries()].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => v);
  const mark = (uid, k) => db.get(`marks/c1_${uid}_${k}`);
  const answer = (sessionId, uid) => db.put(`answers/${sessionId}_${uid}`, { uid, sessionId, receivedAt: new Date(clock.t).toISOString() });
  return { db, clock, log, att, job, fire, outbox, mark, answer };
}

// open the window of a session, take answers from some, close it and check it in as Held
async function runSession(h, sessionId, answering, { held = true } = {}) {
  await h.att.scheduleWindow({ sessionId });
  const s = h.db.get(`sessions/${sessionId}`);
  const start = Date.parse(s.startsAt);
  h.clock.t = start;
  h.db.patch(`sessions/${sessionId}`, { status: 'Live' });
  await h.fire(h.job(JOBS.open, sessionId));
  h.clock.t = start + HOUR;
  for (const uid of answering) {
    h.answer(sessionId, uid);
    await h.att.onAnswer({ sessionId, uid });
  }
  h.clock.t = start + 6 * HOUR;
  await h.fire(h.job(JOBS.close, sessionId));
  if (held) {
    h.db.patch(`sessions/${sessionId}`, { status: 'Held' });
    return h.fire(h.job(JOBS.judge, sessionId));
  }
  return null;
}

// ---------- pure parts ----------

test('make-up period: the cohort week in the home zone, or the same date for intensive', () => {
  const p = A.makeUpPeriod(TUE, { homeZone: HOME });
  assert.equal(formatDateTime(p.start, HOME), 'Mon 4 Mar, 12:00 am IST');
  assert.equal(p.end - p.start, 7 * DAY);
  const i = A.makeUpPeriod(TUE, { homeZone: HOME, format: 'intensive' });
  assert.equal(formatDateTime(i.start, HOME), 'Tue 5 Mar, 12:00 am IST');
  assert.equal(i.end - i.start, DAY);
  assert.throws(() => A.makeUpPeriod(TUE, { homeZone: 'Nowhere/Land' }), /no-home-zone/);
});

test('expected senders: not away, not before their first session (R2), plus booked visitors', () => {
  const e = A.expectedSenders({ session: { number: 2, visitorUids: ['v1'] }, group: { memberUids: ['a', 'b', 'c', 'd'] }, awayUids: ['b'], fromNumber: { d: 3 } });
  assert.deepEqual(e.members, ['a', 'c']);
  assert.deepEqual(e.visitors, ['v1']);
  assert.deepEqual(e.later, ['d']);
});

test('G-A4 share, makeUpCloseAt and markFinalAt', () => {
  assert.equal(A.formShareOk({ expected: 8, answered: 1, minShare: 25 }), false);
  assert.equal(A.formShareOk({ expected: 8, answered: 2, minShare: 25 }), true);
  assert.equal(A.formShareOk({ expected: 0, answered: 0, minShare: 25 }), true);
  const period = A.makeUpPeriod(TUE, { homeZone: HOME });
  const sessions = [
    { id: 'a', number: 1, trackId: 't', status: 'Held', startsAt: TUE },
    { id: 'b', number: 1, trackId: 't', status: 'Scheduled', startsAt: THU },
    { id: 'c', number: 2, trackId: 't', status: 'Scheduled', startsAt: THU + HOUR },
    { id: 'd', number: 1, trackId: 'other', status: 'Scheduled', startsAt: THU + HOUR },
    { id: 'e', number: 1, trackId: 't', status: 'Scheduled', startsAt: NEXT_TUE },
  ];
  const close = A.makeUpCloseAt({ sessions, trackId: 't', number: 1, period, windowHours: 6 });
  assert.equal(close, THU + 6 * HOUR);
  assert.equal(A.makeUpCloseAt({ sessions, trackId: 't', number: 1, period, windowHours: 6, windows: { b: { closesAt: THU + 6 * HOUR, extendedUntil: THU + 9 * HOUR } } }), THU + 9 * HOUR);
  assert.equal(A.markFinalAt({ missJudgedAt: TUE + 6 * HOUR, makeUpCloseAt: close }), close);
  assert.equal(A.markFinalAt({ missJudgedAt: TUE + 6 * HOUR, makeUpCloseAt: null }), TUE + 6 * HOUR);
});

test('settleTarget follows 2.4 for final misses', () => {
  const t = (status, finalMisses, sessionsToCome = 2, maxMissed = 1) => A.settleTarget({ status, finalMisses, maxMissed, sessionsToCome });
  assert.deepEqual(t('OnTrack', 1), { to: 'AtRisk', event: 'missFinal' });
  assert.deepEqual(t('AtRisk', 2), { to: 'OutOfReach', event: 'missFinal' });
  assert.deepEqual(t('OnTrack', 2), { to: 'OutOfReach', event: 'missFinal' });
  assert.deepEqual(t('OnTrack', 2, 0), { to: 'AtRisk', event: 'missFinal' }); // case 31: no removal on the last session
  assert.equal(t('AtRisk', 2, 0), null);
  assert.deepEqual(t('AtRisk', 0), { to: 'OnTrack', event: 'correction' });
  assert.deepEqual(t('RemovalPending', 1), { to: 'AtRisk', event: 'correction' });
  assert.equal(t('OnTrack', 0), null);
  assert.equal(t('Eligible', 3), null); // the eligibility check's, never moved here
  assert.deepEqual(t('OnTrack', 1, 2, 0), { to: 'OutOfReach', event: 'missFinal' });
});

// ---------- the window ----------

test('scheduleWindow makes a Pending window and three timers; a move bumps the version and voids the old ones', async () => {
  const h = make();
  const r = await h.att.scheduleWindow({ sessionId: 'sA1' });
  assert.equal(r.state, 'Pending');
  assert.deepEqual(r.timers, ['sA1:windowOpen:1', 'sA1:windowClose:1', 'sA1:judge:1']);
  const w = h.db.get('windows/sA1');
  assert.equal(Date.parse(w.closesAt) - Date.parse(w.opensAt), 6 * HOUR);
  assert.equal((await h.att.scheduleWindow({ sessionId: 'sA1' })).state, 'Pending');
  assert.equal(h.log.events.filter((e) => e.type === 'window.create').length, 1);
  const oldOpen = h.job(JOBS.open, 'sA1');
  h.db.patch('sessions/sA1', { version: 2, startsAt: new Date(TUE + DAY).toISOString() });
  await h.att.scheduleWindow({ sessionId: 'sA1' });
  assert.equal(Date.parse(h.db.get('windows/sA1').opensAt), TUE + DAY);
  h.clock.t = TUE;
  assert.deepEqual(await h.fire(oldOpen), { skipped: 'stale' });
  assert.equal(h.db.get('windows/sA1').state, 'Pending');
});

test('window open: OpenNow for expected senders, Placed becomes OnTrack; answers credit; close and judge', async () => {
  const h = make();
  const out = await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  assert.equal(h.db.get('windows/sA1').state, 'Final');
  assert.equal(h.db.get('members/c1_u1').status, 'OnTrack');
  assert.deepEqual([h.mark('u1', 1).value, h.mark('u1', 1).final], [MARK.ATTENDED, true]);
  const m4 = h.mark('u4', 1);
  assert.deepEqual([m4.value, m4.final], [MARK.MISSED, false]);
  // provisional until the last same-week make-up (group B, Thursday) closes
  assert.equal(Date.parse(m4.markFinalAt), THU + 6 * HOUR);
  assert.equal(out.missed, 1);
  const mail = h.outbox().find((m) => m.templateKey === 'missedSession');
  assert.equal(mail.toPersonId, 'u4');
  assert.equal(mail.zoneUsed, 'Europe/London');
  assert.equal(mail.testMode, true);
  // facts for T22 build(): instants and counts, no finished text (G3)
  assert.equal(mail.data.number, 1);
  assert.equal(mail.data.startAt, TUE);
  assert.equal(mail.data.misses, 1);
  assert.equal(mail.data.sessionsForThem, 3);
  assert.equal(mail.data.makeups.length, 1);
  assert.equal(mail.data.makeups[0].name, 'gB');
  assert.equal(mail.data.makeups[0].startAt, THU);
  assert.equal(mail.data.markFinalAt, THU + 6 * HOUR);
  assert.equal(mail.data.claimPath, A.CLAIM_PATH);
  assert.ok(!('session_time' in mail.data));
  const fin = h.job(JOBS.final);
  assert.equal(fin.runAt, THU + 6 * HOUR);
  // the participant record does not move on a provisional miss
  assert.equal(h.db.get('members/c1_u4').status, 'OnTrack');
});

test('judge waits for the check-in and for the window; a stale or stretched key does nothing', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2'], { held: false });
  h.db.patch('sessions/sA1', { status: 'Ended' });
  assert.deepEqual(await h.fire(h.job(JOBS.judge, 'sA1')), { waiting: 'checkin', status: 'Ended' });
  assert.equal(h.mark('u4', 1).value, MARK.PENDING);
  h.db.patch('sessions/sA1', { status: 'PresumedHeld' });
  const r = await h.att.onCheckin({ sessionId: 'sA1' });
  assert.equal(r.judged.missed, 2);
});

test('a final miss at the limit makes AtRisk; a second final miss opens the removal item; R7 stops missed emails', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  h.clock.t = THU + 6 * HOUR;
  assert.equal((await h.fire(h.job(JOBS.final))).final, true);
  assert.equal(h.db.get('members/c1_u4').status, 'AtRisk');
  await runSession(h, 'sA2', ['u1', 'u2', 'u3']);
  h.clock.t = THU + 7 * DAY + 6 * HOUR;
  await h.fire(h.job(JOBS.final));
  assert.equal(h.db.get('members/c1_u4').status, 'RemovalPending');
  const ap = h.db.get('approvals/removal_c1_u4');
  assert.deepEqual([ap.kind, ap.state, ap.powerNeeded, ap.mode], ['removal', 'Waiting', 'people', 'ask']);
  assert.equal(h.log.holds.length, 0);
  const before = h.outbox().filter((m) => m.templateKey === 'missedSession').length;
  await runSession(h, 'sA3', ['u1', 'u2', 'u3']);
  assert.equal(h.mark('u4', 3).value, MARK.MISSED);
  assert.equal(h.outbox().filter((m) => m.templateKey === 'missedSession').length, before);
});

test('Automatic removal asks the undo service to hold it; Off makes no item', async () => {
  const auto = make({ maxMissed: 0, settings: { automations: { 'auto.removeOutOfReach': 'Automatic' } } });
  await runSession(auto, 'sA1', ['u1', 'u2', 'u3']);
  auto.clock.t = THU + 6 * HOUR;
  await auto.fire(auto.job(JOBS.final));
  assert.equal(auto.db.get('members/c1_u4').status, 'RemovalPending');
  assert.deepEqual(auto.log.holds, [{ cohortId: 'c1', memberId: 'c1_u4', key: 'c1_u4:removal:1' }]);
  const off = make({ maxMissed: 0, settings: { automations: { 'auto.removeOutOfReach': 'Off', 'auto.missedEmail': 'Off' } } });
  await runSession(off, 'sA1', ['u1', 'u2', 'u3']);
  off.clock.t = THU + 6 * HOUR;
  await off.fire(off.job(JOBS.final));
  assert.equal(off.db.get('members/c1_u4').status, 'OutOfReach');
  assert.equal(off.db.get('approvals/removal_c1_u4'), undefined);
  // case 44: the email is off, the mark is still made
  assert.equal(off.mark('u4', 1).value, MARK.MISSED);
  assert.equal(off.outbox().filter((m) => m.templateKey === 'missedSession').length, 0);
});

test('a same-week make-up visit turns the provisional miss into AttendedElsewhere', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  h.db.patch('sessions/sB1', { visitorUids: ['u4'] });
  await runSession(h, 'sB1', ['u5', 'u6', 'u4']);
  const m = h.mark('u4', 1);
  assert.deepEqual([m.value, m.final, m.sessionId], [MARK.ELSEWHERE, true, 'sB1']);
  // the old mark-final timer is now stale
  const first = h.log.jobs.find((j) => j.data.job === JOBS.final && j.data.markId === 'c1_u4_1');
  assert.deepEqual(await h.fire(first), { skipped: 'stale' });
  assert.equal(h.db.get('members/c1_u4').status, 'OnTrack');
});

test('G-A4: too few forms wait for the team, then the team confirms it was held', async () => {
  const h = make();
  h.db.patch('groups/gA', { memberUids: ['u1', 'u2', 'u3', 'u4', 'u5x', 'u6x', 'u7x', 'u8x', 'u9x'] });
  const r = await runSession(h, 'sA1', ['u1', 'u2']); // 2 of 9 is under 25 percent
  assert.equal(r.waiting, 'formShare');
  assert.equal(h.db.get('approvals/lowFormShare_sA1').state, 'Waiting');
  assert.equal(h.db.get('windows/sA1').state, 'Closed');
  await assert.rejects(h.att.confirmFormShare({ auth: two('op1'), sessionId: 'sA1', reason: 'facilitator says yes' }), /needs-attendance/);
  const done = await h.att.confirmFormShare({ auth: two('op2'), sessionId: 'sA1', reason: 'facilitator says yes' });
  assert.equal(done.judged.missed, 7);
  assert.equal(h.db.get('windows/sA1').state, 'Final');
  assert.equal(h.db.get('approvals/lowFormShare_sA1').state, 'Done');
});

test('Not held after missed emails (case 7): marks undone, "please ignore" sent, the record moves back', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  h.clock.t = THU + 6 * HOUR;
  await h.fire(h.job(JOBS.final));
  assert.equal(h.db.get('members/c1_u4').status, 'AtRisk');
  h.db.patch('sessions/sA1', { status: 'NotHeld' });
  const r = await h.att.onCheckin({ sessionId: 'sA1' });
  assert.equal(r.reset, 4);
  assert.equal(h.mark('u4', 1).value, MARK.NOT_YET);
  assert.equal(h.mark('u1', 1).value, MARK.NOT_YET);
  assert.equal(h.db.get('members/c1_u4').status, 'OnTrack');
  assert.equal(h.outbox().filter((m) => m.templateKey === 'missedSessionCorrection').length, 1);
  // G11 row Final -> Void: the window says Void (no voidedAfterFinal flag)
  assert.equal(h.db.get('windows/sA1').state, 'Void');
  assert.equal(h.db.get('windows/sA1').voidedAfterFinal, undefined);
  // a Not held before the judgement voids the window itself, and an answer then gives no credit (I21)
  const g = make();
  await runSession(g, 'sA1', ['u1'], { held: false });
  g.db.patch('sessions/sA1', { status: 'NotHeld' });
  assert.equal((await g.att.onCheckin({ sessionId: 'sA1' })).voided, true);
  assert.equal(g.db.get('windows/sA1').state, 'Void');
  g.answer('sA1', 'u2');
  assert.deepEqual(await g.att.onAnswer({ sessionId: 'sA1', uid: 'u2' }), { credited: false, why: 'notHeld' });
});

test('corrections: the attendance power, a reason, a notice, and the record settles', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  h.clock.t = THU + 6 * HOUR;
  await h.fire(h.job(JOBS.final));
  const args = { memberId: 'c1_u4', number: 1, to: MARK.ATTENDED, reason: 'Was on the call, Wi-Fi died' };
  await assert.rejects(h.att.correct({ ...args, auth: two('op1') }), /needs-attendance/);
  await assert.rejects(h.att.correct({ ...args, auth: two('op2'), reason: 'short' }), /reason-too-short/);
  await assert.rejects(h.att.correct({ ...args, auth: two('op2'), to: MARK.OPEN }), /bad-value/);
  const r = await h.att.correct({ ...args, auth: two('op2') });
  assert.ok(r.correctionId);
  const c = h.db.get(`corrections/${r.correctionId}`);
  assert.deepEqual([c.from, c.to, c.by, c.reason], [MARK.MISSED, MARK.ATTENDED, 'op2', args.reason]);
  assert.deepEqual([h.mark('u4', 1).value, h.mark('u4', 1).final], [MARK.ATTENDED, true]);
  assert.equal(h.db.get('members/c1_u4').status, 'OnTrack');
  assert.equal(h.outbox().filter((m) => m.templateKey === 'markCorrected').length, 1);
  const e = h.log.events.find((x) => x.type === 'mark.correct');
  assert.deepEqual([e.actor.uid, e.actor.power, e.reason], ['op2', 'attendance', args.reason]);
  assert.equal((await h.att.correct({ ...args, auth: { uid: 'admin1', token: { email_verified: true } } })).unchanged, true);
});

test('"I was on the call": inside 24 hours after close, facilitator confirms in one tap', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  await assert.rejects(h.att.claim({ auth: { uid: 'u1' }, sessionId: 'sA1' }), /no-miss-here/);
  h.clock.t = TUE + 20 * HOUR;
  const r = await h.att.claim({ auth: { uid: 'u4' }, sessionId: 'sA1' });
  assert.equal(r.status, 'Submitted');
  assert.equal(h.db.get(`requests/${r.claimId}`).kind, 'attendanceClaim');
  const ask = h.outbox().find((m) => m.templateKey === 'attendanceClaimAsk');
  assert.equal(ask.toPersonId, 'f1');
  assert.equal((await h.att.claim({ auth: { uid: 'u4' }, sessionId: 'sA1' })).unchanged, true);
  await assert.rejects(h.att.answerClaim({ auth: { uid: 'f2' }, claimId: r.claimId, confirm: true }), /not-the-facilitator/);
  await h.att.answerClaim({ auth: { uid: 'f1' }, claimId: r.claimId, confirm: true });
  assert.equal(h.db.get(`requests/${r.claimId}`).status, 'Confirmed');
  assert.equal(h.mark('u4', 1).value, MARK.ATTENDED);
  const c = [...h.db.store.entries()].find(([k]) => k.startsWith('corrections/'))[1];
  assert.deepEqual([c.reason, c.by, c.claimId], [A.CLAIM_CONFIRM_REASON, 'f1', r.claimId]);
  // the escalation timer finds it answered
  assert.deepEqual(await h.fire(h.job(JOBS.claimEscalate)), { skipped: 'stale' });
});

test('claims: closed after claimHours, at most claimsPerCohort, and escalation to the team after 48 hours', async () => {
  const late = make();
  await runSession(late, 'sA1', ['u1', 'u2', 'u3']);
  late.clock.t = TUE + 6 * HOUR + 25 * HOUR;
  await assert.rejects(late.att.claim({ auth: { uid: 'u4' }, sessionId: 'sA1' }), /claim-closed/);

  const h = make({ settings: { windows: { 'attendance.claimsPerCohort': 1 } } });
  await runSession(h, 'sA1', ['u1', 'u2']);
  const r = await h.att.claim({ auth: { uid: 'u4' }, sessionId: 'sA1' });
  h.clock.t += 48 * HOUR;
  assert.deepEqual(await h.fire(h.job(JOBS.claimEscalate)), { escalated: true });
  assert.equal(h.db.get(`requests/${r.claimId}`).status, 'Escalated');
  assert.equal(h.db.get(`approvals/attendanceClaim_${r.claimId}`).powerNeeded, 'attendance');
  await assert.rejects(h.att.decideClaim({ auth: two('op1'), claimId: r.claimId, confirm: true }), /needs-attendance/);
  assert.equal((await h.att.decideClaim({ auth: { uid: 'admin1', token: { email_verified: true } }, claimId: r.claimId, confirm: true })).decided, 'confirmed');
  assert.equal(h.mark('u4', 1).value, MARK.ATTENDED);
  assert.equal(h.db.get(`approvals/attendanceClaim_${r.claimId}`).state, 'Done');
  assert.equal((await h.att.decideClaim({ auth: { uid: 'admin1', token: { email_verified: true } }, claimId: r.claimId, confirm: true })).decided, false);
});

test('one claim per cohort: the second claim is refused', async () => {
  const h = make({ settings: { windows: { 'attendance.claimsPerCohort': 1 } } });
  await runSession(h, 'sA1', ['u1', 'u2']);
  await h.att.claim({ auth: { uid: 'u4' }, sessionId: 'sA1' });
  await runSession(h, 'sA2', ['u1', 'u2']);
  await assert.rejects(h.att.claim({ auth: { uid: 'u4' }, sessionId: 'sA2' }), /no-claims-left/);
});

test('stretch: the old close timer does nothing, the new one closes', async () => {
  const h = make();
  await h.att.scheduleWindow({ sessionId: 'sA1' });
  h.clock.t = TUE;
  await h.fire(h.job(JOBS.open, 'sA1'));
  const oldClose = h.job(JOBS.close, 'sA1');
  h.clock.t = TUE + 5 * HOUR;
  await assert.rejects(h.att.stretchWindow({ auth: two('op2'), sessionId: 'sA1', until: TUE + 9 * HOUR, reason: '' }), /reason-required/);
  await h.att.stretchWindow({ auth: two('op2'), sessionId: 'sA1', until: TUE + 9 * HOUR, reason: 'site was down' });
  h.clock.t = TUE + 6 * HOUR;
  assert.deepEqual(await h.fire(oldClose), { skipped: 'stretched' });
  assert.equal(h.db.get('windows/sA1').state, 'Open');
  h.clock.t = TUE + 9 * HOUR;
  const newClose = h.job(JOBS.close, 'sA1');
  assert.equal(newClose.key, 'sA1-c1:windowClose:1');
  assert.deepEqual(await h.fire(newClose), { closed: true });
});

test('R2: a member who joined from session 2 gets NotHeldForThem for session 1 and is not judged', async () => {
  const h = make();
  h.db.put('requests/notPlaced_c1_u4', { cohortId: 'c1', kind: 'notPlaced', status: 'Effective', requesterUid: 'u4', payload: { fromSessionNumber: 2 }, version: 1 });
  const r = await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  assert.equal(r.missed, 0);
  assert.deepEqual([h.mark('u4', 1).value, h.mark('u4', 1).final], [MARK.NOT_HELD, true]);
});

test('every event passes the T02 shape check, and the files hold no long dashes', () => {
  const src = readFileSync(new URL('../src/cohort/attendance.js', import.meta.url), 'utf8');
  const me = readFileSync(new URL(import.meta.url), 'utf8');
  const dashes = new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`);
  for (const s of [src, me]) assert.equal(dashes.test(s), false);
});

// ---------- W7 fixes (REVIEW-CODE-2 H3, H5, M3; INTEGRATION-ALL C16, C20, C22) ----------

test('H5: an operator power counts only with 2-step and before accessEndsAt (team.js livePowers)', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  const args = { memberId: 'c1_u4', number: 1, to: MARK.ATTENDED, reason: 'Was on the call, Wi-Fi died' };
  await assert.rejects(h.att.correct({ ...args, auth: { uid: 'op2', token: { email_verified: true } } }), /two-step/);
  await assert.rejects(h.att.correct({ ...args, auth: { uid: 'admin1' } }), /needs-attendance/); // no verified email: not the team
  h.db.patch('cohorts/c1', { accessEndsAt: new Date(h.clock.t - 1).toISOString() });
  await assert.rejects(h.att.correct({ ...args, auth: two('op2') }), /access-ended/);
  await assert.rejects(h.att.stretchWindow({ auth: two('op2'), sessionId: 'sA1', until: h.clock.t + HOUR, reason: 'site was down' }), /access-ended/);
  // admins are not held to it (team.js)
  assert.ok((await h.att.correct({ ...args, auth: { uid: 'admin1', token: { email_verified: true } } })).correctionId);
  // the helper itself
  const a = await A.resolveActor(h.db, { uid: 'op2', token: { email_verified: true } }, 'c1', { now: TUE });
  assert.deepEqual([a.powers, a.held, a.twoStep], [[], ['attendance'], false]);
});

test('M3: no correction of a mark in a group one leads, or of oneself; an admin may, with the reason', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  h.db.patch('groups/gA', { facilitatorUids: ['f1', 'op2'] });
  const args = { memberId: 'c1_u4', number: 1, to: MARK.ATTENDED, reason: 'Was on the call, Wi-Fi died' };
  await assert.rejects(h.att.correct({ ...args, auth: two('op2') }), /conflict/);
  h.db.put('staff/u4', { role: 'operator', powers: { c1: ['attendance'] } });
  h.db.patch('groups/gA', { facilitatorUids: ['f1'] });
  await assert.rejects(h.att.correct({ ...args, auth: two('u4') }), /conflict/);
  h.db.patch('groups/gA', { facilitatorUids: ['f1', 'admin1'] });
  assert.ok((await h.att.correct({ ...args, auth: { uid: 'admin1', token: { email_verified: true } } })).correctionId);
});

test('H3: people an approved move excused get NotHeldForThem, final, unless they send the form', async () => {
  const h = make();
  h.db.patch('sessions/sA1', { excusedUids: ['u3', 'u4'] });
  const out = await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  assert.equal(out.missed, 0);
  assert.deepEqual([h.mark('u4', 1).value, h.mark('u4', 1).final], [MARK.NOT_HELD, true]);
  assert.equal(h.mark('u3', 1).value, MARK.ATTENDED);
  assert.equal(h.outbox().filter((m) => m.templateKey === 'missedSession').length, 0);
  const e = A.expectedSenders({ session: { number: 1, excusedUids: ['b'] }, group: { memberUids: ['a', 'b'] } });
  assert.deepEqual([e.all, e.excused], [['a'], ['b']]);
});

test('markOf, jobSpecs in the T04 shape, the windowFinal hook, windows carry cohortId and groupId', async () => {
  const finals = [];
  const h = make();
  const att = A.createAttendance({ db: h.db, writeEvent: () => ({}), scheduler: { enqueue: async (j) => h.log.jobs.push(j) }, now: () => h.clock.t, stamp: (t) => new Date(t).toISOString(), hooks: { windowFinal: async (x) => finals.push(x) }, log: { warn() {} } });
  h.att = att;
  h.fire = (j) => att.handlers[j.data.job]({ key: j.key, data: j.data });
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  assert.deepEqual(finals, [{ cohortId: 'c1', sessionId: 'sA1' }]);
  const w = h.db.get('windows/sA1');
  assert.deepEqual([w.cohortId, w.groupId], ['c1', 'gA']);
  const m = await h.db.runTransaction((tx) => att.markOf(tx, { cohortId: 'c1', uid: 'u1', number: 1 }));
  assert.deepEqual([m.value, m.final, m.sessionId], [MARK.ATTENDED, true, 'sA1']);
  assert.equal(await att.markOf(null, { cohortId: 'c1', uid: 'nobody', number: 1 }), null);
  assert.equal(typeof att.jobSpecs[JOBS.judge].run, 'function');
  assert.deepEqual(await att.jobSpecs[JOBS.judge].run({ key: 'old:judge:0', data: { sessionId: 'sA1', closeSeq: 0 } }), { skipped: 'stale' });
});

test('W2: an approved removal runs (member Removed, out of the group, item Done, email, Slack and calendar jobs); the Automatic hold runs it too', async () => {
  const h = make({ maxMissed: 0 });
  await runSession(h, 'sA1', ['u1', 'u2', 'u3']);
  h.clock.t = THU + 6 * HOUR;
  await h.fire(h.job(JOBS.final));
  assert.equal(h.db.get('members/c1_u4').status, 'RemovalPending');
  const item = { id: 'removal_c1_u4', ...h.db.get('approvals/removal_c1_u4') };
  const r = await h.att.approvalHandlers.removal.approve({ approval: item, actor: { uid: 'admin1', admin: true } });
  assert.deepEqual(r, { done: true, why: null });
  assert.equal(h.db.get('members/c1_u4').status, 'Removed');
  assert.ok(!h.db.get('groups/gA').memberUids.includes('u4'));
  assert.equal(h.db.get('approvals/removal_c1_u4').state, 'Done');
  const mail = h.outbox().find((m) => m.templateKey === A.TEMPLATES.removed);
  assert.deepEqual([mail.toPersonId, mail.data.misses, mail.data.reapplyPath], ['u4', 1, '/apply']);
  assert.deepEqual(h.log.jobs.filter((j) => Object.values(A.REMOVAL_JOBS).includes(j.data.job)).map((j) => j.data.job).sort(), ['calendarRemoveSeriesGuest', 'slackLeave']);
  // a second run does nothing
  assert.equal((await h.att.runRemoval({ memberId: 'c1_u4' })).done, false);
  // Automatic: the undo hold ends and the job runs it; an old key does nothing
  const auto = make({ maxMissed: 0, settings: { automations: { 'auto.removeOutOfReach': 'Automatic' } } });
  await runSession(auto, 'sA1', ['u1', 'u2', 'u3']);
  auto.clock.t = THU + 6 * HOUR;
  await auto.fire(auto.job(JOBS.final));
  assert.equal((await auto.att.jobSpecs[JOBS.removal].run({ key: 'c1_u4:removal:0', data: { memberId: 'c1_u4' } })).why, 'stale');
  assert.equal((await auto.att.jobSpecs[JOBS.removal].run({ key: auto.log.holds[0].key, data: { memberId: 'c1_u4' } })).done, true);
  assert.equal(auto.db.get('members/c1_u4').status, 'Removed');
});

test('outbox rows read a missing testMode as ON (tools/checks/testmode.mjs)', () => {
  const rows = [];
  const tx = { create: (_r, d) => rows.push(d) };
  const db = { collection: () => ({ doc: (id) => ({ id }) }) };
  A.defaultQueueMail(tx, { db, dedupeKey: 'k1', template: 'missedSession', cohortId: 'c1', toUid: 'u1', zone: HOME, at: 0, data: {} });
  A.defaultQueueMail(tx, { db, dedupeKey: 'k2', template: 'missedSession', cohortId: 'c1', toUid: 'u1', zone: HOME, testMode: false, at: 0, data: {} });
  assert.deepEqual(rows.map((r) => r.testMode), [true, false]);
});

// sim S1: after a Moved check-in (checkin.js movedInstance), forms sent for the scheduled instance stayed Not yet
test('FX5: forms sent for a session checked in Moved count for the moved instance (LOGIC 5.8 rule 6)', async () => {
  const h = make();
  await runSession(h, 'sA1', ['u1', 'u2'], { held: false });
  // the facilitator checks in Moved with the real start: the scheduled one is Not held, a Held instance is made
  const s = h.db.get('sessions/sA1');
  h.db.patch('sessions/sA1', { status: 'NotHeld' });
  h.db.put('sessions/sA1-m1', { ...s, startsAt: new Date(TUE + HOUR).toISOString(), status: 'Held', version: 1, movedFrom: s.startsAt, movedFromSessionId: 'sA1' });
  await h.att.onCheckin({ sessionId: 'sA1' });
  assert.equal(h.mark('u1', 1).value, MARK.NOT_YET);
  await h.att.scheduleWindow({ sessionId: 'sA1-m1' });
  h.clock.t = TUE + HOUR;
  await h.fire(h.job(JOBS.open, 'sA1-m1'));
  // a form sent to the scheduled instance after the move counts for the moved one too
  h.answer('sA1', 'u3');
  const late = await h.att.onAnswer({ sessionId: 'sA1', uid: 'u3' });
  assert.equal(late.credited, true);
  h.clock.t = TUE + 7 * HOUR;
  await h.fire(h.job(JOBS.close, 'sA1-m1'));
  await h.fire(h.job(JOBS.judge, 'sA1-m1'));
  for (const u of ['u1', 'u2', 'u3']) assert.deepEqual([h.mark(u, 1).value, h.mark(u, 1).sessionId], [MARK.ATTENDED, 'sA1-m1'], u);
  assert.equal(h.mark('u4', 1).value, MARK.MISSED);
});
