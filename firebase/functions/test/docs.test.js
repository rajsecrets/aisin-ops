// node --test test/docs.test.js   (offline: the testkit's in-memory Firestore, real Yjs)
// The AISIN Docs callables (src/docs/docs.js): who may call each one, what it writes, and the server check of Yjs
// content (src/docs/yjs-check.js, security review Y3, E2, L1, R1).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { memDb } from '../src/cohort/testkit/memdb.js';
import { createDocs, DocsError, hashToken, toHttps, ms } from '../src/docs/docs.js';
import { checkDoc, compactChecked, mergeChecked, safeHref, STATE_CAP } from '../src/docs/yjs-check.js';

const T0 = Date.parse('2026-12-01T09:00:00Z');
const DAY = 86400e3;

function setup({ seed = {}, admins = ['boss'], ops = {} } = {}) {
  let t = T0;
  const clock = { now: () => t, add: (n) => (t += n) };
  const db = memDb({ now: clock.now, seed: {
    'cohorts/c1': { name: 'Cohort 2', settings: {} },
    'groups/g1': { cohortId: 'c1', trackId: 'technical', name: 'Group 1', status: 'Published', facilitatorUids: ['fac'], memberUids: ['m1', 'm2'] },
    'groups/g2': { cohortId: 'c1', trackId: 'technical', name: 'Group 2', status: 'Running', facilitatorUids: ['fac2'], memberUids: ['m3'] },
    'groups/g9': { cohortId: 'c1', trackId: 'technical', name: 'Old', status: 'Merged', facilitatorUids: [], memberUids: ['m9'] },
    'sessions/a1': { cohortId: 'c1', groupId: 'g1', number: 1, startsAt: new Date(T0 + 2 * DAY), status: 'Scheduled', substituteUids: ['sub'] },
    'sessions/a2': { cohortId: 'c1', groupId: 'g1', number: 2, startsAt: new Date(T0 + 9 * DAY), status: 'Scheduled' },
    'sessions/b1': { cohortId: 'c1', groupId: 'g2', number: 1, startsAt: new Date(T0 + 3 * DAY), status: 'Scheduled' },
    'sessions/b2': { cohortId: 'c1', groupId: 'g2', number: 2, startsAt: new Date(T0 + 10 * DAY), status: 'Cancelled' },
    'users/fac': { name: 'Rahul Mehta' }, 'users/m1': { name: 'Ananya Rao' }, 'users/m2': { name: 'Kiran' },
    ...seed,
  } });
  const isAdminCaller = async (a) => admins.includes(a.uid);
  const teamActor = async (a, cohortId) => (ops[a.uid]?.[cohortId] ? { admin: false, powers: ops[a.uid][cohortId] } : null);
  const docs = createDocs({ db, isAdminCaller, teamActor, loadY: async () => Y, now: clock.now, logger: { warn() {} } });
  const call = (name, uid, data, token = {}) => docs.callables[name].fn({ auth: uid ? { uid, token: { email_verified: true, ...token } } : undefined, data });
  return { db, clock, docs, call };
}
const refused = (code) => (e) => e instanceof DocsError && e.code === code;

// a Yjs update made the way the editor makes one
function edit(build, from = null) {
  const d = new Y.Doc();
  if (from) Y.applyUpdate(d, from);
  const before = Y.encodeStateVector(d);
  build(d);
  return Y.encodeStateAsUpdate(d, before);
}
const para = (text, marks) => (d) => {
  const p = new Y.XmlElement('paragraph');
  const t = new Y.XmlText();
  t.insert(0, text, marks);
  p.insert(0, [t]);
  d.getXmlFragment('default').push([p]);
};

// ---------- docsCreateWeekly ----------
test('docsCreateWeekly: admin only; members, facilitators and operators are refused', async () => {
  const s = setup({ ops: { op: { c1: ['docs'] } } });
  await assert.rejects(s.call('docsCreateWeekly', null, { cohortId: 'c1', weeks: [1] }), refused('unauthenticated'));
  for (const uid of ['m1', 'fac', 'op']) await assert.rejects(s.call('docsCreateWeekly', uid, { cohortId: 'c1', weeks: [1] }), refused('permission-denied'));
  await assert.rejects(s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1] }, { email_verified: false }), refused('permission-denied'));
});

