// G12 nameless feedback digest (src/cohort/digest.js) with fakes only: no Firebase, no email. node --test.
//
// The functions import ../../shared/ (tools/bundle-shared.mjs copies it) and ./facilitator-dashboard.js (the copy of
// T28's src/astro/member/cohort-facilitator.server.js, INTEGRATION-T28.md). Until those copies exist the hook below
// reads them from the repo (test only); once they exist it does nothing.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = new URL('../../../', import.meta.url);
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && ctx.parentURL.includes('/firebase/functions/')) {
      if (/\/shared\//.test(spec)) {
        const p = fileURLToPath(new URL(spec, ctx.parentURL));
        if (!existsSync(p)) {
          const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
          if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
        }
      }
      if (spec === './facilitator-dashboard.js') {
        const p = fileURLToPath(new URL(spec, ctx.parentURL));
        if (!existsSync(p)) return next(new URL('web/src/astro/member/cohort-facilitator.server.js', REPO).href, ctx);
      }
    }
    return next(spec, ctx);
  },
});

const dg = await import('../src/cohort/digest.js');
const { atLocalTime } = await import('../../../shared/time.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HOME = 'Asia/Kolkata';
const LONDON = 'Europe/London';
const WEEK = 7 * DAY;
const START = Date.parse('2030-03-05T13:30:00Z'); // a Tuesday, 7 pm in Kolkata; everything below derives from it
const CLOSE = START + 6 * HOUR; // feedback.windowHours default 6
const SUN1 = atLocalTime('2030-03-10', '10:00', HOME); // the Sunday after, 10:00 Kolkata
const SUN1_LON = atLocalTime('2030-03-10', '10:00', LONDON);

// ---------- fakes ----------

function fakeDb(seed) {
  const data = new Map(Object.entries(structuredClone(seed)));
  const snap = (path) => ({ id: path.split('/').pop(), exists: data.has(path), data: () => structuredClone(data.get(path)) });
  const ref = (path) => ({ path, get: async () => snap(path) });
  const query = (name, filters) => ({
    where: (f, op, v) => query(name, [...filters, [f, op, v]]),
    get: async () => ({
      docs: [...data.keys()]
        .filter((p) => p.startsWith(`${name}/`) && p.split('/').length === 2)
        .filter((p) => filters.every(([f, op, v]) => (op === '==' ? data.get(p)[f] === v : (() => { throw new Error(`fake: ${op}`); })())))
        .map(snap),
    }),
  });
  return {
    data,
    doc: ref,
    collection: (name) => query(name, []),
    async runTransaction(fn) {
      const backup = new Map([...data].map(([k, v]) => [k, structuredClone(v)]));
      let wrote = false;
      const tx = {
        get: async (r) => {
          if (wrote) throw new Error('fake: read after write in a transaction');
          return snap(r.path);
        },
        set: (r, d) => {
          wrote = true;
          data.set(r.path, structuredClone(d));
        },
        update: (r, patch) => {
          wrote = true;
          data.set(r.path, { ...data.get(r.path), ...structuredClone(patch) });
        },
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

function makeDeps(seed, { now = SUN1, staff = {} } = {}) {
  const log = { events: [], jobs: [], mail: [], approvals: [], resolved: [] };
  const deps = {
    db: fakeDb(seed),
    clock: now,
    now: () => deps.clock,
    org: { homeZone: HOME },
    writeEvent: async (_tx, e) => log.events.push(e),
    jobs: { enqueue: async (j) => log.jobs.push(j) },
    mail: { send: async (m) => log.mail.push(m) },
    approvals: { add: async (_tx, a) => log.approvals.push(a), resolve: async (_tx, r) => log.resolved.push(r) },
    actorFor: async (auth) => staff[auth.uid] || null,
  };
  return { deps, log };
}

const session = (n, extra = {}) => ({
  cohortId: 'c1',
  groupId: 'g1',
  trackId: 'technical',
  number: n,
  startsAt: new Date(START + (n - 1) * WEEK),
  durationMin: 120,
  status: 'Held',
  version: 1,
  substituteUids: n === 1 ? ['sam'] : [],
  ...extra,
});
const answer = (s, uid, values = {}, extra = {}) => ({
  [`answers/${s}_${uid}`]: { cohortId: 'c1', sessionId: s, groupId: 'g1', uid, number: 1, values: { value: 8, facilitation: 9, prep: '30 to 60 min', ...values }, void: false, receivedAt: START, ...extra },
});
const answers = (s, n, values = (i) => ({ worked: `Worked note ${i}` })) => Object.assign({}, ...Array.from({ length: n }, (_, i) => answer(s, `u${i}`, values(i))));

function seed({ automations = {}, testMode, more = {}, cohort = {} } = {}) {
  return {
    'cohorts/c1': { name: 'Cohort Test', tracks: [{ id: 'technical', name: 'Technical AI Safety' }], settings: { automations, windows: {} }, ...(testMode === undefined ? {} : { testMode }), ...cohort },
    'groups/g1': { cohortId: 'c1', trackId: 'technical', name: 'Group A', status: 'Running', facilitatorUids: ['priya', 'nisha'], memberUids: ['u0', 'u1', 'u2', 'u3', 'u4'], schedule: { tz: HOME } },
    'users/priya': { name: 'Priya Sharma', tz: HOME },
    'users/nisha': { name: 'Nisha Verma' },
    'members/c1_nisha': { tz: LONDON },
    'sessions/s1': session(1),
    'sessions/s2': session(2, { status: 'Scheduled' }),
    'sessions/s3': session(3, { status: 'Scheduled' }),
    'windows/s1': { state: 'Final' },
    ...more,
  };
}
const payload1 = { cohortId: 'c1', groupId: 'g1', digestId: 'g1_2030-03-10', weekKey: '2030-03-10', date: '2030-03-10', anchorSessionId: 's1', attempt: 0 };
const rec = (deps, id = 'g1_2030-03-10') => deps.db.data.get(`digests/${id}`);
const types = (log) => log.events.map((e) => e.type);
const TEAM = { admin: false, powers: ['feedback', 'approve'] };
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof dg.DigestError && e.code === code);

// ---------- pure parts ----------

test('planDigest: weekly is the digest day and hour after the close, keyed by the date in the group zone', () => {
  const cohort = { settings: { automations: {}, windows: {} } };
  const p = dg.planDigest({ session: { id: 's1', ...session(1) }, cohort, closesAt: CLOSE, groupZone: HOME, facilitatorZones: [HOME, LONDON] });
  assert.equal(p.digestId, 'g1_2030-03-10');
  assert.equal(p.buildAt, SUN1, 'the earliest facilitator zone builds it');
  assert.equal(p.payload.anchorSessionId, 's1');
  const each = dg.planDigest({ session: { id: 's1', ...session(1) }, cohort: { settings: { windows: { 'digest.cadence': 'eachSession' } } }, closesAt: CLOSE, groupZone: HOME });
  assert.equal(each.digestId, 'g1_s1');
  assert.equal(each.buildAt, CLOSE);
  const end = dg.planDigest({ session: { id: 's3', ...session(3) }, cohort: { settings: { windows: { 'digest.cadence': 'end' } } }, closesAt: CLOSE + 2 * WEEK, groupZone: HOME });
  assert.equal(end.digestId, 'g1_end');
  assert.equal(end.version, 300);
  assert.equal(dg.planDigest({ session: { id: 's1', ...session(1) }, cohort: { settings: { automations: { 'auto.digest': 'Off' } } }, closesAt: CLOSE, groupZone: HOME }), null);
  assert.equal(dg.planDigest({ session: { id: 's1', ...session(1) }, cohort: { settings: { windows: { 'digest.cadence': 'off' } } }, closesAt: CLOSE, groupZone: HOME }), null);
});

test('dueTimes: each facilitator at the digest hour in their own zone, never before the build', () => {
  const due = dg.dueTimes({ cadence: 'weekly', date: '2030-03-10', hour: '10:00' }, { priya: HOME, nisha: LONDON }, SUN1);
  assert.equal(due.priya, SUN1);
  assert.equal(due.nisha, SUN1_LON);
  assert.ok(SUN1_LON > SUN1);
});

test('compose: reuses buildDigest, splits the lists, hides nothing by name, leaves hidden and docs out', () => {
  const list = [
    { values: { value: 8, facilitation: 9, prep: '30 to 60 min', worked: 'Zebra point', better: 'Slower', docs: 'TEAM ONLY', other: 'Thanks' }, uid: 'u0', name: 'Ana' },
    { values: { value: 6, facilitation: 7, prep: '30 to 60 min', worked: 'Apple point' } },
    { values: { value: 10, facilitation: 10, prep: 'Over 2 h', worked: 'Hidden one' }, hiddenFromFacilitator: true },
    { values: { value: 4, facilitation: 6, prep: 'Under 30 min' } },
    { values: { value: 1, facilitation: 1, worked: 'void' }, void: true },
  ];
  const d = dg.compose(list, { minAnswers: 4, prepChoices: ['Under 30 min', '30 to 60 min', 'Over 2 h'] });
  assert.equal(d.enough, true);
  assert.equal(d.answerCount, 4);
  assert.deepEqual(d.scores, { value: 7, facilitation: 8 });
  assert.deepEqual(d.worked, ['Apple point', 'Zebra point'], 'sorted, the hidden one and the void one left out');
  assert.deepEqual(d.better, ['Slower']);
  assert.deepEqual(d.other, ['Thanks']);
  assert.equal(d.prepLine, 'Most often 30 to 60 min');
  const text = JSON.stringify(d);
  for (const bad of ['TEAM ONLY', 'Hidden one', 'Ana', 'u0', 'hidden']) assert.ok(!text.includes(bad), bad);
  assert.deepEqual(dg.compose(list.slice(0, 3), { minAnswers: 4 }), { enough: false, answerCount: 3 });
});

test('gather: Final and untaken only; Void and taken sessions out; pending ones counted', () => {
  const sessions = [{ id: 'a', number: 1 }, { id: 'b', number: 2 }, { id: 'c', number: 3, status: 'NotHeld' }, { id: 'd', number: 4 }, { id: 'e', number: 5, status: 'Cancelled' }];
  const info = { a: { state: 'Final' }, b: { state: 'Final' }, c: { state: 'Void' }, d: { state: 'Open' }, e: { state: 'Final' } };
  const g = dg.gather({ sessions, info, digests: [{ id: 'x', state: 'Sent', sessionIds: ['a'] }, { id: 'y', state: 'RolledOver', sessionIds: ['b'] }], digestId: 'z' });
  assert.deepEqual(g.eligible.map((s) => s.id), ['b']);
  assert.deepEqual(g.pending.map((s) => s.id), ['d']);
  assert.equal(dg.sessionsLabel([3, 1, 2]), 'Sessions 1, 2 and 3');
  assert.equal(dg.sessionsLabel([2]), 'Session 2');
});

// ---------- the timer ----------

test('scheduleDigest: one build job keyed by the digest; off schedules nothing', async () => {
  const { deps, log } = makeDeps(seed(), { now: START });
  const plan = await dg.scheduleDigest(deps, 's1');
  assert.equal(log.jobs.length, 1);
  assert.equal(log.jobs[0].name, 'digestBuild');
  assert.equal(log.jobs[0].key, 'g1_2030-03-10:digestBuild:0');
  assert.equal(log.jobs[0].runAt, SUN1);
  assert.equal(plan.payload.date, '2030-03-10');
  const off = makeDeps(seed({ automations: { 'auto.digest': 'Off' } }), { now: START });
  assert.equal(await dg.scheduleDigest(off.deps, 's1'), null);
  assert.equal(off.log.jobs.length, 0);
  await rejects(dg.scheduleDigest(deps, 'bad id!'), 'bad-input');
});

// ---------- build and send ----------

test('build (Automatic): Ready record with no names, an event, and one send per regular facilitator in their zone', async () => {
  const { deps, log } = makeDeps(seed({ more: answers('s1', 5) }));
  const r = await dg.jobs.build(deps, payload1);
  assert.equal(r.state, 'Ready');
  assert.equal(r.sends, 2);
  const d = rec(deps);
  assert.equal(d.state, 'Ready');
  assert.deepEqual(d.sessionIds, ['s1']);
  assert.deepEqual(d.sessionNumbers, [1]);
  assert.equal(d.answerCount, 5);
  assert.equal(d.testMode, true, 'test mode is on until the team turns it off');
  const text = JSON.stringify(d);
  for (const uid of ['u0', 'u1', 'u4']) assert.ok(!text.includes(`"${uid}"`), 'no participant uid in the record');
  assert.deepEqual(types(log), ['digest.build']);
  assert.ok(!JSON.stringify(log.events).includes('Worked note'), 'no free text in events');
  const sends = log.jobs.filter((j) => j.name === 'digestSend');
  assert.deepEqual(sends.map((j) => j.payload.uid).sort(), ['nisha', 'priya'], 'the substitute sam gets none');
  assert.equal(sends.find((j) => j.payload.uid === 'nisha').runAt, SUN1_LON);
  // idempotent: a second fire of the same key builds nothing
  assert.deepEqual(await dg.jobs.build(deps, payload1), { skipped: 'done', state: 'Ready' });
});

test('send: through the digest template, in the facilitator zone, test mode, once per person; Sent on the first', async () => {
  const { deps, log } = makeDeps(seed({ more: answers('s1', 4) }));
  await dg.jobs.build(deps, payload1);
  const r = await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'priya' });
  assert.equal(r.sent, true);
  assert.equal(log.mail.length, 1);
  const m = log.mail[0];
  assert.equal(m.template, 'cohort/feedbackDigest');
  assert.equal(m.zone, HOME);
  assert.equal(m.testMode, true);
  assert.equal(m.dedupeKey, 'feedbackDigest:g1_2030-03-10:1:priya');
  assert.equal(m.data.firstName, 'Priya');
  assert.equal(m.data.groupName, 'Group A');
  assert.equal(m.data.weeksLabel, 'Session 1');
  assert.equal(m.data.weeksLabelLower, 'session 1');
  assert.equal(m.data.answers, 4);
  assert.equal(m.data.valueAvg, '8.0');
  assert.equal(m.data.minAnswers, 4);
  assert.equal(m.data.actionPath, '/account/facilitator?cohort=c1');
  assert.equal(rec(deps).state, 'Sent');
  assert.deepEqual(types(log).slice(1), ['email.digest', 'digest.sent']);
  assert.deepEqual(await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'priya' }), { skipped: 'already-sent' });
  deps.clock = SUN1_LON;
  await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'nisha' });
  assert.equal(log.mail[1].zone, LONDON);
  assert.equal(log.events.filter((e) => e.type === 'digest.sent').length, 1);
});

