// node --test test/cohort-events.test.js   (offline: a small in-memory Firestore below, no emulator, no network)
// Covers src/cohort/keys.js and src/cohort/events.js (task T02).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FieldValue } from 'firebase-admin/firestore';

// Until tools/bundle-shared.mjs copies the v2 schemas into firebase/functions/shared/, load a missing copy from the
// repo's shared/ (the source of that copy). Once the copy is there this does nothing.
const BUNDLED = pathToFileURL(fileURLToPath(new URL('../shared/', import.meta.url))).href;
const SOURCE = pathToFileURL(fileURLToPath(new URL('../../../shared/', import.meta.url))).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /^\.\.?\//.test(spec)) {
      const url = new URL(spec, ctx.parentURL).href;
      if (url.startsWith(BUNDLED) && !existsSync(fileURLToPath(url))) return next(SOURCE + url.slice(BUNDLED.length), ctx);
    }
    return next(spec, ctx);
  },
});

const keys = await import('../src/cohort/keys.js');
const ev = await import('../src/cohort/events.js');

// ---------- a fake Firestore: just what events.js uses ----------
const ts = (ms) => ({ toMillis: () => ms, isEqual: (o) => o && o.toMillis && o.toMillis() === ms });
const isServerTime = (v) => v && typeof v.isEqual === 'function' && v.isEqual(FieldValue.serverTimestamp());

function fakeDb({ clock = 1_000 } = {}) {
  const store = new Map();
  let auto = 0;
  let now = clock;
  const stamp = (d) => (d && isServerTime(d.at) ? { ...d, at: ts((now += 1)) } : d);
  const snap = (path) => ({ id: path.split('/').pop(), exists: store.has(path), data: () => (store.has(path) ? { ...store.get(path) } : undefined) });
  const ref = (path) => ({ path, id: path.split('/').pop() });
  const ms = (v) => (v instanceof Date ? v.getTime() : v.toMillis());
  const query = (coll, s) => ({
    where: (f, op, v) => query(coll, { ...s, where: [...s.where, [f, op, v]] }),
    orderBy: (f, dir) => query(coll, { ...s, order: [...s.order, [typeof f === 'string' ? f : '__name__', dir]] }),
    startAfter: (at, id) => query(coll, { ...s, after: { at: ms(at), id } }),
    limit: (n) => query(coll, { ...s, limit: n }),
    get: async () => {
      s.calls.push(s);
      assert.deepEqual(s.order, [['at', 'desc'], ['__name__', 'desc']], 'timelines order by at, then id');
      let docs = [...store.keys()]
        .filter((k) => k.startsWith(`${coll}/`))
        .map((k) => ({ id: k.split('/')[1], d: store.get(k) }))
        .filter(({ d }) => s.where.every(([f, op, v]) => (op === 'in' ? v.includes(d[f]) : d[f] === v)));
      docs.sort((x, y) => y.d.at.toMillis() - x.d.at.toMillis() || (x.id < y.id ? 1 : -1));
      if (s.after) docs = docs.filter(({ id, d }) => d.at.toMillis() < s.after.at || (d.at.toMillis() === s.after.at && id < s.after.id));
      docs = docs.slice(0, s.limit ?? Infinity).map(({ id }) => snap(`${coll}/${id}`));
      return { docs };
    },
  });
  const calls = [];
  const db = {
    store,
    calls,
    collection: (c) => ({
      doc: (id) => ref(`${c}/${id ?? `auto${String((auto += 1)).padStart(4, '0')}`}`),
      ...query(c, { where: [], order: [], calls }),
    }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write');
          return snap(r.path);
        },
        set: (r, d) => writes.push(['set', r.path, d]),
        create: (r, d) => writes.push(['create', r.path, d]),
      };
      const out = await fn(tx);
      for (const [kind, p] of writes) if (kind === 'create' && store.has(p)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
      for (const [, p, d] of writes) store.set(p, stamp(d));
      return out;
    },
    put(id, d) {
      store.set(`events/${id}`, d);
    },
  };
  return db;
}

const base = { cohortId: 'cohort-3', type: 'member.statusChanged', actor: { uid: 'adm1', role: 'admin' }, object: 'members/cohort-3_u1' };

// ---------- keys.js ----------

test('jobKey makes {objectId}:{job}:{version} and parseJobKey reads it back', () => {
  const k = keys.jobKey('sess_42', 'feedbackOpen', 3);
  assert.equal(k, 'sess_42:feedbackOpen:3');
  assert.deepEqual(keys.parseJobKey(k), { objectId: 'sess_42', job: 'feedbackOpen', version: 3 });
  assert.equal(keys.jobKey('cohort-3_uAbc', 'reminder24h', 0), 'cohort-3_uAbc:reminder24h:0');
});

