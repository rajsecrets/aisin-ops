// node --test test/cohort-groups.test.js   Times and groups on the server (src/cohort/groups.js, task G7), offline: a
// small in-memory Firestore with transactions and queries, the real undo service (T16) on it with a fake scheduler,
// a fake job runner, fake Not placed (T19) and calendar (T20) services, and events checked by T02's buildEvent.
// No emulator, no network.
//
// shared/ reaches the functions through tools/bundle-shared.mjs. Until the coordinator runs it, the copy in
// firebase/functions/shared/ has no logic/, settings.js or time.js, so this file points those imports at the repo's
// shared/ when the copy is missing (a resolve hook; once the copy exists the hook changes nothing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const FN_SHARED = pathToFileURL(join(HERE, '..', 'shared') + '/').href;
const REPO_SHARED = pathToFileURL(join(HERE, '..', '..', '..', 'shared') + '/').href;
const hook = `
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const FROM = ${JSON.stringify(FN_SHARED)};
const TO = ${JSON.stringify(REPO_SHARED)};
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('.') || spec.startsWith('file:')) && ctx.parentURL) {
    const url = new URL(spec, ctx.parentURL).href;
    if (url.startsWith(FROM) && !existsSync(fileURLToPath(url))) return next(TO + url.slice(FROM.length), ctx);
  }
  return next(spec, ctx);
}`;
register(`data:text/javascript,${encodeURIComponent(hook)}`, import.meta.url);

const { createGroups, GroupsError, KIND, JOB, trackDocId } = await import('../src/cohort/groups.js');
const { createUndoService } = await import('../src/cohort/undo.js');
const { buildEvent } = await import('../src/cohort/events.js');
const { NotPlacedError } = await import('../src/cohort/notplaced.js');
const { getSetting } = await import('../../../shared/settings.js');

// ---------- a small Firestore ----------
const clone = (v) => structuredClone(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
function merge(a, b) {
  const out = isObj(a) ? clone(a) : {};
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : clone(v);
  return out;
}
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  let auto = 0;
  const snap = (path) => {
    const has = store.has(path);
    const d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), data: () => d };
  };
  const docRef = (path) => ({
    path,
    id: path.split('/').pop(),
    kind: 'doc',
    get: async () => snap(path),
    set: async (d, o) => write(path, d, o),
  });
  const query = (coll, filters = [], lim = Infinity) => ({
    kind: 'query',
    where: (f, op, v) => query(coll, [...filters, [f, op, v]], lim),
    limit: (n) => query(coll, filters, n),
    get: async () => run(coll, filters, lim),
  });
  const run = (coll, filters, lim) => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
      .filter((k) => filters.every(([f, op, v]) => (op === 'in' ? v.includes(store.get(k)[f]) : store.get(k)[f] === v)))
      .sort()
      .slice(0, lim)
      .map(snap);
    return { docs, size: docs.length, empty: !docs.length };
  };
  const noUndefined = (d, path) =>
    JSON.stringify(d, (k, v) => {
      if (v === undefined) throw new Error(`undefined value at ${path}.${k}`);
      return v;
    });
  const write = (path, d, o) => {
    noUndefined(d, path);
    store.set(path, o?.merge && store.has(path) ? merge(store.get(path), d) : clone(d));
  };
  const db = {
    store,
    get: (path) => (store.has(path) ? clone(store.get(path)) : undefined),
    doc: docRef,
    collection: (c) => ({ doc: (id) => docRef(`${c}/${id ?? `auto${++auto}`}`), ...query(c) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return r.kind === 'doc' ? snap(r.path) : r.get();
        },
        set: (r, d, o) => writes.push(['set', r.path, d, o]),
        update: (r, d) => writes.push(['update', r.path, d]),
        create: (r, d) => writes.push(['create', r.path, d]),
        delete: (r) => writes.push(['delete', r.path]),
      };
      const out = await fn(tx);
      for (const [op, p] of writes) if (op === 'create' && store.has(p)) throw Object.assign(new Error('already exists'), { code: 6 });
      for (const [op, p, d, o] of writes) {
        if (op === 'delete') store.delete(p);
        else if (op === 'update') write(p, d, { merge: true });
        else write(p, d, o);
      }
      return out;
    },
  };
  return db;
}

