// AI Safety India admin: the mail sender's settings, for admin-settings.html (Settings > Email).
//
// Reuses the app and db that firebase-auth.js initialises, and the same SDK version from gstatic.
// Email goes out through the owner's Hostinger mailbox, sent by Cloud Functions (functions/src/mailer.js):
//   settings/mailStatus     read here (admins only, firestore.rules). The safe part: state, from address, last test,
//                           last error. No password in any form.
//   saveMailSettings(input) callable: { user, password?, fromName, host, port, replyTo }. The function checks the login
//                           with the mail server first, then stores the password encrypted in private/mail, which no
//                           browser can read or write. Leave password out to keep the saved one: that works only
//                           when user, host and port are all unchanged, as the saved password is never used with
//                           another server (THREAT_MODEL.md F1). Otherwise { ok: false, field: 'password' }.
//   sendTestMail()          callable: a branded test email to your own (verified) address.
// Both callables are the OWNER's only (owners() in firestore.rules): any other admin gets functions/permission-denied,
// and admin-settings.html shows them the mailbox read only ("Only the owner can change mail settings").
// Both return { ok: true, status } or { ok: false, field?, error } with the error in plain words.

import { app, db, SDK } from './firebase-auth.js';

const [F, Fn] = await Promise.all([import(`${SDK}/firebase-firestore.js`), import(`${SDK}/firebase-functions.js`)]);
const { doc, getDoc } = F;
const { getFunctions, httpsCallable } = Fn;

const iso = v => v && typeof v.toDate === 'function' ? v.toDate().toISOString() : typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : null;

// The same shape the callables return (functions/src/mailer.js publicStatus). No document: { state: 'none' }.
export function normaliseStatus(d) {
  if (!d) return { state: 'none' };
  return {
    state: d.state === 'connected' || d.state === 'error' ? d.state : 'none',
    user: d.user || '', from: d.from || '', fromName: d.fromName || 'AI Safety India', host: d.host || 'smtp.hostinger.com',
    port: Number(d.port) || 465, replyTo: d.replyTo || '', passwordSaved: d.passwordSaved === true,
    verifiedAt: iso(d.verifiedAt), lastTestAt: iso(d.lastTestAt), lastError: d.lastError || null, lastErrorAt: iso(d.lastErrorAt),
  };
}

export async function loadMailStatus() {
  const s = await getDoc(doc(db, 'settings', 'mailStatus'));
  return normaliseStatus(s.exists() ? s.data() : null);
}

const call = async (name, data) => (await httpsCallable(getFunctions(app, 'asia-south1'), name, { timeout: 40000 })(data || {})).data;

export async function saveMailSettings(input) {
  const body = { user: String(input.user || '').trim().toLowerCase(), fromName: String(input.fromName || ''), host: String(input.host || '').trim().toLowerCase(),
    port: Number(input.port) || 465, replyTo: String(input.replyTo || '').trim() };
  if (input.password) body.password = String(input.password);
  return call('saveMailSettings', body);
}

export const sendTestMail = () => call('sendTestMail', {});
