// Connected services (2.13): any admin connects Google Calendar and Meet, and Slack, from admin Settings with one
// button, in place of pasting keys into Secret Manager. The owner saves the two app logins once (App credentials).
//
//   connectionsStatus    callable, admins: what is connected (account, workspace, when), whether each app login is
//                        saved, and for the owner the client ids and the exact redirect addresses. Never a token.
//   connectGoogleStart   callable, admins: the Google sign-in address (authorization code with PKCE S256, a state
//                        bound to the admin, offline access, scopes calendar.events and meetings.space.created, plus
//                        openid email so Settings can say which account it is).
//   connectSlackStart    callable, admins: the Slack "Add to Slack" address (OAuth v2, bot scopes groups:write
//                        groups:read users:read users:read.email, a state bound to the admin).
//   connectGoogleCallback, connectSlackCallback   HTTPS (GET): the provider sends the browser here with code and state.
//                        The state is used once, must be under 10 minutes old, must be for this service, and the admin
//                        it was made for must still be an admin. The code is exchanged here, server side; the token is
//                        stored encrypted, then the browser goes back to Settings with only a result word.
//   disconnectService    callable, admins: revokes the token with the provider, then deletes it.
//   sendTestInvite       callable, admins: a 15 minute event tomorrow on the connected calendar, with a Meet link,
//                        with the admin who asked as the only guest.
//   saveAppCredentials   callable, the OWNER only (mailer.js mailOwner, the same check as the mail sender): the Google
//                        OAuth client and the Slack app's client id and secret.
//   credentials          for calendar.js and slack.js (through wire.js): googleAccessToken() and slackToken() from the
//                        stored connection, or null when nothing is connected (the old secrets are then used).
//
// Documents (all server only: firestore.rules deny every client read and write; only the Admin SDK touches them):
//   private/connections   { google: { account, refresh: box, scopes, connectedAt, by, problem? },
//                           slack: { team, teamId, botUserId, token: box, scopes, connectedAt, by } }
//   private/connectApps   { google: { clientId, secret: box, updatedAt, by }, slack: { clientId, secret: box, ... } }
//   connectStates/{sha256(state)}  { service, uid, verifier?, createdAt, expiresAt }: one sign-in in progress
//   box: AES-256-GCM with the MAIL_KEY secret, exactly as the mail password (mailer.js encryptPassword), bound to a
//   label per field ('connect:google:refresh', 'connect:app:google:<clientId>'), so a box opens only where it was made.
//
// Never logged or written to events or the audit log: codes, tokens, secrets, the PKCE verifier, the state itself.
// The redirect addresses come only from shared/sites.js (the site row of this deploy, its functionsOrigin).

import { createHash, randomBytes as nodeRandom } from 'node:crypto';
import { encryptPassword, decryptPassword, mailOwner } from '../mailer.js';
import { SITE_ROW } from '../config.js';
import { httpCalendarClient } from './calendar.js';

export const STATE_TTL_MS = 10 * 60 * 1000;
export const SERVICES = Object.freeze(['google', 'slack']);
export const GOOGLE_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/meetings.space.created',
]);
// openid email: only so Settings can show "Connected as cohorts@..."; the token is used for the two above
const GOOGLE_ID_SCOPES = ['openid', 'email'];
export const SLACK_SCOPES = Object.freeze(['groups:write', 'groups:read', 'users:read', 'users:read.email']);

export const GOOGLE = Object.freeze({
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
});
export const SLACK = Object.freeze({
  auth: 'https://slack.com/oauth/v2/authorize',
  token: 'https://slack.com/api/oauth.v2.access',
  revoke: 'https://slack.com/api/auth.revoke',
});

const CONN = 'private/connections';
const APPS = 'private/connectApps';
const STATES = 'connectStates';
const CALLBACK = { google: 'connectGoogleCallback', slack: 'connectSlackCallback' };
const VIEW = { google: 'calendar', slack: 'slack' };
const STATE_RE = /^[A-Za-z0-9_-]{43}$/;
const CODE_RE = /^[\x21-\x7e]{1,2048}$/;
export const GOOGLE_CLIENT_RE = /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;
export const SLACK_CLIENT_RE = /^[0-9]{6,20}\.[0-9]{6,20}$/;
const SECRET_RE = /^[\x21-\x7e]{8,200}$/;

