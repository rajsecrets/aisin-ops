// AI Safety India: Cloud Functions (2nd gen), all in asia-south1 next to Firestore.
//
//   reminders        every hour: reminder emails for people who have an account but no application (pages/REMINDERS.md)
//   sendTestReminder callable, admins only: "Send a test to me" from admin.html
//   runRemindersNow  callable, admins only: run the reminder pass now, ignoring the window (respects testMode)
//   unsubscribe      public web page behind every reminder's unsubscribe link
//   validateAnswers  on every new application: trims answers that break the per-value limits the rules cannot
//                    check (src/answers.js), with an auditLog entry; then logs any schema drift (src/drift.js)
//   firestoreBackup  every night at 02:30 India time: export of the whole database to BACKUP_BUCKET (src/backup.js)
//   ingestHits       HTTPS, open (no key; it guards itself, src/analytics.js): cookie-free page view counts
//                    into analyticsDaily/{day} (src/analytics.js, feature #9)
//   uptimeCheck      every 5 minutes: /healthz on each site and the Luma feed's age; alert emails on incidents,
//                    state in status/current and incidents/{id} (src/uptime.js, feature #11)
//   applicationEmails   on every new application: confirmation to the applicant, notice to the team (src/instant.js, #16)
//   onSubmissionCreated on every new form submission (submissions/{id}): the same two emails; then logs any schema
//                    drift (src/drift.js, the shared Zod schemas; log only, the rules decide)
//   sendMail         on every new mail/{id}: sends it through the owner's Hostinger mailbox (src/mailer.js), writes
//                    delivery {state, attempts, endTime, error} back. Replaces the Trigger Email extension.
//   saveMailSettings callable, the owner only: Settings > Email. Checks the login, then stores the password
//                    encrypted (AES-256-GCM, MAIL_KEY) in private/mail
//   sendTestMail     callable, the owner only: "Send a test to me" in Settings > Email
//   adminMail        callable, owners, admins and listed operators: the real mailbox in the admin's Inbox, read over
//                    IMAP on demand (src/inbox/, docs/build/ADMIN-MAIL-PLAN.md)
//
// Scheduled jobs (Cloud Scheduler gives 3 free per billing account; keep it at 3, test/config.test.js checks it):
//   1. reminders        0 * * * *    Asia/Kolkata
//   2. firestoreBackup  30 2 * * *   Asia/Kolkata
//   3. uptimeCheck      */5 * * * *  Asia/Kolkata
//
// Cohort system v2 (release 2.11, src/cohort/wire.js builds every module once; mockups/cohort-admin/INTEGRATION-ALL.md):
//   cohortJobs       the one Cloud Tasks queue: every cohort job (T04 runner) fires through it
//   cohort* triggers cohorts (public projection T07), sessions (timers C32, check-in T25), outbox (mail C17),
//                    applications (T12 Needs you)
//   callables        team, import, decisions, onboarding, waitlist, undo, not placed, feedback, attendance, check-in,
//                    dashboards, groups, requests, push, digest, admin api, people and sessions (T10 to T30, G1 to G16)
//   The periodic cohort work (undo sweep, cohort stats, waitlist sweep) runs inside uptimeCheck through runner.cron,
//   so Cloud Scheduler stays at 3 jobs. Secrets: SLACK_BOT_TOKEN, GOOGLE_CAL_REFRESH, GOOGLE_CAL_CLIENT (on cohortJobs).
//
// Cost guard (BLAZE.md): every function scales to zero (minInstances 0), uses 256MiB and at most 1 or 2 instances.
// Nothing here is deployed yet. Needs the Blaze plan, the UNSUBSCRIBE_SECRET and MAIL_KEY secrets, the backup bucket
// and, once deployed, the sending address and password in admin Settings > Email (BLAZE.md has every step).

import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions, logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/scheduler';
import { onCall, onRequest, HttpsError } from 'firebase-functions/https';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/firestore';
import { onTaskDispatched } from 'firebase-functions/tasks';
import { defineSecret } from 'firebase-functions/params';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, FieldPath, Timestamp } from 'firebase-admin/firestore';
import { runReminders, sendTestToCaller, isAdminCaller, dailyCap, UNSUBSCRIBE_SECRET, auditAdmin } from './src/reminders.js';
import { ALERTS_ENABLED, BACKUP_CHECK_ENABLED, ENFORCE_APP_CHECK } from './src/config.js';
import { onStaffWrite, checkClaims, staffChangeOf, STAFF_ALERT_OPTIONS } from './src/alerts.js';
import { handleUnsubscribe } from './src/unsubscribe.js';
import { fixApplicationAnswers } from './src/answers.js';
import { startFirestoreExport, checkLastExport, backupCheckFields } from './src/backup.js';
import { handleIngest } from './src/analytics.js';
import { runUptime } from './src/uptime.js';
import { onNewApplication, onNewSubmission } from './src/instant.js';
import nodemailer from 'nodemailer';
import { createCohortWiring } from './src/cohort/wire.js';
import { MAIL_KEY, MAIL_FALLBACK_KEY, FALLBACK_SECRETS, parseFallback, processMail, drainMail, saveSettings, sendTest, mailOwner, auditMail } from './src/mailer.js';


