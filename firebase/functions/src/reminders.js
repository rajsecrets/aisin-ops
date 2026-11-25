// The reminder run: read settings/reminders and the open cohort, decide who is due, then either queue
// mail documents for the sendMail function, src/mailer.js (live) or only write what would be sent to reminderLog (test mode).
// See pages/REMINDERS.md for the plain English version.

import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineInt, defineSecret, defineString } from 'firebase-functions/params';
import { normaliseSettings, inWindow, dateKey, dayNumber, pickOpenCohort, decide, reminderData, firstName, sentKey, DAY_MS } from './plan.js';
import { unsubscribeLink, signUid } from './token.js';
import { OWNER_FROM_STAFF, SITE, UNSUBSCRIBE_DEFAULT, isOwnerEmail } from './config.js';
import { strongSignIn } from './signin.js';

// ---------- configuration (values in functions/.env.<project>, the secret in Secret Manager) ----------
// The defaults come from shared/sites.js (src/config.js SITE): this project's site and its own unsubscribe function.
export const UNSUBSCRIBE_SECRET = defineSecret('UNSUBSCRIBE_SECRET');
export const SITE_URL = defineString('SITE_URL', { default: SITE });
export const UNSUBSCRIBE_URL = defineString('UNSUBSCRIBE_URL', { default: UNSUBSCRIBE_DEFAULT });
export const MAIL_COLLECTION = defineString('MAIL_COLLECTION', { default: 'mail' });
export const REMINDER_TEMPLATE = defineString('REMINDER_TEMPLATE', { default: 'reminder' });
// The most live reminders queued in one day, across all hourly runs. The Hostinger mailbox sends about 1,000 a day (the sender stops at 900),
// and decision or confirmation emails share that allowance. People over the cap are picked up next hour or next day.
export const DAILY_CAP = defineInt('REMINDER_DAILY_CAP', { default: 200 });
// A hard ceiling whatever .env says, so a typo (2000 for 200) can never empty the provider's allowance.
export const MAX_DAILY_CAP = 300;
export function dailyCap(v = DAILY_CAP.value()) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(MAX_DAILY_CAP, Math.max(0, Math.floor(n))) : 0;
}

const LOG_DAYS = 90;   // reminderLog entries carry expireAt; turn on a TTL policy on that field to delete them

const db = () => getFirestore();
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : null);

// ---------- who is an admin ----------
// Same rule as firestore.rules isAdmin(): the admin custom claim, the owner, or staff/{uid}.role == 'admin'.
// The owner: an email in OWNERS while OWNER_FROM_STAFF is false (owners() in firestore.rules); with it true, a staff document with
// role 'owner' whose email is the caller's verified email (isOwner() in firebase/next-owner-rules/firestore.rules).
export async function isAdminCaller(auth, { fromStaff = OWNER_FROM_STAFF } = {}) {
  if (!auth?.uid) return false;
  if (auth.token?.email_verified !== true) return false;   // same as firestore.rules: staff need a verified email
  if (!strongSignIn(auth)) return false;                    // and a strong sign-in (firestore.rules isAdmin; review F3)
  if (auth.token?.admin === true) return true;
  if (!fromStaff && isOwnerEmail(String(auth.token?.email || '').toLowerCase())) return true;   // owners() in firestore.rules
  const s = await db().doc(`staff/${auth.uid}`).get();
  if (!s.exists) return false;
  if (s.get('role') === 'admin') return true;
  return fromStaff && s.get('role') === 'owner' && String(s.get('email') || '').toLowerCase() === String(auth.token?.email || '').toLowerCase();
}

// ---------- the audit log (H4 leftovers) ----------
// The admin callables (sendTestReminder, runRemindersNow) leave an auditLog entry: who and what. Never blocks the answer.
export async function auditAdmin(auth, note, count) {
  try {
    await db().collection('auditLog').doc().set({ actor: String(auth?.uid || 'unknown').slice(0, 128), action: 'email',
      note: String(note ?? '').replace(/\s+/g, ' ').slice(0, 500), ...(Number.isInteger(count) ? { count } : {}),
      at: FieldValue.serverTimestamp(), by: 'function:reminders' });
  } catch (e) { logger.warn('audit entry not written', e.message); }
}

// ---------- reading ----------

export async function loadSettings() {
  const snap = await db().doc('settings/reminders').get();
  return normaliseSettings(snap.exists ? snap.data() : null);
}

export async function loadOpenCohort(now) {
  const snap = await db().collection('cohorts').where('status', '==', 'open').get();
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data(), opensAt: toDate(d.get('opensAt')), closesAt: toDate(d.get('closesAt')) }));
  return pickOpenCohort(list, now);
}

