// T26 requests (src/cohort/requests.js) with fakes only: no Firebase, no email, no Google, no Slack. node --test.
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

const rq = await import('../src/cohort/requests.js');
const { formatDateTime } = await import('../../../shared/time.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const HOME = 'Asia/Kolkata';
// Week 1 starts Monday 4 Mar 2030, 00:00 IST. Every expected value below is derived from these instants.
const FIRST_WEEK = Date.parse('2030-03-03T18:30:00Z');
const A_S1 = Date.parse('2030-03-05T13:30:00Z'); // Group A: Tuesdays 7:00 pm IST
const B_S1 = Date.parse('2030-03-06T14:30:00Z'); // Group B: Wednesdays 8:00 pm IST
const C_S1 = Date.parse('2030-03-07T14:00:00Z'); // Group C: Thursdays 7:30 pm IST
const NOW = FIRST_WEEK + 2 * WEEK + 12 * HOUR; // Monday of week 3, 12:00 pm IST: sessions 1 and 2 are past

// ---------- a small Firestore: refs, ==, in, array-contains, transactions that roll back and refuse reads after writes

const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
function merge(a, b) {
  const out = isMap(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = isMap(v) && isMap(out[k]) ? merge(out[k], v) : v;
  return out;
}
const toMs = (v) => (v instanceof Date ? v.getTime() : v);
const val = (d, f) => toMs(f.split('.').reduce((o, k) => (o == null ? undefined : o[k]), d));

function fakeDb(seed) {
  const data = new Map(Object.entries(structuredClone(seed)));
  let auto = 0;
  const snap = (path) => ({ exists: data.has(path), id: path.split('/').pop(), data: () => structuredClone(data.get(path)) });
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const query = (coll, filters = []) => ({
    coll,
    filters,
    where: (f, op, v) => query(coll, [...filters, [f, op, v]]),
    get: async () => runQuery(coll, filters),
  });
  function runQuery(coll, filters) {
    const docs = [...data.keys()]
      .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
      .filter((k) =>
        filters.every(([f, op, v]) => {
          const x = val(data.get(k), f);
          if (op === '==') return x === v;
          if (op === 'in') return v.includes(x);
          if (op === 'array-contains') return Array.isArray(x) && x.includes(v);
          throw new Error(`op ${op}`);
        }),
      )
      .sort()
      .map(snap);
    return { docs, size: docs.length, empty: !docs.length };
  }
  const db = {
    data,
    collection: (c) => ({ doc: (id) => ref(`${c}/${id ?? `auto${++auto}`}`), ...query(c) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return r.filters ? runQuery(r.coll, r.filters) : snap(r.path);
        },
        set: (r, d, o) => writes.push(['set', r.path, d, o]),
        create: (r, d) => writes.push(['create', r.path, d]),
        update: (r, d) => writes.push(['set', r.path, d, { merge: true }]),
      };
      const out = await fn(tx);
      for (const [op, p, d, o] of writes) {
        if (op === 'create' && data.has(p)) throw Object.assign(new Error('exists'), { code: 6 });
      }
      for (const [, p, d, o] of writes) data.set(p, structuredClone(o?.merge && data.has(p) ? merge(data.get(p), d) : d));
      return out;
    },
  };
  return db;
}

// ---------- the cohort ----------

const slotsFor = (day, from, to) => {
  const out = [];
  for (let m = from * 60; m < to * 60; m += 30) out.push(`${day}-${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`);
  return out;
};
const EVENINGS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].flatMap((d) => slotsFor(d, 18, 23));

function sessions(groupId, first, statusOf = (k) => (k <= 2 ? 'Held' : 'Scheduled')) {
  const out = {};
  for (let k = 1; k <= 6; k += 1) {
    out[`sessions/${groupId}-s${k}`] = { cohortId: 'c1', groupId, trackId: 'technical', number: k, startsAt: new Date(first + (k - 1) * WEEK), durationMin: 120, status: statusOf(k), version: 1, checkInDeadlineAt: new Date(first + (k - 1) * WEEK + 30 * HOUR) };
  }
  return out;
}
const participant = (uid, groupId, extra = {}) => ({ cohortId: 'c1', uid, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId, tz: HOME, availability: EVENINGS, ...extra });
const facilitator = (uid, extra = {}) => ({ cohortId: 'c1', uid, role: 'facilitator', trackId: 'technical', status: 'Active', tz: HOME, availability: EVENINGS, ...extra });
const group = (name, facs, members, extra = {}) => ({ cohortId: 'c1', trackId: 'technical', name, status: 'Running', facilitatorUids: facs, memberUids: members, capacity: 8, schedule: { weekday: 1, startLocal: '19:00', tz: HOME, durationMin: 120 }, ...extra });

