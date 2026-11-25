// G8 push notifications (src/cohort/push.js) with fakes only: an in-memory Firestore, a fake FCM messaging, the real
// T04 job runner with a fake Cloud Tasks queue. No Firebase, no network. node --test test/cohort-push.test.js
//
// push.js imports ../../shared/, the copy tools/bundle-shared.mjs writes. Until that copy holds time.js and
// settings.js, the hook below reads them from the repo's shared/ instead (test only).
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

const P = await import('../src/cohort/push.js');
const { createJobRunner, RetryLater, STATUS } = await import('../src/cohort/jobs.js');
const { taskName } = await import('../src/cohort/keys.js');
const { getSetting } = await import('../../../shared/settings.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
// 2030-03-05 13:30 UTC = 19:00 IST, 13:30 GMT
const DAY_T = Date.parse('2030-03-05T13:30:00Z');
// 2030-03-05 18:30 UTC = 00:00 IST (quiet), 18:30 GMT (not quiet)
const NIGHT_T = Date.parse('2030-03-05T18:30:00Z');
const TOKEN_A = `tokA_${'a'.repeat(140)}`;
const TOKEN_B = `tokB_${'b'.repeat(140)}`;
const TOKEN_C = `tokC_${'c'.repeat(140)}`;

// ---------- fakes ----------

const clone = (v) => (v === undefined ? undefined : structuredClone(v));
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  let auto = 0;
  const snap = (path) => ({ id: path.split('/').pop(), exists: store.has(path), ref: ref(path), data: () => clone(store.get(path)) });
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const query = (name, filters) => ({
    where: (f, op, v) => query(name, [...filters, [f, op, v]]),
    get: async () => ({
      docs: [...store.keys()]
        .filter((p) => p.startsWith(`${name}/`) && p.split('/').length === 2)
        .filter((p) => filters.every(([f, op, v]) => (op === '==' ? store.get(p)[f] === v : (() => { throw new Error(`fake: ${op}`); })())))
        .map(snap),
    }),
  });
  const db = {
    store,
    doc: ref,
    collection: (name) => ({ ...query(name, []), doc: (id) => ref(`${name}/${id ?? `auto${++auto}`}`) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (r) => {
          if (writes.length) throw new Error('read after write in a transaction');
          return snap(r.path);
        },
        set: (r, d, o) => writes.push(['set', r.path, d, o]),
        update: (r, d) => writes.push(['update', r.path, d]),
        create: (r, d) => writes.push(['create', r.path, d]),
        delete: (r) => writes.push(['delete', r.path]),
      };
      const out = await fn(tx);
      for (const [op, p] of writes) {
        if (op === 'create' && store.has(p)) throw Object.assign(new Error(`already exists: ${p}`), { code: 6 });
        if (op === 'update' && !store.has(p)) throw Object.assign(new Error(`no document: ${p}`), { code: 5 });
      }
      for (const [op, p, d, o] of writes) {
        if (op === 'set') store.set(p, o?.merge && store.has(p) ? { ...store.get(p), ...clone(d) } : clone(d));
        else if (op === 'update') store.set(p, { ...store.get(p), ...clone(d) });
        else if (op === 'delete') store.delete(p);
        else store.set(p, clone(d));
      }
      return out;
    },
  };
  return db;
}

// Firebase Admin messaging: sendEach(messages) -> { responses }. answers: token -> error code (missing = success)
function fakeMessaging(answers = {}) {
  const sent = [];
  return {
    sent,
    async sendEach(messages) {
      return {
        responses: messages.map((m) => {
          const code = answers[m.token];
          if (code === 'throw') throw Object.assign(new Error('unavailable'), { code: 14 });
          if (code) return { success: false, error: { code } };
          sent.push(clone(m));
          return { success: true, messageId: `m${sent.length}` };
        }),
      };
    },
  };
}

function fakeWriteEvent(tx, input, { db } = {}) {
  assert.ok(input.cohortId && input.type && input.object && input.actor, 'event has cohortId, type, object, actor');
  const d = db || globalThis.__db;
  tx.set(d.collection('events').doc(input.key ? `k_${String(input.key).replace(/[^A-Za-z0-9_-]/g, '_')}` : undefined), clone(input));
}

