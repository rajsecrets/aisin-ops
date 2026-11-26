// Copy invite link (Team, owner yes 25 Nov 2026; design: docs/build/ADMIN-V3-BACKEND-PLAN.md "Copy invite link").
//
// A team invite (invites/{email}, admin or reviewer, written by an admin through firebase/firebase-team.js) works when
// the person signs in with that email. This module adds a link an admin copies and sends themselves:
//   create(req)  {email}  -> {url, expiresAt, maskedEmail}   an admin only; one link per invite, a new one revokes the old
//   peek(req)    {token}  -> {state, inviter, org, role, maskedEmail, expiresAt}   no sign-in needed (the /join page)
//   accept(req)  {token}  -> {role}   the signed-in person, verified, with the invited email; grants staff/{uid}
//   onInviteWrite(before, after, email)   the invite was cancelled or sent again: the link is marked revoked
//
// Security (an invite link grants Admin access):
//   - the token is 32 random bytes, base64url; only its SHA-256 hash is stored (inviteLinks/{email}.hash), never the
//     token, and nothing here logs it
//   - inviteLinks and inviteLinkRate have no match in firestore.rules, so the catch-all denies every browser read and
//     write; only this module (Admin SDK) touches them
//   - the link lasts LINK_DAYS, never past the invite's own INVITE_DAYS (firestore.rules inviteDays); it works once
//   - accept checks everything again in one transaction: the hash, used, revoked, expiry, the invite still there and the
//     SAME invite (its at equals inviteAt), the verified email equals the invited email, no staff document yet, and the
//     inviter and the link's maker still admins. Only then the grant, the invite deleted, the link used, an audit entry
//   - every try counts toward a per user (or per hashed address) hourly limit, good or bad; the address is the one
//     Google's front end saw (the last X-Forwarded-For entry, IPv6 by /64), never the caller's own leftmost entry
//
// deps: { db (Admin SDK Firestore), auth (Admin SDK Auth: getUser), isAdminCaller (async (auth) => bool),
//         recentSignIn ((auth, now) => bool), isOwnerEmail ((email) => bool), appOrigin (string), ownerFromStaff? (config.js
//         OWNER_FROM_STAFF), now?, randomBytes?, logger? }

import { createHash, randomBytes as cryptoRandomBytes } from 'node:crypto';
import { addressKeys, callerAddress } from './report/report.js';
import { adminOf } from './admin-of.js';
import { OWNER_FROM_STAFF } from './config.js';

export const LINKS = 'inviteLinks';
export const RATE = 'inviteLinkRate';
export const INVITES = 'invites';
export const LINK_DAYS = 7;
export const INVITE_DAYS = 14; // firestore.rules inviteDays()
export const LIMITS = Object.freeze({ create: 20, accept: 10, peek: 30 }); // per hour
export const ORG_FALLBACK = 'AI Safety India';
const DAY = 86400000;
const HOUR = 3600000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 bytes as base64url, no padding
const EMAIL_RE = /^[^@ /,;]+@[^@ /,;]+[.][^@ /,;]+$/; // firestore.rules invites match
const ROLES = new Set(['admin', 'reviewer']);

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
const lower = (s) => String(s ?? '').trim().toLowerCase();

/** p***@example.org: the first letter of the name, then ***, then the whole domain. */
export function maskEmail(email) {
  const e = lower(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return '***';
  return `${e[0]}***${e.slice(at)}`;
}

const millis = (v) =>
  v == null ? null
    : typeof v === 'number' ? v
      : v instanceof Date ? v.getTime()
        : typeof v.toMillis === 'function' ? v.toMillis()
          : typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v)
            : null;

export class InviteLinkError extends Error {
  constructor(code, reason, message) {
    super(message);
    this.name = 'InviteLinkError';
    this.code = code; // an HttpsError code
    this.reason = reason; // a stable key for the page
  }
}