// ---------- the sample cohort (fictional) ----------
const T0 = Date.parse('2026-11-03T10:00:00Z');
const C = 'c3';
const evenings = ['tue-19:00', 'tue-19:30', 'tue-20:00', 'tue-20:30', 'tue-21:00', 'tue-21:30'];
const cohortDoc = (extra = {}) => ({
  name: 'Sample cohort',
  system: 'v2',
  homeZone: 'Asia/Kolkata',
  tracks: [
    { id: 'tech', name: 'Technical AI Safety', overrides: { facilitatorsPerGroup: 1 } },
    { id: 'gov', name: 'AI Governance' },
  ],
  sessionLengthMin: 120,
  sessionCount: 6,
  testMode: true,
  settings: { windows: { 'cohort.closeAt': '2026-10-20T06:30:00Z' }, automations: {} },
  ...extra,
});
const member = (uid, role, extra = {}) => ({
  cohortId: C,
  uid,
  role,
  trackId: 'tech',
  status: 'Confirmed',
  tz: 'Asia/Kolkata',
  availability: evenings,
  createdAt: new Date(T0 - 86400000),
  updatedAt: new Date(T0 - 86400000),
  ...extra,
});

function seed({ cohort = {}, staff = {} } = {}) {
  const s = { [`cohorts/${C}`]: cohortDoc(cohort) };
  for (let i = 1; i <= 7; i++) s[`members/${C}_p${i}`] = member(`p${i}`, 'participant');
  s[`members/${C}_p8`] = member('p8', 'participant', { availability: ['sun-07:00', 'sun-07:30'] }); // fits no group
  s[`members/${C}_f1`] = member('f1', 'facilitator');
  s[`members/${C}_f2`] = member('f2', 'facilitator', { availability: ['sun-07:00'] }); // a pool facilitator
  s[`members/${C}_g1`] = member('g1', 'participant', { trackId: 'gov' });
  for (const [uid, powers] of Object.entries(staff)) s[`staff/${uid}`] = { role: 'operator', email: `${uid}@example.org`, addedBy: 'admin', at: new Date(T0), powers: { [C]: powers } };
  return s;
}

const profiles = new Map([
  ['p1', { name: 'Diya Nair', email: 'p1@example.org' }],
  ['f1', { name: 'Kiran Rao', email: 'f1@example.org' }],
  ['admin', { name: 'Team Admin', email: 'admin@example.org', tz: 'Europe/London' }],
]);

function setup(opts = {}) {
  const db = fakeDb(seed(opts));
  let t = T0;
  const clock = { now: () => t, add: (n) => (t += n) };
  const events = [];
  const writeEvent = (_tx, input) => {
    const doc = buildEvent(input, new Date(t)); // the real T02 checks: type pattern, actor, object ref, cohortId
    events.push(doc);
    return { doc };
  };
  const tasks = [];
  const scheduler = { enqueue: async (x) => tasks.push(x), cancel: async () => {} };
  const scheduled = [];
  const jobs = { schedule: async (x) => scheduled.push(x) };
  const npCalls = [];
  const notPlaced = opts.notPlaced ?? {
    start: async (x) => (npCalls.push(['start', x]), { status: 'NotPlaced' }),
    decide: async (x) => {
      npCalls.push(['decide', x]);
      if (x.option === 'askMoreHours') throw new NotPlacedError('failed-precondition', 'nothing-waiting');
      return { option: x.option };
    },
  };
  const calCalls = [];
  const calendar = { publishSeries: async (x) => (calCalls.push(x), { calendarId: 'cal', eventId: 'ev1', meetLink: 'https://meet.example/abc', cohost: 'added' }) };
  let undo;
  const armed = [];
  const groups = createGroups({
    db,
    writeEvent,
    undo: () => undo,
    jobs,
    notPlaced,
    calendar,
    isAdmin: async (a) => a?.uid === 'admin',
    profilesOf: async () => profiles,
    now: clock.now,
    onSessionsCreated: async (ids) => armed.push(...ids),
    log: { warn() {}, info() {}, error() {} },
  });
  undo = createUndoService({ db, scheduler, writeEvent, getSetting, executors: groups.executors, now: () => new Date(clock.now()), log: { warn() {} } });
  return { db, clock, events, tasks, scheduled, npCalls, calCalls, groups, undo, armed };
}

