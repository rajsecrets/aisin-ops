// Signed unsubscribe links. The token is an HMAC with a secret kept in Secret Manager
// (UNSUBSCRIBE_SECRET, set with `firebase functions:secrets:set UNSUBSCRIBE_SECRET`). Nobody can make a
// working link for someone else's account without the secret, and the link carries no email address.
// Changing the secret makes every link already sent stop working, so only rotate it if it leaks.
//
// Two kinds of link (v2.10 Y9, red team B8):
//   v1  ?u=<uid>&t=<HMAC('aisi-unsubscribe-v1:' + uid)>                 sent before v2.10; never expires, can only STOP reminders
//   v2  ?u=<uid>&d=<issue day>&t=<HMAC('aisi-unsubscribe-v2:' + uid + ':' + day)>
//       d is the day the email was made (whole days since 1970-01-01 UTC). It is signed, so it cannot be changed.
//       Every v2 link can stop reminders, whatever its age. It can turn them back on only while it is "fresh":
//       issued at most RESUME_MAX_DAYS (180) days ago. Older links, and every v1 link, send the person to
//       Account, Settings (signed in) instead.

import { createHmac, timingSafeEqual } from 'node:crypto';

const PURPOSE = 'aisi-unsubscribe-v1:';
const PURPOSE_V2 = 'aisi-unsubscribe-v2:';
export const RESUME_MAX_DAYS = 180;
const DAY = 86400000;
export const dayOf = (d) => Math.floor(d.getTime() / DAY);

const hmac = (secret, text) => {
  if (!secret || secret.length < 32) throw new Error('UNSUBSCRIBE_SECRET is missing or shorter than 32 characters.');
  return createHmac('sha256', secret).update(text).digest('base64url');
};
const same = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const shapeOk = (uid, token) => typeof uid === 'string' && typeof token === 'string'
  && /^[A-Za-z0-9_-]{1,128}$/.test(uid) && /^[A-Za-z0-9_-]{43}$/.test(token);

export function signUid(uid, secret) {
  return hmac(secret, PURPOSE + uid);
}

export function verifyUid(uid, token, secret) {
  if (!shapeOk(uid, token)) return false;
  return same(signUid(uid, secret), token);
}

// v2: signed with the issue day.
export function signLink(uid, day, secret) {
  return hmac(secret, `${PURPOSE_V2}${uid}:${day}`);
}

// Checks either kind. day: the d parameter ('' or missing for a v1 link).
// Returns { ok, fresh }: ok = the link may stop reminders; fresh = it may also turn them back on.
export function verifyLink(uid, token, day, secret, now = new Date()) {
  if (!shapeOk(uid, token)) return { ok: false, fresh: false };
  if (day === undefined || day === null || day === '') return { ok: same(signUid(uid, secret), token), fresh: false };
  if (typeof day !== 'string' || !/^[0-9]{1,6}$/.test(day)) return { ok: false, fresh: false };
  if (!same(signLink(uid, day, secret), token)) return { ok: false, fresh: false };
  const age = dayOf(now) - Number(day);
  return { ok: true, fresh: age >= -1 && age <= RESUME_MAX_DAYS };
}

export function unsubscribeLink(baseUrl, uid, secret, now = new Date()) {
  const day = String(dayOf(now));
  const u = new URL(baseUrl);
  u.searchParams.set('u', uid);
  u.searchParams.set('d', day);
  u.searchParams.set('t', signLink(uid, day, secret));
  return u.toString();
}
