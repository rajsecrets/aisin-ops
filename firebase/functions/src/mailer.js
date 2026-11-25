// Our own mail sender: replaces the Trigger Email extension. Sends through the owner's Hostinger business mailbox
// (SMTP, smtp.hostinger.com:465 SSL) with nodemailer. Set up in admin Settings > Email: the address and its password.
//
//   saveMailSettings  callable, the owner only (isMailOwner): checks the login with the SMTP server (verify()) BEFORE saving,
//                     encrypts the password (AES-256-GCM, key from the MAIL_KEY secret) and stores it in private/mail.
//   sendTestMail      callable, the owner only: a branded test email to the signed-in admin's own address.
//   sendMail          on every new mail/{id}: the same document shape the extension read, the same delivery field back.
//   drainMail         called by the hourly reminders job: sends mail left as RETRY (daily limit, not set up yet).
//
// Documents:
//   private/mail          { user, password: {v, alg, iv, tag, ct}, host, port, secure, fromName, replyTo, updatedAt, updatedBy }
//                         firestore.rules deny every client read and write. Only this code (Admin SDK) touches it.
//   settings/mailStatus   { state: 'connected'|'error', user, from, fromName, host, port, replyTo, passwordSaved,
//                           verifiedAt, lastTestAt, lastTestTo, lastError, lastErrorAt, updatedAt, updatedBy }
//                         The safe public part: admins read it in Settings, nobody writes it from a browser.
//                         No document means "Not connected".
//   mailCounters/{day}    { date, sent, reminders, expireAt } per India day: the daily cap (TTL deletes it after 2 days).
//   mail/{id}.delivery    { state: 'PROCESSING'|'SUCCESS'|'ERROR'|'RETRY'|'SKIPPED', attempts, startTime, endTime,
//                           leaseExpireTime, error, errorCode, info: { messageId, accepted, rejected } }
//                         SUCCESS and ERROR as the extension wrote them, so uptime's "Emails today" still counts them.
//                         RETRY: over the daily cap or not set up yet; drainMail sends it later. SKIPPED: a switch in
//                         settings/notifications is off, reminders are in test mode, or the reminder cap is reached, or
//                         (v2.10) the mail's lane is full: form or application mail past its share (MAIL_LANES).
//   mailCounters/{day}.lanes { forms, applications }: what each lane sent today (v2.10, src/config.js MAIL_LANES).
//   The priority lane (v2.10 Y5): the last PRIORITY_RESERVE (150) of the day's cap only priority mail may use (decisions,
//   interview invites, replies, account mail, alerts: everything that is neither lane mail nor a reminder). Lane mail and
//   reminders past cap - reserve are SKIPPED ('RESERVED'), never RETRY, so they never queue in front of a decision either.
//
// Never logged: passwords, message bodies, template data. Only ids, kinds, states and error codes.
//
// The fallback (Phase 7, item 2), OFF while FALLBACK_ENABLED (src/config.js) is false: processMail then gets no fallback
// and behaves exactly as above. When on, Amazon SES or Brevo (both over SMTP with nodemailer, no new package) takes a
// mail that is not a reminder when (a) Hostinger's MAIL_DAILY_CAP would be passed, or (b) the breaker is open: Hostinger
// failed BREAKER_FAILS times in a row before accepting anything (connect, greeting, TLS, login; checked with verify()
// before the message is handed over), which opens it for BREAKER_MS. A failure after the message was handed over may have
// delivered, so it stays ERROR and is never resent. The fallback has its own cap (fallbackSent). With the flag on:
//   mail/{id}.delivery    + provider: 'hostinger'|'ses'|'brevo'|null, fallbackReason: 'DAILY_CAP'|'SMTP_DOWN'|null
//   mailCounters/{day}    + fallbackSent, byProvider.{name}, smtpFails (consecutive, reset by a Hostinger success)
//   settings/mailStatus   + breakerUntil, fallbackProvider

import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Handlebars from 'handlebars';
import { defineSecret } from 'firebase-functions/params';
import { SITE, adminPage, siteLinks, FALLBACK_ENABLED, MAIL_DAYS, MAIL_LANES, PRIORITY_RESERVE, OWNER_FROM_STAFF, isOwnerEmail, istDay, istShort } from './config.js';
import { PATTERNS } from '../shared/schemas/limits.js';
import { isOwnerCaller } from './owners.js';
import { recentSignIn, strongSignIn } from './signin.js';

// The key for the stored password (Secret Manager). Any random string of 32 characters or more:
//   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
//   firebase functions:secrets:set MAIL_KEY --project aisafetyindia-nov2026
// Changing it makes the saved password unreadable: enter the password again in Settings > Email.
export const MAIL_KEY = defineSecret('MAIL_KEY');

export const MAIL_DAILY_CAP = 900;            // Hostinger allows about 1,000 a day; keep a margin for the owner's own mail
export const DEFAULT_HOST = 'smtp.hostinger.com';
export const DEFAULT_PORT = 465;              // SSL. 587 is STARTTLS.
// every outward email is signed by Maithili by default (owner, 24 Nov 2026); an admin's saved fromName still wins
export const DEFAULT_FROM_NAME = 'Maithili at AI Safety India';
export const RETRY_DAYS = 3;                  // a mail still waiting after 3 days is given up (marked ERROR)
export const LEASE_MS = 5 * 60 * 1000;        // a send that has not finished after 5 minutes is treated as stopped
const MAX_TO = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRIVATE = 'private/mail';
const STATUS = 'settings/mailStatus';

const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
// v2.10 (red team B1): and only plain ASCII address characters, as the rules (emailCharsRe): no '(comments)', nothing invisible
const EMAIL_CHARS = new RegExp(PATTERNS.EMAIL_CHARS);
export const validEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e) && EMAIL_CHARS.test(e);
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : v ? new Date(v) : null);
const oneLine = (s, n) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

// ---------- the fallback provider (off: FALLBACK_ENABLED is false) ----------

