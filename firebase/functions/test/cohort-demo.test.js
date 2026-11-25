// node --test test/cohort-demo.test.js   Settings > Demo data (src/cohort/demo.js), offline: the test kit's in-memory
// Firestore (memory mode). No emulator, no network, no Google, Slack or mail.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/cohort/testkit/shared-hook.js';
import { createKit } from '../src/cohort/testkit/index.js';

const D = await import('../src/cohort/demo.js');
const S = await import('../shared/schemas/cohort.js');
const { applicationDoc } = await import('../shared/schemas/application.js');
const { userDoc } = await import('../shared/schemas/profile.js');

// a Tuesday afternoon in India: week 3 runs from the Monday before
const NOW = Date.parse('2026-11-03T09:00:00Z');
const ADMIN = { uid: 'real-admin', token: { email_verified: true } };
const OPERATOR = { uid: 'real-op', token: { email_verified: true } };
const actorFor = async (a) => (a?.uid === ADMIN.uid ? { uid: a.uid, admin: true, role: 'admin' } : a?.uid ? { uid: a.uid, admin: false, role: 'operator', powers: ['people'] } : null);

// the real records a clear must never touch
const REAL = {
  'settings/org': { homeZone: 'Asia/Kolkata', adminCount: 1 },
  'staff/real-admin': { role: 'admin', email: 'owner@example.org' },
  'cohorts/cohort-3': { name: 'Cohort 3', system: 'v2', tracks: [{ id: 'technical', name: 'Technical' }] },
  'users/real-person': { name: 'Real Person', email: 'real@example.org' },
  'members/cohort-3_real-person': { cohortId: 'cohort-3', uid: 'real-person', role: 'participant', status: 'Placed' },
  'sessions/cohort-3-g1-s1': { cohortId: 'cohort-3', groupId: 'cohort-3-g1', number: 1 },
  'approvals/removal_cohort-3_real-person': { cohortId: 'cohort-3', kind: 'removal', state: 'Waiting' },
  'waitlists/cohort-3_technical/entries/x': { cohortId: 'cohort-3', personId: 'real-person' },
  'mail/m1': { to: ['real@example.org'] },
  // demo: false is not demo
  'outbox/o1': { cohortId: 'cohort-3', demo: false },
};

async function setup(project = 'aisafetyindia-web') {
  const kit = await createKit({ mode: 'memory', start: NOW, seed: structuredClone(REAL) });
  const demo = D.createDemo({ db: kit.db, actorFor, projectId: () => project, now: () => NOW, logger: { info() {} } });
  return { kit, demo, db: kit.db };
}
const refused = (code, re) => (e) => e instanceof D.DemoError && e.code === code && re.test(e.message);

test('the live project is refused, before anything else; the test project is allowed', async () => {
  // aisafetyindia-nov2026 is the live project since 11 Nov 2026 (shared/sites.js); a project in no row is refused too
  for (const p of ['aisafetyindia-nov2026', null, '', 'someone-else']) {
    const { demo, db } = await setup(p);
    await assert.rejects(demo.load(ADMIN), refused('failed-precondition', /refused/));
    await assert.rejects(demo.clear(ADMIN), refused('failed-precondition', /refused/));
    assert.deepEqual(await demo.status(ADMIN), { available: false, loaded: false, people: 0 });
    assert.deepEqual(Object.keys(db.dump()).sort(), Object.keys(REAL).sort(), 'nothing written');
  }
  for (const p of ['aisafetyindia-web', 'demo-aisin']) {
    const { demo } = await setup(p);
    assert.equal((await demo.load(ADMIN)).loaded, true, p);
  }
});

test('the project id comes from the runtime', () => {
  assert.equal(D.projectIdOf({ GCLOUD_PROJECT: 'aisafetyindia-web' }), 'aisafetyindia-web');
  assert.equal(D.projectIdOf({ GOOGLE_CLOUD_PROJECT: 'aisafetyindia-nov2026' }), 'aisafetyindia-nov2026');
  assert.equal(D.projectIdOf({ FIREBASE_CONFIG: '{"projectId":"aisafetyindia-web"}' }), 'aisafetyindia-web');
  assert.equal(D.projectIdOf({}), null);
  assert.equal(D.LIVE_PROJECT, 'aisafetyindia-nov2026');
  assert.throws(() => D.assertNotLive(D.projectIdOf({ GCLOUD_PROJECT: 'aisafetyindia-nov2026' })), /live site/);
  assert.throws(() => D.assertNotLive('someone-else'), /not a test project/);
  assert.equal(D.assertNotLive(D.projectIdOf({ GCLOUD_PROJECT: 'aisafetyindia-web' })), 'aisafetyindia-web');
  assert.equal(D.assertNotLive('demo-aisin'), 'demo-aisin');
});

test('admins only: an operator or nobody is refused', async () => {
  const { demo } = await setup();
  await assert.rejects(demo.load(OPERATOR), refused('permission-denied', /Only an admin/));
  await assert.rejects(demo.clear(OPERATOR), refused('permission-denied', /Only an admin/));
  await assert.rejects(demo.load(null), refused('permission-denied', /Only an admin/));
});

