// 2.13 Settings > Connected services (src/cohort/connect.js): Connect Google Calendar and Meet, Add to Slack,
// Disconnect, the test invite, the owner's App credentials, and the token order calendar.js and slack.js use.
// Offline: the test kit's in-memory Firestore and a fake fetch that plays Google and Slack. Nothing leaves the process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { memDb } from '../src/cohort/testkit/memdb.js';
import { createConnect, redirectUrls, returnUrl, pkceChallenge, idTokenEmail, STATE_TTL_MS, GOOGLE_SCOPES, SLACK_SCOPES } from '../src/cohort/connect.js';
import { createCohortWiring } from '../src/cohort/wire.js';
import { TEST_SITES, LIVE_SITE } from '../shared/sites.js';

const SITE = TEST_SITES[0];
const KEY = 'k'.repeat(40);
const T0 = Date.parse('2030-03-10T06:00:00Z');
const GID = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';
const SID = '1234567890.9876543210';
const REFRESH = '1//refresh-token-SECRET';
const ACCESS = 'ya29.access-SECRET';
const BOT = 'xoxb-bot-token-SECRET';
const SECRETS = [REFRESH, ACCESS, BOT, 'google-client-secret', 'slack-client-secret'];

const ADMIN = { uid: 'adm', token: { email_verified: true, admin: true, email: 'adm@example.org' } };
const OWNER = { uid: 'own', token: { email_verified: true, admin: true, email: 'own@example.org' } };
const OPERATOR = { uid: 'op', token: { email_verified: true, email: 'op@example.org' } };
const UNVERIFIED = { uid: 'adm', token: { email_verified: false, admin: true, email: 'adm@example.org' } };