test('jobKey refuses bad parts', () => {
  for (const args of [
    ['', 'a', 1],
    ['a:b', 'job', 1],
    ['a/b', 'job', 1],
    ['x', 'Job', 1],
    ['x', 'job.x', 1],
    ['x', 'job', -1],
    ['x', 'job', 1.5],
    ['x', 'job', '1'],
    ['x', 'job', undefined],
  ]) {
    assert.throws(() => keys.jobKey(...args), TypeError, JSON.stringify(args));
  }
});

test('parseJobKey returns null for anything that is not a key', () => {
  for (const k of [null, 5, '', 'a:b', 'a:b:c:d', 'a:Job:1', 'a:job:01', 'a:job:-1', 'a:job:1.0', 'a b:job:1', 'a:job:99999999999999999']) {
    assert.equal(keys.parseJobKey(k), null, String(k));
  }
});

test('isCurrent: a job from an old version does nothing (I42)', () => {
  const k = keys.jobKey('inst_7', 'windowOpen', 2);
  assert.equal(keys.isCurrent(k, 2), true);
  assert.equal(keys.isCurrent(k, 3), false);
  assert.equal(keys.isCurrent(keys.jobKey('inst_7', 'windowOpen', 0), undefined), true, 'no version field = 0');
  assert.equal(keys.isCurrent('garbage', 0), false);
  assert.equal(keys.isCurrent(keys.parseJobKey(k), 2), true);
});

test('nextVersion bumps, an absent version counts as 0', () => {
  assert.equal(keys.nextVersion(undefined), 1);
  assert.equal(keys.nextVersion(4), 5);
  assert.throws(() => keys.nextVersion(-2), TypeError);
});

test('dedupeKey: template, object, version, and the recipient when given (I31)', () => {
  assert.equal(keys.dedupeKey('offer', 'off_1', 0), 'offer:off_1:0');
  const a = keys.dedupeKey('groupAnnounced', 'grp_A', 2, 'u1');
  const b = keys.dedupeKey('groupAnnounced', 'grp_A', 2, 'u2');
  assert.equal(a, 'groupAnnounced:grp_A:2:u1');
  assert.notEqual(a, b, 'two people in one group each get the announcement');
  assert.notEqual(keys.dedupeKey('groupAnnounced', 'grp_A', 3, 'u1'), a, 'a new version is a new message');
  assert.throws(() => keys.dedupeKey('group announced', 'grp_A', 2), TypeError);
  assert.throws(() => keys.dedupeKey('offer', 'off_1', 0, 'a:b'), TypeError);
});

test('calendarRequestId is stable per instance and version (E21)', () => {
  assert.equal(keys.calendarRequestId('inst_7', 4), 'inst_7-v4');
  assert.equal(keys.calendarRequestId('inst_7', 4), keys.calendarRequestId('inst_7', 4));
  assert.notEqual(keys.calendarRequestId('inst_7', 5), keys.calendarRequestId('inst_7', 4));
});

test('taskName: Cloud Tasks safe, unique, hash first, at most 500 characters', () => {
  const k = keys.jobKey('sess_42', 'feedbackOpen', 3);
  const n = keys.taskName(k);
  assert.match(n, /^[0-9a-f]{16}_sess_42_feedbackOpen_3$/);
  assert.equal(keys.taskName(k), n, 'stable');
  // two keys that read the same once ':' becomes '_' still get different names
  assert.notEqual(keys.taskName('a_b:job:1'), keys.taskName('a:b_job:1'));
  const long = keys.taskName(`${'x'.repeat(230)}:job:1`.repeat(3));
  assert.ok(long.length <= keys.TASK_NAME_MAX && /^[A-Za-z0-9_-]+$/.test(long));
  assert.throws(() => keys.taskName(''), TypeError);
});

test('eventIdFor: stable, a valid V2 id, different per key', () => {
  const id = keys.eventIdFor('sess_1:checkIn:1');
  assert.match(id, /^k[0-9a-f]{40}$/);
  assert.equal(keys.eventIdFor('sess_1:checkIn:1'), id);
  assert.notEqual(keys.eventIdFor('sess_1:checkIn:2'), id);
  assert.throws(() => keys.eventIdFor(''), TypeError);
});

// ---------- buildEvent / writeEvent ----------