// Everyone with a verified email in Firebase Auth (listUsers costs no Firestore reads), minus staff.
async function loadAuthUsers() {
  const out = [];
  let token;
  do {
    const page = await getAuth().listUsers(1000, token);
    for (const u of page.users) {
      const claims = u.customClaims || {};
      out.push({
        uid: u.uid,
        email: u.email || '',
        emailVerified: u.emailVerified === true,
        disabled: u.disabled === true,
        isStaff: claims.admin === true || claims.reviewer === true,
        displayName: u.displayName || '',
        signedUpAt: u.metadata?.creationTime ? new Date(u.metadata.creationTime) : null,
      });
    }
    token = page.pageToken;
  } while (token);
  return out;
}

async function loadStaffUids() {
  try {
    const snap = await db().collection('staff').select().get();
    return new Set(snap.docs.map((d) => d.id));
  } catch (e) {
    logger.warn('staff collection not readable, skipping', e.message);
    return new Set();
  }
}

// uids with any application to this cohort (any status, including withdrawn: they made their choice).
async function loadApplicantUids(cohortId) {
  const snap = await db().collection('applications').where('cohortId', '==', cohortId).select('userId').get();
  return new Set(snap.docs.map((d) => d.get('userId')).filter(Boolean));
}

// emailOptOutAt is needed: optedOut() compares it with optouts/{uid}.at (without it the account page's switch always lost).
export const PROFILE_FIELDS = ['name', 'emailOptOut', 'emailOptOutAt', 'lastReminderAt', 'remindersSent', 'applicationIds', 'applyStarted'];

async function loadProfiles(uids) {
  const map = new Map();
  for (let i = 0; i < uids.length; i += 200) {
    const refs = uids.slice(i, i + 200).map((uid) => db().doc(`users/${uid}`));
    if (!refs.length) continue;
    const snaps = await db().getAll(...refs, { fieldMask: PROFILE_FIELDS });
    for (const s of snaps) if (s.exists) map.set(s.id, s.data());
  }
  return map;
}

// [v2.10 Y7, red team B6] optouts/{uid} { optOut, at, via }: written only by the unsubscribe page (src/unsubscribe.js), outside
// the profile, so deleting users/{uid} never turns reminders back on. Rules: no browser may write it.
async function loadOptouts(uids) {
  const map = new Map();
  for (let i = 0; i < uids.length; i += 200) {
    const refs = uids.slice(i, i + 200).map((uid) => db().doc(`optouts/${uid}`));
    if (!refs.length) continue;
    const snaps = await db().getAll(...refs);
    for (const s of snaps) if (s.exists) map.set(s.id, s.data());
  }
  return map;
}

// Opted out? Two places can say so: the account page's switch (users/{uid}.emailOptOut, emailOptOutAt) and the unsubscribe
// link (optouts/{uid}.optOut, at). Whichever was set last wins, so turning reminders back on in the account page works after
// an unsubscribe link, and an unsubscribe link works after the switch. A record with no time loses to one with a time.
export function optedOut(profile = {}, optout = null) {
  const p = { out: profile.emailOptOut === true, at: toDate(profile.emailOptOutAt)?.getTime() ?? -1, set: 'emailOptOut' in profile };
  const o = optout ? { out: optout.optOut === true, at: toDate(optout.at)?.getTime() ?? -1, set: 'optOut' in optout } : { set: false };
  if (!o.set) return p.out;
  if (!p.set) return o.out;
  return o.at >= p.at ? o.out : p.out;
}

// [v2.10 Y7, red team B6] One Auth user as decide() sees them, or null when there is no users/{uid} profile: a sign-up that
// never made a profile gave no consent record, and a deleted profile (DPDP erasure) means the person asked us to forget them.
// The opt-out is read from both places (optedOut), so an unsubscribe link outlives an erased and re-made profile.
export function reminderPerson(u, profile, optout, cohortId) {
  if (!profile) return null;
  const ids = Array.isArray(profile.applicationIds) ? profile.applicationIds : [];
  return {
    ...u,
    emailOptOut: optedOut(profile, optout),
    hasApplied: ids.some((id) => typeof id === 'string' && id.startsWith(`${cohortId}_`)),
    lastReminderAt: toDate(profile.lastReminderAt),
    remindersSent: profile.remindersSent || {},
    applyStarted: startedOf(profile.applyStarted),
  };
}

// users/{uid}.applyStarted (v2.9, written by the apply page; firestore.rules applyStartedShapeOk) as { cohort, at: Date }.
export function startedOf(v) {
  if (!v || typeof v.cohort !== 'string') return null;
  return { cohort: v.cohort, at: toDate(v.at) };
}