// JSON in Secret Manager, never in a file: {"provider":"ses","user":"<SMTP user>","pass":"<SMTP password>"} (host, port,
// from and dailyCap optional), or {"provider":"none"}. Declared only when the flag is on, so today's deploy needs no secret.
//   firebase functions:secrets:set MAIL_FALLBACK_KEY --project aisafetyindia-nov2026
export const MAIL_FALLBACK_KEY = FALLBACK_ENABLED ? defineSecret('MAIL_FALLBACK_KEY') : null;
export const FALLBACK_SECRETS = MAIL_FALLBACK_KEY ? [MAIL_FALLBACK_KEY] : [];
export const FALLBACK_PROVIDERS = Object.freeze({
  ses: { label: 'Amazon SES', host: 'email-smtp.ap-south-1.amazonaws.com', port: 587, dailyCap: 1000 },   // Mumbai
  brevo: { label: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, dailyCap: 250 },                       // free plan: 300 a day
});
export const FALLBACK_PORTS = [465, 587, 2465, 2587, 2525];
export const BREAKER_FAILS = 3;                // Hostinger failures in a row, before acceptance, that open the breaker
export const BREAKER_MS = 30 * 60 * 1000;      // how long it stays open; then one mail tries Hostinger again
export const NO_FALLBACK = Object.freeze({ provider: 'none' });

// The secret's value as a fallback config, or NO_FALLBACK. A bad value means "none" plus one error log (per value), and
// the log never carries any of it.
let parsed = { raw: undefined, value: NO_FALLBACK };
export function parseFallback(raw, logger = console) {
  if (raw === parsed.raw) return parsed.value;
  const bad = (why) => { logger.error('MAIL_FALLBACK_KEY ignored, the fallback is off', { why }); return NO_FALLBACK; };
  const value = (() => {
    if (raw == null || String(raw).trim() === '') return NO_FALLBACK;
    let j; try { j = JSON.parse(raw); } catch { return bad('not JSON'); }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return bad('not an object');
    if (j.provider === 'none') return NO_FALLBACK;
    const p = FALLBACK_PROVIDERS[j.provider];
    if (!p || !Object.hasOwn(FALLBACK_PROVIDERS, j.provider)) return bad('provider is not ses, brevo or none');
    const host = String(j.host ?? p.host).trim().toLowerCase();
    if (!validHost(host)) return bad('host');
    const port = j.port == null ? p.port : Number(j.port);
    if (!FALLBACK_PORTS.includes(port)) return bad('port');
    if (typeof j.user !== 'string' || !j.user || j.user.length > 256) return bad('user');
    if (typeof j.pass !== 'string' || !j.pass || j.pass.length > 512) return bad('pass');
    if (j.from != null && !validEmail(j.from)) return bad('from');
    const cap = Number.isInteger(j.dailyCap) && j.dailyCap > 0 ? Math.min(j.dailyCap, p.dailyCap) : p.dailyCap;
    return Object.freeze({ provider: j.provider, label: p.label, host, port, user: j.user, pass: j.pass, from: j.from ? String(j.from).toLowerCase() : '', dailyCap: cap });
  })();
  parsed = { raw, value };
  return value;
}

export function fallbackOptions(fb) {
  const secure = fb.port === 465 || fb.port === 2465;
  return {
    host: fb.host, port: fb.port, secure, requireTLS: !secure, auth: { user: fb.user, pass: fb.pass },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, logger: false, debug: false,
  };
}

// "Server unreachable" as the breaker counts it: the connection, greeting, TLS or login failed, or a 421 or 45x answer.
// A refused recipient (550, 553), a bad document or a missing template is not Hostinger being down.
const DOWN_CODES = ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ETLS', 'EAUTH', 'ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'EAI_AGAIN'];
export const serverDown = (e) => DOWN_CODES.includes(String(e?.code || '')) || [421, 450, 451, 452, 454].includes(Number(e?.responseCode) || 0);

// ---------- the password, encrypted ----------

export function mailKey(secret) {
  if (typeof secret !== 'string' || secret.length < 32) {
    const e = new Error('MAIL_KEY is missing or shorter than 32 characters.'); e.code = 'NO_KEY'; throw e;
  }
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), Buffer.from('aisi-mail-key-v1'), 32));
}
// The address is bound into the ciphertext, so a saved password only ever opens for the address it was saved with.
const aad = (user) => Buffer.from(`aisi-mail-v1:${String(user).toLowerCase()}`);

export function encryptPassword(plain, secret, user) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', mailKey(secret), iv);
  c.setAAD(aad(user));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return { v: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}

export function decryptPassword(box, secret, user) {
  if (!box || box.v !== 1 || box.alg !== 'aes-256-gcm') { const e = new Error('No saved password.'); e.code = 'NO_PASSWORD'; throw e; }
  try {
    const d = createDecipheriv('aes-256-gcm', mailKey(secret), Buffer.from(box.iv, 'base64'));
    d.setAAD(aad(user));
    d.setAuthTag(Buffer.from(box.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(box.ct, 'base64')), d.final()]).toString('utf8');
  } catch (err) {
    if (err.code === 'NO_KEY') throw err;
    const e = new Error('The saved password cannot be read with this MAIL_KEY.'); e.code = 'BAD_KEY'; throw e;
  }
}

// ---------- errors in plain words (shown in Settings and written to delivery.error) ----------

