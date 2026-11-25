// npm test   The uptime decisions (src/uptime.js step and alertMail), offline. The Firestore part is in
// uptime.emulator.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { step, alertMail, checkTarget } from '../src/uptime.js';
import { OWNER_EMAIL } from '../src/config.js';

const T = { id: 'live', label: 'aisafetyindia.org', url: 'https://aisafetyindia.org/healthz' };
const t0 = new Date('2026-10-20T08:35:00Z');                     // 14:05 IST
const at = (min) => new Date(t0.getTime() + min * 60000);
const ok = (lumaMinAgo = 10, now = t0) => ({ ok: true, status: 200, ms: 120, luma: { at: new Date(now.getTime() - lumaMinAgo * 60000), error: null } });
const bad = { ok: false, status: 502, ms: 300, error: '502 Bad Gateway from /healthz', luma: null };

function run(seq) {   // [[minute, result]] -> all events in order
  let s; const all = [];
  for (const [m, r] of seq) { const { next, events } = step(s, r, at(m), T); s = next; all.push(...events.map((e) => e.type)); }
  return { s, all };
}

test('one failed check is not an outage; two in a row are, once', () => {
  assert.deepEqual(run([[0, bad]]).all, []);
  assert.equal(run([[0, bad]]).s.up, true);
  assert.deepEqual(run([[0, bad], [5, ok(10, at(5))]]).all, []);
  const r = run([[0, bad], [5, bad], [10, bad], [15, bad]]);
  assert.deepEqual(r.all, ['down']);
  assert.equal(r.s.up, false);
  assert.equal(r.s.incidentId, 'site-live-202610200835');
});

test('a reminder every 6 hours while it lasts, then one back up email', () => {
  const seq = [[0, bad], [5, bad]];
  for (let m = 10; m <= 6 * 60 + 5; m += 5) seq.push([m, bad]);
  seq.push([6 * 60 + 10, ok(10, at(6 * 60 + 10))], [6 * 60 + 15, ok(10, at(6 * 60 + 15))]);
  const r = run(seq);
  assert.deepEqual(r.all, ['down', 'remind', 'up']);
  assert.equal(r.s.up, true);
  assert.equal(r.s.incidentId, null);
});

test('Luma older than 2 hours is stale: one email, then fresh again', () => {
  const r = run([[0, ok(30)], [5, ok(125, at(5))], [10, ok(130, at(10))], [15, ok(5, at(15))]]);
  assert.deepEqual(r.all, ['lumaStale', 'lumaFresh']);
  assert.equal(r.s.luma.stale, false);
  assert.equal(r.s.luma.incidentId, null);
});

test('no luma.at at all counts as stale', () => {
  assert.deepEqual(run([[0, { ok: true, status: 200, ms: 1, luma: { at: null } }]]).all, ['lumaStale']);
});

test('alert emails: fixed ids, the owner only, the facts from the mockup', () => {
  const { next, events } = step({ fails: 1, firstFailAt: t0 }, bad, at(5), T);
  const m = alertMail(events[0], T, next, at(5));
  assert.equal(m.id, 'uptime-site-live-202610200835-down');
  assert.equal(m.doc.to, OWNER_EMAIL);
  assert.equal(m.doc.template.name, 'uptime-site-down');
  assert.deepEqual(m.doc.template.data.facts.map((f) => f.label), ['Since', 'Checks', 'Error', 'Events feed']);
  assert.equal(m.doc.template.data.facts[0].value, 'Tuesday 20 October, 14:05 IST');
  assert.equal(m.doc.template.data.status_url, 'https://app.aisafetyindia.org/admin-v2/analytics');
  const up = step(next, ok(1, at(30)), at(30), T);
  const u = alertMail(up.events[0], T, up.next, at(30));
  assert.equal(u.id, 'uptime-site-live-202610200835-up');
  assert.equal(u.doc.template.name, 'uptime-back-up');
  assert.equal(u.doc.template.data.facts[0].value, '30 minutes');
  assert.equal(u.doc.template.data.facts[1].value, '14:05 to 14:35 IST, Tuesday 20 October');
});

test('checkTarget: 5xx and timeouts fail, 404 answers, healthz luma is read', async () => {
  const fake = (status, body) => async () => ({ status, statusText: 'X', text: async () => body });
  assert.equal((await checkTarget(T, { fetchImpl: fake(503, '') })).ok, false);
  const r = await checkTarget(T, { fetchImpl: fake(200, JSON.stringify({ ok: true, luma: { at: '2026-10-20T08:00:00Z' } })) });
  assert.equal(r.ok, true);
  assert.equal(r.luma.at.toISOString(), '2026-10-20T08:00:00.000Z');
  assert.equal((await checkTarget(T, { fetchImpl: fake(404, 'nope') })).ok, true);
  const slow = (url, { signal }) => new Promise((res, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const s = await checkTarget(T, { fetchImpl: slow, timeoutMs: 50 });
  assert.equal(s.ok, false);
  assert.match(s.error, /No answer/);
});