test('send: test mode off sends for real; a facilitator removed before the send gets nothing', async () => {
  const { deps, log } = makeDeps(seed({ testMode: false, more: answers('s1', 4) }));
  await dg.jobs.build(deps, payload1);
  deps.db.data.set('groups/g1', { ...deps.db.data.get('groups/g1'), facilitatorUids: ['priya'] });
  assert.deepEqual(await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'nisha' }), { skipped: 'not-facilitator' });
  await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'priya' });
  assert.equal(log.mail.length, 1);
  assert.equal(log.mail[0].testMode, false);
});

test('under the minimum: RolledOver; next week covers both sessions and the old record turns Covered', async () => {
  const { deps, log } = makeDeps(seed({ more: answers('s1', 2) }));
  const r = await dg.jobs.build(deps, payload1);
  assert.equal(r.state, 'RolledOver');
  assert.equal(r.sends, 0);
  assert.equal(rec(deps).quotes, undefined, 'no quotes kept under the minimum');
  // week 2: s2 held, its window Final, 2 more answers
  deps.db.data.set('sessions/s2', session(2));
  deps.db.data.set('windows/s2', { state: 'Final' });
  for (const [k, v] of Object.entries(answers('s2', 2, (i) => ({ better: `Better ${i}` })))) deps.db.data.set(k.replace('_u', '_w'), { ...v, uid: `w${k.slice(-1)}` });
  deps.clock = SUN1 + WEEK;
  const id2 = 'g1_2030-03-17';
  const r2 = await dg.jobs.build(deps, { ...payload1, digestId: id2, weekKey: '2030-03-17', date: '2030-03-17', anchorSessionId: 's2' });
  assert.equal(r2.state, 'Ready');
  assert.deepEqual(rec(deps, id2).sessionNumbers, [1, 2]);
  assert.equal(rec(deps, id2).answerCount, 4);
  await dg.jobs.send(deps, { digestId: id2, uid: 'priya' });
  assert.equal(rec(deps).state, 'Covered');
  assert.equal(rec(deps).coveredBy, id2);
  assert.ok(types(log).includes('digest.covered'));
  assert.equal(log.mail[0].data.weeksLabel, 'Sessions 1 and 2');
});

