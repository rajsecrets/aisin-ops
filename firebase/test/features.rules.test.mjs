// Firestore rules tests for the collections added with features #9 (analytics), #11 (uptime status) and #16
// (instant emails, submissions). Emulator only (demo-aisin). Run from the repo root: npm run test:rules

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'analyticsDaily', '2026-10-20'), { date: '2026-10-20', views: 10, arrivals: 4 });
    await setDoc(doc(db, 'analyticsTest', '2026-10-20'), { date: '2026-10-20', views: 1 });
    await setDoc(doc(db, 'status', 'current'), { everyMinutes: 5 });
    await setDoc(doc(db, 'incidents', 'site-live-202610200835'), { kind: 'site' });
    await setDoc(doc(db, 'mailQuota', '2026-10-20'), { team: 1 });
    await setDoc(doc(db, 'private', 'mail'), { user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, password: { v: 1, alg: 'aes-256-gcm', iv: 'x', tag: 'y', ct: 'z' } });
    await setDoc(doc(db, 'settings', 'mailStatus'), { state: 'connected', user: 'team@example.org', passwordSaved: true });
    await setDoc(doc(db, 'mailCounters', '2026-10-20'), { sent: 3 });
    await setDoc(doc(db, 'submissions', sid('old')), sub({ consents: { privacy: true, at: Timestamp.now() }, createdAt: Timestamp.now() }));
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid = 'alice') => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const admin = () => env.authenticatedContext('boss', { email: 'boss@example.com', email_verified: true, admin: true }).firestore();
const reviewer = () => env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: true, reviewer: true }).firestore();
// v2.10 Y6 (red team B7): an Inbox change with its audit entry in the same batch, as firebase-admin-db.js setSubmission writes it
const audited = (db, uid, id, patch, entry = {}) => {
  const b = writeBatch(db), a = doc(collection(db, 'auditLog'));
  b.update(doc(db, 'submissions', id), { ...patch, updatedAt: serverTimestamp(), lastAuditId: a.id });
  b.set(a, { actor: uid, action: 'submission', subId: id, ...('status' in patch ? { to: patch.status } : {}), ...entry, at: serverTimestamp() });
  return b.commit();
};
const unverifiedAdmin = () => env.authenticatedContext('boss2', { email: 'boss2@example.com', email_verified: false, admin: true }).firestore();

function sub(o = {}) {
  return {
    type: 'advising', status: 'new', name: 'Priya Raghavan', email: 'priya@example.com',
    answers: { basedIn: 'Pune, India', stage: 'Early career', side: 'Technical', done: 'Reading.', stuck: 'Which path?' },
    consents: { privacy: true, updates: false, at: serverTimestamp() }, page: '/career-advising', ref: 'ADV-4K7Q',
    createdAt: serverTimestamp(), ...o,
  };
}

describe('analyticsDaily and analyticsTest', () => {
  test('admins read; reviewers, users and visitors do not', async () => {
    await assertSucceeds(getDoc(doc(admin(), 'analyticsDaily', '2026-10-20')));
    await assertSucceeds(getDocs(collection(admin(), 'analyticsDaily')));
    await assertSucceeds(getDoc(doc(admin(), 'analyticsTest', '2026-10-20')));
    for (const db of [reviewer(), user(), anon(), unverifiedAdmin()]) {
      await assertFails(getDoc(doc(db, 'analyticsDaily', '2026-10-20')));
      await assertFails(getDoc(doc(db, 'analyticsTest', '2026-10-20')));
    }
  });
  test('no client writes, not even an admin', async () => {
    for (const db of [admin(), user(), anon()]) {
      await assertFails(setDoc(doc(db, 'analyticsDaily', '2026-10-21'), { views: 1 }));
      await assertFails(updateDoc(doc(db, 'analyticsDaily', '2026-10-20'), { views: 999 }));
      await assertFails(deleteDoc(doc(db, 'analyticsDaily', '2026-10-20')));
      await assertFails(setDoc(doc(db, 'analyticsTest', '2026-10-21'), { views: 1 }));
    }
  });
});

