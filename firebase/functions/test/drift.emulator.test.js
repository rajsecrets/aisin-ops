// The schema drift checks inside validateAnswers and onSubmissionCreated, against the Firestore emulator. Emulator
// only, never the real project. Skipped when FIRESTORE_EMULATOR_HOST is not set, so plain `npm test` stays offline.
// The guarantee: a document the rules accepted is never refused, changed or held back by the check; a document the
// shared schemas disagree with gives one 'schema drift' warning with paths and codes, never the values.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

// what the functions logger writes (it prints JSON lines to stdout and stderr)
async function logged(fn) {
  const lines = [];
  const orig = { out: process.stdout.write, err: process.stderr.write };
  const tap = (stream) => function (chunk, ...rest) { lines.push(String(chunk)); return orig[stream].call(this, chunk, ...rest); };
  process.stdout.write = tap('out');
  process.stderr.write = tap('err');
  try { return { result: await fn(), lines }; } finally { process.stdout.write = orig.out; process.stderr.write = orig.err; }
}
const drift = (lines) => lines.filter((l) => l.includes('schema drift'));

describe('schema drift checks (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, fns, Timestamp;
  const sub = (o = {}) => ({ type: 'advising', status: 'new', name: 'Priya Raghavan', email: 'priya@example.com', ref: 'ADV-4K7Q', page: '/career-advising',
    answers: { basedIn: 'Pune, India', stage: 'Early career', side: 'Technical', done: 'Reading.', stuck: 'Which path?' },
    consents: { privacy: true, updates: false, at: Timestamp.now() }, createdAt: Timestamp.now(), ...o });
  const app = (o = {}) => ({ userId: 'alice', cohortId: 'cohort-2', status: 'received', name: 'Alice Rao', email: 'alice@example.com',
    ageConfirmed: true, consentGiven: true, submittedAt: Timestamp.now(), consentTimestamp: Timestamp.now(), ...o });

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    fns = await import('../index.js');
    const F = await import('firebase-admin/firestore');
    Timestamp = F.Timestamp;
    db = F.getFirestore();
  });

  beforeEach(async () => {
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
  });

  const runSub = async (id, d) => {
    await db.doc(`submissions/${id}`).set(d);
    const snap = await db.doc(`submissions/${id}`).get();
    return logged(() => fns.onSubmissionCreated.run({ params: { subId: id }, data: snap }));
  };

  test('a submission as the page writes it: no drift warning, the two emails as before', async () => {
    const { result, lines } = await runSub('s1', sub());
    assert.deepEqual(drift(lines), []);
    assert.deepEqual(result.queued.sort(), ['sub-s1-received', 'sub-s1-team']);
  });

  test('a submission the schemas disagree with: one warning with paths and codes, the emails still go, the document is untouched', async () => {
    const d = sub({ answers: { basedIn: 'Pune, India', stage: 'Early career', side: 'Technical', done: 'Reading.', stuck: 'Which path?', secretKey: 'Priya private' } });
    const { result, lines } = await runSub('s2', d);
    const w = drift(lines);
    assert.equal(w.length, 1, lines.join(''));
    assert.match(w[0], /"path":"answers","code":"unknown_key"/);
    assert.ok(!w[0].includes('Priya private'), 'never the values');
    assert.deepEqual(result.queued.sort(), ['sub-s2-received', 'sub-s2-team']);
    assert.deepEqual((await db.doc('submissions/s2').get()).data().answers.secretKey, 'Priya private');
  });

  test('a trigger with no snapshot (a retry or a test run) is not checked and does not fail', async () => {
    await db.doc('submissions/s3').set(sub());
    const { result, lines } = await logged(() => fns.onSubmissionCreated.run({ params: { subId: 's3' } }));
    assert.deepEqual(drift(lines), []);
    assert.equal(result.queued.length, 2);
  });

  test('an application: validateAnswers still trims, then flags the shape and the values it saw on create', async () => {
    const id = 'cohort-2_alice_participant';
    await db.doc(`applications/${id}`).set(app({ answers: { q1: 'x'.repeat(8001) }, reviewedAt: Timestamp.now() }));
    const snap = await db.doc(`applications/${id}`).get();
    const { result, lines } = await logged(() => fns.validateAnswers.run({ params: { appId: id }, data: snap }));
    assert.equal(result.fixed, true);
    assert.equal((await db.doc(`applications/${id}`).get()).data().answers.q1.length, 8000);
    const w = drift(lines);
    assert.equal(w.length, 1, lines.join(''));
    assert.match(w[0], /"path":"","code":"unknown_key"/);
    assert.match(w[0], /"path":"answers.q1","code":"too_long"/);
  });

  test('an application as the page writes it: no drift warning', async () => {
    const id = 'cohort-2_bob_participant';
    await db.doc(`applications/${id}`).set(app({ userId: 'bob', email: 'bob@example.com', answers: { q1: 'Yes', q2: ['A', 'B'] }, formVersion: 2 }));
    const snap = await db.doc(`applications/${id}`).get();
    const { result, lines } = await logged(() => fns.validateAnswers.run({ params: { appId: id }, data: snap }));
    assert.equal(result.ok, true);
    assert.deepEqual(drift(lines), []);
  });
});
