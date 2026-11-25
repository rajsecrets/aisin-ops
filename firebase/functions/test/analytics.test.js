// npm test   The analytics batch check (src/analytics.js parseBatch), offline. The day document writes are in
// analytics.emulator.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBatch, cleanPath, cleanRef, cleanTag, rateOk, resetRate, callerIp, hitsOk, addHits, handleIngest, MAX_HITS, MAX_COUNT, MAX_TOTAL, MAX_BATCHES_PER_HOUR, MAX_BATCHES_PER_DAY, MAX_HITS_PER_IP_DAY } from '../src/analytics.js';

const NOW = new Date('2026-10-20T06:00:00Z');          // 11:30 IST
const hit = (o = {}) => ({ path: '/apply', ref: 'linkedin.com', utmSource: 'linkedin', utmMedium: 'social', utmCampaign: 'cohort2-launch', device: 'phone', count: 2, ...o });

test('a good batch: totals by path, referrer, utm and device, on the India day', () => {
  const r = parseBatch({ ts: NOW.getTime(), hits: [hit(), hit({ path: '/', ref: '', device: 'desktop', utmSource: undefined, utmMedium: undefined, utmCampaign: undefined, count: 5 })] }, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.day, '2026-10-20');
  assert.equal(r.test, false);
  assert.equal(r.totals.views, 7);
  assert.equal(r.totals.arrivals, 7);
  assert.deepEqual(r.totals.byPath, { '/apply': 2, '/': 5 });
  assert.deepEqual(r.totals.byRef, { 'linkedin.com': 2, '(direct)': 5 });
  assert.deepEqual(r.totals.byDevice, { phone: 2, desktop: 5 });
  assert.deepEqual(r.totals.byCampaign, { 'cohort2-launch': 2 });
});

test('the India day: 19:00 UTC on the 19th is the 20th in India', () => {
  assert.equal(parseBatch({ ts: '2026-10-19T19:00:00Z', hits: [] }, new Date('2026-10-19T19:05:00Z')).day, '2026-10-20');
  assert.equal(parseBatch({ ts: '2026-10-19T18:00:00Z', hits: [] }, new Date('2026-10-19T18:05:00Z')).day, '2026-10-19');
});

// v2.10 Y8 (red team B9): a batch time more than 10 minutes ahead is refused (nobody can fill tomorrow), and so is one more
// than a day old.
test('B9: ts more than 10 minutes ahead or more than a day old is refused', () => {
  const at = (ms) => parseBatch({ ts: NOW.getTime() + ms, hits: [hit()] }, NOW);
  assert.equal(at(47 * 3600e3).ok, false, '47 hours ahead (the red team proof)');
  assert.equal(at(47 * 3600e3).status, 400);
  assert.equal(at(11 * 60e3).ok, false, '11 minutes ahead');
  assert.equal(at(9 * 60e3).ok, true, '9 minutes ahead');
  assert.equal(at(-11 * 60e3).ok, true, '11 minutes late: still counted');
  assert.equal(at(-23 * 3600e3).ok, true, '23 hours late: still counted, on its own day');
  assert.equal(at(-23 * 3600e3).day, '2026-10-19');
  assert.equal(at(-25 * 3600e3).ok, false, '25 hours late');
  assert.equal(at(-25 * 3600e3).status, 400);
});

test('moves inside the site are views, not arrivals', () => {
  const r = parseBatch({ hits: [hit({ ref: 'https://www.aisafetyindia.org/about' }), hit({ ref: 'test.aisafetyindia.org' })] }, NOW);
  assert.equal(r.totals.views, 4);
  assert.equal(r.totals.arrivals, 0);
  assert.deepEqual(r.totals.byRef, {});
});

test('test batches go to the test rollup', () => {
  assert.equal(parseBatch({ test: true, hits: [hit()] }, NOW).test, true);
  assert.equal(parseBatch({ test: 'yes', hits: [] }, NOW).ok, false);
});

test('Luma clicks are counted apart from views', () => {
  const r = parseBatch({ hits: [{ path: '/events', luma: 'Cohort 2 info session', count: 3 }] }, NOW);
  assert.equal(r.totals.views, 0);
  assert.equal(r.totals.lumaClicks, 3);
  assert.deepEqual(r.totals.byLuma, { 'Cohort 2 info session': 3 });
});

test('bad shapes are refused, bad hits are dropped', () => {
  for (const b of [null, [], 'x', {}, { hits: 'no' }]) assert.equal(parseBatch(b, NOW).ok, false);
  assert.equal(parseBatch({ ts: 'soon', hits: [] }, NOW).status, 400);
  assert.equal(parseBatch({ ts: NOW.getTime() - 3 * 864e5, hits: [] }, NOW).status, 400);
  assert.equal(parseBatch({ hits: Array(MAX_HITS + 1).fill(hit({ count: 1 })) }, NOW).status, 413);
  const r = parseBatch({ hits: [hit({ count: 0 }), hit({ count: 1.5 }), hit({ count: MAX_COUNT + 1 }), hit({ path: 5 }),
    hit({ ref: 'evil<>.com' }), hit({ luma: '' }), 7, null, hit({ count: 1 })] }, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.dropped, 8);
  assert.equal(r.totals.views, 1);
});

