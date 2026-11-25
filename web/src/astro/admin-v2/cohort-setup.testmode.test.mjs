// Cohort setup, test mode and dry run (G18): node --test src/astro/admin-v2/cohort-setup.testmode.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cohortConfig } from '../../../../shared/schemas/cohort.js';
import * as jobs from '../../../../firebase/functions/src/cohort/jobs.js';
import * as L from './cohort-setup.logic.js';
import * as T from './cohort-setup.testmode.js';
import { liveStore, mockStore, orgFrom } from './cohort-setup.data.js';

const base = () => L.newCohort({ name: 'Cohort 9', number: 9 });
const valid = (c) => {
  const r = cohortConfig.safeParse(c);
  assert.equal(r.success, true, JSON.stringify(r.error?.issues));
};

test('test mode is on by default, and reads exactly as jobs.js testModeOn and dryRunOn do', () => {
  const c = base();
  assert.equal(T.testState(c).on, true);
  const shapes = [undefined, true, false, { all: false }, { all: true, 'auto.welcome': false }, { 'auto.welcome': false }];
  for (const tm of shapes) {
    const x = { ...c, testMode: tm, dryRun: { 'auto.welcome': true } };
    for (const key of [null, 'auto.welcome', 'auto.missedEmail']) assert.equal(T.testModeOn(x, key), jobs.testModeOn(x, key), JSON.stringify([tm, key]));
    for (const key of ['auto.welcome', 'auto.missedEmail']) assert.equal(T.dryRunOn(x, key), jobs.dryRunOn(x, key));
  }
  assert.deepEqual(T.testState({ testMode: { all: true, 'auto.welcome': false } }).exceptions, ['auto.welcome']);
});

test('switches: off writes false, on removes the field (absent = on), dry runs per automation, all schema valid', () => {
  let c = { ...base(), testRecipients: ['team@example.org'] };
  c = T.setTestMode(c, false);
  assert.equal(c.testMode, false);
  assert.equal(jobs.testModeOn(c, 'auto.welcome'), false);
  valid(c);
  c = T.setTestMode({ ...c, testMode: { all: false, 'auto.welcome': true } }, true);
  assert.equal('testMode' in c, false);
  c = T.setDryRun(c, 'auto.missedEmail', true);
  assert.deepEqual(c.dryRun, { 'auto.missedEmail': true });
  assert.equal(jobs.dryRunOn(c, 'auto.missedEmail'), true);
  valid(c);
  c = T.setDryRun(c, 'auto.missedEmail', false);
  assert.equal('dryRun' in c, false);
  assert.throws(() => T.setDryRun(c, 'auto.nothing', true), /Not an automation/);
  assert.throws(() => T.setDryRun(c, 'groupMax', true), /Not an automation/);
});

test('team addresses: parsed, cleaned, checked; test mode on needs at least one, and the mail goes only to them', () => {
  const r = T.parseRecipients('A@Example.org, b@example.org\nnot-an-address  a@example.org');
  assert.deepEqual(r.emails, ['a@example.org', 'b@example.org']);
  assert.deepEqual(r.bad, ['not-an-address']);
  const c = base();
  assert.match(T.testProblems(c)[0].message, /at least one team address/);
  assert.deepEqual(T.testProblems(T.setTestMode(c, false)), []);
  const withTeam = T.setRecipients(c, r.emails);
  assert.deepEqual(T.testProblems(withTeam), []);
  valid(withTeam);
  const many = T.setRecipients(c, Array.from({ length: 21 }, (_, i) => `t${i}@example.org`));
  assert.match(T.testProblems(many)[0].message, /At most 20/);
  // jobs.js sends to cohort.testRecipients by default
  const runnerMsg = jobs.testModeMessage({ to: ['someone@example.org'], subject: 'Welcome' }, withTeam.testRecipients);
  assert.deepEqual(runnerMsg.to, ['a@example.org', 'b@example.org']);
  assert.equal(runnerMsg.subject, 'TEST: Welcome');
  assert.equal('testRecipients' in T.setRecipients(withTeam, []), false);
});

