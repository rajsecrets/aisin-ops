// node --test firebase/functions/test/cohort-admin-api.test.js   Admin server pieces (src/cohort/admin-api.js, G1),
// offline: an in-memory Firestore with transactions, a fake writeEvent, a fake job runner. No emulator, no network.
// The module imports ../../shared/ (the copy tools/bundle-shared.mjs writes into firebase/functions/shared/). So this
// test runs before that copy exists and always tests the source of truth, imports of firebase/functions/shared/ are
// sent to the repo's shared/ folder (as cohort-waitlist.test.js does).

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BUNDLE = pathToFileURL(`${ROOT}firebase/functions/shared/`).href;
const SOURCE = pathToFileURL(`${ROOT}shared/`).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL && (specifier.startsWith('.') || specifier.startsWith('/'))) {
      const url = new URL(specifier, context.parentURL).href;
      if (url.startsWith(BUNDLE)) return next(SOURCE + url.slice(BUNDLE.length), context);
    }
    return next(specifier, context);
  },
});

const M = await import('../src/cohort/admin-api.js');
const { createAdminApi, wireAdminApi, AdminApiError, approvalIdFor, subjectUid, shortName, tokenOf, fresh, snoozeDaysFor, settingChanges, recordProblems, affects, autopilotCounts } = M;

const NOW = Date.UTC(2026, 11, 1, 16, 10); // Tue 1 Dec 2026, 9:40 pm IST
const DAY = 86400000;
const clone = (v) => structuredClone(v);
const ms = (v) => (v instanceof Date ? v.getTime() : v);

// ---------- an in-memory Firestore ----------
function memDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const ver = new Map(); // path -> write count, for the transactions' optimistic check (as Firestore retries)
  const bump = (p) => ver.set(p, (ver.get(p) || 0) + 1);
  const snap = (path) => {
    const has = store.has(path), d = has ? clone(store.get(path)) : undefined;
    return { exists: has, id: path.split('/').pop(), ref: { path }, data: () => d, get: (f) => d?.[f] };
  };
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path), set: async (d, o) => { bump(path); store.set(path, clone(o?.merge ? { ...(store.get(path) || {}), ...d } : d)); } });
  const cmp = { '==': (a, b) => a === b, in: (a, b) => b.includes(a), '>=': (a, b) => ms(a) >= ms(b), '>': (a, b) => ms(a) > ms(b), '<': (a, b) => ms(a) < ms(b), '<=': (a, b) => ms(a) <= ms(b) };
  const query = (coll, filters = []) => {
    const run = () => [...store.keys()]
      .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
      .filter((k) => filters.every(([f, op, v]) => cmp[op](store.get(k)[f], v)))
      .sort()
      .map(snap);
    return {
      where: (f, op, v) => query(coll, [...filters, [f, op, v]]),
      orderBy: () => query(coll, filters),
      get: async () => { const docs = run(); return { docs, size: docs.length, empty: !docs.length }; },
      count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
    };
  };
  const merge = (a, b) => ({ ...(a || {}), ...b });
  return {
    store,
    doc: ref,
    collection: (c) => ({ ...query(c), doc: (id) => ref(`${c}/${id ?? `auto${store.size}${Math.random().toString(36).slice(2, 8)}`}`) }),
    async runTransaction(fn, attempt = 0) {
      const writes = [];
      const seen = new Map(); // path -> version read
      const tx = {
        get: async (r) => { if (writes.length) throw new Error('read after write in a transaction'); seen.set(r.path, ver.get(r.path) || 0); await null; return snap(r.path); },
        set: (r, d, o) => writes.push(['set', r.path, d, o]),
        create: (r, d) => writes.push(['create', r.path, d]),
        update: (r, d) => { if (!store.has(r.path)) throw new Error(`update of a missing doc ${r.path}`); writes.push(['update', r.path, d]); },
        delete: (r) => writes.push(['del', r.path]),
      };
      const out = await fn(tx); // a throw drops every write, as Firestore does
      // a document read here was written by another transaction since: run again (Firestore's contention retry)
      if ([...seen].some(([p, v]) => (ver.get(p) || 0) !== v)) {
        if (attempt >= 5) throw new Error('transaction contention');
        return this.runTransaction(fn, attempt + 1);
      }
      for (const [op, p, d, o] of writes) {
        bump(p);
        if (op === 'del') store.delete(p);
        else if (op === 'update' || (op === 'set' && o?.merge)) store.set(p, clone(merge(store.get(p), d)));
        else store.set(p, clone(d));
      }
      return out;
    },
    data: (p) => (store.has(p) ? clone(store.get(p)) : undefined),
  };
}

const TRACKS = [{ id: 'technical', name: 'Technical' }, { id: 'governance', name: 'Governance' }];
const op = (powers) => ({ role: 'operator', email: 'op@example.org', addedBy: 'admin1', at: new Date(NOW - 10 * DAY), powers });

function setup(seed = {}, opts = {}) {
  const db = memDb({
    'settings/org': { homeZone: 'Asia/Kolkata', connectors: { calendar: 'ok' } },
    'cohorts/cohort-2': { name: 'Cohort 2', status: 'Running', system: 'v2', format: 'weekly', tracks: clone(TRACKS), sessionCount: 8, sessionLengthMin: 120, settings: { windows: {}, automations: {} }, settingsVersion: 3, accessEndsAt: new Date(NOW + 90 * DAY) },
    'cohorts/cohort-3': { name: 'Cohort 3', status: 'Planning', system: 'v2', format: 'weekly', tracks: clone(TRACKS), sessionCount: 8, sessionLengthMin: 120 },
    'cohorts/cohort-1': { name: 'Cohort 1', status: 'Closed', system: 'v2', tracks: clone(TRACKS), accessEndsAt: new Date(NOW - DAY) },
    'staff/admin1': { role: 'admin', email: 'admin@example.org' },
    'staff/op1': op({ 'cohort-2': ['settings', 'approve', 'sessions'] }),
    'staff/op2': op({ '*': ['settings', 'automations', 'approve', 'people'] }),
    'staff/op3': op({ 'cohort-3': ['people'] }),
    ...seed,
  });
  const events = [];
  const writeEvent = (tx, e, o) => { assert.ok(o?.db, 'writeEvent gets { db }'); events.push(clone(e)); tx.set({ path: `events/e${events.length}` }, { ...e, at: new Date(NOW) }); };
  const runner = { calls: [], scheduled: [], approve: async (id, actor) => { runner.calls.push({ id, actor }); return { status: 'Done' }; }, schedule: async (j) => { runner.scheduled.push(j); return { key: 'k' }; } };
  const api = createAdminApi({ db, writeEvent, isAdmin: async (a) => a.uid === 'admin1', now: () => NOW, runner, logger: { warn() {}, error() {} }, ...opts });
  return { db, events, api, runner, call: api.callables };
}
const who = (uid, { verified = true, mfa = true } = {}) => ({ uid, token: { email_verified: verified, firebase: { sign_in_provider: 'password', ...(mfa ? { sign_in_second_factor: 'totp' } : {}) } } });
const ADMIN = who('admin1');
const refuses = async (p, reason) => {
  await assert.rejects(p, (e) => { assert.ok(e instanceof AdminApiError, e.message); assert.equal(e.reason, reason); return true; });
};

// ---------- pure parts ----------

