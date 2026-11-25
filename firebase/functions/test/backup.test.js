// npm test   (no Firebase needed: the export API call is replaced by a fake fetch)
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportPrefix, startFirestoreExport, currentProjectId } from '../src/backup.js';

const NOW = new Date('2026-10-21T21:00:30Z');

test('export folder is per night, UTC, sortable, no colons', () => {
  assert.equal(exportPrefix('gs://aisafetyindia-nov2026-backups', NOW), 'gs://aisafetyindia-nov2026-backups/firestore/2026-10-21T21-00Z');
  assert.equal(exportPrefix('gs://aisafetyindia-nov2026-backups/', NOW), 'gs://aisafetyindia-nov2026-backups/firestore/2026-10-21T21-00Z');
  for (const bad of ['', 'aisafetyindia-nov2026-backups', 'https://x', 'gs://A', 'gs://']) assert.throws(() => exportPrefix(bad, NOW), bad);
});

test('project id from GCLOUD_PROJECT, then FIREBASE_CONFIG', () => {
  assert.equal(currentProjectId({ GCLOUD_PROJECT: 'p1' }), 'p1');
  assert.equal(currentProjectId({ FIREBASE_CONFIG: '{"projectId":"p2"}' }), 'p2');
  assert.equal(currentProjectId({ FIREBASE_CONFIG: 'not json' }), '');
});

test('starts one export of the whole database with the token', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ name: 'projects/p/databases/(default)/operations/op1' }), { status: 200 });
  };
  const r = await startFirestoreExport({ projectId: 'aisafetyindia-nov2026', bucket: 'gs://aisafetyindia-nov2026-backups', now: NOW,
    getToken: async () => 'tok', fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://firestore.googleapis.com/v1/projects/aisafetyindia-nov2026/databases/(default):exportDocuments');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(calls[0].init.body), { outputUriPrefix: 'gs://aisafetyindia-nov2026-backups/firestore/2026-10-21T21-00Z' });
  assert.deepEqual(r, { operation: 'projects/p/databases/(default)/operations/op1',
    outputUriPrefix: 'gs://aisafetyindia-nov2026-backups/firestore/2026-10-21T21-00Z' });
});

test('an API error throws (so the scheduler retries and the log shows it)', async () => {
  const fetchImpl = async () => new Response('{"error":{"message":"PERMISSION_DENIED"}}', { status: 403 });
  await assert.rejects(startFirestoreExport({ projectId: 'aisafetyindia-nov2026', bucket: 'gs://b-backups', now: NOW,
    getToken: async () => 't', fetchImpl }), /403.*PERMISSION_DENIED/);
});

test('never calls the API for a demo project or without a project', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response('{}'); };
  await assert.rejects(startFirestoreExport({ projectId: 'demo-aisin', bucket: 'gs://b-backups', getToken: async () => 't', fetchImpl }), /demo/);
  await assert.rejects(startFirestoreExport({ projectId: '', bucket: 'gs://b-backups', getToken: async () => 't', fetchImpl }), /project id/);
  assert.equal(called, false);
});

// ---------- Phase 7, item 3: the bucket stays as it was, and the check of last night's export (off by default) ----------
import { checkLastExport, backupCheckFields, BACKUP_BUCKET, BACKUP_BUCKET_DEFAULT } from '../src/backup.js';
import { BACKUP_CHECK_ENABLED } from '../src/config.js';

const OP = 'projects/aisafetyindia-nov2026/databases/(default)/operations/ASA3NDEwOTg0NjExChp0bHVhZmVkBxJsYXJ0bmVjc3Utc2Jvai1uaW1kYRQKLRI';
const answer = (status, body) => async (url, init) => { answer.calls.push({ url, init }); return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }); };
answer.calls = [];
const check = (fetchImpl, operation = OP) => checkLastExport({ operation, projectId: 'aisafetyindia-nov2026', getToken: async () => 'tok', fetchImpl });

test('the bucket is unchanged by default and the check is off', () => {
  assert.equal(BACKUP_BUCKET_DEFAULT, 'gs://aisafetyindia-nov2026-backups');
  assert.equal(BACKUP_BUCKET.options.default, BACKUP_BUCKET_DEFAULT);
  assert.equal(BACKUP_CHECK_ENABLED, false);
  assert.equal(exportPrefix('gs://aisafetyindia-backups-firestore', NOW), 'gs://aisafetyindia-backups-firestore/firestore/2026-10-21T21-00Z', 'the new bucket name is valid');
});

test('the check: a finished export is done, with its document count; one GET with the token', async () => {
  answer.calls = [];
  const r = await check(answer(200, { name: OP, done: true, metadata: { operationState: 'SUCCESSFUL', endTime: '2026-10-20T21:04:00Z', progressDocuments: { completedWork: '5012' } }, response: {} }));
  assert.deepEqual(r, { state: 'done', operation: OP, error: null, documents: 5012, endTime: '2026-10-20T21:04:00Z' });
  assert.equal(answer.calls.length, 1);
  assert.equal(answer.calls[0].url, `https://firestore.googleapis.com/v1/${OP}`);
  assert.equal(answer.calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(answer.calls[0].init.method, undefined, 'a GET: it never changes anything');
});

test('the check: failed, cancelled, still running, missing, and an API error', async () => {
  let r = await check(answer(200, { done: true, error: { code: 7, message: 'The caller does not have permission' }, metadata: { operationState: 'FAILED' } }));
  assert.equal(r.state, 'failed'); assert.match(r.error, /permission/);
  r = await check(answer(200, { done: true, metadata: { operationState: 'CANCELLED' } }));
  assert.equal(r.state, 'failed'); assert.match(r.error, /cancelled/);
  r = await check(answer(200, { done: false, metadata: { operationState: 'PROCESSING', progressDocuments: { completedWork: '10' } } }));
  assert.equal(r.state, 'running'); assert.equal(r.documents, 10);
  r = await check(answer(404, '{"error":{"code":404}}'));
  assert.equal(r.state, 'missing');
  r = await check(answer(403, '{"error":{"message":"PERMISSION_DENIED"}}'));
  assert.equal(r.state, 'unknown'); assert.match(r.error, /403/);
  r = await check(async () => { throw new Error('network down'); });
  assert.equal(r.state, 'unknown'); assert.match(r.error, /network down/);
});

test('the check: nothing recorded, a strange name or the demo project means no call at all', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response('{}'); };
  assert.equal((await check(fetchImpl, null)).state, 'missing');
  assert.equal((await check(fetchImpl, 'https://evil.example/x')).state, 'unknown');
  assert.equal((await check(fetchImpl, 'projects/p/databases/(default)/operations/../../x')).state, 'unknown');
  assert.equal((await checkLastExport({ operation: OP, projectId: 'demo-aisin', getToken: async () => 't', fetchImpl })).state, 'skipped');
  assert.equal(called, false);
});

test('the Status fields: done clears the error; anything else says why', () => {
  assert.deepEqual(backupCheckFields({ state: 'done', operation: OP, error: null, documents: 5, endTime: 'e' }, 'AT'),
    { lastBackupDone: true, lastBackupError: null, lastBackupCheck: { state: 'done', operation: OP, documents: 5, endTime: 'e', checkedAt: 'AT' } });
  const f = backupCheckFields({ state: 'failed', operation: OP, error: 'denied', documents: null, endTime: null }, 'AT');
  assert.equal(f.lastBackupDone, false); assert.equal(f.lastBackupError, 'denied');
  assert.equal(backupCheckFields({ state: 'missing', operation: null, error: null }, 'AT').lastBackupError, 'missing');
});