test('who: automations power turns it on and edits; only an admin turns it off (Go live); closed cohorts never', () => {
  const c = base();
  assert.deepEqual(T.testAbilities({ admin: true, powers: [] }, c), { edit: true, goLive: true });
  assert.deepEqual(T.testAbilities({ admin: false, powers: ['automations'] }, c), { edit: true, goLive: false });
  assert.deepEqual(T.testAbilities({ admin: false, powers: ['settings'] }, c), { edit: false, goLive: false });
  assert.deepEqual(T.testAbilities({ admin: true }, { ...c, status: 'Closed' }), { edit: false, goLive: false });
  assert.deepEqual(T.testAbilities(null, c), { edit: false, goLive: false });
});

test('changes and patch: only the three fields, null removes; T09 changes and patchFor never see them', () => {
  const before = base();
  let after = T.setTestMode(T.setRecipients(before, ['a@example.org']), false);
  after = T.setDryRun(after, 'auto.welcome', true);
  assert.deepEqual(T.testChanges(before, after).map((x) => x.key), ['testMode', 'testRecipients', 'dryRun']);
  assert.deepEqual(T.testPatch(before, after), { testMode: false, testRecipients: ['a@example.org'], dryRun: { 'auto.welcome': true } });
  assert.deepEqual(T.testPatch(after, T.setTestMode(after, true)), { testMode: null });
  assert.equal(T.goesLive(before, after), true);
  assert.equal(T.goesLive(after, before), false);
  assert.deepEqual(L.changes(before, after), []);
  assert.deepEqual(L.patchFor(before, after), {});
  assert.equal(T.describeTest(T.testChanges(before, after), after), 'Test mode off: real emails, Team addresses, Dry runs');
});

/* ---------- REVIEW-CODE-3 M2 ---------- */

test('M2: turning test mode off for any one automation is Go live, admin only', () => {
  const before = base();
  const oneOff = { ...before, testMode: { all: true, 'auto.decisionBatch': false } };
  assert.equal(jobs.testModeOn(oneOff, 'auto.decisionBatch'), false, 'jobs.js sends real email for that one');
  assert.equal(T.goesLive(before, oneOff), true);
  assert.equal(T.goesLive(before, { ...before, testMode: { all: false, 'auto.welcome': true } }), true, 'every other automation goes live');
  assert.equal(T.goesLive(oneOff, { ...before, testMode: { all: false } }), true);
  assert.equal(T.goesLive(oneOff, before), false, 'back on is not Go live');
  assert.equal(T.goesLive(before, { ...before, testMode: { all: true, 'auto.x': true } }), false);
  // on unless every part is off
  assert.equal(T.testModeAnyOn(oneOff), true);
  assert.equal(T.testModeAnyOn({ testMode: { all: false, 'auto.welcome': true } }), true);
  assert.equal(T.testModeAnyOn({ testMode: { all: false } }), false);
  assert.equal(T.testModeAnyOn({ testMode: false }), false);
  assert.equal(T.testModeAnyOn({}), true);
  // who may save it
  const op = { admin: false, powers: ['automations'] };
  assert.equal(T.testSaveAllowed(op, before, oneOff), false);
  assert.equal(T.testSaveAllowed({ admin: true, powers: [] }, before, oneOff), true);
  assert.equal(T.testSaveAllowed(op, oneOff, before), true, 'an operator may turn it back on');
  assert.equal(T.testSaveAllowed({ admin: false, powers: ['settings'] }, oneOff, before), false);
});

test('M2: the mock refuses an operator going live for one automation', async () => {
  const mock = { org: {}, admin: { uid: 'a', admin: true }, operator: { uid: 'o', admin: false, powersByCohort: { c: ['automations'] } }, cohorts: [{ id: 'c', name: 'C' }] };
  await assert.rejects(mockStore(mock, { as: 'operator' }).saveTest('c', { testMode: { all: true, 'auto.decisionBatch': false } }), /Only an admin/);
  await mockStore(mock, { as: 'operator' }).saveTest('c', { testRecipients: ['t@example.org'] });
});

