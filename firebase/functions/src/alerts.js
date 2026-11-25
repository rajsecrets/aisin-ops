// Detection (red team, docs/security/RED_TEAM_REPORT.md): tell the owner at once when the team changes.
//
//   onStaffChange   staff/{uid} created, changed or deleted -> one email to every owner: who, what changed, and who did it
//                   (the actor comes from the matching auditLog 'team' entry when there is one; an invite claim names the
//                   inviter; anything else, such as a script or the Firebase console, says so).
//   checkClaims     custom claims (admin, reviewer, canShortlist) are set only with firebase/scripts/set-claims.mjs and no
//                   trigger exists for them (2nd gen functions have no Auth trigger for claim changes; the blocking
//                   beforeSignIn hook needs Identity Platform). So the hourly reminders job compares every account's
//                   claims with the last snapshot (private/claimsSnapshot) and emails the owners about any difference.
//                   No 4th scheduled job (test/config.test.js keeps it at 3).
//
// Both are OFF until ALERTS_ENABLED is true in src/config.js: deploying this code starts nothing. The emails are plain mail
// documents for sendMail (src/mailer.js), so they count against the same daily cap.

import { OWNERS, adminPage, MAIL_DAYS, istShort } from './config.js';
import { ownerList } from './owners.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTOR_WINDOW_MS = 2 * 60 * 1000;     // an audit entry this close to the change is the one that made it
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const one = (s, n = 200) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : null);
const ROLE_KEYS = ['role', 'canShortlist', 'email', 'name', 'addedBy'];

// What changed on staff/{uid}: { kind: 'added'|'removed'|'changed'|'none', lines: ['role: reviewer > admin', ...] }
export function describeStaffChange(before, after) {
  const show = (v) => (v === undefined || v === null ? 'none' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : one(v, 120));
  if (!before && after) return { kind: 'added', lines: ROLE_KEYS.filter((k) => k in after).map((k) => `${k}: ${show(after[k])}`) };
  if (before && !after) return { kind: 'removed', lines: ROLE_KEYS.filter((k) => k in before).map((k) => `${k} was: ${show(before[k])}`) };
  if (!before && !after) return { kind: 'none', lines: [] };
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !['updatedAt', 'at'].includes(k)).sort();
  const lines = keys.filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map((k) => `${k}: ${show(before[k])} > ${show(after[k])}`);
  return { kind: lines.length ? 'changed' : 'none', lines };
}

// Who made the change. auditLog 'team' entries name the uid in their note (firebase-team.js). Newest first, no index needed.
export async function findActor(db, uid, at, { before, after } = {}) {
  try {
    const snap = await db.collection('auditLog').orderBy('at', 'desc').limit(30).get();
    for (const d of snap.docs) {
      const e = d.data();
      const t = toDate(e.at);
      if (e.action !== 'team' || !t || Math.abs(t.getTime() - at.getTime()) > ACTOR_WINDOW_MS) continue;
      const note = String(e.note || '');
      const email = String((after || before || {}).email || '');
      if (note.includes(uid) || (email && note.includes(email))) return { uid: e.actor, how: 'audit log', note: one(note, 200) };
    }
  } catch { /* no audit log: say so below */ }
  if (after && !before && after.addedBy && !after.updatedBy) return { uid: one(after.addedBy, 128), how: 'addedBy on the document: an invite from this person was claimed, or they added the member directly' };
  if (after && after.updatedBy) return { uid: one(after.updatedBy, 128), how: 'updatedBy on the document (no audit entry found)' };
  return { uid: null, how: 'no audit entry: a script, the Firebase console, or a write that skipped the audit log' };
}

function mailFor(to, subject, lines, now) {
  const text = [...lines, '', `Team: ${adminPage('team')}`, '',
    'If you did not expect this, check the Team page and the audit log now, and remove anyone you do not know.'].join('\n');
  const html = `<p>${lines.map(esc).join('<br>')}</p><p><a href="${esc(adminPage('team'))}">Open Team</a></p>`
    + '<p>If you did not expect this, check the Team page and the audit log now, and remove anyone you do not know.</p>';
  return { to, message: { subject: one(subject, 200), text, html }, kind: 'alert-security', createdBy: 'function:alerts', expireAt: new Date(now.getTime() + MAIL_DAYS * DAY_MS) };
}