// The apply page, by its clean address (/apply.html is a 301 to it).
const applyLink = () => new URL('/apply', SITE_URL.value()).toString();

// ---------- the run ----------

// Returns a summary object (also stored in reminderRuns/{date}_{mode}).
export async function runReminders({ now = new Date(), force = false } = {}) {
  const settings = await loadSettings();
  const summary = { at: now.toISOString(), testMode: settings.testMode };

  if (!settings.exists) return { ...summary, skipped: 'no settings/reminders document' };
  if (!settings.notApplied.enabled && !settings.closingSoon.enabled) return { ...summary, skipped: 'both reminders are off' };
  if (!force && !inWindow(now, settings.window)) return { ...summary, skipped: 'outside the send window' };

  const tz = settings.window.tz;
  const today = dateKey(now, tz);
  const mode = settings.testMode ? 'dry' : 'live';
  const runRef = db().doc(`reminderRuns/${today}_${mode}`);
  const run = (await runRef.get()).data() || {};
  if (run.complete && !force) return { ...summary, skipped: `already finished today (${runRef.id})` };
  // The cap holds even for "Run now": once today's live reminders reach it, stop before reading anyone.
  const cap = dailyCap();
  if (!settings.testMode && (run.sent || 0) >= cap) return { ...summary, skipped: `daily cap of ${cap} reached (${runRef.id})` };

  // Every reminder needs a working unsubscribe link. No secret (or a short one): send nothing, say why.
  const secret = UNSUBSCRIBE_SECRET.value();
  try { signUid('check', secret); } catch (e) {
    logger.error('reminders not sent', e.message);
    return { ...summary, skipped: 'UNSUBSCRIBE_SECRET is missing or too short' };
  }

  const cohort = await loadOpenCohort(now);
  if (!cohort) return { ...summary, skipped: 'no open cohort' };

  const [authUsers, staffUids, applicants] = await Promise.all([loadAuthUsers(), loadStaffUids(), loadApplicantUids(cohort.id)]);

  // Cheap filters first, so profiles are only read for people who might get something.
  const maybe = authUsers.filter((u) => u.email && u.emailVerified && !u.disabled && !u.isStaff
    && !staffUids.has(u.uid) && !applicants.has(u.uid));
  const [profiles, optouts] = await Promise.all([loadProfiles(maybe.map((u) => u.uid)), loadOptouts(maybe.map((u) => u.uid))]);

  const capLeft = settings.testMode ? Infinity : Math.max(0, cap - (run.sent || 0));
  const counts = { considered: authUsers.length, candidates: maybe.length, queued: 0, alreadyLogged: 0, reasons: {} };
  let capped = false;
  const applyUrl = applyLink();

  for (const u of maybe) {
    const p = profiles.get(u.uid);
    const person = reminderPerson(u, p, optouts.get(u.uid), cohort.id);
    if (!person) { counts.reasons['no-profile'] = (counts.reasons['no-profile'] || 0) + 1; continue; }
    const d = decide(person, { now, settings, cohort });
    if (!d.send) { counts.reasons[d.reason] = (counts.reasons[d.reason] || 0) + 1; continue; }
    if (counts.queued >= capLeft) { capped = true; break; }

    const data = reminderData({
      decision: d, cohort, tz, first: firstName(p.name || u.displayName),
      applyUrl, unsubscribeUrl: unsubscribeLink(UNSUBSCRIBE_URL.value(), u.uid, secret),
    });
    // One id per person, reminder and day. create() fails if it exists, so a retried run never queues twice.
    // Dry runs use their own ids so a test day never blocks the real send.
    const id = `${u.uid}_${d.stage}_${today}${settings.testMode ? '_dry' : ''}`;
    const log = {
      uid: u.uid, kind: d.kind, stage: d.stage, cohortId: cohort.id, date: today, dryRun: settings.testMode,
      to: u.email, template: REMINDER_TEMPLATE.value(), data,
      at: FieldValue.serverTimestamp(), expireAt: Timestamp.fromMillis(now.getTime() + LOG_DAYS * DAY_MS),
    };

    // One transaction per email: it re-reads today's count, so the cap holds even when the hourly run and
    // "Run now" overlap, and the count is saved with each email (a run that times out half way still counts).
    // The log, the mail document, the user stamp and the count happen together or not at all.
    let outcome;
    try {
      outcome = await db().runTransaction(async (tx) => {
        if (!settings.testMode) {
          const sentNow = (await tx.get(runRef)).get('sent') || 0;
          if (sentNow >= cap) return 'capped';
        }
        tx.create(db().doc(`reminderLog/${id}`), log);
        if (!settings.testMode) {
          tx.create(db().collection(MAIL_COLLECTION.value()).doc(id), {
            to: u.email,
            template: { name: REMINDER_TEMPLATE.value(), data },
            kind: `reminder-${d.stage}`.slice(0, 40),
            createdBy: 'function:reminders',
            createdAt: FieldValue.serverTimestamp(),
          });
          tx.set(db().doc(`users/${u.uid}`), {
            lastReminderAt: FieldValue.serverTimestamp(),
            remindersSent: { [sentKey(cohort.id, d.stage)]: FieldValue.serverTimestamp() },
          }, { merge: true });
          tx.set(runRef, { sent: FieldValue.increment(1) }, { merge: true });
        }
        return 'queued';
      }, { maxAttempts: 5 });
    } catch (e) {
      if (e.code === 6 /* ALREADY_EXISTS */) { counts.alreadyLogged++; continue; }
      throw e;
    }
    if (outcome === 'capped') { capped = true; break; }
    counts.queued++;
  }

  const result = { ...summary, cohortId: cohort.id, date: today, mode, capped, ...counts };
  await runRef.set({
    date: today, mode, cohortId: cohort.id,
    // sent is counted inside each email's transaction above.
    wouldSend: FieldValue.increment(settings.testMode ? counts.queued : 0),
    complete: !capped,
    lastRun: { ...result, at: FieldValue.serverTimestamp() },
    expireAt: Timestamp.fromMillis(now.getTime() + LOG_DAYS * DAY_MS),
  }, { merge: true });
  return result;
}