function seed(over = {}) {
  return {
    'cohorts/c1': { name: 'Cohort Test', homeZone: HOME, firstWeekStart: new Date(FIRST_WEEK), nextCohortId: 'c2', tracks: [{ id: 'technical', name: 'Technical AI Safety' }, { id: 'governance', name: 'AI Governance', overrides: {} }], ...(over.cohort || {}) },
    'cohorts/c2': { name: 'Next Cohort', homeZone: HOME },
    'groups/gA': group('Group A', ['fa'], ['alice', 'ann']),
    'groups/gB': group('Group B', ['fb'], ['bob'], { schedule: { weekday: 2, startLocal: '20:00', tz: HOME, durationMin: 120 } }),
    'groups/gC': group('Group C', ['fc'], ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'], { schedule: { weekday: 3, startLocal: '19:30', tz: HOME, durationMin: 120 } }),
    ...sessions('gA', A_S1),
    ...sessions('gB', B_S1),
    ...sessions('gC', C_S1),
    'members/c1_alice': participant('alice', 'gA'),
    'members/c1_ann': participant('ann', 'gA'),
    'members/c1_bob': participant('bob', 'gB'),
    'members/c1_fa': facilitator('fa', { firstName: 'Priya' }),
    'members/c1_fb': facilitator('fb', { firstName: 'Rahul' }),
    'members/c1_fc': facilitator('fc'),
    'members/c1_fp': facilitator('fp', { status: 'Pool' }),
    'members/c1_fold': facilitator('fold', { status: 'Past' }),
    'members/c1_lead2': facilitator('lead2'),
    ...(over.more || {}),
  };
}

function make(over = {}, opts = {}) {
  const log = { events: [], jobs: [], calls: [], holds: [] };
  const db = fakeDb(seed(over));
  const deps = {
    db,
    now: () => deps.clock,
    clock: opts.now ?? NOW,
    writeEvent: (_tx, e) => log.events.push(e),
    scheduler: { enqueue: async (j) => log.jobs.push(j) },
    actorFor: async (_db, auth, cohortId) => (opts.team || {})[`${auth.uid}@${cohortId}`] || (opts.team || {})[auth.uid] || null,
    calendar: new Proxy({}, { get: (_t, name) => async (args) => log.calls.push(['calendar', name, args]) }),
    slack: new Proxy({}, { get: (_t, name) => async (args) => log.calls.push(['slack', name, args]) }),
    log: { warn() {} },
    ...(opts.undo ? { undo: { hold: async (h) => (log.holds.push(h), { holdId: 'h1', secondsLeft: 10, seconds: 10 }) } } : {}),
  };
  const s = rq.createRequests(deps);
  return { s, db, log, deps, get: (p) => db.data.get(p), mail: () => [...db.data.entries()].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => v) };
}
const auth = (uid) => ({ uid, token: { email_verified: true } });
const rejects = (p, reason) => assert.rejects(p, (e) => e instanceof rq.RequestError && e.reason === reason);
const ADMIN = { admin: { uid: 'admin', admin: true, powers: [] } };

// ---------- pure helpers ----------

test('makeUpPeriod: the cohort week Monday to Monday in the home zone; intensive: the same home date', () => {
  const p = rq.makeUpPeriod(A_S1 + 2 * WEEK, HOME);
  assert.equal(p.from, FIRST_WEEK + 2 * WEEK);
  assert.equal(p.to, FIRST_WEEK + 3 * WEEK);
  const i = rq.makeUpPeriod(A_S1, HOME, 'intensive');
  assert.equal(i.to - i.from, DAY);
});

test('switchMapping (LOGIC 5.5): m > n gives not held numbers; m < n gives sessions already counted', () => {
  const old = Object.values(sessions('gA', A_S1)).map((s, i) => ({ id: `a${i}`, ...s, startsAt: s.startsAt.getTime() }));
  const later = Object.values(sessions('gX', A_S1 + 2 * WEEK, () => 'Scheduled')).map((s, i) => ({ id: `x${i}`, ...s, startsAt: s.startsAt.getTime() }));
  const m1 = rq.switchMapping({ oldSessions: old, newSessions: later, oldGroupId: 'gA', newGroupId: 'gX', now: NOW, sessionCount: 6 });
  assert.equal(m1.n, 3);
  assert.equal(m1.m, 1);
  assert.deepEqual(m1.alreadyCounted, [1, 2]);
  assert.equal(m1.heldForYou, 6);
  const behind = Object.values(sessions('gY', A_S1 - 2 * WEEK, (k) => (k <= 4 ? 'Held' : 'Scheduled'))).map((s, i) => ({ id: `y${i}`, ...s, startsAt: s.startsAt.getTime() }));
  const m2 = rq.switchMapping({ oldSessions: old, newSessions: behind, oldGroupId: 'gA', newGroupId: 'gY', now: NOW, sessionCount: 6 });
  assert.equal(m2.m, 5);
  assert.deepEqual(m2.notHeldForThem, [3, 4]);
  assert.equal(m2.heldForYou, 4);
});

test('normMode: the stored spellings, and unknown reads as Ask me first', () => {
  assert.equal(rq.normMode('AskFirst'), 'ask');
  assert.equal(rq.normMode('Automatic'), 'automatic');
  assert.equal(rq.normMode('Off'), 'off');
  assert.equal(rq.normMode('banana'), null);
  assert.equal(rq.modeOf({ settings: { automations: { 'auto.switchWithSpace': 'Off' } } }, null, 'auto.switchWithSpace'), 'off');
});

// ---------- one-week switch ----------

test('view: a participant sees their next session in their zone, the week hosts with seats, and the switch targets', async () => {
  const { s } = make();
  const v = await s.view({ uid: 'alice', cohortId: 'c1' });
  assert.equal(v.state, 'participant');
  assert.equal(v.next.number, 3);
  assert.equal(v.next.when, formatDateTime(A_S1 + 2 * WEEK, HOME));
  // B and C both meet session 3 that week; C is full of members but visitors never use a seat (R1)
  assert.deepEqual(v.week.hosts.map((h) => h.groupName), ['Group B', 'Group C']);
  assert.ok(v.week.hosts.every((h) => h.seatsFree === 2 && / IST$/.test(h.when)));
  assert.deepEqual(v.targets.map((t) => [t.groupName, t.full]), [['Group B', false], ['Group C', true]]);
  assert.deepEqual(v.tracks, []); // no track allows changes in by default
});

test('bookWeek (E39): visit, visitor seat, away from own instance, emails to the visitor and both facilitators, calendar after commit', async () => {
  const { s, get, log, mail } = make();
  const r = await s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  assert.equal(r.state, 'booked');
  const req = get(`requests/${r.requestId}`);
  assert.equal(req.kind, 'switchWeek');
  assert.equal(req.status, 'Booked');
  assert.equal(req.payload.away, true);
  assert.deepEqual(get('sessions/gB-s3').visitorUids, ['alice']);
  assert.deepEqual(get('visits/gA-s3_alice'), { ...get('visits/gA-s3_alice'), hostSessionId: 'gB-s3', state: 'Booked' });
  const m = mail();
  assert.deepEqual(m.map((x) => [x.templateKey, x.toPersonId]).sort(), [['switchWeekBooked', 'alice'], ['switchWeekFacilitators', 'fa'], ['switchWeekFacilitators', 'fb']]);
  assert.ok(m.every((x) => x.zoneUsed === HOME));
  assert.deepEqual(log.calls.map((c) => c[1]), ['addInstanceGuest', 'removeInstanceGuest']);
  assert.equal(log.events[0].type, 'switch.week');
});

