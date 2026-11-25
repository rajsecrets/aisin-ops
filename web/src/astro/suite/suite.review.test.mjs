// Review mode (?mock=1, as, state) is allowed on this computer and on the exact test hosts of shared/sites.js, and
// nowhere else; sign out clears what a signed-in person left in the browser. Run: node --test web/src/astro/suite/suite.review.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TABLE } from '../../../../shared/sites.js';
import { mockAllowed } from '../forms/ui.js';
import { plainDocError } from '../docs/docs.plain.js';
import { REVIEW_WORDS, TEST_HOSTS, reviewAllowed, testHostsOf } from './review.js';
import { frameReview, keptPrefixes, reviewAllowed as ruleText, wipeKept } from './suite.frame.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

const ALLOWED = ['localhost', 'LOCALHOST', 'localhost.', '127.0.0.1', '[::1]', 'admin.localhost', 'a.b.localhost', 'localhost:4321', '127.0.0.1:8784', '[::1]:4321', 'test.aisafetyindia.org', 'apps-test.aisafetyindia.org', 'Test.AISafetyIndia.org.'];
const LIVE = [
  'aisafetyindia-nov2026.web.app', 'aisafetyindia-nov2026.firebaseapp.com', 'apps.aisafetyindia.org', 'app.aisafetyindia.org', 'evil.aisafetyindia.org',
  'www.aisafetyindia.org', 'aisafetyindia.org', 'aisafetyindia.com', 'www.aisafetyindia.com', 'aisafetyindia-web.web.app', 'evil.example.com',
  'localhost.evil.com', 'evil.com.localhost.evil.com', 'notlocalhost', 'xlocalhost', '127.0.0.1.evil.com', '127.0.0.2', '[::2]', 'test.aisafetyindia.org.evil.com',
  'evil-test.aisafetyindia.org', '', undefined, null,
];

test('the test hosts are read from shared/sites.js: every row that is not live, and never the live row', () => {
  assert.ok(TEST_HOSTS.includes('test.aisafetyindia.org'));
  for (const s of TABLE.SITES.filter((x) => x.live)) for (const h of [...s.hosts, s.appHost]) assert.ok(!TEST_HOSTS.includes(h), h);
  for (const s of TABLE.TEST_SITES) for (const h of [...s.hosts, s.appHost]) assert.ok(TEST_HOSTS.includes(h), h);
});

test('review mode is allowed here and on the test hosts', () => {
  for (const h of ALLOWED) assert.equal(reviewAllowed(h), true, String(h));
});

test('every other host is live, known or not: the default is live', () => {
  for (const h of LIVE) assert.equal(reviewAllowed(h), false, String(h));
});

test('a table of another domain: its test hosts allow review, its live hosts and unknown hosts do not', () => {
  const t = { TEST_SITES: [{ hosts: ['stage.example.in'], appHost: 'apps-stage.example.in' }] };
  assert.equal(mockAllowed('stage.example.in', t), true);
  assert.equal(mockAllowed('apps-stage.example.in', t), true);
  assert.equal(mockAllowed('www.example.in', t), false);
  assert.equal(mockAllowed('test.aisafetyindia.org', t), false);
  assert.equal(mockAllowed('localhost', t), true);
  assert.deepEqual(testHostsOf(t), ['stage.example.in', 'apps-stage.example.in']);
});

test('frameReview: mock is on only where review is allowed', () => {
  for (const h of ALLOWED) {
    const r = frameReview('?mock=1&cohort=c1', h, TEST_HOSTS);
    assert.equal(r.mock, true, String(h));
    assert.equal(r.live, false);
  }
  for (const h of LIVE) {
    const r = frameReview('?mock=1&cohort=c1&as=admin&state=x', h, TEST_HOSTS);
    assert.equal(r.mock, false, String(h));
    assert.equal(r.live, true);
    assert.equal(r.as, null);
    assert.equal(r.state, null);
    assert.equal(r.cohort, 'c1'); // a real choice, not a review word
  }
  // without a test host list, only this computer is allowed
  assert.equal(frameReview('?mock=1', 'test.aisafetyindia.org').mock, false);
  assert.equal(frameReview('?mock=1', 'localhost').mock, true);
});

test('the pages use the one rule, and no page of ours keeps the old list of live hosts', () => {
  const OLD = /aisafetyindia\\\.\(org\|com\)/;
  const common = read('../docs/docs.client.common.js');
  assert.match(common, /MOCK = reviewAllowed\(location\.hostname\) && q\.get\('mock'\) === '1'/);
  assert.doesNotMatch(common, OLD);
  assert.match(read('../forms/ui.js'), /mockAllowed = \(host, table = TABLE\) => reviewAllowed\(host, testHostsOf\(table\)\)/);
  assert.doesNotMatch(read('../forms/ui.js'), /live !== true/);
  assert.doesNotMatch(read('./suite.frame.js'), OLD);
  const layout = read('../layouts/AdminApple.astro');
  assert.doesNotMatch(layout, OLD);
  assert.match(layout, /frameReview\(location\.search, location\.hostname, \$\{JSON\.stringify\(TEST_HOSTS\)\}\)/);
  const team = read('../admin-v3/team.client.js');
  assert.match(team, /if \(!reviewAllowed\(location\.hostname\)\) for/);
  assert.doesNotMatch(team, /LIVE_HOST/);
});

