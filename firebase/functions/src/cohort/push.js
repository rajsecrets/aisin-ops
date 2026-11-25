// Push notifications for the cohort system (task G8; LOGIC.md 3.1 automation 32 `auto.push`, 3.3 rules 1 to 4 and 8,
// event E83 "Push mirror"; SPEC 9 "The installable app"; T29 src/static/app/push.js and src/static/sw.js).
//
//   pushCallables(deps)        the browser's four calls:
//     registerPushDevice({ token, platform, standalone, appVersion, previous, cohortId? })   from enablePush
//     unregisterPushDevice({ token } | { deviceId }, cohortId?)  from disablePush, or Me > Notifications > a device
//     getPushPrefs()                                              Me > Notifications: the choices and the devices
//     setPushPrefs({ enabled?, kinds?, quiet?, cohortId? })       push on or off, push only or email only per kind
//   createPushSender(deps)     { send(msg) }: what other functions call. It queues one T04 job per person and
//                              message (`pushSend`), so a retry or a second call never sends twice (LOGIC 3.3 rule 4)
//   pushJob(deps)              the job spec for runner.register('pushSend', ...): reads the choices, the zone, quiet
//                              hours and test mode at send time, then sends data-only Web Push through FCM
//   registerPushJobs(r, deps)  runner.register('pushSend', pushJob(deps))
//   channelsFor(prefs, kind)   { push, email } for one kind: the mailer reads it so "push only" skips the email
//   firebaseMessaging()        the real Firebase Admin messaging, adapted to { sendEach } (never used by the tests)
//
// Everything outside this file comes in through `deps` (BUILD-BRIEF: no real Firebase in tests):
//   db           Firestore-like: doc(path) -> { get }, collection(name).where(f, op, v).get(), runTransaction(fn)
//                with tx.get, tx.set, tx.update, tx.delete
//   now()        server time in ms
//   messaging    { sendEach(messages) -> { responses: [{ success, messageId?, error?: { code, message } }] } }:
//                firebase-admin/messaging getMessaging(), or a fake
//   writeEvent   T02 writeEvent(tx, input), bound to db (as T04 gives it)
//   runner       T04 job runner (schedule); only createPushSender needs it
//   getSetting   optional, defaults to shared/settings.js
//   teamUids     optional (cohort) -> uids that test mode sends to; default cohort.testRecipientUids
//   org          { homeZone } (never written in code, R8)
//
// Stored, server only (the rules deny every browser read and write; INTEGRATION-G8.md has the blocks and tests):
//   pushDevices/{sha256(token)}  { uid, token, platform, standalone, appVersion, createdAt, lastSeenAt, lastSentAt? }
//   pushPrefs/{uid}              { enabled, kinds: { <kind>: 'both' | 'push' | 'email' }, quiet: { start, end } | null,
//                                  updatedAt }
//   pushSends/{id}               one per job: { uid, kind, cohortId, sentTo: [device id], at } so a retry after a
//                                partial send only reaches the devices that did not get it yet
// The token is never sent back to a browser and never written into an event.

import { createHash } from 'node:crypto';
import { getSetting as sharedGetSetting } from '../../shared/settings.js';
import { formatDateTime, formatTime, isZone, nightRule } from '../../shared/time.js';
import { PermanentError, RetryLater } from './jobs.js';

export const DEVICES = 'pushDevices';
export const PREFS = 'pushPrefs';
export const SENDS = 'pushSends';
export const JOB = 'pushSend';
export const AUTOMATION = 'auto.push';

export const MAX_DEVICES = 10;
const TOKEN_MIN = 20;
const TOKEN_MAX = 4096;
const TITLE_MAX = 80;
const BODY_MAX = 240;
const BATCH = 500; // FCM sendEach takes at most 500 messages
const TTL_SECONDS = 24 * 60 * 60;

// The kinds a person can choose for (SPEC 10 rows that carry a push). Unknown kinds read as 'general'.
export const KINDS = Object.freeze(['sessionReminder', 'feedback', 'timeChanged', 'missed', 'offer', 'checkin', 'needsYou', 'general']);
export const CHANNELS = Object.freeze(['both', 'push', 'email']);
// Urgent kinds never wait for the morning (LOGIC 3.3 rule 2); a caller may also pass urgent: true
const URGENT_KINDS = new Set(['sessionReminder', 'feedback', 'checkin', 'timeChanged']);
export const PLATFORMS = Object.freeze(['android', 'ios', 'desktop']);