test('ids, subjects, names, tokens and snooze days', () => {
  assert.equal(approvalIdFor('noCheckin', 'sessions/s1'), 'noCheckin_sessions_s1');
  assert.equal(approvalIdFor('removal', 'cohort-2_u1'), 'removal_cohort-2_u1');
  assert.equal(subjectUid({ subject: 'members/cohort-2_u9' }), 'u9');
  assert.equal(subjectUid({ subject: { claimId: 'c', uid: 'u4' } }), 'u4');
  assert.equal(subjectUid({ subject: 'offers/o1', payload: { uid: 'u5' } }), 'u5');
  assert.equal(shortName('  priya   sharma '), 'priya S.');
  assert.equal(shortName('Neha'), 'Neha');
  assert.equal(tokenOf({ version: 4 }), 4);
  assert.equal(tokenOf({ job: 'x', version: 4, rev: 2 }), 2);
  assert.ok(fresh({ version: 4 }, 4) && !fresh({ version: 4 }, 3) && fresh({ job: 'x', version: 7 }, 7));
  assert.equal(snoozeDaysFor({ kind: 'removal' }, {}, {}), 7);
  assert.equal(snoozeDaysFor({ kind: 'bounce' }, {}, {}), 2);
  assert.equal(snoozeDaysFor({ kind: 'bounce' }, { settings: { windows: { 'needsYou.snoozeDays': 4 } } }, {}), 4);
});

test('settingChanges: modes need automations, the rest settings; Locked, unknown, org level and bad values refused', () => {
  const before = { name: 'C', tracks: clone(TRACKS), settings: { windows: {}, automations: {} } };
  const after = { name: 'C2', tracks: [{ ...TRACKS[0], overrides: { maxMissed: 1 } }, TRACKS[1]], settings: { windows: { 'feedback.windowHours': 12 }, automations: { 'auto.digest': 'Off' } } };
  const list = settingChanges(before, after);
  const by = Object.fromEntries(list.map((c) => [`${c.trackId ?? ''}|${c.key}`, c.power]));
  assert.equal(by['|auto.digest'], 'automations');
  assert.equal(by['|feedback.windowHours'], 'settings');
  assert.equal(by['technical|maxMissed'], 'settings');
  assert.equal(by['|name'], 'settings');
  assert.throws(() => settingChanges(before, { ...before, settings: { automations: { 'auto.eligibility': 'Off' } } }), (e) => e.reason === 'locked');
  assert.throws(() => settingChanges(before, { ...before, settings: { windows: { 'no.suchKey': 1 } } }), (e) => e.reason === 'unknownKey');
  assert.throws(() => settingChanges(before, { ...before, settings: { windows: { 'feedback.windowHours': 'lots' } } }), (e) => e.reason === 'badValue');
  assert.throws(() => settingChanges(before, { ...before, settings: { windows: { 'auto.digest': 'Off' } } }), (e) => e.reason === 'badValue');
  assert.throws(() => settingChanges(before, { ...before, tracks: [{ ...TRACKS[0], overrides: { 'access.endDays': 45 } }, TRACKS[1]] }), (e) => e.reason === 'orgLevel');
  assert.throws(() => settingChanges(before, { ...before, settings: { windows: { maxMissed: 1 } } }), (e) => e.reason === 'unknownKey');
  assert.throws(() => settingChanges(before, { ...before, settings: { windows: { 'access.endDays': 10 } } }), (e) => e.reason === 'orgLevel');
});

test('recordProblems: G-T1 style checks on the whole record', () => {
  assert.deepEqual(recordProblems({ name: 'C', tracks: clone(TRACKS), sessionCount: 8 }), []);
  const p = recordProblems({ name: 'C', tracks: [{ ...TRACKS[0], overrides: { maxMissed: 8 } }], sessionCount: 8 });
  assert.ok(p.some((x) => x.trackId === 'technical' && x.key === 'maxMissed'));
  assert.ok(recordProblems({ name: '', tracks: [] }).some((x) => x.key === 'name'));
  assert.ok(recordProblems({ name: 'C', tracks: [{ ...TRACKS[0], active: false }] }).some((x) => x.key === 'tracks'));
});

test('affects and autopilotCounts', () => {
  const members = [
    { uid: 'a', role: 'participant', status: 'OnTrack', trackId: 'technical' },
    { uid: 'b', role: 'participant', status: 'AtRisk', trackId: 'technical' },
    { uid: 'c', role: 'participant', status: 'Removed', trackId: 'technical' },
    { uid: 'f', role: 'facilitator', status: 'Active', trackId: 'technical' },
  ];
  const marks = new Map([['b', [{ value: 'Missed', final: true }, { value: 'Missed', final: true }]], ['a', [{ value: 'Missed', final: true }]]]);
  assert.deepEqual({ ...affects({ tracks: [{ id: 'technical', overrides: { maxMissed: 1 } }] }, members, marks), byTrack: undefined }, { onTrack: 0, atRisk: 1, outOfReach: 1, byTrack: undefined });
  const c = autopilotCounts([{ type: 'email' }, { type: 'email.batch', after: { count: 5 } }, { type: 'checkin.save', after: { result: 'NotHeld' } }, { type: 'checkin.save', after: { result: 'Held' } }, { type: 'session.move' }]);
  assert.equal(c.emails, 6);
  assert.equal(c.held, 1);
  assert.equal(c.moved, 1);
});

// ---------- cohortSetup ----------

test('create: admin makes a Planning v2 cohort with one event; an existing id is refused', async () => {
  const { call, db, events } = setup();
  const record = { name: 'Cohort 4', format: 'weekly', tracks: clone(TRACKS), sessionCount: 8, sessionLengthMin: 120, settings: { automations: { 'auto.digest': 'AskFirst' } } };
  const r = await call.cohortSetup(ADMIN, { op: 'create', id: 'cohort-4', record });
  assert.deepEqual(r, { ok: true, id: 'cohort-4' });
  const doc = db.data('cohorts/cohort-4');
  assert.equal(doc.status, 'Planning');
  assert.equal(doc.system, 'v2');
  assert.equal(doc.createdBy, 'admin1');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'cohort.create');
  assert.equal(events[0].cohortId, 'cohort-4');
  assert.deepEqual(events[0].after.tracks, ['technical', 'governance']);
  await refuses(call.cohortSetup(ADMIN, { op: 'create', id: 'cohort-4', record }), 'exists');
  await refuses(call.cohortSetup(ADMIN, { op: 'create', id: 'cohort-5', record: { ...record, status: 'Running' } }), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, { op: 'create', id: 'cohort-5', record: { ...record, accessEndsAt: 1 } }), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, { op: 'create', id: 'cohort-5', record: { ...record, settings: { automations: { 'auto.eligibility': 'Off' } } } }), 'locked');
  await refuses(call.cohortSetup(ADMIN, { op: 'create', id: 'cohort-5', record: { ...record, name: ' ' } }), 'problems');
  assert.equal(events.length, 1);
});

test('create: an operator needs settings for all cohorts and 2-step', async () => {
  const { call, db } = setup();
  const record = { name: 'Cohort 5', tracks: clone(TRACKS) };
  await refuses(call.cohortSetup(who('op1'), { op: 'create', id: 'cohort-5', record }), 'noPower');
  await refuses(call.cohortSetup(who('op2', { mfa: false }), { op: 'create', id: 'cohort-5', record }), 'twoStep');
  await refuses(call.cohortSetup(who('nobody'), { op: 'create', id: 'cohort-5', record }), 'notTeam');
  await refuses(call.cohortSetup(who('op1', { verified: false }), { op: 'create', id: 'cohort-5', record }), 'unverified');
  await refuses(call.cohortSetup(null, { op: 'create', id: 'cohort-5', record }), 'signIn');
  await call.cohortSetup(who('op2'), { op: 'create', id: 'cohort-5', record });
  assert.equal(db.data('cohorts/cohort-5').createdBy, 'op2');
});