export function plainError(e) {
  const code = String(e?.code || ''), rc = Number(e?.responseCode) || 0, msg = String(e?.message || '');
  if (code === 'NO_KEY') return 'The MAIL_KEY secret is not set on the functions yet (BLAZE.md, section 4.2).';
  if (code === 'BAD_KEY' || code === 'NO_PASSWORD') return 'The saved password cannot be read. Enter the password again and save.';
  if (code === 'NOT_SET_UP') return 'Email is not set up yet. Admin, Settings, Email: enter the address and password.';
  if (code === 'NO_TEMPLATE') return msg;
  if (code === 'BAD_DOC') return msg;
  if (code === 'EAUTH' || rc === 535 || rc === 534 || rc === 530) return 'Hostinger did not accept this email address and password. Check them in hPanel, Emails, and try again.';
  if (code === 'ETLS' || /certificate|ssl3?_|tls|wrong version number/i.test(msg)) return 'The secure connection failed. Port 465 uses SSL, port 587 uses STARTTLS: check the port under Advanced.';
  if (['ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'EAI_AGAIN'].includes(code) || /timeout|getaddrinfo/i.test(msg)) {
    return 'Could not reach the mail server. Check the SMTP host and port under Advanced, then try again.';
  }
  if (code === 'EENVELOPE' || rc === 550 || rc === 553 || rc === 501) return 'The mail server refused the address. Check the recipient, and that the sending address is a real mailbox.';
  if (rc === 421 || rc === 450 || rc === 451 || rc === 452 || rc === 554 || /limit|quota|too many/i.test(msg)) return 'Hostinger is holding back sends for now (often its daily limit). Try again later.';
  return `The mail server did not take the email${code ? ` (${code}${rc ? ' ' + rc : ''})` : rc ? ` (${rc})` : ''}. Try again in a few minutes.`;
}
const errCode = (e) => oneLine(e?.code || (e?.responseCode ? `SMTP${e.responseCode}` : 'ERROR'), 40);

// ---------- who may change them ----------

// The owner only, as owners() and isOwner() in firestore.rules: a verified email in the owner list. Other admins
// cannot save or test the mailbox, because both use the stored password with a server (THREAT_MODEL.md F1).
export const isMailOwner = (auth) => !!auth?.uid && auth.token?.email_verified === true
  && isOwnerEmail(String(auth.token?.email || '').toLowerCase());
// The same question, reading the owner from staff when OWNER_FROM_STAFF is on (src/owners.js); with it off, isMailOwner.
// app 0.1 (review F3): the owner-only callables (mail settings, test mail, app credentials) also need a strong sign-in
// from the last 12 hours.
export const mailOwner = async (db, auth, now = Date.now()) =>
  strongSignIn(auth) && recentSignIn(auth, now) && (OWNER_FROM_STAFF ? isOwnerCaller(db, auth) : isMailOwner(auth));
const notOwner = () => ({ ok: false, code: 'NOT_OWNER', error: 'Only the owner can change mail settings.' });

// ---------- the audit log (H4 leftovers) ----------
// Every mail settings save, test send and refused attempt leaves an auditLog entry: who, what, never the password.
// The Admin SDK skips the rules, so these function entries use their own actions ('settings', 'email').
export async function auditMail(db, auth, action, note, now = new Date()) {
  try {
    await db.collection('auditLog').doc().set({ actor: String(auth?.uid || 'unknown').slice(0, 128), action, note: oneLine(note, 500), at: now, by: 'function:mail' });
  } catch { /* the audit entry never blocks the answer */ }
}

// ---------- the settings ----------

export const MAIL_PORTS = [465, 587];
// A DNS name of two labels or more whose last label starts with a letter: no IP literal (v4 or v6, decimal or hex),
// no single label, and no localhost or other names that only resolve inside a network.
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z][a-z0-9-]*[a-z0-9]$/;
const INTERNAL_RE = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home\.arpa|arpa)$/;
export const validHost = (h) => typeof h === 'string' && h.length <= 253 && HOST_RE.test(h) && !INTERNAL_RE.test(h);

