// Cohort system v2 extra rules (2.11, G9): cohortsPublic, approvals, requests counts, settings/org, cohortStats,
// windows, marks, corrections, waitlists, offers, facilitators, decision batches and locks, cohortImports, and the
// server only collections. Emulator only (demo- project). From the repo root:
//   npm run test:rules
// The block lives in firebase/rules-draft/cohort-extra.rules until the coordinator pastes it into firestore.rules;
// while it is not pasted, this file splices it in above the end of the COHORT SYSTEM v2 section, so it runs either way.

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, Timestamp,
} from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

const MARK_EXTRA = 'COHORT SYSTEM v2 EXTRA';
const END_V2 = '    // ================================== end COHORT SYSTEM v2 ==================================';
function loadRules() {
  const rules = readFileSync(join(here, '..', 'firestore.rules'), 'utf8').replace(/\r\n/g, '\n');
  if (rules.includes(MARK_EXTRA)) return rules;
  const extra = readFileSync(join(here, '..', 'rules-draft', 'cohort-extra.rules'), 'utf8').replace(/\r\n/g, '\n');
  if (!rules.includes(END_V2)) throw new Error('firestore.rules has no end of the COHORT SYSTEM v2 section to splice into');
  return rules.replace(END_V2, `${extra.trimEnd()}\n${END_V2}`);
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const C2 = 'cohort-2';
const C3 = 'cohort-3';
const OLD = 'cohort-old';

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: loadRules() } });
});
after(async () => { await env?.cleanup(); });

