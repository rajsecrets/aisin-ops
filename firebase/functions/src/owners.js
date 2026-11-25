// Who the owner is, for the functions (Phase 7, item 1). Two sources, chosen by OWNER_FROM_STAFF (src/config.js):
//   false (today):  the hardcoded OWNERS list, as owners() in firebase/firestore.rules. No Firestore read at all.
//   true (later):   staff/{uid} documents with role 'owner', written only by firebase/scripts/set-owner.mjs (Admin SDK),
//                   as isOwner() in firebase/next-owner-rules/firestore.rules. The document's email must be the caller's
//                   verified email, so a uid alone is never enough.
// Flip it only in the order in firebase/next-owner-rules/README.md: script, verify, rules, then this code.
import { OWNER_EMAIL, OWNERS, OWNER_FROM_STAFF, isOwnerEmail } from './config.js';

const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
const lower = (s) => String(s ?? '').trim().toLowerCase();
const MAX = 10;   // a mail document takes up to ten addresses (src/mailer.js)

// The owners' addresses from the staff documents, sorted and unique. Bad or missing emails are left out.
export async function ownerEmailsFromStaff(db) {
  const snap = await db.collection('staff').where('role', '==', 'owner').get();
  return [...new Set(snap.docs.map((d) => lower(d.data().email)).filter((e) => e.length <= 254 && EMAIL_RE.test(e)))].sort().slice(0, MAX);
}

// Where team notices and uptime alerts go: the "to" of those mail documents.
// Flag off: OWNER_EMAIL itself (a string, exactly as before). Flag on: the owners from staff; with none, the sending
// address in private/mail, with one warning; with neither, OWNER_EMAIL so nothing is lost.
export async function teamRecipients(db, { fromStaff = OWNER_FROM_STAFF, logger = console } = {}) {
  if (!fromStaff) return OWNER_EMAIL;
  const list = await ownerEmailsFromStaff(db);
  if (list.length) return list;
  const box = (await db.doc('private/mail').get()).data();
  const user = lower(box?.user);
  logger.warn('no owner in staff: team mail goes to the sending address', { fallback: EMAIL_RE.test(user) ? 'mailbox' : 'OWNER_EMAIL' });
  return EMAIL_RE.test(user) ? [user] : [OWNER_EMAIL];
}

// Every owner, one address each (security alerts send one mail per owner). Flag off: OWNERS, as before.
export async function ownerList(db, opts = {}) {
  const fromStaff = opts.fromStaff ?? OWNER_FROM_STAFF;
  if (!fromStaff) return OWNERS;
  const t = await teamRecipients(db, { ...opts, fromStaff });
  return Array.isArray(t) ? t : [t];
}

// Is this caller (a callable's req.auth) an owner? A verified email in every case.
export async function isOwnerCaller(db, auth, { fromStaff = OWNER_FROM_STAFF } = {}) {
  if (!auth?.uid || auth.token?.email_verified !== true) return false;
  const email = lower(auth.token?.email);
  if (!fromStaff) return isOwnerEmail(email);
  const s = await db.doc(`staff/${auth.uid}`).get();
  return s.exists && s.get('role') === 'owner' && lower(s.get('email')) === email && email.length > 0;
}