export class ConnectError extends Error {
  constructor(code, reason, message) {
    super(message);
    this.name = 'ConnectError';
    this.code = code;
    this.reason = reason;
  }
}
const deny = () => new ConnectError('permission-denied', 'notAdmin', 'Only an admin connects or disconnects services.');

// ---------- addresses (shared/sites.js only) ----------

/** The redirect addresses to register with Google and Slack, for one site row of shared/sites.js. */
export function redirectUrls(site) {
  if (!site?.functionsOrigin || !/^https:\/\/[a-z0-9.-]+$/.test(site.functionsOrigin)) throw new Error('connect: no site row');
  return { google: `${site.functionsOrigin}/${CALLBACK.google}`, slack: `${site.functionsOrigin}/${CALLBACK.slack}` };
}
/** Where the browser goes after a callback: Settings on the site's app (shared/sites.js appOrigin), with only a result word. */
export function returnUrl(site, service, result) {
  const s = SERVICES.includes(service) ? service : 'google';
  const r = /^[a-z]{2,20}$/.test(result) ? result : 'error';
  if (!site?.appOrigin || !/^https:\/\/[a-z0-9.-]+$/.test(site.appOrigin)) throw new Error('connect: no app origin for this site');
  return `${site.appOrigin}/admin-v2/settings?connect=${s}&result=${r}#c-${VIEW[s]}`;
}

// ---------- small helpers ----------

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha = (s) => createHash('sha256').update(String(s)).digest();
export const pkceChallenge = (verifier) => b64url(sha(verifier));
const stateId = (state) => sha(state).toString('hex');
const toMs = (v) => (v == null ? null : typeof v === 'number' ? v : v instanceof Date ? v.getTime() : typeof v.toMillis === 'function' ? v.toMillis() : Date.parse(v));
const iso = (v) => {
  const t = toMs(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const scopeList = (s) => String(s ?? '').split(/[\s,]+/).filter(Boolean);
const LABEL = {
  googleRefresh: 'connect:google:refresh',
  slackToken: 'connect:slack:token',
  app: (service, clientId) => `connect:app:${service}:${clientId}`,
};

// the email in a Google id_token. It came straight from Google's token endpoint over TLS (OpenID Connect 3.1.3.7
// lets the client skip the signature check then), and it is only shown, never trusted for access.
export function idTokenEmail(idToken) {
  try {
    const p = JSON.parse(Buffer.from(String(idToken).split('.')[1] || '', 'base64url').toString('utf8'));
    const e = String(p?.email || '').toLowerCase();
    return /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}$/.test(e) ? e : null;
  } catch {
    return null;
  }
}

async function postForm(fetchImpl, url, params, headers = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...headers },
      body: new URLSearchParams(params).toString(),
    });
  } catch {
    return { ok: false, status: 0, json: {} };
  }
  let json = {};
  try {
    json = await res.json();
  } catch {
    json = {};
  }
  return { ok: res.ok, status: res.status, json: json && typeof json === 'object' ? json : {} };
}

// ---------- the service ----------

/**
 * deps:
 *   db          Firestore (Admin SDK) or the test kit's memDb
 *   actor       async (auth) => { admin: true, uid } | anything else: the shared team check (wire.js teamActorOf)
 *   adminByUid  async (uid) => boolean: is this uid still an admin (the callback has no sign-in of its own)
 *   isOwner     async (auth) => boolean (default: mailer.js mailOwner(db, auth))
 *   key         () => the MAIL_KEY secret's value
 *   site        a shared/sites.js row (default: this deploy's, config.js SITE_ROW)
 *   fetchImpl, now, random (n => Buffer), logger
 */