test('docsCreateWeekly: one doc per group per chosen week, with parts, rows, the private block and docHref', async () => {
  const s = setup();
  const out = await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1, 2] });
  assert.deepEqual(out.made.map((m) => m.docId).sort(), ['s_a1', 's_a2', 's_b1']);
  assert.deepEqual(out.skipped, [{ groupId: 'g2', week: 2, reason: 'noSession' }]);   // b2 is Cancelled; g9 is Merged
  const d = s.db.data('docs/s_a1');
  assert.equal(d.kind, 'session');
  assert.equal(d.groupId, 'g1');
  assert.equal(d.week, 1);
  assert.equal(d.memberRole, 'comment');
  assert.equal(d.title, 'Week 1, Group 1');
  assert.equal(ms(d.membersEditUntil), T0 + 2 * DAY + 7 * DAY);
  assert.equal(d.membersFrom, null);
  assert.deepEqual(d.people.m1, { name: 'Ananya', initials: 'AR', role: 'member' });
  assert.equal(d.people.fac.role, 'facilitator');
  assert.equal(d.trashed, false);
  assert.equal(d.accessOpen, true);
  assert.ok(!('private' in d) && !('hasPrivate' in d));
  assert.ok(s.db.data('docs/s_a1/parts/main'));
  assert.deepEqual(s.db.paths('docs/s_a1/rows').sort(), ['docs/s_a1/rows/fac', 'docs/s_a1/rows/m1', 'docs/s_a1/rows/m2']);
  assert.equal(s.db.data('docPrivate/s_a1').groupId, 'g1');
  assert.equal(s.db.data('docPrivate/s_a1').sessionId, 'a1');
  assert.equal(s.db.data('sessions/a1').docHref, '/docs/s_a1');
  assert.equal(s.db.paths('docs/s_a1/history').length, 1);
});

test('docsCreateWeekly: running twice makes no second doc; groupIds and dayBefore are honoured', async () => {
  const s = setup();
  await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1], groupIds: ['g1'], membersFrom: 'dayBefore' });
  assert.equal(s.db.data('docs/s_b1'), undefined);
  assert.equal(ms(s.db.data('docs/s_a1').membersFrom), T0 + DAY);
  const again = await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1], groupIds: ['g1'] });
  assert.deepEqual(again, { made: [], skipped: [{ groupId: 'g1', week: 1, reason: 'exists' }] });
  await assert.rejects(s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1], groupIds: ['nope'] }), refused('invalid-argument'));
  await assert.rejects(s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [] }), refused('invalid-argument'));
  await assert.rejects(s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [0] }), refused('invalid-argument'));
  await assert.rejects(s.call('docsCreateWeekly', 'boss', { cohortId: 'zz', weeks: [1] }), refused('not-found'));
});

test('docsCreateWeekly: a template copies its checked shared top and private block, never into a member part', async () => {
  const s = setup({ ops: { op: { c1: ['docs'] } } });
  const { docId } = await s.call('docTemplateCreate', 'op', { cohortId: 'c1', title: 'Reading week' });
  const t = s.db.data(`docs/${docId}`);
  assert.equal(t.kind, 'template');
  s.db.doc(`docs/${docId}/parts/main/updates/u1`).set({ u: edit(para('Agenda')), by: 'op', at: new Date(T0), v: 1 });
  s.db.doc(`docPrivate/${docId}/updates/u1`).set({ u: edit(para('Facilitator only')), by: 'op', at: new Date(T0), v: 1 });
  await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [{ week: 1, templateId: docId }], groupIds: ['g1'] });
  const main = s.db.data('docs/s_a1/parts/main');
  const priv = s.db.data('docPrivate/s_a1');
  assert.equal(main.text, 'Agenda');
  assert.equal(priv.text, 'Facilitator only');
  const yd = new Y.Doc();
  Y.applyUpdate(yd, new Uint8Array(main.state));
  assert.ok(!JSON.stringify(yd.getXmlFragment('default').toJSON()).includes('Facilitator'));
  assert.equal(s.db.data('docs/s_a1').title, 'Reading week, Group 1');
  assert.equal(s.db.data('docs/s_a1').templateId, docId);
  await assert.rejects(s.call('docTemplateCreate', 'm1', { cohortId: 'c1', title: 'X' }), refused('permission-denied'));
  await assert.rejects(s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [{ week: 1, templateId: 'nope' }] }), refused('not-found'));
});

