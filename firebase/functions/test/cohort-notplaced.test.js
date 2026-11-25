// node --test test/cohort-notplaced.test.js   The Not placed flow (src/cohort/notplaced.js, task T19), offline: a small
// in-memory Firestore with transactions and queries, a fake scheduler, a fake event writer. No emulator, no network.
//
// shared/ reaches the functions through tools/bundle-shared.mjs. Until the coordinator runs it, the copy in
// firebase/functions/shared/ has no logic/, settings.js or time.js, so this file points those imports at the repo's
// shared/ when the copy is missing (a resolve hook; once the copy exists the hook changes nothing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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

const NP = await import('../src/cohort/notplaced.js');
const { createNotPlaced, buildChoices, normMode, NotPlacedError, TEMPLATES, JOB_PICK_DUE, requestIdFor, approvalIdFor } = NP;
const { jobKey } = await import('../src/cohort/keys.js');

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
  const docRef = (path) => ({ path, id: path.split('/').pop(), kind: 'doc', get: async () => snap(path) });
  const query = (coll, filters = []) => ({
    kind: 'query',
    where: (f, op, v) => query(coll, [...filters, [f, op, v]]),
    get: async () => runQuery(coll, filters),
  });
  const runQuery = (coll, filters) => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${coll}/`) && k.split('/').length === 2)
      .filter((k) => filters.every(([f, op, v]) => (op === 'in' ? v.includes(store.get(k)[f]) : store.get(k)[f] === v)))
      .sort()
      .map(snap);
    return { docs, size: docs.length, empty: !docs.length };
  };
  const write = (path, d, opts) => store.set(path, opts?.merge && store.has(path) ? merge(store.get(path), d) : clone(d));
  const noUndefined = (d, path) => {
    JSON.stringify(d, (k, v) => {
      if (v === undefined) throw new Error(`undefined value at ${path}.${k}`);
      return v;
    });
  };
  const db = {
    store,
    collection: (c) => ({ doc: (id) => docRef(`${c}/${id ?? `auto${++auto}`}`), ...query(c) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return r.kind === 'doc' ? snap(r.path) : r.get();
        },
        set: (r, d, opts) => {
          noUndefined(d, r.path);
          writes.push(['set', r.path, d, opts]);
        },
        create: (r, d) => {
          noUndefined(d, r.path);
          if (store.has(r.path) || writes.some((w) => w[1] === r.path)) {
            const e = new Error('already exists');
            e.code = 6;
            throw e;
          }
          writes.push(['create', r.path, d]);
        },
      };
      const out = await fn(tx);
      for (const [, p, d, o] of writes) write(p, d, o);
      return out;
    },
    data: (path) => (store.has(path) ? clone(store.get(path)) : undefined),
    list: (coll) => [...store.keys()].filter((k) => k.startsWith(`${coll}/`)).map((k) => ({ id: k.split('/')[1], ...store.get(k) })),
  };
  return db;
}

// ---------- the world ----------
const HOUR = 3600000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const C = 'c-test';
const T0 = Date.parse('2026-12-15T13:30:00Z'); // the first Tuesday session: 7:00 pm IST, 1:30 pm GMT
const NOW = T0 - DAY;

function session(groupId, n, startAt, status = 'Scheduled') {
  return { cohortId: C, groupId, number: n, startsAt: startAt, durationMin: 120, status, version: 1 };
}
function seed({ settings = {}, tBMembers = 7, extra = {} } = {}) {
  const uids = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}`);
  const s = {
    [`cohorts/${C}`]: {
      name: 'Test cohort',
      homeZone: 'Asia/Kolkata',
      testMode: true,
      tracks: [
        { id: 'technical', name: 'Technical AI Safety' },
        { id: 'governance', name: 'AI Governance' },
      ],
      settings,
    },
    'groups/tA': { cohortId: C, trackId: 'technical', name: 'Group A', status: 'Published', facilitatorUids: ['fa'], memberUids: uids('a', 8), capacity: 8, schedule: { weekday: 1, startLocal: '19:00', tz: 'Asia/Kolkata', durationMin: 120 } },
    'groups/tB': { cohortId: C, trackId: 'technical', name: 'Group B', status: 'Published', facilitatorUids: ['fb1', 'fb2'], memberUids: uids('b', tBMembers), capacity: 8, schedule: { weekday: 1, startLocal: '19:00', tz: 'Asia/Kolkata', durationMin: 120 } },
    'groups/tC': { cohortId: C, trackId: 'technical', name: 'Group C', status: 'Published', facilitatorUids: ['fc'], memberUids: uids('c', 5), capacity: 8, schedule: { weekday: 5, startLocal: '10:00', tz: 'Asia/Kolkata', durationMin: 120 } },
    'groups/gA': { cohortId: C, trackId: 'governance', name: 'Group G', status: 'Published', facilitatorUids: ['fg'], memberUids: uids('g', 4), capacity: 7, schedule: { weekday: 1, startLocal: '19:00', tz: 'Asia/Kolkata', durationMin: 120 } },
    [`members/${C}_p1`]: { cohortId: C, uid: 'p1', role: 'participant', trackId: 'technical', status: 'Confirmed', groupId: null, tz: 'Europe/London', availability: ['tue-13:00', 'tue-13:30', 'tue-14:00', 'tue-14:30', 'tue-15:00', 'tue-15:30'] },
    [`members/${C}_fb1`]: { cohortId: C, uid: 'fb1', role: 'facilitator', trackId: 'technical', status: 'Assigned', tz: 'Asia/Karachi' },
    ...extra,
  };
  for (let n = 1; n <= 6; n++) {
    s[`sessions/tA-${n}`] = session('tA', n, T0 + (n - 1) * WEEK);
    s[`sessions/tB-${n}`] = session('tB', n, T0 + (n - 1) * WEEK);
    s[`sessions/tC-${n}`] = session('tC', n, T0 + 3 * DAY - 9 * HOUR + (n - 1) * WEEK); // Friday 10:00 IST
    s[`sessions/gA-${n}`] = session('gA', n, T0 + (n - 1) * WEEK);
  }
  return s;
}