test('bookWeek guards: own group, a second booking for the same session, a full host (G-V1 to G-V3)', async () => {
  const { s } = make({ more: { 'members/c1_v1': participant('v1', 'gC'), 'members/c1_v2': participant('v2', 'gC') } });
  await rejects(s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gA-s3' }), 'visit-V1');
  await s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  await rejects(s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gC-s3' }), 'visit-V3');
  // two visitors fill session 3 of Group B; the next person is told it just filled (case 67)
  await s.bookWeek({ uid: 'ann', cohortId: 'c1', hostSessionId: 'gB-s3' });
  const { s: s2 } = make({ more: { 'sessions/gB-s3': { ...sessions('gB', B_S1)['sessions/gB-s3'], visitorUids: ['x', 'y'] } } });
  await rejects(s2.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' }), 'host-full');
});

test('bookWeek: after the own session started only a judged miss may be made up (G-V4), and Off refuses', async () => {
  const late = NOW + DAY + 8 * HOUR; // Tuesday week 3, 8:00 pm IST: Group A started at 7:00 pm
  const { s } = make({}, { now: late });
  await rejects(s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' }), 'visit-V4');
  const { s: s2, get } = make({ more: { 'marks/c1_alice_3': { value: 'Missed', final: false, finalAt: new Date(late + 3 * DAY) } } }, { now: late });
  const r = await s2.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  assert.equal(get(`requests/${r.requestId}`).payload.away, false);
  const { s: s3 } = make({ cohort: { settings: { automations: { 'auto.switchOneWeek': 'Off' } } } });
  await rejects(s3.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' }), 'switching-off');
});

test('cancelWeek: held for undo when T16 is wired; the executor cancels and frees the seat', async () => {
  const { s, get, log } = make({}, { undo: true });
  const { requestId } = await s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  const h = await s.cancelWeek({ uid: 'alice', requestId });
  assert.equal(h.state, 'held');
  assert.equal(log.holds[0].kind, 'request.cancelSwitch');
  assert.equal(get(`requests/${requestId}`).status, 'Booked');
  const done = await s.executors['request.cancelSwitch']({ payload: log.holds[0].payload, actor: { uid: 'alice', role: 'participant' } });
  assert.equal(done.state, 'cancelled');
  assert.equal(get(`requests/${requestId}`).status, 'Cancelled');
  assert.deepEqual(get('sessions/gB-s3').visitorUids, []);
  assert.equal(get('visits/gA-s3_alice').state, 'Cancelled');
  // a second run of the same hold does nothing (stale version)
  assert.equal((await s.executors['request.cancelSwitch']({ payload: log.holds[0].payload, actor: {} })).state, 'unchanged');
});

test('onHostGone: a host not held lapses the visit with a notice; onHostFinal marks it Done', async () => {
  const { s, db, get, mail } = make();
  const a = await s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  db.data.set('sessions/gB-s3', { ...get('sessions/gB-s3'), status: 'NotHeld' });
  assert.equal((await s.onHostGone({ hostSessionId: 'gB-s3' })).changed, 1);
  assert.equal(get(`requests/${a.requestId}`).status, 'Lapsed');
  assert.ok(mail().some((m) => m.templateKey === 'switchWeekLapsed'));
  const t = make();
  const b = await t.s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  await t.s.onHostFinal({ hostSessionId: 'gB-s3' });
  assert.equal(t.get(`requests/${b.requestId}`).status, 'Done');
});

// ---------- permanent switch ----------

test('askSwitch with space (B4 Automatic): approved at once, seat moved, emails, calendar swap from the next session, Effective timer', async () => {
  const { s, get, log, mail } = make();
  await rejects(s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gB', reason: 'Tuesdays clash with work' }), 'preview-first');
  const p = await s.preview({ uid: 'alice', cohortId: 'c1', toGroupId: 'gB' });
  assert.equal(p.fromSessionNumber, 3);
  assert.deepEqual(p.notHeldForThem, []);
  const r = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gB', reason: 'Tuesdays clash with work', previewShown: true });
  assert.equal(r.state, 'approved');
  assert.equal(get(`requests/${r.requestId}`).status, 'Approved');
  // M2: at Approved the seat is held, the person stays in the old group until the new group's next session
  assert.deepEqual(get('groups/gA').memberUids, ['alice', 'ann'].filter((u) => get('groups/gA').memberUids.includes(u)));
  assert.ok(get('groups/gA').memberUids.includes('alice'));
  assert.deepEqual(get('groups/gB').incomingUids, ['alice']);
  assert.equal(get('members/c1_alice').groupId, 'gA');
  assert.deepEqual(mail().map((m) => m.templateKey).sort(), ['switchDone', 'switchFacilitators', 'switchFacilitators']);
  const done = mail().find((m) => m.templateKey === 'switchDone').data;
  assert.deepEqual([done.facilitators, done.firstStartAt, done.groupName], [['Rahul'], B_S1 + 2 * WEEK, 'Group B']);
  assert.deepEqual(log.calls.map((c) => c[1]), ['removeSeriesGuest', 'addSeriesGuest', 'move']);
  const job = log.jobs.find((j) => j.data.job === 'switchEffective');
  assert.equal(job.runAt.getTime(), B_S1 + 2 * WEEK);
  assert.equal((await s.onTimer(job.data)).done, true);
  assert.equal(get(`requests/${r.requestId}`).status, 'Effective');
  // M2: the swap happens at Effective
  assert.deepEqual(get('groups/gA').memberUids, ['ann']);
  assert.deepEqual(get('groups/gB').memberUids, ['bob', 'alice']);
  assert.deepEqual(get('groups/gB').incomingUids, []);
  assert.equal(get('members/c1_alice').groupId, 'gB');
  assert.equal(toMs(get('members/c1_alice').groupJoinedAt), B_S1 + 2 * WEEK);
  assert.equal((await s.onTimer(job.data)).why, 'stale'); // a fired timer never acts twice
});

test('askSwitch into a full group: the team will look at it (never a flat no), one Needs you item, age timer', async () => {
  const { s, get, log, mail } = make();
  const r = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Thursdays suit me', previewShown: true });
  assert.equal(r.state, 'waiting');
  assert.equal(get(`requests/${r.requestId}`).status, 'WaitingForTeam');
  const a = get(`approvals/switchNeedsLook_${r.requestId}`);
  assert.equal(a.state, 'Waiting');
  assert.equal(a.payload.full, true);
  assert.deepEqual(mail().map((m) => m.templateKey), ['switchAsked']);
  assert.equal(log.jobs[0].data.job, 'requestAge');
  assert.equal(log.jobs[0].runAt.getTime(), NOW + 2 * DAY);
  await rejects(s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gB', reason: 'or this one', previewShown: true }), 'already-asked');
  await s.onTimer(log.jobs[0].data);
  assert.equal(get(`approvals/switchNeedsLook_${r.requestId}`).flagged, true);
});

test('decide: groups + approve, first decision wins, groupMax + 1 only with the warning, the person can not decide their own', async () => {
  const team = { ...ADMIN, op: { uid: 'op', admin: false, powers: ['groups'] }, fc: { uid: 'fc', admin: false, powers: ['groups', 'approve'] } };
  const { s, get } = make({}, { team });
  const r = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Thursdays suit me', previewShown: true });
  const v = get(`requests/${r.requestId}`).version;
  await rejects(s.decide({ auth: auth('op'), requestId: r.requestId, decision: 'approve', version: v }), 'not-team');
  await rejects(s.decide({ auth: auth('fc'), requestId: r.requestId, decision: 'approve', version: v }), 'conflict'); // fc leads Group C, the group asked for
  await rejects(s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: v - 1 }), 'stale');
  await rejects(s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: v }), 'full');
  const ok = await s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: v, overCapacity: true });
  assert.equal(ok.state, 'approved');
  assert.equal(get('groups/gC').memberUids.length + get('groups/gC').incomingUids.length, 9); // the seat is held (M2)
  assert.equal(get(`approvals/switchNeedsLook_${r.requestId}`).state, 'Done');
});

test('decide decline: one short notice (R10); withdraw closes an open request and its item', async () => {
  const { s, get, mail } = make({}, { team: ADMIN });
  const r = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Thursdays suit me', previewShown: true });
  await s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'decline', version: get(`requests/${r.requestId}`).version, note: 'No seat this week' });
  assert.equal(get(`requests/${r.requestId}`).status, 'Declined');
  assert.ok(mail().some((m) => m.templateKey === 'requestDeclined' && m.toPersonId === 'alice'));
  const r2 = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Trying again later', previewShown: true });
  assert.equal((await s.withdraw({ uid: 'alice', requestId: r2.requestId })).state, 'withdrawn');
  assert.equal(get(`approvals/switchNeedsLook_${r2.requestId}`).state, 'Done');
  await rejects(s.withdraw({ uid: 'alice', requestId: r2.requestId }), 'not-open');
});