const ts = (ms) => Timestamp.fromMillis(Date.now() + ms);
const staff = (role, email, extra = {}) => ({ role, canShortlist: false, email, addedBy: 'boss', at: Timestamp.now(), ...extra });
const op = (powers) => staff('operator', 'x@example.com', { powers });
const group = (cohortId, facs, mems) => ({ cohortId, trackId: 'technical', name: 'Group A', status: 'Running', facilitatorUids: facs,
  memberUids: mems, capacity: 8, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
const request = (cohortId, kind, requesterUid, status) => ({ cohortId, kind, status, requesterUid, payload: {}, version: 1,
  createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
const approval = (cohortId, kind, powerNeeded) => ({ cohortId, kind, subject: {}, payload: {}, state: 'Waiting', version: 1,
  ...(powerNeeded === undefined ? {} : { powerNeeded }), createdAt: Timestamp.now(), updatedAt: Timestamp.now() });

// collections no browser reads or writes (INTEGRATION T04, T10, T16, T19, T20, T21, T23, T25, T28, T29)
const SERVER_ONLY = ['jobs', 'jobRate', 'undoHolds', 'powerGrants', 'cohortCalendar', 'cohortSlack', 'outbox', 'answers',
  'feedbackPrivate', 'attendance', 'feedbackWindows', 'visits', 'checkins', 'digests', 'pushDevices',
  'pushPrefs', 'pushSends', 'rollovers'];   // G8 and T26 (merged by W3)

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const put = (p, d) => setDoc(doc(db, ...p.split('/')), d);
    await put(`cohorts/${C2}`, { name: 'Cohort 2', status: 'open', opensAt: ts(-DAY), closesAt: ts(30 * DAY), updatedAt: Timestamp.now() });
    await put(`cohorts/${C3}`, { name: 'Cohort 3', status: 'planning', system: 'v2' });
    await put(`cohorts/${OLD}`, { name: 'Old', status: 'archived', system: 'v2', accessEndsAt: ts(-DAY) });
    // admin, reviewer and operators: with and without each power the blocks below need
    await put('staff/boss', staff('admin', 'boss@example.com'));
    await put('staff/rev', staff('reviewer', 'rev@example.com'));
    await put('staff/op2', op({ [C2]: ['sessions', 'people', 'groups'] }));
    await put('staff/opSes', op({ [C2]: ['sessions'] }));
    await put('staff/opGrp', op({ [C2]: ['groups'] }));
    await put('staff/opAud2', op({ [C2]: ['auditRead'] }));
    await put('staff/opAll', op({ '*': ['groups', 'auditRead'] }));
    await put('staff/opOld', op({ [OLD]: ['sessions', 'people', 'groups', 'attendance', 'approve', 'decide'] }));
    await put('staff/opAtt', op({ [C2]: ['attendance'] }));
    await put('staff/opApAtt', op({ [C2]: ['approve', 'attendance'] }));
    await put('staff/opApDec', op({ [C2]: ['approve', 'decide'] }));
    await put('staff/opApOnly', op({ [C2]: ['approve'] }));
    await put('staff/opDec', op({ [C2]: ['decide'] }));
    await put('staff/opFull', op({ '*': ['review', 'decide', 'people', 'groups', 'sessions', 'attendance', 'emails', 'automations',
      'approve', 'certificates', 'testimonials', 'docs', 'settings', 'export', 'feedback', 'reports', 'growth', 'inviteOperators', 'auditRead'] }));
    // groups: fac leads grp-a with pat in it; fac2 and pat2 are in grp-b
    await put('groups/grp-a', group(C2, ['fac'], ['pat']));
    await put('groups/grp-b', group(C2, ['fac2'], ['pat2']));
    await put('groups/grp-c3', group(C3, ['fac3'], ['pat3']));
    await put('groups/grp-old', group(OLD, ['facO'], ['patO']));
    // requests (stage 1A shape)
    await put('requests/r1', request(C2, 'switchGroup', 'pat', 'Submitted'));
    await put('requests/r2', request(C2, 'substitute', 'fac', 'Open'));
    await put('requests/r3', request(C3, 'switchGroup', 'pat3', 'Submitted'));
    // the public projection
    await put(`cohortsPublic/${C3}`, { name: 'Cohort 3', status: 'open', homeZone: 'Asia/Kolkata', tracks: [{ id: 'technical', name: 'Technical' }] });
    // approvals: one power, a list of powers, another cohort, no powerNeeded, no cohort
    await put('approvals/ap-att', approval(C2, 'missedEmail', 'attendance'));
    await put('approvals/ap-dec', approval(C2, 'waitlistOffer', ['decide', 'approve']));
    await put('approvals/ap-c3', approval(C3, 'publishGroups', 'groups'));
    await put('approvals/ap-none', approval(C2, 'goLive'));
    await put('approvals/ap-old', approval(OLD, 'removal', 'people'));
    await put('approvals/ap-global', { kind: 'calendarFailed', subject: {}, payload: {}, state: 'Waiting', powerNeeded: 'sessions', version: 1 });
    // settings
    await put('settings/org', { name: 'AI Safety India', homeZone: 'Asia/Kolkata', adminCount: 2, connectors: { calendar: true, email: true, slack: false } });
    await put('settings/reminders', { enabled: true });
    // stats
    await put(`cohortStats/${C2}`, { tracks: { technical: { attendance: 0.9, feedback: 4.5 } }, updatedAt: Timestamp.now() });
    await put(`cohortStats/${C3}`, { tracks: {}, updatedAt: Timestamp.now() });
    await put(`cohortStats/${OLD}`, { tracks: {}, updatedAt: Timestamp.now() });
    // attendance engine (T24)
    await put('windows/s-a1', { cohortId: C2, sessionId: 's-a1', groupId: 'grp-a', trackId: 'technical', number: 1, state: 'Open', opensAt: ts(-HOUR), closesAt: ts(5 * HOUR) });
    await put('windows/s-old', { cohortId: OLD, sessionId: 's-old', groupId: 'grp-old', number: 1, state: 'Final' });
    await put(`marks/${C2}_pat_1`, { cohortId: C2, uid: 'pat', memberId: `${C2}_pat`, number: 1, value: 'Attended', final: false, version: 1 });
    await put(`marks/${C3}_pat3_1`, { cohortId: C3, uid: 'pat3', memberId: `${C3}_pat3`, number: 1, value: 'Missed', final: true, version: 1 });
    await put('corrections/cr1', { cohortId: C2, markId: `${C2}_pat_1`, memberId: `${C2}_pat`, number: 1, from: 'Missed', to: 'Attended', reason: 'Was on the call, checked', by: 'boss', at: Timestamp.now() });
    // waitlists, offers, facilitators (T12, T15) and T11's flat waitlist
    await put(`waitlists/${C2}_technical`, { cohortId: C2, trackId: 'technical', releasedAt: null });
    await put(`waitlists/${C2}_technical/entries/app9`, { cohortId: C2, trackId: 'technical', applicationId: 'app9', personId: 'pat9', rank: 1, state: 'Waiting' });
    await put(`waitlists/${C3}_technical/entries/app7`, { cohortId: C3, trackId: 'technical', applicationId: 'app7', personId: 'pat7', rank: 1, state: 'Waiting' });
    await put(`waitlist/${C2}_pat9`, { cohortId: C2, trackId: 'technical', uid: 'pat9', applicationId: 'app9', rank: 1, state: 'Waiting' });
    await put('offers/of1', { cohortId: C2, trackId: 'technical', personId: 'pat9', kind: 'waitlist', state: 'Sent', sentAt: Timestamp.now(), expiresAt: ts(2 * DAY) });
    await put(`facilitators/${C2}_fac9`, { cohortId: C2, trackId: 'technical', personId: 'fac9', applicationId: 'app8', state: 'Invited', invitedEmail: 'fac9@example.com' });
    await put('decisionBatches/b1', { cohortId: C2, trackId: 'technical', state: 'Held' });
    await put('decisionLocks/l1', { cohortId: C2, trackId: 'technical' });
    await put(`cohortImports/${C2}`, { state: 'Done', by: 'boss' });
    await put(`cohortImports/${C3}`, { state: 'Running', by: 'boss' });
    for (const c of SERVER_ONLY) await put(`${c}/x1`, { cohortId: C2, uid: 'pat', groupId: 'grp-a' });
  });
});