test('save: settings power for rules, automations power for modes; event with before and after', async () => {
  const { call, db, events } = setup();
  const s = db.data('cohorts/cohort-2').settings;
  // op1 has settings in cohort-2 but not automations
  await refuses(call.cohortSetup(who('op1'), { op: 'save', id: 'cohort-2', patch: { settings: { ...s, automations: { 'auto.digest': 'Off' } } } }), 'noPower');
  const r = await call.cohortSetup(who('op1'), { op: 'save', id: 'cohort-2', patch: { settings: { ...s, windows: { 'needsYou.snoozeDays': 3 } } }, reason: 'busy week', version: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.version, 4);
  assert.deepEqual(r.changes, [{ trackId: null, key: 'needsYou.snoozeDays' }]);
  assert.equal(db.data('cohorts/cohort-2').settings.windows['needsYou.snoozeDays'], 3);
  const e = events.at(-1);
  assert.equal(e.type, 'setting.change');
  assert.deepEqual(e.actor, { uid: 'op1', role: 'operator', power: 'settings' });
  assert.deepEqual(e.before.settings.windows, {});
  assert.equal(e.after.settings.windows['needsYou.snoozeDays'], 3);
  assert.equal(e.reason, 'busy week');
  // the same save again changes nothing and logs nothing; an old version is stale
  const n = events.length;
  assert.deepEqual((await call.cohortSetup(who('op1'), { op: 'save', id: 'cohort-2', patch: { settings: db.data('cohorts/cohort-2').settings } })).changes, []);
  assert.equal(events.length, n);
  await refuses(call.cohortSetup(who('op1'), { op: 'save', id: 'cohort-2', patch: { name: 'X' }, version: 3 }), 'stale');
  // op2 holds automations for all cohorts
  await call.cohortSetup(who('op2'), { op: 'save', id: 'cohort-2', patch: { settings: { ...db.data('cohorts/cohort-2').settings, automations: { 'auto.digest': 'Off' } } } });
  assert.equal(db.data('cohorts/cohort-2').settings.automations['auto.digest'], 'Off');
});

test('save: closed cohorts, track removal after planning, format after onboarding, bad fields and problems refused', async () => {
  const { call, db } = setup();
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-1', patch: { name: 'X' } }), 'closed');
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-2', patch: { tracks: [TRACKS[0]] } }), 'removeTrack');
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-2', patch: { format: 'intensive' } }), 'formatFixed');
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-2', patch: { status: 'Closed' } }), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'nope', patch: { name: 'X' } }), 'noCohort');
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-2', patch: { tracks: [{ ...TRACKS[0], overrides: { maxMissed: 21 } }, TRACKS[1]] } }), 'badValue');
  await refuses(call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-2', patch: { sessionCount: 2, tracks: [{ ...TRACKS[0], overrides: { maxMissed: 2 } }, TRACKS[1]] } }), 'problems');
  // in Planning a track can go
  await call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-3', patch: { tracks: [TRACKS[1]] } });
  assert.deepEqual(db.data('cohorts/cohort-3').tracks.map((t) => t.id), ['governance']);
});

test('save while running: a guarded rule returns who it affects and queues the recompute (E54b)', async () => {
  const { call, runner } = setup({
    'members/cohort-2_a': { cohortId: 'cohort-2', uid: 'a', role: 'participant', status: 'OnTrack', trackId: 'technical' },
    'members/cohort-2_b': { cohortId: 'cohort-2', uid: 'b', role: 'participant', status: 'AtRisk', trackId: 'technical' },
    'marks/cohort-2_b_1': { cohortId: 'cohort-2', uid: 'b', value: 'Missed', final: true },
    'marks/cohort-2_b_2': { cohortId: 'cohort-2', uid: 'b', value: 'Missed', final: true },
  });
  const r = await call.cohortSetup(ADMIN, { op: 'save', id: 'cohort-2', patch: { tracks: [{ ...TRACKS[0], overrides: { maxMissed: 1 } }, TRACKS[1]] }, recomputePast: true, reason: 'stricter' });
  assert.equal(r.guarded, true);
  assert.deepEqual([r.affects.onTrack, r.affects.atRisk, r.affects.outOfReach], [1, 0, 1]);
  assert.equal(r.recompute, 'queued');
  assert.deepEqual(runner.scheduled[0], { job: 'attendanceRecompute', objectRef: 'cohorts/cohort-2', version: 4, cohortId: 'cohort-2', runAt: NOW, data: { by: 'admin1' } });
  // the preview alone writes nothing
  const p = await call.cohortSetup(who('op1'), { op: 'preview', id: 'cohort-2', record: { tracks: [{ ...TRACKS[0], overrides: { maxMissed: 3 } }, TRACKS[1]] } });
  assert.deepEqual([p.onTrack, p.atRisk, p.outOfReach], [2, 0, 0]);
  await refuses(call.cohortSetup(who('op3'), { op: 'preview', id: 'cohort-2' }), 'noPower');
});

test('homeZone: admin only, a real zone, one event under allCohorts', async () => {
  const { call, db, events } = setup();
  await refuses(call.cohortSetup(who('op2'), { op: 'homeZone', homeZone: 'Europe/London' }), 'adminOnly');
  await refuses(call.cohortSetup(ADMIN, { op: 'homeZone', homeZone: 'Mars/Base' }), 'badZone');
  const r = await call.cohortSetup(ADMIN, { op: 'homeZone', homeZone: 'Europe/London' });
  assert.equal(r.changed, true);
  assert.equal(db.data('settings/org').homeZone, 'Europe/London');
  assert.equal(db.data('settings/org').connectors.calendar, 'ok');
  assert.equal(events.at(-1).cohortId, 'allCohorts');
  assert.deepEqual(events.at(-1).before, { homeZone: 'Asia/Kolkata' });
  assert.equal((await call.cohortSetup(ADMIN, { op: 'homeZone', homeZone: 'Europe/London' })).changed, false);
});

// ---------- op 'applications' (the applications switch plan, sections 4 to 6 and 10) ----------

const IST = (date, hhmm) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi) - 330 * 60000;
};
const apps = (action, extra = {}) => ({ op: 'applications', id: 'cohort-3', action, version: 0, ...extra });

test('applications open: status, openAt from the server clock, closeAt 11:59 pm, firstWeekStart; one event', async () => {
  const { call, db, events } = setup();
  const r = await call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', startDate: '2027-01-04', now: 1 }));
  assert.equal(r.ok, true);
  assert.equal(r.state, 'open');
  assert.equal(r.version, 1);
  const c = db.data('cohorts/cohort-3');
  assert.equal(c.status, 'Applications open');
  assert.equal(ms(c.openAt), NOW, 'now is the server clock, never a value in the request');
  assert.equal(ms(c.closeAt), IST('2026-12-20', '23:59'));
  assert.equal(ms(c.firstWeekStart), IST('2027-01-04', '00:00'));
  assert.equal(c.settingsVersion, 1);
  assert.equal(c.updatedBy, 'admin1');
  assert.deepEqual(c.applicationsUndo, { status: 'Planning', openAt: null, closeAt: null });
  for (const old of ['opensAt', 'closesAt', 'startDate']) assert.equal(c[old], undefined, `never writes ${old}`);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'cohort.applications');
  assert.equal(events[0].cohortId, 'cohort-3');
  assert.equal(events[0].object, 'cohorts/cohort-3');
  assert.deepEqual(events[0].actor, { uid: 'admin1', role: 'admin' });
  assert.deepEqual(events[0].before, { status: 'Planning', openAt: null, closeAt: null, firstWeekStart: null });
  assert.equal(events[0].after.action, 'open');
  assert.equal(events[0].after.status, 'Applications open');
  assert.equal(events[0].after.openAt, new Date(NOW).toISOString());
  assert.equal(events[0].after.closeAt, new Date(IST('2026-12-20', '23:59')).toISOString());
});