const auth = (uid, extra = {}) => ({ uid, token: { email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...extra } });
const ADMIN = auth('admin');
const req = (a, data) => ({ auth: a, data });
const rejects = async (p, reason, code) => {
  await assert.rejects(p, (e) => {
    assert.ok(e instanceof GroupsError, `not a GroupsError: ${e?.message}`);
    assert.equal(e.reason, reason);
    if (code) assert.equal(e.code, code);
    return true;
  });
};
const groupsOf = (db, trackId = 'tech') =>
  [...db.store.entries()].filter(([k, v]) => k.startsWith('groups/') && v.trackId === trackId).map(([k, v]) => ({ id: k.slice(7), ...v }));

async function suggested(s) {
  await s.groups.callables.cohortGroupsSuggest(req(ADMIN, { cohortId: C, trackId: 'tech' }));
  return groupsOf(s.db);
}

// ---------- the board ----------

test('board: anchors as instants, people with names, me and powers, server clock', async () => {
  const s = setup();
  const b = await s.groups.callables.cohortGroupsBoard(req(ADMIN, { cohortId: C }));
  assert.equal(b.homeZone, 'Asia/Kolkata');
  assert.equal(typeof b.anchors.firstWeekStart, 'number');
  assert.ok(b.anchors.confirmDeadlineAt < T0 && b.anchors.firstWeekStart > T0);
  assert.equal(b.now, T0);
  assert.deepEqual(b.me, { uid: 'admin', name: 'Team Admin', zone: 'Europe/London', admin: true, powers: [] });
  assert.equal(b.testMode, true);
  assert.equal(b.counts.accepted, 9);
  assert.equal(b.people.find((p) => p.uid === 'p1').name, 'Diya Nair');
  assert.deepEqual(b.groups, []);
});

test('board: an operator needs groups or people; without 2-step the powers do not count', async () => {
  const s = setup({ staff: { op1: ['people'], op2: ['emails'] } });
  const b = await s.groups.callables.cohortGroupsBoard(req(auth('op1'), { cohortId: C }));
  assert.deepEqual(b.me.powers, ['people']);
  await rejects(s.groups.callables.cohortGroupsBoard(req(auth('op2'), { cohortId: C })), 'not-permitted', 'permission-denied');
  const noTwoStep = auth('op1', { firebase: { sign_in_provider: 'password' } });
  await rejects(s.groups.callables.cohortGroupsBoard(req(noTwoStep, { cohortId: C })), 'two-step');
  await rejects(s.groups.callables.cohortGroupsBoard(req({ uid: 'x', token: {} }, { cohortId: C })), 'verify-email');
  await rejects(s.groups.callables.cohortGroupsBoard(req(ADMIN, { cohortId: '../x' })), 'bad-request', 'invalid-argument');
});

// ---------- suggest (E19) ----------

test('suggest: grouping.suggestGroups fills a Suggested group, one event per group, Off refused', async () => {
  const s = setup();
  const g = await suggested(s);
  assert.equal(g.length, 1);
  assert.equal(g[0].status, 'Suggested');
  assert.equal(g[0].memberUids.length, 7);
  assert.deepEqual(g[0].facilitatorUids, ['f1']);
  assert.equal(g[0].schedule.weekday, 1); // Tuesday, 0 = Monday
  assert.ok(s.events.some((e) => e.type === 'group.suggest' && e.objectRef === `groups/${g[0].id}`));
  // again: the old Suggested group is replaced with a new id
  await suggested(s);
  const g2 = groupsOf(s.db);
  assert.equal(g2.length, 1);
  assert.notEqual(g2[0].id, g[0].id);
  const off = setup({ cohort: { settings: { windows: { 'cohort.closeAt': '2026-10-20T06:30:00Z' }, automations: { 'auto.suggestGroups': 'Off' } } } });
  await rejects(off.groups.callables.cohortGroupsSuggest(req(ADMIN, { cohortId: C, trackId: 'tech' })), 'suggest-off');
});