function rig(opts = {}) {
  const db = fakeDb(seed(opts));
  const events = [];
  const tasks = [];
  const calls = [];
  let clock = opts.now ?? NOW;
  const np = createNotPlaced({
    db,
    writeEvent: (tx, input) => {
      events.push(input);
      tx.set(db.collection('events').doc(), { ...input, actor: input.actor });
    },
    scheduler: { enqueue: async (t) => tasks.push(t) },
    now: () => clock,
    stamp: (t) => new Date(t).toISOString(),
    calendar: { addGuest: async (a) => calls.push(['calendar', a]) },
    slack: { invite: async (a) => calls.push(['slack', a]) },
    offerNextCohort: async (a) => calls.push(['next', a]) && true,
    log: { warn() {} },
  });
  return { db, np, events, tasks, calls, setNow: (t) => (clock = t) };
}
const M = `${C}_p1`;
// team members sign in with a second factor (LOGIC 4.2 twoStep)
const team = (uid, extra = {}) => ({ uid, token: { email_verified: true, firebase: { sign_in_second_factor: 'totp' }, ...extra } });
const reason = (fn) => async () => {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof NotPlacedError, e.stack);
    return e.reason;
  }
  return 'no error';
};
const fails = async (fn, why) => assert.equal(await reason(fn)(), why);

// ---------- pure ----------

test('modes: stored either way, read the same', () => {
  assert.equal(normMode('Automatic'), 'automatic');
  assert.equal(normMode('AskFirst'), 'ask');
  assert.equal(normMode('ask'), 'ask');
  assert.equal(normMode('Off'), 'off');
  assert.equal(normMode('maybe'), null);
});