const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`;

// Google and Slack as far as connect.js talks to them
function fakeNet({ googleScope = [...GOOGLE_SCOPES, 'openid', 'email'].join(' '), refresh = REFRESH, slackScope = SLACK_SCOPES.join(','), tokenStatus = 200 } = {}) {
  const calls = [];
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, init = {}) => {
    const body = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
    const call = { url: String(url), method: init.method, body: Object.fromEntries(body), headers: init.headers || {}, raw: init.body };
    calls.push(call);
    const u = String(url);
    if (u === 'https://oauth2.googleapis.com/token') {
      if (body.get('grant_type') === 'authorization_code') {
        if (body.get('code') !== 'good-code') return json(400, { error: 'invalid_grant' });
        return json(200, { access_token: ACCESS, expires_in: 3600, refresh_token: refresh || undefined, scope: googleScope, id_token: idToken('cohorts@example.org'), token_type: 'Bearer' });
      }
      if (body.get('grant_type') === 'refresh_token') {
        if (tokenStatus !== 200) return json(tokenStatus, { error: 'invalid_grant' });
        return json(200, { access_token: ACCESS, expires_in: 3600 });
      }
    }
    if (u === 'https://oauth2.googleapis.com/revoke') return json(200, {});
    if (u.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) return json(200, { id: 'ev1', hangoutLink: 'https://meet.google.com/abc' });
    if (u === 'https://slack.com/api/oauth.v2.access') {
      if (body.get('code') !== 'good-code') return json(200, { ok: false, error: 'invalid_code' });
      return json(200, { ok: true, access_token: BOT, token_type: 'bot', scope: slackScope, bot_user_id: 'UBOT', team: { id: 'T1', name: 'AISIN Cohorts' } });
    }
    if (u === 'https://slack.com/api/auth.revoke') return json(200, { ok: true, revoked: true });
    return json(404, { error: 'not faked' });
  };
  return { calls, fetchImpl };
}

function recorder() {
  const lines = [];
  const log = (lvl) => (...a) => lines.push(`${lvl} ${JSON.stringify(a)}`);
  return { lines, logger: { info: log('info'), warn: log('warn'), error: log('error') } };
}

function make({ seed = {}, net = fakeNet(), admins = new Set(['adm', 'own']) } = {}) {
  let t = T0;
  const db = memDb({ seed, now: () => t });
  const rec = recorder();
  const actor = async (a) => (a?.uid && a.token?.email_verified === true && a.token?.admin === true && admins.has(a.uid) ? { uid: a.uid, admin: true } : null);
  let n = 0;
  const c = createConnect({
    db, actor, key: () => KEY, site: SITE, fetchImpl: net.fetchImpl, now: () => t, logger: rec.logger,
    adminByUid: async (uid) => admins.has(uid),
    isOwner: async (a) => a?.uid === 'own' && a.token?.email_verified === true,
    random: (len) => Buffer.alloc(len, ++n),
  });
  return { db, c, net, rec, admins, tick: (ms) => (t += ms), call: (name, auth, data = {}) => c.callables[name]({ auth, data }) };
}

// a minimal Express response
function res() {
  const r = { code: 200, headers: {}, location: null };
  r.set = (k, v) => ((r.headers[k] = v), r);
  r.status = (c) => ((r.code = c), r);
  r.send = () => r;
  r.redirect = (c, u) => ((r.code = c), (r.location = u), r);
  return r;
}
const resultOf = (r) => new URL(r.location).searchParams.get('result');
const stateOf = (url) => new URL(url).searchParams.get('state');

async function withApps(h) {
  await h.call('saveAppCredentials', OWNER, { service: 'google', clientId: GID, clientSecret: 'google-client-secret' });
  await h.call('saveAppCredentials', OWNER, { service: 'slack', clientId: SID, clientSecret: 'slack-client-secret' });
}
async function connectGoogle(h) {
  const { url } = await h.call('connectGoogleStart', ADMIN);
  const r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  return r;
}
function noSecretsIn(h, extra = []) {
  const all = JSON.stringify(h.db.dump()) + h.rec.lines.join('\n') + extra.map((x) => JSON.stringify(x)).join('');
  for (const s of SECRETS) assert.ok(!all.includes(s), `a secret leaked: ${s.slice(0, 8)}`);
}

test('redirect addresses come from shared/sites.js, one pair per site', () => {
  assert.deepEqual(redirectUrls(SITE), { google: `${SITE.functionsOrigin}/connectGoogleCallback`, slack: `${SITE.functionsOrigin}/connectSlackCallback` });
  assert.equal(redirectUrls(LIVE_SITE).google, 'https://asia-south1-aisafetyindia-nov2026.cloudfunctions.net/connectGoogleCallback');
  assert.equal(returnUrl(SITE, 'slack', 'ok'), `${SITE.appOrigin}/admin-v2/settings?connect=slack&result=ok#c-slack`);
  assert.equal(returnUrl(SITE, 'evil', '<x>'), `${SITE.appOrigin}/admin-v2/settings?connect=google&result=error#c-calendar`);
  assert.throws(() => redirectUrls({ functionsOrigin: 'http://evil.example' }));
});

test('every callable refuses a non-admin, an operator and an unverified admin', async () => {
  const h = make();
  await withApps(h);
  for (const who of [null, OPERATOR, UNVERIFIED, { uid: 'x', token: { email_verified: true, admin: true } }]) {
    for (const n of ['connectionsStatus', 'connectGoogleStart', 'connectSlackStart', 'disconnectService', 'sendTestInvite']) {
      await assert.rejects(h.call(n, who, { service: 'google' }), (e) => e.code === 'permission-denied', `${n} ${who?.uid}`);
    }
  }
  assert.equal(h.db.paths('connectStates').length, 0);
});

