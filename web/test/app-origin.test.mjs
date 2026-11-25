// shared/sites.js appOrigin (app 0.1, security review F6 and F15): every site row names its team app, an https origin
// on its own host; a test row's app is never the live one, and a page on the app host talks to its own project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_ORIGINS, LIVE_SITE, LOCAL_APP_ORIGINS, ROWS, SITES, TEST_SITES, appOriginForProject, configFor, makeSites, siteForHost } from '../../shared/sites.js';

test('the two rows: app for live (aisafetyindia-nov2026), apps-test for the unused test row', () => {
  assert.equal(LIVE_SITE.appOrigin, 'https://app.aisafetyindia.org');
  assert.equal(LIVE_SITE.project, 'aisafetyindia-nov2026');
  assert.equal(LIVE_SITE.firebase.authDomain, 'aisafetyindia-nov2026.firebaseapp.com');
  assert.equal(LIVE_SITE.canonical, 'https://www.aisafetyindia.org');
  assert.deepEqual(LIVE_SITE.redirects, ['aisafetyindia.org']);
  assert.ok(LIVE_SITE.hosts.includes('www.aisafetyindia.org'));
  assert.deepEqual(TEST_SITES.map((s) => s.project), ['aisafetyindia-web']);
  assert.deepEqual(
    TEST_SITES.map((s) => s.appOrigin),
    ['https://apps-test.aisafetyindia.org'],
  );
  assert.deepEqual(
    APP_ORIGINS,
    SITES.map((s) => s.appOrigin),
  );
  for (const s of SITES) assert.notEqual(s.appOrigin, s.canonical);
});

test('a page on an app host uses the Firebase project of its row', () => {
  assert.equal(configFor('apps-test.aisafetyindia.org').projectId, 'aisafetyindia-web');
  assert.equal(configFor('app.aisafetyindia.org').projectId, 'aisafetyindia-nov2026');
  assert.equal(siteForHost('app.aisafetyindia.org').id, 'live');
  assert.equal(siteForHost('APPS-TEST.aisafetyindia.org.').id, 'test');
});

test('the app origin of a project: its row, the local app for the emulators, else nothing', () => {
  assert.equal(appOriginForProject('aisafetyindia-nov2026'), 'https://app.aisafetyindia.org');
  assert.equal(appOriginForProject('aisafetyindia-web'), 'https://apps-test.aisafetyindia.org');
  assert.equal(appOriginForProject('demo-aisin'), LOCAL_APP_ORIGINS[0]);
  assert.equal(appOriginForProject('someone-else'), null);
  assert.deepEqual(LOCAL_APP_ORIGINS, ['http://localhost:4321', 'http://127.0.0.1:4321']);
});

test('makeSites refuses a bad appOrigin', () => {
  const rows = (patch) => ROWS.map((r) => (r.id === 'test' ? { ...r, ...patch } : r));
  const bad = [
    undefined,
    '',
    'http://apps-test.aisafetyindia.org',
    'https://apps-test.aisafetyindia.org/',
    'https://apps-test.aisafetyindia.org/x',
    'https://apps-test.aisafetyindia.org:8443',
    'javascript:alert(1)',
  ];
  for (const appOrigin of bad) assert.throws(() => makeSites(rows({ appOrigin })), /appOrigin/, String(appOrigin));
  assert.throws(() => makeSites(rows({ appOrigin: 'https://app.aisafetyindia.org' })), /also the app of/);
  assert.throws(() => makeSites(rows({ appOrigin: 'https://aisafetyindia.org' })), /is a site host/);
  assert.doesNotThrow(() => makeSites(rows({ appOrigin: 'https://apps-staging.aisafetyindia.org' })));
});