initializeApp();
// Applies to every function below. Each function also names its own maxInstances so the limit is visible where it runs.
// A project with a small regional Cloud Run CPU quota gives each function a sixth of a CPU ('gcf_gen1') and one copy at
// most, so all of them fit (2.11.1). aisafetyindia-nov2026 is such a project, and it is the live one since 11 Nov 2026;
// remove it from this list only once its quota is raised. Every other project keeps the larger settings.
const SMALL_CPU_QUOTA_PROJECTS = Object.freeze(['aisafetyindia-nov2026']);
const SMALL_CPU_QUOTA = SMALL_CPU_QUOTA_PROJECTS.includes(process.env.GCLOUD_PROJECT || '');
// On a small CPU quota every function runs at most one copy: 127 functions at two copies each are over the quota.
const MAX2 = SMALL_CPU_QUOTA ? 1 : 2;
setGlobalOptions(SMALL_CPU_QUOTA
  ? { region: 'asia-south1', memory: '256MiB', cpu: 'gcf_gen1', minInstances: 0, maxInstances: 1 }
  : { region: 'asia-south1', memory: '256MiB', minInstances: 0, maxInstances: 2 });

export const reminders = onSchedule({
  schedule: '0 * * * *',            // on the hour, every hour; the code checks the send window itself
  timeZone: 'Asia/Kolkata',
  timeoutSeconds: 300,
  maxInstances: 1,
  retryCount: 0,                    // a failed hour is simply picked up by the next one
  secrets: [UNSUBSCRIBE_SECRET, MAIL_KEY, ...FALLBACK_SECRETS],   // FALLBACK_SECRETS is [] while FALLBACK_ENABLED is false
}, async () => {
  const result = await runReminders();
  logger.info('reminders', result);
  // Mail left waiting (over the daily cap, or sent before email was set up) goes out here, so it needs no 4th job.
  try { logger.info('mail retries', await drainMail(getFirestore(), mailDeps())); }
  catch (e) { logger.error('mail retries failed', e.message); }
  // Security alerts (src/alerts.js): custom claims have no trigger, so this hourly job compares them. Off by default.
  if (ALERTS_ENABLED) {
    try { const r = await checkClaims(getFirestore(), getAuth(), { FieldValue }); if (r.changes.length) logger.warn('custom claims changed', { count: r.changes.length }); }
    catch (e) { logger.error('claims check failed', e.message); }
  }
});

// What the mail sender needs. The reminder cap counts reminders actually sent, on top of the cap when they are queued.
// fallback: null while FALLBACK_ENABLED is false (src/config.js), so every mail goes exactly as before.
const fallbackConfig = () => (MAIL_FALLBACK_KEY ? parseFallback(MAIL_FALLBACK_KEY.value(), logger) : null);
const mailDeps = () => ({ secret: MAIL_KEY.value(), createTransport: nodemailer.createTransport, reminderCap: dailyCap(), logger, fallback: fallbackConfig() });

// App Check on a callable (src/config.js ENFORCE_APP_CHECK): logged on each call so the share of verified calls is known
// before enforcing. Never the token itself.
const appCheckOf = (req) => (req.app ? 'verified' : 'missing');

async function requireAdmin(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!(await isAdminCaller(req.auth))) throw new HttpsError('permission-denied', 'Admins only.');
}

// From admin.html:
//   const send = httpsCallable(getFunctions(app, 'asia-south1'), 'sendTestReminder');
//   await send({ kind: 'closingSoon' })      // or 'notApplied', 'startedWeek', 'startedLastDay', 'lastDay' (v2.9)
export const sendTestReminder = onCall({ secrets: [UNSUBSCRIBE_SECRET], timeoutSeconds: 30, maxInstances: 1, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  await requireAdmin(req);
  const r = await sendTestToCaller(req.auth, req.data || {});
  await auditAdmin(req.auth, r.ok ? `test reminder queued (${r.data?.kind || 'reminder'}) to ${r.to}` : `test reminder not sent: ${r.reason}`);
  if (!r.ok) throw new HttpsError('failed-precondition', r.reason);
  logger.info('test reminder queued', { by: req.auth.uid, id: r.id, appCheck: appCheckOf(req) });
  return r;
});

// From admin.html, a "Run now" button: same pass as the hourly one, but now, even outside the window.
// In test mode it only writes reminderLog (dryRun: true), so it is the way to preview who would get what.
export const runRemindersNow = onCall({ secrets: [UNSUBSCRIBE_SECRET], timeoutSeconds: 300, maxInstances: 1, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  await requireAdmin(req);
  const r = await runReminders({ force: true });
  await auditAdmin(req.auth, `reminders run by hand: ${r.skipped ? `skipped (${r.skipped})` : `${r.queued} ${r.testMode ? 'logged (test mode)' : 'queued'}`}`, r.queued);
  logger.info('reminders run by hand', { by: req.auth.uid, ...r, appCheck: appCheckOf(req) });
  return r;
});

export const unsubscribe = onRequest({ secrets: [UNSUBSCRIBE_SECRET], invoker: 'public', timeoutSeconds: 20, cors: false, maxInstances: MAX2 },
  (req, res) => handleUnsubscribe(req, res, UNSUBSCRIBE_SECRET.value()));

// firestore.rules check only the answers keys (the expression budget is too small for 60 values), so the
// value limits are enforced here, after the write. Out of limits: trimmed to fit, and an auditLog entry
// {actor: 'system:validateAnswers', action: 'answers', appId, note, count, at} says what was cut.
export const validateAnswers = onDocumentCreated({ document: 'applications/{appId}', timeoutSeconds: 30, maxInstances: MAX2 }, async (event) => {
  if (event.data?.data()?.demo === true) return null; // Settings > Demo data (src/cohort/demo.js): made-up, never checked
  const r = await fixApplicationAnswers(getFirestore(), event.params.appId, FieldValue);
  if (r.fixed) logger.warn('answers trimmed', { appId: event.params.appId, problems: r.problems.length, auditId: r.auditId });
  await driftCheck('application', event.params.appId, event.data);
  return r;
});