const as = (uid, verified = true) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: verified }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const read = (db, p) => getDoc(doc(db, ...p.split('/')));
const list = (db, coll, ...filters) => getDocs(query(collection(db, ...coll.split('/')), ...filters.map(([f, o, v]) => where(f, o, v))));
// every write a browser could try on one document
async function noWrites(db, p, data = { hacked: true }) {
  const parts = p.split('/');
  await no(setDoc(doc(db, ...parts), data));
  await no(updateDoc(doc(db, ...parts), data));
  await no(deleteDoc(doc(db, ...parts)));
  await no(addDoc(collection(db, ...parts.slice(0, -1)), data));
}
const EVERYONE = ['boss', 'opFull', 'op2', 'fac', 'pat', 'rev'];

// ---------- cohortsPublic ----------
describe('cohortsPublic', () => {
  test('anyone reads and lists it, signed out too', async () => {
    await ok(read(anon(), `cohortsPublic/${C3}`));
    await ok(getDocs(collection(anon(), 'cohortsPublic')));
    await ok(read(as('pat'), `cohortsPublic/${C3}`));
  });
  test('nobody writes it: only the cohortPublic function', async () => {
    for (const who of EVERYONE) await noWrites(as(who), `cohortsPublic/${C3}`, { name: 'Hacked' });
    await no(setDoc(doc(anon(), 'cohortsPublic', 'x'), { name: 'x' }));
  });
});

