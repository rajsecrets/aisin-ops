// applicationEmails and onSubmissionCreated against the Firestore emulator. Emulator only, never the real project.
// Skipped when FIRESTORE_EMULATOR_HOST is not set, so plain `npm test` stays offline.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

describe('instant emails (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, fns, Timestamp, OWNER_EMAIL, CONFIRM_PER_ADDRESS_DAY;
  const mail = async () => (await db.collection('mail').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const sub = (o = {}) => ({ type: 'advising', status: 'new', name: 'Priya Raghavan', email: 'priya@example.com', ref: 'ADV-4K7Q',
    answers: { basedIn: 'Pune, India', stage: 'Early career', side: 'Technical', stuck: 'Which path?' },
    consents: { privacy: true, at: Timestamp.now() }, createdAt: Timestamp.now(), ...o });

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    fns = await import('../index.js');
    ({ OWNER_EMAIL, CONFIRM_PER_ADDRESS_DAY } = await import('../src/config.js'));
    const F = await import('firebase-admin/firestore');
    Timestamp = F.Timestamp;
    db = F.getFirestore();
  });

  beforeEach(async () => {
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
  });

  test('a new application: confirmation and team notice, and a retried trigger sends nothing more', async () => {
    const id = 'cohort-2_alice_participant';
    await db.doc('cohorts/cohort-2').set({ name: 'Cohort 2', status: 'open', decisionDate: 'Friday 20 November' });
    await db.doc(`applications/${id}`).set({ userId: 'alice', cohortId: 'cohort-2', status: 'received', name: 'Alice Rao', email: 'alice@example.com',
      trackInterest: 'AI Governance', whyNow: 'Because.', submittedAt: Timestamp.now() });
    const r = await fns.applicationEmails.run({ params: { appId: id } });
    assert.deepEqual(r.queued.sort(), [`app-${id}-received`, `app-${id}-team`]);
    await fns.applicationEmails.run({ params: { appId: id } });
    const m = await mail();
    assert.equal(m.length, 2);
    const c = m.find((x) => x.id.endsWith('-received'));
    assert.equal(c.to, 'alice@example.com');
    assert.equal(c.template.data.decision_date, 'Friday 20 November');
    assert.equal(c.createdBy, 'function:applicationEmails');
    const t = m.find((x) => x.id.endsWith('-team'));
    assert.equal(t.to, OWNER_EMAIL);
    assert.equal(t.replyTo, 'alice@example.com');
    const days = (t.expireAt.toMillis() - Date.now()) / 864e5;
    assert.ok(days > 29 && days < 31, 'mail expires after 30 days');
  });

  test('a new submission: both emails once', async () => {
    await db.doc('submissions/s1').set(sub());
    await fns.onSubmissionCreated.run({ params: { subId: 's1' } });
    await fns.onSubmissionCreated.run({ params: { subId: 's1' } });
    const m = await mail();
    assert.deepEqual(m.map((x) => x.id).sort(), ['sub-s1-received', 'sub-s1-team']);
    assert.equal(m.find((x) => x.id === 'sub-s1-received').template.name, 'form-received-advising');
  });

  test(`one address gets at most ${3} confirmations a day; the team still hears of each`, async () => {
    for (let i = 0; i < CONFIRM_PER_ADDRESS_DAY + 2; i++) {
      await db.doc(`submissions/s${i}`).set(sub());
      await fns.onSubmissionCreated.run({ params: { subId: `s${i}` } });
    }
    const m = await mail();
    assert.equal(m.filter((x) => x.id.endsWith('-received')).length, CONFIRM_PER_ADDRESS_DAY);
    assert.equal(m.filter((x) => x.id.endsWith('-team')).length, CONFIRM_PER_ADDRESS_DAY + 2);
    const q = (await db.collection('mailQuota').get()).docs[0].data();
    assert.ok(!JSON.stringify(q).includes('priya@example.com'), 'the quota keeps a hash, never the address');
  });

  test('address variants share one cap (F3): +tags, Gmail dots and googlemail.com count as one inbox', async () => {
    const forms = ['victim@gmail.com', 'victim+1@gmail.com', 'v.ictim@gmail.com', 'Vic.Tim+2@GoogleMail.com', 'victim+3@gmail.com', 'v.i.ctim@googlemail.com'];
    for (let i = 0; i < forms.length; i++) {
      await db.doc(`submissions/v${i}`).set(sub({ email: forms[i] }));
      await fns.onSubmissionCreated.run({ params: { subId: `v${i}` } });
    }
    const got = (await mail()).filter((x) => x.id.endsWith('-received'));
    assert.equal(got.length, CONFIRM_PER_ADDRESS_DAY);
    assert.deepEqual(got.map((x) => x.to).sort(), forms.slice(0, CONFIRM_PER_ADDRESS_DAY).sort(), 'each goes to the address as typed');
  });

  test('switches in settings/notifications turn each kind off', async () => {
    await db.doc('settings/notifications').set({ confirmations: false, teamNotices: true });
    await db.doc('submissions/s1').set(sub());
    const r = await fns.onSubmissionCreated.run({ params: { subId: 's1' } });
    assert.deepEqual(r.queued, ['sub-s1-team']);
    assert.equal(r.skipped[0].reason, 'confirmations are off');
  });

  test('a deleted document: nothing to do', async () => {
    const r = await fns.onSubmissionCreated.run({ params: { subId: 'gone' } });
    assert.deepEqual(r.queued, []);
  });
});