test('App credentials: the owner only, encrypted, validated, secret kept when left blank', async () => {
  const h = make();
  await assert.rejects(h.call('saveAppCredentials', ADMIN, { service: 'google', clientId: GID, clientSecret: 'google-client-secret' }), (e) => e.reason === 'notOwner');
  await assert.rejects(h.call('saveAppCredentials', OWNER, { service: 'google', clientId: 'nope', clientSecret: 'google-client-secret' }), (e) => e.reason === 'badClientId');
  await assert.rejects(h.call('saveAppCredentials', OWNER, { service: 'slack', clientId: SID }), (e) => e.reason === 'secretNeeded');
  await assert.rejects(h.call('saveAppCredentials', OWNER, { service: 'mail', clientId: SID, clientSecret: 'x'.repeat(10) }), (e) => e.reason === 'badService');
  await withApps(h);
  const saved = h.db.data('private/connectApps');
  assert.equal(saved.google.clientId, GID);
  assert.equal(saved.google.secret.alg, 'aes-256-gcm');
  // blank secret, same client id: the saved box stays
  await h.call('saveAppCredentials', OWNER, { service: 'google', clientId: GID });
  assert.deepEqual(h.db.data('private/connectApps').google.secret, saved.google.secret);
  noSecretsIn(h);
  // the owner sees the client ids and the addresses; another admin only whether each is saved
  const o = await h.call('connectionsStatus', OWNER);
  assert.equal(o.apps.google.clientId, GID);
  assert.equal(o.redirects.slack, `${SITE.functionsOrigin}/connectSlackCallback`);
  const a = await h.call('connectionsStatus', ADMIN);
  assert.deepEqual(a.apps, { google: { saved: true }, slack: { saved: true } });
  assert.equal(a.redirects, undefined);
});

test('Connect needs the app credentials first', async () => {
  const h = make();
  await assert.rejects(h.call('connectGoogleStart', ADMIN), (e) => e.code === 'failed-precondition' && e.reason === 'appMissing');
  await assert.rejects(h.call('connectSlackStart', ADMIN), (e) => e.reason === 'appMissing');
});

test('Google: the start address carries PKCE S256, offline access, the two scopes and a bound state', async () => {
  const h = make();
  await withApps(h);
  const { url } = await h.call('connectGoogleStart', ADMIN);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = u.searchParams;
  assert.equal(q.get('client_id'), GID);
  assert.equal(q.get('redirect_uri'), `${SITE.functionsOrigin}/connectGoogleCallback`);
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('access_type'), 'offline');
  assert.equal(q.get('code_challenge_method'), 'S256');
  for (const s of GOOGLE_SCOPES) assert.ok(q.get('scope').split(' ').includes(s));
  const paths = h.db.paths('connectStates');
  assert.equal(paths.length, 1);
  const st = h.db.data(paths[0]);
  assert.equal(paths[0], `connectStates/${createHash('sha256').update(q.get('state')).digest('hex')}`);
  assert.equal(st.uid, 'adm');
  assert.equal(st.service, 'google');
  assert.equal(st.expiresAt.getTime() - st.createdAt.getTime(), STATE_TTL_MS);
  assert.equal(pkceChallenge(st.verifier), q.get('code_challenge'));
  // the raw state is not stored, only its hash
  assert.ok(!JSON.stringify(h.db.dump()).includes(q.get('state')));
  // a second start replaces the first
  await h.call('connectGoogleStart', ADMIN);
  assert.equal(h.db.paths('connectStates').length, 1);
});

test('Google: the callback exchanges the code with the verifier, stores the token encrypted, says ok', async () => {
  const h = make();
  await withApps(h);
  const r = await connectGoogle(h);
  assert.equal(r.code, 303);
  assert.equal(r.location, `${SITE.appOrigin}/admin-v2/settings?connect=google&result=ok#c-calendar`);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  const ex = h.net.calls.find((c) => c.body.grant_type === 'authorization_code');
  assert.equal(ex.body.redirect_uri, `${SITE.functionsOrigin}/connectGoogleCallback`);
  assert.equal(ex.body.client_secret, 'google-client-secret');
  assert.ok(ex.body.code_verifier.length >= 43);
  const conn = h.db.data('private/connections').google;
  assert.equal(conn.account, 'cohorts@example.org');
  assert.equal(conn.by, 'adm');
  assert.equal(conn.refresh.alg, 'aes-256-gcm');
  assert.equal(h.db.paths('connectStates').length, 0, 'the state is used up');
  const s = await h.call('connectionsStatus', ADMIN);
  assert.deepEqual({ c: s.google.connected, a: s.google.account }, { c: true, a: 'cohorts@example.org' });
  noSecretsIn(h, [s]);
  // the audit entry says who and what, never a token
  const audit = h.db.paths('auditLog').map((p) => h.db.data(p));
  assert.ok(audit.some((a) => a.note === 'Google Calendar connected as cohorts@example.org' && a.actor === 'adm'));
});