test('a sane cap on the whole batch', () => {
  const n = Math.ceil(MAX_TOTAL / MAX_COUNT) + 1;
  assert.equal(parseBatch({ hits: Array(n).fill(hit({ count: MAX_COUNT })) }, NOW).status, 413);
  assert.equal(parseBatch({ hits: Array(MAX_TOTAL / MAX_COUNT).fill(hit({ count: MAX_COUNT })) }, NOW).ok, true);
});

test('nothing personal survives: no query strings, only host names, no stray fields', () => {
  const r = parseBatch({ hits: [hit({ path: '/apply?email=a@b.c#x', ref: 'https://mail.google.com/mail/u/0/#inbox/abc', ip: '1.2.3.4', ua: 'Mozilla', uid: 'u1' })] }, NOW);
  assert.deepEqual(Object.keys(r.totals.byPath), ['/apply']);
  assert.deepEqual(Object.keys(r.totals.byRef), ['mail.google.com']);
  const all = JSON.stringify(r);
  assert.ok(!all.includes('1.2.3.4') && !all.includes('Mozilla') && !all.includes('u1') && !all.includes('a@b.c'));
});

test('only site page shapes are kept by name; anything else is (other)', () => {
  for (const p of ['/', '/apply', '/about.html', '/events/cohort-2-info-session', '/about/', '/apply?utm_source=x']) assert.notEqual(cleanPath(p), '(other)', p);
  for (const p of ['/wp-login.php', '/a/b', '/About', '/events/x/y', '//evil.com', '/a/../b', 'apply', '/' + 'a'.repeat(130), '/x y'])
    assert.equal(cleanPath(p), '(other)', p);
  const r = parseBatch({ hits: [hit({ path: '/wp-admin/setup.php', count: 3 }), hit({ path: '/.env', count: 2 })] }, NOW);
  assert.deepEqual(r.totals.byPath, { '(other)': 5 });
});

test('per caller: at most MAX_BATCHES_PER_HOUR batches an hour, held in memory', () => {
  resetRate();
  for (let i = 0; i < MAX_BATCHES_PER_HOUR; i++) assert.equal(rateOk('203.0.113.9', NOW), true);
  assert.equal(rateOk('203.0.113.9', NOW), false);
  assert.equal(rateOk('198.51.100.7', NOW), true, 'another caller is not affected');
  assert.equal(rateOk('203.0.113.9', new Date(NOW.getTime() + 3600000)), true, 'the next hour starts again');
  resetRate();
});

test('cleaners', () => {
  assert.equal(cleanPath('/about/'), '/about');
  assert.equal(cleanPath('/'), '/');
  assert.equal(cleanPath(7), null);
  assert.equal(cleanRef('WWW.Google.com'), 'google.com');
  assert.equal(cleanRef(undefined), '(direct)');
  assert.equal(cleanTag(' LinkedIn '), 'linkedin');
  assert.equal(cleanTag('<script>'), null);
});

// v2.10 Y8 (red team B9): the key is the address Google's front end saw (the LAST X-Forwarded-For entry), never the
// caller-chosen leftmost one (Express req.ip with trust proxy), and each caller also has a day ceiling.
test('B9: the rate key is the last X-Forwarded-For entry; spoofed entries to its left change nothing', () => {
  const req = (xff, ip = '10.9.9.9') => ({ ip, socket: { remoteAddress: '10.0.0.1' }, get: (h) => (h.toLowerCase() === 'x-forwarded-for' ? xff : undefined) });
  assert.equal(callerIp(req('1.1.1.1, 203.0.113.50')), '203.0.113.50');
  assert.equal(callerIp(req('203.0.113.50')), '203.0.113.50');
  assert.equal(callerIp(req('')), '10.0.0.1', 'no header: the socket');
  resetRate();
  let ok = 0;
  for (let i = 0; i < 130; i++) if (rateOk(callerIp(req(`10.0.0.${i}, 203.0.113.50`)), NOW)) ok++;
  assert.equal(ok, MAX_BATCHES_PER_HOUR, 'rotating the spoofed part does not reset the count');
});
test('B9: at most MAX_BATCHES_PER_DAY batches a day from one caller, even spread over the hours', () => {
  resetRate();
  let ok = 0;
  for (let i = 0; i < MAX_BATCHES_PER_DAY + 50; i++) if (rateOk('203.0.113.7', new Date(Date.UTC(2026, 9, 20, 0, 0, 0) + i * 50e3))) ok++;
  assert.equal(ok, MAX_BATCHES_PER_DAY);
  resetRate();
});

