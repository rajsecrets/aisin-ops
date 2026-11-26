// Security round 5, R5-5 and R5-6 (docs/build/NIGHT-SECURITY.md): a page on a host that is not live gets the demo
// project, never the live one, unless the tab asks for ?live=1; and the live hosts are one list in shared/sites.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEMO_CONFIG, LIVE_HOSTS, LIVE_SITE, TEST_SITES, configFor, isLiveHost, makeSites, ROWS } from '../../shared/sites.js';
import { pickConfig } from '../../firebase/firebase-config.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const LIVE = LIVE_SITE.project;
const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('configFor: localhost, 127.0.0.1, an unknown host and no host get the demo project', () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]', 'LOCALHOST', 'preview-123.example.net', 'evil.example', 'aisafetyindia.org.evil.example', '', undefined, null]) {
    const c = configFor(h);
    assert.match(c.projectId, /^demo-/, String(h));
    assert.equal(c, DEMO_CONFIG, String(h));
    assert.notEqual(c.apiKey, LIVE_SITE.firebase.apiKey);
  }
  assert.equal(DEMO_CONFIG.projectId, 'demo-aisin');
  assert.ok(Object.isFrozen(DEMO_CONFIG));
});

test('configFor: the live hosts keep the live project, a test host its own', () => {
  for (const h of [...LIVE_SITE.hosts, 'app.aisafetyindia.org', 'apps.aisafetyindia.org', 'WWW.aisafetyindia.org.', `${LIVE}.web.app`, `${LIVE}.firebaseapp.com`])
    assert.equal(configFor(h).projectId, LIVE, h);
  for (const s of TEST_SITES) for (const h of [...s.hosts, s.appHost]) assert.equal(configFor(h).projectId, s.project, h);
});

test('configFor: only an explicit { live: true } gives an unknown host the live project', () => {
  assert.equal(configFor('localhost', { live: true }).projectId, LIVE);
  for (const v of [false, 1, '1', 'true', undefined, null]) assert.match(configFor('localhost', { live: v }).projectId, /^demo-/, String(v));
  // a test host keeps its own project even with the opt in
  assert.equal(configFor(TEST_SITES[0].host, { live: true }).projectId, TEST_SITES[0].project);
});

test('pickConfig: ?live=1 on localhost is the live project, kept for the tab, ended by ?live=0', () => {
  const store = memStore();
  let p = pickConfig({ hostname: 'localhost', search: '', store });
  assert.deepEqual([p.config.projectId, p.demo, p.liveAsked, p.emulator, p.live], ['demo-aisin', true, false, false, false]);
  p = pickConfig({ hostname: 'localhost', search: '?live=1', store });
  assert.deepEqual([p.config.projectId, p.demo, p.liveAsked], [LIVE, false, true]);
  p = pickConfig({ hostname: 'localhost', search: '?x=1', store });
  assert.equal(p.liveAsked, true, 'kept for the tab');
  p = pickConfig({ hostname: 'localhost', search: '?live=0', store });
  assert.deepEqual([p.config.projectId, p.liveAsked], ['demo-aisin', false]);
  assert.equal(pickConfig({ hostname: 'localhost', search: '?live=yes', store: memStore() }).liveAsked, false);
  // an unknown host may opt in too, and then shows the banner (firebase-auth.js)
  assert.equal(pickConfig({ hostname: 'preview.example.net', search: '?live=1' }).config.projectId, LIVE);
});

test('pickConfig: the emulators are the demo project, local only, and win over ?live=1', () => {
  let p = pickConfig({ hostname: '127.0.0.1', search: '?emulator=1&live=1', store: memStore() });
  assert.deepEqual([p.config.projectId, p.emulator, p.liveAsked], ['demo-aisin', true, false]);
  p = pickConfig({ hostname: 'preview.example.net', search: '?emulator=1', store: memStore() });
  assert.deepEqual([p.emulator, p.demo], [false, true], 'no emulator off this computer');
});

test('pickConfig: a live host ignores ?live, ?emulator and the kept choices', () => {
  const store = memStore();
  store.setItem('aisin-live', '1');
  store.setItem('aisin-emulator', '1');
  for (const h of LIVE_HOSTS) {
    const p = pickConfig({ hostname: h, search: '?live=1&emulator=1', store });
    assert.deepEqual([p.config.projectId, p.live, p.liveAsked, p.emulator, p.demo], [LIVE, true, false, false, false], h);
  }
});

test('R5-6: isLiveHost is one list from the rows, apps.aisafetyindia.org included', () => {
  for (const h of ['aisafetyindia.org', 'www.aisafetyindia.org', 'aisafetyindia.com', 'www.aisafetyindia.com', 'app.aisafetyindia.org', 'apps.aisafetyindia.org', 'APPS.aisafetyindia.org.', 'app.aisafetyindia.com'])
    assert.equal(isLiveHost(h), true, h);
  for (const h of ['localhost', '127.0.0.1', 'test.aisafetyindia.org', 'apps-test.aisafetyindia.org', 'evilaisafetyindia.org', 'aisafetyindia.org.evil.example', '', undefined])
    assert.equal(isLiveHost(h), false, String(h));
  assert.throws(() => makeSites(ROWS.map((r) => (r.live ? { ...r, appAliases: ['www.aisafetyindia.org'] } : r))), /app alias/);
  assert.throws(() => makeSites(ROWS.map((r) => (r.live ? { ...r, appAliases: ['Bad Host'] } : r))), /app alias/);
});

test('R5-6: no aisafetyindia host regex in the files that now read the one list', () => {
  const REGEX = /aisafetyindia\\\\?\.\(org\|com\)/;
  for (const f of ['firebase/firebase-auth.js', 'firebase/firebase-config.js', 'web/src/astro/member/signin.main.html', 'web/src/astro/member/signup.main.html', 'web/src/astro/member/data.ts'])
    assert.doesNotMatch(read(f), REGEX, f);
  for (const f of ['web/src/astro/member/signin.main.html', 'web/src/astro/member/signup.main.html'])
    assert.equal(read(f).split('/*IS_LIVE_HOST*/false').length, 2, `${f}: one marker for member/data.ts withLiveHosts`);
  assert.match(read('web/src/astro/member/data.ts'), /withLiveHosts\(raw\(signinMain\)\)[\s\S]*withLiveHosts\(raw\(signupMain\)\)/);
  assert.match(read('firebase/firebase-auth.js'), /export const LIVE_SITE = PICK\.live;/);
});

test('R5-5: firebase-auth.js refuses a demo config without the emulators before any SDK loads, and shows LIVE DATA on an opt in', () => {
  const src = read('firebase/firebase-auth.js');
  const refuse = src.indexOf('if (PICK.demo && !PICK.emulator)');
  assert.ok(refuse > 0, 'the refusal is there');
  assert.ok(refuse < src.indexOf('await Promise.all(['), 'it runs before the SDK import');
  assert.match(src.slice(refuse, refuse + 600), /throw new Error\(why\)/);
  assert.match(src, /LIVE DATA: this tab on/);
  assert.match(src, /if \(LIVE_OPT_IN\)/);
});
