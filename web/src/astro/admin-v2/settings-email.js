// Admin Settings (task 2.12): the mail sender, the reminders and the two instant email switches, brought back from the
// old Settings > Email and Settings > Reminders (branch archive/old-admin, src/astro/admin/admin-settings.body.html).
// The pure part: no DOM, no Firebase. settings.client.js feeds it, settings.test.mjs tests it.
//
// The records and their rules are the old ones, unchanged:
//   settings/mailStatus     read only (firestore.rules: only the functions write it). The safe part of the mail
//                           sender: state, from, last test, last error. Never a password.
//   saveMailSettings        callable (functions/src/mailer.js through firebase/firebase-mail.js), the OWNER only:
//                           { user, password?, fromName, host, port, replyTo }. The server checks the login first and
//                           keeps the password encrypted where no browser can read it. Leave password out to keep the
//                           saved one; that works only while user, host and port are unchanged (THREAT_MODEL.md F1).
//   sendTestMail            callable, the owner only: a test to your own address.
//   settings/reminders      written by an admin (firestore.rules settings/{doc}), in one batch with an auditLog note.
//                           Read by functions/src/plan.js normaliseSettings with the same defaults and clamps as below.
//   settings/notifications  { confirmations, teamNotices }, read by functions/src/instant.js; missing means on.

export const MAIL_DEF = Object.freeze({ fromName: 'AI Safety India', host: 'smtp.hostinger.com', port: 465 });
export const MAIL_RO = 'Only the owner can change the mail sender.';
export const MAIL_PW_AGAIN = 'A new address, host or port needs the password again.';
export const MAIL_FN = 'The mailbox and its password from hPanel, Emails. Save checks the login with Hostinger first. The password is stored encrypted and never shown again.';
export const PORTS = Object.freeze([
  [465, 'Port 465, SSL'],
  [587, 'Port 587, STARTTLS'],
]);
// The most live reminders queued in one day: REMINDER_DAILY_CAP in firebase/functions/src/reminders.js (default 200,
// never above 300). It is a server value, so Settings shows it and cannot change it.
export const REMINDER_DAILY_CAP = 200;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const emailOk = (s) => EMAIL.test(String(s ?? '').trim());
const iso = (v) => (v && typeof v.toDate === 'function' ? v.toDate().toISOString() : typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : null);

// ---------- the mail sender ----------

/** settings/mailStatus (or a callable's status) to one shape; nothing at all is { state: 'none' } with the defaults. */
export function normMail(m) {
  const d = m || {};
  return {
    state: d.state === 'connected' || d.state === 'error' ? d.state : 'none',
    user: String(d.user || '').toLowerCase(),
    from: d.from || '',
    fromName: d.fromName || MAIL_DEF.fromName,
    host: String(d.host || MAIL_DEF.host).toLowerCase(),
    port: Number(d.port) || MAIL_DEF.port,
    replyTo: d.replyTo || '',
    passwordSaved: d.passwordSaved === true,
    verifiedAt: iso(d.verifiedAt),
    lastTestAt: iso(d.lastTestAt),
    lastError: d.lastError || '',
    lastErrorAt: iso(d.lastErrorAt),
  };
}

/** The form's starting values. The password is never filled in: it is write only. */
export const mailForm = (m) => ({ user: m.user, password: '', fromName: m.fromName, host: m.host, port: m.port, replyTo: m.replyTo });

/** The saved password is only ever used with the address, host and port it was saved with. */
export const pwNeeded = (m, f) =>
  !m.passwordSaved || String(f.user).trim().toLowerCase() !== m.user || String(f.host).trim().toLowerCase() !== m.host || +f.port !== m.port;

export const mailHostOk = (h) =>
  h.length <= 253 &&
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z][a-z0-9-]*[a-z0-9]$/.test(h) &&
  !/(^|\.)(localhost|local|localdomain|internal|intranet|lan|home\.arpa|arpa)$/.test(h);

export const mailDirty = (m, f) => {
  if (!f) return false;
  const b = mailForm(m);
  return !!f.password || ['user', 'fromName', 'host', 'port', 'replyTo'].some((k) => String(f[k]).trim().toLowerCase() !== String(b[k]).toLowerCase());
};