// ---------- save ----------

test('save: versions move, an event per changed group, a stale version is aborted', async () => {
  const s = setup();
  const [g] = await suggested(s);
  const members = g.memberUids.filter((u) => u !== 'p7');
  const r = await s.groups.callables.cohortGroupsSave(req(ADMIN, { cohortId: C, changes: [{ groupId: g.id, memberUids: members, facilitatorUids: ['f1'], version: 1 }] }));
  assert.equal(r.versions[g.id], 2);
  assert.equal(r.issues[g.id].sizeOk, true);
  assert.deepEqual(s.db.get(`groups/${g.id}`).memberUids, members);
  const ev = s.events.filter((e) => e.type === 'group.edit');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].actorRole, 'admin');
  await rejects(
    s.groups.callables.cohortGroupsSave(req(ADMIN, { cohortId: C, changes: [{ groupId: g.id, memberUids: members, facilitatorUids: ['f1'], version: 1 }] })),
    'aborted',
    'aborted',
  );
});

test('save: one track, people on the board, one group each, at most two facilitators, the groups power', async () => {
  const s = setup({ staff: { op: ['people'], p1: ['groups'] } });
  const [g] = await suggested(s);
  const ch = (memberUids, facilitatorUids = ['f1']) => req(ADMIN, { cohortId: C, changes: [{ groupId: g.id, memberUids, facilitatorUids, version: 1 }] });
  await rejects(s.groups.callables.cohortGroupsSave(ch([...g.memberUids, 'g1'])), 'other-track');
  await rejects(s.groups.callables.cohortGroupsSave(ch([...g.memberUids, 'nobody'])), 'not-on-board');
  await rejects(s.groups.callables.cohortGroupsSave(ch(g.memberUids, ['f1', 'p1'])), 'not-on-board');
  await rejects(s.groups.callables.cohortGroupsSave(ch([...g.memberUids, 'p1'])), 'bad-request'); // a repeat in the list
  await rejects(s.groups.callables.cohortGroupsSave({ ...ch(g.memberUids), auth: auth('op') }), 'not-permitted');
  // an operator who is in the group themselves: someone else decides (LOGIC 4.2 conflict)
  await rejects(s.groups.callables.cohortGroupsSave({ ...ch(g.memberUids), auth: auth('p1') }), 'conflict');
});

// ---------- publish guards (LOGIC 2.6) ----------

