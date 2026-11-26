// G16 participantDashboard callable (src/cohort/participant.js) with fakes only: no Firebase, no emulator. node --test.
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
      const p = fileURLToPath(new URL(spec, ctx.parentURL));
      if (!existsSync(p)) {
        const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
        if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
      }
    }
    return next(spec, ctx);
  },
});

const P = await import('../src/cohort/participant.js');
const { createParticipantDashboard, DashboardError, safeHref, curriculumOf, shortName, toHttpsError } = P;
const { buildParticipant } = await import('../../../web/src/astro/member/cohort-participant.model.js');
const { loadParticipant, callableExtras } = await import('../../../web/src/astro/member/cohort-participant.data.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HOME = 'Asia/Kolkata';
// any Tuesday evening in the home zone; every expected value below is derived from it
const TUE = Date.parse('2030-03-05T13:30:00Z');
const THU = TUE + 2 * DAY;
const iso = (t) => new Date(t).toISOString();

// ---------- fakes ----------

function fakeDb(seed) {
  const store = new Map(Object.entries(structuredClone(seed)));
  const reads = [];
  const snap = (path) => ({ exists: store.has(path), id: path.split('/').pop(), data: () => structuredClone(store.get(path)) });
  const query = (coll, filters = []) => ({
    where: (f, op, v) => {
      assert.equal(op, '==');
      return query(coll, [...filters, [f, v]]);
    },
    get: async () => {
      reads.push({ coll, filters });
      const depth = coll.split('/').length + 1;
      const docs = [...store.keys()]
        .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === depth)
        .filter((k) => filters.every(([f, v]) => store.get(k)[f] === v))
        .map(snap);
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  return {
    store,
    reads,
    put: (p, d) => store.set(p, structuredClone(d)),
    collection: (c) => ({
      doc: (id) => ({
        get: async () => {
          reads.push({ doc: `${c}/${id}` });
          return snap(`${c}/${id}`);
        },
      }),
      ...query(c),
    }),
  };
}

function seed({ status = 'OnTrack', tz } = {}) {
  const at = iso(TUE - 30 * DAY);
  const s = {};
  s['cohorts/c1'] = {
    name: 'Test cohort',
    system: 'v2',
    homeZone: HOME,
    format: 'weekly',
    publishAt: iso(TUE + 3 * DAY),
    tracks: [
      { id: 'technical', name: 'Technical', weeks: [{ title: 'Why it matters', readings: [{ title: 'Paper one', url: 'https://example.org/a', minutes: 20 }, { title: 'Bad', href: 'javascript:alert(1)', minutes: 5 }] }, 'Second week', ['Third week', 'guide']] },
      { id: 'governance', name: 'Governance' },
    ],
  };
  const member = (uid, groupId, extra = {}) => {
    s[`members/c1_${uid}`] = { cohortId: 'c1', uid, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId, createdAt: at, updatedAt: at, ...extra };
  };
  member('u1', 'gA', { status, ...(tz ? { tz } : {}) });
  member('u2', 'gA');
  member('u5', 'gB');
  member('u9', 'gC', { trackId: 'governance' });
  s['members/c1_f1'] = { cohortId: 'c1', uid: 'f1', role: 'facilitator', status: 'Assigned', groupId: 'gA', createdAt: at, updatedAt: at };
  const user = (uid, name) => {
    s[`users/${uid}`] = { name, email: `${uid}-secret@mail.test` };
  };
  user('u1', 'Asha Rao');
  user('u2', 'Bilal Khan');
  user('u5', 'Chitra Iyer');
  user('u9', 'Dev Menon');
  user('f1', 'Priya Sharma');
  user('f2', 'Rahul Verma');
  user('f3', 'Sara Ali');
  const group = (id, trackId, memberUids, fac, extra = {}) => ({ cohortId: 'c1', trackId, name: `Group ${id}`, status: 'Running', facilitatorUids: [fac], memberUids, capacity: 8, createdAt: at, updatedAt: at, ...extra });
  s['groups/gA'] = group('gA', 'technical', ['u1', 'u2'], 'f1', { calendar: { meetLink: 'https://meet.example/gA' } });
  s['groups/gB'] = group('gB', 'technical', ['u5'], 'f2', { calendar: { meetLink: 'https://meet.example/gB' } });
  s['groups/gC'] = group('gC', 'governance', ['u9'], 'f3');
  const session = (groupId, number, startsAt, extra = {}) => ({ cohortId: 'c1', groupId, trackId: s[`groups/${groupId}`].trackId, number, startsAt: iso(startsAt), durationMin: 120, status: 'Scheduled', version: 1, createdAt: at, updatedAt: at, ...extra });
  s['sessions/sA1'] = session('gA', 1, TUE - 7 * DAY, { status: 'Held', docHref: 'https://docs.example/w1' });
  s['sessions/sA2'] = session('gA', 2, TUE, { status: 'Held', docHref: 'javascript:alert(1)' });
  s['sessions/sA3'] = session('gA', 3, TUE + 7 * DAY);
  s['sessions/sB2'] = session('gB', 2, THU);
  s['sessions/sB3'] = session('gB', 3, TUE + 9 * DAY);
  s['sessions/sC2'] = session('gC', 2, THU); // another track: never a make-up
  s['sessions/sB2late'] = session('gB', 2, TUE + 6 * DAY + 20 * HOUR); // next Monday in the home zone: outside the period
  const mark = (uid, number, value, extra = {}) => {
    s[`marks/c1_${uid}_${number}`] = { cohortId: 'c1', uid, memberId: `c1_${uid}`, number, value, final: true, version: 1, ...extra };
  };
  mark('u1', 1, 'Attended', { sessionId: 'sA1', creditedSessionId: 'sA1' });
  mark('u1', 2, 'Missed', { final: false, sessionId: 'sA2', missJudgedAt: iso(TUE + 6 * HOUR), markFinalAt: iso(THU + 6 * HOUR) });
  mark('u2', 1, 'Missed', { sessionId: 'sA1' });
  mark('u2', 2, 'NotHeldForThem', { sessionId: 'sA2' });
  s['windows/sA2'] = { state: 'Final', opensAt: iso(TUE), closesAt: iso(TUE + 6 * HOUR), version: 1 };
  s['answers/sA1_u2'] = { uid: 'u2', sessionId: 'sA1', receivedAt: iso(TUE - 7 * DAY + HOUR) };
  s['requests/r-other'] = { cohortId: 'c1', kind: 'switchWeek', status: 'Booked', requesterUid: 'u2', payload: { hostSessionId: 'sB2' } };
  return s;
}

const make = (s, at, extra = {}) => {
  const db = fakeDb(s);
  return { db, pd: createParticipantDashboard({ db, now: () => at, ...extra }) };
};
const call = (pd, uid, data) => pd.callables.participantDashboard({ auth: uid ? { uid } : null, data });
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof DashboardError && e.code === code);

// ---------- tests ----------

test('refuses a caller who is not signed in, a bad cohort id, a stranger and a facilitator', async () => {
  const { pd } = make(seed(), TUE + 8 * HOUR);
  await rejects(call(pd, null, { cohortId: 'c1' }), 'unauthenticated');
  await rejects(call(pd, 'u1', { cohortId: '../c1' }), 'invalid-argument');
  await rejects(call(pd, 'u1', {}), 'invalid-argument');
  await rejects(call(pd, 'nobody', { cohortId: 'c1' }), 'permission-denied');
  await rejects(call(pd, 'f1', { cohortId: 'c1' }), 'permission-denied');
  // a member record that names someone else is never read as the caller's
  const s = seed();
  s['members/c1_u7'] = { ...s['members/c1_u2'], uid: 'u2' };
  await rejects(call(make(s, TUE).pd, 'u7', { cohortId: 'c1' }), 'permission-denied');
});

test('the whole shape: marks, first names, curriculum, docs, make-ups, zone and server time', async () => {
  const at = TUE + 8 * HOUR;
  const { pd } = make(seed(), at);
  const out = await call(pd, 'u1', { cohortId: 'c1', zone: 'Europe/London' });
  assert.equal(out.serverNow, iso(at));
  assert.equal(out.zone, 'Europe/London'); // no profile zone: the browser's
  assert.deepEqual(out.me, { name: 'Asha Rao' });
  assert.deepEqual(out.marks, [
    { number: 1, value: 'Attended', final: true },
    { number: 2, value: 'Missed', final: false, makeUpCloseAt: iso(THU + 6 * HOUR) },
  ]);
  assert.deepEqual(out.people, { u1: { name: 'Asha' }, u2: { name: 'Bilal' }, f1: { name: 'Priya S.' } });
  assert.equal(out.curriculum.length, 3);
  assert.deepEqual(out.curriculum[0], { number: 1, title: 'Why it matters', readings: [{ title: 'Paper one', href: 'https://example.org/a', minutes: 20 }, { title: 'Bad', href: '', minutes: 5 }] });
  assert.deepEqual(out.curriculum[2], { number: 3, title: 'Third week', readings: [] });
  assert.deepEqual(out.docs, { 1: 'https://docs.example/w1' }); // the javascript: doc link is dropped
  assert.deepEqual(out.makeUps, [{ sessionId: 'sB2', groupId: 'gB', groupName: 'Group gB', startsAt: iso(THU), facilitatorNames: ['Rahul V.'], seatsLeft: 2 }]);
  assert.deepEqual(out.visits, []);
  assert.deepEqual(out.sent, []);
  assert.deepEqual(out.links, {});
  assert.equal(out.reflection, undefined);
  assert.equal(out.certificate, undefined);
  assert.equal(out.publishAt, undefined); // only while Confirmed
});

test("another participant's data never leaks: no emails, no other marks, answers, requests or other groups' people", async () => {
  const s = seed();
  s['answers/sA2_u2'] = { uid: 'u2', sessionId: 'sA2', receivedAt: iso(TUE + HOUR) };
  s['requests/claim_sA1_u2'] = { cohortId: 'c1', kind: 'attendanceClaim', status: 'Submitted', requesterUid: 'u2', payload: { sessionId: 'sA1' } };
  s['certificates/CERT-U2'] = { number: 'CERT-U2', personId: 'u2', cohortId: 'c1', kind: 'participant', status: 'Issued' };
  s['reflections/c1_u2'] = { state: 'Open', closesAt: iso(TUE + 10 * DAY) };
  const { pd, db } = make(s, TUE + 3 * HOUR);
  const out = await call(pd, 'u1', { cohortId: 'c1' });
  const text = JSON.stringify(out);
  assert.ok(!text.includes('@'), 'no email of anyone');
  assert.ok(!text.includes('secret'));
  for (const word of ['Khan', 'Chitra', 'Dev', 'Sara', 'u5', 'u9', 'CERT-U2', 'NotHeldForThem', 'sC2', 'Sharma']) assert.ok(!text.includes(word), `leaked ${word}`);
  assert.deepEqual(Object.keys(out.people).sort(), ['f1', 'u1', 'u2']);
  for (const p of Object.values(out.people)) assert.deepEqual(Object.keys(p), ['name']);
  assert.ok(out.marks.every((m) => !('uid' in m)));
  assert.deepEqual(out.visits, []); // u2's booked switch is not the caller's
  assert.deepEqual(out.sent, []); // u2's answer is not the caller's
  // every per-person query was filtered on the caller
  for (const r of db.reads.filter((x) => x.coll && ['marks', 'attendance', 'requests', 'certificates'].includes(x.coll))) {
    assert.ok(r.filters.some(([f, v]) => ['uid', 'requesterUid', 'personId'].includes(f) && v === 'u1'), `unscoped read of ${r.coll}`);
  }
  // and no other person's answers, marks, reflections or member records were read one by one
  for (const r of db.reads.filter((x) => x.doc)) assert.ok(!/(answers|marks|reflections|members)\/.*u2/.test(r.doc), `read ${r.doc}`);
});

test('sent: own answer while the window is open, never after it closes; a stretched window counts', async () => {
  const s = seed();
  s['marks/c1_u1_2'] = { cohortId: 'c1', uid: 'u1', number: 2, value: 'OpenNow', final: false, sessionId: 'sA2' };
  s['answers/sA2_u1'] = { uid: 'u1', sessionId: 'sA2', receivedAt: iso(TUE + HOUR) };
  s['answers/sA1_u1'] = { uid: 'u1', sessionId: 'sA1', receivedAt: iso(TUE - 7 * DAY + HOUR) };
  assert.deepEqual((await call(make(s, TUE + 3 * HOUR).pd, 'u1', { cohortId: 'c1' })).sent, ['sA2']);
  assert.deepEqual((await call(make(s, TUE + 7 * HOUR).pd, 'u1', { cohortId: 'c1' })).sent, []);
  s['windows/sA2'].extendedUntil = iso(TUE + 10 * HOUR);
  assert.deepEqual((await call(make(s, TUE + 7 * HOUR).pd, 'u1', { cohortId: 'c1' })).sent, ['sA2']);
  s['answers/sA2_u1'].void = true;
  assert.deepEqual((await call(make(s, TUE + 7 * HOUR).pd, 'u1', { cohortId: 'c1' })).sent, []);
});

test('visits: a Booked one-week switch shows the host, a cancelled one does not; credit elsewhere names the host', async () => {
  const s = seed();
  s['requests/r1'] = { cohortId: 'c1', kind: 'switchWeek', status: 'Booked', requesterUid: 'u1', payload: { ownSessionId: 'sA3', hostSessionId: 'sB3' } };
  s['requests/r0'] = { cohortId: 'c1', kind: 'switchWeek', status: 'Cancelled', requesterUid: 'u1', payload: { hostSessionId: 'sB2' } };
  s['sessions/sB3'].visitorUids = ['u1'];
  s['marks/c1_u1_1'] = { cohortId: 'c1', uid: 'u1', number: 1, value: 'AttendedElsewhere', final: true, sessionId: 'sB2', creditedSessionId: 'sB2' };
  const out = await call(make(s, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.visits, [{ sessionId: 'sB3', number: 3, groupName: 'Group gB', startsAt: iso(TUE + 9 * DAY), durationMin: 120, meetLink: 'https://meet.example/gB', facilitatorNames: ['Rahul V.'] }]);
  assert.deepEqual(out.marks[0], { number: 1, value: 'AttendedElsewhere', final: true, hostGroupName: 'Group gB', hostStartsAt: iso(THU) });
});

test('make-ups leave out full hosts, other tracks, other weeks, closed groups and a miss already final', async () => {
  const s = seed();
  s['sessions/sB2'].visitorUids = ['x1', 'x2'];
  let out = await call(make(s, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.makeUps, []);
  const t = seed();
  t['groups/gB'].status = 'Finished';
  assert.deepEqual((await call(make(t, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' })).makeUps, []);
  const f = seed();
  f['marks/c1_u1_2'].final = true;
  out = await call(make(f, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.makeUps, []);
  assert.deepEqual(out.marks[1], { number: 2, value: 'Missed', final: true });
  // past the make-up close nothing is offered
  assert.deepEqual((await call(make(seed(), THU + 7 * HOUR).pd, 'u1', { cohortId: 'c1' })).makeUps, []);
});

test('I was on the call: hidden once a claim for that miss is in', async () => {
  const s = seed();
  s['requests/claim_sA2_u1'] = { cohortId: 'c1', kind: 'attendanceClaim', status: 'Submitted', requesterUid: 'u1', payload: { sessionId: 'sA2' } };
  assert.deepEqual((await call(make(s, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' })).links, { claim: false });
});

test('reflection while Eligible and open; certificate once issued; slack link only when safe', async () => {
  const s = seed({ status: 'Eligible' });
  s['reflections/c1_u1'] = { state: 'ReopenedPersonal', closesAt: iso(TUE), reopenedUntil: iso(TUE + 5 * DAY) };
  let out = await call(make(s, TUE + DAY, { slackLinkOf: async ({ group }) => `https://slack.example/${group.id}` }).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.reflection, { href: '/account/reflection?cohort=c1', closesAt: iso(TUE + 5 * DAY) });
  assert.deepEqual(out.links, { slack: 'https://slack.example/gA' });
  out = await call(make(s, TUE + 6 * DAY).pd, 'u1', { cohortId: 'c1' });
  assert.equal(out.reflection, undefined); // closed
  const c = seed({ status: 'Certified' });
  c['certificates/AB12CD'] = { number: 'AB12CD', personId: 'u1', cohortId: 'c1', kind: 'participant', status: 'Issued' };
  c['certificates/REVOKED'] = { number: 'REVOKED', personId: 'u1', cohortId: 'c1', kind: 'participant', status: 'Revoked' };
  out = await call(make(c, TUE + DAY, { slackLinkOf: async () => 'javascript:alert(1)' }).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.certificate, { href: '/certificate/AB12CD', number: 'AB12CD' });
  assert.equal(out.reflection, undefined);
  assert.deepEqual(out.links, {});
});

test('publishAt while Confirmed, pickBy while Not placed; profile zone wins, home zone last', async () => {
  const s = seed({ status: 'Confirmed', tz: 'America/New_York' });
  s['members/c1_u1'].groupId = null;
  let out = await call(make(s, TUE).pd, 'u1', { cohortId: 'c1', zone: 'Europe/London' });
  assert.equal(out.publishAt, iso(TUE + 3 * DAY));
  assert.equal(out.zone, 'America/New_York');
  assert.deepEqual(out.people, {});
  const n = seed({ status: 'NotPlaced' });
  n['members/c1_u1'].groupId = null;
  n['requests/notPlaced_c1_u1'] = { cohortId: 'c1', kind: 'notPlaced', status: 'Submitted', requesterUid: 'u1', payload: { pickDueAt: iso(TUE + 2 * DAY) } };
  out = await call(make(n, TUE).pd, 'u1', { cohortId: 'c1', zone: 'Not/AZone' });
  assert.equal(out.pickBy, iso(TUE + 2 * DAY));
  assert.equal(out.zone, HOME);
  assert.equal(out.publishAt, undefined);
});

test("a group that does not hold the caller is not shown (no other group's people)", async () => {
  const s = seed();
  s['members/c1_u1'].groupId = 'gB';
  const out = await call(make(s, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.people, {});
  assert.deepEqual(out.makeUps, []);
  assert.deepEqual(out.docs, {});
});

test('only T24 marks/ count (no attendance/ fallback, C20); unknown values are dropped', async () => {
  const s = seed();
  s['attendance/c1_u1_s3'] = { cohortId: 'c1', uid: 'u1', number: 3, value: 'NotHeldForThem', final: true }; // ignored now
  s['feedbackWindows/sA1'] = { state: 'Open', extendedUntil: TUE + 99 * HOUR }; // ignored now
  s['marks/c1_u1_4'] = { cohortId: 'c1', uid: 'u1', number: 4, value: 'Whatever', final: true };
  const out = await call(make(s, TUE + 8 * HOUR).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.marks.map((m) => [m.number, m.value]), [[1, 'Attended'], [2, 'Missed']]);
});

test("curriculum from the track's weeks subcollection when it is not inline", async () => {
  const s = seed();
  delete s['cohorts/c1'].tracks[0].weeks;
  s['cohorts/c1/tracks/technical/weeks/2'] = { title: 'Week two', readings: [{ title: 'R', href: '/reading/r', minutes: 10 }], readingsHref: 'https://example.org/all' };
  s['cohorts/c1/tracks/technical/weeks/1'] = { title: 'Week one' };
  const out = await call(make(s, TUE).pd, 'u1', { cohortId: 'c1' });
  assert.deepEqual(out.curriculum, [
    { number: 1, title: 'Week one', readings: [] },
    { number: 2, title: 'Week two', readings: [{ title: 'R', href: '/reading/r', minutes: 10 }], readingsHref: 'https://example.org/all' },
  ]);
});

test("T27's page reads the output as it is: the missed moment with its make-up and the right week marks", async () => {
  const s = seed();
  const at = TUE + 8 * HOUR;
  const { pd } = make(s, at);
  const docs = (coll, pairs) => Object.entries(s).filter(([k, v]) => k.startsWith(`${coll}/`) && k.split('/').length === 2 && pairs.every(([f, x]) => v[f] === x)).map(([k, v]) => ({ id: k.split('/')[1], ...v }));
  const store = {
    viewer: () => ({ uid: 'u1', name: '' }),
    members: () => docs('members', [['uid', 'u1']]),
    cohort: (id) => s[`cohorts/${id}`],
    group: (id) => ({ id, ...s[`groups/${id}`] }),
    sessions: (g) => docs('sessions', [['groupId', g]]),
    requests: () => [],
    ...callableExtras((name, data) => pd.callables[name]({ auth: { uid: 'u1' }, data })),
  };
  const input = await loadParticipant(store, { cohortId: 'c1', browserZone: 'Asia/Kolkata' });
  assert.deepEqual(input.problems, []);
  const vm = buildParticipant(input);
  assert.equal(vm.moment.kind, 'missed');
  assert.equal(vm.moment.options.length, 1);
  assert.match(vm.moment.options[0].title, /^Group gB, /); // the member page joins with commas, like the Admin (U56)
  assert.match(vm.moment.options[0].sub, /Rahul V\., 2 spaces for visitors/);
  assert.equal(vm.weeks[0].chip.text, 'Attended');
  assert.equal(vm.weeks[1].chip.text, 'Can make up');
  assert.equal(vm.weeks[0].title, 'Why it matters');
  assert.equal(vm.firstName, 'Asha');
  assert.deepEqual(vm.group.members.map((m) => m.name), ['You', 'Bilal']);
});

test('pure helpers: safe links, short names, curriculum shapes, the HttpsError wrapper', () => {
  assert.equal(safeHref('https://a.example/x'), 'https://a.example/x');
  assert.equal(safeHref('/certificate/A1'), '/certificate/A1');
  for (const bad of ['javascript:alert(1)', 'http://a.example', '//evil.example', 'data:text/html,x', '', null, 'https://a b']) assert.equal(safeHref(bad), '');
  assert.equal(shortName('Priya Sharma'), 'Priya S.');
  assert.equal(shortName('Priya'), 'Priya');
  assert.equal(shortName(''), '');
  assert.deepEqual(curriculumOf(['A', ['B'], { title: '' }, null]), [{ number: 1, title: 'A', readings: [] }, { number: 2, title: 'B', readings: [] }]);
  class HttpsError extends Error {
    constructor(code, msg) {
      super(msg);
      this.code = code;
    }
  }
  assert.equal(toHttpsError(new DashboardError('permission-denied', 'not-participant'), HttpsError).code, 'permission-denied');
  assert.equal(toHttpsError(new Error('boom'), HttpsError).code, 'internal');
  assert.throws(() => createParticipantDashboard({}), TypeError);
});

test('no dashes in the source or this test', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['../src/cohort/participant.js', './cohort-participant.test.js', '../src/cohort/INTEGRATION-G16.md']) {
    const text = await readFile(new URL(f, import.meta.url), 'utf8');
    assert.ok(!new RegExp(`[${String.fromCharCode(0x2014)}${String.fromCharCode(0x2013)}]`).test(text), `dash in ${f}`);
  }
});