test('buildEvent makes the eventDoc shape from the friendly input', () => {
  const at = ts(5);
  const d = ev.buildEvent({ ...base, actor: { uid: 'op1', role: 'operator', power: 'people' }, before: { status: 'Invited' }, after: { status: 'Active' }, reason: 'confirmed' }, at);
  assert.deepEqual(d, {
    cohortId: 'cohort-3',
    type: 'member.statusChanged',
    actorUid: 'op1',
    actorRole: 'operator',
    power: 'people',
    objectRef: 'members/cohort-3_u1',
    before: { status: 'Invited' },
    after: { status: 'Active' },
    at,
    reason: 'confirmed',
  });
});

test("actor 'system' and { system: true } both log as the system", () => {
  for (const actor of ['system', { system: true }]) {
    const d = ev.buildEvent({ ...base, actor }, ts(1));
    assert.equal(d.actorUid, 'system');
    assert.equal(d.actorRole, 'system');
  }
});

test('object may be a string, a DocumentReference or { collection, id }', () => {
  assert.equal(ev.buildEvent({ ...base, object: { path: 'sessions/s1', id: 's1' } }, ts(1)).objectRef, 'sessions/s1');
  assert.equal(ev.buildEvent({ ...base, object: { collection: 'groups', id: 'grp_A' } }, ts(1)).objectRef, 'groups/grp_A');
  for (const object of ['sessions', 'instances/i1/visits/u1', 'sessions/a b', '', null, { id: 'x' }]) {
    assert.throws(() => ev.buildEvent({ ...base, object }, ts(1)), ev.EventError, JSON.stringify(object));
  }
});

test('the server time sentinel is the default time', () => {
  const d = ev.buildEvent(base);
  assert.ok(isServerTime(d.at));
});

test('undefined values are dropped; null before or after is kept (create, delete)', () => {
  const d = ev.buildEvent({ ...base, before: null, after: { status: 'Active', note: undefined, list: [1, undefined, 2] }, reason: undefined }, ts(1));
  assert.equal(d.before, null);
  assert.deepEqual(d.after, { status: 'Active', list: [1, 2] });
  assert.equal('reason' in d, false);
});

test('bad input is refused with an EventError listing the fields', () => {
  const cases = [
    [{ ...base, type: 'Member Status' }, 'type'],
    [{ ...base, type: 'a.b.c.d.e' }, 'type'],
    [{ ...base, cohortId: '' }, 'cohortId'],
    [{ ...base, cohortId: undefined }, 'cohortId'],
    [{ ...base, actor: { uid: 'u1', role: 'boss' } }, 'actorRole'],
    [{ ...base, actor: { uid: 'u1', power: 'everything' } }, 'power'],
    [{ ...base, before: ['x'] }, 'before'],
    [{ ...base, after: 'x' }, 'after'],
    [{ ...base, reason: 'r'.repeat(1001) }, 'reason'],
  ];
  for (const [input, path] of cases) {
    assert.throws(
      () => ev.buildEvent(input, ts(1)),
      (e) => e instanceof ev.EventError && e.code === 'invalid-event' && e.issues.some((i) => i.path === path),
      path,
    );
  }
  assert.throws(() => ev.buildEvent({ ...base, actor: undefined }, ts(1)), ev.EventError);
  assert.throws(() => ev.buildEvent({ ...base, actor: { role: 'admin' } }, ts(1)), ev.EventError);
  assert.throws(() => ev.buildEvent(null), ev.EventError);
});

test('writeEvent queues one entry in the transaction with an auto id', async () => {
  const db = fakeDb();
  const out = await db.runTransaction(async (tx) => ev.writeEvent(tx, base, { db }));
  assert.match(out.id, /^auto/);
  assert.equal(db.store.size, 1);
  const saved = db.store.get(`events/${out.id}`);
  assert.equal(saved.type, 'member.statusChanged');
  assert.equal(typeof saved.at.toMillis(), 'number', 'server time filled at commit');
});

test('writeEvent with a key uses eventIdFor(key) and create (never set)', async () => {
  const db = fakeDb();
  const key = keys.jobKey('sess_1', 'checkInReminder', 2);
  const ops = [];
  const tx = { set: (r) => ops.push(['set', r.path]), create: (r) => ops.push(['create', r.path]) };
  const out = ev.writeEvent(tx, { ...base, key }, { db });
  assert.equal(out.id, keys.eventIdFor(key));
  assert.deepEqual(ops, [['create', `events/${keys.eventIdFor(key)}`]]);
  // a batch-like object without create falls back to set
  const ops2 = [];
  ev.writeEvent({ set: (r) => ops2.push(r.path) }, { ...base, key }, { db });
  assert.deepEqual(ops2, [`events/${keys.eventIdFor(key)}`]);
});