test('the Admin frame cuts every review word out of the address before anything reads it, on a host that does not allow review', () => {
  const layout = read('../layouts/AdminApple.astro');
  assert.match(layout, /const reviewCut = /);
  assert.match(layout, /const early = reviewCut \+ /);
  for (const w of ['mock', 'as', 'state', 'cohortstatus']) assert.ok(REVIEW_WORDS.includes(w), w);
  assert.ok(!REVIEW_WORDS.includes('cohort')); // the cohort is a real choice
  // run the cut as the browser would, from the function's own text
  const run = (host, search) => {
    const loc = { hostname: host, pathname: '/admin-v3/today', search, hash: '#x' };
    let url = null;
    const attrs = {};
    const sandbox = {
      location: loc, URLSearchParams, history: { state: null, replaceState: (_s, _t, u) => { url = u; } },
      document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
    };
    const text = ruleText.toString() + `\n(function(){ try { var d = document.documentElement; if (reviewAllowed(location.hostname, ${JSON.stringify(TEST_HOSTS)})) { d.setAttribute('data-review','1'); return; } var q = new URLSearchParams(location.search), cut = false; ${JSON.stringify(REVIEW_WORDS)}.forEach(function (k) { if (q.has(k)) { q.delete(k); cut = true; } }); if (cut) { var s = q.toString(); history.replaceState(history.state, '', location.pathname + (s ? '?' + s : '') + location.hash); } } catch (e) {} })();`;
    new Function(...Object.keys(sandbox), text)(...Object.values(sandbox));
    return { url, attrs };
  };
  assert.equal(run('aisafetyindia-nov2026.web.app', '?mock=1&as=owner&state=gate&cohort=c1').url, '/admin-v3/today?cohort=c1#x');
  assert.equal(run('apps.aisafetyindia.org', '?mock=1').url, '/admin-v3/today#x');
  assert.equal(run('evil.aisafetyindia.org', '?cohortstatus=Closed&grid=1').url, '/admin-v3/today#x');
  assert.equal(run('localhost', '?mock=1&as=owner').url, null);
  assert.equal(run('localhost', '?mock=1').attrs['data-review'], '1');
  assert.equal(run('test.aisafetyindia.org', '?mock=1').url, null);
});

// ---------- sign out ----------

const fakeStorage = (init) => {
  const m = new Map(Object.entries(init));
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => m.delete(k), keys: () => [...m.keys()] };
};

test('sign out removes every kept key, in both storages, and leaves other keys', () => {
  const mk = () => fakeStorage({
    'aisi:v3:menu:today': '<a>', 'aisi:v3:menu:suite:mock': '<a>',
    'aisin.docs.pending:d1:main:u': 'x', 'aisin.docs.pending:d2:row:': 'x',
    'aisin.forms.answer.v1.f1': 'x', 'aisin.forms.draft.v1.f2': 'x', 'aisin.joinToken': 't',
    'aisi:v3:side': 'folded', 'aisin.docs.other': 'keep', theme: 'light',
  });
  for (const st of [mk(), mk()]) {
    assert.equal(wipeKept(st), 7);
    assert.deepEqual(st.keys().sort(), ['aisi:v3:side', 'aisin.docs.other', 'theme']);
  }
  assert.equal(keptPrefixes().length, 5);
});

test('a blocked or missing storage never throws', () => {
  assert.equal(wipeKept(null), 0);
  assert.equal(wipeKept({ get length() { throw new Error('blocked'); } }), 0);
});

test('the frame wipes on v2:signout, in both storages, and says nothing', () => {
  const layout = read('../layouts/AdminApple.astro');
  const at = layout.indexOf("document.addEventListener('v2:signout'");
  assert.ok(at > 0);
  const body = layout.slice(at, layout.indexOf('});', at));
  assert.match(body, /wipeKept\(window\[st\]\)/);
  assert.match(body, /'localStorage', 'sessionStorage'/);
  assert.doesNotMatch(body, /alert|toast|confirm|textContent/);
  assert.match(layout, /\$\{wipeKept\.toString\(\)\}/); // the pages without the suite frame get the function too
});

// ---------- plain words by error code ----------

test('Docs: a failed call shows plain words by code, never the server text', () => {
  for (const code of ['internal', 'unknown', 'functions/internal', '', undefined]) assert.equal(plainDocError(code), 'Something went wrong. Try again.');
  assert.equal(plainDocError('functions/permission-denied'), 'You do not have access to this.');
  assert.equal(plainDocError('unavailable'), 'No connection. Try again in a moment.');
  assert.equal(plainDocError('resource-exhausted'), 'Too many tries from here just now. Wait a few minutes and try again.');
  assert.equal(plainDocError('internal', 'Could not make the docs. Try again.'), 'Could not make the docs. Try again.');
  const log = read('../docs/firestore-log.js');
  assert.match(log, /new Error\(plainDocError\(code\)\)/);
  assert.doesNotMatch(log, /e\?\.message/);
  const sheet = read('../docs/docs.sheet.client.js');
  assert.doesNotMatch(sheet, /err\.message/);
  assert.equal((sheet.match(/plainDocError\(err\?\.code/g) || []).length, 2);
});

test('Team: plainMsg is plain() of admin-v3/plain.js', () => {
  const team = read('../admin-v3/team.client.js');
  assert.match(team, /import \{ gateHtml, needPower, plain \} from '\.\/plain\.js'/);
  assert.match(team, /const plainMsg = \(m, fb\) => plain\(m, fb\);/);
});

test('no em or en dash in the new files', () => {
  const DASH = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
  for (const f of ['./review.js', './suite.review.test.mjs', '../docs/docs.plain.js']) assert.doesNotMatch(read(f), DASH, f);
});
