// Connect Google Calendar (firebase/functions/src/calendar/google.js): written and tested, not deployed, not connected.
// No network: Google is a fake fetch. node --test firebase/functions/test/calendar-google.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as G from '../src/calendar/google.js';

const KEY_A = Buffer.alloc(32, 7).toString('base64');
const KEY_B = Buffer.alloc(32, 9).toString('base64');
const T0 = Date.UTC(2026, 10, 25, 10);
const secrets = { clientId: '123456-abcdefghijkl.apps.googleusercontent.com', clientSecret: 'test-secret', redirectUri: 'https://apps.example.test/gcal/callback', stateKey: KEY_A, tokenKey: KEY_B };

function fakeGoogle(answers) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    const a = answers[url];
    const v = typeof a === 'function' ? a(init) : a;
    return { ok: (v?.status || 200) < 300, status: v?.status || 200, json: async () => v?.body ?? v };
  };
  return { fetchFn, calls };
}
const verifyIdToken = async (t) => {
  if (!/^tok-/.test(t)) throw new Error('bad token');
  return { uid: t.slice(4) };
};
const memStore = () => {
  const m = new Map();
  return { m, get: async (u) => m.get(u) || null, set: async (u, d) => void m.set(u, d), remove: async (u) => void m.delete(u) };
};

test('it is not connected: index.js exports nothing from the calendar source', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /calendar\/google/);
});

test('the sign-in address: offline, consent, PKCE S256, least scopes, a signed state', () => {
  const u = new URL(G.startUrl({ ...secrets, uid: 'u1', now: T0, bytes: Buffer.alloc(32, 1) }));
  assert.equal(u.origin + u.pathname, G.AUTH_URL);
  const q = u.searchParams;
  assert.equal(q.get('access_type'), 'offline');
  assert.equal(q.get('prompt'), 'consent');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('scope'), G.SCOPES.join(' '));
  assert.doesNotMatch(u.href, /test-secret/, 'the client secret never goes to the browser');
  const st = G.readState(q.get('state'), KEY_A, T0 + 1000);
  assert.equal(st.uid, 'u1');
  assert.equal(G.pkcePair(Buffer.alloc(32, 1)).challenge, q.get('code_challenge'));
  assert.throws(() => G.startUrl({ ...secrets, redirectUri: 'http://x', uid: 'u1', now: T0 }), /setup/);
});