/** The first problem with the form, as { field, msg, advanced? } (advanced: the field sits under Advanced), or null. */
export function mailCheck(m, f) {
  if (!emailOk(f.user)) return { field: 'user', msg: 'Enter the full sending address, like team@aisafetyindia.org.' };
  if (!f.password && pwNeeded(m, f)) return { field: 'password', msg: m.passwordSaved ? MAIL_PW_AGAIN : 'Enter the password for this mailbox.' };
  if (!mailHostOk(String(f.host).trim().toLowerCase()))
    return { field: 'host', advanced: true, msg: 'The SMTP host should be a mail server name like smtp.hostinger.com, not an IP address.' };
  if (![465, 587].includes(+f.port)) return { field: 'port', advanced: true, msg: 'The port is 465 (SSL) or 587 (STARTTLS).' };
  if (String(f.replyTo).trim() && !emailOk(f.replyTo)) return { field: 'replyTo', advanced: true, msg: 'That reply-to address does not look right.' };
  return null;
}

/** What saveMailSettings gets: trimmed, lower case where it matters, the password only when one was typed. */
export function mailRequest(f) {
  const body = {
    user: String(f.user).trim().toLowerCase(),
    fromName: String(f.fromName).trim() || MAIL_DEF.fromName,
    host: String(f.host).trim().toLowerCase(),
    port: +f.port,
    replyTo: String(f.replyTo).trim().toLowerCase(),
  };
  if (f.password) body.password = String(f.password);
  return body;
}

/** A callable's error in plain words. */
export function mailError(e) {
  const c = e?.code;
  if (c === 'functions/not-found' || c === 'functions/unavailable') return 'Email sending is not switched on yet. Ask the site owner.';
  if (c === 'functions/permission-denied') return MAIL_RO;
  if (c === 'functions/deadline-exceeded') return 'Hostinger took too long to answer. Try again.';
  return `It did not work (${c || 'error'}).`;
}

/** The row's value: { tone, text } for a status word, or { text } for a plain gray value. */
export function mailValue(m, loadErr = false) {
  if (loadErr) return { tone: 'warn', text: 'Could not load' };
  if (m.state === 'connected') return { text: `Connected as ${m.user}` };
  if (m.state === 'error') return { tone: 'warn', text: 'Needs a look' };
  return { text: 'Not connected' };
}

// ---------- reminders (the same defaults and clamps as functions/src/plan.js normaliseSettings) ----------

