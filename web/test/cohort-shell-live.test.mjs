// The admin shell's live data module (task G2, firebase/firebase-cohort-shell.js): the pure parts and the source over a
// fake store, plus the Firestore store and the callable helper over fake SDK modules. Nothing talks to Firebase.
//   node --test test/cohort-shell-live.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import * as L from '../../firebase/firebase-cohort-shell.js';
import * as limits from '../../shared/schemas/cohort-limits.js';
import * as settings from '../../shared/settings.js';
import * as time from '../../shared/time.js';
import * as S from '../src/astro/admin-v2/shell.js';

const NOW = Date.UTC(2026, 10, 3, 6, 0);
const DAY = 86400000;
const ts = (ms) => ({ toMillis: () => ms });

const RAW = [
  { id: 'c3', data: { name: 'Cohort 3', number: 3, status: 'Applications open', openAt: ts(NOW - 5 * DAY), counts: { applications: 999 } } },
  { id: 'c2', data: { name: 'Cohort 2', number: 2, status: 'Running', system: 'v2', sessionCount: 6, firstWeekStart: ts(NOW - 15 * DAY) } },
  { id: 'c1', data: { name: 'Cohort 1', number: 1, status: 'Closed', accessEndsAt: ts(NOW - DAY) } },
];
const plain = () => RAW.map(({ id, data }) => L.plainCohort(id, data));

const WHO = {
  owner: { uid: 'u-own', name: 'Owner Person', email: 'own@example.com', verified: true, role: 'admin', source: 'owner' },
  admin: { uid: 'u-adm', name: '', email: 'adm@example.com', verified: true, role: 'admin', source: 'staff' },
  op: { uid: 'u-op', name: 'Op Person', email: 'op@example.com', verified: true, role: null, source: null },
  unverified: { uid: 'u-un', name: 'X', email: 'x@example.com', verified: false, role: 'admin', source: 'claims' },
  reviewer: { uid: 'u-rev', name: 'R', email: 'r@example.com', verified: true, role: 'reviewer', source: 'staff' },
};

function fakeStore({ who, staff = null, org = null, counts = {}, deny = [], facilitates = false } = {}) {
  const calls = [];
  return {
    calls,
    user: async () => (who ? { uid: who.uid } : null),
    whoAmI: async () => who,
    staff: async (uid) => { calls.push(['staff', uid]); return staff; },
    org: async () => { calls.push(['org']); return org; },
    cohorts: async () => { calls.push(['cohorts']); return RAW; },
    count: async (coll, where) => {
      calls.push(['count', coll, where]);
      if (deny.includes(coll)) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; }
      const key = `${coll}:${where[0][2]}`;
      return counts[key] ?? 0;
    },
    waiting: async (data) => {
      calls.push(['waiting', data]);
      if (deny.includes('approvals')) { const e = new Error('permission'); e.code = 'permission-denied'; throw e; }
      return counts[`approvals:${data.cohortId}`] ?? 0;
    },
    facilitates: async () => facilitates,
    signOut: async () => { calls.push(['signOut']); return 'out'; },
  };
}
const quietly = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = w; } };

test('toMs and plainCohort turn Timestamps into milliseconds and drop stored counts', () => {
  assert.equal(L.toMs(ts(5)), 5);
  assert.equal(L.toMs({ seconds: 2, nanoseconds: 5e6 }), 2005);
  assert.equal(L.toMs('x'), 'x');
  assert.deepEqual(L.toMs({ seconds: 1, nanoseconds: 0, extra: 1 }), { seconds: 1, nanoseconds: 0, extra: 1 });
  const c = L.plainCohort('c2', RAW[1].data);
  assert.equal(c.id, 'c2');
  assert.equal(c.firstWeekStart, NOW - 15 * DAY);
  assert.equal(time.toInstant(c.firstWeekStart), NOW - 15 * DAY);
  assert.deepEqual(L.plainCohort('c3', RAW[0].data).counts, {});
});

test('cleanPowers keeps known powers in non-empty lists only', () => {
  assert.deepEqual(L.cleanPowers({ c2: ['people', 'fly', 'people'], '*': ['reports'], c9: [], bad: 'people' }), { c2: ['people'], '*': ['reports'] });
  assert.deepEqual(L.cleanPowers(null), {});
});