// ---------- docEnsureRow ----------
test('docEnsureRow: a late joiner gets only their own row, once; outsiders are refused', async () => {
  const s = setup();
  await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1], groupIds: ['g1'] });
  s.db.doc('groups/g1').set({ memberUids: ['m1', 'm2', 'late'] }, { merge: true });
  s.db.doc('users/late').set({ name: 'Late Joiner' });
  assert.deepEqual(await s.call('docEnsureRow', 'late', { docId: 's_a1' }), { made: true });
  assert.ok(s.db.data('docs/s_a1/rows/late'));
  assert.equal(s.db.data('docs/s_a1').people.late.name, 'Late');
  assert.deepEqual(await s.call('docEnsureRow', 'late', { docId: 's_a1' }), { made: false });
  await assert.rejects(s.call('docEnsureRow', 'm3', { docId: 's_a1' }), refused('permission-denied'));
});

// ---------- docCompact (review Y3) ----------
test('Yjs check: our block set passes; other roots, nodes, marks, embeds and bad links fail', () => {
  const ok = new Y.Doc();
  Y.applyUpdate(ok, edit(para('Hello', { bold: {} })));
  Y.applyUpdate(ok, edit((d) => {
    const h = new Y.XmlElement('heading'); h.setAttribute('level', 2); h.insert(0, [new Y.XmlText('Title')]);
    const ul = new Y.XmlElement('bulletList'); const li = new Y.XmlElement('listItem'); const p = new Y.XmlElement('paragraph');
    const t = new Y.XmlText(); t.insert(0, 'a link', { link: { href: 'https://aisafetyindia.org', target: '_blank', rel: 'noopener', class: null } });
    p.insert(0, [t]); li.insert(0, [p]); ul.insert(0, [li]);
    d.getXmlFragment('default').push([h, ul]);
  }));
  assert.equal(checkDoc(Y, ok, STATE_CAP.row), null);

  const bad = [
    edit((d) => d.getMap('evil').set('x', 1)),
    edit((d) => d.getXmlFragment('default').push([new Y.XmlElement('img')])),
    edit((d) => { const p = new Y.XmlElement('paragraph'); p.setAttribute('onclick', 'x'); d.getXmlFragment('default').push([p]); }),
    edit((d) => { const h = new Y.XmlElement('heading'); h.setAttribute('level', 7); d.getXmlFragment('default').push([h]); }),
    edit(para('x', { link: { href: 'javascript:alert(1)' } })),
    edit(para('x', { link: { href: 'JaVaScRiPt:alert(1)' } })),
    edit(para('x', { link: { href: 'java\tscript:alert(1)' } })),
    edit(para('x', { link: { href: 'data:text/html,hi' } })),
    edit(para('x', { underline: {} })),
    edit((d) => { const p = new Y.XmlElement('paragraph'); const t = new Y.XmlText(); t.insertEmbed(0, { image: 'x' }); p.insert(0, [t]); d.getXmlFragment('default').push([p]); }),
    edit((d) => { const p = new Y.XmlElement('paragraph'); p.insert(0, [new Y.XmlElement('paragraph')]); d.getXmlFragment('default').push([p]); }),
  ];
  for (const [i, u] of bad.entries()) {
    const d = new Y.Doc();
    Y.applyUpdate(d, u);
    assert.notEqual(checkDoc(Y, d, STATE_CAP.row), null, `bad update ${i} passed`);
  }
  assert.equal(safeHref('mailto:a@b.org'), true);
  assert.equal(safeHref('vbscript:x'), false);
});

test('Yjs check: an oversized part is refused; a refused update leaves the state as it was', () => {
  const big = edit(para('x'.repeat(5000)));
  const out = mergeChecked(Y, null, [{ id: 'a', u: edit(para('ok')) }, { id: 'b', u: big }, { id: 'c', u: new Uint8Array([1, 2, 3]) }], 2000);
  assert.deepEqual(out.kept.map((k) => k.id), ['a']);
  assert.deepEqual(out.refused.map((k) => [k.id, k.reason]), [['b', 'too big'], ['c', 'not a Yjs update']]);
  assert.equal(out.text, 'ok');
});