export function createConnect({ db, actor, adminByUid, isOwner = null, key, site = SITE_ROW, fetchImpl = (...a) => fetch(...a), now = () => Date.now(), random = nodeRandom, logger = console }) {
  if (!db || typeof actor !== 'function' || typeof adminByUid !== 'function' || typeof key !== 'function') throw new TypeError('createConnect: db, actor, adminByUid and key are required');
  const owner = isOwner || ((auth) => mailOwner(db, auth));
  const urls = redirectUrls(site);

  const read = async (path) => {
    const s = await db.doc(path).get();
    return s.exists ? s.data() || {} : {};
  };
  async function admin(auth) {
    const a = await actor(auth);
    if (!a || a.admin !== true || !auth?.uid) throw deny();
    return a;
  }
  async function audit(uid, note) {
    try {
      await db.collection('auditLog').doc().set({ actor: String(uid || 'unknown').slice(0, 128), action: 'settings', note: String(note).slice(0, 500), at: new Date(now()), by: 'function:connect' });
    } catch {
      /* the audit entry never blocks the answer */
    }
  }
  const secret = () => {
    const k = key();
    if (typeof k !== 'string' || k.length < 32) throw new ConnectError('failed-precondition', 'noKey', 'The MAIL_KEY secret is not set on the functions yet (docs/cohort/SETUP.md).');
    return k;
  };
  // the app login of one service, opened; null when the owner has not saved it
  async function appOf(service) {
    const a = (await read(APPS))[service];
    if (!a?.clientId || !a.secret) return null;
    return { clientId: a.clientId, clientSecret: decryptPassword(a.secret, secret(), LABEL.app(service, a.clientId)) };
  }
  const appMissing = (service) =>
    new ConnectError('failed-precondition', 'appMissing', `The ${service === 'google' ? 'Google' : 'Slack'} app is not set up yet. The owner saves it once in Settings, Connected services, App credentials.`);

  // ---------- start ----------

  async function start(service, auth) {
    const a = await admin(auth);
    const app = (await read(APPS))[service];
    if (!app?.clientId || !app.secret) throw appMissing(service);
    const state = b64url(random(32));
    const t = now();
    const doc = { service, uid: a.uid, createdAt: new Date(t), expiresAt: new Date(t + STATE_TTL_MS) };
    let challenge = null;
    if (service === 'google') {
      doc.verifier = b64url(random(48));
      challenge = pkceChallenge(doc.verifier);
    }
    // one sign-in in progress per admin and service: an older one stops working
    const old = await db.collection(STATES).where('uid', '==', a.uid).get();
    for (const d of old.docs) if (d.get('service') === service) await d.ref.delete();
    await db.doc(`${STATES}/${stateId(state)}`).set(doc);
    if (service === 'google') {
      const q = new URLSearchParams({
        client_id: app.clientId,
        redirect_uri: urls.google,
        response_type: 'code',
        scope: [...GOOGLE_SCOPES, ...GOOGLE_ID_SCOPES].join(' '),
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'false',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      return { url: `${GOOGLE.auth}?${q}` };
    }
    const q = new URLSearchParams({ client_id: app.clientId, scope: SLACK_SCOPES.join(','), redirect_uri: urls.slack, state });
    return { url: `${SLACK.auth}?${q}` };
  }

  // ---------- the callback ----------

  // the state, used once: deleted in the same transaction that reads it, so a replay finds nothing
  async function takeState(service, state) {
    if (typeof state !== 'string' || !STATE_RE.test(state)) return { bad: 'state' };
    const ref = db.doc(`${STATES}/${stateId(state)}`);
    const s = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      tx.delete(ref);
      return snap.data();
    });
    if (!s) return { bad: 'state' };
    if (s.service !== service) return { bad: 'state' };
    const exp = toMs(s.expiresAt);
    if (!Number.isFinite(exp) || now() > exp) return { bad: 'expired' };
    if (!(await adminByUid(s.uid))) return { bad: 'denied' };
    return { s };
  }

  async function exchangeGoogle(code, s) {
    const app = await appOf('google');
    if (!app) return { bad: 'app' };
    const r = await postForm(fetchImpl, GOOGLE.token, {
      code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: urls.google,
      grant_type: 'authorization_code', code_verifier: s.verifier || '',
    });
    const j = r.json;
    if (!r.ok || !j.access_token) return { bad: 'refused', why: String(j.error || r.status) };
    const granted = scopeList(j.scope);
    if (!j.refresh_token) return { bad: 'offline', revoke: j.access_token };
    if (!GOOGLE_SCOPES.every((x) => granted.includes(x))) return { bad: 'scopes', revoke: j.refresh_token };
    return {
      record: {
        account: idTokenEmail(j.id_token),
        refresh: encryptPassword(j.refresh_token, secret(), LABEL.googleRefresh),
        scopes: granted.filter((x) => GOOGLE_SCOPES.includes(x)),
        connectedAt: new Date(now()),
        by: s.uid,
      },
      note: (rec) => `Google Calendar connected${rec.account ? ` as ${rec.account}` : ''}`,
    };
  }
  async function exchangeSlack(code, s) {
    const app = await appOf('slack');
    if (!app) return { bad: 'app' };
    const r = await postForm(fetchImpl, SLACK.token, { code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: urls.slack });
    const j = r.json;
    if (!r.ok || j.ok !== true || typeof j.access_token !== 'string') return { bad: 'refused', why: String(j.error || r.status) };
    if (j.token_type !== 'bot' || !j.access_token.startsWith('xoxb-')) return { bad: 'refused', why: 'not a bot token' };
    const granted = scopeList(j.scope);
    if (!SLACK_SCOPES.every((x) => granted.includes(x))) return { bad: 'scopes', revoke: j.access_token };
    const team = String(j.team?.name || '').slice(0, 100);
    return {
      record: {
        team,
        teamId: String(j.team?.id || '').slice(0, 40),
        botUserId: String(j.bot_user_id || '').slice(0, 40),
        token: encryptPassword(j.access_token, secret(), LABEL.slackToken),
        scopes: granted.filter((x) => SLACK_SCOPES.includes(x)),
        connectedAt: new Date(now()),
        by: s.uid,
      },
      note: (rec) => `Slack connected${rec.team ? ` to ${rec.team}` : ''}`,
    };
  }

  /** The HTTPS handler body: (service, req, res). Always answers with one redirect to Settings, or 405. */
  async function callback(service, req, res) {
    res.set?.('Cache-Control', 'no-store');
    res.set?.('Referrer-Policy', 'no-referrer');
    if (!SERVICES.includes(service)) return res.status(404).send('Not found');
    if (req.method !== 'GET') return res.status(405).send('Method not allowed');
    const q = req.query || {};
    const go = (result) => res.redirect(303, returnUrl(site, service, result));
    let result = 'error';
    try {
      const t = await takeState(service, q.state);
      if (t.bad) {
        logger.warn('connect callback refused', { service, why: t.bad });
        return go(t.bad);
      }
      if (q.error) return go('cancelled'); // the admin pressed Cancel (Google access_denied, Slack access_denied)
      if (typeof q.code !== 'string' || !CODE_RE.test(q.code)) return go('error');
      const x = service === 'google' ? await exchangeGoogle(q.code, t.s) : await exchangeSlack(q.code, t.s);
      if (x.bad) {
        logger.warn('connect exchange refused', { service, why: x.bad, error: x.why ? String(x.why).slice(0, 60) : undefined });
        if (x.revoke) await revokeToken(service, x.revoke);
        return go(x.bad);
      }
      await db.runTransaction(async (tx) => {
        const ref = db.doc(CONN);
        const snap = await tx.get(ref);
        const cur = snap.exists ? snap.data() || {} : {};
        tx.set(ref, { ...cur, [service]: x.record });
      });
      await audit(t.s.uid, x.note(x.record));
      logger.info('connect done', { service, by: t.s.uid });
      result = 'ok';
    } catch (e) {
      logger.error('connect callback failed', { service, code: e?.code || e?.name || 'error' });
      result = e?.reason === 'noKey' ? 'nokey' : 'error';
    }
    return go(result);
  }

  // ---------- disconnect ----------

  async function revokeToken(service, token) {
    try {
      if (service === 'google') {
        const r = await postForm(fetchImpl, GOOGLE.revoke, { token });
        return r.ok || r.json?.error === 'invalid_token'; // an already dead token counts as revoked
      }
      const r = await postForm(fetchImpl, SLACK.revoke, {}, { Authorization: `Bearer ${token}` });
      return r.json?.ok === true || ['invalid_auth', 'token_revoked', 'account_inactive'].includes(r.json?.error);
    } catch {
      return false;
    }
  }

  async function disconnect(auth, data) {
    const a = await admin(auth);
    const service = data?.service;
    if (!SERVICES.includes(service)) throw new ConnectError('invalid-argument', 'badService', 'Choose Google or Slack.');
    const c = (await read(CONN))[service];
    if (!c) return { ok: true, service, revoked: false, was: false };
    let token = null;
    try {
      token = service === 'google' ? decryptPassword(c.refresh, secret(), LABEL.googleRefresh) : decryptPassword(c.token, secret(), LABEL.slackToken);
    } catch (e) {
      if (e?.reason === 'noKey') throw e;
      token = null; // unreadable (MAIL_KEY changed): nothing to revoke here, it is still deleted
    }
    const revoked = token ? await revokeToken(service, token) : false;
    await db.runTransaction(async (tx) => {
      const ref = db.doc(CONN);
      const snap = await tx.get(ref);
      const cur = snap.exists ? { ...(snap.data() || {}) } : {};
      delete cur[service];
      tx.set(ref, cur);
    });
    cache[service] = null;
    await audit(a.uid, `${service === 'google' ? 'Google Calendar' : 'Slack'} disconnected${revoked ? '' : ' (not revoked with the provider; remove the app there too)'}`);
    return { ok: true, service, revoked, was: true };
  }

  // ---------- status ----------

  async function status(auth) {
    await admin(auth);
    const [conn, apps, isOwnerNow] = [await read(CONN), await read(APPS), (await owner(auth)) === true];
    const g = conn.google;
    const s = conn.slack;
    const appInfo = (x) => (isOwnerNow ? { saved: !!(x?.clientId && x.secret), clientId: x?.clientId || '', updatedAt: iso(x?.updatedAt) } : { saved: !!(x?.clientId && x.secret) });
    return {
      owner: isOwnerNow,
      google: g?.refresh
        ? { connected: true, account: g.account || null, connectedAt: iso(g.connectedAt), problem: g.problem === 'signin' ? 'signin' : null }
        : { connected: false },
      slack: s?.token ? { connected: true, team: s.team || null, connectedAt: iso(s.connectedAt) } : { connected: false },
      apps: { google: appInfo(apps.google), slack: appInfo(apps.slack) },
      ...(isOwnerNow ? { redirects: urls } : {}),
    };
  }

  // ---------- App credentials (the owner only) ----------

  async function saveApp(auth, data) {
    if (!auth?.uid || (await owner(auth)) !== true) throw new ConnectError('permission-denied', 'notOwner', 'Only the owner saves the app credentials.');
    const service = data?.service;
    if (!SERVICES.includes(service)) throw new ConnectError('invalid-argument', 'badService', 'Choose Google or Slack.');
    const clientId = String(data?.clientId ?? '').trim();
    const re = service === 'google' ? GOOGLE_CLIENT_RE : SLACK_CLIENT_RE;
    if (!re.test(clientId))
      throw new ConnectError('invalid-argument', 'badClientId', service === 'google' ? 'The client id ends in .apps.googleusercontent.com.' : 'The Slack client id is two numbers with a dot between them.');
    const typed = String(data?.clientSecret ?? '').trim();
    const apps = await read(APPS);
    const before = apps[service];
    let box;
    if (typed) {
      if (!SECRET_RE.test(typed)) throw new ConnectError('invalid-argument', 'badSecret', 'The client secret is 8 to 200 characters with no spaces.');
      box = encryptPassword(typed, secret(), LABEL.app(service, clientId));
    } else if (before?.secret && before.clientId === clientId) box = before.secret;
    else throw new ConnectError('invalid-argument', 'secretNeeded', 'Enter the client secret too.');
    await db.runTransaction(async (tx) => {
      const ref = db.doc(APPS);
      const snap = await tx.get(ref);
      const cur = snap.exists ? snap.data() || {} : {};
      tx.set(ref, { ...cur, [service]: { clientId, secret: box, updatedAt: new Date(now()), by: auth.uid } });
    });
    await audit(auth.uid, `${service === 'google' ? 'Google' : 'Slack'} app credentials saved${typed ? '' : ' (same secret)'}`);
    return { ok: true, service, clientId };
  }

  // ---------- credentials for calendar.js and slack.js ----------

  const cache = { google: null, slack: null };
  async function googleAccessToken() {
    if (cache.google && now() < cache.google.until - 60e3) return cache.google.value;
    const c = (await read(CONN)).google;
    if (!c?.refresh) return null;
    const app = await appOf('google');
    if (!app) throw Object.assign(new Error('Google app credentials are missing'), { status: 401, reason: 'invalid_grant' });
    const refresh = decryptPassword(c.refresh, secret(), LABEL.googleRefresh);
    const r = await postForm(fetchImpl, GOOGLE.token, { client_id: app.clientId, client_secret: app.clientSecret, refresh_token: refresh, grant_type: 'refresh_token' });
    if (!r.ok || !r.json.access_token) {
      const reason = String(r.json.error || '');
      if (reason === 'invalid_grant' || r.status === 400 || r.status === 401) {
        try {
          await db.doc(CONN).set({ google: { ...c, problem: 'signin' } }, { merge: true });
        } catch {
          /* the mark is a hint for Settings only */
        }
      }
      throw Object.assign(new Error(`Google token refused: ${reason || r.status}`), { status: r.status === 400 ? 401 : r.status, reason: reason || undefined });
    }
    cache.google = { value: r.json.access_token, until: now() + (Number(r.json.expires_in) || 3600) * 1000 };
    return cache.google.value;
  }
  async function slackToken() {
    const c = (await read(CONN)).slack;
    if (!c?.token) return null;
    return decryptPassword(c.token, secret(), LABEL.slackToken);
  }

  // ---------- the test invite ----------

  async function testInvite(auth) {
    const a = await admin(auth);
    const to = String(auth?.token?.email || '').toLowerCase();
    if (!to) throw new ConnectError('failed-precondition', 'noEmail', 'Your account has no email address to invite.');
    if (!(await read(CONN)).google?.refresh) throw new ConnectError('failed-precondition', 'notConnected', 'Connect Google Calendar first.');
    const cal = httpCalendarClient({ getAccessToken: async () => (await googleAccessToken()) || '', fetchImpl });
    const hour = 3600e3;
    const startMs = Math.ceil((now() + 24 * hour) / hour) * hour;
    try {
      const ev = await cal.insertEvent({
        calendarId: 'primary',
        sendUpdates: 'all',
        event: {
          summary: 'AI Safety India: test invite',
          description: 'A test from admin Settings, Connected services. Nothing happens at this time; you can delete it.',
          start: { dateTime: new Date(startMs).toISOString(), timeZone: 'UTC' },
          end: { dateTime: new Date(startMs + 15 * 60e3).toISOString(), timeZone: 'UTC' },
          attendees: [{ email: to }],
          guestsCanModify: false,
          guestsCanInviteOthers: false,
          reminders: { useDefault: false, overrides: [] },
          conferenceData: { createRequest: { requestId: `aisin-test-${b64url(random(9))}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
        },
      });
      await audit(a.uid, 'Test invite sent from the connected Google Calendar');
      return { ok: true, to, meet: !!(ev?.hangoutLink || ev?.conferenceData?.entryPoints?.length) };
    } catch (e) {
      if (e?.status === 401 || e?.reason === 'invalid_grant') throw new ConnectError('failed-precondition', 'googleSignIn', 'Google did not accept the saved sign-in. Disconnect, then connect again.');
      logger.warn('connect test invite failed', { status: e?.status || 0, reason: String(e?.reason || '').slice(0, 40) });
      throw new ConnectError('unavailable', 'googleFailed', 'Google did not take the test invite. Try again in a few minutes.');
    }
  }

  return {
    urls,
    callback,
    credentials: { googleAccessToken, slackToken },
    callables: {
      connectionsStatus: (r) => status(r.auth),
      connectGoogleStart: (r) => start('google', r.auth),
      connectSlackStart: (r) => start('slack', r.auth),
      disconnectService: (r) => disconnect(r.auth, r.data || {}),
      sendTestInvite: (r) => testInvite(r.auth),
      saveAppCredentials: (r) => saveApp(r.auth, r.data || {}),
    },
  };
}