test('publish: needs Groups and Approve, the typed track name, and the confirm deadline passed', async () => {
  const s = setup({ staff: { op: ['groups'] } });
  await suggested(s);
  const pub = (a, extra = {}) => s.groups.callables.cohortGroupsPublish(req(a, { cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety', ...extra }));
  await rejects(pub(auth('op')), 'not-permitted-publish', 'permission-denied');
  await rejects(pub(ADMIN, { typedTrackName: 'technical' }), 'track-name');
  await rejects(s.groups.callables.cohortGroupsPublish(req(ADMIN, { cohortId: C, trackId: 'gov', typedTrackName: 'AI Governance' })), 'nothing-to-publish');

  const early = setup({ cohort: { settings: { windows: { 'cohort.closeAt': '2026-11-01T06:30:00Z' }, automations: {} } } });
  await suggested(early);
  await rejects(early.groups.callables.cohortGroupsPublish(req(ADMIN, { cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety' })), 'before-deadline');
});

test('publish: a size outside groupMin to groupMax and a clash each need their confirmation', async () => {
  const s = setup();
  const [g] = await suggested(s);
  const five = g.memberUids.slice(0, 5);
  await s.groups.save(ADMIN, { cohortId: C, changes: [{ groupId: g.id, memberUids: five, facilitatorUids: ['f1'], version: 1 }] });
  const base = { cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety' };
  await rejects(s.groups.callables.cohortGroupsPublish(req(ADMIN, base)), 'size');
  // p8 is not free on Tuesdays: a clash
  await s.groups.save(ADMIN, { cohortId: C, changes: [{ groupId: g.id, memberUids: [...g.memberUids, 'p8'], facilitatorUids: ['f1'], version: 2 }] });
  await rejects(s.groups.callables.cohortGroupsPublish(req(ADMIN, base)), 'clashes');
  const r = await s.groups.callables.cohortGroupsPublish(req(ADMIN, { ...base, clashesConfirmed: true }));
  assert.match(r.undoToken, /^u[0-9a-f]{40}$/);
});

// ---------- the held publish and Undo ----------

test('publish: held for undo.seconds; the board shows it publishing and refuses edits; Undo puts it back', async () => {
  const s = setup();
  const [g] = await suggested(s);
  const base = { cohortId: C, trackId: 'tech', typedTrackName: ' Technical AI Safety ' };
  const r = await s.groups.callables.cohortGroupsPublish(req(ADMIN, base));
  assert.equal(r.seconds, 10);
  assert.equal(s.tasks.length, 1);
  assert.equal(s.db.get(`groups/${g.id}`).status, 'Suggested'); // nothing done yet
  const b = await s.groups.board(ADMIN, { cohortId: C });
  assert.equal(b.groups[0].status, 'Published');
  assert.equal(b.groups[0].publishing, true);
  await rejects(s.groups.save(ADMIN, { cohortId: C, changes: [{ groupId: g.id, memberUids: g.memberUids, facilitatorUids: [], version: 1 }] }), 'publishing');
  await rejects(s.groups.suggest(ADMIN, { cohortId: C, trackId: 'tech' }), 'publishing');
  // pressing Publish again returns the same hold
  const again = await s.groups.callables.cohortGroupsPublish(req(ADMIN, base));
  assert.equal(again.undoToken, r.undoToken);

  const u = await s.groups.callables.cohortGroupsUndo(req(ADMIN, { cohortId: C, undoToken: r.undoToken }));
  assert.deepEqual(u, { ok: true });
  assert.equal(s.db.get(`${'groupTracks'}/${trackDocId(C, 'tech')}`).publish.status, 'cancelled');
  const b2 = await s.groups.board(ADMIN, { cohortId: C });
  assert.equal(b2.groups[0].status, 'Suggested');
  // the run after an Undo does nothing
  s.clock.add(11000);
  const ran = await s.undo.run({ holdId: r.undoToken });
  assert.equal(ran.ran, false);
  assert.equal(s.db.get(`groups/${g.id}`).status, 'Suggested');
  // a new publish is a new hold
  const r2 = await s.groups.callables.cohortGroupsPublish(req(ADMIN, base));
  assert.notEqual(r2.undoToken, r.undoToken);
});

test('publish run: groups Published with sessions, people Placed or NotPlaced, facilitators Assigned or Pool, hand offs', async () => {
  const s = setup();
  const [g] = await suggested(s);
  const r = await s.groups.callables.cohortGroupsPublish(req(ADMIN, { cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety' }));
  s.clock.add(10000);
  const ran = await s.undo.run({ holdId: r.undoToken });
  assert.equal(ran.ran, true);
  assert.deepEqual(ran.result, { published: 1, placed: 7, notPlaced: 1, assigned: 1, pool: 1, scheduled: 4 });
  const pg = s.db.get(`groups/${g.id}`);
  assert.equal(pg.status, 'Published');
  assert.equal(pg.version, 2);
  const sessions = [...s.db.store.entries()].filter(([k]) => k.startsWith('sessions/')).map(([, v]) => v);
  assert.equal(sessions.length, 6);
  // C32: every new session is handed to T24 and T25 to arm its window and check-in timers
  assert.deepEqual(s.armed.sort(), [...s.db.store.keys()].filter((k) => k.startsWith('sessions/')).map((k) => k.slice(9)).sort());
  assert.ok(sessions.every((x) => x.status === 'Scheduled' && x.version === 1 && x.durationMin === 120));
  const starts = sessions.map((x) => x.startsAt.getTime()).sort((a, b) => a - b);
  assert.equal(starts[1] - starts[0], 7 * 86400000);
  assert.equal(s.db.get(`members/${C}_p1`).status, 'Placed');
  assert.equal(s.db.get(`members/${C}_p1`).groupId, g.id);
  assert.equal(s.db.get(`members/${C}_p8`).status, 'NotPlaced');
  assert.equal(s.db.get(`members/${C}_f1`).status, 'Assigned');
  assert.equal(s.db.get(`members/${C}_f2`).status, 'Pool');
  assert.equal(s.db.get(`members/${C}_g1`).status, 'Confirmed'); // other track untouched
  const jobs = s.scheduled.map((x) => `${x.job} ${x.objectRef} ${x.version}`).sort();
  assert.deepEqual(jobs, [
    `${JOB.announce} groups/${g.id} 2`,
    `${JOB.calendar} groups/${g.id} 2`,
    `${JOB.notPlaced} members/${C}_p8 0`,
    `slackPublish groups/${g.id} 2`,
  ].sort());
  assert.ok(s.events.some((e) => e.type === 'group.publish'));
  assert.ok(s.events.some((e) => e.type === 'member.placed'));
  assert.ok(s.events.some((e) => e.type === 'groups.publishDone'));
  // too late to undo now
  const u = await s.groups.callables.cohortGroupsUndo(req(ADMIN, { cohortId: C, undoToken: r.undoToken }));
  assert.deepEqual(u, { ok: false, reason: 'too-late' });
});

test('publish run is idempotent: running the executor again changes nothing and logs nothing new', async () => {
  const s = setup();
  await suggested(s);
  const r = await s.groups.callables.cohortGroupsPublish(req(ADMIN, { cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety' }));
  s.clock.add(10000);
  await s.undo.run({ holdId: r.undoToken });
  const hold = s.db.get(`undoHolds/${r.undoToken}`);
  const before = s.events.length;
  const again = await s.groups.executePublish({ kind: KIND, payload: hold.payload });
  assert.equal(again.placed, 0);
  assert.equal(again.notPlaced, 0);
  const newTypes = s.events.slice(before).map((e) => e.type);
  assert.deepEqual(newTypes, []);
  assert.equal([...s.db.store.keys()].filter((k) => k.startsWith('sessions/')).length, 6);
});

// ---------- job specs ----------

async function published() {
  const s = setup();
  const [g] = await suggested(s);
  const r = await s.groups.callables.cohortGroupsPublish(req(ADMIN, { cohortId: C, trackId: 'tech', typedTrackName: 'Technical AI Safety' }));
  s.clock.add(10000);
  await s.undo.run({ holdId: r.undoToken });
  return { s, g: s.db.get(`groups/${g.id}`) && { id: g.id, ...s.db.get(`groups/${g.id}`) } };
}
const jobCtx = (s, objectRef, extra = {}) => ({
  objectRef,
  objectId: objectRef.split('/')[1],
  version: 2,
  cohortId: C,
  trackId: 'tech',
  cohort: s.db.get(`cohorts/${C}`),
  testMode: true,
  teamEmails: ['team@example.org'],
  dryRun: false,
  ...extra,
});

test('job groupsCalendar: T20 publishSeries with the sessions in order, guests with emails, test mode passed on', async () => {
  const { s, g } = await published();
  const out = await s.groups.jobSpecs[JOB.calendar].run(jobCtx(s, `groups/${g.id}`));
  assert.equal(out.eventId, 'ev1');
  const call = s.calCalls[0];
  assert.equal(call.sessions.length, 6);
  assert.ok(call.sessions[0].startAt < call.sessions[1].startAt);
  assert.deepEqual(call.facilitators, [{ uid: 'f1', email: 'f1@example.org', name: 'Kiran Rao' }]);
  assert.deepEqual(call.members.map((m) => m.uid), ['p1']); // only people with an email
  assert.equal(call.ctx.testMode, true);
  assert.equal(s.db.get(`groups/${g.id}`).calendar.meetLink, 'https://meet.example/abc');
  assert.equal(s.db.get(`groups/${g.id}`).version, 2); // no bump: the other jobs keep their key
  const dry = await s.groups.jobSpecs[JOB.calendar].plan(jobCtx(s, `groups/${g.id}`));
  assert.equal(dry.dryRun, true);
});

test('job groupsAnnounce: one "Your group" outbox row per member, once, marked test mode', async () => {
  const { s, g } = await published();
  const a = await s.groups.jobSpecs[JOB.announce].run(jobCtx(s, `groups/${g.id}`));
  assert.equal(a.sent, 7);
  const rows = [...s.db.store.entries()].filter(([k]) => k.startsWith('outbox/')).map(([, v]) => v);
  assert.equal(rows.length, 7);
  const p1 = rows.find((x) => x.toPersonId === 'p1');
  assert.equal(p1.templateKey, 'groupAnnounced');
  assert.equal(p1.testMode, true);
  assert.equal(p1.status, 'Queued');
  assert.deepEqual(p1.data.facilitators, ['Kiran']);
  assert.equal(p1.data.firstName, 'Diya');
  assert.equal(p1.data.groupZone, 'Asia/Kolkata');
  assert.match(p1.data.firstStartAt, /Z$/);
  const b = await s.groups.jobSpecs[JOB.announce].run(jobCtx(s, `groups/${g.id}`));
  assert.equal(b.sent, 0);
  assert.equal(b.already, 7);
});

test('job groupsNotPlaced: starts the T19 round; a person who moved on is skipped', async () => {
  const { s } = await published();
  await s.groups.jobSpecs[JOB.notPlaced].run(jobCtx(s, `members/${C}_p8`, { version: 0 }));
  assert.deepEqual(s.npCalls.at(-1), ['start', { memberId: `${C}_p8`, reason: 'publish' }]);
  const s2 = setup({ notPlaced: { start: async () => { throw new NotPlacedError('failed-precondition', 'wrong-state'); } } });
  const r = await s2.groups.jobSpecs[JOB.notPlaced].run(jobCtx(s2, `members/${C}_p8`, { version: 0 }));
  assert.deepEqual(r, { skipped: 'wrong-state' });
});

// ---------- Not placed actions ----------

test('not placed: closest after publish is the T19 placement; before publish it is a save into the suggested group', async () => {
  const { s, g } = await published();
  const r = await s.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'closest' }));
  assert.deepEqual(r, { ok: true, groupId: g.id });
  const [, call] = s.npCalls.find(([k]) => k === 'decide');
  assert.equal(call.option, 'place');
  assert.equal(call.groupId, g.id);
  assert.equal(call.memberId, `${C}_p8`);

  const pre = setup();
  const [sg] = await suggested(pre);
  await pre.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'closest', groupId: sg.id }));
  assert.ok(pre.db.get(`groups/${sg.id}`).memberUids.includes('p8'));
  assert.equal(pre.db.get(`groups/${sg.id}`).version, 2);
});

test('not placed: more hours falls back to its own ask when nothing waits; next cohort respects Off; approve needed', async () => {
  const { s } = await published();
  await s.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'moreHours' }));
  const rows = [...s.db.store.entries()].filter(([k]) => k.startsWith('outbox/moreHours'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1].testMode, true);
  await s.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'moreHours' }));
  assert.equal([...s.db.store.keys()].filter((k) => k.startsWith('outbox/moreHours')).length, 1); // once a day
  await s.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'nextCohort' }));
  assert.equal(s.npCalls.at(-1)[1].option, 'nextCohort');

  const off = setup({ cohort: { settings: { windows: { 'cohort.closeAt': '2026-10-20T06:30:00Z' }, automations: { 'auto.moveNextCohort': 'Off' } } }, staff: { op: ['groups'] } });
  await rejects(off.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'nextCohort' })), 'next-cohort-off');
  await rejects(off.groups.callables.cohortNotPlacedAction(req(auth('op'), { cohortId: C, uid: 'p8', action: 'moreHours' })), 'not-permitted-publish');
  await rejects(off.groups.callables.cohortNotPlacedAction(req(ADMIN, { cohortId: C, uid: 'p8', action: 'teleport' })), 'bad-request');
});

test('L1: a facilitator still DetailsComplete can not lead (publish moves only Confirmed to Assigned)', async () => {
  const { isFacilitator, LEADING } = await import('../src/cohort/groups.js');
  assert.equal(LEADING.includes('DetailsComplete'), false);
  assert.equal(isFacilitator({ role: 'facilitator', status: 'DetailsComplete' }), false);
  assert.equal(isFacilitator({ role: 'facilitator', status: 'Confirmed' }), true);
});