// The alert mail documents for one staff change: [{ id, doc }], one per owner. Pure, for tests.
export function staffChangeMails({ uid, before, after, actor, eventId, now = new Date(), owners = OWNERS }) {
  const ch = describeStaffChange(before, after);
  if (ch.kind === 'none') return [];
  const who = one((after || before || {}).email || uid, 254);
  const subject = { added: `Team: ${who} was added`, removed: `Team: ${who} was removed`, changed: `Team: ${who} was changed` }[ch.kind];
  const lines = [`${subject} (${istShort(now)}).`, `Member uid: ${uid}`, ...ch.lines,
    `Done by: ${actor?.uid ? actor.uid : 'unknown'} (${actor?.how || 'unknown'})`];
  const safeId = String(eventId || now.getTime()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  return owners.map((to, i) => ({ id: `alert-staff-${safeId}-${i}`, doc: mailFor(to, subject, lines, now) }));
}

// The trigger's options (index.js onStaffChange) and its event, as onStaffWrite takes it.
export const STAFF_ALERT_OPTIONS = Object.freeze({ document: 'staff/{uid}', timeoutSeconds: 30, maxInstances: 1 });
export const staffChangeOf = (event) => ({
  uid: event.params.uid,
  before: event.data?.before?.exists ? event.data.before.data() : null,
  after: event.data?.after?.exists ? event.data.after.data() : null,
  eventId: event.id, now: event.time ? new Date(event.time) : new Date(),
});

// The onStaffChange handler. Mail ids come from the event id, so a retried trigger never sends twice.
export async function onStaffWrite(db, { uid, before, after, eventId, now = new Date() }, FieldValue) {
  const actor = await findActor(db, uid, now, { before, after });
  const mails = staffChangeMails({ uid, before, after, actor, eventId, now, owners: await ownerList(db) });
  const queued = [];
  for (const m of mails) {
    try { await db.collection('mail').doc(m.id).create({ ...m.doc, createdAt: FieldValue ? FieldValue.serverTimestamp() : now }); queued.push(m.id); }
    catch (e) { if (e.code !== 6 /* ALREADY_EXISTS */) throw e; }
  }
  return { queued, actor };
}

// ---------- custom claims ----------
const CLAIMS = ['admin', 'reviewer', 'canShortlist'];
const claimKey = (c = {}) => CLAIMS.filter((k) => c[k] === true).join(',');

// Compares every account's role claims with private/claimsSnapshot and emails the owners about differences.
// The first run only records the snapshot. Returns { changes: [{uid, email, from, to}], queued }.
export async function checkClaims(db, auth, { FieldValue, now = new Date() } = {}) {
  const current = {}, emails = {};
  let token;
  do {
    const page = await auth.listUsers(1000, token);
    for (const u of page.users) { const k = claimKey(u.customClaims || {}); if (k) { current[u.uid] = k; emails[u.uid] = u.email || ''; } }
    token = page.pageToken;
  } while (token);
  const ref = db.doc('private/claimsSnapshot');
  const snap = await ref.get();
  const prev = snap.exists ? (snap.data().claims || {}) : null;
  await ref.set({ claims: current, at: now });
  if (!prev) return { changes: [], queued: [], baseline: true };
  const changes = [...new Set([...Object.keys(prev), ...Object.keys(current)])].sort()
    .filter((uid) => (prev[uid] || '') !== (current[uid] || ''))
    .map((uid) => ({ uid, email: emails[uid] || '', from: prev[uid] || 'none', to: current[uid] || 'none' }));
  if (!changes.length) return { changes, queued: [] };
  const lines = [`Custom claims changed (${istShort(now)}). Claims are set only with firebase/scripts/set-claims.mjs and a service account key.`,
    ...changes.map((c) => `${c.email || c.uid} (${c.uid}): ${c.from} > ${c.to}`)];
  const queued = [];
  for (const [i, to] of (await ownerList(db)).entries()) {
    const id = `alert-claims-${now.getTime()}-${i}`;
    await db.collection('mail').doc(id).set({ ...mailFor(to, `Team: custom claims changed for ${changes.length} account${changes.length === 1 ? '' : 's'}`, lines, now),
      createdAt: FieldValue ? FieldValue.serverTimestamp() : now });
    queued.push(id);
  }
  return { changes, queued };
}