test('choices: own track only, full groups left out, fitting hours first, times in the person zone', () => {
  const db = fakeDb(seed());
  const groups = db.list('groups');
  const sessions = db.list('sessions');
  const member = db.data(`members/${M}`);
  const cohort = db.data(`cohorts/${C}`);
  const list = buildChoices({ member, cohort, groups, sessions, now: NOW, homeZone: 'Asia/Kolkata' });
  assert.deepEqual(list.map((c) => c.groupId), ['tB', 'tC']); // tA is full, gA is Governance
  assert.equal(list[0].fits, true);
  assert.equal(list[1].fits, false);
  assert.equal(list[0].seatsLeft, 1);
  assert.equal(list[0].when, "Tuesdays, 1:30 pm GMT (7:00 pm IST, your group's time)");
  assert.match(list[0].firstSession, /^Tue 15 Dec, 1:30 pm GMT$/);
  assert.equal(list[0].fromSessionNumber, 1);
  assert.equal(list[0].sessionsLeft, 6);
});

test('choices: a person without a zone reads the home zone; no zone at all refuses', () => {
  const db = fakeDb(seed());
  const member = { ...db.data(`members/${M}`), tz: undefined, availability: [] };
  const args = { member, cohort: db.data(`cohorts/${C}`), groups: db.list('groups'), sessions: db.list('sessions'), now: NOW };
  const list = buildChoices({ ...args, homeZone: 'Asia/Kolkata' });
  assert.equal(list.find((c) => c.groupId === 'tB').when, 'Tuesdays, 7:00 pm IST');
  assert.deepEqual(list.map((c) => c.groupId), ['tC', 'tB']); // no free hours: most seats first
  assert.throws(() => buildChoices({ ...args, homeZone: null }), (e) => e.reason === 'no-zone');
});

test('choices: a group with no session left is not offered; started sessions move the first one on', () => {
  const db = fakeDb(seed());
  const args = { member: db.data(`members/${M}`), cohort: db.data(`cohorts/${C}`), groups: db.list('groups'), sessions: db.list('sessions'), homeZone: 'Asia/Kolkata' };
  const later = buildChoices({ ...args, now: T0 + 2 * WEEK + HOUR });
  assert.equal(later.find((c) => c.groupId === 'tB').fromSessionNumber, 4);
  assert.equal(later.find((c) => c.groupId === 'tB').sessionsLeft, 3);
  assert.deepEqual(buildChoices({ ...args, now: T0 + 6 * WEEK }), []);
});

// ---------- the round ----------

test('start: Confirmed to NotPlaced, request, one choice email in test mode, the pick timer, events', async () => {
  const { db, np, events, tasks } = rig();
  const out = await np.start({ memberId: M, reason: 'publish' });
  assert.equal(out.why, 'choicesSent');
  assert.equal(db.data(`members/${M}`).status, 'NotPlaced');
  const req = db.data(`requests/${requestIdFor(M)}`);
  assert.equal(req.kind, 'notPlaced');
  assert.equal(req.status, 'Submitted');
  assert.equal(req.requesterUid, 'p1');
  assert.equal(req.version, 1);
  assert.deepEqual(req.payload.choiceIds, ['tB', 'tC']);
  const mails = db.list('outbox');
  assert.equal(mails.length, 1);
  assert.equal(mails[0].templateKey, TEMPLATES.choice);
  assert.equal(mails[0].testMode, true);
  assert.equal(mails[0].zoneUsed, 'Europe/London');
  assert.equal(mails[0].data.groups.length, 2);
  assert.equal(mails[0].data.groups[0].startAt, new Date(T0).toISOString(), 'the instant: T22 writes it in their zone');
  assert.equal(mails[0].data.groups[0].groupZone, 'Asia/Kolkata');
  assert.equal(mails[0].data.groups[0].sessionMinutes, 120);
  assert.equal(mails[0].data.pickBy, new Date(NOW + 3 * DAY).toISOString());
  assert.equal(mails[0].data.choosePath, `/account/choose-group?cohort=${C}`);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].key, jobKey(requestIdFor(M), JOB_PICK_DUE, 1));
  assert.equal(tasks[0].runAt.getTime(), NOW + 3 * DAY); // notPlaced.pickDays, no clock change in London in December
  assert.deepEqual(events.map((e) => e.type), ['placement.notPlaced', 'placement.choiceSent']);
  assert.equal(events[0].actor, 'system');
});