test('the last digest still under the minimum is Skipped (names then show), after waiting for the check-in', async () => {
  const more = { 'sessions/s2': session(2), 'sessions/s3': session(3, { status: 'Ended' }), 'windows/s2': { state: 'Final' }, ...answers('s3', 2) };
  const { deps, log } = makeDeps(seed({ more }), { now: SUN1 + 2 * WEEK });
  const p = { ...payload1, digestId: 'g1_2030-03-24', weekKey: '2030-03-24', date: '2030-03-24', anchorSessionId: 's3' };
  // s1 and s2 are claimed by a sent digest already
  deps.db.data.set('digests/g1_2030-03-17', { cohortId: 'c1', groupId: 'g1', state: 'Sent', sessionIds: ['s1', 's2'] });
  const w = await dg.jobs.build(deps, p);
  assert.deepEqual(w, { waiting: 'anchor', attempt: 1 });
  assert.equal(log.jobs[0].key, 'g1_2030-03-24:digestBuild:1');
  deps.db.data.set('windows/s3', { state: 'Final' });
  const r = await dg.jobs.build(deps, { ...p, attempt: 1 });
  assert.equal(r.state, 'Skipped');
  assert.equal(rec(deps, 'g1_2030-03-24').skipReason, 'under-minimum');
  assert.deepEqual(types(log), ['digest.build', 'digest.skip']);
});