test('the demo: week 3, every record demo: true, made-up people, test mode and dry runs, shapes as the schemas', () => {
  const d = D.buildDemo({ now: NOW, adminUid: ADMIN.uid });
  assert.equal(d.firstWeekStart, '2026-10-19');
  const at = (p) => d.docs.find((x) => x.path === p)?.data;
  assert.ok(d.docs.every((x) => x.data.demo === true));
  assert.ok(!d.docs.some((x) => /^(settings|staff|mail)\//.test(x.path)), 'no real collections');
  const users = d.docs.filter((x) => x.path.startsWith('users/'));
  assert.equal(users.length, d.people);
  assert.ok(users.every((u) => u.data.email.endsWith('@example.test') && !('password' in u.data)));
  const c = at('cohorts/demo-cohort');
  assert.equal(c.name, 'Demo cohort');
  assert.equal(c.testMode, true);
  assert.equal(c.createdBy, ADMIN.uid);
  for (const k of D.DEMO_DRY_RUN) assert.equal(c.dryRun[k], true, k);
  assert.deepEqual(at('cohortPrivate/demo-cohort').testRecipients, [], 'no address, so every email is skipped');
  // sessions 1 and 2 held (with the exceptions), session 3 this week
  assert.equal(at('sessions/demo-cohort-tech-a-s1').status, 'Held');
  assert.equal(at('sessions/demo-cohort-tech-a-s2').checkIn.result, 'Held');
  assert.equal(at('sessions/demo-cohort-tech-b-s2').status, 'Ended');
  assert.equal(at('sessions/demo-cohort-gov-f-s2').status, 'NotHeld');
  assert.equal(at('sessions/demo-cohort-tech-a-s3').status, 'Ended'); // Monday evening, before this Tuesday
  assert.equal(at('sessions/demo-cohort-tech-d-s3').status, 'Scheduled'); // Saturday
  assert.equal(at('sessions/demo-cohort-tech-a-s4').status, 'Scheduled');
  assert.ok(at('answers/demo-cohort-tech-a-s1_cast-p01'));
  assert.equal(at('marks/demo-cohort_cast-p20_2').value, 'Missed');
  assert.equal(at('members/demo-cohort_cast-p20').status, 'OutOfReach');
  assert.equal(at('members/demo-cohort_cast-p19').status, 'AtRisk');
  assert.equal(at('members/demo-cohort_cast-p03').status, 'Withdrew');
  assert.equal(at('approvals/removal_demo-cohort_cast-p20').state, 'Waiting');
  assert.equal(d.docs.filter((x) => x.path.startsWith('approvals/')).length, 6);
  assert.equal(at('offers/wl_demo-cohort_cast-p46_participant_1').state, 'Sent');
  assert.ok(d.docs.filter((x) => x.path.startsWith('outbox/')).every((x) => x.data.status === 'Sent' && x.data.testMode === true));

  const problems = [];
  const check = (path, schema, data) => {
    const r = schema.safeParse(data);
    if (!r.success) problems.push(`${path}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  };
  for (const { path, data } of d.docs) {
    const { demo, ...x } = data;
    const coll = path.split('/')[0];
    if (coll === 'cohorts') check(path, S.cohortConfig, x);
    else if (coll === 'users') check(path, userDoc, x);
    else if (coll === 'members') check(path, S.memberDoc, x);
    else if (coll === 'groups') check(path, S.groupDoc, x);
    else if (coll === 'sessions') check(path, S.sessionDoc, x);
    else if (coll === 'requests') check(path, S.requestDoc, x);
    else if (coll === 'windows') check(path, S.windowDoc, x);
    else if (coll === 'marks') check(path, S.markDoc, x);
    else if (coll === 'waitlists') check(path, S.waitlistEntryDoc, x);
    else if (coll === 'events') check(path, S.eventDoc, x);
    else if (coll === 'applications') {
      const { decision, decisionSentAt, ...created } = x;
      check(path, applicationDoc, { ...created, status: 'received' });
    } else if (coll === 'approvals') {
      const { mode, ...y } = x;
      check(path, S.approvalDoc, y);
    }
  }
  assert.deepEqual(problems, []);
});

test('load is idempotent; status counts the people; clear removes every demo record and nothing else', async () => {
  const { demo, db } = await setup();
  assert.deepEqual(await demo.status(ADMIN), { available: true, loaded: false, people: 0 });
  const first = await demo.load(ADMIN);
  const after1 = Object.keys(db.dump()).length;
  const second = await demo.load(ADMIN);
  assert.equal(Object.keys(db.dump()).length, after1, 'loading twice does not duplicate');
  assert.equal(first.written, second.written);
  assert.deepEqual(await demo.status(ADMIN), { available: true, loaded: true, people: first.people });

  // what the cohort system writes about the demo cohort later (no demo flag) goes with it
  await db.doc('approvals/noCheckin_later').set({ cohortId: 'demo-cohort', kind: 'noCheckin', state: 'Waiting' });
  await db.doc('cohortsPublic/demo-cohort').set({ name: 'Demo cohort' });

  const { deleted } = await demo.clear(ADMIN);
  assert.equal(deleted, after1 - Object.keys(REAL).length + 2);
  const left = db.dump();
  assert.deepEqual(Object.keys(left).sort(), Object.keys(REAL).sort(), 'only the real records are left');
  for (const [p, v] of Object.entries(REAL)) assert.deepEqual(left[p], v, p);
  assert.deepEqual(await demo.status(ADMIN), { available: true, loaded: false, people: 0 });
  assert.equal((await demo.clear(ADMIN)).deleted, 0);
});

test('a cohort id named like the demo but not flagged demo is never cleared by its id', async () => {
  const { demo, db } = await setup();
  await db.doc('cohorts/demo-cohort').set({ name: 'Somebody real' });
  await db.doc('members/demo-cohort_x').set({ cohortId: 'demo-cohort', uid: 'x' });
  await demo.clear(ADMIN);
  assert.ok(db.data('cohorts/demo-cohort'));
  assert.ok(db.data('members/demo-cohort_x'));
});
