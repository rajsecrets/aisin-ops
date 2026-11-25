// The coordinator's wiring of the cohort system v2 (release 2.11): every module built once, with the adapters the
// plan in mockups/cohort-admin/INTEGRATION-ALL.md names (C04 to C08, C12, C17, C18, C20, C21, C26, C32).
//
//   const cw = createCohortWiring({ db, auth, FieldValue, isAdminCaller, logger, secrets });
//   cw.callables[name]   (req) => result, already converted to HttpsError by the caller's toHttps (index.js)
//   cw.runner            the one T04 job runner (task queue cohortJobs); every job name is registered here
//   cw.triggers          bodies of the Firestore triggers index.js exports
//   cw.sweeps()          the periodic work, run from the existing uptimeCheck (no 4th Cloud Scheduler job)
//
// Adapters, one each, so no module needs another module's shape:
//   writeEvent   bound to { db } (C08)
//   jobs         every caller shape (enqueue({ key, name, runAt, payload }), schedule({ key, at, name, payload }),
//                ({ key, runAt, task, payload }), ({ key, runAt, data: { job } })) onto runner.schedule. The caller's key
//                stays the idempotency key through a jobAlias/{hash(key)} object, so cancel(key) works (C05). Dotted
//                names become camel case (C06). Jobs without a cohortId find it from the record their payload names.
//   mail.send    the one mail path (C17): templateName + build (T22, G3) from facts, the person's address and zone,
//                test mode (absent means ON, T04), the night rule; writes mail/{id} once per dedupeKey, which the
//                existing sendMail trigger sends. The outbox/ drain (T19, T24, T26, G7 rows) uses the same function.
//   org          { homeZone } from settings/org (C12), refreshed before every callable, trigger and job.
//
// Nothing here talks to Google, Slack or Cloud Tasks at load time: clients are lazy, secrets are read when called.

import { createHash } from 'node:crypto';
import { getSetting } from '../../shared/settings.js';
import * as time from '../../shared/time.js';
import { makeCohortMail } from '../../shared/emails/data.mjs';
import { templateName } from '../../shared/emails/templates.mjs';
import { writeEvent as rawWriteEvent, personTimeline, sessionTimeline } from './events.js';
import { createJobRunner, cloudTasksQueue, testModeOn, PermanentError } from './jobs.js';
import { onCohortWritten } from './public.js';
import { makeTeam, TeamError, livePowers, defaultTwoStep, cohortOpen } from './team.js';
import { makeImportCallables } from './import.js';
import { createDecisions, handlers as decisionHandlers } from './decisions.js';
import { callables as onboardingCallables, jobs as onboardingJobs, JOB as ONBOARDING_JOB, undoExecutors as onboardingUndo, toHttpsError as onboardingError } from './onboarding.js';
import { createWaitlist, wire as wireWaitlist } from './waitlist.js';
import { createUndoService, callables as undoCallables, UndoError } from './undo.js';
import { createNotPlaced, NotPlacedError } from './notplaced.js';
import { createCalendarService, httpCalendarClient, httpMeetClient } from './calendar.js';
import { createSlackService, slackJobs, httpSlackClient } from './slack.js';
import { createConnect, ConnectError } from './connect.js';
import { callables as feedbackCallables, toHttpsError as feedbackError } from './feedback.js';
import { createAttendance, AttendanceError } from './attendance.js';
import { callables as checkinCallables, jobHandlers as checkinJobs, onSessionWrite, scheduleCheckin, toHttpsError as checkinError, ATTENDANCE_HOOK } from './checkin.js';
import { facilitatorCallables, toHttpsError as fdError } from './facilitator-dashboard.js';
import { createAdminApi, wireAdminApi } from './admin-api.js';
import { createGroups, GroupsError } from './groups.js';
import { createRequests, RequestError } from './requests.js';
import { createParticipantDashboard, toHttpsError as dashboardError } from './participant.js';
import { pushCallables, registerPushJobs, createPushSender, firebaseMessaging, toHttpsError as pushError } from './push.js';
import { callables as digestCallables, jobHandlers as digestJobs, approvalHandlers as digestApprovals, scheduleDigest, toHttpsError as dgError } from './digest.js';
import { makePeopleApi } from './people.server.js';
import { makeSessionsApi } from './sessions.server.js';
import { createAdminActions, AdminActionError } from './admin-actions.js';
import * as weekly from './weekly.js';
import { createDemo } from './demo.js';
import { recentSignIn } from '../signin.js';

export const COHORT_QUEUE = 'cohortJobs';
export const REMOVAL_UNDO = 'attendance.removal';
// C06: T04 refuses dots; 'onboarding.nudge' -> 'onboardingNudge', 'decisions.run' -> 'decisionsRun'
export const jobName = (n) => String(n ?? '').replace(/[.:-]+([a-zA-Z0-9])/g, (_, c) => c.toUpperCase());
const hid = (k) => createHash('sha256').update(String(k)).digest('hex').slice(0, 40);
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const toMs = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
// Jobs that act on one person go through members/{cohortId}_{uid} (T21's specs read the uid from the object id)
const MEMBER_JOBS = new Set(['slackJoin', 'slackLeave', 'slackMove', 'slackAlumni']);
// Old names some callers still enqueue, onto the job that does the work (C26)
const JOB_MAP = { slackInvite: 'slackJoin', slackRemove: 'slackLeave', placementLateJoiner: 'notPlacedLateJoiner', calendarAddGuestJob: 'calendarAddGuest', calendarRemoveSeriesGuest: 'calendarRemoveGuest' }; // the last: T24's removal (REMOVAL_JOBS)
// Where a job's cohort is, when its payload does not say (waitlist, undo, decisions, notplaced, requests, digest)
const LOOKUPS = [
  ['offerId', 'offers'], ['sessionId', 'sessions'], ['holdId', 'undoHolds'], ['batchId', 'decisionBatches'],
  ['memberId', 'members'], ['requestId', 'requests'], ['claimId', 'requests'], ['digestId', 'digests'],
  ['markId', 'marks'], ['groupId', 'groups'], ['hostSessionId', 'sessions'],
];