async function sessionDoc(s) {
  await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1], groupIds: ['g1'] });
}

test('docCompact: merges good updates into the server state, quarantines a bad one (kept, not lost), writes a version', async () => {
  const s = setup();
  await sessionDoc(s);
  const base = 'docs/s_a1/rows/m1';
  const u1 = edit(para('My notes'));
  s.db.doc(`${base}/updates/u1`).set({ u: u1, by: 'm1', at: new Date(T0 + 1000), v: 1 });
  s.db.doc(`${base}/updates/u2`).set({ u: edit(para('x', { link: { href: 'javascript:alert(1)' } })), by: 'm1', at: new Date(T0 + 2000), v: 1 });
  s.db.doc(`${base}/updates/u3`).set({ u: edit(para(' more'), u1), by: 'm1', at: new Date(T0 + 3000), v: 1 });
  const out = await s.call('docCompact', 'm2', { docId: 's_a1', part: 'row', rowUid: 'm1' });
  assert.equal(out.applied, 2);
  assert.equal(out.quarantined, 1);
  const p = s.db.data(base);
  assert.equal(ms(p.upTo), T0 + 3000);
  assert.match(p.text, /My notes/);
  assert.ok(p.state && p.state.length > 0);
  assert.equal(s.db.data(`${base}/updates/u2`), undefined);
  const q = s.db.paths('docQuarantine').map((x) => s.db.data(x));
  assert.equal(q.length, 1);
  assert.equal(q[0].from, `${base}/updates/u2`);
  assert.ok(q[0].u.length > 0);
  assert.match(q[0].reason, /link/);
  const hist = s.db.paths('docs/s_a1/history').map((x) => s.db.data(x));
  assert.ok(hist.some((h) => h.kind === 'version' && h.part === 'row' && h.rowUid === 'm1'));
  assert.ok(hist.some((h) => h.kind === 'quarantined'));
  // nothing new: nothing written
  assert.equal((await s.call('docCompact', 'm1', { docId: 's_a1', part: 'row', rowUid: 'm1' })).applied, 0);
});

test('docCompact: the private block only for those who may see it; outsiders refused', async () => {
  const s = setup();
  await sessionDoc(s);
  s.db.doc('docPrivate/s_a1/updates/u1').set({ u: edit(para('Notes')), by: 'fac', at: new Date(T0 + 1000), v: 1 });
  await assert.rejects(s.call('docCompact', 'm1', { docId: 's_a1', part: 'private' }), refused('permission-denied'));
  await assert.rejects(s.call('docCompact', 'm3', { docId: 's_a1', part: 'main' }), refused('permission-denied'));
  assert.equal((await s.call('docCompact', 'sub', { docId: 's_a1', part: 'private' })).applied, 1);
  assert.equal(s.db.data('docPrivate/s_a1').text, 'Notes');
  assert.ok(s.db.paths('docPrivate/s_a1/history').length >= 1);
  assert.equal(s.db.paths('docs/s_a1/history').filter((p) => s.db.data(p).part === 'private').length, 0);
});

// ---------- private links (review L1, R1) ----------
test('docLinkCreate: edit role only; 32 random bytes, only the hash stored, expiry and role kept', async () => {
  const s = setup();
  await sessionDoc(s);
  await assert.rejects(s.call('docLinkCreate', 'm1', { docId: 's_a1', role: 'view' }), refused('permission-denied'));
  await assert.rejects(s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'edit' }), refused('invalid-argument'));
  await assert.rejects(s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'view', days: 31 }), refused('invalid-argument'));
  const l = await s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'comment' });
  assert.match(l.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(l.token, 'base64url').length, 32);
  const stored = s.db.data(`docLinks/${hashToken(l.token)}`);
  assert.equal(stored.role, 'comment');
  assert.equal(ms(stored.expiresAt), T0 + 7 * DAY);
  assert.ok(!JSON.stringify(s.db.dump()).includes(l.token));
  assert.equal(s.db.data('docs/s_a1').links[l.linkId].role, 'comment');
});