test('track change: only into a track that allows it, always the team, and the track moves on approval', async () => {
  const more = { 'groups/gG': group('Group G', ['fg'], ['g1'], { trackId: 'governance', capacity: 7 }), ...Object.fromEntries(Object.entries(sessions('gG', A_S1 + DAY)).map(([k, v]) => [k, { ...v, trackId: 'governance' }])), 'members/c1_fg': facilitator('fg', { trackId: 'governance' }) };
  const { s } = make({ more });
  await rejects(s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gG', reason: 'Policy is my field', previewShown: true, trackChange: true }), 'track-closed');
  const allow = { tracks: [{ id: 'technical', name: 'Technical AI Safety' }, { id: 'governance', name: 'AI Governance', overrides: { allowTrackChangeIn: ['governance'] } }] };
  const t = make({ more, cohort: allow }, { team: ADMIN });
  const v = await t.s.view({ uid: 'alice', cohortId: 'c1' });
  assert.deepEqual(v.tracks, [{ id: 'governance', name: 'AI Governance' }]);
  assert.deepEqual(v.trackTargets.map((x) => x.groupName), ['Group G']);
  const r = await t.s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gG', reason: 'Policy is my field', previewShown: true, trackChange: true });
  assert.equal(r.state, 'waiting');
  assert.ok(t.get(`approvals/trackChange_${r.requestId}`));
  await t.s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: t.get(`requests/${r.requestId}`).version });
  assert.equal(t.get('members/c1_alice').trackId, 'technical'); // until Effective (M2)
  await t.s.onTimer(t.log.jobs.find((j) => j.data.job === 'switchEffective').data);
  assert.equal(t.get('members/c1_alice').trackId, 'governance');
  assert.equal(t.get('members/c1_alice').groupId, 'gG');
});