test('a forged, replayed, expired or cross-service state never reaches Google', async () => {
  const h = make();
  await withApps(h);
  const exchanges = () => h.net.calls.filter((c) => c.body.grant_type === 'authorization_code' || c.url.includes('oauth.v2.access')).length;
  // forged: a well formed state nobody made
  let r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: 'A'.repeat(43) } }, r);
  assert.equal(resultOf(r), 'state');
  // malformed
  r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: '../../x' } }, r);
  assert.equal(resultOf(r), 'state');
  // replayed: the first use works, the second finds nothing
  const { url } = await h.call('connectGoogleStart', ADMIN);
  r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'ok');
  r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'state');
  const used = exchanges();
  // expired: 10 minutes and a second later
  const late = await h.call('connectGoogleStart', ADMIN);
  h.tick(STATE_TTL_MS + 1000);
  r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(late.url) } }, r);
  assert.equal(resultOf(r), 'expired');
  // a Slack state at the Google callback
  const sl = await h.call('connectSlackStart', ADMIN);
  r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(sl.url) } }, r);
  assert.equal(resultOf(r), 'state');
  assert.equal(exchanges(), used, 'no exchange after the first');
  // only GET
  r = res();
  await h.c.callback('google', { method: 'POST', query: {} }, r);
  assert.equal(r.code, 405);
});

test('a state made by an admin who is no longer an admin is refused', async () => {
  const h = make();
  await withApps(h);
  const { url } = await h.call('connectGoogleStart', ADMIN);
  h.admins.delete('adm');
  const r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'denied');
  assert.equal(h.db.data('private/connections'), undefined);
});