test('docLinkOpen: joins with the link role until expiry; unknown, off and expired answer the same; rate limited', async () => {
  const s = setup({ seed: { 'users/x1': { name: 'Guest' } } });
  await sessionDoc(s);
  const l = await s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'view', days: 2 });
  assert.deepEqual(await s.call('docLinkOpen', 'x1', { token: l.token }), { docId: 's_a1', role: 'view' });
  const d = s.db.data('docs/s_a1');
  assert.equal(d.access.x1.via, 'link');
  assert.equal(d.access.x1.linkId, l.linkId);
  assert.equal(ms(d.access.x1.until), T0 + 2 * DAY);
  assert.deepEqual(d.shareUids, ['x1']);
  // a member already above view keeps their role and gets no link entry
  assert.deepEqual(await s.call('docLinkOpen', 'm1', { token: l.token }), { docId: 's_a1', role: 'comment' });
  assert.equal(s.db.data('docs/s_a1').access.m1, undefined);
  const msgs = [];
  for (const token of ['A'.repeat(43), 'short']) await s.call('docLinkOpen', 'x2', { token }).catch((e) => msgs.push([e.code, e.message]));
  s.clock.add(3 * DAY);
  await s.call('docLinkOpen', 'x2', { token: l.token }).catch((e) => msgs.push([e.code, e.message]));
  assert.equal(msgs.length, 3);
  assert.equal(new Set(msgs.map((m) => m.join('|'))).size, 1);
  for (let i = 0; i < 19; i += 1) await s.call('docLinkOpen', 'x2', { token: 'B'.repeat(43) }).catch(() => {});
  await assert.rejects(s.call('docLinkOpen', 'x2', { token: l.token }), refused('resource-exhausted'));
});

test('docLinkRevoke: turning a link off removes everyone who joined through it, and only that link', async () => {
  const s = setup();
  await sessionDoc(s);
  const a = await s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'view' });
  const b = await s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'comment' });
  await s.call('docLinkOpen', 'x1', { token: a.token });
  await s.call('docLinkOpen', 'x2', { token: b.token });
  await assert.rejects(s.call('docLinkRevoke', 'm1', { docId: 's_a1', linkId: a.linkId }), refused('permission-denied'));
  assert.deepEqual(await s.call('docLinkRevoke', 'fac', { docId: 's_a1', linkId: a.linkId }), { removed: 1 });
  let d = s.db.data('docs/s_a1');
  assert.equal(d.access.x1, undefined);
  assert.equal(d.access.x2.role, 'comment');
  assert.deepEqual(d.shareUids, ['x2']);
  assert.equal(d.links[a.linkId], undefined);
  assert.equal(s.db.data(`docLinks/${hashToken(a.token)}`).off, true);   // kept, turned off
  await assert.rejects(s.call('docLinkOpen', 'x3', { token: a.token }), refused('not-found'));
  assert.deepEqual(await s.call('docLinkRevoke', 'boss', { docId: 's_a1' }), { removed: 1 });
  d = s.db.data('docs/s_a1');
  assert.deepEqual(d.access, {});
  assert.deepEqual(d.links, {});
});

// ---------- Trash, restore, permanent delete ----------
test('docTrash and docRestore: admin only', async () => {
  const s = setup();
  await sessionDoc(s);
  for (const uid of ['fac', 'm1']) {
    await assert.rejects(s.call('docTrash', uid, { docId: 's_a1' }), refused('permission-denied'));
    await assert.rejects(s.call('docRestore', uid, { docId: 's_a1' }), refused('permission-denied'));
  }
  await assert.rejects(s.call('docRestore', 'boss', { docId: 's_a1' }), refused('failed-precondition'));
  await s.call('docTrash', 'boss', { docId: 's_a1' });
  assert.equal(s.db.data('docs/s_a1').trashed, true);
  assert.equal(s.db.data('docs/s_a1').trashedBy, 'boss');
  assert.ok(s.db.data('docs/s_a1/parts/main'));   // Trash deletes nothing
  await s.call('docRestore', 'boss', { docId: 's_a1' });
  assert.equal(s.db.data('docs/s_a1').trashed, false);
  const kinds = s.db.paths('docs/s_a1/history').map((p) => s.db.data(p).kind);
  assert.ok(kinds.includes('trashed') && kinds.includes('restored'));
});