// Schema drift (src/drift.js): the shared Zod schemas look at the document the rules accepted, as created. Log only:
// the rules are the enforcement, so nothing is refused, changed or held back, and a failed check never fails the trigger.
async function driftCheck(what, id, snap) {
  try {
    const doc = snap && typeof snap.data === 'function' ? snap.data() : null;
    if (!doc) return false;
    const d = await import('./src/drift.js');
    return d.logDrift(logger, what, id, what === 'application' ? d.checkApplication(doc) : d.checkSubmission(doc));
  } catch (e) {
    logger.error('schema drift check failed', { what, id, error: e.message });
    return false;
  }
}

// Nightly backup. The export itself runs inside Google; this only starts it (src/backup.js).
// One retry if starting it fails; each attempt writes to its own timestamped folder, so a retry never overwrites.
export const firestoreBackup = onSchedule({
  schedule: '30 2 * * *',           // 02:30 India time, every night
  timeZone: 'Asia/Kolkata',
  timeoutSeconds: 60,
  maxInstances: 1,
  retryCount: 1,
}, async () => {
  const status = getFirestore().doc('status/current');
  // Off by default (src/config.js): how last night's export ended, written before tonight's starts, so it shows even
  // when tonight's cannot start.
  if (BACKUP_CHECK_ENABLED) {
    const check = await checkLastExport({ operation: (await status.get()).get('lastBackupOperation') });
    (check.state === 'done' ? logger.info : logger.error)('previous backup', check);
    await status.set(backupCheckFields(check, FieldValue.serverTimestamp()), { merge: true });
  }
  const r = await startFirestoreExport();
  logger.info('firestore backup started', r);
  // For the admin Status card. The export itself finishes inside Google a few minutes later.
  await status.set({ lastBackupAt: FieldValue.serverTimestamp(), lastBackupPrefix: r.outputUriPrefix,
    ...(BACKUP_CHECK_ENABLED ? { lastBackupOperation: r.operation } : {}) }, { merge: true });
});

// Cookie-free analytics (src/analytics.js). Public URL with no key: shape, size, rate and daily caps instead.
export const ingestHits = onRequest({ invoker: 'public', timeoutSeconds: 20, cors: false, maxInstances: MAX2 },
  (req, res) => handleIngest(req, res, { db: getFirestore(), FieldValue }).catch((e) => {
    logger.error('ingestHits failed', e.message);
    if (!res.headersSent) res.status(500).json({ ok: false, error: 'not counted' });
  }));

// Uptime alerts (src/uptime.js). The third and last free scheduled job.
export const uptimeCheck = onSchedule({
  schedule: '*/5 * * * *',          // every 5 minutes
  timeZone: 'Asia/Kolkata',
  timeoutSeconds: 120,
  maxInstances: 1,
  retryCount: 0,                    // the next run is 5 minutes away anyway
}, async () => {
  const r = await runUptime({ db: getFirestore(), FieldValue, Timestamp, logger });
  logger.info('uptime', r);
  // the cohort system's periodic work, each once per its own period (runner.cron): no 4th scheduled job
  try { logger.info('cohort sweeps', await cohort.sweeps()); }
  catch (e) { logger.error('cohort sweeps failed', e.message); }
});

// Instant emails (src/instant.js): fixed mail ids, so a retried trigger never sends twice.
export const applicationEmails = onDocumentCreated({ document: 'applications/{appId}', timeoutSeconds: 30, maxInstances: MAX2 }, async (event) => {
  if (event.data?.data()?.demo === true) return null; // demo applications (src/cohort/demo.js) never email anyone
  const r = await onNewApplication(getFirestore(), event.params.appId, { FieldValue, Timestamp });
  logger.info('application emails', { appId: event.params.appId, ...r });
  return r;
});

export const onSubmissionCreated = onDocumentCreated({ document: 'submissions/{subId}', timeoutSeconds: 30, maxInstances: MAX2 }, async (event) => {
  const r = await onNewSubmission(getFirestore(), event.params.subId, { FieldValue, Timestamp });
  logger.info('submission emails', { subId: event.params.subId, ...r });
  await driftCheck('submission', event.params.subId, event.data);
  return r;
});

// ---------- our own mail sender (src/mailer.js), in place of the Trigger Email extension ----------

// Every new mail document, whoever wrote it (instant emails, reminders, uptime, decisions from admin.html).
// A retried trigger is harmless: the document is claimed in a transaction and sent once.
export const sendMail = onDocumentCreated({ document: 'mail/{mailId}', secrets: [MAIL_KEY, ...FALLBACK_SECRETS], timeoutSeconds: 60, maxInstances: MAX2 }, async (event) => {
  const r = await processMail(getFirestore(), event.params.mailId, mailDeps());
  return r;
});