// Turns a module's error into the HttpsError the browser gets (index.js passes HttpsError)
function errorMapper(HttpsError) {
  const plain = (e) => (e instanceof HttpsError ? e : null);
  return {
    team: (e) => plain(e) ?? (e instanceof TeamError ? new HttpsError(e.code, e.message, { reason: e.reason, problems: e.problems }) : e),
    coded: (e) => plain(e) ?? (typeof e?.code === 'string' && /^[a-z-]+$/.test(e.code) ? new HttpsError(e.code, e.reason ?? e.message, { reason: e.reason ?? null }) : e),
    onboarding: (e) => plain(e) ?? onboardingError(e, HttpsError),
    undo: (e) => plain(e) ?? (e instanceof UndoError ? new HttpsError(e.code, e.message) : e),
    notPlaced: (e) => plain(e) ?? (e instanceof NotPlacedError ? new HttpsError(e.code, e.reason, { reason: e.reason }) : e),
    feedback: (e) => plain(e) ?? feedbackError(e, HttpsError),
    attendance: (e) => plain(e) ?? (e instanceof AttendanceError ? new HttpsError(e.code, e.reason ?? e.message, { reason: e.reason ?? null }) : e),
    checkin: (e) => plain(e) ?? checkinError(e, HttpsError),
    fd: (e) => plain(e) ?? fdError(e, HttpsError),
    groups: (e) => plain(e) ?? (e instanceof GroupsError ? new HttpsError(e.code, e.message, { reason: e.reason, groups: e.groups }) : e),
    requests: (e) => plain(e) ?? (e instanceof RequestError ? new HttpsError(e.code, e.reason, { reason: e.reason, ...(e.details || {}) }) : e),
    dashboard: (e) => plain(e) ?? dashboardError(e, HttpsError),
    push: (e) => plain(e) ?? pushError(e, HttpsError),
    digest: (e) => plain(e) ?? dgError(e, HttpsError),
    adminActions: (e) => plain(e) ?? (e instanceof AdminActionError || e?.name === 'AdminActionError' ? new HttpsError(e.code, e.message, { reason: e.reason, problems: e.problems }) : e),
  };
}

// The team check (RULES-ATTACK C1), exported so the test can call it on its own
export async function teamActorOf({ db, isAdminCaller, now = () => Date.now() }, a, cohortId) {
  if (!a?.uid || a.token?.email_verified !== true) return null;
  if ((await isAdminCaller(a)) === true) return { uid: a.uid, admin: true, role: 'admin', powers: [] };
  const s = await db.doc(`staff/${a.uid}`).get();
  const staff = s.exists ? s.data() : null;
  if (staff?.role !== 'operator' || typeof cohortId !== 'string' || !ID.test(cohortId)) return null;
  const c = await db.doc(`cohorts/${cohortId}`).get();
  const cohort = c.exists ? c.data() : null;
  const t = now();
  const powers = livePowers({ staff, auth: a, cohort, cohortId, now: t, twoStep: defaultTwoStep });
  if (!powers.length) return null;
  return { uid: a.uid, admin: false, role: 'operator', powers, twoStep: defaultTwoStep(a) === true, open: cohortOpen(cohort, t), name: String(staff.name || '') };
}