const events = (db) => [...db.store].filter(([k]) => k.startsWith('events/')).map(([, v]) => v);
const devices = (db) => [...db.store].filter(([k]) => k.startsWith('pushDevices/')).map(([id, v]) => ({ id, ...v }));

function seed(extra = {}) {
  return {
    'cohorts/c3': { name: 'Test cohort', homeZone: 'Asia/Kolkata', testMode: false, testRecipientUids: ['admin1'], ...(extra.cohort || {}) },
    'members/c3_u1': { cohortId: 'c3', uid: 'u1', tz: 'Asia/Kolkata' },
    'members/c3_u2': { cohortId: 'c3', uid: 'u2', tz: 'Europe/London' },
    ...(extra.docs || {}),
  };
}

function callables(db, t = DAY_T) {
  globalThis.__db = db;
  return P.pushCallables({ db, now: () => t, writeEvent: (tx, input) => fakeWriteEvent(tx, input, { db }) });
}
const as = (uid, data) => ({ auth: { uid }, data });

// ---------- pure helpers ----------

test('tokens: shape check and a hashed id that never shows the token', () => {
  assert.equal(P.isToken(TOKEN_A), true);
  assert.equal(P.isToken('short'), false);
  assert.equal(P.isToken(`${TOKEN_A} <script>`), false);
  assert.equal(P.isToken(42), false);
  assert.match(P.tokenId(TOKEN_A), /^[0-9a-f]{64}$/);
  assert.ok(!P.tokenId(TOKEN_A).includes('tokA'));
});

test('prefs: odd stored values fall back to the default; both is the default per kind', () => {
  assert.deepEqual(P.normalisePrefs(null), { enabled: true, kinds: {}, quiet: null });
  assert.deepEqual(P.normalisePrefs({ enabled: 'yes', kinds: { missed: 'push', bogus: 'push', offer: 'loud', feedback: 'both' }, quiet: { start: '25:00', end: '07:00' } }), { enabled: true, kinds: { missed: 'push' }, quiet: null });
  assert.deepEqual(P.normalisePrefs({ quiet: { start: '23:00', end: '06:30' } }).quiet, { start: '23:00', end: '06:30' });
});

test('channels: every push is also an email unless push only; push off means email (LOGIC 3.3 rule 3)', () => {
  assert.deepEqual(P.channelsFor(null, 'missed'), { push: true, email: true });
  assert.deepEqual(P.channelsFor({ kinds: { missed: 'push' } }, 'missed'), { push: true, email: false });
  assert.deepEqual(P.channelsFor({ kinds: { missed: 'email' } }, 'missed'), { push: false, email: true });
  assert.deepEqual(P.channelsFor({ enabled: false, kinds: { missed: 'push' } }, 'missed'), { push: false, email: true }, 'push only with push off still emails');
  assert.deepEqual(P.channelsFor({ kinds: { general: 'email' } }, 'unknownKind'), { push: false, email: true }, 'unknown kinds read as general');
});

test('quiet hours: in the person zone through shared/time.js; urgent kinds never wait', () => {
  const morningIst = Date.parse('2030-03-06T03:30:00Z'); // 09:00 IST
  assert.equal(P.sendTime({ at: NIGHT_T, zone: 'Asia/Kolkata', urgent: false }), morningIst);
  assert.equal(P.sendTime({ at: NIGHT_T, zone: 'Europe/London', urgent: false }), NIGHT_T, '18:30 in London is not night');
  assert.equal(P.sendTime({ at: NIGHT_T, zone: 'Asia/Kolkata', urgent: true }), NIGHT_T);
  assert.equal(P.isUrgent('sessionReminder'), true);
  assert.equal(P.isUrgent('missed'), false);
  assert.equal(P.isUrgent('missed', true), true);
  assert.equal(P.isUrgent('feedback', false), false);
  // the person's own quiet hours win over the setting
  assert.equal(P.sendTime({ at: DAY_T, zone: 'Asia/Kolkata', urgent: false, prefs: { quiet: { start: '18:00', end: '08:00' } } }), Date.parse('2030-03-06T03:30:00Z'));
  // the cohort setting is read through getSetting
  const cohort = { settings: { windows: { 'email.quietSendAt': '08:00' } } };
  assert.equal(P.sendTime({ at: NIGHT_T, zone: 'Asia/Kolkata', urgent: false, cohort, getSetting: (c, t, k) => (k === 'email.quietSendAt' ? '08:00' : getSetting(c, t, k)) }), Date.parse('2030-03-06T02:30:00Z'));
});