// Cleans what Settings sends. prev is private/mail as stored (or null). Returns { ok, cfg, password } or { ok: false, field, error }.
export function cleanSettings(input = {}, prev = null) {
  const user = String(input.user ?? '').trim().toLowerCase();
  if (!validEmail(user)) return { ok: false, field: 'user', error: 'Enter the full sending address, like team@aisafetyindia.org.' };
  const password = typeof input.password === 'string' && input.password.length ? input.password : '';
  if (password.length > 200) return { ok: false, field: 'password', error: 'That password is too long.' };
  const fromName = oneLine(String(input.fromName ?? '').replace(/["<>\\]/g, ''), 80) || DEFAULT_FROM_NAME;
  const host = String(input.host ?? '').trim().toLowerCase() || DEFAULT_HOST;
  if (!validHost(host)) return { ok: false, field: 'host', error: 'The SMTP host should be a mail server name like smtp.hostinger.com, not an IP address.' };
  const port = input.port == null || input.port === '' ? DEFAULT_PORT : Number(input.port);
  if (!MAIL_PORTS.includes(port)) return { ok: false, field: 'port', error: 'The port is 465 (SSL) or 587 (STARTTLS).' };
  // The saved password only ever goes to the host, port and address it was saved and checked with. A change to any
  // of them needs the password again in the same call, so the stored one can never be sent to a new server (F1).
  const same = !!(prev && prev.password) && prev.user === user && prev.host === host && Number(prev.port) === port;
  if (!password && !same) {
    return { ok: false, field: 'password', error: prev && prev.password ? 'A new address, host or port needs the password again.' : 'Enter the password for this address.' };
  }
  const replyTo = String(input.replyTo ?? '').trim().toLowerCase();
  if (replyTo && !validEmail(replyTo)) return { ok: false, field: 'replyTo', error: 'That reply-to address does not look right.' };
  return { ok: true, password, cfg: { user, host, port, secure: port === 465, fromName, replyTo } };
}

export function transportOptions(cfg, password) {
  return {
    host: cfg.host, port: cfg.port, secure: cfg.port === 465, requireTLS: cfg.port !== 465,
    auth: { user: cfg.user, pass: password },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    logger: false, debug: false,
  };
}
const fromOf = (cfg) => ({ name: cfg.fromName || DEFAULT_FROM_NAME, address: cfg.user });
const fromText = (cfg) => `${cfg.fromName || DEFAULT_FROM_NAME} <${cfg.user}>`;
const close = (t) => { try { t && typeof t.close === 'function' && t.close(); } catch { /* nothing to close */ } };

// The fields Settings may show. Never the password, not even encrypted.
export function publicStatus(d) {
  if (!d) return { state: 'none' };
  const at = (k) => (toDate(d[k]) ? toDate(d[k]).toISOString() : null);
  return {
    state: d.state === 'connected' || d.state === 'error' ? d.state : 'none',
    user: d.user || '', from: d.from || '', fromName: d.fromName || DEFAULT_FROM_NAME, host: d.host || DEFAULT_HOST,
    port: d.port || DEFAULT_PORT, replyTo: d.replyTo || '', passwordSaved: d.passwordSaved === true,
    verifiedAt: at('verifiedAt'), lastTestAt: at('lastTestAt'), lastError: d.lastError || null, lastErrorAt: at('lastErrorAt'),
  };
}

async function recordError(db, e, now, by, extra = {}) {
  await db.doc(STATUS).set({ state: 'error', lastError: plainError(e), lastErrorCode: errCode(e), lastErrorAt: now, updatedAt: now, ...(by ? { updatedBy: by } : {}), ...extra }, { merge: true });
}

// saveMailSettings: verify the login first, then encrypt and save. Returns { ok, status } or { ok: false, field?, error }.
export async function saveSettings(db, auth, input, deps) {
  const r = await saveSettingsInner(db, auth, input, deps);
  const host = oneLine(input?.host || DEFAULT_HOST, 253), port = oneLine(input?.port ?? DEFAULT_PORT, 10), user = oneLine(input?.user, 254).toLowerCase();
  await auditMail(db, auth, 'settings', r.ok ? `mail settings saved: ${user} via ${host}:${port}` : `mail settings refused (${r.code || r.field || 'error'}): ${user} via ${host}:${port}`, deps.now);
  return r;
}
async function saveSettingsInner(db, auth, input, { secret, createTransport, now = new Date() }) {
  if (!(await mailOwner(db, auth))) return notOwner();
  const prevSnap = await db.doc(PRIVATE).get();
  const prev = prevSnap.exists ? prevSnap.data() : null;
  const c = cleanSettings(input, prev);
  if (!c.ok) return c;
  const { cfg } = c;
  let password = c.password;
  try {
    mailKey(secret);   // no key: say so before asking the server anything
    if (!password) password = decryptPassword(prev.password, secret, prev.user);
  } catch (e) {
    await recordError(db, e, now, auth.uid);
    return { ok: false, field: e.code === 'NO_KEY' ? null : 'password', error: plainError(e), code: errCode(e) };
  }
  const t = createTransport(transportOptions(cfg, password));
  try {
    await t.verify();
  } catch (e) {
    await recordError(db, e, now, auth.uid);
    return { ok: false, field: e.code === 'EAUTH' ? 'password' : ['ECONNECTION', 'ETIMEDOUT', 'EDNS', 'ESOCKET', 'ETLS'].includes(e.code) ? 'host' : null, error: plainError(e), code: errCode(e) };
  } finally { close(t); }
  await db.doc(PRIVATE).set({ ...cfg, password: encryptPassword(password, secret, cfg.user), updatedAt: now, updatedBy: auth.uid });
  const status = { state: 'connected', ...cfg, from: fromText(cfg), passwordSaved: true, verifiedAt: now,
    lastError: null, lastErrorCode: null, lastErrorAt: null, updatedAt: now, updatedBy: auth.uid };
  delete status.secure;
  await db.doc(STATUS).set(status, { merge: true });
  const after = (await db.doc(STATUS).get()).data();
  return { ok: true, status: publicStatus(after) };
}

// ---------- the daily cap ----------

const counterRef = (db, now) => db.doc(`mailCounters/${istDay(now)}`);
function counterAfter(cur, now, n, isReminder, provider = null, lane = null) {
  const out = { date: istDay(now), sent: (cur.sent || 0) + (provider && provider !== 'hostinger' ? 0 : n), reminders: (cur.reminders || 0) + (isReminder ? n : 0),
    expireAt: new Date(now.getTime() + 2 * DAY_MS) };
  if (lane) out.lanes = { ...(cur.lanes || {}), [lane]: ((cur.lanes || {})[lane] || 0) + n };
  // With the fallback on (provider given): Hostinger's cap still counts only Hostinger sends; the fallback has its own.
  if (provider) {
    if (provider !== 'hostinger') out.fallbackSent = (cur.fallbackSent || 0) + n;
    out.byProvider = { ...(cur.byProvider || {}), [provider]: ((cur.byProvider || {})[provider] || 0) + n };
  }
  return out;
}

// The admin mailbox (src/inbox/inbox.js): a reply or forward the team sends from the Inbox takes n sends from today's
// cap as priority mail, in one transaction. false when the cap is reached. Nothing else about sending changes.
export async function reservePriority(db, n, { now = new Date(), cap = MAIL_DAILY_CAP } = {}) {
  const cref = counterRef(db, now);
  return db.runTransaction(async (tx) => {
    const cur = (await tx.get(cref)).data() || {};
    if ((cur.sent || 0) + n > cap) return false;
    tx.set(cref, counterAfter(cur, now, n, false), { merge: true });
    return true;
  }, { maxAttempts: 10 });
}

// ---------- the test email ----------

const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// fb: the fallback config when the test goes through it (sendTestMail with via 'fallback'); otherwise Hostinger, as before.
export function testMail({ cfg, to, now = new Date(), fb = null }) {
  const sender = fb ? { ...cfg, user: fb.from || cfg.user } : cfg;
  const facts = [['Sent from', fromText(sender)], ['Through', fb ? `${fb.label}, ${fb.host}, port ${fb.port}` : `${cfg.host}, port ${cfg.port}${cfg.port === 465 ? ' (SSL)' : ''}`], ['Sent at', istShort(now)]];
  const lead = fb ? `This test came through the fallback, ${fb.label}. Mail goes this way only when Hostinger's daily limit is reached or Hostinger is not answering; reminders never do.`
    : 'This test came through your Hostinger mailbox. Confirmations, decisions, reminders and alerts will go out the same way.';
  if (cfg.replyTo) facts.push(['Replies go to', cfg.replyTo]);
  const url = adminPage('settings');   // 2.11: the new admin's Settings (the old Settings > Email page left the site)
  const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const rows = facts.map(([l, v], i) => `<tr><td valign="top" width="120" style="padding:${i ? 10 : 0}px 12px 0 0;font-family:${sans};font-size:15px;line-height:24px;color:#6B665E;">${escH(l)}</td><td valign="top" style="padding:${i ? 10 : 0}px 0 0;font-family:${sans};font-size:17px;line-height:24px;color:#1C1A17;">${escH(v)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>Test email from AI Safety India</title></head>
<body style="margin:0;padding:0;background:#F5F3EE;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F5F3EE;"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;"><tr><td style="background:#FFFFFF;border-radius:20px;padding:48px 48px 52px;">
<a href="${escH(SITE)}" style="display:block;text-decoration:none;"><img src="${escH(SITE)}/logo/horizontal.png" width="161" height="32" alt="AI Safety India" style="display:block;width:161px;height:32px;border:0;"></a>
<h1 style="margin:40px 0 0;font-family:'Libre Baskerville',Georgia,'Times New Roman',serif;font-weight:400;font-size:30px;line-height:38px;color:#1C1A17;">Email is working.</h1>
<p style="margin:16px 0 0;font-family:${sans};font-size:17px;line-height:26px;color:#1C1A17;">${escH(lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0;"><tr><td style="background:#F5F3EE;border-radius:14px;padding:20px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr></table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:32px 0 0;"><tr><td align="center" style="background:#9B1C2E;border-radius:999px;"><a href="${escH(url)}" style="display:inline-block;padding:14px 28px;font-family:${sans};font-size:16px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:999px;">Open Email settings</a></td></tr></table>
</td></tr><tr><td style="padding:24px 48px 8px;"><p style="margin:0;font-family:${sans};font-size:13px;line-height:20px;color:#6B665E;">If it landed in spam, mark it as not spam once, and check SPF and DKIM in hPanel.</p><p style="margin:6px 0 0;font-family:${sans};font-size:13px;line-height:20px;color:#6B665E;">Sent to ${escH(to)} from Admin, Settings, Email.</p></td></tr></table>
</td></tr></table></body></html>`;
  const text = ['Email is working.', '', lead, '',
    ...facts.map(([l, v]) => `${l}: ${v}`), '', `Open Email settings: ${url}`, '', 'If it landed in spam, mark it as not spam once, and check SPF and DKIM in hPanel.', `Sent to ${to} from Admin, Settings, Email.`].join('\n');
  return { subject: 'Test email from AI Safety India', html, text };
}

// sendTestMail: straight to the caller's own address. Counts against the daily cap.
// via 'fallback' (only with FALLBACK_ENABLED, deps.fallback set): the same test through the fallback provider.
export async function sendTest(db, auth, deps, { via = 'hostinger' } = {}) {
  const r = via === 'fallback' ? await sendFallbackTest(db, auth, deps) : await sendTestInner(db, auth, deps);
  const through = via === 'fallback' ? ' through the fallback' : '';
  await auditMail(db, auth, 'email', r.ok ? `test mail sent to ${r.to}${through}` : `test mail${through} failed (${r.code || 'error'})`, deps.now);
  return r;
}
async function sendFallbackTest(db, auth, { createTransport, now = new Date(), fallback = null }) {
  if (!(await mailOwner(db, auth))) return notOwner();
  const fb = fallback && fallback.provider !== 'none' ? fallback : null;
  if (!fb) return { ok: false, code: 'NO_FALLBACK', error: 'No fallback is set up (the MAIL_FALLBACK_KEY secret, docs/HARDENING_TODO.md).' };
  const to = String(auth?.token?.email || '').toLowerCase();
  if (!validEmail(to) || auth?.token?.email_verified !== true) return { ok: false, error: 'Your own email address is not verified.' };
  const snap = await db.doc(PRIVATE).get();
  if (!snap.exists) return { ok: false, error: 'Save the sending address and password first.' };
  const cfg = snap.data();
  const cref = counterRef(db, now);
  const room = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(cref)).data() || {};
    if ((cur.fallbackSent || 0) + 1 > fb.dailyCap) return false;
    tx.set(cref, counterAfter(cur, now, 1, false, fb.provider), { merge: true });
    return true;
  }, { maxAttempts: 10 });
  if (!room) return { ok: false, error: `Today's limit of ${fb.dailyCap} emails through ${fb.label} is reached. Try again tomorrow.` };
  const m = testMail({ cfg, to, now, fb });
  const t = createTransport(fallbackOptions(fb));
  try {
    await t.sendMail({ from: { name: cfg.fromName || DEFAULT_FROM_NAME, address: fb.from || cfg.user }, to, ...(cfg.replyTo ? { replyTo: cfg.replyTo } : {}), subject: m.subject, html: m.html, text: m.text });
  } catch (e) {
    return { ok: false, error: `${fb.label} did not take the test email (${errCode(e)}).`, code: errCode(e) };
  } finally { close(t); }
  await db.doc(STATUS).set({ lastFallbackTestAt: now, fallbackProvider: fb.provider }, { merge: true });
  return { ok: true, to, provider: fb.provider };
}
async function sendTestInner(db, auth, { secret, createTransport, now = new Date(), cap = MAIL_DAILY_CAP }) {
  if (!(await mailOwner(db, auth))) return notOwner();
  const to = String(auth?.token?.email || '').toLowerCase();
  if (!validEmail(to) || auth?.token?.email_verified !== true) return { ok: false, error: 'Your own email address is not verified.' };
  const snap = await db.doc(PRIVATE).get();
  if (!snap.exists) return { ok: false, error: 'Save the sending address and password first.' };
  const cfg = snap.data();
  let password;
  try { password = decryptPassword(cfg.password, secret, cfg.user); } catch (e) {
    await recordError(db, e, now, auth.uid);
    return { ok: false, error: plainError(e), code: errCode(e) };
  }
  const cref = counterRef(db, now);
  const room = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(cref)).data() || {};
    if ((cur.sent || 0) + 1 > cap) return false;
    tx.set(cref, counterAfter(cur, now, 1, false), { merge: true });
    return true;
  }, { maxAttempts: 10 });
  if (!room) return { ok: false, error: `Today's limit of ${cap} emails is reached. Try again tomorrow.` };
  const m = testMail({ cfg, to, now });
  const t = createTransport(transportOptions(cfg, password));
  try {
    await t.sendMail({ from: fromOf(cfg), to, ...(cfg.replyTo ? { replyTo: cfg.replyTo } : {}), subject: m.subject, html: m.html, text: m.text });
  } catch (e) {
    await recordError(db, e, now, auth.uid);
    return { ok: false, error: plainError(e), code: errCode(e) };
  } finally { close(t); }
  await db.doc(STATUS).set({ state: 'connected', lastTestAt: now, lastTestTo: to, lastError: null, lastErrorCode: null, lastErrorAt: null, updatedAt: now }, { merge: true });
  return { ok: true, to, status: publicStatus((await db.doc(STATUS).get()).data()) };
}