// From admin-settings.html (firebase/firebase-mail.js): { user, password?, fromName, host, port, replyTo }.
// The password is checked with the server, then stored encrypted; it is never returned or logged.
// Owner only (THREAT_MODEL.md F1): both use the stored mailbox password, so another admin gets permission-denied.
// Every attempt is logged with who, the host and port asked for and whether a password came with it, never the password.
async function requireMailOwner(req, what, attempt) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!(await mailOwner(getFirestore(), req.auth))) {
    logger.warn(`${what} refused`, { by: req.auth.uid, ...attempt, reason: 'not the owner' });
    return false;
  }
  return true;
}
// A refused attempt is logged in auditLog too, so the owner sees who tried (never the password).
async function mailOwnerOr403(req, what, attempt) {
  if (await requireMailOwner(req, what, attempt)) return;
  await auditMail(getFirestore(), req.auth, what === 'test mail' ? 'email' : 'settings',
    `${what} refused, not the owner${attempt.host ? `: ${attempt.user || ''} via ${attempt.host}:${attempt.port || ''}` : ''}`);
  throw new HttpsError('permission-denied', 'Only the owner can change mail settings.');
}
const mailAttempt = (d = {}) => ({ host: String(d.host ?? '').slice(0, 253) || null, port: d.port == null ? null : String(d.port).slice(0, 10),
  user: String(d.user ?? '').slice(0, 254).toLowerCase() || null, withPassword: typeof d.password === 'string' && d.password.length > 0 });

export const saveMailSettings = onCall({ secrets: [MAIL_KEY], timeoutSeconds: 30, maxInstances: 1, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  const attempt = mailAttempt(req.data || {});
  await mailOwnerOr403(req, 'mail settings', attempt);
  const r = await saveSettings(getFirestore(), req.auth, req.data || {}, { secret: MAIL_KEY.value(), createTransport: nodemailer.createTransport });
  logger.info('mail settings saved', { by: req.auth.uid, ...attempt, ok: r.ok, field: r.field || null, code: r.code || null, appCheck: appCheckOf(req) });
  return r;
});

export const sendTestMail = onCall({ secrets: [MAIL_KEY, ...FALLBACK_SECRETS], timeoutSeconds: 30, maxInstances: 1, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  await mailOwnerOr403(req, 'test mail', {});
  // { via: 'fallback' } tests the fallback provider; ignored while the fallback is off.
  const via = MAIL_FALLBACK_KEY && req.data?.via === 'fallback' ? 'fallback' : 'hostinger';
  const r = await sendTest(getFirestore(), req.auth, { secret: MAIL_KEY.value(), createTransport: nodemailer.createTransport, fallback: fallbackConfig() }, { via });
  logger.info('test mail', { by: req.auth.uid, ok: r.ok, code: r.code || null, ...(MAIL_FALLBACK_KEY ? { via } : {}), appCheck: appCheckOf(req) });
  return r;
});

// ---------- security alerts (src/alerts.js), OFF until ALERTS_ENABLED in src/config.js ----------
// Every create, change or delete of staff/{uid} emails every owner: who, what, and who did it (from auditLog).
// While ALERTS_ENABLED is false this export is undefined, so a deploy does not create the function at all.
export const onStaffChange = ALERTS_ENABLED
  ? onDocumentWritten(STAFF_ALERT_OPTIONS, (event) => onStaffWrite(getFirestore(), staffChangeOf(event), FieldValue))
  : undefined;

// ---------- cohort system v2 (release 2.11): src/cohort/wire.js ----------
// Secret Manager only (no host env vars). Read only inside a call, never at load.
const SLACK_BOT_TOKEN = defineSecret('SLACK_BOT_TOKEN');        // T21: the Slack bot token (xoxb)
const GOOGLE_CAL_REFRESH = defineSecret('GOOGLE_CAL_REFRESH');  // T20: the AISIN account's refresh token (calendar, Meet)
const GOOGLE_CAL_CLIENT = defineSecret('GOOGLE_CAL_CLIENT');    // T20: OAuth client { client_id, client_secret } as JSON
// 2.13: MAIL_KEY opens the connections made in Settings > Connected services (src/cohort/connect.js), which come
// first; the three above are the old way, used only while nothing is connected (an unused one may hold "-").
const COHORT_SECRETS = [SLACK_BOT_TOKEN, GOOGLE_CAL_REFRESH, GOOGLE_CAL_CLIENT, MAIL_KEY];

// The LOCAL functions emulator only (FUNCTIONS_EMULATOR=true and project demo-aisin, testkit/guard.js): the fast clock
// of the real-life run (tools/e2e-cohort.mjs moves it through _testkit/clock), fake Google and Slack clients, and no
// Cloud Tasks (the clock hook fires the jobs/ ledger itself). Deployed functions never load the testkit.
// (No top-level await: the emulator loads this file with require(), so the kit is loaded on the first call.)
const EMU = process.env.FUNCTIONS_EMULATOR === 'true' && process.env.FIRESTORE_EMULATOR_HOST
  && (process.env.GCLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || '{}').projectId) === 'demo-aisin' ? (() => {
  const st = { fx: null };
  st.ready = import('./src/cohort/testkit/emulator.js').then(async (kit) => {
    if (!kit.inEmulator()) throw new Error('testkit: not the demo-aisin emulator');
    st.fx = await kit.emulatorServices({ db: getFirestore() });
  });
  st.ready.catch((e) => logger.error('testkit not loaded', e.message));
  // a client whose calls go to the fake once it is loaded (never a real Google or Slack client in the emulator)
  const late = (pick) => new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : async (...a) => { await st.ready; return pick(st.fx)[k](...a); }) });
  st.clients = { calendar: late((f) => f.google.calendar), meet: late((f) => f.google.meet), slack: late((f) => f.slack) };
  st.queue = { enqueue: async () => null, delete: async () => null };
  st.now = () => (st.fx ? st.fx.now() : Date.now());
  return st;
})() : null;
// every cohort handler reads the clock first (fresh: a job fired right after a move sees that move)
const syncClock = async () => { if (EMU) { await EMU.ready; await EMU.fx.sync(true); } };
const withClock = (fn) => async (...a) => { await syncClock(); return fn(...a); };