test('applications schedule, close, reopen and cancel: the right fields and exactly one event each', async () => {
  const { call, db, events } = setup();
  const s = await call.cohortSetup(ADMIN, apps('schedule', { openDate: '2026-12-05', closeDate: '2026-12-20' }));
  assert.equal(s.state, 'scheduled');
  assert.equal(ms(db.data('cohorts/cohort-3').openAt), IST('2026-12-05', '09:00'));
  assert.equal(events.length, 1);
  // Open now instead: openAt moves to now; the undo still goes back to Planning
  await call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', version: 1 }));
  assert.equal(ms(db.data('cohorts/cohort-3').openAt), NOW);
  assert.equal(db.data('cohorts/cohort-3').applicationsUndo.status, 'Planning');
  assert.equal(events.length, 2);
  const c = await call.cohortSetup(ADMIN, apps('close', { version: 2 }));
  assert.equal(c.state, 'closed');
  assert.equal(ms(db.data('cohorts/cohort-3').closeAt), NOW);
  assert.equal(events.length, 3);
  assert.equal(events[2].after.action, 'close');
  const o = await call.cohortSetup(ADMIN, apps('reopen', { closeDate: '2026-12-27', version: 3 }));
  assert.equal(o.state, 'open');
  assert.equal(ms(db.data('cohorts/cohort-3').closeAt), IST('2026-12-27', '23:59'));
  assert.equal(events.length, 4);
  const x = await call.cohortSetup(ADMIN, apps('cancel', { version: 4 }));
  assert.equal(x.state, 'notset');
  const after = db.data('cohorts/cohort-3');
  assert.equal(after.status, 'Planning');
  assert.equal(after.openAt, undefined);
  assert.equal(after.closeAt, undefined);
  assert.equal(after.applicationsUndo, undefined);
  assert.equal(after.settingsVersion, 5);
  assert.equal(events.length, 5);
  assert.ok(events.every((e) => e.type === 'cohort.applications'));
});

test('applications: cancel puts back the dates from before; closing soon comes back for the last 3 days', async () => {
  const before = { name: 'Cohort 3', status: 'Planning', system: 'v2', tracks: clone(TRACKS), openAt: new Date(NOW + 20 * DAY), closeAt: new Date(NOW + 30 * DAY), settingsVersion: 2 };
  const { call, db } = setup({ 'cohorts/cohort-3': before });
  const r = await call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-03', version: 2 }));
  assert.equal(r.state, 'closing');
  await call.cohortSetup(ADMIN, apps('cancel', { version: 3 }));
  const c = db.data('cohorts/cohort-3');
  assert.equal(c.status, 'Planning');
  assert.equal(ms(c.openAt), NOW + 20 * DAY);
  assert.equal(ms(c.closeAt), NOW + 30 * DAY);
});

test('applications: owner or admin only; operators with the settings power, unverified and signed out refused', async () => {
  const { call, events } = setup();
  await refuses(call.cohortSetup(who('op2'), apps('open', { closeDate: '2026-12-20' })), 'notAdmin');
  await refuses(call.cohortSetup(who('op1'), apps('close')), 'notAdmin');
  await refuses(call.cohortSetup(who('nobody'), apps('open', { closeDate: '2026-12-20' })), 'notAdmin');
  await refuses(call.cohortSetup(who('admin1', { verified: false }), apps('open', { closeDate: '2026-12-20' })), 'unverified');
  await refuses(call.cohortSetup(null, apps('open', { closeDate: '2026-12-20' })), 'signIn');
  assert.equal(events.length, 0);
});

test('applications: a stale version, a bad action or date and every check of section 4, with its message key', async () => {
  const { call, events } = setup({ 'cohorts/cohort-6': { name: ' ', status: 'Planning', tracks: clone(TRACKS) }, 'cohorts/cohort-7': { name: 'Cohort 7', status: 'Planning', tracks: TRACKS.map((t) => ({ ...t, active: false })) } });
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', version: 4 })), 'stale');
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', version: undefined })), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, apps('publish')), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '20 Dec' })), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, apps('open', { id: 'nope', closeDate: '2026-12-20' })), 'noCohort');
  await refuses(call.cohortSetup(ADMIN, apps('open')), 'needDate');
  await refuses(call.cohortSetup(ADMIN, apps('schedule', { closeDate: '2026-12-20' })), 'needDate');
  await refuses(call.cohortSetup(ADMIN, apps('schedule', { openDate: '2026-12-10', closeDate: '2026-12-08' })), 'closeBeforeOpen');
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-11-30' })), 'closePast');
  await refuses(call.cohortSetup(ADMIN, apps('schedule', { openDate: '2026-12-01', closeDate: '2026-12-20' })), 'openPast');
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', startDate: '2026-12-20' })), 'startBeforeClose');
  await refuses(call.cohortSetup(ADMIN, apps('open', { id: 'cohort-6', closeDate: '2026-12-20' })), 'needNameTrack');
  await refuses(call.cohortSetup(ADMIN, apps('open', { id: 'cohort-7', closeDate: '2026-12-20' })), 'needNameTrack');
  await refuses(call.cohortSetup(ADMIN, apps('close')), 'wrongState');
  await refuses(call.cohortSetup(ADMIN, apps('cancel')), 'wrongState');
  await refuses(call.cohortSetup(ADMIN, apps('reopen', { closeDate: '2026-12-20' })), 'wrongState');
  await refuses(call.cohortSetup(ADMIN, apps('reopen', { id: 'cohort-2', closeDate: '2026-12-20', version: 3 })), 'movedOn');
  await refuses(call.cohortSetup(ADMIN, apps('open', { id: 'cohort-2', closeDate: '2026-12-20', version: 3 })), 'wrongState');
  assert.equal(events.length, 0, 'a refused press writes nothing');
  const noZone = setup({ 'settings/org': { connectors: {} } });
  await refuses(noZone.call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20' })), 'noHomeZone');
});

test('applications: a second cohort with an overlapping window is refused, in either spelling; a later window is fine', async () => {
  const other = { name: 'Cohort 5', status: 'Applications open', system: 'v2', tracks: clone(TRACKS), openAt: new Date(NOW - DAY), closeAt: new Date(IST('2026-12-07', '23:59')) };
  const { call, db } = setup({ 'cohorts/cohort-5': other });
  await assert.rejects(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20' })), (e) => {
    assert.equal(e.reason, 'otherOpen');
    assert.equal(e.message, 'Cohort 5 is taking applications until Mon 7 Dec. Close it first.');
    return true;
  });
  await call.cohortSetup(ADMIN, apps('schedule', { openDate: '2026-12-08', closeDate: '2026-12-20' }));
  assert.equal(db.data('cohorts/cohort-3').status, 'Applications open');
  const old = setup({ 'cohorts/cohort-v1': { name: 'Cohort 2', status: 'open', opensAt: new Date(NOW - DAY), closesAt: new Date(NOW + 3 * DAY) } });
  await refuses(old.call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20' })), 'otherOpen');
  // a closed other cohort is no reason to refuse
  const done = setup({ 'cohorts/cohort-5': { ...other, closeAt: new Date(NOW - 1) } });
  await done.call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20' }));
});

test('applications: two admins opening two cohorts at the same moment; the lock refuses the second', async () => {
  const c8 = { name: 'Cohort 8', status: 'Planning', system: 'v2', format: 'weekly', tracks: clone(TRACKS) };
  const { call, db, events } = setup({ 'cohorts/cohort-8': c8, 'staff/admin2': { role: 'admin', email: 'two@example.org' } }, { isAdmin: async (a) => ['admin1', 'admin2'].includes(a.uid) });
  const [one, two] = await Promise.allSettled([
    call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20' })),
    call.cohortSetup(who('admin2'), apps('open', { id: 'cohort-8', closeDate: '2026-12-22' })),
  ]);
  assert.equal(one.status, 'fulfilled');
  assert.equal(two.status, 'rejected');
  assert.equal(two.reason.reason, 'otherOpen');
  assert.equal(two.reason.message, 'Cohort 3 is taking applications until Sun 20 Dec. Close it first.');
  assert.equal(db.data('cohorts/cohort-8').status, 'Planning');
  // events counted as committed (the fake writeEvent also records the refused try before its transaction is dropped)
  assert.equal([...db.store.keys()].filter((k) => k.startsWith('events/')).length, 1);
  assert.ok(events.length >= 1);
  assert.deepEqual(db.data('settings/applications').windows, { 'cohort-3': { name: 'Cohort 3', openAt: NOW, closeAt: IST('2026-12-20', '23:59') } });
  // closing takes the cohort out of the lock, so the other one may open now
  await call.cohortSetup(ADMIN, apps('close', { version: 1 }));
  assert.deepEqual(db.data('settings/applications').windows, {});
  await call.cohortSetup(who('admin2'), apps('open', { id: 'cohort-8', closeDate: '2026-12-22' }));
  assert.deepEqual(Object.keys(db.data('settings/applications').windows), ['cohort-8']);
  await call.cohortSetup(who('admin2'), apps('cancel', { id: 'cohort-8', version: 1 }));
  assert.deepEqual(db.data('settings/applications').windows, {});
});

test('applications: a stale lock entry never blocks; close or cancel on a cohort changed outside the action clears it', async () => {
  const c8 = { name: 'Cohort 8', status: 'Planning', system: 'v2', format: 'weekly', tracks: clone(TRACKS) };
  // deleted while open
  const del = setup({ 'cohorts/cohort-8': c8 });
  await del.call.cohortSetup(ADMIN, apps('open', { id: 'cohort-8', closeDate: '2026-12-22' }));
  del.db.store.delete('cohorts/cohort-8');
  await del.call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20' }));
  assert.deepEqual(Object.keys(del.db.data('settings/applications').windows), ['cohort-3'], 'the stale entry is dropped');
  // moved on to Reviewing while open
  const moved = setup({ 'cohorts/cohort-8': c8 });
  await moved.call.cohortSetup(ADMIN, apps('open', { id: 'cohort-8', closeDate: '2026-12-22' }));
  moved.db.store.set('cohorts/cohort-8', { ...moved.db.data('cohorts/cohort-8'), status: 'Reviewing' });
  await moved.call.cohortSetup(ADMIN, apps('schedule', { openDate: '2026-12-05', closeDate: '2026-12-20' }));
  assert.deepEqual(Object.keys(moved.db.data('settings/applications').windows), ['cohort-3']);
  // the status changed directly: close still clears the lock, and nothing else on the cohort changes
  const direct = setup({ 'cohorts/cohort-8': c8 });
  await direct.call.cohortSetup(ADMIN, apps('open', { id: 'cohort-8', closeDate: '2026-12-22' }));
  const was = { ...direct.db.data('cohorts/cohort-8'), status: 'Planning' };
  direct.db.store.set('cohorts/cohort-8', was);
  const r = await direct.call.cohortSetup(ADMIN, apps('close', { id: 'cohort-8', version: 1 }));
  assert.equal(r.lockCleared, true);
  assert.deepEqual(direct.db.data('settings/applications').windows, {});
  assert.deepEqual(direct.db.data('cohorts/cohort-8'), was);
  assert.equal(direct.events.at(-1).type, 'cohort.applications');
  assert.equal(direct.events.at(-1).after.lockCleared, true);
  // with no entry left, close is refused as before
  await refuses(direct.call.cohortSetup(ADMIN, apps('close', { id: 'cohort-8', version: 1 })), 'wrongState');
  // cancel clears it the same way
  const c2 = setup({ 'cohorts/cohort-8': c8 });
  await c2.call.cohortSetup(ADMIN, apps('schedule', { id: 'cohort-8', openDate: '2026-12-05', closeDate: '2026-12-22' }));
  c2.db.store.set('cohorts/cohort-8', { ...c2.db.data('cohorts/cohort-8'), status: 'Closed' });
  assert.equal((await c2.call.cohortSetup(ADMIN, apps('cancel', { id: 'cohort-8', version: 1 }))).lockCleared, true);
  assert.deepEqual(c2.db.data('settings/applications').windows, {});
});

test('applications: real calendar dates only, and dates at most 2 years ahead with the course within a year of closing', async () => {
  const { call, events } = setup();
  for (const bad of ['2026-02-31', '2026-13-01', '2026-00-10', '2026-12-00', '2027-02-29']) {
    await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: bad })), 'badDate');
  }
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', startDate: '2026-04-31' })), 'badDate');
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2028-12-02' })), 'dateTooFar');
  await refuses(call.cohortSetup(ADMIN, apps('schedule', { openDate: '2028-12-02', closeDate: '2028-12-20' })), 'dateTooFar');
  await refuses(call.cohortSetup(ADMIN, apps('open', { closeDate: '2026-12-20', startDate: '2027-12-22' })), 'startTooFar');
  assert.equal(events.length, 0);
  await call.cohortSetup(ADMIN, apps('open', { closeDate: '2028-11-29', startDate: '2029-11-28' }));
});