test('docDeleteForever: admin only, confirm needed, only from Trash; removes every piece and leaves an audit entry', async () => {
  const s = setup();
  await sessionDoc(s);
  await sessionDoc(s);
  await s.call('docsCreateWeekly', 'boss', { cohortId: 'c1', weeks: [1], groupIds: ['g2'] });
  s.db.doc('docs/s_a1/rows/m1/updates/u1').set({ u: edit(para('x')), by: 'm1', at: new Date(T0), v: 1 });
  s.db.doc('docs/s_a1/comments/c1').set({ part: 'main', body: 'Hi', authorUid: 'm1' });
  s.db.doc('docPresence/s_a1_m1').set({ docId: 's_a1', uid: 'm1' });
  await s.call('docLinkCreate', 'fac', { docId: 's_a1', role: 'view' });
  await assert.rejects(s.call('docDeleteForever', 'fac', { docId: 's_a1', confirm: true }), refused('permission-denied'));
  await assert.rejects(s.call('docDeleteForever', 'boss', { docId: 's_a1', confirm: true }), refused('failed-precondition'));
  await s.call('docTrash', 'boss', { docId: 's_a1' });
  await assert.rejects(s.call('docDeleteForever', 'boss', { docId: 's_a1' }), refused('invalid-argument'));
  const out = await s.call('docDeleteForever', 'boss', { docId: 's_a1', confirm: true });
  assert.ok(out.deleted > 8);
  const left = Object.keys(s.db.dump()).filter((p) => p.includes('s_a1') && !p.startsWith('sessions/') && !p.startsWith('auditLog/'));
  assert.deepEqual(left, []);
  assert.equal(s.db.paths('docLinks').length, 0);
  assert.ok(s.db.data('docs/s_b1'));   // another doc is untouched
  const audit = s.db.paths('auditLog').map((p) => s.db.data(p));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'docDeleteForever');
});

test('toHttps keeps plain messages and hides anything unexpected', () => {
  class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
  assert.equal(toHttps(new DocsError('not-found', 'Gone.'), HttpsError).code, 'not-found');
  assert.equal(toHttps(new Error('stack details'), HttpsError).message, 'Something went wrong. Try again.');
});

// ---------- review N3: a full part is rebuilt; edits built on a quarantined update are kept and their writer told ----------
// a part that was filled by many writers and then emptied: the deleted text leaves its trace in the Yjs state
function residue() {
  const d = new Y.Doc();
  for (let i = 0; i < 150; i++) {
    const c = new Y.Doc();
    Y.applyUpdate(c, Y.encodeStateAsUpdate(d));
    const sv = Y.encodeStateVector(c);
    para(`word ${i}`)(c);
    Y.applyUpdate(d, Y.encodeStateAsUpdate(c, sv));
  }
  const f = d.getXmlFragment('default');
  f.delete(0, f.length);
  para('kept')(d);
  return Y.encodeStateAsUpdate(d);
}

test('N3: a part past 80% of its cap is rebuilt from its content, so editing can go on', () => {
  const st = residue();
  assert.ok(st.length > 3600 && st.length < 4500, `residue ${st.length}`);
  const out = compactChecked(Y, null, [{ id: 'a', u: st, by: 'm1' }], 4500);
  assert.equal(out.rebuilt, true);
  assert.equal(out.full, false);
  assert.ok(out.state.length < 200, `rebuilt to ${out.state.length} bytes`);
  assert.equal(out.text, 'kept');
  // not when the run did not read every update, and not when the content itself is that big
  assert.equal(compactChecked(Y, null, [{ id: 'a', u: st, by: 'm1' }], 4500, { canRebuild: false }).rebuilt, false);
  const big = compactChecked(Y, null, [{ id: 'b', u: edit(para('y'.repeat(4000))), by: 'm2' }], 4500);
  assert.equal(big.rebuilt, false);
  assert.equal(big.full, true);
});

test('N3: an update over the cap triggers the rebuild; its writer is named as not saved', () => {
  const st = residue();
  const out = compactChecked(Y, st, [{ id: 'c', u: edit(para('z'.repeat(800)), st), by: 'm2' }], 4000);
  assert.deepEqual(out.refused.map((r) => r.reason), ['too big']);
  assert.equal(out.rebuilt, true);
  assert.deepEqual(out.notSavedBy, ['m2']);
});