// ---------- approvals ----------
describe('approvals: the Needs you items', () => {
  test('admins read every item, with or without a cohort or powerNeeded', async () => {
    for (const id of ['ap-att', 'ap-dec', 'ap-c3', 'ap-none', 'ap-old', 'ap-global']) await ok(read(as('boss'), `approvals/${id}`));
    await ok(list(as('boss'), 'approvals', ['cohortId', '==', C2], ['state', '==', 'Waiting']));
  });
  test('an operator needs approve AND every power in powerNeeded, in that cohort', async () => {
    await ok(read(as('opApAtt'), 'approvals/ap-att'));
    await no(read(as('opApAtt'), 'approvals/ap-dec'));          // needs decide
    await ok(read(as('opApDec'), 'approvals/ap-dec'));          // list ['decide', 'approve']
    await no(read(as('opApDec'), 'approvals/ap-att'));
    await no(read(as('opAtt'), 'approvals/ap-att'));            // attendance without approve
    await no(read(as('opDec'), 'approvals/ap-dec'));            // decide without approve
    await no(read(as('opApOnly'), 'approvals/ap-att'));         // approve alone
    await no(read(as('opApAtt'), 'approvals/ap-c3'));           // another cohort
    await ok(read(as('opFull'), 'approvals/ap-c3'));            // '*' with approve and groups
  });
  test('an item with no powerNeeded or no cohort is for admins only', async () => {
    for (const who of ['opApOnly', 'opApAtt', 'opFull']) {
      await no(read(as(who), 'approvals/ap-none'));
      await no(read(as(who), 'approvals/ap-global'));
    }
  });
  test('closed cohort, unverified email: refused', async () => {
    await no(read(as('opOld'), 'approvals/ap-old'));
    await no(read(as('opApAtt', false), 'approvals/ap-att'));
  });
  test('operators never list approvals (RULES-ATTACK R2): the count comes from listApprovals', async () => {
    await no(list(as('opApAtt'), 'approvals', ['cohortId', '==', C2], ['powerNeeded', '==', 'attendance'], ['state', '==', 'Waiting']));
    await no(list(as('opApAtt'), 'approvals', ['cohortId', '==', C2], ['state', '==', 'Waiting']));
    await no(list(as('opFull'), 'approvals', ['cohortId', '==', C2]));
    await no(getDocs(collection(as('opApAtt'), 'approvals')));
  });
  test('an admin-only kind never reaches an operator, by list either (RULES-ATTACK R2)', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, 'staff', 'opGrow'), { role: 'operator', canShortlist: false, email: 'g@example.com', addedBy: 'boss', at: Timestamp.now(), powers: { [C2]: ['approve', 'growth'] } });
      await setDoc(doc(db, 'approvals', 'ap-badge'), { cohortId: C2, kind: 'ambassadorBadge', powerNeeded: 'growth', state: 'Waiting', version: 1 });
    });
    await no(list(as('opGrow'), 'approvals', ['cohortId', '==', C2], ['powerNeeded', '==', 'growth'], ['state', '==', 'Waiting']));
    await no(read(as('opGrow'), 'approvals/ap-badge'));
    await ok(read(as('boss'), 'approvals/ap-badge'));
  });
  test('facilitators, participants, reviewers and strangers read none', async () => {
    for (const who of ['fac', 'pat', 'rev']) await no(read(as(who), 'approvals/ap-att'));
    await no(read(anon(), 'approvals/ap-att'));
    await no(list(as('pat'), 'approvals', ['cohortId', '==', C2]));
  });
  test('a guessed id that does not exist is refused, admins included', async () => {
    await no(read(as('boss'), 'approvals/x'));
  });
  test('nobody writes an approval: the server decides them', async () => {
    for (const who of EVERYONE) await noWrites(as(who), 'approvals/ap-att', { state: 'Done' });
  });
});

// ---------- requests: no operator lists (RULES-ATTACK R6) ----------
describe('requests: operators do not list a cohort', () => {
  test('an operator list is refused whatever the power; admins still list', async () => {
    for (const who of ['op2', 'opSes', 'opGrp']) await no(list(as(who), 'requests', ['cohortId', '==', C2]));
    await no(list(as('opSes'), 'requests', ['cohortId', '==', C2], ['kind', '==', 'switchGroup']));
    await no(list(as('opAll'), 'requests', ['cohortId', '==', C3]));
    await ok(list(as('boss'), 'requests', ['cohortId', '==', C3]));
  });
  test('a single get still needs the power for the kind (stage 1A)', async () => {
    await no(read(as('opSes'), 'requests/r1'));
    await no(read(as('opGrp'), 'requests/r2'));
    await ok(read(as('opGrp'), 'requests/r1'));
    await ok(read(as('opSes'), 'requests/r2'));
  });
  test('members and strangers list nothing; nobody writes', async () => {
    for (const who of ['pat', 'fac']) await no(list(as(who), 'requests', ['cohortId', '==', C2]));
    await no(list(anon(), 'requests', ['cohortId', '==', C2]));
    await noWrites(as('op2'), 'requests/r1', { status: 'Approved' });
  });
});