test('track change (LOGIC 2.9): the TARGET track holds allowTrackChangeIn, listing the tracks people come from', async () => {
  const more = { 'groups/gG': group('Group G', ['fg'], ['g1'], { trackId: 'governance', capacity: 7 }), ...Object.fromEntries(Object.entries(sessions('gG', A_S1 + DAY)).map(([k, v]) => [k, { ...v, trackId: 'governance' }])), 'members/c1_fg': facilitator('fg', { trackId: 'governance' }) };
  const ask = (t) => t.s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gG', reason: 'Policy is my field', previewShown: true, trackChange: true });
  // on the source track it does nothing (the sim cast had it there)
  const onSource = make({ more, cohort: { tracks: [{ id: 'technical', name: 'Technical AI Safety', overrides: { allowTrackChangeIn: ['governance'] } }, { id: 'governance', name: 'AI Governance' }] } });
  await rejects(ask(onSource), 'track-closed');
  // on the target track, naming the source track: allowed
  const onTarget = make({ more, cohort: { tracks: [{ id: 'technical', name: 'Technical AI Safety' }, { id: 'governance', name: 'AI Governance', overrides: { allowTrackChangeIn: ['technical'] } }] } });
  assert.deepEqual((await onTarget.s.view({ uid: 'alice', cohortId: 'c1' })).tracks, [{ id: 'governance', name: 'AI Governance' }]);
  assert.equal((await ask(onTarget)).state, 'waiting');
});

// ---------- next cohort ----------

test('next cohort (E43, I36): this side approves, the receiving cohort accepts with people + approve there', async () => {
  const team = { ...ADMIN, 'op2@c2': { uid: 'op2', admin: false, powers: ['people', 'approve'] }, 'op2@c1': null };
  const { s, get, log } = make({}, { team });
  const r = await s.askNextCohort({ uid: 'alice', cohortId: 'c1', reason: 'Exams this month' });
  assert.equal(r.state, 'waiting'); // Ask me first by default
  await s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: get(`requests/${r.requestId}`).version });
  assert.equal(get(`requests/${r.requestId}`).status, 'Approved');
  assert.equal(get(`approvals/rollover_${r.requestId}`).cohortId, 'c2');
  await rejects(s.acceptRollover({ auth: auth('nobody'), requestId: r.requestId, version: get(`requests/${r.requestId}`).version }), 'not-team');
  await s.acceptRollover({ auth: auth('op2'), requestId: r.requestId, version: get(`requests/${r.requestId}`).version });
  assert.equal(get(`requests/${r.requestId}`).status, 'Effective');
  assert.equal(get('members/c1_alice').status, 'MovedToNext');
  assert.deepEqual(get('groups/gA').memberUids, ['ann']);
  assert.equal(get('rollovers/c2_alice').fromCohortId, 'c1');
  assert.ok(log.calls.some((c) => c[1] === 'removeSeriesGuest'));
});

// ---------- moves ----------

test('moveOptions: only times passing G-M1 to G-M5, with how many can come, in the facilitator zone', async () => {
  const { s } = make();
  const o = await s.moveOptions({ auth: auth('fa'), sessionId: 'gA-s3', date: '2030-03-20' });
  assert.equal(o.number, 3);
  assert.ok(o.times.length > 0);
  for (const t of o.times) assert.ok(new Date(t.startAt).getUTCMinutes() % 30 === 0 && / IST$/.test(t.when));
  assert.ok(o.times.some((t) => t.allFree));
  await rejects(s.moveOptions({ auth: auth('bob'), sessionId: 'gA-s3' }), 'not-team');
});

test('moveSession all free (E31): version + 1, check-in deadline follows, calendar move, a visit still inside its make-up week is kept (5.8)', async () => {
  const { s, get, log } = make();
  const b = await s.bookWeek({ uid: 'bob', cohortId: 'c1', hostSessionId: 'gA-s3' });
  const to = Date.parse('2030-03-27T13:30:00Z'); // the next Wednesday, 7:00 pm IST: breaks G-M2 (session 4 is Tue 26)
  await rejects(s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: to, version: 1 }), 'move-M2');
  const wed = Date.parse('2030-03-20T13:30:00Z'); // Wed 20 Mar, 7:00 pm IST
  const r = await s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: wed, version: 1 });
  assert.equal(r.state, 'moved');
  const ses = get('sessions/gA-s3');
  assert.equal(toMs(ses.startsAt), wed);
  assert.equal(ses.version, 2);
  assert.equal(toMs(ses.movedFrom), A_S1 + 2 * WEEK);
  assert.equal(toMs(ses.checkInDeadlineAt), wed + 30 * HOUR);
  assert.ok(log.calls.some((c) => c[1] === 'moveInstance' && c[2].version === 2));
  // Bob's visit is still inside his make-up week: kept
  assert.equal(get(`requests/${b.requestId}`).status, 'Booked');
  await rejects(s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: wed + HOUR, version: 1 }), 'stale');
});

test('moveSession clash checks: notice (G-M1), facilitator overlap in another group (G-M3), half hours (G-M5), inside the cohort (G-M4)', async () => {
  const more = { 'groups/gB': group('Group B', ['fb', 'fa'], ['bob'], { schedule: { weekday: 2, startLocal: '20:00', tz: HOME, durationMin: 120 } }) };
  const { s } = make({ more });
  await rejects(s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: NOW + HOUR, version: 1 }), 'move-M1');
  await rejects(s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: B_S1 + 2 * WEEK - 30 * MIN, version: 1 }), 'move-M3');
  await rejects(s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: Date.parse('2030-03-21T13:45:00Z'), version: 1 }), 'move-M5');
  const { s: s2 } = make({ cohort: { firstWeekStart: new Date(FIRST_WEEK + 10 * WEEK) } });
  await rejects(s2.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: Date.parse('2030-03-20T13:30:00Z'), version: 1 }), 'move-M4');
});