test('buildMe: owner, admin, operator, unverified and reviewer', () => {
  const cs = plain();
  const own = L.buildMe(WHO.owner, null, cs, { tz: 'Europe/London' });
  assert.equal(own.role, 'admin');
  assert.equal(own.allCohorts, true);
  assert.equal(own.tz, 'Europe/London');
  assert.equal(S.roleLine(own), 'Owner');
  const adm = L.buildMe(WHO.admin, null, cs);
  assert.deepEqual(adm.cohortIds, ['c3', 'c2', 'c1']);
  assert.equal(adm.name, 'adm');
  assert.equal(S.roleLine(adm), 'Admin');
  const op = L.buildMe(WHO.op, { role: 'operator', tz: 'Asia/Dubai', powers: { c2: ['people', 'nope'] } }, cs, { tz: 'Europe/London' });
  assert.equal(op.role, 'operator');
  assert.equal(op.tz, 'Asia/Dubai');
  assert.deepEqual(op.powers, { c2: ['people'] });
  assert.equal(L.buildMe(WHO.unverified, null, cs).role, null);
  assert.equal(L.buildMe(WHO.reviewer, { role: 'reviewer' }, cs).role, null);
  assert.equal(L.buildMe(WHO.op, { role: 'operator', tz: 'Not/AZone' }, cs).tz, null);
  assert.equal(L.buildMe(null, null, cs), null);
});

test('powersIn gives the same answer as shell.js powersFor', () => {
  const cs = plain();
  const people = [
    L.buildMe(WHO.owner, null, cs),
    L.buildMe(WHO.admin, null, cs),
    L.buildMe(WHO.op, { role: 'operator', powers: { c2: ['people', 'groups'], '*': ['reports'] } }, cs),
    L.buildMe(WHO.reviewer, null, cs),
    { uid: 'x', role: 'admin', cohortIds: ['c2'] },
  ];
  for (const me of people) for (const id of ['c1', 'c2', 'c3', 'zz', null]) {
    assert.deepEqual(L.powersIn(me, id).sort(), S.powersFor(me, id, limits).sort(), `${me.uid} ${id}`);
  }
});

test('visibleCohorts: admins see all, operators only granted and open cohorts', () => {
  const cs = plain();
  assert.equal(L.visibleCohorts(L.buildMe(WHO.owner, null, cs), cs, NOW).length, 3);
  assert.deepEqual(L.visibleCohorts({ role: 'admin', cohortIds: ['c2'] }, cs, NOW).map((c) => c.id), ['c2']);
  const op = (powers) => L.buildMe(WHO.op, { role: 'operator', powers }, cs);
  assert.deepEqual(L.visibleCohorts(op({ c2: ['people'] }), cs, NOW).map((c) => c.id), ['c2']);
  // '*' reaches every cohort whose access has not ended (c1 ended yesterday)
  assert.deepEqual(L.visibleCohorts(op({ '*': ['reports'] }), cs, NOW).map((c) => c.id), ['c3', 'c2']);
  assert.deepEqual(L.visibleCohorts(op({ c1: ['people'] }), cs, NOW), []);
  assert.deepEqual(L.visibleCohorts(op({ c1: ['people'] }), cs, NOW - 2 * DAY).map((c) => c.id), ['c1']);
  assert.deepEqual(L.visibleCohorts({ role: null }, cs, NOW), []);
});

test('countPlan and badgePlan ask only for what the person may read', () => {
  const cs = plain();
  const own = L.buildMe(WHO.owner, null, cs);
  assert.deepEqual(L.countPlan(own, cs[0]).map((r) => r.key), ['applications']);
  assert.deepEqual(L.countPlan(own, cs[1]).map((r) => r.key), ['people']);
  const op = L.buildMe(WHO.op, { role: 'operator', powers: { c3: ['review'], c2: ['sessions'] } }, cs);
  assert.deepEqual(L.countPlan(op, cs[0]), []); // applications are staff only
  assert.deepEqual(L.countPlan(op, cs[1]), []);
  assert.deepEqual(L.badgePlan(own, 'c2').map((r) => r.key), ['people', 'groups', 'sessions', 'approvals']);
  assert.deepEqual(L.badgePlan(op, 'c2').map((r) => r.key), ['sessions']);
  assert.deepEqual(L.badgePlan(op, 'c3'), []);
  for (const r of L.badgePlan(own, 'c2')) assert.deepEqual(r.call ? r.data.cohortId : r.where[0][2], 'c2');
  // Waiting counts never read approvals/ directly (rules: admins only list it)
  assert.deepEqual(L.badgePlan(own, 'c2').find((r) => r.key === 'approvals'), { key: 'approvals', call: 'listApprovals', data: { cohortId: 'c2', states: ['Waiting'] } });
});

