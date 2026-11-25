// Constants shared by the analytics, uptime and instant email functions. Change them here, nowhere else.
import { BUILT_ORIGIN, LIVE_SITE, SITES, siteForOrigin, siteForProject } from '../shared/sites.js';

// Where uptime alerts and team notifications (new applications, new form submissions) go: the first owner.
export const OWNER_EMAIL = 'adityaraj.ceo@gmail.com';
// Every owner, lowercase: the same list as owners() in firestore.rules and OWNERS in firebase/firebase-team.js.
// Each is admin and may save and test the mailbox (src/mailer.js), with a verified email. Security alerts
// (src/alerts.js) go to each of them. The single source of truth for the functions: compare against this, never OWNER_EMAIL.
export const OWNERS = [OWNER_EMAIL, 'mail@aisafetyindia.org'];
// Is this (already lowercased) email one of OWNERS? An exact match, so look-alikes and +tags are not owners.
export const isOwnerEmail = (email) => OWNERS.includes(email);
// The owner from staff documents (Phase 7, item 1; src/owners.js). false: OWNER_EMAIL above is the owner, as today, and
// no function reads staff to find the owner. true only together with firebase/next-owner-rules/firestore.rules, in the
// order its README gives (set-owner.mjs first, then the rules, then this code). firebase/firebase-team.js has the same flag.
export const OWNER_FROM_STAFF = false;
// Security alerts (src/alerts.js): onStaffChange and the hourly custom-claims check. OFF by default, so a deploy starts
// nothing new; set to true (and deploy) once the mail sender is live. Adds no scheduled job.
export const ALERTS_ENABLED = false;
// App Check on the four admin callables (saveMailSettings, sendTestMail, sendTestReminder, runRemindersNow; Phase 7,
// item 4). false: a call without an App Check token is still served, and each call logs appCheck 'verified' or 'missing'
// so the owner can see the share first. true (and deploy) only after two clean weeks (docs/HARDENING_TODO.md). Never on
// ingestHits (called by our own server) or unsubscribe (opened from an email). test/config.test.js keeps it false.
export const ENFORCE_APP_CHECK = false;
// Mail fallback (src/mailer.js, Phase 7, item 2): Amazon SES or Brevo over SMTP when Hostinger's daily cap is reached or
// Hostinger has failed BREAKER_FAILS times in a row before accepting a message. OFF: the MAIL_FALLBACK_KEY secret is not
// even declared (defineSecret is never called), so a deploy needs no new secret and every mail goes as before. To switch
// on: create the secret first (docs/HARDENING_TODO.md), then set this to true and deploy.
export const FALLBACK_ENABLED = false;
// Backups (src/backup.js, Phase 7, item 3): the nightly firestoreBackup run first checks how the previous night's export
// ended and writes lastBackupDone, lastBackupError and lastBackupCheck to status/current (no 4th scheduled job). OFF: the
// run starts the export and stamps lastBackupAt exactly as before.
export const BACKUP_CHECK_ENABLED = false;