// Plain words, shown as they are
export const MESSAGES = {
  signIn: 'Sign in first.',
  unverified: 'Verify your email first, then open the link again.',
  notAdmin: 'Only an admin can make an invite link.',
  recent: 'Sign in again, then make the link.',
  noInvite: 'There is no invite for that email. Invite them first.',
  inviteOld: 'This invite is over 14 days old. Invite them again, then copy the new link.',
  badRequest: 'Something in the request is not right.',
  gone: 'This link does not work. Ask the person who invited you for a new one.',
  expired: 'This link has expired. Ask the person who invited you for a new one.',
  used: 'This link has been used already. Ask the person who invited you for a new one.',
  cancelled: 'This invite was cancelled. Ask the person who invited you for a new one.',
  already: 'You are on the team already. Open the Admin.',
  many: 'Too many tries. Wait an hour and try again.',
};
const fail = (code, reason, message) => new InviteLinkError(code, reason, message || MESSAGES[reason] || MESSAGES.badRequest);
export const wrongEmailMessage = (masked) => `This invite is for ${masked}. Sign in with that email, or ask for a new invite.`;

/** The state of a link record for this moment, before the email check: ok | expired | used | cancelled. */
export function linkState(link, invite, t) {
  if (!link) return 'gone';
  if (link.used === true) return 'used';
  if (link.revokedAt != null) return 'cancelled';
  if (!invite || millis(invite.at) !== link.inviteAt || invite.role !== link.role) return 'cancelled';
  if (!(t < millis(link.expiresAt))) return 'expired';
  if (!(t < millis(invite.at) + INVITE_DAYS * DAY)) return 'expired';
  return 'ok';
}