// ---------- "Send a test to me" ----------

// Queues one reminder to the calling admin's own address, now, whatever testMode and the window say.
// The data is built exactly as a real run would build it, from the open cohort when there is one.
export async function sendTestToCaller(auth, input = {}) {
  const now = new Date();
  const settings = await loadSettings();
  const tz = settings.window.tz;
  const user = await getAuth().getUser(auth.uid);
  if (!user.email || !user.emailVerified) return { ok: false, reason: 'Your own email address is not verified.' };

  let cohort = (await loadOpenCohort(now)) || {
    id: 'sample', name: 'Cohort 2', programme: 'Fundamentals of Safe AI',
    closesAt: new Date(now.getTime() + 7 * DAY_MS),
  };
  // Kinds: notApplied, closingSoon, and v2.9 startedWeek (a week before, started), startedLastDay (the closing day,
  // started) and lastDay (the closing day, not started). The v2.9 ones are shown at their own distance from the closing
  // day (7 days, or the day itself), whatever today is, so the owner sees exactly what people will get.
  const KINDS = ['notApplied', 'closingSoon', 'startedWeek', 'startedLastDay', 'lastDay'];
  const kind = KINDS.includes(input.kind) ? input.kind : 'closingSoon';
  const profile = (await db().doc(`users/${auth.uid}`).get()).data() || {};
  let daysLeft = Math.max(0, Math.round((cohort.closesAt.getTime() - now.getTime()) / DAY_MS));
  let decision;
  if (kind === 'notApplied') decision = { kind, stage: 'notApplied', daysLeft };
  else if (kind === 'closingSoon') decision = { kind, stage: `closingSoon-${daysLeft}`, daysLeft };
  else {
    daysLeft = kind === 'startedWeek' ? 7 : 0;
    decision = { kind, stage: `closingSoon-${daysLeft}`, daysLeft };
    // the same closing time, moved so it is daysLeft calendar days from today (the dates in the email then agree)
    const shift = (dayNumber(cohort.closesAt, tz) - dayNumber(now, tz)) - daysLeft;
    cohort = { ...cohort, closesAt: new Date(cohort.closesAt.getTime() - shift * DAY_MS) };
  }
  const data = reminderData({
    decision, cohort, tz, first: firstName(profile.name || user.displayName),
    applyUrl: applyLink(),
    unsubscribeUrl: unsubscribeLink(UNSUBSCRIBE_URL.value(), auth.uid, UNSUBSCRIBE_SECRET.value()),
  });

  const id = `test_${auth.uid}_${now.getTime()}`;
  const batch = db().batch();
  batch.create(db().collection(MAIL_COLLECTION.value()).doc(id), {
    to: user.email,
    template: { name: REMINDER_TEMPLATE.value(), data },
    kind: 'reminder-test',
    createdBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.create(db().doc(`reminderLog/${id}`), {
    uid: auth.uid, kind: 'test', stage: decision.stage, cohortId: cohort.id, date: dateKey(now, tz), dryRun: false,
    to: user.email, template: REMINDER_TEMPLATE.value(), data,
    at: FieldValue.serverTimestamp(), expireAt: Timestamp.fromMillis(now.getTime() + LOG_DAYS * DAY_MS),
  });
  await batch.commit();
  return { ok: true, id, to: user.email, data };
}
