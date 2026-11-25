// Connect Google Calendar, server side (docs/build/CALENDAR-PLAN.md sections 5 and 9, "Server pieces as Firebase
// Functions"). WRITTEN AND TESTED, NOT DEPLOYED AND NOT CONNECTED: index.js does not export anything from this file, and
// no Hosting rewrite points here. Turning it on needs the owner: a Google Cloud OAuth client (consent screen, redirect
// URL), two secrets in Secret Manager (GCAL_STATE_KEY, GCAL_TOKEN_KEY, 32 random bytes each, base64), a rules line that
// keeps private/gcal/{uid} server only, then an export in index.js and a deploy through tools/SHIP-APP.cmd.
//
// What it does (Focus Dial server/src/gcal, moved to Functions, no code or config copied):
//   startUrl     the Google sign-in address: offline access (a refresh token), PKCE (S256), a sealed state (AES-256-GCM,
//                so the PKCE verifier is never readable in the address, S18) that names the person, carries the hash
//                of a browser nonce and expires in 10 minutes. Least scopes: calendar.readonly (the calendar list and free and busy)
//                and calendar.events (two way sync of the team's own events on the calendars the person picks).
//   callback     checks the state, then that the same browser and the same person finish what they started (night
//                security S17, OAuth login CSRF): the nonce cookie set at start must match the hash in the state, and the
//                Firebase ID token of the signed-in person must name the uid in the state. Only then it swaps the code
//                for tokens at Google, refuses a sign-in without a refresh token,
//                seals the refresh token with AES-256-GCM and stores only the sealed text under private/gcal/{uid}.
//   busy         reads free and busy for a time range: blocks only, never a title. The browser never sees a token.
//   disconnect   revokes at Google and deletes the stored token at once.
// Nothing here logs a token, a code or an email: errors carry a short word only.

import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SCOPES = Object.freeze(['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events']);
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const FREEBUSY_URL = 'https://www.googleapis.com/calendar/v3/freeBusy';
export const STATE_TTL_MS = 10 * 60 * 1000;
export const MAX_RANGE_MS = 62 * 864e5; // Google answers at most about two months per free and busy call
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const keyOf = (k) => {
  const buf = Buffer.isBuffer(k) ? k : Buffer.from(String(k || ''), 'base64');
  if (buf.length !== 32) throw new Error('key');
  return buf;
};
export class GcalError extends Error {
  constructor(word) {
    super(word);
    this.word = word;
  }
}

/** A PKCE pair: the verifier stays on the server (sealed inside the state), the challenge goes to Google. */
export function pkcePair(bytes = randomBytes(32)) {
  const verifier = b64u(bytes);
  return { verifier, challenge: b64u(createHash('sha256').update(verifier).digest()) };
}

/** The browser nonce: a random value in a short-lived cookie at start; the state carries only its hash. */
export const NONCE_COOKIE = '__Host-gcal_n';
export const nonceHash = (nonce) => b64u(createHash('sha256').update(String(nonce || '')).digest());
/** The Set-Cookie line for the nonce: HttpOnly, Secure, SameSite Lax (Google's redirect back is a top-level GET), 10 minutes. */
export const nonceCookie = (nonce) => `${NONCE_COOKIE}=${nonce}; Max-Age=${STATE_TTL_MS / 1000}; Path=/; HttpOnly; Secure; SameSite=Lax`;
/** The nonce from a Cookie request header; '' when it is not there. */
export function nonceFrom(cookieHeader) {
  for (const part of String(cookieHeader || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === NONCE_COOKIE) return v.join('=');
  }
  return '';
}
const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/** A state Google hands back untouched: { uid, v (verifier), n (nonce hash), at }, sealed with AES-256-GCM (S18): signed
 * and unreadable, so the verifier does not travel in the clear beside the code. */
export function signState({ uid, verifier, at, nonce = '' }, key) {
  if (!UID_RE.test(String(uid))) throw new GcalError('uid');
  return seal(JSON.stringify({ u: uid, v: verifier, n: nonce ? nonceHash(nonce) : '', t: at }), key);
}
export function readState(state, key, now) {
  let s;
  try {
    s = JSON.parse(unseal(state, key));
  } catch {
    throw new GcalError('state');
  }
  if (!UID_RE.test(String(s?.u)) || typeof s.v !== 'string' || typeof s.n !== 'string' || !Number.isFinite(s.t)) throw new GcalError('state');
  if (now - s.t > STATE_TTL_MS || s.t - now > 60 * 1000) throw new GcalError('expired');
  return { uid: s.u, verifier: s.v, nonceHash: s.n, at: s.t };
}

/** The address of Google's sign-in for this person. */
export function startUrl({ clientId, redirectUri, uid, stateKey, now, bytes, nonce = '' }) {
  if (!clientId || !/^https:\/\//.test(String(redirectUri))) throw new GcalError('setup');
  const { verifier, challenge } = pkcePair(bytes);
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: signState({ uid, verifier, at: now, nonce }, stateKey),
  });
  return `${AUTH_URL}?${q}`;
}