// The site this deploy belongs to (shared/sites.js, bundled into functions/shared/): links in emails, the unsubscribe
// page and the admin links all start with it. SITE_URL in functions/.env.<project> names it; it must be the canonical of
// a row in the table (test/sites.test.mjs checks every .env file). Without one, the row of this Firebase project
// (GCLOUD_PROJECT) decides, and with neither, the live site. docs/MOVE-DOMAIN.md.
export function siteFor(env = process.env) {
  return siteForOrigin(env.SITE_URL) || siteForProject(env.GCLOUD_PROJECT || env.GOOGLE_CLOUD_PROJECT) || LIVE_SITE;
}
export const SITE_ROW = siteFor();
export const SITE = SITE_ROW.canonical;
// The team app of this deploy (shared/sites.js appOrigin; security review F6): admin and account links and the
// Connect return address use it, never SITE, so they never pass through the public site's redirects.
export const APP = SITE_ROW.appOrigin;
// The unsubscribe function of this project (functions/.env UNSUBSCRIBE_URL overrides it, src/reminders.js).
export const UNSUBSCRIBE_DEFAULT = SITE_ROW.functionsOrigin + '/unsubscribe';
// The email templates (src/emails, bundled into templates/) are written with BUILT_ORIGIN, like the pages; every link
// and image in a bundled template is pointed at this deploy's SITE when they differ (src/mailer.js bundledTemplate).
const BUILT_LINK = new RegExp(BUILT_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[/"\'\\s)<]|$)', 'gm');
// app 0.1: a link to an app page (admin, account, sign in, install) goes to this deploy's APP instead.
const APP_LINK = new RegExp(BUILT_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=/(?:admin-v2|admin|account|signin|signup|app)(?:[/?#."\'\\s)<.]|$))', 'gm');
export const siteLinks = (text, site = SITE, app = APP) =>
  typeof text === 'string' ? (site !== BUILT_ORIGIN ? text.replace(APP_LINK, app).replace(BUILT_LINK, site) : text.replace(APP_LINK, app)) : text;
// Links inside the emails, to the admin (2.11: the new admin at /admin-v2/; the old /admin.html and /admin-settings.html
// are 301s there). adminPage('inbox') is that screen; #f/<type> opens one form's list in the Inbox.
export const ADMIN_URL = `${APP}/admin-v2/today`;
export const adminPage = (page) => `${APP}/admin-v2/${page}`;
export const ACCOUNT_URL = `${APP}/account`;

// The uptime check (src/uptime.js): the /healthz of every site in shared/sites.js, every 5 minutes.
export const UPTIME_TARGETS = SITES.map((s) => ({ id: s.id, label: s.host, url: s.canonical + '/healthz' }));
export const UPTIME_TIMEOUT_MS = 10_000;        // a check slower than this is a failure
export const UPTIME_FAILS_TO_ALERT = 2;         // down after 2 failed checks in a row (10 minutes)
export const LUMA_STALE_MS = 2 * 60 * 60 * 1000; // healthz luma.at older than this: the events feed is stale
export const REMIND_EVERY_MS = 6 * 60 * 60 * 1000; // a reminder email every 6 hours while an incident lasts
export const INCIDENT_DAYS = 365;               // incidents carry expireAt; a TTL policy deletes them after 12 months

// Analytics (src/analytics.js). Referrers from these hosts are moves inside the site, not arrivals.
// Every host of every row and every app host (the canonical host alone missed the apex once www became canonical).
export const OWN_HOSTS = [...new Set([...SITES.flatMap((s) => [...s.hosts, s.appHost]), 'localhost', '127.0.0.1'])];

// Instant emails (src/instant.js). Public forms can name any address, so confirmations are capped.
export const MAIL_DAYS = 30;                    // mail documents carry expireAt; a TTL policy deletes them after 30 days
export const CONFIRM_PER_ADDRESS_DAY = 3;       // form confirmations to one address in one day, at most
// [v2.10 Y5, red team B5 A5] Each form type has its own day budget, and applications have their own, so spam on one form
// can never use up the confirmations or the team notices of another form or of applications.
export const CONFIRM_PER_TYPE_DAY = 15;         // form confirmations in one day, per form type (8 types: 120 at most)
export const TEAM_PER_TYPE_DAY = 10;            // team notices in one day, per form type (80 at most; all are in the Inbox)
// [v2.10 Y3, red team B4 A3] Application confirmations: at most 3 a day to one person (uid), and at most 2 a day for one
// person in one cohort (the rules allow one application per person, cohort and role, and there are two roles; the fixed
// mail id app-<cohort>_<uid>_<role>-received makes it one per cohort and role). 200 a day in all. Team notices for
// applications: 50 a day (every application is in Admin anyway).
export const APP_CONFIRM_PER_PERSON_DAY = 3;
export const APP_CONFIRM_PER_COHORT_DAY = 2;
export const APP_CONFIRM_PER_DAY = 200;
export const APP_TEAM_PER_DAY = 50;
// The older names, kept for code that reads them: the form caps for one type.
export const CONFIRM_PER_DAY = CONFIRM_PER_TYPE_DAY;
export const TEAM_NOTICES_PER_DAY = TEAM_PER_TYPE_DAY;
// [v2.10 Y5] Lanes in the mail sender (src/mailer.js), out of MAIL_DAILY_CAP (900) a day through Hostinger. Mail that
// anyone can cause has its own lane, each at least what the caps above let through (forms 8 x (15 + 10) = 200,
// applications 200 + 50 = 250), so the lane never cuts a form type that is inside its own budget. Reminders keep their
// own cap (REMINDER_DAILY_CAP, 200, never over 300). The priority lane: the last PRIORITY_RESERVE of the day's 900 only
// decisions, interview invites, replies, account mail and alerts may use. 200 + 250 + 300 + 150 = 900, so every lane can
// fill on the same day and the reserve is still whole. Mail over its lane or into the reserve is SKIPPED, not retried.
export const MAIL_LANES = { forms: 200, applications: 250 };
export const PRIORITY_RESERVE = 150;

export const TZ = 'Asia/Kolkata';
const IST_MS = 5.5 * 60 * 60 * 1000;            // India has no daylight saving, so a fixed offset is exact

// 'YYYY-MM-DD' of the India date at instant d.
export function istDay(d = new Date()) {
  return new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ist = (d) => new Date(d.getTime() + IST_MS);
// '14:05'
export function istTime(d) { const x = ist(d); return `${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`; }
// 'Tuesday 20 October'
export function istDate(d) { const x = ist(d); return `${DAYS[x.getUTCDay()]} ${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`; }
// '20 October, 10:42 IST'
export function istShort(d) { const x = ist(d); return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}, ${istTime(d)} IST`; }
// 25 minutes, 2 hours 10 minutes, 3 days 4 hours
export function duration(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (m < 60) return plural(m, 'minute');
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return plural(h, 'hour') + (r ? ' ' + plural(r, 'minute') : '');
  const d = Math.floor(h / 24), rh = h % 24;
  return plural(d, 'day') + (rh ? ' ' + plural(rh, 'hour') : '');
}