// ---------- approvals service ----------

test('approvals.add: one item per subject and kind; an open item keeps its state; events for each', async () => {
  const { api, db, events } = setup();
  const input = { kind: 'slackTask', cohortId: 'cohort-2', subject: 'groups/grp_A', payload: { error: 'missing_scope' }, preview: { title: 'Slack needs you', text: 'Add a scope' } };
  const r = await db.runTransaction((tx) => api.approvals.add(tx, input, { existing: null }));
  assert.deepEqual(r, { id: 'slackTask_groups_grp_A', created: true });
  const a = db.data('approvals/slackTask_groups_grp_A');
  assert.equal(a.state, 'Waiting');
  assert.equal(a.powerNeeded, 'people');
  assert.equal(a.version, 1);
  assert.equal(events.at(-1).type, 'approval.create');
  // snoozed, then added again: stays Not now, payload replaced, version + 1
  db.store.set('approvals/slackTask_groups_grp_A', { ...a, state: 'NotNow', askAgainAt: new Date(NOW + DAY) });
  await db.runTransaction(async (tx) => {
    const existing = await api.approvals.peek(tx, 'slackTask', 'groups/grp_A');
    return api.approvals.add(tx, { ...input, payload: { error: 'not_in_channel' } }, { existing });
  });
  const b = db.data('approvals/slackTask_groups_grp_A');
  assert.equal(b.state, 'NotNow');
  assert.equal(b.payload.error, 'not_in_channel');
  assert.equal(b.version, 2);
  assert.equal(events.at(-1).type, 'approval.update');
  // a kind nobody knows must name its power; a bad cohort id is refused before anything is written
  await assert.rejects(db.runTransaction((tx) => api.approvals.add(tx, { ...input, kind: 'brandNew' })), (e) => e.reason === 'badRequest');
  await db.runTransaction((tx) => api.approvals.add(tx, { ...input, kind: 'brandNew', powerNeeded: 'docs' }));
  assert.equal(db.data('approvals/brandNew_groups_grp_A').powerNeeded, 'docs');
  await assert.rejects(db.runTransaction((tx) => api.approvals.add(tx, { ...input, cohortId: 'a/b' })), (e) => e.reason === 'badRequest');
});

test('approvals.add after writes (checkin.js, onboarding.js) and resolve, blind and with the item read', async () => {
  const { api, db, events } = setup();
  await db.runTransaction(async (tx) => {
    tx.set(db.doc('sessions/s1'), { status: 'Unconfirmed' });
    await api.approvals.add(tx, { kind: 'noCheckin', cohortId: 'cohort-2', subject: 'sessions/s1', payload: { number: 3 }, powerNeeded: 'sessions' });
  });
  assert.equal(db.data('approvals/noCheckin_sessions_s1').state, 'Waiting');
  await db.runTransaction(async (tx) => {
    tx.set(db.doc('sessions/s1'), { status: 'Held' });
    await api.approvals.resolve(tx, { kind: 'noCheckin', subject: 'sessions/s1', by: 'fac1', reason: 'checked in', cohortId: 'cohort-2' });
  });
  const a = db.data('approvals/noCheckin_sessions_s1');
  assert.equal(a.state, 'Done');
  assert.equal(a.decidedBy, 'fac1');
  assert.equal(events.at(-1).type, 'approval.resolve');
  // with the item read and already closed: nothing changes, nothing is logged
  const n = events.length;
  const out = await db.runTransaction(async (tx) => api.approvals.resolve(tx, { kind: 'noCheckin', subject: 'sessions/s1' }, { existing: await api.approvals.peek(tx, 'noCheckin', 'sessions/s1') }));
  assert.equal(out.changed, false);
  assert.equal(events.length, n);
});