test('a time not everyone can make becomes a move request (E31b); the team approves with sessions + approve and the excused get a make-up offer', async () => {
  const more = { 'members/c1_ann': participant('ann', 'gA', { availability: slotsFor('tue', 18, 23) }) };
  const { s, get, mail } = make({ more }, { team: ADMIN });
  const wed = Date.parse('2030-03-20T13:30:00Z');
  const r = await s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: wed, version: 1 });
  assert.equal(r.state, 'waiting');
  assert.equal(r.notFree, 1);
  // sim S1: a move with no reason wrote reason: undefined, which Firestore refuses; the field is left out
  assert.ok(!Object.hasOwn(get(`requests/${r.requestId}`), 'reason'), 'reason: undefined written');
  const a = get(`approvals/moveRequest_${r.requestId}`);
  assert.deepEqual(a.payload.notFree, ['ann']);
  assert.equal(toMs(get('sessions/gA-s3').startsAt), A_S1 + 2 * WEEK); // nothing moved yet
  await s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: get(`requests/${r.requestId}`).version });
  assert.equal(toMs(get('sessions/gA-s3').startsAt), wed);
  assert.deepEqual(get(`requests/${r.requestId}`).payload.excused, ['ann']);
  assert.ok(mail().some((m) => m.templateKey === 'makeUpOffer' && m.toPersonId === 'ann'));
});

test('moveSession: the weekly email already went, so the group gets "time changed" (G-M8); held for undo when wired', async () => {
  const sun = A_S1 + 2 * WEEK - 30 * HOUR; // Monday 2:00 pm IST, after the weekly email (Sunday 6:00 pm IST)
  const { s, get, mail } = make({}, { now: sun });
  await s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: Date.parse('2030-03-20T13:30:00Z'), version: 1 });
  assert.deepEqual(mail().filter((m) => m.templateKey === 'sessionTimeChanged').map((m) => m.toPersonId).sort(), ['alice', 'ann', 'fa']);
  const u = make({}, { undo: true });
  const h = await u.s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: Date.parse('2030-03-20T13:30:00Z'), version: 1 });
  assert.equal(h.state, 'held');
  assert.equal(u.log.holds[0].kind, 'session.move');
  assert.equal(get('sessions/gA-s3').version, 2);
  assert.equal(u.get('sessions/gA-s3').version, 1);
  assert.equal((await u.s.executors['session.move']({ payload: u.log.holds[0].payload, actor: { uid: 'fa', role: 'facilitator' } })).state, 'moved');
});

// ---------- substitutes ----------

test('substitute with a co-facilitator: "Can you lead alone?" first; yes closes it with no substitute', async () => {
  const more = { 'groups/gA': group('Group A', ['fa', 'lead2'], ['alice', 'ann']) };
  const { s, get, mail } = make({ more });
  const r = await s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4', 'gA-s5'] });
  assert.equal(r.stage, 'askCo');
  assert.deepEqual(mail().map((m) => [m.templateKey, m.toPersonId]), [['substituteCoAsk', 'lead2']]);
  assert.equal((await s.coAnswer({ uid: 'lead2', requestId: r.requestId, yes: true })).state, 'covered');
  assert.equal(get(`requests/${r.requestId}`).status, 'Covered');
});