test('M2: an admin test mode save only goes through cohortSetup, never a direct write', async () => {
  const writes = [];
  const calls = [];
  const refusal = { 'not-deployed': { code: 'functions/not-found' }, badRequest: { code: 'functions/invalid-argument', details: { reason: 'badRequest' } } };
  let fail = 'not-deployed';
  const fake = {
    app: {},
    db: {},
    auth: { currentUser: { uid: 'a', getIdTokenResult: async () => ({ claims: { admin: true } }) } },
    F: {
      doc: (...p) => p.slice(1).join('/'),
      collection: (...p) => p.slice(1).join('/'),
      getDoc: async () => ({ exists: () => false }),
      getDocs: async () => ({ docs: [] }),
      updateDoc: async (...a) => writes.push(a),
      setDoc: async (...a) => writes.push(a),
      runTransaction: async () => writes.push('tx'),
      serverTimestamp: () => 'now',
      deleteField: () => 'del',
    },
    Fn: {
      getFunctions: () => ({}),
      httpsCallable: (f, name) => async (data) => {
        calls.push([name, data]);
        if (name === 'orgSettings') return { data: {} };
        throw Object.assign(new Error(fail), refusal[fail]);
      },
    },
  };
  const s = liveStore({ firebase: async () => fake });
  assert.equal((await s.load()).actor.admin, true);
  await assert.rejects(s.saveTest('c', { testMode: false }, { reason: 'Test mode off: real emails' }), (e) => e.code === 'not-deployed');
  fail = 'badRequest';
  await assert.rejects(s.saveTest('c', { testRecipients: Array(25).fill('a@example.org') }), /badRequest/);
  assert.deepEqual(writes, [], 'no direct write of cohorts/{id}');
  assert.deepEqual(calls.filter((c) => c[0] === 'cohortSetup').map((c) => c[1].op), ['testMode', 'testMode']);
});

test('the warning before test mode goes off is plain, names the cohort and counts the people', () => {
  const w = T.offWarning({ name: 'Cohort 9' }, { technical: 24, governance: 18 });
  assert.equal(w.title, 'Turn test mode off?');
  assert.match(w.lines[0], /Cohort 9/);
  assert.match(w.lines[0], /real emails/);
  assert.match(w.lines[1], /42 people/);
  assert.match(T.offWarning({ name: 'X' }).lines[1], /Anyone who applies/);
  assert.equal(w.confirm, 'Turn off test mode');
});

test('stores: the org comes from orgSettings (settings/org), and the mock saves the test fields', async () => {
  assert.deepEqual(orgFrom({ homeZone: 'Europe/London', settings: { testTeamEmails: ['a@example.org', 3] } }), { homeZone: 'Europe/London', name: '', teamEmails: ['a@example.org'] });
  assert.deepEqual(orgFrom(null), { homeZone: null, name: '', teamEmails: [] });
  const mock = { org: { homeZone: 'Europe/London' }, admin: { uid: 'a', admin: true }, operator: { uid: 'o', admin: false, powersByCohort: { c: ['automations'] } }, cohorts: [{ id: 'c', name: 'C' }] };
  const s = mockStore(mock);
  await s.saveTest('c', { testMode: false, dryRun: { 'auto.welcome': true } });
  assert.deepEqual((await s.load()).cohorts[0].testMode, false);
  await s.saveTest('c', { testMode: null });
  assert.equal('testMode' in (await s.load()).cohorts[0], false);
  await assert.rejects(mockStore(mock, { as: 'operator' }).saveTest('c', { testMode: false }), /Only an admin/);
  const src = readFileSync(fileURLToPath(new URL('./cohort-setup.data.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, /collection\(db, 'orgs'\)/, 'the partner organisations directory is not this org');
  assert.match(src, /'orgSettings'/);
});

test('no em or en dash, no hard-coded date or zone in the test mode files', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  for (const f of ['cohort-setup.testmode.js', 'cohort-setup.view.js', 'cohort-setup.data.js']) {
    const text = readFileSync(dir + f, 'utf8');
    assert.doesNotMatch(text, /[—–]/, f);
    assert.doesNotMatch(text, /\b20\d\d-\d\d-\d\d\b/, f);
    assert.doesNotMatch(text, /Asia\/Kolkata/, f);
  }
});