// ---------- settings/org ----------
describe('settings/org: admins only in the rules (operators use orgSettings, RULES-ATTACK R5)', () => {
  test('admins read settings/org; operators, members and strangers do not', async () => {
    await ok(read(as('boss'), 'settings/org'));
    for (const who of ['op2', 'opSes', 'opApOnly', 'opAll', 'opFull', 'fac', 'pat', 'rev']) await no(read(as(who), 'settings/org'));
    await no(read(anon(), 'settings/org'));
    await no(getDocs(collection(as('op2'), 'settings')));
  });
  test('nobody writes settings/org from a browser, admins included (G1: the server does); admins still write others', async () => {
    for (const who of ['op2', 'opFull']) await noWrites(as(who), 'settings/org', { homeZone: 'UTC' });
    await no(setDoc(doc(as('boss'), 'settings', 'org'), { homeZone: 'UTC' }));
    await no(updateDoc(doc(as('boss'), 'settings', 'org'), { homeZone: 'UTC' }));
    await no(deleteDoc(doc(as('boss'), 'settings', 'org')));
    await ok(setDoc(doc(as('boss'), 'settings', 'reminders'), { enabled: false }, { merge: true }));
  });
});

// ---------- cohortStats ----------
describe('cohortStats', () => {
  test('admins and operators with people, groups, reports or attendance in that cohort', async () => {
    await ok(read(as('opAtt'), `cohortStats/${C2}`));
    await ok(read(as('boss'), `cohortStats/${C2}`));
    await ok(read(as('op2'), `cohortStats/${C2}`));
    await ok(read(as('opGrp'), `cohortStats/${C2}`));
    await ok(read(as('opAll'), `cohortStats/${C3}`));
  });
  test('refused: other powers, another cohort, closed cohort, members, strangers', async () => {
    await no(read(as('opSes'), `cohortStats/${C2}`));
    await no(read(as('op2'), `cohortStats/${C3}`));
    await no(read(as('opOld'), `cohortStats/${OLD}`));
    for (const who of ['fac', 'pat', 'rev']) await no(read(as(who), `cohortStats/${C2}`));
    await no(read(anon(), `cohortStats/${C2}`));
  });
  test('nobody writes it', async () => {
    for (const who of EVERYONE) await noWrites(as(who), `cohortStats/${C2}`);
  });
});

// ---------- windows ----------
describe('windows: the feedback window', () => {
  test("team with attendance or sessions, and the group's facilitators and members", async () => {
    for (const who of ['boss', 'opAtt', 'opSes', 'op2', 'fac', 'pat']) await ok(read(as(who), 'windows/s-a1'));
  });
  test('refused: other groups, other powers, closed cohort, strangers', async () => {
    for (const who of ['fac2', 'pat2', 'pat3', 'opAud2', 'opAll', 'opApOnly', 'rev']) await no(read(as(who), 'windows/s-a1'));
    await no(read(as('opOld'), 'windows/s-old'));
    await no(read(anon(), 'windows/s-a1'));
  });
  test('nobody writes a window', async () => {
    for (const who of EVERYONE) await noWrites(as(who), 'windows/s-a1', { state: 'Open', extendedUntil: ts(DAY) });
  });
});

// ---------- marks ----------
describe('marks: attendance', () => {
  test('the person reads their own; team with attendance reads the cohort', async () => {
    await ok(read(as('pat'), `marks/${C2}_pat_1`));
    await ok(list(as('pat'), 'marks', ['uid', '==', 'pat']));
    await ok(read(as('opAtt'), `marks/${C2}_pat_1`));
    await ok(list(as('opAtt'), 'marks', ['cohortId', '==', C2]));
    await ok(read(as('boss'), `marks/${C3}_pat3_1`));
  });
  test('refused: another person, a facilitator, other powers, another cohort', async () => {
    await no(read(as('pat2'), `marks/${C2}_pat_1`));
    await no(list(as('pat'), 'marks', ['cohortId', '==', C2]));
    await no(read(as('fac'), `marks/${C2}_pat_1`));
    for (const who of ['op2', 'opSes', 'opApOnly', 'rev']) await no(read(as(who), `marks/${C2}_pat_1`));
    await no(read(as('opAtt'), `marks/${C3}_pat3_1`));
    await no(list(as('opAtt'), 'marks', ['cohortId', '==', C3]));
    await no(read(anon(), `marks/${C2}_pat_1`));
  });
  test('nobody writes a mark, the person included', async () => {
    for (const who of [...EVERYONE, 'opAtt']) await noWrites(as(who), `marks/${C2}_pat_1`, { value: 'Attended', final: true });
  });
});