test('Ask me first: ToApprove with a Needs you item; nothing goes until approved; approve sends at once', async () => {
  const staff = { op: TEAM, weak: { admin: false, powers: ['feedback'] } };
  const { deps, log } = makeDeps(seed({ automations: { 'auto.digest': 'AskFirst' }, more: answers('s1', 4) }), { staff });
  const r = await dg.jobs.build(deps, payload1);
  assert.equal(r.state, 'ToApprove');
  assert.equal(log.jobs.length, 0);
  assert.equal(log.approvals.length, 1);
  assert.equal(log.approvals[0].kind, 'digest');
  assert.equal(log.approvals[0].powerNeeded, 'feedback');
  assert.equal(log.approvals[0].subject, 'digests/g1_2030-03-10');
  assert.deepEqual(await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'priya' }), { skipped: 'state ToApprove' });
  await rejects(dg.digestApprove(deps, { uid: 'weak' }, { digestId: 'g1_2030-03-10' }), 'not-allowed');
  deps.clock = SUN1 + 3 * HOUR;
  const a = await dg.digestApprove(deps, { uid: 'op' }, { digestId: 'g1_2030-03-10' });
  assert.deepEqual(a, { state: 'Ready', sends: 2 });
  assert.equal(rec(deps).approvedBy, 'op');
  assert.equal(log.resolved.length, 1);
  const ev = log.events.find((e) => e.type === 'digest.approve');
  assert.deepEqual(ev.actor, { uid: 'op', role: 'operator', power: 'feedback' });
  assert.equal(log.jobs.find((j) => j.payload.uid === 'priya').runAt, SUN1 + 3 * HOUR);
  assert.equal(log.jobs.find((j) => j.payload.uid === 'nisha').runAt, SUN1_LON);
  await rejects(dg.digestApprove(deps, { uid: 'op' }, { digestId: 'g1_2030-03-10' }), 'wrong-state');
});