const waiting = (kind, extra = {}) => ({ cohortId: 'cohort-2', kind, subject: `sessions/${kind}`, subjectRef: `sessions/${kind}`, state: 'Waiting', version: 1, askAgainAt: null, createdAt: new Date(NOW - 3 * DAY), lockedBy: null, lockedAt: null, ...extra });

test('snoozeApproval: removal 7 days (R7), others needsYou.snoozeDays; stale and decided come back as stale', async () => {
  const { call, db, events } = setup({
    'approvals/removal_cohort-2_u7': waiting('removal', { subject: 'members/cohort-2_u7', powerNeeded: 'people' }),
    'approvals/noCheckin_sessions_s1': waiting('noCheckin', { powerNeeded: 'sessions' }),
  });
  const r = await call.snoozeApproval(ADMIN, { approvalId: 'removal_cohort-2_u7', version: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.days, 7);
  const a = db.data('approvals/removal_cohort-2_u7');
  assert.equal(a.state, 'NotNow');
  assert.equal(a.askAgainAt.getTime(), NOW + 7 * DAY);
  assert.equal(a.version, 2);
  assert.equal(events.at(-1).type, 'approval.snooze');
  assert.deepEqual(await call.snoozeApproval(ADMIN, { approvalId: 'removal_cohort-2_u7', version: 1 }), { stale: true, reason: 'stale' });
  // op1: approve + sessions in cohort-2
  const s = await call.snoozeApproval(who('op1'), { approvalId: 'noCheckin_sessions_s1', version: 1 });
  assert.equal(s.days, 2);
  // op1 has no people power: the removal is not theirs
  await refuses(call.snoozeApproval(who('op1'), { approvalId: 'removal_cohort-2_u7', version: 2 }), 'noPower');
  await refuses(call.snoozeApproval(ADMIN, { approvalId: 'gone' }), 'noApproval');
});

test('approve: a flag is marked Done; a kind with its own screen is sent there; nobody decides their own item', async () => {
  const { call, db, events } = setup({
    'approvals/bounce_users_u1': waiting('bounce', { subject: 'users/u1', powerNeeded: 'people' }),
    'approvals/notPlaced_members_cohort-2_u2': waiting('notPlaced', { href: '/admin-v2/groups#x' }),
    'approvals/bounce_users_op2': waiting('bounce', { subject: { uid: 'op2' }, powerNeeded: 'people' }),
  });
  await refuses(call.approveApproval(who('op1'), { approvalId: 'bounce_users_u1', version: 1 }), 'noPower');
  const r = await call.approveApproval(who('op2'), { approvalId: 'bounce_users_u1', version: 1 });
  assert.deepEqual(r, { ok: true, state: 'Done', version: 2 });
  assert.equal(db.data('approvals/bounce_users_u1').decidedBy, 'op2');
  assert.equal(events.at(-1).type, 'approval.done');
  assert.deepEqual(events.at(-1).actor, { uid: 'op2', role: 'operator', power: 'approve' });
  await refuses(call.approveApproval(who('op2'), { approvalId: 'bounce_users_u1', version: 2 }), 'notOpen');
  await assert.rejects(call.approveApproval(ADMIN, { approvalId: 'notPlaced_members_cohort-2_u2', version: 1 }), (e) => e.reason === 'ownScreen' && e.details.href === '/admin-v2/groups#x');
  await refuses(call.approveApproval(who('op2'), { approvalId: 'bounce_users_op2', version: 1 }), 'conflict');
  // an admin may override with a reason, logged
  await call.approveApproval(ADMIN, { approvalId: 'bounce_users_op2', version: 1, reason: 'fixed the address' });
  assert.equal(events.at(-1).reason, 'fixed the address');
});

test('approve: an item a job holds goes to the T04 runner as the person, with its job version untouched', async () => {
  const { call, db, runner, events } = setup({
    'approvals/missedEmail_x': waiting('missedEmail', { job: 'missedEmail', key: 'mk1:missedEmail:5', version: 5, state: 'NotNow', askAgainAt: new Date(NOW - DAY), powerNeeded: 'attendance' }),
  });
  const r = await call.approveApproval(ADMIN, { approvalId: 'missedEmail_x', version: 0 });
  assert.equal(r.state, 'Approved');
  assert.equal(r.ran, 'Done');
  assert.deepEqual(runner.calls, [{ id: 'missedEmail_x', actor: { uid: 'admin1', role: 'admin' } }]);
  const a = db.data('approvals/missedEmail_x');
  assert.equal(a.version, 5);
  assert.equal(a.rev, 1);
  assert.equal(a.state, 'Waiting'); // the runner marks it Done when the job finishes
  assert.equal(events.at(-1).type, 'approval.approve');
});

test('approve and decline with a registered handler; a failing handler puts the item back; locks are respected', async () => {
  const seen = [];
  const handlers = {
    removal: { approve: async (ctx) => { seen.push(['approve', ctx.approval.id, ctx.actor.uid]); return { held: true }; }, decline: async (ctx) => { seen.push(['decline', ctx.approval.id, ctx.reason]); } },
    belowMin: { approve: async () => { throw new Error('merge failed'); } },
  };
  const { call, db, events } = setup({
    'approvals/removal_a': waiting('removal', { subject: 'members/cohort-2_u1' }),
    'approvals/removal_b': waiting('removal', { subject: 'members/cohort-2_u2' }),
    'approvals/belowMin_g': waiting('belowMin', { subject: 'groups/g' }),
    'approvals/removal_c': waiting('removal', { subject: 'members/cohort-2_u3', lockedBy: 'op2', lockedAt: new Date(NOW - 60000) }),
  }, { handlers });
  const r = await call.approveApproval(ADMIN, { approvalId: 'removal_a', version: 1 });
  assert.equal(r.state, 'Done');
  assert.deepEqual(r.result, { held: true });
  assert.deepEqual(events.slice(-2).map((e) => e.type), ['approval.approve', 'approval.done']);
  const d = await call.declineApproval(ADMIN, { approvalId: 'removal_b', version: 1, reason: 'they came back' });
  assert.equal(d.state, 'Declined');
  assert.equal(db.data('approvals/removal_b').reason, 'they came back');
  assert.deepEqual(seen, [['approve', 'removal_a', 'admin1'], ['decline', 'removal_b', 'they came back']]);
  await assert.rejects(call.approveApproval(ADMIN, { approvalId: 'belowMin_g', version: 1 }), /merge failed/);
  const g = db.data('approvals/belowMin_g');
  assert.equal(g.state, 'Waiting');
  assert.equal(g.lockedBy, null);
  await refuses(call.approveApproval(ADMIN, { approvalId: 'removal_c', version: 1 }), 'handling');
});

test('listApprovals: only what the caller may decide, with the token to send back', async () => {
  const { call } = setup({
    'approvals/a1': waiting('bounce', { powerNeeded: 'people' }),
    'approvals/a2': waiting('noCheckin', { powerNeeded: 'sessions' }),
    'approvals/a3': waiting('goLive', { powerNeeded: null }),
    'approvals/a4': waiting('bounce', { state: 'Done' }),
  });
  const mine = await call.listApprovals(who('op1'), { cohortId: 'cohort-2' });
  assert.deepEqual(mine.items.map((x) => x.id), ['a2']);
  assert.equal(mine.items[0].version, 1);
  assert.equal(mine.items[0].act, 'ack');
  const all = await call.listApprovals(ADMIN, { cohortId: 'cohort-2' });
  assert.deepEqual(all.items.map((x) => x.id).sort(), ['a1', 'a2', 'a3']);
  await refuses(call.listApprovals(who('op3'), { cohortId: 'nope' }), 'noCohort');
});

// ---------- names, time, org ----------

test('cohortNames: the team only, an operator only in their cohorts, phones only with people or sessions', async () => {
  const { call } = setup({
    'members/cohort-2_u1': { cohortId: 'cohort-2', uid: 'u1', role: 'participant' },
    'members/cohort-3_u2': { cohortId: 'cohort-3', uid: 'u2', role: 'participant' },
    'users/u1': { name: 'Priya Sharma', phone: '+91 90000 00001' },
    'users/u2': { name: 'Ravi Menon', phone: '+91 90000 00002' },
    'users/op2': { name: 'Neha Kapoor' },
  });
  const r = await call.cohortNames(who('op1'), { uids: ['u1', 'u2', 'op2'] });
  assert.deepEqual(r.people, { u1: { name: 'Priya S.', phone: '+91 90000 00001' }, op2: { name: 'Neha K.' } });
  const o3 = await call.cohortNames(who('op3'), { uids: ['u1', 'u2'] });
  assert.deepEqual(o3.people, { u2: { name: 'Ravi M.', phone: '+91 90000 00002' } });
  const all = await call.cohortNames(ADMIN, { uids: ['u1', 'u2'] });
  assert.equal(Object.keys(all.people).length, 2);
  await refuses(call.cohortNames(who('nobody'), { uids: ['u1'] }), 'notTeam');
  await refuses(call.cohortNames(ADMIN, { uids: Array.from({ length: 201 }, (_, i) => `u${i}`) }), 'tooMany');
  await refuses(call.cohortNames(ADMIN, { uids: ['../x'] }), 'badRequest');
});

test('serverTime and orgSettings', async () => {
  const { call } = setup();
  assert.deepEqual(await call.serverTime(who('anyone')), { now: NOW });
  await refuses(call.serverTime(null), 'signIn');
  const org = await call.orgSettings(who('op3'));
  assert.equal(org.homeZone, 'Asia/Kolkata');
  assert.deepEqual(org.connectors, { calendar: 'ok' });
  await refuses(call.orgSettings(who('nobody')), 'notTeam');
});

// ---------- cohortStats ----------

test('writeCohortStats: attendance, feedback on 1 to 5, at risk, waiting items and today in the home zone', async () => {
  const today = Date.UTC(2026, 11, 1, 3, 0); // 8:30 am IST the same day
  const yesterday = Date.UTC(2026, 10, 30, 12, 0);
  const { api, db } = setup({
    'members/cohort-2_a': { cohortId: 'cohort-2', uid: 'a', role: 'participant', status: 'OnTrack', trackId: 'technical' },
    'members/cohort-2_b': { cohortId: 'cohort-2', uid: 'b', role: 'participant', status: 'AtRisk', trackId: 'technical' },
    'members/cohort-2_c': { cohortId: 'cohort-2', uid: 'c', role: 'participant', status: 'NotPlaced', trackId: 'governance' },
    'members/cohort-2_f': { cohortId: 'cohort-2', uid: 'f', role: 'facilitator', status: 'Active', trackId: 'technical' },
    'marks/m1': { cohortId: 'cohort-2', uid: 'a', value: 'Attended', final: true },
    'marks/m2': { cohortId: 'cohort-2', uid: 'a', value: 'AttendedElsewhere', final: true },
    'marks/m3': { cohortId: 'cohort-2', uid: 'b', value: 'Missed', final: true },
    'marks/m4': { cohortId: 'cohort-2', uid: 'b', value: 'Missed', final: false },
    'sessions/s1': { cohortId: 'cohort-2', trackId: 'technical' },
    'answers/s1_a': { sessionId: 's1', uid: 'a', values: { value: 10 } },
    'answers/s1_b': { sessionId: 's1', uid: 'b', values: { value: 8 } },
    'answers/s1_x': { sessionId: 's1', uid: 'x', values: { value: 1 }, void: true },
    'approvals/a1': waiting('bounce'),
    'approvals/a2': waiting('bounce', { state: 'NotNow' }),
    'applications/p1': { cohortId: 'cohort-2' },
    'applications/p2': { cohortId: 'cohort-2' },
    'events/x1': { cohortId: 'cohort-2', type: 'email.batch', after: { count: 12 }, at: new Date(today) },
    'events/x2': { cohortId: 'cohort-2', type: 'checkin.save', after: { result: 'Held' }, at: new Date(today) },
    'events/x3': { cohortId: 'cohort-2', type: 'email', at: new Date(yesterday) },
  });
  const doc = await api.writeCohortStats('cohort-2');
  const t = doc.tracks.technical;
  assert.equal(t.attendance, 0.667);
  assert.equal(t.feedback, 4.6); // mean 9 of 10 -> 1 + 8 * 4 / 9
  assert.equal(t.atRisk, 1);
  assert.equal(t.participants, 2);
  assert.equal(doc.tracks.governance.notPlaced, 1);
  assert.equal(doc.tracks.governance.attendance, null);
  assert.deepEqual(doc.counts, { applications: 2, participants: 3, facilitators: 1, waiting: 1, notNow: 1 });
  assert.equal(doc.autopilot.emails, 12);
  assert.equal(doc.autopilot.held, 1);
  assert.equal(doc.day, '2026-12-01');
  assert.equal(db.data('cohortStats/cohort-2').tracks.technical.attendance, 0.667);
  const all = await api.writeAllCohortStats();
  assert.deepEqual(all.cohorts, ['cohort-2', 'cohort-3']);
  assert.equal(all.adminCount, 1);
  assert.equal(db.data('settings/org').adminCount, 1);
});

test('wireAdminApi turns AdminApiError into HttpsError with the reason', async () => {
  class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details; } }
  const onCall = (opts, fn) => Object.assign(fn, { opts });
  const { api } = setup();
  const fns = wireAdminApi({ onCall, HttpsError }, api);
  assert.deepEqual(Object.keys(fns).sort(), ['approveApproval', 'cohortNames', 'cohortSetup', 'declineApproval', 'listApprovals', 'orgSettings', 'serverTime', 'snoozeApproval']);
  assert.equal(fns.serverTime.opts.region, 'asia-south1');
  await assert.rejects(fns.cohortSetup({ auth: who('nobody'), data: { op: 'create' } }), (e) => e instanceof HttpsError && e.code === 'permission-denied' && e.details.reason === 'notTeam');
  assert.deepEqual(await fns.serverTime({ auth: who('x'), data: {} }), { now: NOW });
});