const cohort = createCohortWiring({
  db: getFirestore(), auth: getAuth(), FieldValue, FieldPath, HttpsError, isAdminCaller, logger,
  secrets: { slackToken: () => SLACK_BOT_TOKEN.value(), googleRefresh: () => GOOGLE_CAL_REFRESH.value(), googleClient: () => GOOGLE_CAL_CLIENT.value(), connectKey: () => MAIL_KEY.value() },
  ...(EMU ? { now: EMU.now, clients: EMU.clients, queue: EMU.queue } : {}),
});
// One callable of the cohort system: errors become HttpsError by their module's own mapping (wire.js)
function cohortCall(name, extra = {}) {
  const c = cohort.callables[name];
  if (!c) throw new Error(`cohort callable ${name} is not wired`);
  return onCall({ timeoutSeconds: 60, maxInstances: MAX2, enforceAppCheck: ENFORCE_APP_CHECK, ...c.opts, ...extra }, async (req) => {
    await syncClock();
    await cohort.refreshOrg();
    try { return await c.fn(req); }
    catch (e) { throw c.err(e); }
  });
}
// A callable whose module may not have it yet: undefined (not deployed) until it does, like onStaffChange
const cohortCallIf = (name) => (cohort.callables[name] ? cohortCall(name) : undefined);

// T04: the one task queue. The runner retries with its own backoff, so Cloud Tasks retries only a crash.
export const cohortJobs = onTaskDispatched({
  retryConfig: { maxAttempts: 5, minBackoffSeconds: 60, maxBackoffSeconds: 3600 },
  rateLimits: { maxConcurrentDispatches: 6, maxDispatchesPerSecond: 5 },
  timeoutSeconds: 540, maxInstances: MAX2, secrets: COHORT_SECRETS,
}, async (req) => {
  await syncClock();
  const res = await cohort.runner.dispatch(req.data);
  if (res?.status === 'invalid') logger.warn('cohort job payload refused', { job: req.data?.job });
});

// T07: the public projection of each cohort (cohortsPublic/{id}); no event, no email
export const cohortPublic = onDocumentWritten({ document: 'cohorts/{cohortId}', maxInstances: 1 }, withClock((event) => cohort.triggers.cohortWritten(event)));
// C32: a new session arms its feedback window (T24), check-in (T25) and digest (G12) timers
export const cohortSessionCreated = onDocumentCreated({ document: 'sessions/{sessionId}', maxInstances: MAX2 }, withClock((event) => cohort.triggers.sessionCreated(event)));
// T25: a check-in written through the rules is applied or put back; a moved session re-arms its timers
export const cohortCheckInWrite = onDocumentUpdated({ document: 'sessions/{sessionId}', maxInstances: MAX2 }, withClock((event) => cohort.triggers.sessionUpdated(event)));
// C17: outbox/{id} rows (T19, T24, T26, G7) become mail/{id} through the one mail path
export const cohortOutbox = onDocumentCreated({ document: 'outbox/{id}', maxInstances: MAX2 }, withClock((event) => cohort.triggers.outboxCreated(event)));
// T12: the "decisions ready" Needs you item follows every v2 application change
export const cohortApplicationWrite = onDocumentWritten({ document: 'applications/{appId}', maxInstances: MAX2 }, withClock((event) => cohort.triggers.applicationWritten(event)));

// G1 (cohortSetup, approvals, names, serverTime, orgSettings) and T15 (waitlist): built by their own wire helpers
export const { cohortSetup, listApprovals, approveApproval, declineApproval, snoozeApproval, cohortNames, serverTime, orgSettings,
  cohortWaitlistList, cohortWaitlistReorder, cohortWaitlistRemove, cohortWaitlistPutBack, cohortWaitlistWithdraw, cohortWaitlistApprove,
  cohortOfferOpen, cohortOfferDecline } = cohort.wireBuilt(EMU ? (o, h) => onCall(o, withClock(h)) : onCall, { timeoutSeconds: 60, maxInstances: MAX2, enforceAppCheck: ENFORCE_APP_CHECK });