export function makeInviteLinks(deps) {
  const { db, auth, isAdminCaller, recentSignIn, isOwnerEmail = () => false, appOrigin, ownerFromStaff = OWNER_FROM_STAFF } = deps;
  const now = deps.now || (() => Date.now());
  const randomBytes = deps.randomBytes || cryptoRandomBytes;
  const logger = deps.logger || console;
  if (!/^https?:\/\/[^/]+$/.test(String(appOrigin || ''))) throw new Error('invite-link: appOrigin must be an origin');

  // every try counts, good or bad; a throw inside refuses the call
  async function count(kind, key, t) {
    const ref = db.doc(`${RATE}/${kind}_${key}`);
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const cur = s.exists ? s.data() : null;
      const fresh = !cur || t - millis(cur.windowStart) >= HOUR;
      const n = fresh ? 1 : (cur.count || 0) + 1;
      if (n > LIMITS[kind]) throw fail('resource-exhausted', 'many');
      tx.set(ref, { count: n, windowStart: fresh ? new Date(t) : cur.windowStart, last: new Date(t) });
    });
  }
  // R5-1: the address Google's front end saw, the LAST X-Forwarded-For entry (src/report/report.js callerAddress), an
  // IPv6 caller by its /64. Never req.ip: with trust proxy on that is the leftmost entry, which the caller writes.
  const ipKey = (req) => 'ip_' + hashToken(`ip:${addressKeys(callerAddress(req?.rawRequest)).a}`).slice(0, 32);

  const tokenOf = (data) => {
    const token = data && typeof data === 'object' ? data.token : null;
    return typeof token === 'string' && TOKEN_RE.test(token) ? token : null;
  };

  async function findLink(token) {
    const hash = hashToken(token);
    const snap = await db.collection(LINKS).where('hash', '==', hash).limit(2).get();
    const docs = snap.docs.filter((d) => d.data()?.hash === hash);
    return docs.length === 1 ? docs[0] : null;
  }

  // the person stays an admin, by the same rule as isAdminCaller (src/admin-of.js adminOf, R5-7) read from their user
  // record: verified, then the admin claim, an owner (by OWNER_FROM_STAFF), or staff/{uid}.role admin. A disabled
  // account is never an admin.
  async function stillAdmin(tx, uid) {
    if (typeof uid !== 'string' || !uid) return false;
    let user;
    try { user = await auth.getUser(uid); } catch { return false; }
    if (!user || user.disabled === true) return false;
    return adminOf({
      verified: user.emailVerified,
      email: user.email,
      admin: user.customClaims?.admin,
      staff: async () => { const s = await tx.get(db.doc(`staff/${uid}`)); return s.exists ? s.data() || {} : null; },
    }, { fromStaff: ownerFromStaff, isOwnerEmail });
  }

  async function nameOf(uid) {
    try {
      const s = await db.doc(`staff/${uid}`).get();
      const n = s.exists ? String(s.data()?.name || '').trim() : '';
      if (n) return n.slice(0, 100);
    } catch { /* the auth record next */ }
    try {
      const u = await auth.getUser(uid);
      return String(u?.displayName || '').trim().slice(0, 100);
    } catch { return ''; }
  }

  async function orgName() {
    try {
      const s = await db.doc('settings/org').get();
      const n = s.exists ? s.data()?.name : '';
      return typeof n === 'string' && n.trim() ? n.trim().slice(0, 100) : ORG_FALLBACK;
    } catch { return ORG_FALLBACK; }
  }

  return {
    // ---------- make a link ----------
    async create(req) {
      const a = req?.auth;
      if (!a?.uid) throw fail('unauthenticated', 'signIn');
      if (a.token?.email_verified !== true) throw fail('permission-denied', 'unverified');
      const t = now();
      await count('create', a.uid, t);
      if ((await isAdminCaller(a)) !== true) throw fail('permission-denied', 'notAdmin');
      if (recentSignIn(a, t) !== true) throw fail('permission-denied', 'recent');
      const email = lower(req.data?.email);
      if (!EMAIL_RE.test(email) || email.length > 254) throw fail('invalid-argument', 'badRequest');

      const token = Buffer.from(randomBytes(32)).toString('base64url');
      const hash = hashToken(token);
      const out = await db.runTransaction(async (tx) => {
        const inv = await tx.get(db.doc(`${INVITES}/${email}`));
        if (!inv.exists) throw fail('not-found', 'noInvite');
        const i = inv.data() || {};
        const inviteAt = millis(i.at);
        if (!ROLES.has(i.role) || inviteAt == null) throw fail('failed-precondition', 'noInvite');
        const inviteEnd = inviteAt + INVITE_DAYS * DAY;
        if (!(t < inviteEnd)) throw fail('failed-precondition', 'inviteOld');
        const expiresAt = new Date(Math.min(t + LINK_DAYS * DAY, inviteEnd));
        // one link per invite: this set replaces the old record, so the old token matches nothing
        tx.set(db.doc(`${LINKS}/${email}`), {
          hash, email, role: i.role, inviteAt, invitedBy: String(i.invitedBy || ''), expiresAt,
          createdBy: a.uid, createdAt: new Date(t), used: false, usedAt: null, usedBy: null, revokedAt: null,
        });
        tx.set(db.collection('auditLog').doc(), { actor: a.uid, action: 'team', note: `invite link made for ${maskEmail(email)}`, at: new Date(t), by: 'function:inviteLink' });
        return { expiresAt };
      });
      return { url: `${appOrigin}/join#t=${token}`, expiresAt: out.expiresAt.toISOString(), maskedEmail: maskEmail(email) };
    },

    // ---------- look at a link (no sign-in needed) ----------
    async peek(req) {
      const t = now();
      // R5-2: always by the caller's address, and by the user as well when signed in (both must pass), so fresh free
      // accounts from one address share that address's limit
      await count('peek', ipKey(req), t);
      if (req?.auth?.uid) await count('peek', req.auth.uid, t);
      const token = tokenOf(req?.data);
      if (!token) return { state: 'gone' };
      const found = await findLink(token);
      if (!found) return { state: 'gone' };
      const link = found.data();
      const inv = await db.doc(`${INVITES}/${link.email}`).get();
      const state = linkState(link, inv.exists ? inv.data() : null, t);
      const base = { state, maskedEmail: maskEmail(link.email) };
      if (state !== 'ok') return base;
      return { ...base, role: link.role, inviter: await nameOf(link.invitedBy), org: await orgName(), expiresAt: new Date(millis(link.expiresAt)).toISOString() };
    },

    // ---------- accept ----------
    async accept(req) {
      const a = req?.auth;
      if (!a?.uid) throw fail('unauthenticated', 'signIn');
      const t = now();
      await count('accept', a.uid, t);
      const token = tokenOf(req?.data);
      if (!token) throw fail('not-found', 'gone');
      const found = await findLink(token);
      if (!found) throw fail('not-found', 'gone');
      const hash = hashToken(token);
      const myEmail = lower(a.token?.email);

      const result = await db.runTransaction(async (tx) => {
        // reads first
        const lsnap = await tx.get(found.ref);
        const link = lsnap.exists ? lsnap.data() : null;
        if (!link || link.hash !== hash) throw fail('not-found', 'gone');
        const invRef = db.doc(`${INVITES}/${link.email}`);
        const inv = await tx.get(invRef);
        const invite = inv.exists ? inv.data() : null;
        const state = linkState(link, invite, t);
        if (state !== 'ok') throw fail(state === 'expired' ? 'deadline-exceeded' : 'failed-precondition', state);
        if (a.token?.email_verified !== true) throw fail('permission-denied', 'unverified');
        if (!myEmail || myEmail !== lower(link.email) || myEmail !== lower(inv.id || link.email)) {
          throw new InviteLinkError('permission-denied', 'wrongEmail', wrongEmailMessage(maskEmail(link.email)));
        }
        const staffRef = db.doc(`staff/${a.uid}`);
        const mine = await tx.get(staffRef);
        if (mine.exists) throw fail('already-exists', 'already');
        if (!(await stillAdmin(tx, invite.invitedBy)) || !(await stillAdmin(tx, link.createdBy))) throw fail('failed-precondition', 'cancelled');

        // writes: exactly what claimOk in firestore.rules would allow, plus the link used and the audit entry
        const at = new Date(t);
        const name = String(a.token?.name || invite.name || '').trim().slice(0, 100);
        tx.set(staffRef, { role: invite.role, canShortlist: invite.canShortlist === true, email: myEmail, ...(name ? { name } : {}), addedBy: String(invite.invitedBy), at });
        tx.delete(invRef);
        tx.update(found.ref, { used: true, usedAt: at, usedBy: a.uid });
        tx.set(db.collection('auditLog').doc(), { actor: a.uid, action: 'team', note: `joined as ${invite.role} through an invite link from ${String(link.createdBy).slice(0, 128)}`, at, by: 'function:inviteLink' });
        return { role: invite.role };
      });
      return result;
    },

    // ---------- the invite changed: cancelled (deleted) or sent again (a new at) ----------
    async onInviteWrite(before, after, email) {
      if (!before) return { revoked: false };
      const same = after && millis(after.at) === millis(before.at) && after.role === before.role;
      if (same) return { revoked: false };
      const ref = db.doc(`${LINKS}/${lower(email)}`);
      return db.runTransaction(async (tx) => {
        const s = await tx.get(ref);
        const link = s.exists ? s.data() : null;
        if (!link || link.used === true || link.revokedAt != null) return { revoked: false };
        tx.update(ref, { revokedAt: new Date(now()) });
        return { revoked: true };
      }).catch((e) => {
        logger.warn('invite link not revoked', e?.message);
        return { revoked: false };
      });
    },
  };
}

/** An InviteLinkError as an HttpsError (index.js); anything else stays a plain internal error. */
export function toHttps(e, HttpsError) {
  if (e instanceof InviteLinkError || e?.name === 'InviteLinkError') return new HttpsError(e.code, e.message, { reason: e.reason });
  return new HttpsError('internal', 'That did not work. Try again in a minute.');
}