// ---------- the mail documents ----------

// What kind of mail a document is, from the 'kind' the writers already set (instant.js, reminders.js, admin page).
export function mailKind(d) {
  const k = String(d?.kind || '');
  if (k === 'app-received' || k.startsWith('form-received-')) return 'confirmation';
  if (k === 'app-team' || k.startsWith('form-new-')) return 'team';
  if (k === 'reminder-test') return 'test';
  if (k.startsWith('reminder-')) return 'reminder';
  return 'other';
}

// [v2.10 Y5, red team B5 A5 B4] The lane of a mail: what anyone can cause has its own daily share of the cap (MAIL_LANES in
// src/config.js); null for everything else (decisions, replies, alerts, tests), which only the rest of the cap serves.
export function mailLane(d) {
  const k = String(d?.kind || '');
  if (k === 'app-received' || k === 'app-team') return 'applications';
  if (k.startsWith('form-received-') || k.startsWith('form-new-')) return 'forms';
  return null;
}

// [v2.10 Y5] Priority mail: what the team or the system sends on purpose (decisions, interview invites, replies, account
// mail, alerts, tests). Only mail anyone can cause (the lanes) and reminders are not; they stop short of the reserve.
export function mailPriority(d) {
  return !mailLane(d) && mailKind(d) !== 'reminder';
}