test('badgesFrom: waiting work is urgent, Today falls back to the urgent counts', () => {
  assert.deepEqual(L.badgesFrom({ people: 49, groups: 2, sessions: 1, approvals: 4 }), {
    people: { n: 49 }, groups: { n: 2, urgent: true }, sessions: { n: 1, urgent: true }, today: { n: 4, urgent: true },
  });
  assert.deepEqual(L.badgesFrom({ groups: 2, sessions: 1 }).today, { n: 3, urgent: true });
  assert.deepEqual(L.badgesFrom({ people: 0, approvals: 0, groups: 3 }), { groups: { n: 3, urgent: true } });
  assert.deepEqual(L.badgesFrom({}), {});
});

test('homeZoneFrom: org record, then a cohort, then the default', () => {
  assert.equal(L.homeZoneFrom({ homeZone: 'Europe/London' }, []), 'Europe/London');
  assert.equal(L.homeZoneFrom({ homeZone: 'Bad/Zone' }, [{ homeZone: 'Asia/Dubai' }]), 'Asia/Dubai');
  assert.equal(L.homeZoneFrom(null, []), L.DEFAULT_HOME_ZONE);
  assert.ok(time.isZone(L.DEFAULT_HOME_ZONE));
});

test('source: the owner gets every cohort with counts, and the shell can draw the lines', async () => {
  const store = fakeStore({ who: WHO.owner, org: { homeZone: 'Asia/Kolkata', name: 'AI Safety India' }, counts: { 'applications:c3': 64, 'members:c2': 49 }, facilitates: true });
  const src = L.createShellSource(store, { now: () => NOW, tz: 'Asia/Kolkata' });
  const d = await src.load();
  assert.equal(d.org.homeZone, 'Asia/Kolkata');
  assert.equal(d.org.name, 'AI Safety India');
  assert.equal(d.me.facilitates, true);
  assert.ok(S.isTeam(d.me));
  assert.deepEqual(d.cohorts.map((c) => [c.id, c.counts]), [['c3', { applications: 64 }], ['c2', { people: 49 }], ['c1', {}]]);
  assert.ok(!store.calls.some((c) => c[0] === 'staff'), 'an admin needs no staff read');
  const ctx = { now: NOW, zone: d.org.homeZone, time, settings };
  assert.equal(S.cohortLine(d.cohorts[0], ctx), 'Applications open · 64 in');
  assert.match(S.cohortLine(d.cohorts[1], ctx), /^Running · week 3 of 6$/);
  assert.equal(S.cohortLine(d.cohorts[2], ctx), 'Closed');
});

test('source: an operator sees only granted cohorts, no org read, and badges only for their powers', async () => {
  const store = fakeStore({ who: WHO.op, staff: { role: 'operator', powers: { c2: ['sessions', 'people'] } }, counts: { 'members:c2': 12, 'sessions:c2': 2 } });
  const src = L.createShellSource(store, { now: () => NOW, tz: 'Asia/Kolkata' });
  const d = await src.load();
  assert.equal(d.me.role, 'operator');
  assert.deepEqual(d.cohorts.map((c) => c.id), ['c2']);
  assert.equal(d.org.homeZone, L.DEFAULT_HOME_ZONE);
  assert.ok(!store.calls.some((c) => c[0] === 'org'));
  assert.deepEqual(await src.badges('c2'), { people: { n: 12 }, sessions: { n: 2, urgent: true }, today: { n: 2, urgent: true } });
  assert.deepEqual(await src.badges('c3'), {});
  assert.deepEqual(S.navFor(d.me, 'c2', limits).map((n) => n.key), ['today', 'sessions']); // People needs peopleView (A1)
});