test('Cancel at Google, a missing refresh token or a missing scope: nothing stored', async () => {
  let h = make();
  await withApps(h);
  let { url } = await h.call('connectGoogleStart', ADMIN);
  let r = res();
  await h.c.callback('google', { method: 'GET', query: { error: 'access_denied', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'cancelled');
  h = make({ net: fakeNet({ refresh: null }) });
  await withApps(h);
  r = await connectGoogle(h);
  assert.equal(resultOf(r), 'offline');
  h = make({ net: fakeNet({ googleScope: `${GOOGLE_SCOPES[0]} openid email` }) });
  await withApps(h);
  r = await connectGoogle(h);
  assert.equal(resultOf(r), 'scopes');
  assert.ok(h.net.calls.some((c) => c.url === 'https://oauth2.googleapis.com/revoke' && c.body.token === REFRESH), 'the half grant is revoked');
  assert.equal(h.db.data('private/connections'), undefined);
  noSecretsIn(h);
  // a bad code
  h = make();
  await withApps(h);
  ({ url } = await h.call('connectGoogleStart', ADMIN));
  r = res();
  await h.c.callback('google', { method: 'GET', query: { code: 'bad-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'refused');
});

test('Slack: Add to Slack, the workspace name, Disconnect revokes and deletes', async () => {
  const h = make();
  await withApps(h);
  const { url } = await h.call('connectSlackStart', ADMIN);
  const q = new URL(url).searchParams;
  assert.equal(new URL(url).origin + new URL(url).pathname, 'https://slack.com/oauth/v2/authorize');
  assert.deepEqual(q.get('scope').split(','), SLACK_SCOPES);
  assert.equal(q.get('redirect_uri'), `${SITE.functionsOrigin}/connectSlackCallback`);
  const r = res();
  await h.c.callback('slack', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(r.location, `${SITE.appOrigin}/admin-v2/settings?connect=slack&result=ok#c-slack`);
  const s = await h.call('connectionsStatus', ADMIN);
  assert.equal(s.slack.team, 'AISIN Cohorts');
  noSecretsIn(h, [s]);
  assert.equal(await h.c.credentials.slackToken(), BOT);
  const d = await h.call('disconnectService', ADMIN, { service: 'slack' });
  assert.deepEqual({ ok: d.ok, revoked: d.revoked }, { ok: true, revoked: true });
  const rv = h.net.calls.find((c) => c.url === 'https://slack.com/api/auth.revoke');
  assert.equal(rv.headers.Authorization, `Bearer ${BOT}`);
  assert.equal(h.db.data('private/connections').slack, undefined);
  assert.equal(await h.c.credentials.slackToken(), null);
  await assert.rejects(h.call('disconnectService', ADMIN, { service: 'x' }), (e) => e.reason === 'badService');
});

test('Slack: a missing scope is refused and the token revoked', async () => {
  const h = make({ net: fakeNet({ slackScope: 'groups:read' }) });
  await withApps(h);
  const { url } = await h.call('connectSlackStart', ADMIN);
  const r = res();
  await h.c.callback('slack', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'scopes');
  assert.ok(h.net.calls.some((c) => c.url === 'https://slack.com/api/auth.revoke'));
  assert.equal(h.db.data('private/connections'), undefined);
});

test('Google: access tokens from the stored refresh token, the test invite, Disconnect', async () => {
  const h = make();
  await withApps(h);
  await connectGoogle(h);
  assert.equal(await h.c.credentials.googleAccessToken(), ACCESS);
  const t = await h.call('sendTestInvite', ADMIN);
  assert.deepEqual(t, { ok: true, to: 'adm@example.org', meet: true });
  const ins = h.net.calls.find((c) => c.url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events'));
  const ev = JSON.parse(ins.raw);
  assert.deepEqual(ev.attendees, [{ email: 'adm@example.org' }]);
  assert.equal(ins.headers.Authorization, `Bearer ${ACCESS}`);
  assert.ok(ins.url.includes('sendUpdates=all'));
  const d = await h.call('disconnectService', ADMIN, { service: 'google' });
  assert.equal(d.revoked, true);
  assert.ok(h.net.calls.some((c) => c.url === 'https://oauth2.googleapis.com/revoke' && c.body.token === REFRESH));
  assert.equal(h.db.data('private/connections').google, undefined);
  assert.equal(await h.c.credentials.googleAccessToken(), null);
  await assert.rejects(h.call('sendTestInvite', ADMIN), (e) => e.reason === 'notConnected');
  noSecretsIn(h);
});

test('a refused refresh marks the connection for Settings and the test invite says so', async () => {
  const h = make({ net: fakeNet({ tokenStatus: 400 }) });
  await withApps(h);
  await connectGoogle(h);
  await assert.rejects(h.call('sendTestInvite', ADMIN), (e) => e.reason === 'googleSignIn');
  assert.equal((await h.call('connectionsStatus', ADMIN)).google.problem, 'signin');
});

test('without MAIL_KEY nothing is stored and the callback says nokey', async () => {
  const h = make();
  await withApps(h);
  const { url } = await h.call('connectGoogleStart', ADMIN);
  const db = h.db;
  const c2 = createConnect({ db, actor: async () => ({ admin: true, uid: 'adm' }), adminByUid: async () => true, key: () => '', site: SITE, fetchImpl: h.net.fetchImpl, now: () => T0, logger: recorder().logger });
  const r = res();
  await c2.callback('google', { method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'nokey');
  assert.equal(db.data('private/connections'), undefined);
});

test('idTokenEmail reads the email and ignores junk', () => {
  assert.equal(idTokenEmail(idToken('A@Example.org')), 'a@example.org');
  assert.equal(idTokenEmail('junk'), null);
  assert.equal(idTokenEmail(idToken('<script>@x')), null);
});

// ---------- the wiring: the stored connection first, the old secrets as the fallback ----------

function wiring({ seed = {}, secrets = {} } = {}) {
  const db = memDb({ seed: { 'settings/org': { homeZone: 'Asia/Kolkata' }, ...seed }, now: () => T0 });
  const auth = { getUser: async (uid) => ({ uid, email: `${uid}@example.org`, emailVerified: true, customClaims: uid === 'adm' ? { admin: true } : {} }), getUsers: async () => ({ users: [] }) };
  const isAdminCaller = async (a) => a?.token?.email_verified === true && a?.token?.admin === true;
  const net = fakeNet();
  const cw = createCohortWiring({
    db, auth, FieldValue, FieldPath, HttpsError, isAdminCaller, logger: recorder().logger, now: () => T0,
    secrets: { connectKey: () => KEY, connectSite: SITE, connectFetch: net.fetchImpl, connectOwner: async (a) => a?.uid === 'adm', ...secrets },
  });
  return { db, cw, net };
}

test('wire: the connect callables are admin only through the shared team check, as HttpsError', async () => {
  const { cw } = wiring();
  for (const n of ['connectionsStatus', 'connectGoogleStart', 'connectSlackStart', 'disconnectService', 'sendTestInvite', 'saveAppCredentials']) {
    const c = cw.callables[n];
    assert.ok(c, n);
    let err;
    try {
      await c.fn({ auth: OPERATOR, data: {} });
    } catch (e) {
      err = c.err(e);
    }
    assert.ok(err instanceof HttpsError && err.code === 'permission-denied', n);
  }
  assert.equal(typeof cw.http.connectGoogleCallback, 'function');
  assert.equal(typeof cw.http.connectSlackCallback, 'function');
});

test('wire: the callback re-checks the admin through auth and the team check', async () => {
  const { cw } = wiring();
  const a = { uid: 'adm', token: { email_verified: true, admin: true, email: 'adm@example.org' } };
  const call = (n, auth, data) => cw.callables[n].fn({ auth, data });
  await call('saveAppCredentials', a, { service: 'slack', clientId: SID, clientSecret: 'slack-client-secret' });
  const { url } = await call('connectSlackStart', a);
  const r = res();
  await cw.http.connectSlackCallback({ method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, r);
  assert.equal(resultOf(r), 'ok');
  assert.equal(await cw.tokens.slack(), BOT);
});

test('wire: with nothing connected, the old secrets are used; with a connection, it wins', async () => {
  const { cw } = wiring({ secrets: { slackToken: () => 'xoxb-legacy', googleRefresh: () => 'legacy-refresh', googleClient: () => JSON.stringify({ client_id: 'c', client_secret: 's' }) } });
  assert.equal(await cw.tokens.slack(), 'xoxb-legacy');
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push(String(init.body));
    return { ok: true, status: 200, json: async () => ({ access_token: 'legacy-access', expires_in: 3600 }) };
  };
  try {
    assert.equal(await cw.tokens.google(), 'legacy-access');
    assert.ok(seen[0].includes('refresh_token=legacy-refresh'));
  } finally {
    globalThis.fetch = real;
  }
  // a placeholder "-" or nothing at all is "not set"
  const none = wiring({ secrets: { slackToken: () => '-', googleRefresh: () => '', googleClient: () => '-' } });
  assert.equal(await none.cw.tokens.slack(), '');
  await assert.rejects(none.cw.tokens.google(), /not connected/);
  // connected: the stored bot token comes first
  const a = { uid: 'adm', token: { email_verified: true, admin: true, email: 'adm@example.org' } };
  await cw.callables.saveAppCredentials.fn({ auth: a, data: { service: 'slack', clientId: SID, clientSecret: 'slack-client-secret' } });
  const { url } = await cw.callables.connectSlackStart.fn({ auth: a, data: {} });
  await cw.http.connectSlackCallback({ method: 'GET', query: { code: 'good-code', state: stateOf(url) } }, res());
  assert.equal(await cw.tokens.slack(), BOT);
});
