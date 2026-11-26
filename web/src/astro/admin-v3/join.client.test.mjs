// The /join page's kept token (security round 5, R5-8): it lasts 30 minutes in this tab, then the page says the link
// does not work. node --test web/src/astro/admin-v3/join.client.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEEP_MS, makeKeep, startJoin } from './join.client.js';

const TOKEN = 'A'.repeat(43);
const memStore = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('R5-8: a kept token lasts 30 minutes, then it is dropped', () => {
  const store = memStore();
  const clock = { t: 1_000_000 };
  const keep = makeKeep(store, () => clock.t);
  keep.set(TOKEN);
  assert.equal(KEEP_MS, 30 * 60000);
  assert.deepEqual(JSON.parse(store.getItem('aisin.inviteToken')), { token: TOKEN, until: clock.t + KEEP_MS });
  clock.t += KEEP_MS - 1;
  assert.equal(keep.get(), TOKEN);
  clock.t += 1;
  assert.equal(keep.get(), '');
  assert.equal(store.getItem('aisin.inviteToken'), null, 'dropped from the tab');
});

test('R5-8: a kept value in any other shape is dropped (the old plain token, a far future until, junk)', () => {
  for (const v of [TOKEN, JSON.stringify({ token: TOKEN }), JSON.stringify({ token: TOKEN, until: 1_000_000 + 10 * KEEP_MS }), JSON.stringify({ token: 'x', until: 1_000_001 }), '{', 'null']) {
    const store = memStore();
    store.setItem('aisin.inviteToken', v);
    assert.equal(makeKeep(store, () => 1_000_000).get(), '', v);
    assert.equal(store.getItem('aisin.inviteToken'), null, v);
  }
});

test('R5-8: the page with a kept token older than 30 minutes says the link does not work and asks no server', async () => {
  const store = memStore();
  const t0 = 5_000_000;
  makeKeep(store, () => t0).set(TOKEN);
  const root = { innerHTML: '', querySelector: () => null, addEventListener() {} };
  let asked = 0;
  await startJoin(root, {
    esc: (s) => String(s ?? ''),
    doc: { getElementById: () => null },
    loc: { search: '', hash: '', hostname: 'app.aisafetyindia.org', pathname: '/join' },
    store,
    now: () => t0 + KEEP_MS + 1,
    api: async () => { asked += 1; return {}; },
  });
  assert.match(root.innerHTML, /This link does not work/);
  assert.equal(asked, 0);
  assert.equal(store.getItem('aisin.inviteToken'), null);
});

test('R5-8: a fresh kept token is still used for the sign in step', async () => {
  const store = memStore();
  const t0 = 5_000_000;
  makeKeep(store, () => t0).set(TOKEN);
  const root = { innerHTML: '', querySelector: () => null, addEventListener() {} };
  const peeked = [];
  await startJoin(root, {
    esc: (s) => String(s ?? ''),
    doc: { getElementById: () => null },
    loc: { search: '', hash: '', hostname: 'app.aisafetyindia.org', pathname: '/join' },
    store,
    now: () => t0 + 60000,
    api: async () => ({ user: null, peek: async (t) => { peeked.push(t); return { state: 'gone' }; } }),
  });
  assert.deepEqual(peeked, [TOKEN]);
});