export const DEFAULT_PREFS = Object.freeze({ enabled: true, kinds: Object.freeze({}), quiet: null });

// FCM answers that mean the token is gone for good (drop it) or that a later try may work
const DEAD = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);
const BUSY = new Set(['messaging/internal-error', 'messaging/server-unavailable', 'messaging/quota-exceeded', 'messaging/unknown-error']);

// ---------- errors ----------

export class PushError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'PushError';
    this.code = code;
  }
}

const HTTPS = { unauthenticated: 'unauthenticated', 'bad-input': 'invalid-argument', 'not-yours': 'permission-denied' };
export function toHttpsError(e, HttpsError) {
  if (e instanceof PushError) return new HttpsError(HTTPS[e.code] || 'failed-precondition', e.code, { code: e.code });
  return e;
}

// ---------- small pure helpers ----------

export const tokenId = (token) => createHash('sha256').update(String(token)).digest('hex');
const TOKEN = /^[A-Za-z0-9:_-]+$/;
export const isToken = (t) => typeof t === 'string' && t.length >= TOKEN_MIN && t.length <= TOKEN_MAX && TOKEN.test(t);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const short = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const kindOf = (k) => (KINDS.includes(k) ? k : 'general');
const msOf = (v) => (v == null ? null : typeof v === 'number' ? v : v instanceof Date ? v.getTime() : typeof v.toMillis === 'function' ? v.toMillis() : null);

// Stored choices, read safely: anything odd falls back to the default
export function normalisePrefs(p) {
  const out = { enabled: DEFAULT_PREFS.enabled, kinds: {}, quiet: null };
  if (!p || typeof p !== 'object') return out;
  if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
  if (p.kinds && typeof p.kinds === 'object') {
    for (const k of KINDS) if (CHANNELS.includes(p.kinds[k]) && p.kinds[k] !== 'both') out.kinds[k] = p.kinds[k];
  }
  if (p.quiet && HHMM.test(p.quiet.start) && HHMM.test(p.quiet.end) && p.quiet.start !== p.quiet.end) out.quiet = { start: p.quiet.start, end: p.quiet.end };
  return out;
}

// LOGIC 3.3 rule 3: every push is also an email unless the person chose push only for that kind. Push off means email.
export function channelsFor(prefs, kind) {
  const p = normalisePrefs(prefs);
  const c = p.kinds[kindOf(kind)] || 'both';
  const push = p.enabled && c !== 'email';
  return { push, email: c !== 'push' || !push };
}

export const isUrgent = (kind, urgent) => urgent === true || (urgent !== false && URGENT_KINDS.has(kind));

// When this push may go: now, or the morning send time in the person's zone (LOGIC 3.3 rule 2, shared/time.js)
export function sendTime({ at, zone, urgent, prefs, cohort = null, trackId = null, getSetting = sharedGetSetting }) {
  const q = normalisePrefs(prefs).quiet;
  return nightRule({
    sendAt: at,
    zone,
    urgent,
    quietStart: q ? q.start : getSetting(cohort, trackId, 'email.quietStart'),
    quietEnd: q ? q.end : getSetting(cohort, trackId, 'email.quietEnd'),
    sendAtTime: getSetting(cohort, trackId, 'email.quietSendAt'),
  });
}

// "Open until {closes}" with times: { closes: ms } or { closes: { at: ms, style: 'time' } }, written in the zone
export function fillTimes(text, times, zone) {
  return String(text ?? '').replace(/\{([A-Za-z][A-Za-z0-9]{0,30})\}/g, (all, name) => {
    const v = times && times[name];
    const at = msOf(v && typeof v === 'object' && !(v instanceof Date) && 'at' in v ? v.at : v);
    if (at == null) return all;
    return v && v.style === 'time' ? formatTime(at, zone) : formatDateTime(at, zone);
  });
}

// Same-site paths only (the worker checks again)
export function safePath(p) {
  const s = String(p ?? '');
  return s.startsWith('/') && !s.startsWith('//') && !/[\s\\]/.test(s) && s.length <= 500 ? s : '/account';
}

