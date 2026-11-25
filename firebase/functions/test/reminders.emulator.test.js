// The reminder run against the Firestore and Auth emulators. Emulator only, never the real project. From firebase/:
//   npx firebase-tools emulators:exec --only firestore,auth --project demo-aisin "npm --prefix functions test"
// Skipped when the emulators are not running, so plain `npm test` stays offline.
// First-run safety: test mode by default, the daily cap (also when two runs overlap), never twice, a working
// unsubscribe link in every email, and no email at all without the unsubscribe secret.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const FS = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';
const SECRET = 's'.repeat(48);
const DAY = 24 * 60 * 60 * 1000;

describe('reminders (emulator)', { skip: !(FS && AUTH) && 'Firestore and Auth emulators not running' }, () => {
  let db, auth, runReminders, verifyLink, Timestamp;

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    process.env.UNSUBSCRIBE_SECRET = SECRET;
    process.env.REMINDER_DAILY_CAP = '2';
    // The CLI fills these from functions/.env on deploy; here they are set by hand, as in .env.
    Object.assign(process.env, {
      SITE_URL: 'https://aisafetyindia.org', MAIL_COLLECTION: 'mail', REMINDER_TEMPLATE: 'reminder',
      UNSUBSCRIBE_URL: 'https://asia-south1-aisafetyindia-nov2026.cloudfunctions.net/unsubscribe',
    });
    await import('../index.js');   // initializeApp
    ({ runReminders } = await import('../src/reminders.js'));
    ({ verifyLink } = await import('../src/token.js'));
    ({ getFirestore: db, Timestamp } = await import('firebase-admin/firestore'));
    db = db();
    auth = (await import('firebase-admin/auth')).getAuth();
  });

  beforeEach(async () => {
    process.env.UNSUBSCRIBE_SECRET = SECRET;
    process.env.REMINDER_DAILY_CAP = '2';
    const a = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    const b = await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
    assert.ok(a.ok && b.ok, 'clear emulators');
  });

  // An open cohort, three people who signed up and have not applied, one who opted out, one who applied.
  // v2.10 (red team B6): only people with a users/{uid} profile get reminders, so everyone here has one; fay signed up
  // and never made one (no reminder).
  async function seed(settings) {
    const now = Date.now();
    await db.doc('cohorts/cohort-2').set({ status: 'open', name: 'Cohort 2', programme: 'Fundamentals of Safe AI',
      opensAt: Timestamp.fromMillis(now - 10 * DAY), closesAt: Timestamp.fromMillis(now + 20 * DAY) });
    await db.doc('settings/reminders').set({
      notApplied: { enabled: true, afterDays: 0, beforeCloseDays: 3 },
      closingSoon: { enabled: true, daysBefore: [7, 1] },
      window: { startHour: 0, endHour: 24, tz: 'Asia/Kolkata' }, minGapDays: 3, ...settings,
    });
    for (const uid of ['ana', 'ben', 'cai', 'dev', 'eli', 'fay']) {
      await auth.createUser({ uid, email: `${uid}@example.org`, emailVerified: true, displayName: `${uid} Test` });
    }
    for (const uid of ['ana', 'ben', 'cai', 'eli']) await db.doc(`users/${uid}`).set({ name: uid });
    await db.doc('users/dev').set({ name: 'Dev', emailOptOut: true });
    await db.doc('applications/cohort-2_eli_participant').set({ userId: 'eli', cohortId: 'cohort-2', status: 'received' });
  }
  const docs = async (c) => (await db.collection(c).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  test('test mode is the default: nothing goes to mail, the log says who would get what', async () => {
    await seed({});   // no testMode field at all
    const r = await runReminders({ force: true });
    assert.equal(r.testMode, true, JSON.stringify(r));
    assert.equal(r.queued, 3);
    assert.equal((await docs('mail')).length, 0);
    const log = await docs('reminderLog');
    assert.deepEqual(log.map((l) => l.uid).sort(), ['ana', 'ben', 'cai']);
    assert.ok(log.every((l) => l.dryRun === true && l.id.endsWith('_dry')));
    assert.deepEqual((await db.doc('users/ana').get()).data(), { name: 'ana' }, 'test mode changes nothing on users');
    assert.equal(r.reasons['no-profile'], 1, 'fay: no profile, no reminder');
  });

  test('live: the daily cap holds across runs, and nobody is emailed twice', async () => {
    await seed({ testMode: false });
    const first = await runReminders({ force: true });
    assert.equal(first.queued, 2, JSON.stringify(first));
    assert.equal(first.capped, true);
    let mail = await docs('mail');
    assert.equal(mail.length, 2);

    const second = await runReminders({ force: true });   // "Run now" again the same day
    assert.match(second.skipped, /daily cap of 2 reached/);
    assert.equal((await docs('mail')).length, 2);

    process.env.REMINDER_DAILY_CAP = '50';                  // raise the cap: only the third person is left
    const third = await runReminders({ force: true });
    assert.equal(third.queued, 1);
    const fourth = await runReminders({ force: true });
    assert.equal(fourth.queued, 0);
    mail = await docs('mail');
    assert.equal(mail.length, 3);
    assert.deepEqual(mail.map((m) => m.to).sort(), ['ana@example.org', 'ben@example.org', 'cai@example.org']);
    const run = (await db.collection('reminderRuns').get()).docs[0].data();
    assert.equal(run.sent, 3);
    assert.equal(run.complete, true);
  });

  test('two runs at the same moment still respect the cap and never double up', async () => {
    await seed({ testMode: false });
    const [a, b] = await Promise.all([runReminders({ force: true }), runReminders({ force: true })]);
    const mail = await docs('mail');
    assert.ok(mail.length <= 2, `mail ${mail.length}`);
    assert.equal(new Set(mail.map((m) => m.to)).size, mail.length, 'no address twice');
    assert.equal((a.queued || 0) + (b.queued || 0), mail.length);
  });

  test('every live email carries a working unsubscribe link and skips opted-out and applied people', async () => {
    await seed({ testMode: false });
    process.env.REMINDER_DAILY_CAP = '50';
    await runReminders({ force: true });
    const mail = await docs('mail');
    assert.equal(mail.length, 3);
    for (const m of mail) {
      assert.equal(m.template.name, 'reminder');
      const link = new URL(m.template.data.unsubscribe_url);
      const uid = m.to.split('@')[0];
      assert.equal(link.searchParams.get('u'), uid);
      assert.deepEqual(verifyLink(uid, link.searchParams.get('t'), link.searchParams.get('d'), SECRET), { ok: true, fresh: true });
      assert.ok(!JSON.stringify(m).includes(String.fromCharCode(0x2014)), 'no em dashes');
    }
    assert.ok(!mail.some((m) => m.to.startsWith('dev@') || m.to.startsWith('eli@')));
    const ana = (await db.doc('users/ana').get()).data();
    assert.ok(ana.lastReminderAt && ana.remindersSent['cohort-2__notApplied'], 'stamped on the user');
  });

  test('an existing mail id is never queued again (a retried run)', async () => {
    await seed({ testMode: false });
    process.env.REMINDER_DAILY_CAP = '50';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    await db.doc(`reminderLog/ana_notApplied_${today}`).set({ uid: 'ana', note: 'left by a run that crashed' });
    const r = await runReminders({ force: true });
    assert.equal(r.alreadyLogged, 1);
    assert.equal(r.queued, 2);
    const mail = await docs('mail');
    assert.ok(!mail.some((m) => m.to === 'ana@example.org'));
    assert.equal((await db.doc('users/ana').get()).get('lastReminderAt'), undefined, 'the failed batch wrote nothing');
  });

  test('no unsubscribe secret: no email at all', async () => {
    await seed({ testMode: false });
    process.env.UNSUBSCRIBE_SECRET = 'short';
    const r = await runReminders({ force: true });
    assert.match(r.skipped, /UNSUBSCRIBE_SECRET/);
    assert.equal((await docs('mail')).length, 0);
    assert.equal((await docs('reminderLog')).length, 0);
  });

  test('outside the window and when switched off: nothing is read beyond settings', async () => {
    await seed({ testMode: false, window: { startHour: 10, endHour: 11, tz: 'Asia/Kolkata' } });
    const r = await runReminders({ now: new Date('2026-10-20T20:00:00+05:30') });
    assert.equal(r.skipped, 'outside the send window');
    await db.doc('settings/reminders').set({ testMode: false });
    assert.equal((await runReminders({ force: true })).skipped, 'both reminders are off');
    assert.equal((await docs('mail')).length, 0);
  });

  // v2.9: users/{uid}.applyStarted (the apply page's started marker) turns the week-before reminder into email A.
  test('v2.9: a person who started the form gets the started reminder (A), the others the plain closing soon', async () => {
    await seed({});
    const now = Date.now();
    await db.doc('cohorts/cohort-2').set({ closesAt: Timestamp.fromMillis(now + 7 * DAY) }, { merge: true });
    await db.doc('users/ana').set({ name: 'Ana', applyStarted: { cohort: 'cohort-2', at: Timestamp.fromMillis(now - 3 * DAY), step: 4,
      updatedAt: Timestamp.fromMillis(now - DAY) } });
    await db.doc('users/ben').set({ name: 'Ben', applyStarted: { cohort: 'cohort-1', at: Timestamp.fromMillis(now - 300 * DAY), step: 3,
      updatedAt: Timestamp.fromMillis(now - 300 * DAY) } });
    const r = await runReminders({ force: true });
    assert.equal(r.queued, 3, JSON.stringify(r));
    const log = Object.fromEntries((await docs('reminderLog')).map((l) => [l.uid, l]));
    assert.equal(log.ana.kind, 'startedWeek');
    assert.equal(log.ana.stage, 'closingSoon-7');
    assert.equal(log.ana.data.subject, '[Action needed] 1 week left to finish your Cohort 2 application');
    assert.equal(log.ana.data.action_url, 'https://aisafetyindia.org/apply');
    assert.equal(log.ben.kind, 'closingSoon', 'a marker for another cohort does not count');
    assert.equal(log.cai.kind, 'closingSoon');
    // the switch off: everyone gets the plain closing soon
    await db.doc('settings/reminders').set({ closingSoon: { enabled: true, daysBefore: [7, 1], started: false } }, { merge: true });
    await db.collection('reminderLog').get().then((s) => Promise.all(s.docs.map((d) => d.ref.delete())));
    await db.collection('reminderRuns').get().then((s) => Promise.all(s.docs.map((d) => d.ref.delete())));
    await runReminders({ force: true });
    assert.equal((await db.collection('reminderLog').where('uid', '==', 'ana').get()).docs[0].get('kind'), 'closingSoon');
  });

  // v2.10 Y7 (red team B6): the opt-out lives in optouts/{uid} too, so deleting the profile never turns reminders back on.
  test('B6: an unsubscribed person who deletes the profile (and makes it again) gets nothing', async () => {
    await seed({ testMode: false });
    process.env.REMINDER_DAILY_CAP = '50';
    const { handleUnsubscribe } = await import('../src/unsubscribe.js');
    const { unsubscribeLink } = await import('../src/token.js');
    const q = Object.fromEntries(new URL(unsubscribeLink('https://h.test/u', 'ana', SECRET)).searchParams);
    await new Promise((resolve, reject) => {
      const res = { set() { return this; }, status() { return this; }, send() { resolve(); return this; } };
      Promise.resolve(handleUnsubscribe({ method: 'POST', query: {}, body: q }, res, SECRET)).catch(reject);
    });
    assert.equal((await db.doc('optouts/ana').get()).get('optOut'), true);
    await db.doc('users/ana').delete();            // the account page's erasure
    let r = await runReminders({ force: true });
    assert.ok(!(await docs('mail')).some((m) => m.to.startsWith('ana@')), JSON.stringify(r));
    await db.doc('users/ana').set({ name: 'Ana again' });   // a new profile, the switch never touched
    await db.doc('reminderRuns/' + r.date + '_live').delete();
    r = await runReminders({ force: true });
    assert.ok(!(await docs('mail')).some((m) => m.to.startsWith('ana@')), JSON.stringify(r));
    assert.ok(!(await docs('mail')).some((m) => m.to.startsWith('fay@')), 'no profile, no reminder');
  });
});
