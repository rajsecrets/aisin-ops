// ingestHits against the Firestore emulator. Emulator only, never the real project (see validate.emulator.test.js).
// Skipped when FIRESTORE_EMULATOR_HOST is not set, so plain `npm test` stays offline.
// The endpoint has no key (the web host holds no secrets), so these tests check its own guards.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

// A small stand-in for the Express request and response the function receives.
function call(handle, { method = 'POST', body, type = 'application/json', ip = '203.0.113.9', raw } = {}) {
  const headers = { 'content-type': type };
  const req = { method, body, ip, rawBody: raw || Buffer.from(JSON.stringify(body ?? null)), get: (h) => headers[h.toLowerCase()] };
  return new Promise((resolve, reject) => {
    const res = { code: 200, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; },
      json(j) { resolve({ status: this.code, body: j }); return this; } };
    Promise.resolve(handle(req, res)).catch(reject);
  });
}

describe('ingestHits (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, A, FieldValue, handle, MAX_KEYS;
  const NOW = new Date('2026-10-20T06:00:00Z');
  const hit = (o = {}) => ({ path: '/apply', ref: 'linkedin.com', utmSource: 'linkedin', utmCampaign: 'cohort2-launch', device: 'phone', count: 2, ...o });

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    await import('../index.js');
    const F = await import('firebase-admin/firestore');
    FieldValue = F.FieldValue;
    A = await import('../src/analytics.js');
    MAX_KEYS = A.MAX_KEYS;
    db = F.getFirestore();
    handle = (req, res) => A.handleIngest(req, res, { db, FieldValue, now: NOW });
  });

  beforeEach(async () => {
    A.resetRate();
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
  });

  const day = async (coll = 'analyticsDaily', id = '2026-10-20') => (await db.collection(coll).doc(id).get()).data();

  test('two batches add up in one day document, with dotted keys kept whole', async () => {
    assert.equal((await call(handle, { body: { ts: NOW.getTime(), hits: [hit()] } })).status, 200);
    const r = await call(handle, { body: { ts: NOW.getTime(), hits: [hit({ count: 3 }), hit({ path: '/', ref: 'google.com', device: 'desktop', count: 1 })] } });
    assert.equal(r.body.counted, 4);
    const d = await day();
    assert.equal(d.views, 6);
    assert.equal(d.arrivals, 6);
    assert.equal(d.batches, 2);
    assert.equal(d.accepted, 6);
    assert.deepEqual(d.byPath, { '/apply': 5, '/': 1 });
    assert.deepEqual(d.byRef, { 'linkedin.com': 5, 'google.com': 1 });
    assert.deepEqual(d.byDevice, { phone: 5, desktop: 1 });
    assert.deepEqual(d.byCampaign, { 'cohort2-launch': 6 });
    assert.equal(d.date, '2026-10-20');
    assert.ok(d.updatedAt && typeof d.updatedAt.toMillis === 'function');
  });

  test('test: true counts in analyticsTest, never in the real rollup', async () => {
    await call(handle, { body: { test: true, hits: [hit()] } });
    assert.equal(await day(), undefined);
    assert.equal((await day('analyticsTest')).views, 2);
  });

  test('no key needed, but GET, not JSON, a bad shape or a body over 64 KB: refused, nothing written', async () => {
    assert.equal((await call(handle, { method: 'GET' })).status, 405);
    assert.equal((await call(handle, { type: 'text/plain', body: { hits: [hit()] } })).status, 415);
    assert.equal((await call(handle, { body: { hits: 'x' } })).status, 400);
    assert.equal((await call(handle, { body: { hits: [hit()] }, raw: Buffer.alloc(A.MAX_BODY + 1) })).status, 413);
    assert.equal(await day(), undefined);
  });

  test('paths that are not site pages are counted as (other), never by name', async () => {
    await call(handle, { body: { hits: [hit({ path: '/wp-login.php', count: 4 }), hit({ path: '/events/cohort-2-info-session', count: 1 }), hit({ path: '/about.html', count: 1 })] } });
    assert.deepEqual((await day()).byPath, { '(other)': 4, '/events/cohort-2-info-session': 1, '/about.html': 1 });
  });

  test('one caller: at most MAX_BATCHES_PER_HOUR batches an hour; others still count', async () => {
    let last;
    for (let i = 0; i <= A.MAX_BATCHES_PER_HOUR; i++) last = await call(handle, { body: { hits: [] }, ip: '198.51.100.1' });
    assert.equal(last.status, 429);
    assert.equal((await call(handle, { body: { hits: [hit()] }, ip: '198.51.100.2' })).status, 200);
  });

  test('a daily ceiling on accepted hits', async () => {
    const small = (req, res) => A.handleIngest(req, res, { db, FieldValue, now: NOW, maxDay: 10 });
    assert.equal((await call(small, { body: { hits: [hit({ count: 8 })] } })).status, 200);
    const r = await call(small, { body: { hits: [hit({ count: 3 })] } });
    assert.equal(r.status, 429);
    assert.equal((await day()).views, 8);
  });

  test('each map keeps at most MAX_KEYS keys; the rest go to (other)', async () => {
    const many = Array.from({ length: MAX_KEYS + 20 }, (_, i) => hit({ path: `/p${i}`, count: 1 }));
    await call(handle, { body: { hits: many.slice(0, 200) } });
    await call(handle, { body: { hits: many.slice(200) } });
    const d = await day();
    assert.equal(Object.keys(d.byPath).length, MAX_KEYS);
    assert.equal(d.byPath['(other)'], 21);
    assert.equal(d.views, MAX_KEYS + 20);
  });
});