test('substitute from the pool (E44, E45, R13): pool first, never a past facilitator, accept adds cover and co-host, who leads email', async () => {
  const { s, get, log, mail } = make();
  await rejects(s.askSubstitute({ auth: auth('alice'), sessionIds: ['gA-s4'] }), 'not-yours');
  await rejects(s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s1'] }), 'started');
  const r = await s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4', 'gA-s5'] });
  assert.equal(r.stage, 'askPool');
  const req = get(`requests/${r.requestId}`);
  assert.equal(req.payload.candidates[0], 'fp');
  assert.ok(!req.payload.candidates.includes('fold'));
  assert.ok(!req.payload.candidates.includes('fa'));
  assert.ok(mail().filter((m) => m.templateKey === 'substituteAsk').every((m) => m.toPersonId !== 'fold'));
  await rejects(s.acceptSubstitute({ uid: 'fold', requestId: r.requestId, sessionId: 'gA-s4' }), 'not-asked');
  assert.equal((await s.acceptSubstitute({ uid: 'fp', requestId: r.requestId, sessionId: 'gA-s4' })).state, 'partlyCovered');
  assert.deepEqual(get('sessions/gA-s4').substituteUids, ['fp']);
  await rejects(s.acceptSubstitute({ uid: 'fc', requestId: r.requestId, sessionId: 'gA-s4' }), 'taken');
  assert.equal((await s.acceptSubstitute({ uid: 'fc', requestId: r.requestId, sessionId: 'gA-s5' })).state, 'covered');
  assert.equal(get(`requests/${r.requestId}`).status, 'Covered');
  assert.deepEqual(mail().filter((m) => m.templateKey === 'substituteLeads').map((m) => m.toPersonId).sort(), ['alice', 'alice', 'ann', 'ann']);
  assert.ok(log.calls.some((c) => c[1] === 'addCohost' && c[2].uid === 'fp'));
  // flag and expiry timers were set (E76: sub.flagHours before each session)
  assert.deepEqual(log.jobs.filter((j) => j.data.job === 'subFlag').map((j) => j.runAt.getTime()), [A_S1 + 3 * WEEK - DAY, A_S1 + 4 * WEEK - DAY]);
});

test('substitute: an uncovered session is flagged for the team 24 hours before; cancel frees the cover', async () => {
  const { s, get, log } = make();
  const r = await s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4'] });
  const flag = log.jobs.find((j) => j.data.job === 'subFlag');
  assert.equal((await s.onTimer(flag.data)).done, true);
  assert.equal(get(`requests/${r.requestId}`).status, 'Flagged');
  assert.equal(get(`approvals/noSubstitute_${r.requestId}`).payload.why, 'noSubstitute');
  const t = make();
  const r2 = await t.s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4'] });
  await t.s.acceptSubstitute({ uid: 'fp', requestId: r2.requestId, sessionId: 'gA-s4' });
  await rejects(t.s.cancelSubstitute({ uid: 'fp', requestId: r2.requestId }), 'no-request');
  // Covered can not be cancelled by the table; an Open one can
  const r3 = await t.s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s5'] });
  assert.equal((await t.s.cancelSubstitute({ uid: 'fa', requestId: r3.requestId })).state, 'cancelled');
});

test('the team assigns a substitute who then confirms; a move that clashes with the substitute reopens the cover (G-M7)', async () => {
  const team = { ...ADMIN };
  const more = { 'groups/gA': group('Group A', ['fa'], ['alice', 'ann']), 'members/c1_fp': facilitator('fp', { status: 'Pool', availability: slotsFor('tue', 18, 23) }) };
  const { s, get } = make({ more }, { team });
  const r = await s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4'] });
  await s.assignSubstitute({ auth: auth('admin'), requestId: r.requestId, sessionId: 'gA-s4', facilitatorUid: 'lead2' });
  await s.acceptSubstitute({ uid: 'fp', requestId: r.requestId, sessionId: 'gA-s4' });
  assert.equal(get(`requests/${r.requestId}`).status, 'Covered');
  // move session 4 to Wednesday: fp is free only on Tuesdays, so the cover is lost and the request reopens
  await s.moveSession({ auth: auth('admin'), sessionId: 'gA-s4', startAt: Date.parse('2030-03-27T13:30:00Z'), version: 1, confirmNotFree: true });
  const after = get(`requests/${r.requestId}`);
  assert.equal(after.status, 'Open');
  assert.equal(after.payload.instances['gA-s4'].status, 'Uncovered');
  assert.deepEqual(get('sessions/gA-s4').substituteUids, []);
});

test('facilitator view: their groups with sessions to come, and asks waiting for them', async () => {
  const { s } = make();
  await s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4'] });
  const v = await s.view({ uid: 'fp', cohortId: 'c1' });
  assert.equal(v.state, 'facilitator');
  assert.equal(v.asks.length, 1);
  assert.equal(v.asks[0].sessions[0].number, 4);
  const f = await s.view({ uid: 'fa', cohortId: 'c1' });
  assert.deepEqual(f.groups[0].sessions.map((x) => x.number), [3, 4, 5, 6]);
  assert.equal(f.requests[0].canCancelSub, true);
});

test('callables: signed in with a verified email, ids checked', async () => {
  const { s } = make();
  await rejects(s.callables.requestsView({ data: { cohortId: 'c1' } }), 'sign-in');
  await rejects(s.callables.requestsView({ auth: { uid: 'alice', token: {} }, data: { cohortId: 'c1' } }), 'verify-email');
  await rejects(s.callables.bookWeekSwitch({ auth: auth('alice'), data: { cohortId: 'c1', hostSessionId: '../x' } }), 'no-host');
  assert.equal((await s.callables.requestsView({ auth: auth('alice'), data: { cohortId: 'c1' } })).state, 'participant');
});

test('dry run: an automatic one-week switch plans its writes and writes nothing', async () => {
  const { s, get, mail } = make({ cohort: { dryRun: { 'auto.switchOneWeek': true } } });
  const r = await s.bookWeek({ uid: 'alice', cohortId: 'c1', hostSessionId: 'gB-s3' });
  assert.equal(r.state, 'dryRun');
  assert.ok(r.plan.some((p) => p.path === 'sessions/gB-s3'));
  assert.equal(get('sessions/gB-s3').visitorUids, undefined);
  assert.equal(mail().length, 0);
});

// ---------- W7 fixes (REVIEW-CODE-2 H1, H3, H5, M1, L3, L4; INTEGRATION-ALL C16, C20) ----------

test('H1: no testMode field means test mode ON; emails carry facts (memberName, instants), never uids or text', async () => {
  const { s, get, mail } = make();
  assert.equal(get('cohorts/c1').testMode, undefined);
  await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gB', reason: 'Tuesdays clash with work', previewShown: true });
  assert.ok(mail().length > 0 && mail().every((m) => m.testMode === true));
  const fac = mail().find((m) => m.templateKey === 'switchFacilitators').data;
  assert.equal(fac.memberName, ''); // no name and no email on the record: never the uid, never "A member" (the mail builder refuses an empty name)
  assert.ok(!('member_uid' in fac) && !JSON.stringify(fac).includes('alice'));
  assert.equal(typeof fac.startAt, 'number');
  assert.equal(mail()[0].data.cohortName, 'Cohort Test');
});

test('H3: an approved move writes the excused on the instance (T24 judge gives them NotHeldForThem)', async () => {
  const more = { 'members/c1_ann': participant('ann', 'gA', { availability: slotsFor('tue', 18, 23) }) };
  const { s, get } = make({ more }, { team: ADMIN });
  const r = await s.moveSession({ auth: auth('fa'), sessionId: 'gA-s3', startAt: Date.parse('2030-03-20T13:30:00Z'), version: 1 });
  await s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: get(`requests/${r.requestId}`).version });
  assert.deepEqual(get('sessions/gA-s3').excusedUids, ['ann']);
});

test('H5: the default team check needs 2-step and an open cohort (team.js), and says which', async () => {
  const more = { 'staff/op': { role: 'operator', powers: { c1: ['groups', 'approve'] } } };
  const m = make({ more });
  const s = rq.createRequests({ ...m.deps, actorFor: undefined });
  const r = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Thursdays suit me', previewShown: true });
  const v = m.get(`requests/${r.requestId}`).version;
  await rejects(s.decide({ auth: auth('op'), requestId: r.requestId, decision: 'decline', version: v }), 'two-step');
  const two = { uid: 'op', token: { email_verified: true, firebase: { sign_in_second_factor: 'phone' } } };
  m.db.data.set('cohorts/c1', { ...m.get('cohorts/c1'), accessEndsAt: new Date(NOW - 1) });
  await rejects(s.decide({ auth: two, requestId: r.requestId, decision: 'decline', version: v }), 'access-ended');
  m.db.data.set('cohorts/c1', { ...m.get('cohorts/c1'), accessEndsAt: new Date(NOW + WEEK) });
  assert.equal((await s.decide({ auth: two, requestId: r.requestId, decision: 'decline', version: v })).state, 'declined');
});