test('start: a late joiner is logged as one; a second round bumps the version and sends a new email', async () => {
  const { db, np, events } = rig();
  await np.start({ memberId: M, reason: 'lateJoiner' });
  assert.equal(events[0].type, 'placement.lateJoiner');
  await np.start({ memberId: M, reason: 'hoursChanged' });
  assert.equal(db.data(`requests/${requestIdFor(M)}`).version, 2);
  assert.equal(db.data(`requests/${requestIdFor(M)}`).payload.round, 2);
  assert.equal(db.list('outbox').length, 2);
});

test('start: refused for a placed person, a facilitator, a missing record', async () => {
  const { np, db } = rig();
  db.store.set(`members/${M}`, { ...db.data(`members/${M}`), status: 'Placed' });
  await fails(() => np.start({ memberId: M }), 'wrong-state');
  await fails(() => np.start({ memberId: `${C}_fb1` }), 'not-participant');
  await fails(() => np.start({ memberId: `${C}_nobody` }), 'no-member');
});

test('start: Ask me first holds the email for the team; nothing is sent and no timer runs', async () => {
  const { db, np, tasks } = rig({ settings: { 'auto.notPlacedChoice': 'ask', automations: { 'auto.notPlacedChoice': 'AskFirst' } } });
  const out = await np.start({ memberId: M });
  assert.equal(out.why, 'choiceEmailHeld');
  assert.equal(db.list('outbox').length, 0);
  assert.equal(tasks.length, 0);
  const a = db.data(`approvals/${approvalIdFor(M)}`);
  assert.equal(a.kind, 'notPlaced');
  assert.equal(a.step, 'choiceEmail');
  assert.equal(a.state, 'Waiting');
  assert.equal(a.powerNeeded, 'groups');
  assert.equal(db.data(`requests/${requestIdFor(M)}`).status, 'WaitingForTeam');
});

test('start: Off sends nothing and makes no Needs you item (the team places from Times and groups)', async () => {
  const { db, np, tasks } = rig({ settings: { 'auto.notPlacedChoice': 'off', automations: { 'auto.notPlacedChoice': 'Off' } } });
  const out = await np.start({ memberId: M });
  assert.equal(out.why, 'choiceEmailOff');
  assert.equal(db.list('outbox').length, 0);
  assert.equal(db.list('approvals').length, 0);
  assert.equal(tasks.length, 0);
});

test('start: no group of the track has a seat goes straight to the team with more hours and next cohort', async () => {
  const { db, np } = rig({ tBMembers: 8, extra: { 'groups/tC': { cohortId: C, trackId: 'technical', name: 'Group C', status: 'Published', facilitatorUids: [], memberUids: ['x1'], capacity: 1 } } });
  const out = await np.start({ memberId: M });
  assert.equal(out.why, 'noSeat');
  const a = db.data(`approvals/${approvalIdFor(M)}`);
  assert.equal(a.step, 'noSeat');
  assert.deepEqual(a.options.map((o) => o.kind), ['askMoreHours', 'nextCohort']);
  assert.equal(db.list('outbox').length, 0);
});

// ---------- the pick ----------