// T10 operator powers
export const listOperators = cohortCall('listOperators');
export const setOperatorPowers = cohortCall('setOperatorPowers');
export const removeOperator = cohortCall('removeOperator');
// T11 import Cohort 2
export const previewImport = cohortCall('previewImport');
export const runImport = cohortCall('runImport');
// T12 decisions in batches
export const decisionsOverview = cohortCall('decisionsOverview');
export const previewDecisionBatch = cohortCall('previewDecisionBatch');
export const sendDecisionBatch = cohortCall('sendDecisionBatch');
export const undoDecisionBatch = cohortCall('undoDecisionBatch');
// T14 onboarding
export const confirmView = cohortCall('confirmView');
export const confirmPlace = cohortCall('confirmPlace');
export const saveFreeHours = cohortCall('saveFreeHours');
export const declinePlace = cohortCall('declinePlace');
export const leaveCourse = cohortCall('leaveCourse');
export const undoOnboarding = cohortCall('undoOnboarding');
// T16 undo
export const cancelUndo = cohortCall('cancelUndo');
export const undoStatus = cohortCall('undoStatus');
// T19 not placed
export const notPlacedChoices = cohortCall('notPlacedChoices');
export const notPlacedPick = cohortCall('notPlacedPick');
export const notPlacedDecide = cohortCall('notPlacedDecide');
// T23 feedback form
export const feedbackView = cohortCall('feedbackView');
export const sendFeedback = cohortCall('sendFeedback');
// T24 attendance
export const attendanceCorrect = cohortCall('attendanceCorrect');
export const attendanceClaim = cohortCall('attendanceClaim');
export const attendanceClaimAnswer = cohortCall('attendanceClaimAnswer');
export const attendanceClaimDecide = cohortCall('attendanceClaimDecide');
export const attendanceWindowStretch = cohortCall('attendanceWindowStretch');
export const attendanceWindowReopen = cohortCall('attendanceWindowReopen');
export const attendanceConfirmHeld = cohortCall('attendanceConfirmHeld');
// T25 check-in
export const checkInView = cohortCall('checkInView');
export const submitCheckIn = cohortCall('submitCheckIn');
export const undoCheckIn = cohortCall('undoCheckIn');
// T28 facilitator dashboard, G16 participant dashboard
export const facilitatorDashboard = cohortCall('facilitatorDashboard');
export const participantDashboard = cohortCall('participantDashboard');
// G7 times and groups
export const cohortGroupsBoard = cohortCall('cohortGroupsBoard');
export const cohortGroupsSave = cohortCall('cohortGroupsSave');
export const cohortGroupsSuggest = cohortCall('cohortGroupsSuggest');
export const cohortGroupsPublish = cohortCall('cohortGroupsPublish');
export const cohortGroupsUndo = cohortCall('cohortGroupsUndo');
export const cohortNotPlacedAction = cohortCall('cohortNotPlacedAction');
// T26 requests
export const requestsView = cohortCall('requestsView');
export const switchPreview = cohortCall('switchPreview');
export const bookWeekSwitch = cohortCall('bookWeekSwitch');
export const cancelWeekSwitch = cohortCall('cancelWeekSwitch');
export const askGroupSwitch = cohortCall('askGroupSwitch');
export const askTrackChange = cohortCall('askTrackChange');
export const askNextCohort = cohortCall('askNextCohort');
export const withdrawRequest = cohortCall('withdrawRequest');
export const decideRequest = cohortCall('decideRequest');
export const acceptRollover = cohortCall('acceptRollover');
export const moveOptions = cohortCall('moveOptions');
export const moveSession = cohortCall('moveSession');
export const askSubstitute = cohortCall('askSubstitute');
export const substituteCoAnswer = cohortCall('substituteCoAnswer');
export const acceptSubstitute = cohortCall('acceptSubstitute');
export const assignSubstitute = cohortCall('assignSubstitute');
export const cancelSubstitute = cohortCall('cancelSubstitute');
// G8 push
export const registerPushDevice = cohortCall('registerPushDevice');
export const unregisterPushDevice = cohortCall('unregisterPushDevice');
export const getPushPrefs = cohortCall('getPushPrefs');
export const setPushPrefs = cohortCall('setPushPrefs');
// G12 feedback digest
export const digestPreview = cohortCall('digestPreview');
export const digestList = cohortCall('digestList');
export const digestApprove = cohortCall('digestApprove');
export const digestSkip = cohortCall('digestSkip');
// T30 admin People and Sessions (read only)
export const cohortPeopleList = cohortCall('cohortPeopleList');
export const cohortPersonStory = cohortCall('cohortPersonStory');
export const cohortSessionsWeek = cohortCall('cohortSessionsWeek');
export const cohortSessionDetail = cohortCall('cohortSessionDetail');
// G21 admin actions (People and Sessions screens)
export const remindFeedback = cohortCall('remindFeedback');
export const cohortEmailSelected = cohortCall('cohortEmailSelected');
export const cohortAddFacilitator = cohortCall('cohortAddFacilitator');
export const cohortSkipWeek = cohortCall('cohortSkipWeek');
export const cohortAddSession = cohortCall('cohortAddSession');
// G17 the team's feedback screen (W7 is adding them to feedback.js)
export const feedbackOverview = cohortCallIf('feedbackOverview');
export const feedbackHide = cohortCallIf('feedbackHide');
// Settings > Demo data (src/cohort/demo.js): a test row's project or the emulators only; refused on the live project
// (shared/sites.js LIVE_SITE, aisafetyindia-nov2026)
export const demoDataStatus = cohortCall('demoDataStatus');
export const loadDemoData = cohortCall('loadDemoData');
export const clearDemoData = cohortCall('clearDemoData');
// 2.13 Settings > Connected services (src/cohort/connect.js): Connect Google Calendar and Meet, Add to Slack, Disconnect,
// the test invite and the owner's App credentials. Tokens are stored encrypted with MAIL_KEY in private/connections.
const CONNECT_KEY = { secrets: [MAIL_KEY] };
export const connectionsStatus = cohortCall('connectionsStatus');
export const connectGoogleStart = cohortCall('connectGoogleStart');
export const connectSlackStart = cohortCall('connectSlackStart');
export const disconnectService = cohortCall('disconnectService', CONNECT_KEY);
export const sendTestInvite = cohortCall('sendTestInvite', CONNECT_KEY);
export const saveAppCredentials = cohortCall('saveAppCredentials', CONNECT_KEY);
// The providers send the browser here (the addresses are shared/sites.js functionsOrigin + the name; SETUP.md). Public:
// the one-use state, bound to the admin and 10 minutes old at most, is the check.
const CALLBACK_OPTS = { secrets: [MAIL_KEY], invoker: 'public', timeoutSeconds: 30, cors: false, maxInstances: MAX2 };
export const connectGoogleCallback = onRequest(CALLBACK_OPTS, (req, res) => cohort.http.connectGoogleCallback(req, res));
export const connectSlackCallback = onRequest(CALLBACK_OPTS, (req, res) => cohort.http.connectSlackCallback(req, res));