const clampInt = (v, def, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
export const CLOSING_DAYS = Object.freeze([14, 7, 3, 1, 0]);
export const STEP = Object.freeze({ min: 1, max: 14 });

/** settings/reminders as the server reads it. No document: both reminders off (the server sends nothing). */
export function normRem(raw) {
  const r = raw || {};
  const na = r.notApplied || {};
  const cs = r.closingSoon || {};
  const w = r.window || {};
  const days = Array.isArray(cs.daysBefore) ? cs.daysBefore : [7, 0];
  return {
    exists: !!raw,
    notApplied: { enabled: na.enabled === true, afterDays: clampInt(na.afterDays, 2, 0, 60), beforeCloseDays: clampInt(na.beforeCloseDays, 3, 0, 60) },
    closingSoon: {
      enabled: cs.enabled === true,
      started: cs.started !== false,
      daysBefore: [...new Set(days.map((d) => clampInt(d, -1, 0, 60)).filter((d) => d >= 0))].sort((a, b) => b - a).slice(0, 5),
    },
    // the zone stays as stored; with none the server uses its own default
    window: { startHour: clampInt(w.startHour, 10, 0, 23), endHour: clampInt(w.endHour, 18, 1, 24), ...(typeof w.tz === 'string' && w.tz ? { tz: w.tz } : {}) },
    minGapDays: clampInt(r.minGapDays, 3, 0, 60),
    testMode: r.testMode !== false,
  };
}

/** What is written to settings/reminders (merged): the record without the exists flag. */
export function remRecord(rem) {
  const { exists: _e, ...rest } = rem;
  return JSON.parse(JSON.stringify(rest));
}

/** The reminders document in a line, for the auditLog note (capped at 500 characters there). */
export const remNote = (r) =>
  Object.entries(remRecord(r))
    .map(([k, v]) => `${k} ${v && typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ');

/** The problems that stop a save (the old page held the save back on both). */
export function remProblems(rem) {
  const out = {};
  if (rem.window.startHour >= rem.window.endHour) out.window = 'The start must be before the end.';
  if (rem.closingSoon.enabled && !rem.closingSoon.daysBefore.length) out.days = 'Pick at least one day, or switch this reminder off.';
  return out;
}

export const remOn = (rem) => rem.notApplied.enabled || rem.closingSoon.enabled;

/** The row's value, for example "On, daily cap 200". */
export function remValue(rem, loadErr = false) {
  if (loadErr) return 'Could not load';
  if (!remOn(rem)) return 'Off';
  return `${rem.testMode ? 'Test mode' : 'On'}, daily cap ${REMINDER_DAILY_CAP}`;
}

/**
 * One change to the reminders, as the sheet's controls send it. Returns a new record (the old one is kept for Undo).
 *   { sw: 'na' | 'cs' | 'cstart' | 'test', on }   a switch
 *   { step: 'afterDays' | 'beforeCloseDays' | 'minGapDays', by: 1 | -1 }
 *   { step: 'afterDays' | 'beforeCloseDays' | 'minGapDays', value }   a typed number (clamped)
 *   { day: 0..14 }                                 a closing soon day on or off
 *   { hour: 'startHour' | 'endHour', value }
 */
export function remChange(rem, c) {
  const r = JSON.parse(JSON.stringify(rem));
  r.exists = true;
  if (c.sw === 'na') r.notApplied.enabled = !!c.on;
  else if (c.sw === 'cs') r.closingSoon.enabled = !!c.on;
  else if (c.sw === 'cstart') r.closingSoon.started = !!c.on;
  else if (c.sw === 'test') r.testMode = !!c.on;
  else if (c.step) {
    const box = c.step === 'minGapDays' ? r : r.notApplied;
    const n = c.value != null ? Math.round(Number(c.value)) : box[c.step] + (c.by < 0 ? -1 : 1);
    if (Number.isFinite(n)) box[c.step] = Math.max(STEP.min, Math.min(STEP.max, n));
  } else if (c.day != null) {
    const n = Number(c.day);
    const l = r.closingSoon.daysBefore;
    r.closingSoon.daysBefore = (l.includes(n) ? l.filter((x) => x !== n) : [...l, n]).sort((a, b) => b - a);
  } else if (c.hour === 'startHour' || c.hour === 'endHour') r.window[c.hour] = clampInt(c.value, r.window[c.hour], c.hour === 'startHour' ? 0 : 1, c.hour === 'startHour' ? 23 : 24);
  return r;
}

// ---------- instant emails (settings/notifications) ----------

export const normNotif = (n) => ({ confirmations: !n || n.confirmations !== false, teamNotices: !n || n.teamNotices !== false });
export const NOTIF_ROWS = Object.freeze([
  Object.freeze({ key: 'confirmations', title: 'Confirmation emails', line: 'When an application or form arrives' }),
  Object.freeze({ key: 'teamNotices', title: 'Form notices to the team', line: 'A short excerpt, never all answers' }),
]);
export const notifNote = (n) => `settings/notifications: confirmations ${n.confirmations ? 'on' : 'off'}, team notices ${n.teamNotices ? 'on' : 'off'} (admin-v2/settings)`;

// ---------- the email part of the view model ----------

/** input: { mail, mailErr, reminders, remErr, notif, owner, myEmail } as the client loaded them; admin: may see it at all. */
export function buildEmail(input, { admin = false } = {}) {
  if (!admin || !input) return null;
  const mail = normMail(input.mail);
  const rem = normRem(input.reminders);
  return {
    owner: input.owner === true,
    myEmail: input.myEmail || '',
    mail,
    mailLoadErr: !!input.mailErr,
    mailValue: mailValue(mail, !!input.mailErr),
    rem,
    remLoadErr: !!input.remErr,
    remValue: remValue(rem, !!input.remErr),
    remProblems: remProblems(rem),
    notif: normNotif(input.notif),
  };
}

// ---------- search and the Recent group ----------

/** Does a row match the search words? Every word must appear in its title, value or keywords (any case). */
export function rowMatches(find, q) {
  const words = String(q ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return true;
  const hay = String(find ?? '').toLowerCase();
  return words.every((w) => hay.includes(w));
}

export const RECENT_DAYS = 14;
export const RECENT_MAX = 3;

/** The keys changed lately, newest first: list [{ key, at }], at most RECENT_MAX, within RECENT_DAYS, known keys only. */
export function recentKeys(list, now, known = null) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x.key === 'string' && Number.isFinite(x.at) && now - x.at <= RECENT_DAYS * 864e5 && x.at <= now + 6e4)
    .sort((a, b) => b.at - a.at)
    .filter((x) => (known ? known.includes(x.key) : true) && !seen.has(x.key) && seen.add(x.key))
    .slice(0, RECENT_MAX)
    .map((x) => x.key);
}

/** The stored list after one change: the key moves to the front; at most 10 kept. */
export const noteRecent = (list, key, now) => [{ key, at: now }, ...(Array.isArray(list) ? list : []).filter((x) => x && x.key !== key)].slice(0, 10);