test('S18: the state is sealed: the PKCE verifier and the uid are not readable in the address', () => {
  const s = G.signState({ uid: 'u1', verifier: 'my-verifier-123', at: T0, nonce: 'n1' }, KEY_A);
  for (const part of s.split('.')) assert.doesNotMatch(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1'), /my-verifier|u1/);
  assert.deepEqual(G.readState(s, KEY_A, T0), { uid: 'u1', verifier: 'my-verifier-123', nonceHash: G.nonceHash('n1'), at: T0 });
});

test('the state: a changed byte, another key, an old state or a bad uid is refused', () => {
  const s = G.signState({ uid: 'u1', verifier: 'v', at: T0 }, KEY_A);
  assert.throws(() => G.readState(`${s}x`, KEY_A, T0), /state/);
  assert.throws(() => G.readState(s, KEY_B, T0), /state/);
  assert.throws(() => G.readState(s, KEY_A, T0 + G.STATE_TTL_MS + 1), /expired/);
  assert.throws(() => G.signState({ uid: '../x', verifier: 'v', at: T0 }, KEY_A), /uid/);
  assert.throws(() => G.readState('', KEY_A, T0), /state/);
});

test('sealing: round trip, a new nonce each time, tampering and the wrong key fail', () => {
  const a = G.seal('1//refresh-token', KEY_B);
  const b = G.seal('1//refresh-token', KEY_B);
  assert.notEqual(a, b);
  assert.doesNotMatch(a, /refresh-token/);
  assert.equal(G.unseal(a, KEY_B), '1//refresh-token');
  assert.throws(() => G.unseal(a, KEY_A), /sealed/);
  const parts = a.split('.');
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
  assert.throws(() => G.unseal(parts.join('.'), KEY_B), /sealed/);
  assert.throws(() => G.seal('x', 'short'), /key/);
});

test('the callback: stores only the sealed refresh token; refuses a sign-in without offline access', async () => {
  const store = memStore();
  const ok = fakeGoogle({ [G.TOKEN_URL]: { access_token: 'at', refresh_token: 'rt-1', expires_in: 3599, scope: G.SCOPES.join(' ') } });
  const g = G.makeGcal({ store, secrets, fetchFn: ok.fetchFn, now: () => T0, verifyIdToken });
  const s0 = g.start('u1');
  const state = new URL(s0.url).searchParams.get('state');
  const r = await g.callback({ code: 'c', state, cookie: s0.cookie.split(';')[0], idToken: 'tok-u1' });
  assert.deepEqual(r, { ok: true, uid: 'u1' });
  const doc = store.m.get('u1');
  assert.equal(G.unseal(doc.sealed, KEY_B), 'rt-1');
  assert.equal(doc.twoWay, true);
  assert.doesNotMatch(JSON.stringify(doc), /rt-1|"at"\s*:\s*"at"/);
  const sent = new URLSearchParams(ok.calls[0].init.body);
  assert.equal(sent.get('grant_type'), 'authorization_code');
  assert.ok(sent.get('code_verifier'));

  const noRefresh = fakeGoogle({ [G.TOKEN_URL]: { access_token: 'at', scope: G.SCOPES.join(' ') } });
  const g2 = G.makeGcal({ store: memStore(), secrets, fetchFn: noRefresh.fetchFn, now: () => T0, verifyIdToken });
  assert.deepEqual(await g2.callback({ code: 'c', state, cookie: s0.cookie, idToken: 'tok-u1' }), { ok: false, word: 'offline' });
  assert.deepEqual(await g2.callback({ error: 'access_denied' }), { ok: false, word: 'cancelled' });
  assert.deepEqual(await g2.callback({ code: 'c', state: 'forged.sig' }), { ok: false, word: 'state' });
});

test('S17: the callback is bound to the browser and the person that started it; a mismatch stores nothing', async () => {
  const store = memStore();
  const google = fakeGoogle({ [G.TOKEN_URL]: { access_token: 'at', refresh_token: 'rt-B', scope: G.SCOPES.join(' ') } });
  const g = G.makeGcal({ store, secrets, fetchFn: google.fetchFn, now: () => T0, verifyIdToken });
  const a = g.start('uA');
  assert.match(a.cookie, /^__Host-gcal_n=[\w-]{43}; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const state = new URL(a.url).searchParams.get('state');
  const other = g.start('uA').cookie.split(';')[0];
  // A sends the Google address to B: B's browser has no nonce of A's, or B's own; B's ID token names B
  for (const [why, cookie, idToken, word] of [
    ['no cookie', '', 'tok-uA', 'browser'],
    ['another browser\'s nonce', other, 'tok-uA', 'browser'],
    ['B signed in', a.cookie, 'tok-uB', 'signin'],
    ['no ID token', a.cookie, '', 'signin'],
    ['a forged ID token', a.cookie, 'forged', 'signin'],
  ]) assert.deepEqual(await g.callback({ code: 'c', state, cookie, idToken }), { ok: false, word }, why);
  assert.equal(store.m.size, 0, 'nothing stored');
  assert.equal(google.calls.length, 0, 'the code never reached Google');
  const noVerifier = G.makeGcal({ store, secrets, fetchFn: google.fetchFn, now: () => T0 });
  assert.deepEqual(await noVerifier.callback({ code: 'c', state, cookie: a.cookie, idToken: 'tok-uA' }), { ok: false, word: 'signin' });
  assert.deepEqual(await g.callback({ code: 'c', state, cookie: `x=1; ${a.cookie.split(';')[0]}`, idToken: 'tok-uA' }), { ok: true, uid: 'uA' });
});

test('free and busy: blocks only, merged and clipped to the range, never titles', async () => {
  const store = memStore();
  await store.set('u1', { sealed: G.seal('rt', KEY_B), twoWay: false, at: T0 });
  const h = (n) => new Date(T0 + n * 36e5).toISOString();
  const google = fakeGoogle({
    [G.TOKEN_URL]: { access_token: 'fresh' },
    [G.FREEBUSY_URL]: { calendars: { primary: { busy: [{ start: h(1), end: h(2) }, { start: h(1.5), end: h(3) }] }, work: { busy: [{ start: h(-1), end: h(0.5) }, { start: h(5), end: h(6), summary: 'Secret meeting' }] } } },
  });
  const g = G.makeGcal({ store, secrets, fetchFn: google.fetchFn, now: () => T0 });
  const r = await g.busy('u1', T0, T0 + 24 * 36e5);
  assert.equal(r.connected, true);
  assert.deepEqual(r.busy, [{ start: T0, end: T0 + 0.5 * 36e5 }, { start: T0 + 36e5, end: T0 + 3 * 36e5 }, { start: T0 + 5 * 36e5, end: T0 + 6 * 36e5 }]);
  assert.doesNotMatch(JSON.stringify(r), /Secret/);
  assert.equal(google.calls[1].init.headers.authorization, 'Bearer fresh');
  assert.deepEqual(await g.busy('nobody', T0, T0 + 1), { connected: false, busy: [] });
  await assert.rejects(g.busy('u1', T0, T0 + 90 * 864e5), /range/);
});

test('disconnect revokes at Google and deletes the stored token, even when Google fails', async () => {
  const store = memStore();
  await store.set('u1', { sealed: G.seal('rt', KEY_B) });
  const google = fakeGoogle({ [G.REVOKE_URL]: { status: 500, body: {} } });
  const g = G.makeGcal({ store, secrets, fetchFn: google.fetchFn, now: () => T0 });
  assert.deepEqual(await g.disconnect('u1'), { ok: true });
  assert.equal(store.m.has('u1'), false);
  assert.equal(new URLSearchParams(google.calls[0].init.body).get('token'), 'rt');
});