export function recipients(d) {
  const list = Array.isArray(d?.to) ? d.to : [d?.to];
  const out = [...new Set(list.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
  if (!out.length || out.length > MAX_TO || !out.every(validEmail)) return null;
  return out;
}

// The templates deployed with this code: templates/<name>.html, <name>.txt and subjects.json, copied from src/emails by
// src/emails/bundle-templates.mjs (the functions predeploy). A document emailTemplates/{name} overrides the bundled copy,
// so a template can be changed in Firestore without a deploy; without one, the bundled copy is used.
const BUNDLE = new URL('../templates/', import.meta.url);
let bundleSubjects = null;
const bundleCache = new Map();
export function bundledNames() {
  if (!bundleSubjects) {
    try { bundleSubjects = JSON.parse(readFileSync(new URL('subjects.json', BUNDLE), 'utf8')); } catch { bundleSubjects = {}; }
  }
  return Object.keys(bundleSubjects);
}
// { subject, html, text } for a bundled template, or null when there is none with that name.
export function bundledTemplate(name) {
  if (typeof name !== 'string' || !/^[a-z0-9-]{1,100}$/.test(name) || !bundledNames().includes(name)) return null;
  if (!bundleCache.has(name)) {
    const read = (ext) => { try { return readFileSync(new URL(`${name}.${ext}`, BUNDLE), 'utf8'); } catch { return undefined; } };
    // written with the built origin (src/emails); pointed at this deploy's site (config.js siteLinks, shared/sites.js)
    bundleCache.set(name, { subject: bundleSubjects[name], html: siteLinks(read('html')), text: siteLinks(read('txt')) });
  }
  return { ...bundleCache.get(name) };
}
// The template for a mail document: emailTemplates/{name} when it exists, else the bundled copy, else null.
// A template saved in Firestore is admin-written: its html may not output data unescaped (THREAT_MODEL.md F18). Handlebars
// {{{x}}}, {{~{x}~}} and {{&x}} would put applicant-supplied text into the email as raw HTML, so for these templates every
// mustache in the html is compiled as escaped (the parsed template is changed, not the text, so no spelling slips by).
// The bundled templates are reviewed code; their .txt files use {{{x}}} on purpose, since text is not HTML.
// The mark is not enumerable, so the document's own fields are returned unchanged.
export async function findTemplate(db, name) {
  if (typeof name !== 'string' || !name) return null;
  const snap = await db.doc(`emailTemplates/${name.replace(/\//g, '_')}`).get();
  if (snap.exists) { const d = { ...snap.data() }; Object.defineProperty(d, 'fromFirestore', { value: true }); return d; }
  return bundledTemplate(name);
}
// The html of a Firestore template as a Handlebars program in which every {{...}} escapes, whatever was written.
export function escapedProgram(src) {
  const ast = Handlebars.parse(src);
  const v = new Handlebars.Visitor();
  v.MustacheStatement = function (node) { node.escaped = true; return Handlebars.Visitor.prototype.MustacheStatement.call(this, node); };
  v.accept(ast);
  return ast;
}

const hb = Handlebars.create();
// { subject, html, text } for a mail document. tpl is { subject, html, text } for a template mail (findTemplate).
// As the extension did: Handlebars over subject, html and text. html escapes {{x}}; subject and text are plain text,
// so they are rendered without HTML escaping (the .txt templates use {{{x}}} for the same reason).
export function renderMail(d, tpl) {
  const bad = (m) => { const e = new Error(m); e.code = 'BAD_DOC'; return e; };
  if (d.message && d.template) throw bad('The mail document has both message and template.');
  let subject, html, text;
  if (d.message) {
    ({ subject, html, text } = d.message);
  } else if (d.template && typeof d.template.name === 'string') {
    if (!tpl) { const e = new Error(`The template "${oneLine(d.template.name, 100)}" is not in emailTemplates or the bundled templates.`); e.code = 'NO_TEMPLATE'; throw e; }
    const data = d.template.data && typeof d.template.data === 'object' ? d.template.data : {};
    const run = (src, noEscape) => (typeof src === 'string' && src ? hb.compile(src, { noEscape })(data) : undefined);
    subject = run(tpl.subject, true); text = run(tpl.text, true);
    html = tpl.fromFirestore && typeof tpl.html === 'string' && tpl.html ? hb.compile(escapedProgram(tpl.html))(data) : run(tpl.html, false);
  } else {
    throw bad('The mail document has neither message nor template.');
  }
  subject = oneLine(subject, 300);
  if (!subject) throw bad('The email has no subject.');
  if (!html && !text) throw bad('The email has no body.');
  return { subject, ...(html ? { html } : {}), ...(text ? { text } : {}) };
}

// One mail document. Safe to call twice for the same id (the trigger is at least once): the first call claims it in
// a transaction, every later call sees delivery.state and does nothing. fromRetry lets drainMail take a RETRY.
// Returns { state, reason? } or { skipped: '...' } when the document was not ours to send.
// fallback: null (FALLBACK_ENABLED off: exactly the behaviour before the fallback existed), or parseFallback()'s value.
export async function processMail(db, id, {
  secret, createTransport, now = new Date(), cap = MAIL_DAILY_CAP, reminderCap = 200, fromRetry = false, logger = console, fallback = null, lanes = null, reserve = null,
}) {
  // The reserve scales with the cap when not given (150 of 900), so a test with cap 2 has none.
  const held = reserve ?? Math.floor((cap * PRIORITY_RESERVE) / MAIL_DAILY_CAP);
  const ref = db.doc(`mail/${id}`);
  const cref = counterRef(db, now);
  const tracked = !!fallback;                                          // flag on: provider fields on every delivery
  const fb = fallback && fallback.provider !== 'none' ? fallback : null;   // a usable fallback
  const claim = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { skipped: 'gone' };
    const d = snap.data();
    const prev = d.delivery || {};
    if (prev.state && !(fromRetry && prev.state === 'RETRY')) return { skipped: `already ${prev.state}` };
    const kind = mailKind(d);
    const [cs, ns, rs, ps, ms] = await Promise.all([
      tx.get(cref),
      kind === 'confirmation' || kind === 'team' ? tx.get(db.doc('settings/notifications')) : null,
      kind === 'reminder' ? tx.get(db.doc('settings/reminders')) : null,
      tx.get(db.doc(PRIVATE)),
      fb && kind !== 'reminder' ? tx.get(db.doc(STATUS)) : null,       // the breaker (read only when it can matter)
    ]);
    const cur = cs.data() || {};
    const attempts = prev.attempts || 0;
    const expire = d.expireAt ? {} : { expireAt: new Date(now.getTime() + MAIL_DAYS * DAY_MS) };
    const done = (state, reason, code) => {
      tx.set(ref, { ...expire, delivery: { state, attempts: state === 'ERROR' ? attempts + 1 : attempts, endTime: now, error: reason || null,
        errorCode: code || null, ...(state === 'RETRY' ? { retryAfter: istDay(now) } : {}), ...(tracked ? { provider: null, fallbackReason: null } : {}) } }, { merge: true });
      return { state, reason };
    };
    const to = recipients(d);
    if (!to) return done('ERROR', 'The mail document has no valid "to" address (one to ten addresses).', 'BAD_DOC');
    const n = ns && ns.exists ? ns.data() : {};
    if (kind === 'confirmation' && n.confirmations === false) return done('SKIPPED', 'Confirmations are switched off in Settings, Email.');
    if (kind === 'team' && n.teamNotices === false) return done('SKIPPED', 'Team notices are switched off in Settings, Email.');
    if (kind === 'reminder') {
      const r = rs && rs.exists ? rs.data() : {};
      if (r.testMode !== false) return done('SKIPPED', 'Reminders are in test mode.');
      if ((cur.reminders || 0) + to.length > reminderCap) return done('SKIPPED', `The reminder daily cap of ${reminderCap} is reached.`);
    }
    const lane = mailLane(d), laneCap = lane ? (lanes || MAIL_LANES)[lane] : null;
    if (lane && ((cur.lanes || {})[lane] || 0) + to.length > laneCap) {
      return done('SKIPPED', `Today's share for ${lane} emails (${laneCap}) is used. Decisions and alerts keep the rest of the daily limit.`, 'LANE_FULL');
    }
    if (held > 0 && !mailPriority(d) && (cur.sent || 0) + to.length > cap - held) {
      return done('SKIPPED', `The last ${held} emails of today's limit are kept for decisions, replies and alerts.`, 'RESERVED');
    }
    if (!ps.exists) return done('RETRY', plainError({ code: 'NOT_SET_UP' }), 'NOT_SET_UP');
    const overCap = (cur.sent || 0) + to.length > cap;
    let provider = 'hostinger', reason = null;
    const st = ms && ms.exists ? ms.data() : {};
    if (fb && kind !== 'reminder') {                                   // reminders never use the fallback
      const breakerOpen = (toDate(st.breakerUntil)?.getTime() || 0) > now.getTime();
      if (overCap || breakerOpen) {
        reason = overCap ? 'DAILY_CAP' : 'SMTP_DOWN';
        if ((cur.fallbackSent || 0) + to.length > fb.dailyCap) {
          return done('RETRY', overCap ? `Today's limits are reached (${cap} emails through Hostinger, ${fb.dailyCap} through ${fb.label}). It is sent tomorrow.`
            : `Hostinger is not answering and today's ${fb.dailyCap} emails through ${fb.label} are used. It is tried again within the hour.`, reason);
        }
        provider = fb.provider;
      }
    }
    if (provider === 'hostinger' && overCap) return done('RETRY', `Today's limit of ${cap} emails is reached. It is sent tomorrow.`, 'DAILY_CAP');
    tx.set(cref, counterAfter(cur, now, to.length, kind === 'reminder', tracked ? provider : null, lane), { merge: true });
    tx.set(ref, { ...expire, delivery: { state: 'PROCESSING', attempts, startTime: now, leaseExpireTime: new Date(now.getTime() + LEASE_MS), endTime: null, error: null, errorCode: null,
      ...(tracked ? { provider, fallbackReason: reason } : {}) } }, { merge: true });
    return { send: true, d, to, cfg: ps.data(), attempts, kind, provider, reason, breakerSet: !!(fb && ((cur.smtpFails || 0) > 0 || st.breakerUntil)) };
  }, { maxAttempts: 10 });
  if (!claim.send) {
    if (claim.state) logger.info('mail', { id, state: claim.state });
    return claim;
  }

  const { d, to, cfg, attempts, kind } = claim;
  let { provider, reason } = claim;
  const extra = () => (tracked ? { provider, fallbackReason: reason } : {});
  const fail = async (e) => {
    const code = errCode(e), viaFallback = provider !== 'hostinger';
    const error = viaFallback ? `${fb.label} did not take the email (${code}). It is not sent again by itself.` : plainError(e);
    await ref.set({ delivery: { state: 'ERROR', attempts: attempts + 1, endTime: new Date(), leaseExpireTime: null, error, errorCode: code, ...extra() } }, { merge: true });
    // A login or key problem stops every email: show it in Settings too (Hostinger's own status, not the fallback's).
    if (!viaFallback && ['EAUTH', 'NO_KEY', 'BAD_KEY', 'NO_PASSWORD'].includes(code)) await recordError(db, e, now, null);
    logger.warn('mail failed', { id, kind, code, ...(tracked ? { provider } : {}) });
    return { state: 'ERROR', reason: error };
  };
  let msg, password;
  try {
    const tpl = d.template && typeof d.template.name === 'string' && !d.message ? await findTemplate(db, d.template.name) : null;
    msg = renderMail(d, tpl);
    if (provider === 'hostinger') password = decryptPassword(cfg.password, secret, cfg.user);
  } catch (e) { return fail(e); }

  const replyTo = validEmail(d.replyTo) ? d.replyTo : cfg.replyTo || undefined;
  const unsub = d.template?.data?.unsubscribe_url;
  const message = {
    from: fromOf(cfg), to, ...(replyTo ? { replyTo } : {}), ...msg,
    ...(typeof unsub === 'string' && /^https:\/\//.test(unsub) ? { headers: { 'List-Unsubscribe': `<${unsub}>` } } : {}),
  };
  const viaFallback = async () => {
    const t = createTransport(fallbackOptions(fb));
    try { return await t.sendMail({ ...message, from: { name: cfg.fromName || DEFAULT_FROM_NAME, address: fb.from || cfg.user } }); } finally { close(t); }
  };

  // Hostinger did not answer before the message was handed over: count it, and at BREAKER_FAILS in a row open the
  // breaker and send this same mail through the fallback (nothing was accepted, so it cannot arrive twice). Otherwise
  // it waits as RETRY for the hourly sweep. The Hostinger count taken at claim time goes back: nothing was sent.
  const hostingerDown = async (e) => {
    const n = to.length;
    const r = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(cref)).data() || {};
      const fails = (cur.smtpFails || 0) + 1, open = fails >= BREAKER_FAILS;
      const useFb = open && (cur.fallbackSent || 0) + n <= fb.dailyCap;
      const by = { ...(cur.byProvider || {}) };
      by.hostinger = Math.max(0, (by.hostinger || 0) - n);
      if (useFb) by[fb.provider] = (by[fb.provider] || 0) + n;
      tx.set(cref, { smtpFails: fails, sent: Math.max(0, (cur.sent || 0) - n), byProvider: by, ...(useFb ? { fallbackSent: (cur.fallbackSent || 0) + n } : {}) }, { merge: true });
      if (open) tx.set(db.doc(STATUS), { breakerUntil: new Date(now.getTime() + BREAKER_MS), fallbackProvider: fb.provider }, { merge: true });
      tx.set(ref, { delivery: useFb
        ? { state: 'PROCESSING', provider: fb.provider, fallbackReason: 'SMTP_DOWN', leaseExpireTime: new Date(now.getTime() + LEASE_MS), error: null, errorCode: null }
        : { state: 'RETRY', attempts, endTime: now, leaseExpireTime: null, error: `${plainError(e)} It was not sent; it is tried again within the hour.`, errorCode: 'SMTP_DOWN',
          retryAfter: istDay(now), provider: 'hostinger', fallbackReason: null } }, { merge: true });
      return { useFb, open };
    }, { maxAttempts: 10 });
    logger.warn('hostinger unreachable', { id, kind, code: errCode(e), breaker: r.open ? 'open' : 'closed' });
    if (!r.useFb) return { state: 'RETRY', reason: 'SMTP_DOWN' };
    provider = fb.provider; reason = 'SMTP_DOWN';
    return { info: await viaFallback() };
  };

  let info;
  if (provider === 'hostinger') {
    const t = createTransport(transportOptions(cfg, password));
    try {
      if (fb && kind !== 'reminder') {
        // Fail over only before Hostinger has the message: verify() connects, greets and logs in, and sends nothing.
        let down = null;
        try { await t.verify(); } catch (e) { if (!serverDown(e)) throw e; down = e; }
        if (down) {
          close(t);
          const r = await hostingerDown(down);
          if (!r.info) return r;
          info = r.info;
        }
      }
      if (!info) info = await t.sendMail(message);
    } catch (e) { return fail(e); } finally { close(t); }
    if (provider === 'hostinger' && claim.breakerSet) {          // a Hostinger success closes the breaker
      await cref.set({ smtpFails: 0 }, { merge: true });
      await db.doc(STATUS).set({ breakerUntil: null }, { merge: true });
    }
  } else {
    try { info = await viaFallback(); } catch (e) { return fail(e); }
  }
  await ref.set({ delivery: { state: 'SUCCESS', attempts: attempts + 1, endTime: new Date(), leaseExpireTime: null, error: null, errorCode: null,
    info: { messageId: oneLine(info?.messageId, 200) || null, accepted: (info?.accepted || []).length, rejected: (info?.rejected || []).length }, ...extra() } }, { merge: true });
  logger.info('mail', { id, kind, state: 'SUCCESS', ...(tracked ? { provider, fallbackReason: reason } : {}) });
  return { state: 'SUCCESS', ...(tracked ? { provider, fallbackReason: reason } : {}) };
}