test('skip: the team skips with a reason (event, approval closed); not after it went; needs the feedback power', async () => {
  const staff = { op: TEAM, other: { admin: false, powers: ['sessions'] } };
  const { deps, log } = makeDeps(seed({ automations: { 'auto.digest': 'AskFirst' }, more: answers('s1', 4) }), { staff });
  await dg.jobs.build(deps, payload1);
  await rejects(dg.digestSkip(deps, { uid: 'other' }, { digestId: 'g1_2030-03-10', reason: 'x' }), 'not-allowed');
  await rejects(dg.digestSkip(deps, { uid: 'op' }, { digestId: 'g1_2030-03-10', reason: ' ' }), 'bad-input');
  const r = await dg.digestSkip(deps, { uid: 'op' }, { digestId: 'g1_2030-03-10', reason: 'A hurtful comment' });
  assert.equal(r.state, 'Skipped');
  const e = log.events.find((x) => x.type === 'digest.skip');
  assert.equal(e.reason, 'A hurtful comment');
  assert.equal(log.resolved.length, 1);
  // a sent digest can not be skipped
  const s = makeDeps(seed({ more: answers('s1', 4) }), { staff });
  await dg.jobs.build(s.deps, payload1);
  await dg.jobs.send(s.deps, { digestId: 'g1_2030-03-10', uid: 'priya' });
  await rejects(dg.digestSkip(s.deps, { uid: 'op' }, { digestId: 'g1_2030-03-10', reason: 'late' }), 'already-sent');
});