// ==================== AISIN FORMS (suite 1.0; src/forms/forms.js) ====================
// Generic forms: formCreate, formPublish, formSettings (edit role), formLoad and formSubmit (who the form names: cohort
// members, anyone signed in, or anyone with the link, owner decision 6 of 9 Nov 2026), formResults and formExport
// (results roles). Every check is in src/forms/forms.js.
// formLoad and formSubmit are public, so App Check is always enforced and each token is consumed once (the browser asks
// for limited use tokens); only the emulator and demo- projects skip it. The owner creates the App Check keys before
// go-live. FORMS_KEY (Secret Manager, an owner task before the first deploy: 32 random bytes as hex) signs the load
// token and keys the hashed addresses; the emulator uses a fixed test key.
import { makeForms, FormError } from './src/forms/forms.js';
const FORMS_KEY = defineSecret('FORMS_KEY');
const FORMS_PROJECT = process.env.GCLOUD_PROJECT || (() => { try { return JSON.parse(process.env.FIREBASE_CONFIG || '{}').projectId || ''; } catch { return ''; } })();
const FORMS_LOCAL = process.env.FUNCTIONS_EMULATOR === 'true' || /^demo-/.test(FORMS_PROJECT);
const formsKey = () => {
  let v = '';
  try { v = FORMS_KEY.value(); } catch { v = ''; }
  if (v) return v;
  if (FORMS_LOCAL) return 'emulator-only-forms-key';
  throw new HttpsError('failed-precondition', 'Forms are not set up yet.');
};
const forms = makeForms({ db: getFirestore(), FieldValue, isAdmin: (a) => isAdminCaller(a), key: formsKey, logger });
const formsCall = (name, extra = {}) => onCall({ timeoutSeconds: 30, maxInstances: MAX2, enforceAppCheck: ENFORCE_APP_CHECK, ...extra }, async (req) => {
  try { return await forms[name](req); }
  catch (e) {
    if (e instanceof FormError) throw new HttpsError(e.code, e.message, e.details);
    logger.error(`${name} failed`, e.message);
    throw new HttpsError('internal', 'Something went wrong. Try again.');
  }
});
const FORMS_ANSWER = { secrets: [FORMS_KEY], enforceAppCheck: !FORMS_LOCAL, consumeAppCheckToken: !FORMS_LOCAL };
export const formCreate = formsCall('formCreate');
export const formPublish = formsCall('formPublish');
export const formSettings = formsCall('formSettings');
export const formLoad = formsCall('formLoad', FORMS_ANSWER);
export const formSubmit = formsCall('formSubmit', FORMS_ANSWER);
export const formResults = formsCall('formResults');
export const formExport = formsCall('formExport', { timeoutSeconds: 60 });
// ================================== end AISIN FORMS ==================================

// ==================== REPORT A PROBLEM (connector 4; src/report/, ENGINEERING-CONNECTORS.md 2.4) ====================
// reportProblem: anyone, from the app's /report page (the website footer links there). CORS: this project's app and
// website origins only. It is public, so App Check is always enforced and each token is consumed once (the page asks
// for limited use tokens), exactly like formLoad and formSubmit; only the emulator and demo- projects skip it. The other
// guards are in src/report/report.js: the trap, the 3-second floor and the rate limits stored in Firestore. reportFixed: staff, from the Inbox (Mark fixed).
// The HMAC key that names the limit documents is derived from UNSUBSCRIBE_SECRET, so a deploy needs no new secret; in
// the emulator a fixed test key is used.
import { createHmac as reportHmac } from 'node:crypto';
import { makeReport, ReportError, pageOrigins } from './src/report/report.js';
import { queueMails as reportQueueMails } from './src/instant.js';
const REPORT_PROJECT = process.env.GCLOUD_PROJECT || (() => { try { return JSON.parse(process.env.FIREBASE_CONFIG || '{}').projectId || ''; } catch { return ''; } })();
const REPORT_LOCAL = process.env.FUNCTIONS_EMULATOR === 'true' || /^demo-/.test(REPORT_PROJECT);
const reportKey = () => {
  let v = '';
  try { v = UNSUBSCRIBE_SECRET.value(); } catch { v = ''; }
  if (v) return reportHmac('sha256', v).update('aisin-report-rate-v1').digest('hex');
  if (REPORT_LOCAL) return 'emulator-only-report-key';
  throw new HttpsError('failed-precondition', 'Report a problem is not set up yet.');
};
const reports = makeReport({ db: getFirestore(), FieldValue, Timestamp, key: reportKey, origins: pageOrigins(REPORT_PROJECT),
  isAdminCaller, queueMails: reportQueueMails, logger });
const reportCall = (name, extra) => onCall({ timeoutSeconds: 20, maxInstances: MAX2, memory: '256MiB', enforceAppCheck: ENFORCE_APP_CHECK, ...extra }, async (req) => {
  try { return await reports[name](req); }
  catch (e) {
    if (e instanceof ReportError) throw new HttpsError(e.code, e.message, e.details);
    logger.error(`${name} failed`, e.message);
    throw new HttpsError('internal', 'Something went wrong. Try again.');
  }
});
export const reportProblem = reportCall('reportProblem', { cors: pageOrigins(REPORT_PROJECT, 'public'), secrets: [UNSUBSCRIBE_SECRET], enforceAppCheck: !REPORT_LOCAL, consumeAppCheckToken: !REPORT_LOCAL });
export const reportFixed = reportCall('reportFixed', { cors: pageOrigins(REPORT_PROJECT, 'app') });
// ================================== end REPORT A PROBLEM ==================================