test('times in the text are written in the zone; unknown names are left alone', () => {
  const s = P.fillTimes('Open until {closes}, starts {start} {nope}', { closes: DAY_T, start: { at: DAY_T, style: 'time' } }, 'Europe/London');
  assert.equal(s, 'Open until Tue 5 Mar, 1:30 pm GMT, starts 1:30 pm GMT {nope}');
  assert.equal(P.fillTimes('At {start}', { start: DAY_T }, 'Asia/Kolkata'), 'At Tue 5 Mar, 7:00 pm IST');
});

test('messages are data only Web Push with same site links', () => {
  const [m] = P.buildMessages([TOKEN_A], { title: 'Hi', body: 'There', url: 'https://evil.example/x', kind: 'missed', urgent: true });
  assert.equal(m.token, TOKEN_A);
  assert.equal(m.notification, undefined);
  assert.deepEqual(m.webpush.data, { title: 'Hi', body: 'There', url: '/account', kind: 'missed', emailId: '', tag: '' });
  assert.equal(m.webpush.headers.Urgency, 'high');
  assert.equal(P.safePath('//evil.example'), '/account');
  assert.equal(P.safePath('/account/feedback?session=s1'), '/account/feedback?session=s1');
});

// ---------- callables ----------

test('register: signed in only, bad tokens refused, stored server side with a hashed id', async () => {
  const db = fakeDb(seed());
  const c = callables(db);
  await assert.rejects(c.registerPushDevice({ data: { token: TOKEN_A } }), (e) => e.code === 'unauthenticated');
  await assert.rejects(c.registerPushDevice(as('u1', { token: 'nope' })), (e) => e.code === 'bad-input');
  const r = await c.registerPushDevice(as('u1', { token: TOKEN_A, platform: 'android', standalone: true, appVersion: '2.11.0', cohortId: 'c3' }));
  assert.equal(r.ok, true);
  assert.equal(r.devices, 1);
  assert.ok(!JSON.stringify(r).includes('tokA'), 'the reply never carries the token');
  const [d] = devices(db);
  assert.equal(d.id, `pushDevices/${P.tokenId(TOKEN_A)}`);
  assert.equal(d.uid, 'u1');
  assert.equal(d.platform, 'android');
  assert.equal(d.standalone, true);
  assert.ok(db.store.has('pushPrefs/u1'), 'prefs made on the first device');
  const ev = events(db);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'push.deviceAdded');
  assert.ok(!JSON.stringify(ev).includes('tokA'), 'the event never carries the token');
});

test('register: a refreshed token replaces the previous one; a shared phone follows the last sign-in', async () => {
  const db = fakeDb(seed());
  const c = callables(db);
  await c.registerPushDevice(as('u1', { token: TOKEN_A, platform: 'ios' }));
  await c.registerPushDevice(as('u1', { token: TOKEN_B, platform: 'ios', previous: TOKEN_A }));
  assert.deepEqual(devices(db).map((d) => d.token), [TOKEN_B]);
  await c.registerPushDevice(as('u2', { token: TOKEN_B, platform: 'ios', previous: TOKEN_C }));
  assert.deepEqual(devices(db).map((d) => d.uid), ['u2']);
  // u2 can not remove u1's devices through previous
  await c.registerPushDevice(as('u1', { token: TOKEN_A }));
  await c.registerPushDevice(as('u2', { token: TOKEN_C, previous: TOKEN_A }));
  assert.ok(devices(db).some((d) => d.token === TOKEN_A && d.uid === 'u1'));
});