test('source: a read the rules refuse leaves its count out and never breaks the page', async () => {
  const store = fakeStore({ who: WHO.owner, counts: { 'members:c2': 5, 'requests:c2': 1 }, deny: ['approvals', 'applications'] });
  const src = L.createShellSource(store, { now: () => NOW });
  const d = await quietly(() => src.load());
  assert.deepEqual(d.cohorts.find((c) => c.id === 'c3').counts, {});
  const b = await quietly(() => src.badges('c2'));
  assert.deepEqual(b, { people: { n: 5 }, groups: { n: 1, urgent: true }, today: { n: 1, urgent: true } });
});

test('source: signed out, unverified and non-team people get the gate and read nothing more', async () => {
  for (const [who, staff] of [[null, null], [WHO.unverified, null], [WHO.reviewer, { role: 'reviewer' }], [WHO.op, null]]) {
    const store = fakeStore({ who, staff });
    const d = await L.createShellSource(store, { now: () => NOW }).load();
    assert.equal(S.isTeam(d.me), false);
    assert.deepEqual(d.cohorts, []);
    assert.ok(!store.calls.some((c) => c[0] === 'cohorts' || c[0] === 'count'), JSON.stringify(store.calls));
    assert.ok(time.isZone(d.org.homeZone));
  }
});

test('source: the cohort list failing makes load reject (the shell shows Try again); signOut forgets the person', async () => {
  const store = fakeStore({ who: WHO.owner });
  store.cohorts = async () => { throw new Error('offline'); };
  await assert.rejects(L.createShellSource(store).load());
  const ok = fakeStore({ who: WHO.owner });
  const src = L.createShellSource(ok, { now: () => NOW });
  await src.load();
  assert.equal(await src.signOut(), 'out');
  assert.deepEqual(await src.badges('c2'), {});
});

test('callError maps the SDK codes to plain words and page codes', () => {
  const e = (code, message) => Object.assign(new Error(message || code), { code });
  assert.equal(L.callError(e('functions/not-found'), 'cohortSetup').code, 'not-deployed');
  assert.match(L.callError(e('functions/not-found'), 'cohortSetup').message, /cohortSetup/);
  assert.equal(L.callError(e('functions/unavailable'), 'x').code, 'offline');
  assert.equal(L.callError(e('functions/unauthenticated'), 'x').code, 'signed-out');
  assert.equal(L.callError(e('functions/permission-denied', 'PERMISSION_DENIED'), 'x').message, 'Your team access does not cover this.');
  assert.equal(L.callError(e('functions/permission-denied', 'You need the groups power for Cohort 2.'), 'x').message, 'You need the groups power for Cohort 2.');
  const other = L.callError(e('functions/failed-precondition', 'The groups are already published.'), 'x');
  assert.equal(other.code, 'failed-precondition');
  assert.equal(other.message, 'The groups are already published.');
  assert.ok(other.cause);
});

test('makeCall: one functions instance in asia-south1, timeout, data unwrapped, errors mapped, emulator on request', async () => {
  const seen = [];
  const Fn = {
    getFunctions: (app, region) => { seen.push(['get', app, region]); return { fns: true }; },
    connectFunctionsEmulator: (f, host, port) => seen.push(['emu', host, port]),
    httpsCallable: (f, name, o) => async (data) => {
      seen.push(['call', name, o.timeout, data]);
      if (name === 'missing') throw Object.assign(new Error('NOT FOUND'), { code: 'functions/not-found' });
      return { data: { ok: name } };
    },
  };
  const call = L.makeCall(async () => ({ app: 'APP', Fn, EMULATOR: true }));
  assert.deepEqual(await call('groupsBoard', { cohortId: 'c2' }), { ok: 'groupsBoard' });
  assert.deepEqual(await call('other', {}, { timeout: 5 }), { ok: 'other' });
  await assert.rejects(call('missing'), (x) => x.code === 'not-deployed');
  assert.equal(seen.filter((s) => s[0] === 'get').length, 1);
  assert.deepEqual(seen[0], ['get', 'APP', 'asia-south1']);
  assert.deepEqual(seen[1], ['emu', '127.0.0.1', 5001]);
  assert.deepEqual(seen.find((s) => s[1] === 'groupsBoard'), ['call', 'groupsBoard', L.CALL_TIMEOUT, { cohortId: 'c2' }]);
  assert.equal(seen.find((s) => s[1] === 'other')[2], 5);
});