test('M1: approving a switch into a group one leads is a conflict, even when the group is picked at decision time', async () => {
  const team = { ...ADMIN, fb: { uid: 'fb', admin: false, powers: ['groups', 'approve'] } };
  const { s, get } = make({}, { team });
  const r = await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Thursdays suit me', previewShown: true });
  const v = get(`requests/${r.requestId}`).version;
  await rejects(s.decide({ auth: auth('fb'), requestId: r.requestId, decision: 'approve', version: v, groupId: 'gB' }), 'conflict');
  assert.equal(get(`requests/${r.requestId}`).status, 'WaitingForTeam');
});

test('L3 and L4: a substitute added in Ask me first logs needsYou.add; a cancel takes the substitute off the call and tells them', async () => {
  const cohort = { settings: { automations: { 'auto.substituteAdded': 'AskFirst' } } };
  const { s, log, mail } = make({ cohort });
  const r = await s.askSubstitute({ auth: auth('fa'), sessionIds: ['gA-s4', 'gA-s5'] });
  await s.acceptSubstitute({ uid: 'fp', requestId: r.requestId, sessionId: 'gA-s4' });
  assert.ok(log.events.some((e) => e.type === 'needsYou.add' && e.after?.kind === 'substituteAdded'));
  assert.equal((await s.cancelSubstitute({ uid: 'fa', requestId: r.requestId })).state, 'cancelled');
  assert.ok(log.calls.some((c) => c[1] === 'removeInstanceGuest' && c[2].uid === 'fp' && c[2].sessionId === 'gA-s4'));
  assert.ok(log.calls.some((c) => c[1] === 'removeCohost' && c[2].uid === 'fp'));
  const lost = mail().find((m) => m.templateKey === 'substituteLost' && m.toPersonId === 'fp');
  assert.deepEqual([lost.data.number, lost.data.groupName], [4, 'Group A']);
});

test('jobSpecs: every timer in the T04 shape', async () => {
  const { s, log } = make();
  await s.askSwitch({ uid: 'alice', cohortId: 'c1', toGroupId: 'gC', reason: 'Thursdays suit me', previewShown: true });
  assert.deepEqual(Object.keys(s.jobSpecs).sort(), Object.values(rq.JOBS).sort());
  assert.equal((await s.jobSpecs.requestAge.run({ data: log.jobs[0].data })).done, true);
});

test('newSessionDate (R5): the lead, within notHeld.newDateDays, picks a checked time; a new instance, emails, calendar, timers', async () => {
  const base = sessions('gA', A_S1)['sessions/gA-s3'];
  const more = { 'sessions/gA-s3': { ...base, status: 'NotHeld' }, 'checkins/gA-s3': { notHeldSince: NOW - HOUR } };
  const armed = [];
  const m = make({ more });
  const s = rq.createRequests({ ...m.deps, onSessionChanged: async (x) => armed.push(x) });
  const wed = Date.parse('2030-03-20T13:30:00Z');
  await rejects(s.newSessionDate({ auth: auth('alice'), sessionId: 'gA-s3', startAt: wed }), 'not-team');
  await rejects(s.newSessionDate({ auth: auth('fa'), sessionId: 'gA-s3', startAt: NOW + HOUR }), 'move-M1');
  await rejects(s.newSessionDate({ auth: auth('fa'), sessionId: 'gA-s4', startAt: wed }), 'not-not-held');
  const r = await s.newSessionDate({ auth: auth('fa'), sessionId: 'gA-s3', startAt: wed });
  assert.equal(r.state, 'dated');
  const n = m.get(`sessions/${r.sessionId}`);
  assert.deepEqual([n.status, n.number, toMs(n.startsAt), n.newDateFor], ['Scheduled', 3, wed, 'gA-s3']);
  assert.equal(m.get('sessions/gA-s3').newDateSessionId, r.sessionId);
  const rows = m.mail().filter((x) => x.templateKey === 'sessionNewDate');
  assert.deepEqual(rows.map((x) => x.toPersonId).sort(), ['alice', 'ann', 'fa']);
  assert.ok(rows.every((x) => x.testMode === true && x.data.newDate === true && x.data.startAt === wed));
  assert.ok(m.log.calls.some((c) => c[1] === 'addSession' && c[2].sessionId === r.sessionId));
  assert.deepEqual(armed, [{ sessionId: r.sessionId, version: 1 }]);
  assert.ok(m.log.events.some((e) => e.type === 'session.newDate'));
  // after notHeld.newDateDays only the team may set it
  const late = make({ more }, { now: NOW + 30 * DAY });
  await rejects(late.s.newSessionDate({ auth: auth('fa'), sessionId: 'gA-s3', startAt: wed }), 'not-team');
});

test('C6: the next cohort target is the one asked for unless an admin picks another, and it must exist', async () => {
  const team = { ...ADMIN, gk: { uid: 'gk', admin: false, powers: ['groups', 'approve'] } };
  const { s, get } = make({ more: { 'cohorts/c9': { name: 'Old', status: 'Closed' } } }, { team });
  const r = await s.askNextCohort({ uid: 'alice', cohortId: 'c1', reason: 'Exams this month' });
  const v = get(`requests/${r.requestId}`).version;
  await rejects(s.decide({ auth: auth('gk'), requestId: r.requestId, decision: 'approve', version: v, toCohortId: 'c9' }), 'not-team');
  await rejects(s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: v, toCohortId: 'c9' }), 'no-next-cohort');
  await rejects(s.decide({ auth: auth('admin'), requestId: r.requestId, decision: 'approve', version: v, toCohortId: 'nowhere' }), 'no-next-cohort');
  assert.equal((await s.decide({ auth: auth('gk'), requestId: r.requestId, decision: 'approve', version: v })).state, 'approved');
});