// ==================== ADMIN MAILBOX (src/inbox/, docs/build/ADMIN-MAIL-PLAN.md) ====================
// adminMail: real email in the admin's Inbox. One callable with an `action` (status, list, read, flags, move, attachment,
// send, access, setAccess), so the project's small CPU quota pays for one function only. It reads the Hostinger mailbox
// the mail sender already sends from (the login in private/mail, opened with MAIL_KEY), connects for the one call and
// closes. Owners and admins, and the operators the owner lists (action setAccess). The module and its two packages
// (imapflow, sanitize-html) are loaded on the first call, so no other function pays for them at start.
let inboxApp = null;
const inboxOf = async () => {
  if (!inboxApp) {
    const [{ makeInbox, InboxError }, { ImapFlow }] = await Promise.all([import('./src/inbox/inbox.js'), import('imapflow')]);
    inboxApp = { InboxError, ...makeInbox({ db: getFirestore(), isAdminCaller, isOwner: (a) => mailOwner(getFirestore(), a), secret: () => MAIL_KEY.value(),
      createImap: (options) => new ImapFlow(options), createTransport: nodemailer.createTransport, logger }) };
  }
  return inboxApp;
};
export const adminMail = onCall({ secrets: [MAIL_KEY], timeoutSeconds: 60, maxInstances: 1, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  const app = await inboxOf();
  try { return await app.adminMail(req); }
  catch (e) {
    if (e instanceof app.InboxError) throw new HttpsError(e.code, e.message, e.details);
    logger.error('adminMail failed', { code: String(e?.code || '').slice(0, 40) || null });
    throw new HttpsError('internal', 'Something went wrong. Try again.', { reason: 'ERROR' });
  }
});
// ================================== end ADMIN MAILBOX ==================================

// ==================== AISIN DOCS: start (src/docs/, docs/build/DOCS-DATA.md) ====================
// Callables only, no timers. Every permission is checked in src/docs/docs.js. Yjs is loaded on first use (docCompact and
// template copies), so it must be in this package's dependencies before deploy.
import { createDocs, toHttps as docsToHttps } from './src/docs/docs.js';
import { teamActorOf as docsTeamActorOf } from './src/cohort/wire.js';
const docsApp = createDocs({
  db: getFirestore(), isAdminCaller, logger,
  teamActor: (a, cohortId) => docsTeamActorOf({ db: getFirestore(), isAdminCaller }, a, cohortId),
  loadY: () => import('yjs'),
});
function docsCall(name) {
  const c = docsApp.callables[name];
  if (!c) throw new Error(`docs callable ${name} is not wired`);
  return onCall({ timeoutSeconds: c.timeoutSeconds || 60, maxInstances: MAX2, enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
    try { return await c.fn(req); }
    catch (e) {
      if (e?.name !== 'DocsError') logger.error(`docs ${name} failed`, e?.message);
      throw docsToHttps(e, HttpsError);
    }
  });
}
export const docsCreateWeekly = docsCall('docsCreateWeekly');
export const docTemplateCreate = docsCall('docTemplateCreate');
export const docEnsureRow = docsCall('docEnsureRow');
export const docCompact = docsCall('docCompact');
export const docLinkCreate = docsCall('docLinkCreate');
export const docLinkRevoke = docsCall('docLinkRevoke');
export const docLinkOpen = docsCall('docLinkOpen');
export const docTrash = docsCall('docTrash');
export const docRestore = docsCall('docRestore');
export const docDeleteForever = docsCall('docDeleteForever');
// ==================== AISIN DOCS: end ====================

// ==================== COPY INVITE LINK (Team, owner yes 25 Nov 2026; src/invite-link.js) ====================
// An admin copies a one-time link for a pending invite; the person opens /join, signs in with the invited email, and
// the server grants exactly what the invite says. Only the token's hash is stored, in inviteLinks/ (server only).
import { makeInviteLinks, toHttps as inviteLinkHttps } from './src/invite-link.js';
import { APP as INVITE_APP, isOwnerEmail as inviteOwnerEmail } from './src/config.js';
import { recentSignIn as inviteRecentSignIn } from './src/signin.js';
const inviteLinks = makeInviteLinks({ db: getFirestore(), auth: getAuth(), isAdminCaller, recentSignIn: inviteRecentSignIn, isOwnerEmail: inviteOwnerEmail, appOrigin: INVITE_APP, logger });
const inviteLinkCall = (fn) => onCall({ timeoutSeconds: 20, maxInstances: MAX2, memory: '256MiB', enforceAppCheck: ENFORCE_APP_CHECK }, async (req) => {
  try { return await fn(req); }
  catch (e) {
    if (e?.name !== 'InviteLinkError') logger.error('invite link failed', e?.message);
    throw inviteLinkHttps(e, HttpsError);
  }
});
export const inviteLinkCreate = inviteLinkCall((req) => inviteLinks.create(req));
export const inviteLinkPeek = inviteLinkCall((req) => inviteLinks.peek(req));
export const inviteLinkAccept = inviteLinkCall((req) => inviteLinks.accept(req));
// Cancel invite (or sending it again) marks the link revoked, so the join page says cancelled. Accept also reads the
// invite itself, so a link stops working at once even before this trigger runs.
export const inviteLinkRevokeOnChange = onDocumentWritten({ document: 'invites/{email}', maxInstances: 1 }, (event) =>
  inviteLinks.onInviteWrite(event.data?.before?.exists ? event.data.before.data() : null, event.data?.after?.exists ? event.data.after.data() : null, event.params.email));
// ==================== COPY INVITE LINK: end ====================