describe('status, incidents and mailQuota', () => {
  test('staff read status and incidents; others do not', async () => {
    for (const db of [admin(), reviewer()]) {
      await assertSucceeds(getDoc(doc(db, 'status', 'current')));
      await assertSucceeds(getDocs(collection(db, 'incidents')));
    }
    for (const db of [user(), anon(), unverifiedAdmin()]) {
      await assertFails(getDoc(doc(db, 'status', 'current')));
      await assertFails(getDoc(doc(db, 'incidents', 'site-live-202610200835')));
    }
  });
  test('nobody writes them from a browser; mailQuota is not even readable', async () => {
    await assertFails(setDoc(doc(admin(), 'status', 'current'), { everyMinutes: 1 }));
    await assertFails(updateDoc(doc(admin(), 'incidents', 'site-live-202610200835'), { endedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(admin(), 'incidents', 'site-live-202610200835')));
    await assertFails(getDoc(doc(admin(), 'mailQuota', '2026-10-20')));
    await assertFails(setDoc(doc(anon(), 'mailQuota', '2026-10-20'), { team: 0 }));
  });
});

describe('submissions: public create with a strict shape', () => {
  test('a visitor with no account sends each of the four forms', async () => {
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('a1')), sub()));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('v1')), sub({ type: 'volunteer', ref: 'VOL-AB12', page: '/hiring/open', answers: { role: 'not-sure-yet', hours: '3 to 5', city: 'Delhi', link: 'https://x.in', background: 'x' } })));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('p1')), sub({ type: 'project', ref: 'PRJ-AB12', answers: { kind: 'Research', title: 'T', question: 'Q', doneLooksLike: 'A paper.', role: 'Student' } })));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('o1')), sub({ type: 'org', ref: 'ORG-AB12', answers: { orgName: 'Lab', kind: 'Research', city: 'Pune', website: 'https://lab.in', oneLine: 'x', role: 'Founder', listOk: true } })));
  });
  test('signed in: may add their own uid, never someone else\'s', async () => {
    await assertSucceeds(setDoc(doc(user(), 'submissions', sid('a2')), sub({ uid: 'alice' })));
    await assertFails(setDoc(doc(user(), 'submissions', sid('a3')), sub({ uid: 'bob' })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('a4')), sub({ uid: 'alice' })));
  });
  test('refused: wrong status, type, email, extra fields, staff fields, client times', async () => {
    const bad = [
      sub({ status: 'done' }), sub({ type: 'newsletter' }), sub({ email: 'not-an-email' }), sub({ email: 'a@b.c, d@e.f' }),
      sub({ name: '' }), sub({ name: 'x'.repeat(101) }), sub({ assignee: 'boss' }), sub({ updatedAt: serverTimestamp() }),
      sub({ extra: 1 }), sub({ createdAt: Timestamp.fromMillis(0) }), sub({ consents: { privacy: false, at: serverTimestamp() } }),
      sub({ consents: { privacy: true, at: Timestamp.fromMillis(0) } }), sub({ ref: 'VOL-AB12' }), sub({ ref: 'adv-1' }),
      sub({ page: 'p'.repeat(201) }),
    ];
    for (const [i, d] of bad.entries()) await assertFails(setDoc(doc(anon(), 'submissions', sid(`b${i}`)), d));
    const { consents, ...noConsents } = sub();
    await assertFails(setDoc(doc(anon(), 'submissions', sid('b-nc')), noConsents));
  });
  test('refused: answers outside the type, or too long', async () => {
    await assertFails(setDoc(doc(anon(), 'submissions', sid('c1')), sub({ answers: { ...sub().answers, role: 'Events' } })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('c2')), sub({ answers: { ...sub().answers, stuck: 'x'.repeat(4001) } })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('c3')), sub({ answers: { ...sub().answers, stuck: 5 } })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('c4')), sub({ answers: 'all of it' })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('c5')), sub({ type: 'org', ref: 'ORG-AB12', answers: { listOk: 'yes' } })));
  });
  test('a role page application (/hiring/<slug>): the role questions are allowed, with their own limits', async () => {
    const role = (answers) => sub({ type: 'volunteer', ref: 'VOL-AB12', page: '/hiring/video-editor', answers: { role: 'video-editor', hours: '3 to 5', city: 'Pune', link: 'https://x.in', background: 'x', workLink: 'https://vimeo.com/2', tools: 'Filmora', formats: 'YouTube Shorts', ...answers } });
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('r1')), role({ workLink: 'https://vimeo.com/1', tools: 'Premiere Pro, DaVinci Resolve', formats: 'Long-form video', aiSafety: 'BlueDot' })));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('r2')), role({ role: 'facilitator-ai-governance', courses: 'BlueDot Frontier AI Governance', led: 'A moot court.' })));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('r3')), role({ role: 'research-mentor-ai-governance', areas: 'Global AI governance', workLink: 'https://x.in/memo' })));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('r4')), role({ role: 'graphic-designer', workLink: 'https://behance.net/x', tools: 'Canva', brandWork: 'Posters for a festival.' })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('r5')), role({ led: 'x'.repeat(4001) })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('r6')), role({ workLink: 'x'.repeat(301) })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('r7')), role({ tools: ['Canva'] })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('r8')), role({ portfolio: 'https://x.in' })));
    // the role questions belong to volunteer only
    await assertFails(setDoc(doc(anon(), 'submissions', sid('r9')), sub({ answers: { ...sub().answers, led: 'x' } })));
  });
  test('refused: an unsafe document id', async () => {
    await assertFails(setDoc(doc(anon(), 'submissions', 'a.b'), sub()));
  });
  // v2.10 Y13 (red team B3, rules/inbox.mjs and rt4 emu-inbox.mjs): ids chosen to sort before every auto id are refused
  test('B3: only a Firestore auto id (20 letters and digits); ids that sort first are refused', async () => {
    for (const id of ['-00000', '-0000000000000000000', '_AAAAAAAAAAAAAAAAAAA', '0', 'a1', 'A'.repeat(19), 'A'.repeat(21), 'AAAAAAAAAA-AAAAAAAAA'])
      await assertFails(setDoc(doc(anon(), 'submissions', id), sub()), id);
    await assertSucceeds(setDoc(doc(collection(anon(), 'submissions')), sub()));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', 'GPFln3UTvO31Ocnpj4Bi'), sub()));
  });
  test('visitors and users cannot read, change or delete a submission', async () => {
    for (const db of [anon(), user()]) {
      await assertFails(getDoc(doc(db, 'submissions', sid('old'))));
      await assertFails(updateDoc(doc(db, 'submissions', sid('old')), { status: 'done', updatedAt: serverTimestamp() }));
      await assertFails(deleteDoc(doc(db, 'submissions', sid('old'))));
    }
  });
  test('staff read and move status and assignee only; admins delete', async () => {
    await assertSucceeds(getDoc(doc(reviewer(), 'submissions', sid('old'))));
    await assertSucceeds(audited(reviewer(), 'rev', sid('old'), { status: 'in_progress', assignee: 'rev' }, { note: 'assignee none > rev' }));
    await assertSucceeds(audited(admin(), 'boss', sid('old'), { status: 'spam', assignee: null }));
    await assertFails(updateDoc(doc(admin(), 'submissions', sid('old')), { status: 'lost', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(admin(), 'submissions', sid('old')), { name: 'Changed', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(admin(), 'submissions', sid('old')), { 'answers.stuck': 'edited', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(admin(), 'submissions', sid('old')), { status: 'done', updatedAt: Timestamp.fromMillis(0) }));
    await assertFails(deleteDoc(doc(reviewer(), 'submissions', sid('old'))));
    await assertSucceeds(deleteDoc(doc(admin(), 'submissions', sid('old'))));
  });
  // v2.10 Y6 (red team B7, rules/attack.mjs S07): a reviewer buried a message as spam with no audit entry
  test('B7: a reviewer Inbox change without its own audit entry is refused; a wrong entry is refused for admins too', async () => {
    await assertFails(updateDoc(doc(reviewer(), 'submissions', sid('old')), { status: 'spam', updatedAt: serverTimestamp() }), 'rev: no entry');
    for (const [db, uid] of [[reviewer(), 'rev'], [admin(), 'boss']]) {
      // an entry that names another status, another submission, another actor, or is not the one lastAuditId names
      await assertFails(audited(db, uid, sid('old'), { status: 'spam' }, { to: 'done' }), `${uid}: wrong to`);
      await assertFails(audited(db, uid, sid('old'), { status: 'spam' }, { subId: sid('other') }), `${uid}: other subId`);
      await assertFails(audited(db, uid, sid('old'), { status: 'spam' }, { actor: 'someone-else' }), `${uid}: other actor`);
      const b = writeBatch(db), a = doc(collection(db, 'auditLog'));
      b.update(doc(db, 'submissions', sid('old')), { status: 'spam', updatedAt: serverTimestamp(), lastAuditId: 'not-' + a.id });
      b.set(a, { actor: uid, action: 'submission', subId: sid('old'), to: 'spam', at: serverTimestamp() });
      await assertFails(b.commit(), `${uid}: lastAuditId names another entry`);
    }
    await assertSucceeds(audited(reviewer(), 'rev', sid('old'), { status: 'spam' }));
    // a reviewer cannot pad the log: an extra 'submission' entry in the same batch that the submission does not point to
    const db = reviewer(), b = writeBatch(db), a = doc(collection(db, 'auditLog')), extra = doc(collection(db, 'auditLog'));
    b.update(doc(db, 'submissions', sid('old')), { status: 'done', updatedAt: serverTimestamp(), lastAuditId: a.id });
    b.set(a, { actor: 'rev', action: 'submission', subId: sid('old'), to: 'done', at: serverTimestamp() });
    b.set(extra, { actor: 'rev', action: 'submission', subId: sid('old'), note: 'marked spam on instruction of the owner', at: serverTimestamp() });
    await assertFails(b.commit(), 'padded entry');
  });
  test('project proposals: "credit me by name" is a yes or no (#8 v2)', async () => {
    const pro = (a) => sub({ type: 'project', ref: 'PRJ-AB12', answers: { kind: 'Tool', title: 'T', question: 'Q', doneLooksLike: 'A tool.', role: 'Student', ...a } });
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('pc1')), pro({ credit: true, help: 'Contributors, A mentor' })));
    await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('pc2')), pro({ credit: false })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('pc3')), pro({ credit: 'yes' })));
    await assertFails(setDoc(doc(anon(), 'submissions', sid('pc4')), sub({ answers: { ...sub().answers, credit: true } })));   // project only
  });
  test('Inbox notes: staff add and read, nobody edits; admins delete; visitors never see them (#8 v2)', async () => {
    const note = (by, o = {}) => ({ text: 'Called her, booking next week.', by, byName: 'Rev', at: serverTimestamp(), ...o });
    await assertSucceeds(setDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n1'), note('rev')));
    await assertSucceeds(setDoc(doc(admin(), 'submissions', sid('old'), 'notes', 'n2'), note('boss')));
    await assertSucceeds(getDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n2')));
    await assertFails(setDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n3'), note('boss')));               // as someone else
    await assertFails(setDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n4'), note('rev', { text: '' })));
    await assertFails(setDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n5'), note('rev', { text: 'x'.repeat(2001) })));
    await assertFails(setDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n6'), note('rev', { at: Timestamp.fromMillis(0) })));
    await assertFails(setDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n7'), note('rev', { pinned: true })));
    await assertFails(updateDoc(doc(admin(), 'submissions', sid('old'), 'notes', 'n2'), { text: 'edited' }));
    for (const db of [anon(), user()]) {
      await assertFails(getDoc(doc(db, 'submissions', sid('old'), 'notes', 'n1')));
      await assertFails(setDoc(doc(db, 'submissions', sid('old'), 'notes', 'n8'), note('alice')));
    }
    await assertFails(deleteDoc(doc(reviewer(), 'submissions', sid('old'), 'notes', 'n1')));
    await assertSucceeds(deleteDoc(doc(admin(), 'submissions', sid('old'), 'notes', 'n1')));
  });
});

describe('settings/notifications (instant email switches)', () => {
  test('admins write it, reviewers do not', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'settings', 'notifications'), { confirmations: true, teamNotices: false }));
    await assertFails(setDoc(doc(reviewer(), 'settings', 'notifications'), { confirmations: false }));
  });
});

// ==================== the mail sender (functions/src/mailer.js) ====================
const owner = () => env.authenticatedContext('own', { email: 'adityaraj.ceo@gmail.com', email_verified: true }).firestore();

describe('private/ (the Hostinger login, encrypted)', () => {
  test('nobody reads it from a browser: not the owner, not an admin, not staff, not visitors', async () => {
    for (const db of [owner(), admin(), reviewer(), user(), anon(), unverifiedAdmin()]) {
      await assertFails(getDoc(doc(db, 'private', 'mail')));
      await assertFails(getDocs(collection(db, 'private')));
      await assertFails(getDoc(doc(db, 'private', 'anything')));
    }
  });
  test('nobody writes it from a browser: create, overwrite, merge or delete', async () => {
    for (const db of [owner(), admin(), reviewer(), user(), anon()]) {
      await assertFails(setDoc(doc(db, 'private', 'mail'), { user: 'evil@example.com', host: 'smtp.example.com' }));
      await assertFails(setDoc(doc(db, 'private', 'mail'), { host: 'smtp.evil.example' }, { merge: true }));
      await assertFails(updateDoc(doc(db, 'private', 'mail'), { host: 'smtp.evil.example' }));
      await assertFails(deleteDoc(doc(db, 'private', 'mail')));
      await assertFails(setDoc(doc(db, 'private', 'other'), { x: 1 }));
    }
  });
});

describe('settings/mailStatus and mailCounters', () => {
  test('admins and the owner read the status; reviewers, users and visitors do not', async () => {
    await assertSucceeds(getDoc(doc(admin(), 'settings', 'mailStatus')));
    await assertSucceeds(getDoc(doc(owner(), 'settings', 'mailStatus')));
    for (const db of [reviewer(), user(), anon(), unverifiedAdmin()]) await assertFails(getDoc(doc(db, 'settings', 'mailStatus')));
  });
  test('nobody writes the status from a browser, so Settings cannot be made to say Connected', async () => {
    for (const db of [owner(), admin(), reviewer(), user(), anon()]) {
      await assertFails(setDoc(doc(db, 'settings', 'mailStatus'), { state: 'connected' }));
      await assertFails(updateDoc(doc(db, 'settings', 'mailStatus'), { lastError: null }));
      await assertFails(deleteDoc(doc(db, 'settings', 'mailStatus')));
    }
    // the other settings documents still work for admins
    await assertSucceeds(setDoc(doc(admin(), 'settings', 'reminders'), { testMode: true }, { merge: true }));
  });
  test('the daily counters are functions only', async () => {
    for (const db of [owner(), admin(), reviewer(), user(), anon()]) {
      await assertFails(getDoc(doc(db, 'mailCounters', '2026-10-20')));
      await assertFails(setDoc(doc(db, 'mailCounters', '2026-10-20'), { sent: 0 }));
    }
  });
  test('a browser cannot queue mail that is already marked sent or skipped', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'emailTemplates', 'received'), { subject: 'We have your application', text: 'Hi', html: '<p>Hi</p>' });
    });
    const base = { to: 'asha@example.com', template: { name: 'received', data: {} }, kind: 'decision', createdBy: 'boss', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(admin(), 'mail', 'm1'), base));
    await assertFails(setDoc(doc(admin(), 'mail', 'm2'), { ...base, delivery: { state: 'SUCCESS' } }));
    await assertFails(setDoc(doc(admin(), 'mail', 'm3'), { ...base, from: 'someone@else.example' }));
    await assertFails(updateDoc(doc(admin(), 'mail', 'm1'), { delivery: { state: 'SKIPPED' } }));
  });
  test('a bundled template needs no emailTemplates document; any other name still does', async () => {
    const base = (name) => ({ to: 'asha@example.com', template: { name, data: {} }, kind: 'decision', createdBy: 'boss', createdAt: serverTimestamp() });
    await assertSucceeds(setDoc(doc(admin(), 'mail', 'b1'), base('accepted')));
    await assertSucceeds(setDoc(doc(admin(), 'mail', 'b2'), base('interview-invite')));
    await assertFails(setDoc(doc(admin(), 'mail', 'b3'), base('made-up')));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'emailTemplates', 'made-up'), { subject: 'Hi', text: 'Hi' });
    });
    await assertSucceeds(setDoc(doc(admin(), 'mail', 'b4'), base('made-up')));
    await assertFails(setDoc(doc(reviewer(), 'mail', 'b5'), base('accepted')));
  });
});