test('writeEvent: nothing is queued when the input is bad; tx and db are required', () => {
  const db = fakeDb();
  const ops = [];
  const tx = { set: () => ops.push(1), create: () => ops.push(1) };
  assert.throws(() => ev.writeEvent(tx, { ...base, type: 'BAD' }, { db }), ev.EventError);
  assert.equal(ops.length, 0);
  assert.throws(() => ev.writeEvent(null, base, { db }), TypeError);
  assert.throws(() => ev.writeEvent(tx, base), TypeError);
});

test('a key written twice fails the second transaction (no double log)', async () => {
  const db = fakeDb();
  const key = 'grp_A:publish:1';
  await db.runTransaction(async (tx) => ev.writeEvent(tx, { ...base, key }, { db }));
  await assert.rejects(db.runTransaction(async (tx) => ev.writeEvent(tx, { ...base, key }, { db })), /ALREADY_EXISTS/);
  assert.equal(db.store.size, 1);
});

// ---------- once ----------

test('once runs the change and its event the first time, skips a retry', async () => {
  const db = fakeDb();
  const key = keys.jobKey('inst_3', 'windowClose', 1);
  let runs = 0;
  const change = async (tx, write) => {
    runs += 1;
    tx.set(db.collection('sessions').doc('inst_3'), { status: 'Closed' });
    write({ ...base, type: 'session.windowClosed', actor: 'system', object: 'sessions/inst_3' });
    return 'ok';
  };
  assert.deepEqual(await ev.once(db, key, change), { done: true, result: 'ok' });
  assert.deepEqual(await ev.once(db, key, change), { done: false, skipped: true });
  assert.equal(runs, 1);
  assert.equal(db.store.size, 2, 'one session write, one event');
  assert.ok(db.store.has(`events/${keys.eventIdFor(key)}`));
});

test('once refuses a change that logs nothing or logs twice (I28), and writes nothing', async () => {
  const db = fakeDb();
  await assert.rejects(ev.once(db, 'a:job:1', async () => {}), (e) => e.code === 'invalid-event');
  await assert.rejects(
    ev.once(db, 'a:job:2', async (tx, write) => {
      write(base);
      write(base);
    }),
    (e) => e.code === 'invalid-event',
  );
  assert.equal(db.store.size, 0);
  await assert.rejects(ev.once(db, '', async () => {}), TypeError);
});

test('alreadyDone reads the key entry', async () => {
  const db = fakeDb();
  db.put(keys.eventIdFor('x:job:1'), { at: ts(1) });
  await db.runTransaction(async (tx) => {
    assert.equal(await ev.alreadyDone(tx, db, 'x:job:1'), true);
    assert.equal(await ev.alreadyDone(tx, db, 'x:job:2'), false);
  });
});

// ---------- diff ----------

test('diff keeps only the fields that moved', () => {
  const t = ts(9);
  const before = { status: 'Invited', groupId: 'grp_A', tz: 'Asia/Kolkata', at: t, tags: ['a'], gone: 1 };
  const after = { status: 'Active', groupId: 'grp_A', tz: 'Asia/Kolkata', at: ts(9), tags: ['a'], added: true };
  assert.deepEqual(ev.diff(before, after), { before: { status: 'Invited', gone: 1 }, after: { status: 'Active', added: true } });
  assert.deepEqual(ev.diff(null, { a: 1 }), { before: null, after: { a: 1 } });
  assert.deepEqual(ev.diff({ a: 1 }, undefined), { before: { a: 1 }, after: null });
  assert.deepEqual(ev.diff({ d: new Date(1) }, { d: new Date(1) }), { before: {}, after: {} });
});

// ---------- timelines ----------

function seeded() {
  const db = fakeDb();
  const e = (id, at, d) => db.put(id, { cohortId: 'cohort-3', type: 'member.statusChanged', actorUid: 'system', at: ts(at), ...d });
  e('e01', 100, { objectRef: 'members/cohort-3_u1' });
  e('e02', 200, { objectRef: 'members/cohort-3_u1' });
  e('e03', 200, { objectRef: 'requests/r1' });
  e('e04', 300, { objectRef: 'members/cohort-2_u1', cohortId: 'cohort-2' });
  e('e05', 400, { objectRef: 'sessions/s1' });
  e('e06', 500, { objectRef: 'sessions/s1', actorUid: 'u1', actorRole: 'facilitator', type: 'session.checkIn' });
  e('e07', 600, { objectRef: 'members/cohort-3_u2' });
  e('e08', 700, { objectRef: 'groups/grp_A', actorUid: 'u1', cohortId: 'cohort-2' });
  e('e09', 800, { objectRef: 'instances/i1' });
  return db;
}
const ids = (r) => r.items.map((i) => i.id);

