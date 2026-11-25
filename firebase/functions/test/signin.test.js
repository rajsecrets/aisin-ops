// app 0.1, security review F3 and F6: admins need a strong sign-in, owner-only changes a recent one, and every admin,
// account and Connect link goes to the team app (shared/sites.js appOrigin), never the public site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { strongSignIn, recentSignIn, RECENT_SIGN_IN_S } from '../src/signin.js';
import { mailOwner } from '../src/mailer.js';
import { teamActorOf } from '../src/cohort/wire.js';
import { ACCOUNT_URL, ADMIN_URL, APP, SITE, adminPage, siteLinks } from '../src/config.js';
import { returnUrl } from '../src/cohort/connect.js';
import { SITES, siteForHost } from '../shared/sites.js';

const NOW = Date.UTC(2026, 10, 9, 12);
const S = NOW / 1000;
const who = (provider, ageS = 0, extra = {}) => ({ uid: 'u1', token: { email: 'adityaraj.ceo@gmail.com', email_verified: true, firebase: { sign_in_provider: provider, ...extra }, auth_time: S - ageS } });

test('strongSignIn: Google, a second factor or a passkey; never a password alone', () => {
  assert.equal(strongSignIn(who('google.com')), true);
  assert.equal(strongSignIn(who('password', 0, { sign_in_second_factor: 'totp' })), true);
  assert.equal(strongSignIn({ ...who('password'), token: { ...who('password').token, passkey: true } }), true);
  for (const p of ['password', 'custom', 'anonymous', 'emailLink', '']) assert.equal(strongSignIn(who(p)), false, p);
  assert.equal(strongSignIn(null), false);
  assert.equal(strongSignIn({ uid: 'x', token: {} }), false);
});

test('recentSignIn: within 12 hours of auth_time, not in the future, not missing', () => {
  assert.equal(RECENT_SIGN_IN_S, 43200);
  assert.equal(recentSignIn(who('google.com', 60), NOW), true);
  assert.equal(recentSignIn(who('google.com', 43200), NOW), true);
  assert.equal(recentSignIn(who('google.com', 43201), NOW), false);
  assert.equal(recentSignIn(who('google.com', -3600), NOW), false);
  assert.equal(recentSignIn({ uid: 'u1', token: {} }, NOW), false);
  assert.equal(recentSignIn({ uid: 'u1', token: { auth_time: 'soon' } }, NOW), false);
});

test('the owner-only gate (mail settings, app credentials): strong and recent, the owner included', async () => {
  const db = { doc: () => ({ get: async () => ({ exists: false, get: () => undefined }) }) };
  assert.equal(await mailOwner(db, who('google.com', 60), NOW), true);
  assert.equal(await mailOwner(db, who('password', 60), NOW), false, 'password only');
  assert.equal(await mailOwner(db, who('google.com', 13 * 3600), NOW), false, 'signed in 13 hours ago');
  assert.equal(await mailOwner(db, { ...who('google.com', 60), token: { ...who('google.com', 60).token, email: 'boss@example.com' } }, NOW), false, 'not the owner');
});

test('teamActorOf: an admin with a password only is not an admin and, without operator powers, nobody', async () => {
  const db = { doc: () => ({ get: async () => ({ exists: false, data: () => null }) }) };
  const { isAdminCaller } = await import('../src/reminders.js');
  // the real isAdminCaller reads staff/ through firebase-admin; an admin claim answers before that
  const admin = (provider) => ({ uid: 'a1', token: { email: 'a@example.org', email_verified: true, admin: true, firebase: { sign_in_provider: provider }, auth_time: Math.floor(Date.now() / 1000) } });
  assert.deepEqual(await teamActorOf({ db, isAdminCaller }, admin('google.com'), 'cohort-2'), { uid: 'a1', admin: true, role: 'admin', powers: [] });
  assert.equal(await isAdminCaller(admin('password')).catch(() => false), false);
});

test('links: admin, account and Connect returns use the app origin, public pages the site', () => {
  assert.equal(APP, 'https://app.aisafetyindia.org');
  assert.equal(ADMIN_URL, `${APP}/admin-v2/today`);
  assert.equal(adminPage('inbox'), `${APP}/admin-v2/inbox`);
  assert.equal(ACCOUNT_URL, `${APP}/account`);
  const t = 'a https://aisafetyindia.org/account.html b https://aisafetyindia.org/admin-v2/today c https://aisafetyindia.org/events d https://aisafetyindia.org/application';
  assert.equal(siteLinks(t, 'https://test.aisafetyindia.org', 'https://apps-test.aisafetyindia.org'),
    'a https://apps-test.aisafetyindia.org/account.html b https://apps-test.aisafetyindia.org/admin-v2/today c https://test.aisafetyindia.org/events d https://test.aisafetyindia.org/application');
  for (const s of SITES) {
    assert.ok(returnUrl(s, 'google', 'ok').startsWith(`${s.appOrigin}/admin-v2/settings?`), s.id);
    assert.equal(siteForHost(new URL(s.appOrigin).hostname).project, s.project, 'a page on the app host talks to its own project');
  }
  assert.notEqual(APP, SITE);
});

const files = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? files(p) : /\.js$/.test(n) ? [p] : [];
});
test('no function builds an admin or account link from the public site address', () => {
  const src = join(import.meta.dirname, '..', 'src');
  for (const f of [join(import.meta.dirname, '..', 'index.js'), ...files(src)]) {
    const s = readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /(?:\$\{SITE\}|canonical\s*\}?\s*\+?\s*[`'"]?)\/(?:admin-v2|admin|account)/, f);
  }
});