test('Needs you handlers: approve and decline land here without resolving the item twice', async () => {
  const { deps, log } = makeDeps(seed({ automations: { 'auto.digest': 'AskFirst' }, more: answers('s1', 4) }));
  await dg.jobs.build(deps, payload1);
  const h = dg.approvalHandlers(deps).digest;
  const out = await h.decline({ approval: { subjectRef: 'digests/g1_2030-03-10' }, actor: { uid: 'op', role: 'operator', power: 'approve' }, reason: 'not this week', now: SUN1 });
  assert.equal(out.state, 'Skipped');
  assert.equal(log.resolved.length, 0);
  const b = makeDeps(seed({ automations: { 'auto.digest': 'AskFirst' }, more: answers('s1', 4) }));
  await dg.jobs.build(b.deps, payload1);
  const ok = await dg.approvalHandlers(b.deps).digest.approve({ approval: { subjectRef: 'digests/g1_2030-03-10' }, actor: { uid: 'adm', role: 'admin' }, now: SUN1 });
  assert.equal(ok.sends, 2);
  assert.equal(b.log.resolved.length, 0);
});

test('Off: nothing is built; turned off after the build, the waiting digest is Skipped and nobody gets it', async () => {
  const off = makeDeps(seed({ automations: { 'auto.digest': 'Off' }, more: answers('s1', 4) }));
  assert.deepEqual(await dg.jobs.build(off.deps, payload1), { skipped: 'off' });
  assert.equal(off.deps.db.data.has('digests/g1_2030-03-10'), false);
  const { deps, log } = makeDeps(seed({ more: answers('s1', 4) }));
  await dg.jobs.build(deps, payload1);
  const c = deps.db.data.get('cohorts/c1');
  deps.db.data.set('cohorts/c1', { ...c, settings: { ...c.settings, automations: { 'auto.digest': 'Off' } } });
  assert.deepEqual(await dg.jobs.send(deps, { digestId: 'g1_2030-03-10', uid: 'priya' }), { skipped: 'off' });
  assert.equal(log.mail.length, 0);
  assert.equal(rec(deps).state, 'Skipped');
});