test('register: keeps the newest ten devices; no event without a cohort the person is in', async () => {
  const db = fakeDb(seed());
  for (let i = 0; i < 11; i += 1) {
    const c = callables(db, DAY_T + i * MIN);
    await c.registerPushDevice(as('u1', { token: `tok${i}_${'x'.repeat(40)}`, cohortId: 'other' }));
  }
  const mine = devices(db);
  assert.equal(mine.length, P.MAX_DEVICES);
  assert.ok(!mine.some((d) => d.token.startsWith('tok0_')), 'the oldest went');
  assert.equal(events(db).length, 0);
});

test('unregister: by token or by the short device id; never another person’s device', async () => {
  const db = fakeDb(seed());
  const c = callables(db);
  await c.registerPushDevice(as('u1', { token: TOKEN_A }));
  await c.registerPushDevice(as('u1', { token: TOKEN_B }));
  assert.deepEqual(await c.unregisterPushDevice(as('u2', { token: TOKEN_A })), { ok: true, removed: false });
  assert.equal(devices(db).length, 2);
  assert.deepEqual(await c.unregisterPushDevice(as('u1', { token: TOKEN_A, cohortId: 'c3' })), { ok: true, removed: true });
  const { devices: list } = await c.getPushPrefs(as('u1'));
  assert.equal(list.length, 1);
  assert.deepEqual(await c.unregisterPushDevice(as('u1', { deviceId: list[0].deviceId })), { ok: true, removed: true });
  assert.equal(devices(db).length, 0);
  assert.deepEqual(await c.unregisterPushDevice(as('u1', { token: TOKEN_A })), { ok: true, removed: false }, 'twice is fine');
  await assert.rejects(c.unregisterPushDevice(as('u1', {})), (e) => e.code === 'bad-input');
  assert.equal(events(db).filter((e) => e.type === 'push.deviceRemoved').length, 1);
});

test('prefs: read with the devices but no tokens; set checks every field and logs the change', async () => {
  const db = fakeDb(seed());
  const c = callables(db);
  await c.registerPushDevice(as('u1', { token: TOKEN_A, platform: 'desktop', appVersion: '2.11.0' }));
  const g = await c.getPushPrefs(as('u1'));
  assert.deepEqual(g.prefs, { enabled: true, kinds: {}, quiet: null });
  assert.deepEqual(g.kinds, [...P.KINDS]);
  assert.equal(g.devices[0].platform, 'desktop');
  assert.ok(!JSON.stringify(g).includes('tokA'));
  await assert.rejects(c.setPushPrefs(as('u1', { enabled: 'no' })), (e) => e.code === 'bad-input');
  await assert.rejects(c.setPushPrefs(as('u1', { kinds: { missed: 'loud' } })), (e) => e.code === 'bad-input');
  await assert.rejects(c.setPushPrefs(as('u1', { kinds: { hack: 'push' } })), (e) => e.code === 'bad-input');
  await assert.rejects(c.setPushPrefs(as('u1', { quiet: { start: '22:00', end: '22:00' } })), (e) => e.code === 'bad-input');
  const s = await c.setPushPrefs(as('u1', { enabled: false, kinds: { missed: 'push' }, quiet: { start: '23:00', end: '06:00' }, cohortId: 'c3' }));
  assert.deepEqual(s.prefs, { enabled: false, kinds: { missed: 'push' }, quiet: { start: '23:00', end: '06:00' } });
  const s2 = await c.setPushPrefs(as('u1', { enabled: true, cohortId: 'c3' }));
  assert.deepEqual(s2.prefs.kinds, { missed: 'push' }, 'a partial set keeps the rest');
  assert.equal(events(db).filter((e) => e.type === 'push.prefsChanged').length, 2);
  await c.setPushPrefs(as('u1', { enabled: true, cohortId: 'c3' }));
  assert.equal(events(db).filter((e) => e.type === 'push.prefsChanged').length, 2, 'no change, no event');
});

