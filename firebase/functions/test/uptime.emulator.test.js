// The uptime run against the Firestore emulator, with a fake /healthz. Emulator only, never the real project.
// Skipped when FIRESTORE_EMULATOR_HOST is not set, so plain `npm test` stays offline.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

describe('uptimeCheck (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, runUptime, FieldValue, Timestamp, OWNER_EMAIL;
  const T = [{ id: 'live', label: 'aisafetyindia.org', url: 'https://aisafetyindia.org/healthz' }];
  const t0 = new Date('2026-10-20T08:35:00Z');
  const at = (min) => new Date(t0.getTime() + min * 60000);
  const quiet = { warn() {}, info() {} };
  // healthz that answers with a given status, and a Luma refresh lumaMin minutes before `now`
  const healthz = (status, now, lumaMin = 10) => async () => ({ status, statusText: status >= 500 ? 'Bad Gateway' : 'OK',
    text: async () => JSON.stringify({ ok: status < 500, luma: { at: new Date(now.getTime() - lumaMin * 60000).toISOString(), error: null } }) });
  const run = (min, status, lumaMin) => runUptime({ db, FieldValue, Timestamp, now: at(min), targets: T, fetchImpl: healthz(status, at(min), lumaMin), logger: quiet });
  const mail = async () => (await db.collection('mail').get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    await import('../index.js');
    ({ runUptime } = await import('../src/uptime.js'));
    ({ OWNER_EMAIL } = await import('../src/config.js'));
    const F = await import('firebase-admin/firestore');
    ({ FieldValue, Timestamp } = F);
    db = F.getFirestore();
  });

  beforeEach(async () => {
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
  });

  test('healthy: status/current says up and fresh, no email', async () => {
    await run(0, 200);
    const s = (await db.doc('status/current').get()).data();
    assert.equal(s.targets.live.up, true);
    assert.equal(s.targets.live.luma.stale, false);
    assert.equal(s.everyMinutes, 5);
    assert.deepEqual(s.emailsToday, { date: '2026-10-20', sent: 0, failed: 0 });
    assert.deepEqual(await mail(), []);
  });

  test('down after two failures: one incident, one email to the owner; back up: one more', async () => {
    await run(0, 502);
    assert.deepEqual(await mail(), []);
    await run(5, 502);
    await run(10, 502);
    let m = await mail();
    assert.deepEqual(m.map((x) => x.id), ['uptime-site-live-202610200835-down']);
    assert.equal(m[0].to, OWNER_EMAIL);
    assert.equal(m[0].template.name, 'uptime-site-down');
    assert.ok(m[0].expireAt && m[0].createdAt);
    const inc = (await db.doc('incidents/site-live-202610200835').get()).data();
    assert.equal(inc.kind, 'site');
    assert.equal(inc.endedAt, null);
    assert.equal((await db.doc('status/current').get()).data().targets.live.up, false);

    await run(15, 200);
    m = await mail();
    assert.deepEqual(m.map((x) => x.id).sort(), ['uptime-site-live-202610200835-down', 'uptime-site-live-202610200835-up']);
    const done = (await db.doc('incidents/site-live-202610200835').get()).data();
    assert.equal(done.endedAt.toDate().toISOString(), at(15).toISOString());
    assert.equal(done.checks, 3);
  });

  test('a run repeated with the same state never queues the same email twice', async () => {
    await run(0, 502);
    await run(5, 502);
    // put the state back as it was before the alerting run, then run it again
    await db.doc('status/current').set({ targets: { live: { fails: 1, firstFailAt: at(0), incidentId: null, up: true } } }, { merge: true });
    await run(5, 502);
    assert.equal((await mail()).length, 1);
  });

  test('Luma stale (over 2 hours): one warning email, and the count of today\'s mail', async () => {
    await db.collection('mail').doc('x1').set({ to: 'a@example.org', createdAt: Timestamp.fromDate(at(-60)), delivery: { state: 'SUCCESS' } });
    await db.collection('mail').doc('x2').set({ to: 'b@example.org', createdAt: Timestamp.fromDate(at(-30)), delivery: { state: 'ERROR' } });
    await db.collection('mail').doc('old').set({ to: 'c@example.org', createdAt: Timestamp.fromDate(at(-24 * 60)), delivery: { state: 'SUCCESS' } });
    await run(0, 200, 180);
    await run(5, 200, 185);
    const m = (await mail()).filter((x) => x.id.startsWith('uptime-'));
    assert.deepEqual(m.map((x) => x.template.name), ['uptime-luma-stale']);
    const s = (await db.doc('status/current').get()).data();
    assert.equal(s.targets.live.luma.stale, true);
    assert.deepEqual(s.emailsToday, { date: '2026-10-20', sent: 1, failed: 1 });
  });
});