// ---------- W7: G18 ops, REVIEW-CODE-3 M2 L2 L4, RULES-ATTACK R2 C4 C5 ----------

test('cohortSetup orgSettings: admin only, the team addresses cleaned, one org.settings event', async () => {
  const { db, events, call } = setup();
  await refuses(call.cohortSetup(who('op2'), { op: 'orgSettings', patch: { testTeamEmails: ['a@x.org'] } }), 'adminOnly');
  await refuses(call.cohortSetup(ADMIN, { op: 'orgSettings', patch: { testTeamEmails: ['not an email'] } }), 'badRequest');
  await refuses(call.cohortSetup(ADMIN, { op: 'orgSettings', patch: { homeZone: 'UTC' } }), 'badRequest');
  const r = await call.cohortSetup(ADMIN, { op: 'orgSettings', patch: { testTeamEmails: ['Team@X.org', 'team@x.org', 'b@x.org'] }, reason: 'new lead' });
  assert.deepEqual(r.settings.testTeamEmails, ['team@x.org', 'b@x.org']);
  assert.deepEqual(db.data('settings/org').settings.testTeamEmails, ['team@x.org', 'b@x.org']);
  assert.equal(db.data('settings/org').homeZone, 'Asia/Kolkata'); // nothing else touched
  assert.equal(events.filter((e) => e.type === 'org.settings').length, 1);
});