test('pick: placed at once, seat taken, sessions before theirs not held for them, emails in each zone, hooks', async () => {
  const { db, np, events, calls, setNow } = rig();
  await np.start({ memberId: M });
  setNow(T0 + WEEK + HOUR); // sessions 1 and 2 have started
  const out = await np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  assert.equal(out.state, 'placed');
  assert.equal(out.fromSessionNumber, 3);
  const m = db.data(`members/${M}`);
  assert.equal(m.status, 'Placed');
  assert.equal(m.groupId, 'tB');
  assert.ok(db.data('groups/tB').memberUids.includes('p1'));
  const req = db.data(`requests/${requestIdFor(M)}`);
  assert.equal(req.status, 'Effective');
  assert.deepEqual(req.payload.notHeldForThem, [1, 2]);
  const placed = events.find((e) => e.type === 'placement.pick');
  assert.deepEqual(placed.actor, { uid: 'p1', role: 'participant' });
  assert.deepEqual(placed.after.notHeldForThem, [1, 2]);
  const mails = db.list('outbox').filter((x) => x.templateKey !== TEMPLATES.choice);
  assert.deepEqual(mails.map((x) => [x.templateKey, x.toPersonId, x.zoneUsed]).sort(), [
    [TEMPLATES.placed, 'p1', 'Europe/London'],
    [TEMPLATES.facilitator, 'fb1', 'Asia/Karachi'],
    [TEMPLATES.facilitator, 'fb2', 'Asia/Kolkata'], // no record zone: the group's zone
  ]);
  assert.equal(mails.find((x) => x.toPersonId === 'p1').data.lateJoin, true);
  assert.deepEqual(calls.map((c) => c[0]), ['calendar', 'slack']);
  assert.equal(calls[0][1].fromSessionNumber, 3);
});

test('pick: own track only, a full group, a group not offered, before any round, twice', async () => {
  const { np, db } = rig();
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' }), 'wrong-state'); // still Confirmed
  await np.start({ memberId: M });
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'gA' }), 'other-track');
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'tA' }), 'seat-gone');
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'nope' }), 'no-group');
  await np.pick({ uid: 'p1', cohortId: C, groupId: 'tC' });
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' }), 'wrong-state');
  assert.equal(db.data('groups/tB').memberUids.length, 7);
});

test('pick: the seat is checked at write time (someone else took the last seat)', async () => {
  const { np, db } = rig();
  await np.start({ memberId: M });
  const g = db.data('groups/tB');
  db.store.set('groups/tB', { ...g, memberUids: [...g.memberUids, 'other'] });
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' }), 'seat-gone');
  assert.equal(db.data(`members/${M}`).status, 'NotPlaced');
});

test('pick: refused while the team holds the choice email', async () => {
  const { np } = rig({ settings: { 'auto.notPlacedChoice': 'ask', automations: { 'auto.notPlacedChoice': 'AskFirst' } } });
  await np.start({ memberId: M });
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' }), 'not-a-choice');
});

test('pick with Ask me first: held for the team; approve needs groups and approve, then places', async () => {
  const askPick = { 'auto.assignPick': 'ask', automations: { 'auto.assignPick': 'AskFirst' } };
  const ops = {
    'staff/op1': { role: 'operator', powers: { [C]: ['groups'] } },
    'staff/op2': { role: 'operator', powers: { [C]: ['groups'], '*': ['approve'] } },
  };
  const { np, db } = rig({ settings: askPick, extra: ops });
  await np.start({ memberId: M });
  const held = await np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  assert.equal(held.state, 'waiting');
  assert.equal(db.data(`members/${M}`).status, 'NotPlaced');
  assert.equal(db.data(`approvals/${approvalIdFor(M)}`).step, 'pick');
  await fails(() => np.pick({ uid: 'p1', cohortId: C, groupId: 'tC' }), 'already-picked');
  await fails(() => np.decide({ auth: team('op1'), memberId: M, option: 'approvePick' }), 'not-team');
  const out = await np.decide({ auth: team('op2'), memberId: M, option: 'approvePick' });
  assert.equal(out.state, 'placed');
  assert.equal(db.data(`members/${M}`).groupId, 'tB');
  assert.equal(db.data(`approvals/${approvalIdFor(M)}`).state, 'Done');
  assert.equal(db.data(`requests/${requestIdFor(M)}`).decidedBy, 'op2');
});