// ---------- corrections ----------
describe('corrections', () => {
  test('admins and operators with attendance in that cohort', async () => {
    await ok(read(as('boss'), 'corrections/cr1'));
    await ok(read(as('opAtt'), 'corrections/cr1'));
    await ok(list(as('opAtt'), 'corrections', ['cohortId', '==', C2]));
  });
  test('refused: the person, facilitators, other powers, strangers', async () => {
    for (const who of ['pat', 'fac', 'op2', 'opSes', 'opAll', 'rev']) await no(read(as(who), 'corrections/cr1'));
    await no(read(anon(), 'corrections/cr1'));
  });
  test('a correction is made only through the server', async () => {
    for (const who of [...EVERYONE, 'opAtt']) await noWrites(as(who), 'corrections/cr1', { to: 'Missed' });
  });
});

// ---------- waitlists ----------
describe('waitlists', () => {
  test('team with people or decide reads the list and its entries', async () => {
    for (const who of ['boss', 'op2', 'opDec']) {
      await ok(read(as(who), `waitlists/${C2}_technical`));
      await ok(read(as(who), `waitlists/${C2}_technical/entries/app9`));
      await ok(list(as(who), `waitlists/${C2}_technical/entries`, ['cohortId', '==', C2]));
      await ok(read(as(who), `waitlist/${C2}_pat9`));
    }
  });
  test('the person never reads their entry or rank; nor facilitators, other powers or strangers', async () => {
    for (const who of ['pat9', 'pat', 'fac', 'opSes', 'opGrp', 'opApOnly', 'rev']) {
      await no(read(as(who), `waitlists/${C2}_technical/entries/app9`));
      await no(read(as(who), `waitlist/${C2}_pat9`));
    }
    await no(read(anon(), `waitlists/${C2}_technical`));
  });
  test('another cohort is refused', async () => {
    await no(read(as('op2'), `waitlists/${C3}_technical/entries/app7`));
    await no(read(as('opDec'), `waitlists/${C3}_technical/entries/app7`));
  });
  test('nobody writes a waitlist: rank and order go through the server', async () => {
    for (const who of [...EVERYONE, 'opDec']) {
      await noWrites(as(who), `waitlists/${C2}_technical/entries/app9`, { rank: 9 });
      await noWrites(as(who), `waitlists/${C2}_technical`, { pausedAt: ts(0) });
      await noWrites(as(who), `waitlist/${C2}_pat9`, { rank: 9 });
    }
  });
});

// ---------- offers ----------
describe('offers', () => {
  test('the person reads their own offer; team with people or decide', async () => {
    await ok(read(as('pat9'), 'offers/of1'));
    await ok(list(as('pat9'), 'offers', ['personId', '==', 'pat9']));
    for (const who of ['boss', 'op2', 'opDec']) await ok(read(as(who), 'offers/of1'));
  });
  test("refused: someone else's offer, other powers, strangers", async () => {
    await no(read(as('pat'), 'offers/of1'));
    await no(list(as('pat'), 'offers', ['cohortId', '==', C2]));
    for (const who of ['fac', 'opSes', 'opAtt', 'opApOnly', 'rev']) await no(read(as(who), 'offers/of1'));
    await no(read(anon(), 'offers/of1'));
  });
  test('nobody writes an offer: Confirm and Decline go through the server', async () => {
    for (const who of [...EVERYONE, 'pat9']) await noWrites(as(who), 'offers/of1', { state: 'Confirmed' });
  });
});