// ---------- the sender (deliver) ----------

const ctxFor = (db, data, o = {}) => ({
  key: 'pushSends_x_pushSend_0',
  objectId: 'x1',
  cohortId: 'c3',
  trackId: null,
  testMode: false,
  now: DAY_T,
  data: { uid: 'u1', kind: 'missed', title: 'Session 3', body: 'Open until {closes}', path: '/account', urgent: false, times: { closes: DAY_T + 6 * HOUR }, ...data },
  writeEvent: (tx, input) => fakeWriteEvent(tx, { cohortId: 'c3', ...input }, { db }),
  ...o,
});

async function withDevices(extra) {
  const db = fakeDb(seed(extra));
  const c = callables(db);
  await c.registerPushDevice(as('u1', { token: TOKEN_A }));
  await c.registerPushDevice(as('u1', { token: TOKEN_B }));
  await c.registerPushDevice(as('admin1', { token: TOKEN_C }));
  return db;
}

test('deliver: sends to every device of the person, written in their zone, once', async () => {
  const db = await withDevices();
  const messaging = fakeMessaging();
  const r = await P.deliver({ db, messaging }, ctxFor(db));
  assert.equal(r.sent, 2);
  assert.deepEqual(messaging.sent.map((m) => m.token).sort(), [TOKEN_A, TOKEN_B]);
  assert.equal(messaging.sent[0].webpush.data.body, 'Open until Wed 6 Mar, 1:00 am IST');
  assert.equal(events(db).filter((e) => e.type === 'push.sent').length, 1);
  const again = await P.deliver({ db, messaging }, ctxFor(db));
  assert.equal(again.skipped, 'already-sent');
  assert.equal(messaging.sent.length, 2, 'a retry never sends twice');
});

test('deliver: test mode sends only to the team, marked TEST, never to the person', async () => {
  const db = await withDevices();
  const messaging = fakeMessaging();
  const r = await P.deliver({ db, messaging }, ctxFor(db, {}, { testMode: true }));
  assert.equal(r.testMode, true);
  assert.deepEqual(messaging.sent.map((m) => m.token), [TOKEN_C]);
  assert.match(messaging.sent[0].webpush.data.title, /^TEST: /);
  // no team: nothing at all
  const db2 = await withDevices({ cohort: { testRecipientUids: [] } });
  const m2 = fakeMessaging();
  assert.equal((await P.deliver({ db: db2, messaging: m2 }, ctxFor(db2, {}, { testMode: true }))).skipped, 'no-team');
  assert.equal(m2.sent.length, 0);
  // the caller's own test flag also counts
  const db3 = await withDevices();
  const m3 = fakeMessaging();
  await P.deliver({ db: db3, messaging: m3 }, ctxFor(db3, { testMode: true }));
  assert.deepEqual(m3.sent.map((m) => m.token), [TOKEN_C]);
});

test('deliver: respects push off and email only; quiet hours wait in the person zone', async () => {
  const db = await withDevices({ docs: { 'pushPrefs/u1': { enabled: true, kinds: { missed: 'email' } } } });
  const messaging = fakeMessaging();
  assert.equal((await P.deliver({ db, messaging }, ctxFor(db))).skipped, 'off');
  const db2 = await withDevices();
  await assert.rejects(P.deliver({ db: db2, messaging }, ctxFor(db2, {}, { now: NIGHT_T })), (e) => e instanceof RetryLater && e.retryAfterMs === 9 * HOUR);
  const r = await P.deliver({ db: db2, messaging }, ctxFor(db2, { urgent: true }, { now: NIGHT_T }));
  assert.equal(r.sent, 2, 'urgent goes at night');
  assert.equal(messaging.sent.length, 2);
});