test('firestoreShellStore builds the reads the rules allow, over a fake SDK', async () => {
  const log = [];
  const snap = (data) => ({ exists: () => data != null, data: () => data });
  const F = {
    collection: (db, name) => ({ coll: name }),
    doc: (db, coll, id) => ({ path: `${coll}/${id}` }),
    where: (f, op, v) => ({ w: [f, op, v] }),
    limit: (n) => ({ limit: n }),
    query: (c, ...parts) => ({ ...c, parts }),
    getDoc: async (ref) => { log.push(['getDoc', ref.path]); return snap(ref.path === 'staff/u1' ? { role: 'operator' } : null); },
    getDocs: async (q) => {
      log.push(['getDocs', q.coll, q.parts?.length || 0]);
      if (q.coll === 'members') return { empty: false, docs: [] };
      return { docs: [{ id: 'c2', data: (o) => { log.push(['opts', o]); return { name: 'Cohort 2' }; } }] };
    },
    getCountFromServer: async (q) => { log.push(['count', q.coll, q.parts.map((p) => p.w)]); return { data: () => ({ count: 7 }) }; },
  };
  let settled = false;
  const fb = {
    db: {}, F,
    auth: { authStateReady: async () => { settled = true; }, get currentUser() { return settled ? { uid: 'u1' } : null; } },
    team: { whoAmI: async () => WHO.op },
    AUTH: { signOut: async () => 'signed out' },
  };
  const st = L.firestoreShellStore(fb);
  assert.deepEqual(await st.user(), { uid: 'u1' });
  assert.deepEqual(await st.staff('u1'), { role: 'operator' });
  assert.equal(await st.org(), null);
  assert.deepEqual(await st.cohorts(), [{ id: 'c2', data: { name: 'Cohort 2' } }]);
  assert.equal(await st.count('members', [['cohortId', '==', 'c2'], ['role', '==', 'participant']]), 7);
  assert.equal(await st.facilitates('u1'), true);
  assert.equal(await st.signOut(), 'signed out');
  assert.ok(log.some((l) => l[0] === 'getDoc' && l[1] === 'settings/org'));
  assert.deepEqual(log.find((l) => l[0] === 'count'), ['count', 'members', [['cohortId', '==', 'c2'], ['role', '==', 'participant']]]);
  assert.deepEqual(log.find((l) => l[0] === 'opts'), ['opts', { serverTimestamps: 'estimate' }]);
});

test('whenShell resolves at once or on v2:ready', async () => {
  const w = { aisinShell: { me: 1 } };
  assert.deepEqual(await L.whenShell({}, w), { me: 1 });
  let fire;
  const d = { addEventListener: (type, fn) => { assert.equal(type, 'v2:ready'); fire = fn; } };
  const w2 = {};
  const p = L.whenShell(d, w2);
  w2.aisinShell = { me: 2 };
  fire();
  assert.deepEqual(await p, { me: 2 });
});

test('the module loads Firebase only beside firebase-auth.js, has no em or en dashes and matches the layout import', () => {
  const src = readFileSync(new URL('../../firebase/firebase-cohort-shell.js', import.meta.url), 'utf8');
  assert.ok(!/[—–]/.test(src));
  assert.match(src, /import\('\.\/firebase-auth\.js'\)/);
  assert.match(src, /import\('\.\/firebase-team\.js'\)/);
  assert.ok(!/^import .*firebase-auth/m.test(src), 'no top-level Firebase import, so node can load the file');
  const layout = readFileSync(new URL('../src/astro/layouts/AdminV2.astro', import.meta.url), 'utf8');
  assert.match(layout, /firebase\/firebase-cohort-shell\.js'\)\)\.shellSource\(\)/);
});

test('source: an operator with approve gets the Waiting count through the callable, never a direct approvals read', async () => {
  const store = fakeStore({ who: WHO.op, staff: { role: 'operator', powers: { c2: ['approve'] } }, counts: { 'approvals:c2': 3 } });
  const src = L.createShellSource(store, { now: () => NOW });
  await src.load();
  const b = await src.badges('c2');
  assert.deepEqual(b, { today: { n: 3, urgent: true } });
  assert.deepEqual(store.calls.filter((c) => c[0] === 'waiting'), [['waiting', { cohortId: 'c2', states: ['Waiting'] }]]);
  assert.ok(!store.calls.some((c) => c[0] === 'count' && c[1] === 'approvals'));
});