// Data-only Web Push messages (T29 sw.js reads webpush.data: title, body, url, kind, emailId, tag)
export function buildMessages(tokens, { title, body, url, kind, emailId = '', tag = '', urgent = false }) {
  const data = { title: short(title, TITLE_MAX), body: short(body, BODY_MAX), url: safePath(url), kind: kindOf(kind), emailId: String(emailId || ''), tag: String(tag || '') };
  return tokens.map((token) => ({ token, webpush: { data, headers: { TTL: String(TTL_SECONDS), Urgency: urgent ? 'high' : 'normal' } } }));
}

// ---------- reads ----------

const read = async (db, path) => {
  const s = await db.doc(path).get();
  return s.exists ? s.data() : null;
};

async function devicesOf(db, uid) {
  const q = await db.collection(DEVICES).where('uid', '==', uid).get();
  return q.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function zoneOf(deps, cohort, cohortId, uid) {
  const member = cohortId ? await read(deps.db, `members/${cohortId}_${uid}`) : null;
  const user = await read(deps.db, `users/${uid}`);
  for (const z of [member?.tz, user?.tz, user?.timeZone, cohort?.homeZone, deps.org?.homeZone]) if (isZone(z)) return z;
  throw new PermanentError('push: no zone for the person and the org home zone is not set (org.homeZone)');
}

// ---------- callables ----------

function uidOf(req) {
  const uid = req?.auth?.uid;
  if (typeof uid !== 'string' || !uid) throw new PushError('unauthenticated');
  return uid;
}

// The event for a change the person made, when the page names a cohort they belong to (events are read by cohort)
async function eventCohort(deps, tx, uid, cohortId) {
  if (typeof cohortId !== 'string' || !ID.test(cohortId)) return null;
  const s = await tx.get(deps.db.doc(`members/${cohortId}_${uid}`));
  return s.exists ? cohortId : null;
}

export function pushCallables(deps) {
  const { db } = deps ?? {};
  if (!db || typeof db.runTransaction !== 'function') throw new TypeError('pushCallables: db is required');
  if (typeof deps.writeEvent !== 'function') throw new TypeError('pushCallables: writeEvent is required');
  const now = deps.now ?? (() => Date.now());
  const event = (tx, cohortId, uid, type, object, after) =>
    cohortId && deps.writeEvent(tx, { cohortId, type, actor: { uid }, object, after });

  async function registerPushDevice(req) {
    const uid = uidOf(req);
    const d = req.data ?? {};
    if (!isToken(d.token)) throw new PushError('bad-input', 'token');
    const platform = PLATFORMS.includes(d.platform) ? d.platform : 'desktop';
    const appVersion = d.appVersion == null ? null : short(d.appVersion, 40) || null;
    const id = tokenId(d.token);
    const prevId = isToken(d.previous) && d.previous !== d.token ? tokenId(d.previous) : null;
    const mine = await devicesOf(db, uid);
    const t = now();
    return db.runTransaction(async (tx) => {
      const ref = db.doc(`${DEVICES}/${id}`);
      const cur = await tx.get(ref);
      const prev = prevId ? await tx.get(db.doc(`${DEVICES}/${prevId}`)) : null;
      const prefs = await tx.get(db.doc(`${PREFS}/${uid}`));
      const cohortId = await eventCohort(deps, tx, uid, d.cohortId);
      const created = cur.exists && cur.data().uid === uid ? msOf(cur.data().createdAt) ?? t : t;
      // a phone shared by two people: the token follows whoever signed in last
      tx.set(ref, { uid, token: d.token, platform, standalone: d.standalone === true, appVersion, createdAt: new Date(created), lastSeenAt: new Date(t) });
      if (prev && prev.exists && prev.data().uid === uid) tx.delete(prev.ref ?? db.doc(`${DEVICES}/${prevId}`));
      // keep the newest MAX_DEVICES
      const others = mine.filter((x) => x.id !== id && x.id !== prevId).sort((a, b) => (msOf(b.lastSeenAt) ?? 0) - (msOf(a.lastSeenAt) ?? 0));
      const drop = others.slice(MAX_DEVICES - 1);
      for (const x of drop) tx.delete(db.doc(`${DEVICES}/${x.id}`));
      // turning push on for a device means push is wanted; a person who switched it off in Me stays off
      if (!prefs.exists) tx.set(db.doc(`${PREFS}/${uid}`), { ...normalisePrefs(null), updatedAt: new Date(t) });
      if (!cur.exists || cur.data().uid !== uid) event(tx, cohortId, uid, 'push.deviceAdded', `${DEVICES}/${id}`, { platform, standalone: d.standalone === true, appVersion });
      return { ok: true, deviceId: id.slice(0, 12), devices: Math.min(others.length, MAX_DEVICES - 1) + 1 };
    });
  }

  async function unregisterPushDevice(req) {
    const uid = uidOf(req);
    const d = req.data ?? {};
    let id = null;
    if (isToken(d.token)) id = tokenId(d.token);
    else if (typeof d.deviceId === 'string' && /^[0-9a-f]{12,64}$/.test(d.deviceId)) {
      const hit = (await devicesOf(db, uid)).find((x) => x.id.startsWith(d.deviceId));
      if (!hit) return { ok: true, removed: false };
      id = hit.id;
    } else throw new PushError('bad-input', 'token or deviceId');
    return db.runTransaction(async (tx) => {
      const ref = db.doc(`${DEVICES}/${id}`);
      const cur = await tx.get(ref);
      const cohortId = await eventCohort(deps, tx, uid, d.cohortId);
      // someone else's token: say nothing about it (no hint that it exists)
      if (!cur.exists || cur.data().uid !== uid) return { ok: true, removed: false };
      tx.delete(ref);
      event(tx, cohortId, uid, 'push.deviceRemoved', `${DEVICES}/${id}`, { platform: cur.data().platform });
      return { ok: true, removed: true };
    });
  }

  async function getPushPrefs(req) {
    const uid = uidOf(req);
    const prefs = normalisePrefs(await read(db, `${PREFS}/${uid}`));
    const devices = (await devicesOf(db, uid))
      .sort((a, b) => (msOf(b.lastSeenAt) ?? 0) - (msOf(a.lastSeenAt) ?? 0))
      .map((x) => ({ deviceId: x.id.slice(0, 12), platform: x.platform, standalone: !!x.standalone, appVersion: x.appVersion ?? null, lastSeenAt: msOf(x.lastSeenAt) }));
    return { prefs, devices, kinds: [...KINDS], channels: [...CHANNELS], serverNow: now() };
  }

  async function setPushPrefs(req) {
    const uid = uidOf(req);
    const d = req.data ?? {};
    if ('enabled' in d && typeof d.enabled !== 'boolean') throw new PushError('bad-input', 'enabled');
    if ('kinds' in d) {
      if (!d.kinds || typeof d.kinds !== 'object' || Array.isArray(d.kinds)) throw new PushError('bad-input', 'kinds');
      for (const [k, v] of Object.entries(d.kinds)) if (!KINDS.includes(k) || !CHANNELS.includes(v)) throw new PushError('bad-input', `kinds.${short(k, 30)}`);
    }
    if ('quiet' in d && d.quiet !== null && !(d.quiet && HHMM.test(d.quiet.start) && HHMM.test(d.quiet.end) && d.quiet.start !== d.quiet.end)) throw new PushError('bad-input', 'quiet');
    return db.runTransaction(async (tx) => {
      const ref = db.doc(`${PREFS}/${uid}`);
      const s = await tx.get(ref);
      const cohortId = await eventCohort(deps, tx, uid, d.cohortId);
      const before = normalisePrefs(s.exists ? s.data() : null);
      const next = normalisePrefs({
        enabled: 'enabled' in d ? d.enabled : before.enabled,
        kinds: { ...before.kinds, ...(d.kinds || {}) },
        quiet: 'quiet' in d ? d.quiet : before.quiet,
      });
      tx.set(ref, { ...next, updatedAt: new Date(now()) });
      if (JSON.stringify(before) !== JSON.stringify(next)) deps.writeEvent && cohortId && deps.writeEvent(tx, { cohortId, type: 'push.prefsChanged', actor: { uid }, object: `${PREFS}/${uid}`, before, after: next });
      return { ok: true, prefs: next };
    });
  }

  return { registerPushDevice, unregisterPushDevice, getPushPrefs, setPushPrefs };
}

// ---------- the sender ----------

// One job per person and message: the id comes from the dedupe key and the person, so a second send is the same task
export const sendObjectId = (dedupeKey, uid) => createHash('sha256').update(`${dedupeKey}\n${uid}`).digest('hex').slice(0, 40);

function checkMessage(m) {
  if (!m || typeof m !== 'object') throw new TypeError('push.send: a message is required');
  if (typeof m.uid !== 'string' || !m.uid) throw new TypeError('push.send: uid is required');
  if (typeof m.cohortId !== 'string' || !ID.test(m.cohortId)) throw new TypeError('push.send: cohortId is required (the automation mode and test mode are per cohort)');
  if (typeof m.dedupeKey !== 'string' || !m.dedupeKey) throw new TypeError('push.send: dedupeKey is required (LOGIC 3.3 rule 4)');
  if (!short(m.title, TITLE_MAX)) throw new TypeError('push.send: title is required');
}

// send({ uid, cohortId, trackId?, kind, title, body, path, dedupeKey, urgent?, times?, emailId?, tag?, testMode? })
//   title and body may hold {name} for a time in times, written in the person's zone when it is sent
export function createPushSender(deps) {
  const { runner } = deps ?? {};
  if (!runner || typeof runner.schedule !== 'function') throw new TypeError('createPushSender: runner is required');
  const now = deps.now ?? (() => Date.now());
  const getSetting = deps.getSetting ?? sharedGetSetting;
  return {
    async send(m) {
      checkMessage(m);
      const kind = kindOf(m.kind);
      const urgent = isUrgent(kind, m.urgent);
      let runAt = now();
      // the first guess at quiet hours, so the task waits in Cloud Tasks; the job checks again when it fires
      if (!urgent && deps.db) {
        try {
          const cohort = await read(deps.db, `cohorts/${m.cohortId}`);
          const zone = await zoneOf(deps, cohort, m.cohortId, m.uid);
          const prefs = await read(deps.db, `${PREFS}/${m.uid}`);
          runAt = sendTime({ at: runAt, zone, urgent, prefs, cohort, trackId: m.trackId ?? null, getSetting });
        } catch {
          /* the job decides */
        }
      }
      const data = {
        uid: m.uid,
        kind,
        title: short(m.title, TITLE_MAX * 2),
        body: short(m.body, BODY_MAX * 2),
        path: safePath(m.path),
        emailId: m.emailId ? String(m.emailId).slice(0, 200) : '',
        tag: m.tag ? String(m.tag).slice(0, 100) : '',
        urgent,
        times: m.times ?? null,
        dedupeKey: String(m.dedupeKey).slice(0, 300),
        // the cohort's test mode (T04 ctx.testMode, missing = on) decides; a caller may only force test mode on
        ...(m.testMode === undefined ? {} : { testMode: m.testMode !== false }),
      };
      return runner.schedule({ job: JOB, objectRef: `${SENDS}/${sendObjectId(m.dedupeKey, m.uid)}`, version: 0, cohortId: m.cohortId, trackId: m.trackId ?? null, runAt, data });
    },
  };
}

// The handler: ctx from T04 (key, objectId, cohortId, trackId, cohort, testMode, data, now, db)
export async function deliver(deps, ctx) {
  const { db, messaging } = deps;
  if (!messaging || typeof messaging.sendEach !== 'function') throw new PermanentError('push: messaging is not set');
  const getSetting = deps.getSetting ?? sharedGetSetting;
  const d = ctx.data ?? {};
  if (typeof d.uid !== 'string' || !d.uid) throw new PermanentError('push: no uid');
  const at = msOf(ctx.now) ?? (deps.now ?? Date.now)();
  const cohort = ctx.cohort ?? (await read(db, `cohorts/${ctx.cohortId}`));
  const testMode = ctx.testMode !== false || d.testMode === true;
  const prefs = await read(db, `${PREFS}/${d.uid}`);
  const zone = await zoneOf(deps, cohort, ctx.cohortId, d.uid);

  // who gets it: the person, or in test mode only the team (LOGIC 3.3 rule 8: never the real person)
  let to;
  if (testMode) {
    to = [...new Set((deps.teamUids ? await deps.teamUids(cohort) : cohort?.testRecipientUids) || [])].filter((u) => typeof u === 'string' && u);
    if (!to.length) return { sent: 0, skipped: 'no-team', testMode };
  } else {
    if (!channelsFor(prefs, d.kind).push) return { sent: 0, skipped: 'off' };
    to = [d.uid];
  }

  // quiet hours in the person's zone as it stands now (the zone may have changed since the job was queued)
  const when = sendTime({ at, zone, urgent: d.urgent === true, prefs, cohort, trackId: ctx.trackId ?? null, getSetting });
  if (when > at + 60 * 1000) throw new RetryLater('quiet hours in the person zone', { retryAfterMs: when - at });

  const sendRef = db.doc(`${SENDS}/${ctx.objectId}`);
  const done = new Set((await read(db, `${SENDS}/${ctx.objectId}`))?.sentTo || []);
  const devices = [];
  for (const u of to) for (const x of await devicesOf(db, u)) if (!done.has(x.id)) devices.push(x);
  if (!devices.length) return { sent: 0, skipped: done.size ? 'already-sent' : 'no-device', testMode };

  const title = (testMode ? 'TEST: ' : '') + fillTimes(d.title, d.times, zone);
  const body = fillTimes(d.body, d.times, zone);
  const sent = [];
  const dead = [];
  let busy = 0;
  let failed = 0;
  for (let i = 0; i < devices.length; i += BATCH) {
    const part = devices.slice(i, i + BATCH);
    const msgs = buildMessages(part.map((x) => x.token), { title, body, url: d.path, kind: d.kind, emailId: d.emailId, tag: d.tag || ctx.objectId.slice(0, 16), urgent: d.urgent === true });
    let res;
    try {
      res = await messaging.sendEach(msgs);
    } catch (e) {
      busy += part.length;
      if (!sent.length) throw e; // nothing went: the runner decides retry by the error
      continue;
    }
    (res?.responses || []).forEach((r, j) => {
      if (r?.success) sent.push(part[j].id);
      else if (DEAD.has(r?.error?.code)) dead.push(part[j].id);
      else if (BUSY.has(r?.error?.code)) busy += 1;
      else failed += 1;
    });
  }

  const t = new Date(at);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(sendRef);
    const before = s.exists ? s.data() : null;
    const sentTo = [...new Set([...(before?.sentTo || []), ...sent])];
    tx.set(sendRef, { uid: d.uid, kind: d.kind, cohortId: ctx.cohortId, testMode, sentTo, at: t });
    for (const id of dead) tx.delete(db.doc(`${DEVICES}/${id}`));
    for (const id of sent) tx.update(db.doc(`${DEVICES}/${id}`), { lastSentAt: t });
    if (!before && sent.length && typeof ctx.writeEvent === 'function') {
      ctx.writeEvent(tx, { cohortId: ctx.cohortId, type: 'push.sent', actor: 'system', object: `${SENDS}/${ctx.objectId}`, key: `${ctx.key}:sent`, after: { kind: d.kind, devices: sent.length, testMode } });
    }
  });
  // some devices were busy and none of the rest failed for good: try those again later (the sent ones are recorded)
  if (busy && !failed) throw new RetryLater(`push: ${busy} device(s) busy`);
  return { sent: sent.length, dropped: dead.length, failed, busy, testMode };
}

export function pushJob(deps) {
  if (!deps?.db) throw new TypeError('pushJob: db is required');
  return {
    automation: AUTOMATION,
    provider: 'push',
    maxAgeMs: 24 * 60 * 60 * 1000,
    // a push has no stored object of its own: pushSends/{id} is written after it goes, so the version is always 0
    version: async () => 0,
    plan: async (ctx) => ({ to: ctx.testMode !== false ? 'team' : 'person', kind: ctx.data?.kind ?? null }),
    run: (ctx) => deliver(deps, ctx),
  };
}

export const registerPushJobs = (runner, deps) => runner.register(JOB, pushJob(deps));

// The real Firebase Admin messaging (deploy only): sendEach is in firebase-admin 11.7 and later
export async function firebaseMessaging() {
  const { getMessaging } = await import('firebase-admin/messaging');
  const m = getMessaging();
  return { sendEach: (messages) => m.sendEach(messages) };
}