test('deliver: dead tokens are dropped, busy ones retried later without resending the rest', async () => {
  const db = await withDevices();
  const m1 = fakeMessaging({ [TOKEN_A]: 'messaging/registration-token-not-registered' });
  const r = await P.deliver({ db, messaging: m1 }, ctxFor(db));
  assert.equal(r.sent, 1);
  assert.equal(r.dropped, 1);
  assert.ok(!devices(db).some((d) => d.token === TOKEN_A), 'dead token removed');
  const db2 = await withDevices();
  const busy = fakeMessaging({ [TOKEN_A]: 'messaging/server-unavailable' });
  await assert.rejects(P.deliver({ db: db2, messaging: busy }, ctxFor(db2)), RetryLater);
  assert.deepEqual(busy.sent.map((m) => m.token), [TOKEN_B]);
  const ok = fakeMessaging();
  const r2 = await P.deliver({ db: db2, messaging: ok }, ctxFor(db2));
  assert.equal(r2.sent, 1);
  assert.deepEqual(ok.sent.map((m) => m.token), [TOKEN_A], 'only the one that did not get it');
});

test('deliver: no device is not an error; a person without any zone and no home zone stops', async () => {
  const db = fakeDb(seed());
  assert.equal((await P.deliver({ db, messaging: fakeMessaging() }, ctxFor(db))).skipped, 'no-device');
  const db2 = fakeDb({ 'cohorts/c3': { testMode: false } });
  await assert.rejects(P.deliver({ db: db2, messaging: fakeMessaging() }, ctxFor(db2, { uid: 'u9' })), /zone/);
});

// ---------- through the T04 runner ----------

function runnerSetup(db, t) {
  const tasks = new Map();
  const queue = {
    tasks,
    async enqueue(payload, { id, scheduleTime }) {
      if (tasks.has(id)) throw Object.assign(new Error('exists'), { code: 'functions/task-already-exists' });
      tasks.set(id, { payload: clone(payload), at: scheduleTime.getTime() });
    },
  };
  const clock = { t };
  const runner = createJobRunner({ db, queue, writeEvent: fakeWriteEvent, getSetting, now: () => clock.t, random: () => 0.5 });
  return { runner, queue, clock };
}

test('runner: send() queues one job per person and message; quiet hours set the run time; auto.push Off skips', async () => {
  const db = await withDevices();
  const { runner, queue, clock } = runnerSetup(db, NIGHT_T);
  const messaging = fakeMessaging();
  P.registerPushJobs(runner, { db, messaging });
  const sender = P.createPushSender({ runner, db, now: () => clock.t });
  await assert.rejects(sender.send({ uid: 'u1', title: 'x', dedupeKey: 'k' }), /cohortId/);
  const msg = { uid: 'u1', cohortId: 'c3', kind: 'missed', title: 'Session 3', body: 'Open until {closes}', times: { closes: DAY_T }, path: '/account', dedupeKey: 'cohort/missed|s1|1|u1' };
  const a = await sender.send(msg);
  const b = await sender.send(msg);
  assert.equal(a.id, b.id);
  assert.equal(queue.tasks.size, 1);
  const task = queue.tasks.get(a.id);
  assert.equal(task.at, Date.parse('2030-03-06T03:30:00Z'), '09:00 IST the next morning');
  clock.t = task.at;
  const res = await runner.dispatch(task.payload);
  assert.equal(res.status, STATUS.DONE, JSON.stringify(res));
  assert.deepEqual(messaging.sent.map((m) => m.token).sort(), [TOKEN_A, TOKEN_B]);
  assert.equal(messaging.sent[0].webpush.data.body, 'Open until Tue 5 Mar, 7:00 pm IST');
  assert.equal(db.store.get(`jobs/${taskName(a.key)}`).status, STATUS.DONE);

  // the team turns app notifications off for the cohort
  db.store.set('cohorts/c3', { ...db.store.get('cohorts/c3'), settings: { automations: { 'auto.push': 'Off' } } });
  const c = await sender.send({ ...msg, dedupeKey: 'other', urgent: true });
  const r2 = await runner.dispatch(queue.tasks.get(c.id).payload);
  assert.equal(r2.status, STATUS.SKIPPED);
  assert.equal(messaging.sent.length, 2);
});