export function createCohortWiring({ db, auth, FieldValue, FieldPath, HttpsError, isAdminCaller, logger = console, secrets = {}, now = () => Date.now(), queue = null, clients = null }) {
  if (!db || !auth || !HttpsError || typeof isAdminCaller !== 'function') throw new TypeError('createCohortWiring: db, auth, HttpsError and isAdminCaller are required');
  const writeEvent = (tx, e, o = {}) => rawWriteEvent(tx, e, { db, ...o }); // C08
  const ERR = errorMapper(HttpsError);

  // ---------- C12: the org record ----------
  const org = { homeZone: null };
  let orgAt = 0;
  async function refreshOrg() {
    if (now() - orgAt < 600e3) return org;
    try {
      const s = await db.doc('settings/org').get();
      org.homeZone = s.exists ? s.get('homeZone') ?? null : null;
      orgAt = now();
    } catch (e) {
      logger.warn('settings/org not read', e?.message);
    }
    return org;
  }
  const homeZone = () => org.homeZone;
  const homeZoneOf = async (cohort) => cohort?.homeZone ?? (await refreshOrg()).homeZone;

  // ---------- the runner (T04), with every job registered at the end of this function ----------
  // queue: Cloud Tasks (cohortJobs); tests pass the test kit's stepped queue
  const runner = createJobRunner({ db, queue: queue ?? cloudTasksQueue(COHORT_QUEUE), writeEvent, getSetting, logger, now });

  async function cohortOf(data) {
    if (typeof data?.cohortId === 'string' && ID.test(data.cohortId)) return data.cohortId;
    for (const [field, coll] of LOOKUPS) {
      const id = data?.[field];
      if (typeof id !== 'string' || !id || id.includes('/')) continue;
      const s = await db.doc(`${coll}/${id}`).get();
      const c = s.exists ? s.get('cohortId') : null;
      if (typeof c === 'string' && ID.test(c)) return c;
    }
    return null;
  }

  // ---------- C05: one adapter for every enqueue shape ----------
  async function enqueue(j = {}) {
    const data = j.payload ?? j.data ?? {};
    let job = jobName(j.job ?? j.name ?? j.task ?? data.job);
    job = JOB_MAP[job] ?? job;
    const cohortId = j.cohortId ?? (await cohortOf(data));
    if (!cohortId) throw new PermanentError(`job ${job}: no cohort found for it`);
    const runAt = toMs(j.runAt ?? j.at) ?? now();
    const key = String(j.key ?? `${job}:${JSON.stringify(data)}`);
    let objectRef = j.objectRef ?? null;
    if (!objectRef && MEMBER_JOBS.has(job) && typeof data.uid === 'string') objectRef = `members/${cohortId}_${data.uid}`;
    const alias = `jobAlias/${hid(key)}`;
    let version = 0;
    if (objectRef) version = Number.isSafeInteger(j.version) ? j.version : ((await db.doc(objectRef).get()).get('version') ?? 0);
    else objectRef = alias;
    await db.doc(alias).set({ key: key.slice(0, 500), job, objectRef, version, cohortId, at: new Date(now()) }, { merge: true });
    return runner.schedule({ job, objectRef, version, cohortId, trackId: j.trackId ?? data.trackId ?? null, runAt, data });
  }
  async function cancel(k) {
    const key = typeof k === 'string' ? k : k?.key;
    if (!key) return { status: null };
    const a = await db.doc(`jobAlias/${hid(key)}`).get();
    if (!a.exists) return { status: null };
    const { job, objectRef, version, cohortId } = a.data();
    try {
      return await runner.cancel({ job, objectRef, version, cohortId, reason: 'cancelled' });
    } catch (e) {
      logger.warn('job cancel failed', { job, error: e?.message });
      return { status: null };
    }
  }
  const jobs = { enqueue, schedule: enqueue, cancel };

  // ---------- C17: the one mail path ----------
  const cohortMail = makeCohortMail(time);
  const readDoc = async (path) => {
    const s = await db.doc(path).get();
    return s.exists ? { id: s.id, ...s.data() } : null;
  };
  async function emailOf(uid) {
    const u = await readDoc(`users/${uid}`);
    if (u?.email) return { email: String(u.email), name: u.name || '', tz: u.tz || null };
    try {
      const r = await auth.getUser(uid);
      return { email: r.email || null, name: r.displayName || u?.name || '', tz: u?.tz || null };
    } catch {
      return { email: null, name: u?.name || '', tz: u?.tz || null };
    }
  }
  // build the mail document; null when nothing is to be sent (test mode with no team address)
  async function composeMail({ template, cohortId, uid, to, zone, data, facts, testMode, trackId, automation }) {
    const name = templateName(template);
    const cohort = cohortId ? await readDoc(`cohorts/${cohortId}`) : null;
    const person = uid ? await emailOf(uid) : { email: to ?? null, name: '', tz: null };
    const member = uid && cohortId ? await readDoc(`members/${cohortId}_${uid}`) : null;
    const tId = trackId ?? member?.trackId ?? data?.trackId ?? null;
    const track = Array.isArray(cohort?.tracks) ? cohort.tracks.find((t) => t?.id === tId) : null;
    const z = [zone, member?.tz, person.tz, cohort?.homeZone, org.homeZone].find((x) => time.isZone(x));
    if (!z) throw new PermanentError(`mail ${name}: no time zone for the person or the org (settings/org.homeZone)`);
    const test = testModeOn(cohort, automation ?? null) || testMode === true; // absent means ON (C10)
    const given = { ...(data || {}), ...(facts || {}) };
    const built = cohortMail.build(name, {
      firstName: String(person.name || '').split(/\s+/)[0] || undefined,
      cohortName: cohort?.name,
      trackName: track?.name,
      ...given,
      zone: z,
      testMode: test,
    });
    const real = to ?? person.email;
    // test addresses: cohortPrivate/{id}.testRecipients (server only)
    const priv = test && cohortId ? await readDoc(`cohortPrivate/${cohortId}`) : null;
    const recipients = test ? (Array.isArray(priv?.testRecipients) ? priv.testRecipients.slice(0, 10) : []) : real ? [real] : [];
    if (!recipients.length) return { skip: test ? 'test mode: no testRecipients in cohortPrivate' : 'no address' };
    return {
      cohort,
      zone: z,
      doc: {
        to: recipients,
        template: { name: built.name, data: test ? { ...built.data, test: true, test_for: real || '' } : built.data },
        kind: built.name,
        cohortId: cohortId ?? null,
        toUid: uid ?? null,
        testMode: test,
      },
    };
  }
  async function writeMail(id, doc) {
    try {
      await db.doc(`mail/${id}`).create({ ...doc, createdAt: new Date(now()) });
      return { id, queued: true };
    } catch (e) {
      if (e?.code === 6 || /already exists/i.test(String(e?.message))) return { id, duplicate: true };
      throw e;
    }
  }
  const mail = {
    async send(m = {}) {
      const c = await composeMail(m);
      if (c.skip) {
        logger.info('cohort mail not sent', { template: m.template, reason: c.skip });
        return { skipped: c.skip };
      }
      const id = `c${hid(m.dedupeKey ?? `${m.template}:${m.uid ?? m.to}:${JSON.stringify(m.data ?? m.facts ?? {})}`)}`;
      // night rule (LOGIC 3.3 rule 2): a mail that would land in quiet hours waits for the morning, through the runner
      const t = now();
      const S = (k) => getSetting(c.cohort, m.trackId ?? null, k);
      let sendAt = t;
      try {
        sendAt = time.nightRule({ sendAt: t, zone: c.zone, quietStart: S('email.quietStart'), quietEnd: S('email.quietEnd'), sendAtTime: S('email.quietSendAt'), urgent: m.urgent === true });
      } catch {
        sendAt = t;
      }
      if (sendAt > t + 60e3 && m.cohortId) {
        await db.doc(`mailQueue/${id}`).set({ doc: c.doc, sendAt: new Date(sendAt) });
        await runner.schedule({ job: 'mailSend', objectRef: `mailQueue/${id}`, version: 0, cohortId: m.cohortId, runAt: sendAt, data: { id } });
        return { id, at: sendAt };
      }
      return writeMail(id, c.doc);
    },
  };
  const notify = (m) => mail.send({ ...m, uid: m.toUid ?? m.uid }); // T15

  // ---------- T20 and T21 services (secrets read only when a call is made) ----------
  // 2.13: Settings > Connected services (connect.js) first: the connection an admin made with Connect, stored
  // encrypted with MAIL_KEY (secrets.connectKey). Only when nothing is connected, the old GOOGLE_CAL_* and
  // SLACK_BOT_TOKEN secrets, if they hold a value.
  const connect = createConnect({
    db, now, logger,
    actor: (a) => teamActor(a, null),
    adminByUid: async (uid) => {
      try {
        const u = await auth.getUser(uid);
        const a = { uid, token: { ...(u.customClaims || {}), email: u.email || '', email_verified: u.emailVerified === true } };
        return (await teamActor(a, null))?.admin === true;
      } catch {
        return false;
      }
    },
    key: () => secrets.connectKey?.() ?? '',
    ...(secrets.connectSite ? { site: secrets.connectSite } : {}),
    ...(secrets.connectFetch ? { fetchImpl: secrets.connectFetch } : {}),
    ...(secrets.connectOwner ? { isOwner: secrets.connectOwner } : {}),
  });
  const legacy = (fn) => {
    try {
      const v = fn?.();
      return typeof v === 'string' && v.trim() && v.trim() !== '-' ? v.trim() : '';
    } catch {
      return '';
    }
  };
  let token = { value: null, until: 0 };
  async function getAccessToken() {
    const stored = await connect.credentials.googleAccessToken();
    if (stored) return stored;
    if (token.value && now() < token.until - 60e3) return token.value;
    let client = {};
    try {
      client = JSON.parse(legacy(secrets.googleClient) || '{}') || {};
    } catch {
      client = {};
    }
    const refresh = legacy(secrets.googleRefresh);
    if (!client.client_id || !client.client_secret || !refresh) throw new PermanentError('Google calendar is not connected (Settings, Connected services)');
    const body = new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, refresh_token: refresh, grant_type: 'refresh_token' });
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw Object.assign(new Error(`Google token refused: ${d.error || r.status}`), { status: r.status === 400 ? 401 : r.status, reason: d.error });
    token = { value: d.access_token, until: now() + (d.expires_in || 3600) * 1000 };
    return token.value;
  }
  const slackTokenOf = async () => (await connect.credentials.slackToken()) || legacy(secrets.slackToken);
  // The AISIN account's own calendar (the refresh token is that account's), so no calendar id is written in code
  const calendar = createCalendarService({ db, writeEvent, calendarId: 'primary', calendar: clients?.calendar ?? httpCalendarClient({ getAccessToken }), meet: clients?.meet ?? httpMeetClient({ getAccessToken }) });
  const slack = createSlackService({
    db, writeEvent, getSetting,
    slack: clients?.slack ?? httpSlackClient({ getToken: slackTokenOf }),
    emailOf: async (uid) => (await emailOf(uid)).email,
  });
  const guestOf = async (uid) => ({ uid, ...(await emailOf(uid)) });
  const sessionAt = async (groupId, n) => (n ? toMs((await readDoc(`sessions/${groupId}-s${n}`))?.startsAt) : null);
  // C26: calendar work as jobs, so a removal or a move made in a callable never waits on Google
  const calendarJob = (op) => (a = {}) => enqueue({ key: a.key ?? `calendar:${op}:${a.sessionId ?? a.groupId}:${a.uid ?? ''}:${a.version ?? ''}`, job: 'calendarOp', cohortId: a.cohortId, data: { ...a, op } });
  const calendarAdapter = {
    addGuest: calendarJob('addSeriesGuest'),
    addInstanceGuest: calendarJob('addInstanceGuest'),
    removeInstanceGuest: calendarJob('removeInstanceGuest'),
    addSeriesGuest: calendarJob('addSeriesGuest'),
    removeSeriesGuest: calendarJob('removeSeriesGuest'),
    moveInstance: calendarJob('moveInstance'),
    addCohost: calendarJob('addCohost'),
  };
  const slackAdapter = {
    invite: (a) => enqueue({ key: a.key ?? `slackJoin:${a.cohortId}:${a.uid}:${a.groupId}`, job: 'slackJoin', cohortId: a.cohortId, data: { uid: a.uid, groupId: a.groupId } }),
    move: (a) => enqueue({ key: a.key ?? `slackMove:${a.cohortId}:${a.uid}:${a.toGroupId}`, job: 'slackMove', cohortId: a.cohortId, data: { uid: a.uid, fromGroupId: a.fromGroupId, toGroupId: a.toGroupId } }),
    remove: (a) => enqueue({ key: a.key ?? `slackLeave:${a.cohortId}:${a.uid}:${a.groupId}`, job: 'slackLeave', cohortId: a.cohortId, data: { uid: a.uid, groupId: a.groupId } }),
  };

  // ---------- G1 admin api (approvals for everyone, C18) ----------
  // RULES-ATTACK C1: ONE team check for every cohort module, the same rule as team.js (LOGIC 4.2): a verified email,
  // then an admin (isAdminCaller), or an operator whose powers count only with 2-step in this sign-in (defaultTwoStep,
  // TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP) and before the cohort's accessEndsAt (livePowers). Anyone else, or an operator
  // with no live power there, is null: every module refuses null (not-team). No module keeps its own default.
  const teamActor = (a, cohortId) => teamActorOf({ db, isAdminCaller, now }, a, cohortId);
  const actorFor = (dbArg, a, cohortId) => teamActor(a, cohortId); // (db, auth, cohortId[, now]): notplaced, requests, attendance
  const actorForAuth = (a, cohortId) => teamActor(a, cohortId); // (auth, cohortId): checkin, digest, waitlist, T30
  const dgDeps = { db, now, writeEvent, org, jobs, mail, approvals: null, actorFor: actorForAuth };
  // approval handlers by kind; the removal one is added once attendance and undo exist (below)
  const approvalHandlers = { ...digestApprovals(dgDeps) };
  const adminApi = createAdminApi({ db, writeEvent, isAdmin: (a) => isAdminCaller(a), runner, logger, handlers: approvalHandlers });
  const approvals = adminApi.approvals;
  dgDeps.approvals = approvals;

  // ---------- services ----------
  const cohortDeps = { db, now, writeEvent, jobs, mail, approvals, org, undo: null, stamp: (t) => new Date(t) }; // undo set below
  const waitlist = createWaitlist({
    db, now, writeEvent, jobs, notify, actorFor: actorForAuth, homeZone: (cohort) => cohort?.homeZone ?? org.homeZone,
    people: { get: async (uid) => (await readDoc(`users/${uid}`)) || null },
    links: { offer: (id) => `/account/confirm?offer=${encodeURIComponent(id)}`, nextCohort: () => '/apply' },
  });
  let requests = null;
  const np = createNotPlaced({
    db, writeEvent, scheduler: jobs, homeZoneOf, actorFor, now, calendar: calendarAdapter, slack: slackAdapter,
    offerNextCohort: (a) => requests.offerNextCohort(a),
  });
  // E48 Automatic: the removal goes through the undo service as the system (0 seconds), the same path as Approve
  const attendance = createAttendance({ db, writeEvent, getSetting, scheduler: jobs, homeZoneOf, actorFor, now, hooks: {
    holdRemoval: ({ cohortId, memberId, key }) => holdRemoval({ cohortId, memberId, key, actor: { uid: 'system', system: true } }),
    // T26: a one-week switch is Done when its host session's window goes Final (E39), Lapsed when the host is gone
    windowFinal: ({ sessionId }) => requests.onHostFinal({ hostSessionId: sessionId }),
  } });
  async function hostGone(sessionId) {
    const s = await readDoc(`sessions/${sessionId}`);
    if (s && ['NotHeld', 'Cancelled'].includes(s.status)) return requests.onHostGone({ hostSessionId: sessionId });
    return null;
  }
  const pushDeps = { db, now, writeEvent, org };
  const push = createPushSender({ ...pushDeps, runner });
  const checkinDeps = {
    db, now, org, writeEvent, jobs, mail, approvals, push, actorFor: actorForAuth,
    deleteField: () => FieldValue.delete(),
    nameOf: async (uid) => String((await readDoc(`users/${uid}`))?.name || '').split(/\s+/)[0] || '',
  };
  const decisions = createDecisions({ db, writeEvent, schedule: enqueue, cancel, logger, now });
  // C20: marks/ and windows/ (T24's records)
  const markOf = async (tx, { cohortId, uid, number }) => {
    const s = await tx.get(db.doc(`marks/${cohortId}_${uid}_${number}`));
    if (!s.exists) return null;
    const d = s.data();
    return { value: d.value ?? null, final: d.final === true, finalAt: d.markFinalAt ?? null };
  };
  let undo = null;
  const undoProxy = { hold: (a) => undo.hold(a), cancel: (a) => undo.cancel(a), status: (a) => undo.status(a) };
  requests = createRequests({
    db, writeEvent, scheduler: jobs, homeZoneOf, markOf, actorFor, now,
    undo: undoProxy,
    calendar: calendarAdapter, slack: slackAdapter,
  });
  const groups = createGroups({
    db, writeEvent, undo: () => undo, jobs: () => runner, notPlaced: np, calendar, isAdmin: (a) => isAdminCaller(a), homeZoneOf,
    profilesOf: async (uids) => {
      const out = new Map();
      for (let i = 0; i < uids.length; i += 100) {
        const r = await auth.getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
        for (const u of r.users) out.set(u.uid, { name: u.displayName || '', email: u.email || '' });
      }
      return out;
    },
  });
  // G21 admin actions (remind, email selected, add facilitator, skip a week, add a session)
  const aa = createAdminActions({ db, writeEvent, isAdmin: (a) => isAdminCaller(a), authAdmin: auth, runner, calendar, attendance, onSessionMoved: (a) => requests.onSessionMoved(a), undo: undoProxy, homeZone: undefined, logger });
  // T16 undo (C04): the one service; its delayed run goes through the runner as job undoRun
  undo = createUndoService({
    db, writeEvent, getSetting, now: () => new Date(now()),
    scheduler: { enqueue: (j) => enqueue({ ...j, job: 'undoRun' }), cancel },
    executors: {
      ...onboardingUndo(cohortDeps),
      ...groups.executors,
      ...requests.executors,
      ...aa.executors,
      [REMOVAL_UNDO]: (h) => attendance.runRemoval({ memberId: h.payload?.memberId, key: h.payload?.key ?? null, previewShown: true, actor: h.payload?.actor?.system ? undefined : h.payload?.actor }),
      'slack.remove': (h) => slackAdapter.remove({ key: h.jobKey, cohortId: h.cohortId, uid: h.payload?.uid, groupId: h.payload?.groupId }),
    },
  });
  cohortDeps.undo = undo;
  // E48: a removal, approved by the team (people + approve, preview shown) or Automatic, is held for the 10 second
  // Undo, then attendance.runRemoval carries it out (RemovalPending -> Removed, email, Slack and calendar jobs).
  async function holdRemoval({ cohortId, memberId, key, actor }) {
    const cohort = await readDoc(`cohorts/${cohortId}`);
    if (!cohort) throw new PermanentError(`removal ${memberId}: no cohort ${cohortId}`);
    const member = await readDoc(`members/${memberId}`);
    const system = actor?.system === true;
    return undo.hold({
      cohort, trackId: member?.trackId ?? null,
      actor: system ? { uid: 'system' } : { uid: actor.uid, role: actor.role },
      kind: REMOVAL_UNDO, objectRef: `members/${memberId}`, jobKey: key,
      payload: { memberId, key: system ? key : null, actor: system ? { system: true } : actor },
      automation: system ? 'auto.removeOutOfReach' : null, reason: 'removal: out of reach (E48)',
    });
  }
  approvalHandlers.removal = {
    // admin-api has checked people + approve on the item; the logic table is given the same powers
    approve: async ({ approval, actor }) => {
      const memberId = approval?.subject?.memberId;
      const cohortId = approval?.cohortId;
      if (typeof memberId !== 'string' || !ID.test(memberId) || typeof cohortId !== 'string') throw new PermanentError('removal: the item names no member');
      const admin = actor?.role === 'admin';
      const who = { uid: actor.uid, role: actor.role, admin, powers: ['people', 'approve'], ...(admin ? {} : { power: 'people' }) };
      return holdRemoval({ cohortId, memberId, key: `removal:${approval.id}:${approval.version ?? 0}`, actor: who });
    },
  };
  const feedback = feedbackCallables({ db, now, writeEvent, org, notify: push, actorFor: actorForAuth, paths: { window: (id) => `windows/${id}`, mark: (c, u, k) => `marks/${c}_${u}_${k}` } });
  // app 0.1 (review F3): staff changes need a sign-in from the last 12 hours on top of the admin check
  const team = makeTeam({ db, auth, writeEvent, isAdmin: async (a) => (await isAdminCaller(a)) === true && recentSignIn(a, now()), logger });
  const importFns = makeImportCallables({ db, writeEvent, isAdmin: (a) => isAdminCaller(a), getStaff: async (uid) => readDoc(`staff/${uid}`) });
  const ob = onboardingCallables(cohortDeps);
  const undoFns = undoCallables(undo, { isAdminCaller });
  const ck = checkinCallables(checkinDeps);
  const fd = facilitatorCallables({ db, now, org });
  const participantDash = createParticipantDashboard({ db, homeZoneOf, slackLinkOf: async () => '' });
  const pc = pushCallables(pushDeps);
  const dg = digestCallables(dgDeps);
  const dh = decisionHandlers(decisions, logger);
  const t30 = () => ({
    db, now, org, getSetting, time, personTimeline, sessionTimeline,
    documentId: () => (FieldPath ? FieldPath.documentId() : '__name__'),
    actorFor: actorForAuth,
  });
  const people = makePeopleApi(t30());
  const sessions = makeSessionsApi(t30());

  // ---------- the callables: name -> { fn(req), err } ----------
  const C = {};
  const add = (name, fn, err = ERR.coded, opts = {}) => { C[name] = { fn, err, opts }; };
  add('listOperators', (r) => team.listOperators(r.auth, r.data), ERR.team);
  add('setOperatorPowers', (r) => team.setOperatorPowers(r.auth, r.data), ERR.team);
  add('removeOperator', (r) => team.removeOperator(r.auth, r.data), ERR.team);
  add('previewImport', (r) => importFns.previewImport(r), ERR.coded, { timeoutSeconds: 120, maxInstances: 1 });
  add('runImport', (r) => importFns.runImport(r), ERR.coded, { timeoutSeconds: 540, maxInstances: 1 });
  for (const n of ['decisionsOverview', 'previewDecisionBatch', 'sendDecisionBatch', 'undoDecisionBatch']) add(n, dh[n], ERR.coded, { timeoutSeconds: 120 });
  for (const n of ['confirmView', 'confirmPlace', 'saveFreeHours', 'declinePlace', 'leaveCourse', 'undoOnboarding']) add(n, ob[n], ERR.onboarding);
  add('cancelUndo', undoFns.cancelUndo, ERR.undo);
  add('undoStatus', undoFns.undoStatus, ERR.undo);
  for (const n of ['notPlacedChoices', 'notPlacedPick', 'notPlacedDecide']) add(n, np.callables[n], ERR.notPlaced);
  add('feedbackView', feedback.feedbackView, ERR.feedback);
  // T23 then T24: an accepted answer turns into a mark (C20); a failure here never fails the send
  add('sendFeedback', async (r) => {
    const out = await feedback.sendFeedback(r);
    const sessionId = r.data?.sessionId ?? r.data?.session;
    if (r.auth?.uid && typeof sessionId === 'string' && out && out.ok !== false) {
      try { await attendance.onAnswer({ sessionId, uid: r.auth.uid }); } catch (e) { logger.warn('attendance onAnswer failed', e?.message); }
    }
    return out;
  }, ERR.feedback);
  for (const n of Object.keys(attendance.callables)) add(n, attendance.callables[n], ERR.attendance);
  for (const n of ['checkInView', 'submitCheckIn', 'undoCheckIn']) add(n, ck[n], ERR.checkin);
  add('facilitatorDashboard', fd.facilitatorDashboard, ERR.fd);
  for (const n of Object.keys(groups.callables)) add(n, groups.callables[n], ERR.groups);
  for (const n of Object.keys(requests.callables)) add(n, requests.callables[n], ERR.requests);
  add('participantDashboard', participantDash.callables.participantDashboard, ERR.dashboard);
  for (const n of ['registerPushDevice', 'unregisterPushDevice', 'getPushPrefs', 'setPushPrefs']) add(n, pc[n], ERR.push);
  for (const n of ['digestPreview', 'digestList', 'digestApprove', 'digestSkip']) add(n, dg[n], ERR.digest);
  for (const n of ['remindFeedback', 'cohortEmailSelected', 'cohortAddFacilitator', 'cohortSkipWeek', 'cohortAddSession']) if (aa.callables[n]) add(n, aa.callables[n], ERR.adminActions);
  // G17 (W7): the team's feedback screen, wired when feedback.js has them
  for (const n of ['feedbackOverview', 'feedbackHide']) if (typeof feedback[n] === 'function') add(n, feedback[n], ERR.feedback);
  const t30call = (fn) => (r) => fn({ uid: r.auth?.uid, token: r.auth?.token }, r.data || {});
  add('cohortPeopleList', t30call(people.listPeople));
  add('cohortPersonStory', t30call(people.personStory));
  add('cohortSessionsWeek', t30call(sessions.sessionsWeek));
  add('cohortSessionDetail', t30call(sessions.sessionDetail));
  // Settings > Demo data (TEST site only): admins only, refused on the live project (demo.js)
  const demo = createDemo({ db, now, logger, actorFor: (a) => teamActor(a, null) });
  add('demoDataStatus', (r) => demo.status(r.auth), ERR.coded);
  add('loadDemoData', (r) => demo.load(r.auth), ERR.coded, { timeoutSeconds: 300, maxInstances: 1 });
  add('clearDemoData', (r) => demo.clear(r.auth), ERR.coded, { timeoutSeconds: 300, maxInstances: 1 });
  // 2.13 Settings > Connected services (connect.js): admins only through teamActor; App credentials the owner only
  const connectErr = (e) => (e instanceof HttpsError ? e : e instanceof ConnectError ? new HttpsError(e.code, e.message, { reason: e.reason }) : e);
  for (const [n, fn] of Object.entries(connect.callables)) add(n, fn, connectErr, { timeoutSeconds: 30, maxInstances: 1 });

  // ---------- jobs: every name any module schedules (C07, C21, C26) ----------
  const seen = new Set();
  const on = (name, fn, spec = {}) => {
    const n = jobName(name);
    if (seen.has(n) || runner.handlers.has(n)) return;
    seen.add(n);
    runner.register(n, { ...spec, run: async (ctx) => { await refreshOrg(); return fn(ctx.data ?? {}, ctx); } });
  };
  const reg = (name, spec) => {
    if (runner.handlers.has(name)) return;
    runner.register(name, { ...spec, run: async (ctx) => { await refreshOrg(); return spec.run(ctx); } });
  };
  // the welcome is enqueued only in Automatic; naming its automation lets the runner keep a dry run (LOGIC 3.1)
  const ONBOARDING_AUTOMATION = { welcome: 'auto.welcome' };
  for (const [k, fn] of Object.entries(onboardingJobs)) {
    const spec = ONBOARDING_AUTOMATION[k] ? { automation: ONBOARDING_AUTOMATION[k] } : {};
    on(`onboarding.${k}`, (p) => fn(cohortDeps, p), spec);
    const named = ONBOARDING_JOB?.[k];
    if (named) on(named, (p) => fn(cohortDeps, p), spec);
  }
  on('notPlacedLateJoiner', (p) => np.start({ memberId: p.memberId ?? `${p.cohortId}_${p.uid}`, reason: 'lateJoiner' }));
  on('waitlistSeatFreed', (p) => waitlist.seatFreed({ cohortId: p.cohortId, trackId: p.trackId, freedBy: p.freedBy ?? p.offerId ?? p.uid ?? p.reason }));
  for (const [n, fn] of Object.entries(waitlist.handlers)) on(n, (p) => fn(p));
  for (const [n, fn] of Object.entries(checkinJobs(checkinDeps))) on(n, (p) => fn(p));
  // The caller's key (jobKey(sessionId, 'windowOpen', version) and the rest) is kept on the jobAlias record: the
  // runner's own ctx.key is the alias ledger key (version 0), which isCurrent would always call stale (sim S1 bug 1).
  const callerKey = async (ctx) => {
    const ref = typeof ctx?.objectRef === 'string' && ctx.objectRef.startsWith('jobAlias/') ? ctx.objectRef : null;
    const k = ref ? (await readDoc(ref))?.key : null;
    return typeof k === 'string' && k ? k : ctx?.key;
  };
  for (const [n, fn] of Object.entries(attendance.handlers)) on(n, async (p, ctx) => fn({ key: await callerKey(ctx), data: p }));
  on(ATTENDANCE_HOOK, async (p) => {
    const r = await attendance.onCheckin(p);
    try { await hostGone(p.sessionId); } catch (e) { logger.warn('one-week switches of a host not held not lapsed', { sessionId: p.sessionId, error: e?.message }); }
    return r;
  });
  on('notPlacedPickDue', (p) => np.onPickDue(p));
  on('decisions.run', (p) => decisions.run(p));
  on('undoRun', (p) => undo.run(p));
  for (const n of Object.values({ a: 'switchEffective', b: 'requestAge', c: 'subFlag', d: 'subExpire' })) on(n, (p) => requests.onTimer(p));
  for (const [n, fn] of Object.entries(digestJobs(dgDeps))) on(n, (p) => fn(p), n.toLowerCase().includes('send') ? { provider: 'email' } : {});
  on('mailSend', async ({ id }) => {
    const q = await readDoc(`mailQueue/${id}`);
    return q ? writeMail(id, q.doc) : { skipped: 'gone' };
  });
  const calRun = async (p, ctx) => {
    const op = p.op ?? 'addSeriesGuest';
    if (typeof calendar[op] !== 'function') throw new PermanentError(`no calendar op ${op}`);
    const groupId = p.groupId ?? (p.sessionId ? (await readDoc(`sessions/${p.sessionId}`))?.groupId : null);
    const guest = p.uid ? await guestOf(p.uid) : p.guest;
    const fromAt = p.fromAt ?? p.from ?? (await sessionAt(groupId, p.fromSessionNumber));
    return calendar[op]({ ...p, groupId, guest, fromAt, ctx });
  };
  on('calendarOp', calRun, { provider: 'calendar' });
  on('calendarAddGuest', (p, ctx) => calRun({ ...p, op: 'addSeriesGuest' }, ctx), { provider: 'calendar' });
  on('calendarRemoveGuest', (p, ctx) => calRun({ ...p, op: 'removeSeriesGuest' }, ctx), { provider: 'calendar' });
  on('attendanceRecompute', async (p, ctx) => {
    logger.warn('attendanceRecompute has no handler in T24 yet', { cohortId: ctx.cohortId });
    return { skipped: 'not built' };
  });
  for (const [n, spec] of Object.entries(groups.jobSpecs)) reg(n, spec);
  for (const [n, spec] of Object.entries(aa.jobs || {})) reg(n, spec);
  for (const [n, spec] of Object.entries(slackJobs(slack, { db }))) reg(n, spec);
  // FX6: weekly session email, session reminder, at risk catch up (INTEGRATION-FX6.md)
  const weeklyDeps = { db, runner, mail, now, getSetting, org };
  weekly.register(runner, weeklyDeps);
  const messaging = { sendEach: async (m) => (await firebaseMessaging()).sendEach(m) };
  registerPushJobs({ register: (n, spec) => reg(n, spec) }, { ...pushDeps, messaging });

  // ---------- triggers ----------
  // C32: a new or moved session arms its timers (feedback window T24, check-in T25, digest G12); all keyed by version
  async function armSession(sessionId) {
    for (const [what, fn] of [
      ['window', () => attendance.scheduleWindow({ sessionId })],
      ['checkin', () => scheduleCheckin(checkinDeps, sessionId)],
      ['digest', () => scheduleDigest(dgDeps, sessionId)],
    ]) {
      try { await fn(); } catch (e) { logger.warn(`session ${what} timers not armed`, { sessionId, error: e?.message }); }
    }
  }
  const triggers = {
    async cohortWritten(event) {
      await refreshOrg();
      return onCohortWritten(db, event, { homeZone: org.homeZone });
    },
    async sessionCreated(event) {
      await refreshOrg();
      await armSession(event.params.sessionId);
      try { await weekly.onSessionWrite(weeklyDeps, { before: null, after: event.data?.after?.data?.() ?? event.data?.data?.() ?? null, sessionId: event.params.sessionId }); } catch (e) { logger.warn('weekly timers not set', { sessionId: event.params.sessionId, error: e?.message }); }
    },
    async sessionUpdated(event) {
      await refreshOrg();
      const before = event.data.before.data();
      const after = event.data.after.data();
      const r = await onSessionWrite(checkinDeps, { sessionId: event.params.sessionId, before, after });
      if (toMs(before?.startsAt) !== toMs(after?.startsAt) || before?.status !== after?.status || before?.version !== after?.version) await armSession(event.params.sessionId);
      try { await weekly.onSessionWrite(weeklyDeps, { before, after, sessionId: event.params.sessionId }); } catch (e) { logger.warn('weekly timers not set', { sessionId: event.params.sessionId, error: e?.message }); }
      if (after?.status === 'Cancelled' && before?.status !== 'Cancelled') {
        try { await hostGone(event.params.sessionId); } catch (e) { logger.warn('one-week switches of a cancelled host not lapsed', { sessionId: event.params.sessionId, error: e?.message }); }
      }
      return r;
    },
    // C17: outbox rows (T19, T24, T26, G7) go out through mail.send; a row that can not be built is marked, never guessed
    async outboxCreated(event) {
      await refreshOrg();
      const d = event.data?.data();
      if (!d || d.status !== 'Queued') return null;
      const ref = db.doc(`outbox/${event.params.id}`);
      try {
        const r = await mail.send({ template: d.templateKey, cohortId: d.cohortId, uid: d.toPersonId, zone: d.zoneUsed, data: d.data, testMode: d.testMode, dedupeKey: `outbox:${event.params.id}`, urgent: d.urgent === true });
        await ref.set({ status: r.skipped ? 'Skipped' : 'Sent', mailId: r.id ?? null, note: r.skipped ?? null, updatedAt: new Date(now()) }, { merge: true });
        return r;
      } catch (e) {
        logger.error('outbox row not sent', { id: event.params.id, template: d.templateKey, error: e?.message });
        await ref.set({ status: 'Failed', error: String(e?.message ?? e).slice(0, 500), updatedAt: new Date(now()) }, { merge: true });
        return null;
      }
    },
    // T12: the "decisions ready" Needs you item follows every change of a v2 application
    async applicationWritten(event) {
      const a = event.data?.after?.exists ? event.data.after.data() : event.data?.before?.data();
      if (!a?.cohortId || !a?.trackId) return null;
      const c = await readDoc(`cohorts/${a.cohortId}`);
      if (c?.system !== 'v2') return null;
      try { return await decisions.syncApproval({ cohortId: a.cohortId, trackId: a.trackId }); } catch (e) { logger.warn('decisions syncApproval failed', e?.message); return null; }
    },
  };

  // ---------- periodic work, from the existing 5 minute uptimeCheck (Cloud Scheduler stays at 3 jobs) ----------
  const crons = [
    runner.cron('cohortUndoSweep', { everyMinutes: 5 }, () => undo.sweep()),
    runner.cron('cohortStats', { everyMinutes: 15 }, () => adminApi.writeAllCohortStats()),
    runner.cron('cohortHourly', { everyMinutes: 60 }, async () => {
      const running = await db.collection('cohorts').where('system', '==', 'v2').get();
      const out = {};
      for (const d of running.docs) {
        if (['Closed', 'Archived', 'Planning'].includes(d.get('status'))) continue;
        try { out[d.id] = await waitlist.sweep({ cohortId: d.id }); } catch (e) { out[d.id] = { error: e?.message }; }
      }
      return out;
    }),
    runner.cron('cohortWeekly', { everyMinutes: 60 }, async () => ({ sessions: await weekly.sweepSessions(weeklyDeps), atRisk: await weekly.sweepAtRisk(weeklyDeps) })),
  ];
  async function sweeps() {
    await refreshOrg();
    const out = [];
    for (const fn of crons) {
      try { out.push(await fn()); } catch (e) { logger.error('cohort sweep failed', e?.message); }
    }
    return out;
  }

  // the callers of wireAdminApi and wireWaitlist build their own onCall: they get this onCall, which refreshes org
  const wrapOnCall = (onCall) => (opts, h) => onCall(opts, async (req) => { await refreshOrg(); return h(req); });
  const wireBuilt = (onCall, opts) => ({
    ...wireAdminApi({ onCall: wrapOnCall(onCall), HttpsError }, adminApi, opts),
    ...wireWaitlist({ onCall: wrapOnCall(onCall), HttpsError }, waitlist, opts),
  });

  // the two HTTPS callbacks of Connect (index.js connectGoogleCallback, connectSlackCallback)
  const http = { connectGoogleCallback: (req, res) => connect.callback('google', req, res), connectSlackCallback: (req, res) => connect.callback('slack', req, res) };
  return { teamActor, runner, org, refreshOrg, homeZone, jobs, mail, approvals, callables: C, triggers, sweeps, wireBuilt, http, connect, tokens: { google: getAccessToken, slack: slackTokenOf },
    services: { adminApi, waitlist, np, attendance, decisions, requests, groups, undo, calendar, slack, push, weekly: weeklyDeps } };
}