test('cohortSetup testMode: automations to change it; any part going off is Go live, admin only; checks every field', async () => {
  const { db, events, call } = setup({ 'staff/op4': op({ 'cohort-2': ['automations'] }) });
  const save = (u, patch) => call.cohortSetup(who(u), { op: 'testMode', id: 'cohort-2', patch, reason: 'r' });
  await refuses(save('op1', { testRecipients: ['a@x.org'] }), 'noPower');
  assert.deepEqual((await save('op4', { testRecipients: ['a@x.org'] })).changed, ['testRecipients']);
  assert.deepEqual(db.data('cohortPrivate/cohort-2').testRecipients, ['a@x.org']); // server only
  assert.equal('testRecipients' in db.data('cohorts/cohort-2'), false);
  assert.deepEqual(events.filter((x) => x.type === 'testMode.change').at(-1).after.testRecipients, { count: 1 }); // never the addresses
  // one automation off while the rest stays on is still Go live (REVIEW-CODE-3 M2)
  await refuses(save('op4', { testMode: { all: true, 'auto.digest': false } }), 'adminOnly');
  await refuses(save('op4', { testMode: false }), 'adminOnly');
  await refuses(save('op4', { testMode: { 'auto.nothing': false } }), 'badRequest');
  await refuses(save('op4', { testRecipients: null }), 'badRequest'); // test mode on with no team address
  await refuses(save('op4', { dryRun: { 'auto.digest': 'yes' } }), 'badRequest');
  assert.deepEqual((await save('op4', { dryRun: { 'auto.digest': true } })).changed, ['dryRun']);
  const live = await call.cohortSetup(ADMIN, { op: 'testMode', id: 'cohort-2', patch: { testMode: false }, reason: 'go live' });
  assert.equal(live.goLive, true);
  assert.equal(db.data('cohorts/cohort-2').testMode, false);
  const e = events.filter((x) => x.type === 'testMode.change').at(-1);
  assert.deepEqual([e.before.testMode, e.after.testMode, e.after.goLive], [null, false, true]);
  await refuses(call.cohortSetup(ADMIN, { op: 'testMode', id: 'cohort-1', patch: { testMode: true } }), 'closed');
});

test('goesLive is the same rule as the browser (cohort-setup.testmode.js)', async () => {
  const B = await import('../../../web/src/astro/admin-v2/cohort-setup.testmode.js');
  const cases = [
    [{}, { testMode: false }],
    [{}, { testMode: { all: true, 'auto.digest': false } }],
    [{ testMode: false }, {}],
    [{ testMode: { 'auto.digest': false } }, { testMode: false }],
    [{ testMode: { all: false, 'auto.digest': true } }, { testMode: false }],
    [{ testMode: true }, { testMode: { all: true } }],
    [{}, {}],
  ];
  for (const [b, a] of cases) assert.equal(M.goesLive(b, a), B.goesLive(b, a), JSON.stringify([b, a]));
});

test('connectors: recordConnectors merges a status into settings/org and opens an admin only problem item', async () => {
  const { db, api } = setup();
  const r = await api.recordConnectors({ calendar: 'connected', slack: { status: 'problem', note: 'token revoked' }, nonsense: 'connected', email: 'weird' }, { cohortId: 'cohort-2' });
  assert.deepEqual(r.written.sort(), ['calendar', 'slack']);
  const org = db.data('settings/org');
  assert.equal(org.homeZone, 'Asia/Kolkata');
  assert.deepEqual([org.connectors.calendar.status, org.connectors.slack.status, org.connectors.slack.note], ['connected', 'problem', 'token revoked']);
  const item = db.data('approvals/connectorProblem_connectors_slack');
  assert.deepEqual([item.state, item.powerNeeded], ['Waiting', null]);
});

test('R2: an admin only kind is stored with no powerNeeded (the rules list never shows it to an operator)', async () => {
  const { db, api } = setup();
  await db.runTransaction((tx) => api.approvals.add(tx, { kind: 'ambassadorBadge', cohortId: 'cohort-2', subject: 'members/cohort-2_u1' }));
  assert.equal(db.data('approvals/ambassadorBadge_members_cohort-2_u1').powerNeeded, null);
  const list = await api.callables.listApprovals(who('op2'), { cohortId: 'cohort-2' });
  assert.equal(list.items.some((x) => x.kind === 'ambassadorBadge'), false);
});

test('L4: a team member can not decide an item about a member of a group they lead', async () => {
  const seed = { 'staff/op5': op({ 'cohort-2': ['people', 'approve'] }), 'members/cohort-2_u7': { cohortId: 'cohort-2', uid: 'u7', groupId: 'gA' }, 'groups/gA': { cohortId: 'cohort-2', facilitatorUids: ['op5'] } };
  const { db, api, call } = setup(seed);
  await db.runTransaction((tx) => api.approvals.add(tx, { kind: 'removal', cohortId: 'cohort-2', subject: 'members/cohort-2_u7' }));
  await refuses(call.snoozeApproval(who('op5'), { approvalId: 'removal_members_cohort-2_u7', version: 1 }), 'conflict');
});

test('C4 and C5: create needs every power its settings name; a * grant covers open cohorts only; L2 stats merge', async () => {
  const { db, call, api } = setup({ 'staff/op6': op({ '*': ['settings'] }), 'members/cohort-1_u1': { cohortId: 'cohort-1', uid: 'u1' } });
  const record = { name: 'Cohort 4', format: 'weekly', tracks: clone(TRACKS), sessionCount: 8, sessionLengthMin: 120, settings: { windows: {}, automations: { 'auto.digest': 'Off' } } };
  await refuses(call.cohortSetup(who('op6'), { op: 'create', id: 'cohort-4', record }), 'noPower');
  const names = await call.cohortNames(who('op2'), { uids: ['u1'] });
  assert.deepEqual(names.people, {}); // u1 is only in the closed cohort-1
  db.store.set('settings/org', { homeZone: 'Asia/Kolkata', connectors: { slack: 'connected' }, adminCount: 0 });
  await api.writeAllCohortStats();
  assert.deepEqual([db.data('settings/org').adminCount, db.data('settings/org').connectors], [1, { slack: 'connected' }]);
});

test('approvals.add: admin only kinds are marked and never carry a power; testRead gives the addresses to those who may change them', async () => {
  const { db, api, call } = setup({ 'staff/op4': op({ 'cohort-2': ['automations'] }), 'staff/op1': op({ 'cohort-2': ['people'] }), 'cohortPrivate/cohort-2': { testRecipients: ['a@x.org'] } });
  for (const kind of ['goLive', 'ambassadorBadge', 'googleSignIn', 'connectorProblem']) {
    await db.runTransaction((tx) => api.approvals.add(tx, { kind, cohortId: 'cohort-2', subject: `things/${kind}`, powerNeeded: 'approve' }));
  }
  await db.runTransaction((tx) => api.approvals.add(tx, { kind: 'custom', cohortId: 'cohort-2', subject: 'things/custom', powerNeeded: 'approve', adminOnly: true }));
  for (const id of ['goLive_things_goLive', 'ambassadorBadge_things_ambassadorBadge', 'googleSignIn_things_googleSignIn', 'connectorProblem_things_connectorProblem', 'custom_things_custom']) {
    const d = db.data(`approvals/${id}`);
    assert.deepEqual([d.powerNeeded, d.adminOnly], [null, true], id);
  }
  assert.deepEqual(await call.cohortSetup(who('op4'), { op: 'testRead', id: 'cohort-2' }), { testRecipients: ['a@x.org'] });
  await refuses(call.cohortSetup(who('op1'), { op: 'testRead', id: 'cohort-2' }), 'noPower');
});