test('void answers and Not held sessions never count; a dry run writes nothing', async () => {
  const more = { ...answers('s1', 3), ...answer('s1', 'v1', {}, { void: true }), 'sessions/s2': session(2, { status: 'NotHeld' }), ...answers('s2', 4) };
  const { deps } = makeDeps(seed({ more }));
  const r = await dg.jobs.build(deps, payload1);
  assert.equal(r.state, 'RolledOver');
  assert.equal(rec(deps).answerCount, 3);
  const dry = makeDeps(seed({ cohort: { dryRun: { 'auto.digest': true } }, more: answers('s1', 4) }));
  const before = JSON.stringify([...dry.deps.db.data]);
  const p = await dg.jobs.build(dry.deps, payload1);
  assert.equal(p.dryRun, true);
  assert.equal(p.plan.state, 'Ready');
  assert.equal(JSON.stringify([...dry.deps.db.data]), before);
  assert.equal(dry.log.jobs.length, 0);
});

test('cadence end waits for the last session; eachSession builds per session', async () => {
  const end = makeDeps(seed({ cohort: { settings: { automations: {}, windows: { 'digest.cadence': 'end' } } }, more: answers('s1', 4) }));
  assert.deepEqual(await dg.jobs.build(end.deps, { ...payload1, digestId: 'g1_end', weekKey: 'end' }), { skipped: 'not-last' });
  const each = makeDeps(seed({ cohort: { settings: { automations: {}, windows: { 'digest.cadence': 'eachSession' } } }, more: answers('s1', 4) }), { now: CLOSE });
  const r = await dg.jobs.build(each.deps, { ...payload1, digestId: 'g1_s1', weekKey: 's1', date: null });
  assert.equal(r.state, 'Ready');
  assert.ok(each.log.jobs.every((j) => j.runAt === CLOSE));
});

test('preview: the team sees the draft and the recipients in their own zone; writes nothing; facilitators are refused', async () => {
  const staff = { op: { admin: false, powers: ['feedback'] } };
  const more = { ...answers('s1', 4), ...answer('s1', 'h1', { worked: 'Hidden words' }, { hiddenFromFacilitator: true }) };
  const { deps } = makeDeps(seed({ more }), { staff });
  const before = JSON.stringify([...deps.db.data]);
  const p = await dg.digestPreview(deps, { uid: 'op' }, { cohortId: 'c1', groupId: 'g1', zone: LONDON });
  assert.equal(JSON.stringify([...deps.db.data]), before);
  assert.equal(p.digest.state, 'Draft');
  assert.equal(p.digest.answerCount, 5);
  assert.equal(p.digest.hiddenLeftOut, 1);
  assert.ok(!p.digest.worked.includes('Hidden words'));
  assert.deepEqual(p.recipients.map((x) => x.name).sort(), ['Nisha Verma', 'Priya Sharma']);
  assert.equal(p.zone, LONDON);
  assert.equal(p.email.template, 'cohort/feedbackDigest');
  assert.equal(p.settings.testMode, true);
  await rejects(dg.digestPreview(deps, { uid: 'priya' }, { cohortId: 'c1', groupId: 'g1' }), 'not-allowed');
  await rejects(dg.digestPreview(deps, null, { cohortId: 'c1', groupId: 'g1' }), 'unauthenticated');
  // a stored one shows its due times
  await dg.jobs.build(deps, payload1);
  const s = await dg.digestPreview(deps, { uid: 'op' }, { digestId: 'g1_2030-03-10', zone: HOME });
  assert.equal(s.digest.state, 'Ready');
  assert.ok(s.recipients.every((x) => /IST/.test(x.due)));
  const list = await dg.digestList(deps, { uid: 'op' }, { cohortId: 'c1' });
  assert.equal(list.items.length, 1);
  assert.ok(!JSON.stringify(list).includes('Worked note'));
});