// ---------- facilitators ----------
describe('facilitators', () => {
  test('the person and team with people (the record holds an email)', async () => {
    await ok(read(as('fac9'), `facilitators/${C2}_fac9`));
    await ok(read(as('boss'), `facilitators/${C2}_fac9`));
    await ok(read(as('op2'), `facilitators/${C2}_fac9`));
  });
  test('refused: decide alone, other people, strangers', async () => {
    for (const who of ['opDec', 'opSes', 'fac', 'pat', 'rev']) await no(read(as(who), `facilitators/${C2}_fac9`));
    await no(read(anon(), `facilitators/${C2}_fac9`));
  });
  test('nobody writes one', async () => {
    for (const who of [...EVERYONE, 'fac9']) await noWrites(as(who), `facilitators/${C2}_fac9`, { state: 'Accepted' });
  });
});

// ---------- decision batches and locks ----------
describe('decisionBatches and decisionLocks', () => {
  test('admins and operators with decide', async () => {
    for (const who of ['boss', 'opDec', 'opApDec']) {
      await ok(read(as(who), 'decisionBatches/b1'));
      await ok(read(as(who), 'decisionLocks/l1'));
    }
  });
  test('refused: people, approve alone, members, strangers', async () => {
    for (const who of ['op2', 'opApOnly', 'fac', 'pat', 'rev']) {
      await no(read(as(who), 'decisionBatches/b1'));
      await no(read(as(who), 'decisionLocks/l1'));
    }
    await no(read(anon(), 'decisionBatches/b1'));
  });
  test('nobody writes them', async () => {
    for (const who of [...EVERYONE, 'opDec']) {
      await noWrites(as(who), 'decisionBatches/b1', { state: 'Sent' });
      await noWrites(as(who), 'decisionLocks/l1', { heldBy: who });
    }
  });
});

// ---------- cohortImports ----------
describe('cohortImports', () => {
  test('admins and operators with people in that cohort', async () => {
    await ok(read(as('boss'), `cohortImports/${C3}`));
    await ok(read(as('op2'), `cohortImports/${C2}`));
  });
  test('refused: another cohort, other powers, members', async () => {
    await no(read(as('op2'), `cohortImports/${C3}`));
    for (const who of ['opSes', 'opDec', 'fac', 'pat', 'rev']) await no(read(as(who), `cohortImports/${C2}`));
    await no(read(anon(), `cohortImports/${C2}`));
  });
  test('nobody writes the run record or lock', async () => {
    for (const who of EVERYONE) await noWrites(as(who), `cohortImports/${C2}`, { state: 'Running' });
  });
});

// ---------- server only ----------
describe('server only collections', () => {
  for (const c of SERVER_ONLY) {
    test(`${c}: no browser reads or writes, admins and the person included`, async () => {
      for (const who of [...EVERYONE, 'opAtt']) {
        await no(read(as(who), `${c}/x1`));
        await no(getDocs(query(collection(as(who), c), where('cohortId', '==', C2))));
        await noWrites(as(who), `${c}/x1`);
      }
      await no(getDocs(query(collection(as('pat'), c), where('uid', '==', 'pat'))));
      await no(read(anon(), `${c}/x1`));
    });
  }
});

// ---------- attacks ----------
describe('attacks', () => {
  test('a forged admin or operator claim on the token opens nothing here', async () => {
    const forged = env.authenticatedContext('mallory', { email: 'm@example.com', email_verified: true, admin: false, operator: true, powers: { '*': ['approve', 'attendance'] } }).firestore();
    await no(read(forged, 'approvals/ap-att'));
    await no(read(forged, `marks/${C2}_pat_1`));
    await no(read(forged, 'settings/org'));
    await no(list(forged, 'requests', ['cohortId', '==', C2]));
  });
  test('an operator cannot widen their own grant to reach approvals', async () => {
    await no(updateDoc(doc(as('opApOnly'), 'staff', 'opApOnly'), { powers: { [C2]: ['approve', 'attendance'] } }));
    await no(read(as('opApOnly'), 'approvals/ap-att'));
  });
  test('a person cannot read another mark or offer by naming the uid in a query', async () => {
    await no(list(as('pat2'), 'marks', ['uid', '==', 'pat']));
    await no(list(as('pat'), 'offers', ['personId', '==', 'pat9']));
  });
});
