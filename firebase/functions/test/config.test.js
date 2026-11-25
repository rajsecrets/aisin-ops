// npm test   Cost guard: reads the deploy settings of every exported function (no Firebase calls are made).
// If a new function breaks one of these, BLAZE.md's cost table no longer holds: fix the function, not the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyCap, MAX_DAILY_CAP } from '../src/reminders.js';

process.env.GCLOUD_PROJECT ||= 'demo-aisin';
const fns = await import('../index.js');
const endpoints = Object.entries(fns).filter(([, f]) => f && f.__endpoint).map(([name, f]) => [name, f.__endpoint]);

test('every function: asia-south1, 256MiB, scales to zero, few instances', () => {
  assert.ok(endpoints.length >= 13, `found ${endpoints.length} functions`);
  for (const [name, e] of endpoints) {
    assert.deepEqual(e.region, ['asia-south1'], `${name} region`);
    assert.equal(e.availableMemoryMb, 256, `${name} memory`);
    assert.equal(e.minInstances, 0, `${name} minInstances`);
    assert.ok(typeof e.maxInstances === 'number' && e.maxInstances >= 1 && e.maxInstances <= 2, `${name} maxInstances ${e.maxInstances}`);
  }
});

test('exactly three scheduled jobs (Cloud Scheduler free tier), all India time', () => {
  const scheduled = endpoints.filter(([, e]) => e.scheduleTrigger);
  assert.ok(scheduled.length <= 3, `scheduled: ${scheduled.map(([n]) => n).join(', ')}`);
  const byName = Object.fromEntries(scheduled.map(([n, e]) => [n, e.scheduleTrigger]));
  assert.deepEqual(Object.keys(byName).sort(), ['firestoreBackup', 'reminders', 'uptimeCheck']);
  assert.equal(byName.reminders.schedule, '0 * * * *');
  assert.equal(byName.firestoreBackup.schedule, '30 2 * * *');
  assert.equal(byName.uptimeCheck.schedule, '*/5 * * * *');
  for (const t of Object.values(byName)) assert.equal(t.timeZone, 'Asia/Kolkata');
  assert.equal(byName.reminders.retryConfig.retryCount, 0);
  assert.equal(byName.firestoreBackup.retryConfig.retryCount, 1);
  assert.equal(byName.uptimeCheck.retryConfig.retryCount, 0);
  assert.equal(Object.fromEntries(endpoints).uptimeCheck.maxInstances, 1);
});

test('the new functions are the expected kinds', () => {
  const e = Object.fromEntries(endpoints);
  assert.ok(e.ingestHits.httpsTrigger, 'ingestHits is HTTPS');
  assert.ok(!(e.ingestHits.secretEnvironmentVariables || []).length, 'ingestHits needs no secret (the web host holds none)');
  assert.equal(e.ingestHits.maxInstances, 2);
  for (const [n, doc] of [['applicationEmails', 'applications/{appId}'], ['onSubmissionCreated', 'submissions/{subId}']]) {
    assert.equal(e[n].eventTrigger.eventType, 'google.cloud.firestore.document.v1.created', n);
    assert.equal(e[n].eventTrigger.eventFilterPathPatterns.document, doc, n);
  }
});

test('the mail sender: a trigger on mail/{mailId}, two admin callables, all with MAIL_KEY and few instances', () => {
  const e = Object.fromEntries(endpoints);
  const secrets = (n) => (e[n].secretEnvironmentVariables || []).map((s) => s.key);
  assert.equal(e.sendMail.eventTrigger.eventType, 'google.cloud.firestore.document.v1.created');
  assert.equal(e.sendMail.eventTrigger.eventFilterPathPatterns.document, 'mail/{mailId}');
  assert.ok(!e.sendMail.eventTrigger.retry, 'no automatic retries: a failed send is ERROR, as with the extension');
  for (const n of ['saveMailSettings', 'sendTestMail']) {
    assert.ok(e[n].callableTrigger, `${n} is callable`);
    assert.equal(e[n].maxInstances, 1, `${n} maxInstances`);
  }
  for (const n of ['sendMail', 'saveMailSettings', 'sendTestMail', 'reminders']) assert.ok(secrets(n).includes('MAIL_KEY'), `${n} reads MAIL_KEY`);
  assert.ok(secrets('reminders').includes('UNSUBSCRIBE_SECRET'));
  for (const n of ['ingestHits', 'uptimeCheck', 'applicationEmails', 'onSubmissionCreated', 'validateAnswers']) {
    assert.ok(!secrets(n).includes('MAIL_KEY'), `${n} never sees the mail key`);
  }
});

test('daily cap: whole numbers from 0 to the hard ceiling', () => {
  assert.equal(dailyCap(200), 200);
  assert.equal(dailyCap(2000), MAX_DAILY_CAP);
  assert.equal(dailyCap(-5), 0);
  assert.equal(dailyCap('abc'), 0);
  assert.equal(dailyCap(12.7), 12);
});

test('App Check on the admin callables: prepared, not enforced (Phase 7, item 4)', async () => {
  const { ENFORCE_APP_CHECK } = await import('../src/config.js');
  assert.equal(ENFORCE_APP_CHECK, false, 'flip only after two clean weeks of App Check metrics (docs/HARDENING_TODO.md)');
  const src = (await import('node:fs')).readFileSync(new URL('../index.js', import.meta.url), 'utf8').split(/\r?\n/);
  for (const n of ['sendTestReminder', 'runRemindersNow', 'saveMailSettings', 'sendTestMail']) {
    const line = src.find((l) => l.startsWith(`export const ${n} = onCall({`)) || '';
    assert.ok(line.includes('enforceAppCheck: ENFORCE_APP_CHECK }'), n);
  }
  for (const n of ['ingestHits', 'unsubscribe']) {
    const line = src.find((l) => l.startsWith(`export const ${n} = `)) || '';
    assert.ok(line && !line.includes('enforceAppCheck'), n);
  }
  // The deploy manifest is the same as before the flag: nothing about App Check is sent while it is false.
  for (const [n, e] of endpoints) assert.ok(!JSON.stringify(e).includes('AppCheck'), n);
});

test('the mail fallback is off: no function asks for MAIL_FALLBACK_KEY, so a deploy needs no new secret (Phase 7, item 2)', async () => {
  const { FALLBACK_ENABLED } = await import('../src/config.js');
  assert.equal(FALLBACK_ENABLED, false);
  for (const [n, e] of endpoints) {
    assert.ok(!(e.secretEnvironmentVariables || []).some((s) => s.key === 'MAIL_FALLBACK_KEY'), n);
  }
});