/** Seal and open a refresh token: AES-256-GCM, a fresh 12 byte nonce each time; "v1.<iv>.<tag>.<text>". */
export function seal(text, key, iv = randomBytes(12)) {
  const c = createCipheriv('aes-256-gcm', keyOf(key), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1.${b64u(iv)}.${b64u(c.getAuthTag())}.${b64u(enc)}`;
}
export function unseal(sealed, key) {
  const [v, iv, tag, enc] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !tag || !enc) throw new GcalError('sealed');
  try {
    const d = createDecipheriv('aes-256-gcm', keyOf(key), fromB64u(iv));
    d.setAuthTag(fromB64u(tag));
    return Buffer.concat([d.update(fromB64u(enc)), d.final()]).toString('utf8');
  } catch {
    throw new GcalError('sealed');
  }
}

async function postForm(fetchFn, url, form) {
  const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  let j = null;
  try {
    j = await r.json();
  } catch {
    j = null;
  }
  if (!r.ok || !j) throw new GcalError(r.status === 400 || r.status === 401 ? 'denied' : 'google');
  return j;
}

/** Swap the code for tokens. A sign-in without a refresh token is refused (sync must run without the person). */
export async function exchangeCode({ code, verifier, clientId, clientSecret, redirectUri, fetchFn }) {
  if (!code || typeof code !== 'string' || code.length > 2048) throw new GcalError('code');
  const j = await postForm(fetchFn, TOKEN_URL, { code, code_verifier: verifier, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' });
  if (!j.refresh_token) throw new GcalError('offline');
  const granted = String(j.scope || '').split(/\s+/);
  if (!granted.includes(SCOPES[0])) throw new GcalError('scope');
  return { refreshToken: j.refresh_token, accessToken: j.access_token, expiresIn: Number(j.expires_in) || 0, twoWay: granted.includes(SCOPES[1]) };
}
export async function refreshAccess({ refreshToken, clientId, clientSecret, fetchFn }) {
  const j = await postForm(fetchFn, TOKEN_URL, { refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token' });
  if (!j.access_token) throw new GcalError('google');
  return j.access_token;
}

/** Free and busy blocks [{ start, end }] (instants), merged, across the calendars asked; never a title. */
export async function freeBusy({ accessToken, calendars = ['primary'], from, to, fetchFn }) {
  if (!(Number.isFinite(from) && Number.isFinite(to) && to > from && to - from <= MAX_RANGE_MS)) throw new GcalError('range');
  const ids = calendars.filter((c) => typeof c === 'string' && c.length <= 256).slice(0, 20);
  const r = await fetchFn(FREEBUSY_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: ids.map((id) => ({ id })) }),
  });
  if (!r.ok) throw new GcalError(r.status === 401 ? 'denied' : 'google');
  const j = await r.json();
  const blocks = [];
  for (const c of Object.values(j.calendars || {})) for (const b of c.busy || []) {
    const s = Date.parse(b.start);
    const e = Date.parse(b.end);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) blocks.push([Math.max(s, from), Math.min(e, to)]);
  }
  blocks.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of blocks) {
    const l = out[out.length - 1];
    if (l && s <= l.end) l.end = Math.max(l.end, e);
    else out.push({ start: s, end: e });
  }
  return out;
}

/**
 * The handlers, with everything outside injected so tests run without Google or Firestore:
 *   store: { get(uid) -> { sealed, twoWay, at } | null, set(uid, doc), remove(uid) }   (Firestore private/gcal/{uid})
 *   secrets: { clientId, clientSecret, redirectUri, stateKey, tokenKey }               (Secret Manager)
 *   verifyIdToken(idToken) -> { uid }   (firebase-admin auth().verifyIdToken; throws when the token is not good)
 *   fetchFn, now: () => ms, nonceBytes: () => Buffer (tests only)
 * Wiring when it is switched on: start answers the signed-in person's call with { url } and the Set-Cookie line; Google
 * sends the browser back to our callback page, which posts { code, state } with the person's ID token, and the request
 * carries the nonce cookie. Both must match the state, or nothing is stored (S17).
 */
export function makeGcal({ store, secrets, fetchFn, verifyIdToken, now = () => Date.now(), nonceBytes = () => randomBytes(32) }) {
  return {
    /** -> { url, cookie }: the Google address, and the Set-Cookie line that binds the sign-in to this browser. */
    start(uid) {
      const nonce = b64u(nonceBytes());
      return { url: startUrl({ ...secrets, uid, now: now(), nonce }), cookie: nonceCookie(nonce) };
    },
    async callback({ code, state, error, cookie, idToken }) {
      if (error) return { ok: false, word: 'cancelled' };
      try {
        const { uid, verifier, nonceHash: want } = readState(state, secrets.stateKey, now());
        // the browser that started it (the nonce cookie) and the person who started it (the ID token), before Google
        const nonce = nonceFrom(cookie);
        if (!nonce || !sameText(nonceHash(nonce), want)) throw new GcalError('browser');
        if (typeof verifyIdToken !== 'function' || !idToken) throw new GcalError('signin');
        let who = null;
        try {
          who = await verifyIdToken(idToken);
        } catch {
          throw new GcalError('signin');
        }
        if (!who || !sameText(who.uid, uid)) throw new GcalError('signin');
        const t = await exchangeCode({ code, verifier, ...secrets, fetchFn });
        await store.set(uid, { sealed: seal(t.refreshToken, secrets.tokenKey), twoWay: t.twoWay, at: now() });
        return { ok: true, uid };
      } catch (e) {
        return { ok: false, word: e instanceof GcalError ? e.word : 'failed' };
      }
    },
    async busy(uid, from, to) {
      const doc = await store.get(uid);
      if (!doc?.sealed) return { connected: false, busy: [] };
      const accessToken = await refreshAccess({ refreshToken: unseal(doc.sealed, secrets.tokenKey), ...secrets, fetchFn });
      return { connected: true, busy: await freeBusy({ accessToken, from, to, fetchFn }) };
    },
    async disconnect(uid) {
      const doc = await store.get(uid);
      if (doc?.sealed) {
        try {
          await postForm(fetchFn, REVOKE_URL, { token: unseal(doc.sealed, secrets.tokenKey) });
        } catch {
          /* revoked already, or Google is down: the stored token goes either way */
        }
      }
      await store.remove(uid);
      return { ok: true };
    },
  };
}
