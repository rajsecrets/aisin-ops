// Security review of the smooth portal (24 Nov 2026). The account paints a kept view early only for the person this tab
// signed in as; a refused read forgets the kept view; a different person signing in elsewhere leaves the page; the sign
// in page hops to the account at most once per tab. Runs the page code itself with stand-in browser storage.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';

const MEMBER = join(import.meta.dirname, '..', 'src', 'astro', 'member');
const read = (f) => readFileSync(join(MEMBER, f), 'utf8');
const store = (o = {}) => ({ getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, removeItem: (k) => { delete o[k]; }, o });
const SEEN = (uid, status) => JSON.stringify({ uid, at: Date.now(), data: { application: { status } } });

describe('the early state guess on the account pages', () => {
  for (const f of ['account.main.html', 'account-application.main.html', 'account-journey.main.html', 'account-settings.main.html']) {
    const boot = /<script>([\s\S]*?)<\/script>/.exec(read(f))[1];
    const run = (local, session) => {
      const html = { dataset: {} };
      const c = vm.createContext({ URLSearchParams, location: { search: '', hash: '', hostname: 'localhost', replace() {} }, document: { documentElement: html }, window: {}, localStorage: store(local), sessionStorage: store(session), JSON, Date });
      vm.runInContext(boot, c);
      return html.dataset.state;
    };
    test(`${f}: a kept view of someone else is never guessed from`, () => {
      assert.equal(run({ 'aisi:user': '{"name":"B"}', 'aisin:account:v1': SEEN('A', 'accepted') }, {}), 'loading', 'no tab proof');
      assert.equal(run({ 'aisi:user': '{"name":"B"}', 'aisin:account:v1': SEEN('A', 'accepted') }, { 'aisin:account:tab': 'B' }), 'loading', 'another uid');
    });
    test(`${f}: this tab's own person gets their state at once`, () => {
      assert.equal(run({ 'aisi:user': '{"name":"A"}', 'aisin:account:v1': SEEN('A', 'accepted') }, { 'aisin:account:tab': 'A' }), 'accepted');
    });
  }
});

describe('account.script.html', () => {
  const src = read('account.script.html');
  test('the device copy paints early only with this tab\'s proof (uid match)', () => {
    assert.match(src, /const tabUid = sessionStorage\.getItem\(TAB_UID\); if \(!tabUid \|\| !localStorage\.getItem\('aisi:user'\)\) return null;[^\n]*o\.uid === tabUid/);
    assert.match(src, /window\.__ACC_U = u; try \{ sessionStorage\.setItem\(TAB_UID, u\.uid\)/, 'the proof is set only after Firebase answers');
  });
  test('a refused read forgets the kept view and shows the fresh data', () => {
    assert.match(src, /if \(data\.failed && data\.failed\.denied\) \{ forgetSeen\(\); window\.__ACC_LAST = null;/);
  });
  test('sign out and a different person both leave the page', () => {
    assert.match(src, /if \(\(!x \|\| \(was && x\.uid !== was\)\) && !window\.__accLeaving\) toSignin\(\);/);
  });
  test('forgetting removes the tab proof too', () => {
    assert.match(src, /const forgetSeen = \(\) => \{ try \{ localStorage\.removeItem\(SEEN\); sessionStorage\.removeItem\(TAB_UID\);/);
  });
});

describe('firebase-account.js load()', () => {
  const src = readFileSync(join(import.meta.dirname, '..', '..', 'firebase', 'firebase-account.js'), 'utf8');
  test('reports a permission-denied read', () => assert.match(src, /denied: \[p, a\]\.some\(r => r\.status === 'rejected' && \/permission-denied\//));
});

describe('signin.main.html early hop', () => {
  const head = /<script>\s*(\(\(\) => \{ try \{ const q = new URLSearchParams\(location\.search\);[\s\S]*?\}\)\(\);)\s*<\/script>/.exec(read('signin.main.html'))[1];
  const run = (session) => {
    let went = '';
    const c = vm.createContext({ URLSearchParams, addEventListener() {}, location: { search: '', replace: (u) => { went = u; } }, document: { documentElement: { dataset: {} } }, localStorage: store({ 'aisi:user': '{"name":"A"}' }), sessionStorage: store(session) });
    vm.runInContext(head, c);
    return went;
  };
  test('hops once per tab, then lets Firebase decide (no loop on a stale note)', () => {
    const s = {};
    assert.equal(run(s), '/account');
    assert.equal(s['aisin-signin-hop'], '1');
    assert.equal(run(s), '', 'the second time in the same tab: no hop');
  });
});