test('decline a held pick: a fresh round of choices goes out', async () => {
  const { np, db } = rig({ settings: { 'auto.assignPick': 'ask', automations: { 'auto.assignPick': 'AskFirst' } }, extra: { 'staff/ad': { role: 'admin' } } });
  await np.start({ memberId: M });
  await np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  const out = await np.decide({ auth: team('ad'), memberId: M, option: 'declinePick' });
  assert.equal(out.why, 'choicesSent');
  assert.equal(db.data(`requests/${requestIdFor(M)}`).payload.pickedGroupId, null);
  assert.equal(db.list('outbox').filter((x) => x.templateKey === TEMPLATES.choice).length, 2);
});

// ---------- E24a and the team ----------

test('no pick in time: an old timer does nothing; the current one makes the Needs you item with the closest group', async () => {
  const { np, db, tasks } = rig();
  await np.start({ memberId: M });
  await np.start({ memberId: M, reason: 'hoursChanged' });
  const [old, cur] = tasks;
  assert.deepEqual(await np.onPickDue(old.data), { done: false, why: 'stale' });
  const out = await np.onPickDue(cur.data);
  assert.equal(out.done, true);
  assert.equal(out.closest, 'tB');
  const a = db.data(`approvals/${approvalIdFor(M)}`);
  assert.equal(a.step, 'noPick');
  assert.deepEqual(a.options, [{ kind: 'place', groupId: 'tB' }, { kind: 'askMoreHours' }, { kind: 'nextCohort' }]);
  assert.equal(db.data(`requests/${requestIdFor(M)}`).status, 'WaitingForTeam');
  // a late pick still works and closes the item
  await np.pick({ uid: 'p1', cohortId: C, groupId: 'tC' });
  assert.equal(db.data(`approvals/${approvalIdFor(M)}`).state, 'Done');
});

test('no pick in time: nothing when the person was placed meanwhile', async () => {
  const { np, tasks } = rig();
  await np.start({ memberId: M });
  await np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  assert.equal((await np.onPickDue(tasks[0].data)).done, false);
});

test('team: place in a full group only with one seat over, by a team member with groups', async () => {
  const { np, db } = rig({ extra: { 'staff/op1': { role: 'operator', powers: { [C]: ['groups'] } }, 'staff/op9': { role: 'operator', powers: { other: ['groups'] } } } });
  await np.start({ memberId: M });
  await fails(() => np.decide({ auth: team('op9'), memberId: M, option: 'place', groupId: 'tA' }), 'not-team');
  await fails(() => np.decide({ auth: team('op1'), memberId: M, option: 'place', groupId: 'tA' }), 'seat-gone');
  await fails(() => np.decide({ auth: team('op1'), memberId: M, option: 'place', groupId: 'gA' }), 'other-track');
  const out = await np.decide({ auth: team('op1'), memberId: M, option: 'place', groupId: 'tA', overCapacity: true });
  assert.equal(out.groupId, 'tA');
  assert.equal(db.data('groups/tA').memberUids.length, 9);
});

test('team: ask for more hours, not now, next cohort', async () => {
  const { np, db, tasks, calls } = rig({ extra: { 'staff/ad': { role: 'admin' } } });
  await np.start({ memberId: M });
  await np.onPickDue(tasks[0].data);
  const snooze = await np.decide({ auth: team('ad'), memberId: M, option: 'notNow' });
  assert.equal(Date.parse(snooze.askAgainAt), NOW + 2 * DAY);
  await fails(() => np.decide({ auth: team('ad'), memberId: M, option: 'askMoreHours' }), 'nothing-waiting');
  await np.start({ memberId: M, reason: 'askAgain' }); // the team starts a new round (a publish retry would not, M4)
  await np.onPickDue(tasks[1].data);
  await np.decide({ auth: team('ad'), memberId: M, option: 'askMoreHours' });
  assert.equal(db.list('outbox').filter((x) => x.templateKey === TEMPLATES.moreHours).length, 1);
  await np.decide({ auth: team('ad'), memberId: M, option: 'nextCohort' });
  assert.equal(calls.at(-1)[0], 'next');
  assert.equal(calls.at(-1)[1].uid, 'p1');
  await fails(() => np.decide({ auth: team('ad'), memberId: M, option: 'shrug' }), 'bad-option');
});