// The hourly sweep (from the reminders job, so it adds no scheduled job): sends mail left as RETRY, oldest first,
// until the cap stops it; gives up on RETRY mail older than RETRY_DAYS; marks a send that stopped part way as ERROR.
export async function drainMail(db, deps) {
  const now = deps.now || new Date();
  const out = { sent: 0, failed: 0, waiting: 0, gaveUp: 0, stopped: 0 };
  const snap = await db.collection('mail').where('delivery.state', 'in', ['RETRY', 'PROCESSING']).limit(deps.limit || 100).get();
  // v2.10 Y5: priority mail (decisions, replies, alerts) first, then oldest first
  const docs = snap.docs.map((s) => ({ id: s.id, d: s.data() }))
    .sort((a, b) => (mailPriority(b.d) - mailPriority(a.d)) || (toDate(a.d.createdAt)?.getTime() || 0) - (toDate(b.d.createdAt)?.getTime() || 0));
  for (const { id, d } of docs) {
    const ref = db.doc(`mail/${id}`);
    const del = d.delivery || {};
    if (del.state === 'PROCESSING') {
      if ((toDate(del.leaseExpireTime)?.getTime() || 0) < now.getTime()) {
        await ref.set({ delivery: { state: 'ERROR', attempts: (del.attempts || 0) + 1, endTime: now, leaseExpireTime: null,
          error: 'The send stopped part way. It may or may not have arrived; check before sending it again.', errorCode: 'STOPPED' } }, { merge: true });
        out.stopped++;
      }
      continue;
    }
    const created = toDate(d.createdAt);
    if (created && now.getTime() - created.getTime() > RETRY_DAYS * DAY_MS) {
      await ref.set({ delivery: { state: 'ERROR', attempts: del.attempts || 0, endTime: now, error: `Not sent within ${RETRY_DAYS} days, so it was given up.`, errorCode: 'GAVE_UP' } }, { merge: true });
      out.gaveUp++;
      continue;
    }
    const r = await processMail(db, id, { ...deps, now, fromRetry: true });
    if (r.state === 'SUCCESS') out.sent++;
    else if (r.state === 'ERROR') out.failed++;
    else if (r.state === 'RETRY') { out.waiting++; break; }   // the cap or the set up: the rest wait too
  }
  return out;
}
