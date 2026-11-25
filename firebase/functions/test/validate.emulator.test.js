// validateAnswers against the Firestore emulator. Emulator only, never the real project. From firebase/:
//   npx firebase-tools emulators:exec --only firestore --project demo-aisin "npm --prefix functions test"
// Skipped when FIRESTORE_EMULATOR_HOST is not set, so plain `npm test` stays offline.
// These were the six todo tests in firebase/test/rules.test.mjs: the rules let these values through (they check
// only the keys), so the guarantee is that the function trims them right after the write.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

describe('validateAnswers (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, validateAnswers;

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    ({ validateAnswers } = await import('../index.js'));
    const { getFirestore } = await import('firebase-admin/firestore');
    db = getFirestore();
  });

  beforeEach(async () => {
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
  });

  const ID = 'cohort-2_alice_participant';
  // Write as the applicant would, then run the trigger as Firestore would on create.
  async function submit(answers) {
    await db.collection('applications').doc(ID).set({ userId: 'alice', cohortId: 'cohort-2', status: 'received', answers });
    const r = await validateAnswers.run({ params: { appId: ID } });
    const app = (await db.collection('applications').doc(ID).get()).data();
    const logs = (await db.collection('auditLog').where('appId', '==', ID).get()).docs.map((d) => d.data());
    return { r, app, logs };
  }

  test('list item of 201 chars: cut to 200, audited', async () => {
    const { app, logs } = await submit({ q2: ['a', 'z'.repeat(201)] });
    assert.deepEqual(app.answers.q2, ['a', 'z'.repeat(200)]);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'answers');
    assert.equal(logs[0].actor, 'system:validateAnswers');
    assert.match(logs[0].note, /q2\[1\]: 201 characters/);
    assert.ok(logs[0].at && typeof logs[0].at.toMillis === 'function', 'server timestamp');
  });

  test('list of 21 items: kept 20', async () => {
    const { app, logs } = await submit({ q2: Array.from({ length: 21 }, (_, i) => `o${i}`) });
    assert.equal(app.answers.q2.length, 20);
    assert.equal(app.answers.q2[19], 'o19');
    assert.equal(logs.length, 1);
  });

  test('8001-char string: cut to 8000', async () => {
    const { app, logs } = await submit({ q1: 'y'.repeat(8001) });
    assert.equal(app.answers.q1.length, 8000);
    assert.equal(logs[0].count, 1);
  });

  test('number value: made a string', async () => {
    const { app } = await submit({ q1: 5 });
    assert.equal(app.answers.q1, '5');
  });

  test('list holding a number: made a string', async () => {
    const { app } = await submit({ q2: ['a', 5] });
    assert.deepEqual(app.answers.q2, ['a', '5']);
  });

  test('bad value at the last position (q60 a number) among 59 full answers', async () => {
    const a = Object.fromEntries(Array.from({ length: 59 }, (_, i) =>
      [`q${i + 1}`, i % 2 ? Array.from({ length: 20 }, () => 'w'.repeat(200)) : 'v'.repeat(8000)]));
    a.q60 = 7;
    const { app, logs } = await submit(a);
    // v2.10 (Y3, red team B10): all answers together are cut at MAX_TOTAL, earlier answers first, so q60 (a number,
    // made text) comes after the budget is used up and is emptied; q1 and q2 are within the budget and kept as sent
    assert.equal(app.answers.q60, '');
    assert.deepEqual(app.answers.q1, a.q1);
    assert.deepEqual(app.answers.q2, a.q2);
    assert.equal(Object.keys(app.answers).length, 60);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].count, 2);
  });

  test('good answers: untouched, no audit entry; a second run changes nothing', async () => {
    const { r, app, logs } = await submit({ q1: 'text', q2: ['a', 'b'] });
    assert.equal(r.ok, true);
    assert.deepEqual(app.answers, { q1: 'text', q2: ['a', 'b'] });
    assert.equal(logs.length, 0);
    const again = await submit({ q1: 5 });
    assert.equal((await validateAnswers.run({ params: { appId: ID } })).ok, true);
    assert.equal(again.logs.length, 1);
  });

  test('no answers field and a deleted document: nothing to do', async () => {
    await db.collection('applications').doc(ID).set({ userId: 'alice', status: 'received' });
    assert.equal((await validateAnswers.run({ params: { appId: ID } })).ok, true);
    assert.equal((await validateAnswers.run({ params: { appId: 'gone' } })).missing, true);
  });
});