// ---------- the page's data and the callables ----------

test('the page: choose with live choices, waiting, team, placed', async () => {
  const { np } = rig({ settings: { 'auto.assignPick': 'ask', automations: { 'auto.assignPick': 'AskFirst' } } });
  assert.equal((await np.choicesFor({ uid: 'p1', cohortId: C })).state, 'none');
  await np.start({ memberId: M });
  const v = await np.choicesFor({ uid: 'p1', cohortId: C });
  assert.equal(v.state, 'choose');
  assert.equal(v.track, 'Technical AI Safety');
  assert.equal(v.zone, 'Europe/London');
  assert.deepEqual(Object.keys(v.choices[0]).sort(), ['firstSession', 'fits', 'fromSessionNumber', 'groupId', 'name', 'seatsLeft', 'sessionCount', 'sessionsLeft', 'when']);
  assert.match(v.pickBy, /GMT$/);
  await np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  assert.equal((await np.choicesFor({ uid: 'p1', cohortId: C })).state, 'waiting');
});

test('callables: signed in with a verified email, a clean cohort id', async () => {
  const { np } = rig();
  await fails(() => np.callables.notPlacedChoices({ data: { cohortId: C } }), 'sign-in');
  await fails(() => np.callables.notPlacedChoices({ auth: { uid: 'p1', token: {} }, data: { cohortId: C } }), 'verify-email');
  await fails(() => np.callables.notPlacedChoices({ auth: team('p1'), data: { cohortId: '../x' } }), 'no-cohort');
  await np.start({ memberId: M });
  const r = await np.callables.notPlacedPick({ auth: team('p1'), data: { cohortId: C, groupId: 'tC' } });
  assert.equal(r.state, 'placed');
  // someone else can not pick for p1: their own record is looked up by their uid
  await fails(() => np.callables.notPlacedPick({ auth: team('p2'), data: { cohortId: C, groupId: 'tB' } }), 'no-member');
});