test('personTimeline: member records across cohorts, newest first, times as milliseconds', async () => {
  const db = seeded();
  const r = await ev.personTimeline(db, { uid: 'u1', cohortIds: ['cohort-3', 'cohort-2'] });
  assert.deepEqual(ids(r), ['e04', 'e02', 'e01']);
  assert.equal(r.items[0].at, 300);
  assert.equal(r.next, null);
  assert.deepEqual(db.calls.at(-1).where, [['objectRef', 'in', ['members/cohort-3_u1', 'members/cohort-2_u1']]]);
});

test('personTimeline: extra objects and own actions, own actions kept to the cohorts asked', async () => {
  const db = seeded();
  const r = await ev.personTimeline(db, { uid: 'u1', cohortIds: ['cohort-3'], objects: ['requests/r1'], ownActions: true });
  assert.deepEqual(ids(r), ['e06', 'e03', 'e02', 'e01'], 'e08 is u1 acting in cohort-2: left out');
  const all = await ev.personTimeline(db, { uid: 'u1', ownActions: true });
  assert.deepEqual(ids(all), ['e08', 'e06']);
  assert.deepEqual(await ev.personTimeline(db, { uid: 'u1' }), { items: [], next: null });
  await assert.rejects(ev.personTimeline(db, { uid: 'bad/uid' }), TypeError);
});

test('sessionTimeline: the session and the instance refs given', async () => {
  const db = seeded();
  assert.deepEqual(ids(await ev.sessionTimeline(db, { sessionId: 's1' })), ['e06', 'e05']);
  assert.deepEqual(ids(await ev.sessionTimeline(db, { sessionId: 's1', objects: ['instances/i1'] })), ['e09', 'e06', 'e05']);
  assert.deepEqual(db.calls.at(-2).where, [['objectRef', '==', 'sessions/s1']], 'one ref uses ==');
});

test('paging walks every entry once, ties on the same time included', async () => {
  const db = seeded();
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const r = await ev.personTimeline(db, { uid: 'u1', cohortIds: ['cohort-3'], objects: ['requests/r1'], limit: 1, cursor });
    seen.push(...ids(r));
    cursor = r.next;
    pages += 1;
  } while (cursor && pages < 10);
  assert.deepEqual(seen, ['e03', 'e02', 'e01'], 'e02 and e03 share at 200');
});

test('many refs are split into "in" queries of at most 30 and merged', async () => {
  const db = fakeDb();
  const refs = Array.from({ length: 65 }, (_, i) => `sessions/s${String(i).padStart(2, '0')}`);
  refs.forEach((r, i) => db.put(`e${String(i).padStart(3, '0')}`, { cohortId: 'c', type: 'session.added', actorUid: 'system', objectRef: r, at: ts(i) }));
  const r = await ev.objectTimeline(db, refs, { limit: 200 });
  assert.equal(r.items.length, 65);
  assert.equal(r.items[0].id, 'e064');
  const sizes = db.calls.map((c) => c.where[0][2].length ?? 1);
  assert.deepEqual(sizes, [30, 30, 5]);
});

test('page size is clamped and a bad cursor is refused', async () => {
  const db = seeded();
  await ev.objectTimeline(db, ['sessions/s1'], { limit: 5000 });
  assert.equal(db.calls.at(-1).limit, ev.PAGE_MAX);
  await ev.objectTimeline(db, ['sessions/s1'], {});
  assert.equal(db.calls.at(-1).limit, ev.PAGE_DEFAULT);
  await assert.rejects(ev.objectTimeline(db, ['sessions/s1'], { cursor: { at: 'x', id: 1 } }), TypeError);
  assert.deepEqual(await ev.objectTimeline(db, []), { items: [], next: null });
});

test('no em or en dashes in the T02 files', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['../src/cohort/events.js', '../src/cohort/keys.js', './cohort-events.test.js']) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.equal(new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`).test(text), false, f);
  }
});

test('G19 H7: writeEventWith(db) is writeEvent in the (tx, input) shape the modules call', async () => {
  const db = fakeDb();
  const write = ev.writeEventWith(db);
  const out = await db.runTransaction(async (tx) => write(tx, base));
  assert.equal(db.store.get(`events/${out.id}`).cohortId, 'cohort-3');
  assert.throws(() => ev.writeEventWith(null), TypeError);
  // the raw writeEvent called that way is refused, which is why the modules need the bound one
  assert.throws(() => ev.writeEvent({ set() {} }, base), TypeError);
});