test('N3: an edit built on a quarantined update waits in the log, is not merged, and names its writer', () => {
  const ok = edit(para('Fine'));
  const bad = edit(para('x', { link: { href: 'javascript:alert(1)' } }), ok);
  const after = (() => { const d = new Y.Doc(); Y.applyUpdate(d, ok); Y.applyUpdate(d, bad); return edit(para('built on it'), Y.encodeStateAsUpdate(d)); })();
  // the honest edit holds only its own insert, which points at the quarantined content
  const out = compactChecked(Y, null, [{ id: 'a', u: ok, by: 'm1' }, { id: 'b', u: bad, by: 'm2' }, { id: 'c', u: after, by: 'm3' }], STATE_CAP.row);
  assert.deepEqual(out.kept.map((k) => k.id), ['a']);
  assert.deepEqual(out.refused.map((k) => k.id), ['b']);
  assert.deepEqual(out.waiting.map((k) => k.id), ['c']);
  assert.deepEqual(out.notSavedBy, ['m3']);
  assert.equal(out.text, 'Fine');
});

test('docCompact N3: the waiting edit stays in the log; the part records pending and who; a rebuild bumps the epoch', async () => {
  const s = setup();
  await sessionDoc(s);
  const base = 'docs/s_a1/rows/m1';
  const ok = edit(para('Fine'));
  const bad = edit(para('x', { link: { href: 'javascript:alert(1)' } }), ok);
  const d = new Y.Doc(); Y.applyUpdate(d, ok); Y.applyUpdate(d, bad);
  const after = edit(para('built on it'), Y.encodeStateAsUpdate(d));
  s.db.doc(`${base}/updates/u1`).set({ u: ok, by: 'm1', at: new Date(T0 + 1000), v: 1 });
  s.db.doc(`${base}/updates/u2`).set({ u: bad, by: 'm1', at: new Date(T0 + 2000), v: 1 });
  s.db.doc(`${base}/updates/u3`).set({ u: after, by: 'm1', at: new Date(T0 + 3000), v: 1 });
  const out = await s.call('docCompact', 'm1', { docId: 's_a1', part: 'row', rowUid: 'm1' });
  assert.deepEqual([out.applied, out.quarantined, out.pending, out.rebuilt], [1, 1, 1, false]);
  const p = s.db.data(base);
  assert.equal(p.pending, 1);
  assert.deepEqual(p.notSavedBy, ['m1']);
  assert.ok(s.db.data(`${base}/updates/u3`), 'kept in the log, not deleted');
  assert.equal(s.db.data(`${base}/updates/u2`), undefined, 'the bad one moved to quarantine');

  // a part near its cap: rebuilt, epoch 1, a history event; an old part's edit afterwards waits and names its writer
  const st = residue();
  const s2 = setup();
  await sessionDoc(s2);
  const cap = STATE_CAP.row;
  STATE_CAP.row = 4500;
  try {
    s2.db.doc(`${base}/updates/r1`).set({ u: st, by: 'm1', at: new Date(T0 + 1000), v: 1 });
    const o2 = await s2.call('docCompact', 'm1', { docId: 's_a1', part: 'row', rowUid: 'm1' });
    assert.equal(o2.rebuilt, true);
    assert.equal(s2.db.data(base).epoch, 1);
    assert.ok(s2.db.paths('docs/s_a1/history').map((x) => s2.db.data(x)).some((h) => h.kind === 'rebuilt' && h.rowUid === 'm1'));
    s2.db.doc(`${base}/updates/r2`).set({ u: edit(para(' later'), st), by: 'm2', at: new Date(T0 + 5000), v: 1 });
    const o3 = await s2.call('docCompact', 'm1', { docId: 's_a1', part: 'row', rowUid: 'm1' });
    assert.deepEqual([o3.applied, o3.pending], [0, 1]);
    assert.deepEqual(s2.db.data(base).notSavedBy, ['m2']);
    assert.equal(s2.db.data(base).text, 'kept');
  } finally {
    STATE_CAP.row = cap;
  }
});