test('house rules: no em or en dashes, no fixed zone or date in the module', () => {
  const src = readFileSync(join(HERE, '..', 'src', 'cohort', 'notplaced.js'), 'utf8');
  assert.ok(!/[\u2014\u2013]/.test(src));
  assert.ok(!/Asia\/|Europe\/|America\//.test(src));
  assert.ok(!/\b20\d\d-\d\d-\d\d\b/.test(src));
});

test('the outbox refuses the same message twice', async () => {
  const { np, db } = rig();
  await np.start({ memberId: M });
  db.store.delete(`requests/${requestIdFor(M)}`); // as if the round was lost but its email was not
  db.store.set(`outbox/${TEMPLATES.choice}:${requestIdFor(M)}:1`, { status: 'Sent' });
  await assert.rejects(() => np.start({ memberId: M }), /already exists/);
  assert.ok(existsSync(join(HERE, '..', 'src', 'cohort', 'notplaced.js')));
});

// ---------- G19 fixes ----------

test('G19 M4: a retried publish or late joiner start keeps the round: one email, one timer key, same version', async () => {
  const { db, np, tasks } = rig();
  await np.start({ memberId: M, reason: 'publish' });
  const again = await np.start({ memberId: M, reason: 'publish' });
  assert.equal(again.already, true);
  await np.start({ memberId: M, reason: 'lateJoiner' });
  assert.equal(db.data(`requests/${requestIdFor(M)}`).version, 1);
  assert.equal(db.list('outbox').length, 1);
  assert.equal(new Set(tasks.map((t) => t.key)).size, 1, 'the timer re-armed under the same key');
});

test('G19 H1: a cohort with no testMode field queues its emails in test mode', async () => {
  const { db, np } = rig();
  const c = db.data(`cohorts/${C}`);
  delete c.testMode;
  db.store.set(`cohorts/${C}`, c);
  await np.start({ memberId: M });
  assert.equal(db.list('outbox')[0].testMode, true);
});

test('G19 L1: a group with no session length anywhere reads sessionLengthMin, not an unknown key', () => {
  const db = fakeDb(seed());
  const groups = db.list('groups').map((g) => ({ ...g, schedule: { ...g.schedule, durationMin: undefined } }));
  const sessions = db.list('sessions').map((s) => ({ ...s, durationMin: undefined }));
  const list = buildChoices({ member: db.data(`members/${M}`), cohort: db.data(`cohorts/${C}`), groups, sessions, now: NOW, homeZone: 'Asia/Kolkata' });
  assert.ok(list.length > 0);
  assert.ok(list.every((c) => Number.isInteger(c.minutes) && c.minutes > 0));
});

test('G19 H6: an operator without 2-step, or after the cohort access ended, cannot place anyone', async () => {
  const staff = { 'staff/op1': { role: 'operator', powers: { [C]: ['groups'] } } };
  const r = rig({ extra: staff });
  await r.np.start({ memberId: M });
  await fails(() => r.np.decide({ auth: { uid: 'op1', token: { email_verified: true } }, memberId: M, option: 'place', groupId: 'tB' }), 'not-team');
  const ended = rig({ extra: staff });
  const c = ended.db.data(`cohorts/${C}`);
  ended.db.store.set(`cohorts/${C}`, { ...c, accessEndsAt: new Date(NOW - DAY).toISOString() });
  await ended.np.start({ memberId: M });
  await fails(() => ended.np.decide({ auth: team('op1'), memberId: M, option: 'place', groupId: 'tB' }), 'not-team');
  assert.equal((await r.np.decide({ auth: team('op1'), memberId: M, option: 'place', groupId: 'tB' })).groupId, 'tB');
});

test('G19 RULES-ATTACK C1 and C3: an unverified email is not the team; an operator never places themselves', async () => {
  const staff = { 'staff/ad': { role: 'admin' }, 'staff/p1': { role: 'operator', powers: { [C]: ['groups'] } } };
  const r = rig({ extra: staff });
  await r.np.start({ memberId: M });
  await fails(() => r.np.decide({ auth: { uid: 'ad', token: { email_verified: false } }, memberId: M, option: 'place', groupId: 'tB' }), 'not-team');
  // p1 is both the Not placed participant and an operator with groups in this cohort
  await fails(() => r.np.decide({ auth: team('p1'), memberId: M, option: 'place', groupId: 'tB' }), 'conflict');
});

// sim S1: the facilitators' "new member" email failed in the mail builder, "memberName is missing"
test('pick: the facilitators are told the new member by name (cohort-facilitator-new-member needs memberName)', async () => {
  const { db, np } = rig({ extra: { 'users/p1': { name: 'Meera Iyer' } } });
  await np.start({ memberId: M });
  await np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  const notices = db.list('outbox').filter((x) => x.templateKey === TEMPLATES.facilitator);
  assert.deepEqual(notices.map((x) => x.toPersonId).sort(), ['fb1', 'fb2']);
  for (const n of notices) assert.equal(n.data.memberName, 'Meera Iyer');
  // a person with no name on record is named from their email address, never "A new member" (owner answer 4)
  const r2 = rig({ extra: { 'users/p1': { email: 'asha.verma@example.org' } } });
  await r2.np.start({ memberId: M });
  await r2.np.pick({ uid: 'p1', cohortId: C, groupId: 'tB' });
  for (const n of r2.db.list('outbox').filter((x) => x.templateKey === TEMPLATES.facilitator)) assert.equal(n.data.memberName, 'Asha Verma');
});