test('jobHandlers and callables map the names the coordinator registers', async () => {
  const { deps } = makeDeps(seed());
  assert.deepEqual(Object.keys(dg.jobHandlers(deps)).sort(), ['digestBuild', 'digestSend']);
  assert.deepEqual(Object.keys(dg.callables(deps)).sort(), ['digestApprove', 'digestList', 'digestPreview', 'digestSkip']);
  class HttpsError extends Error {
    constructor(code, msg, details) {
      super(msg);
      this.code = code;
      this.details = details;
    }
  }
  assert.equal(dg.toHttpsError(new dg.DigestError('not-allowed'), HttpsError).code, 'permission-denied');
});

test('no em or en dashes in the module', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/cohort/digest.js', import.meta.url), 'utf8');
  assert.ok(!new RegExp(String.fromCharCode(0x2014) + "|" + String.fromCharCode(0x2013)).test(src));
});

// ---------- W7 fixes (REVIEW-CODE-3 M1, H3; INTEGRATION-ALL C08) ----------

test('M1: the default team check needs 2-step and an open cohort; a lead of the group can not approve or skip', async () => {
  const more = { ...answers('s1', 4), 'staff/op': { role: 'operator', powers: { c1: ['feedback', 'approve'] } }, 'staff/priya': { role: 'operator', powers: { c1: ['feedback', 'approve'] } }, 'staff/boss': { role: 'admin' } };
  const { deps, log } = makeDeps(seed({ automations: { 'auto.digest': 'AskFirst' }, more }));
  delete deps.actorFor;
  await dg.jobs.build(deps, payload1);
  const id = { digestId: 'g1_2030-03-10' };
  await rejects(dg.digestApprove(deps, { uid: 'op', token: { email_verified: true } }, id), 'not-allowed'); // no second factor
  const two = (uid) => ({ uid, token: { email_verified: true, firebase: { sign_in_second_factor: 'phone' } } });
  deps.db.data.set('cohorts/c1', { ...deps.db.data.get('cohorts/c1'), accessEndsAt: deps.clock - 1 });
  await rejects(dg.digestApprove(deps, two('op'), id), 'not-allowed'); // access ended
  deps.db.data.set('cohorts/c1', { ...deps.db.data.get('cohorts/c1'), accessEndsAt: deps.clock + WEEK });
  await rejects(dg.digestSkip(deps, two('priya'), { ...id, reason: 'not useful' }), 'conflict'); // priya leads g1
  await rejects(dg.digestApprove(deps, two('priya'), id), 'conflict');
  assert.equal((await dg.digestApprove(deps, two('op'), id)).state, 'Ready');
  assert.ok(log.events.every((e) => e.cohortId === 'c1'));
});

test('H3: a stretched T24 window (windows/, extendedUntil) holds the digest; writeEvent gets { db }; jobSpecs', async () => {
  const { deps, log } = makeDeps(seed({ more: answers('s1', 4) }));
  const opts = [];
  deps.writeEvent = async (_tx, e, o) => {
    log.events.push(e);
    opts.push(o);
  };
  deps.db.data.set('windows/s1', { state: 'Open', closesAt: START + 6 * HOUR, extendedUntil: SUN1 + 2 * HOUR });
  assert.equal(dg.closesOf(session(1), {}, deps.db.data.get('windows/s1')), SUN1 + 2 * HOUR);
  deps.db.data.set('windows/s1', { state: 'Final' });
  const specs = dg.jobSpecs(deps);
  assert.deepEqual(Object.keys(specs).sort(), Object.values(dg.JOB_NAMES).sort());
  await specs[dg.JOB_NAMES.build].run({ data: payload1 });
  assert.ok(opts.length && opts.every((o) => o?.db === deps.db));
});