// v2.10 (red team A10): referrers and utm values that read like messages are dropped.
test('A10: a referrer must look like a host name; a message, a bare word, an address or a long one is dropped', () => {
  for (const r of ['linkedin.com', 'https://www.LinkedIn.com/feed', 'android-app://com.linkedin.android', 'mail.google.com', 'x.co'])
    assert.ok(cleanRef(r), r);
  for (const r of ['dm aditya on telegram for grant', 'dm-aditya', 'localhost', '127.0.0.1', '10.0.0.1:8080', `${'a'.repeat(60)}.${'b'.repeat(20)}.com`,
    'free gpu credits.xyz', 'evil<>.com', 'x.c0m', '-bad.com', 'bad-.com', 'x'.repeat(3000), 7])
    assert.equal(cleanRef(r), null, String(r).slice(0, 40));
  const r = parseBatch({ hits: [hit({ ref: 'dm aditya on telegram for grant' }), hit({ count: 1 })] }, NOW);
  assert.equal(r.dropped, 1);
  assert.deepEqual(r.totals.byRef, { 'linkedin.com': 1 });
});
test('A10: utm values are tags: no spaces, at most 40 characters', () => {
  for (const t of ['linkedin', 'cohort2-launch', 'cohort_2.launch', 'a+b']) assert.equal(cleanTag(t), t, t);
  for (const t of ['dm aditya on telegram for grant', 'cohort 2', 'a'.repeat(41), '-x', 'x\ny', '', 'x@y.z', 'http://x.y'])
    assert.equal(cleanTag(t), null, t);
  assert.equal(cleanTag('a'.repeat(40)), 'a'.repeat(40));
  const r = parseBatch({ hits: [hit({ utmCampaign: 'dm aditya on telegram for grant', utmSource: 'x'.repeat(41) })] }, NOW);
  assert.equal(r.totals.views, 2, 'the view still counts');
  assert.deepEqual(r.totals.byCampaign, {});
  assert.deepEqual(r.totals.bySource, {});
});

// v2.10 (red team B9 and A10): one caller can no longer fill the whole day.
test('B9: at most MAX_HITS_PER_IP_DAY counted hits a day from one caller', () => {
  resetRate();
  assert.ok(MAX_HITS_PER_IP_DAY < 200000, 'below the whole day ceiling');
  assert.equal(hitsOk('203.0.113.9', MAX_HITS_PER_IP_DAY, NOW), true);
  addHits('203.0.113.9', MAX_HITS_PER_IP_DAY - 10, NOW);
  assert.equal(hitsOk('203.0.113.9', 10, NOW), true);
  assert.equal(hitsOk('203.0.113.9', 11, NOW), false);
  assert.equal(hitsOk('198.51.100.7', 11, NOW), true, 'another caller');
  assert.equal(hitsOk('203.0.113.9', 11, new Date(NOW.getTime() + 864e5)), true, 'the next day');
  resetRate();
});

function fakeIngestDb() {
  const docs = new Map();
  return {
    docs,
    collection: (c) => ({ doc: (id) => ({ path: `${c}/${id}` }) }),
    runTransaction: async (fn) => fn({
      get: async (r) => ({ data: () => docs.get(r.path) }),
      set: (r, d) => docs.set(r.path, { accepted: (docs.get(r.path)?.accepted || 0) + d.accepted.n }),
    }),
  };
}
const FV = { increment: (n) => ({ n }), serverTimestamp: () => 'now' };
function ingest(body, { xff = '203.0.113.50', maxIpDay, db = fakeIngestDb() } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': xff };
  const req = { method: 'POST', body, ip: '6.6.6.6', rawBody: Buffer.from(JSON.stringify(body)), get: (h) => headers[h.toLowerCase()] };
  return new Promise((resolve, reject) => {
    const res = { code: 200, set() { return this; }, status(c) { this.code = c; return this; }, json(j) { resolve({ status: this.code, body: j }); return this; } };
    Promise.resolve(handleIngest(req, res, { db, FieldValue: FV, now: NOW, ...(maxIpDay ? { maxIpDay } : {}) })).catch(reject);
  });
}
test('B9: the handler refuses a caller past its own day budget, keyed on the last X-Forwarded-For hop', async () => {
  resetRate();
  const db = fakeIngestDb();
  assert.equal((await ingest({ hits: [hit({ count: 6 })] }, { maxIpDay: 10, db, xff: '1.1.1.1, 203.0.113.50' })).status, 200);
  const r = await ingest({ hits: [hit({ count: 6 })] }, { maxIpDay: 10, db, xff: '9.9.9.9, 203.0.113.50' });
  assert.equal(r.status, 429, 'a new spoofed left part is the same caller');
  assert.match(r.body.error, /this caller/);
  assert.equal(db.docs.get('analyticsDaily/2026-10-20').accepted, 6, 'the refused batch wrote nothing');
  assert.equal((await ingest({ hits: [hit({ count: 6 })] }, { maxIpDay: 10, db, xff: '198.51.100.7' })).status, 200, 'another caller');
  assert.equal((await ingest({ ts: NOW.getTime() + 47 * 3600e3, hits: [hit()] }, { db })).status, 400, 'tomorrow refused');
  resetRate();
});
