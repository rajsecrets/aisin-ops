// AISIN Forms: the pure logic (src/forms/logic.js) and the callables (src/forms/forms.js) over the in-memory
// Firestore of the cohort testkit. No emulator, no network. node --test test/forms.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memDb, MemFieldValue } from '../src/cohort/testkit/memdb.js';
import { checkSubmission, checkDraft, cleanText, csvCell, formState, shapeOk, summarise, toCsv, answerIdFor, LIMITS } from '../src/forms/logic.js';
import { makeForms, addrBlock, callerIp, FormError, MIN_FILL_MS, RATE } from '../src/forms/forms.js';

const V = {
  version: 1,
  sections: [{ id: 'main', title: 'The session' }],
  questions: [
    { id: 'q1', section: 'main', type: 'single', label: 'Which idea stuck?', options: ['Boat', 'CoinRun', 'Goodhart'], required: true },
    { id: 'q2', section: 'main', type: 'long', label: 'More or less of?', required: false, maxWords: 5 },
    { id: 'q3', section: 'main', type: 'email', label: 'Email', required: false },
    { id: 'q4', section: 'main', type: 'multi', label: 'Which?', options: ['a', 'b', 'c'], required: false },
    { id: 'q5', section: 'main', type: 'checkbox', label: 'OK?', required: false },
    { id: 'q6', section: 'main', type: 'link', label: 'Link', required: false },
  ],
};

describe('checkSubmission', () => {
  test('a good answer passes, unknown ids are dropped, text is cleaned', () => {
    const r = checkSubmission(V, { q1: 'Boat', q2: ' Less\r\n\r\n\r\n\r\nreading\u200B ', q9: 'x', q4: ['c', 'a', 'a'], q5: true });
    assert.equal(r.ok, true);
    assert.deepEqual(r.answers, { q1: 'Boat', q2: 'Less\n\nreading', q4: ['a', 'c'], q5: true });
  });
  test('required, option, email, link, words and length are refused with a code', () => {
    assert.deepEqual(checkSubmission(V, {}).errors, { q1: 'required' });
    assert.equal(checkSubmission(V, { q1: 'Other' }).errors.q1, 'option');
    assert.equal(checkSubmission(V, { q1: 'Boat', q3: 'not an email' }).errors.q3, 'email');
    assert.equal(checkSubmission(V, { q1: 'Boat', q6: 'http://x.in' }).errors.q6, 'link');
    assert.equal(checkSubmission(V, { q1: 'Boat', q6: 'javascript:alert(1)' }).errors.q6, 'link');
    assert.equal(checkSubmission(V, { q1: 'Boat', q2: 'one two three four five six' }).errors.q2, 'tooManyWords');
    assert.equal(checkSubmission(V, { q1: 'Boat', q2: 'x'.repeat(LIMITS.long + 1) }).errors.q2, 'tooLong');
    assert.equal(checkSubmission(V, { q1: 'Boat', q4: ['zz'] }).errors.q4, 'option');
    assert.equal(checkSubmission(V, { q1: 'Boat', q5: 'yes' }).errors.q5, 'type');
  });
  test('control and bidi characters go; markup is kept as typed', () => {
    assert.equal(cleanText('a\u0000b\u202Ec<3', { oneLine: true }), 'abc<3');
    assert.equal(cleanText('a\nb', { oneLine: true }), 'a b');
  });
  test('shapeOk refuses nesting, many keys and odd ids', () => {
    assert.equal(shapeOk({ q1: 'a', q2: ['b'], q3: true }), true);
    assert.equal(shapeOk({ q1: { deep: 1 } }), false);
    assert.equal(shapeOk({ name: 'x' }), false);
    assert.equal(shapeOk([]), false);
    assert.equal(shapeOk(Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`q${i + 1}`, 'x']))), false);
  });
});

describe('checkDraft', () => {
  const draft = { title: 'Week 3', sections: V.sections, questions: V.questions };
  test('a clean draft has no blockers', () => assert.deepEqual(checkDraft(draft), []));
  test('blockers: empty option, repeated id, a type change of an answered id, no title', () => {
    const bad = { title: '', sections: V.sections, questions: [{ ...V.questions[0], options: ['a', ''] }, { ...V.questions[1], id: 'q1' }] };
    const p = checkDraft(bad, { q1: 'short' });
    assert.ok(p.some((x) => /title/.test(x)));
    assert.ok(p.some((x) => /empty option/.test(x)));
    assert.ok(p.some((x) => /repeats the answer id/.test(x)));
    assert.ok(p.some((x) => /changes the type/.test(x)));
  });
});

describe('state, ids, results, CSV', () => {
  test('formState follows the server clock', () => {
    const f = { liveVersion: 1, opensAt: new Date(1000), closesAt: new Date(2000) };
    assert.equal(formState(f, 999), 'notYet');
    assert.equal(formState(f, 1500), 'open');
    assert.equal(formState(f, 2000), 'closed');
    assert.equal(formState({ liveVersion: null }, 0), 'draft');
    assert.equal(formState({ liveVersion: 1, trashed: true }, 0), 'withdrawn');
  });
  test('answer ids: by uid only when one each and signed in; never by email', () => {
    assert.equal(answerIdFor('f', { oneEach: true, uid: 'u1', clientId: 'c' }), 'f_u1');
    assert.equal(answerIdFor('f', { oneEach: true, uid: null, clientId: 'c' }), 'f_c');
  });
  test('summarise counts choices and keeps words newest first', () => {
    const s = summarise(V, [{ answers: { q1: 'Boat', q2: 'old' }, createdAt: new Date(1) }, { answers: { q1: 'Boat', q2: 'new', q4: ['a', 'b'] }, createdAt: new Date(2) }]);
    assert.equal(s.total, 2);
    assert.deepEqual(s.questions[0].options.map((o) => o.count), [2, 0, 0]);
    assert.deepEqual(s.questions[1].words, ['new', 'old']);
    assert.deepEqual(s.questions[3].options.map((o) => o.count), [1, 1, 0]);
  });
  test('CSV: every OWASP formula start is neutralised (X1), cells quoted', () => {
    for (const c of ['=', '+', '-', '@', '\t', '\r', '\n', '\uFF1D', '\uFF0B', '\uFF0D', '\uFF20']) {
      assert.equal(csvCell(`${c}SUM(A1)`), `"'${c}SUM(A1)"`, JSON.stringify(c));
      assert.equal(csvCell(`  ${c}1`), `"'  ${c}1"`);
    }
    assert.equal(csvCell('say "hi", ok'), '"say ""hi"", ok"');
    assert.equal(csvCell('fine'), '"fine"');
    const csv = toCsv(V, [{ answers: { q1: 'Boat', q2: '=HYPERLINK("x")', q5: true }, createdAt: new Date(0) }]);
    assert.match(csv, /^"Sent at","Which idea stuck\?"/);
    assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
    assert.doesNotMatch(csv, /Name/);
  });
  test('addrBlock: /24 and /56', () => {
    assert.equal(addrBlock('203.0.113.9'), '203.0.113');
    assert.equal(addrBlock('2001:db8:abcd:12ff::1'), '2001:0db8:abcd:12');
  });
  test('callerIp: the last X-Forwarded-For entry (the one Google appends), never the first the visitor sent', () => {
    assert.equal(callerIp({ rawRequest: { headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }, ip: '10.0.0.1' } }), '203.0.113.9');
    assert.equal(callerIp({ rawRequest: { get: (h) => (h === 'x-forwarded-for' ? 'spoof, 198.51.100.2 ' : ''), headers: {} } }), '198.51.100.2');
    assert.equal(callerIp({ rawRequest: { headers: {}, ip: '10.0.0.1' } }), '10.0.0.1');
  });
  test('a spoofed first X-Forwarded-For entry does not escape the per-address limit', async () => {
    const { F, tick } = setup();
    const formId = await liveForm(F, { who: 'open' });
    const go = async (i) => {
      const L = await F.formLoad({ auth: null, data: { formId } });
      tick(MIN_FILL_MS);
      return F.formSubmit({ auth: null, rawRequest: { headers: { 'x-forwarded-for': `9.9.9.${i}, 198.51.100.7` } }, data: { formId, version: 1, clientId: `${CID}${i}`, answers: { q1: 'Boat' }, token: L.token } });
    };
    for (let i = 0; i < RATE.addrMinute[1]; i++) await go(i);
    await refused(go(99), 'resource-exhausted');
  });
  test('no em or en dashes in the forms code', () => {
    for (const f of ['../src/forms/logic.js', '../src/forms/forms.js']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /[\u2013\u2014]/);
  });
});

// ---------- the callables ----------
const ADMIN = { uid: 'admin1', token: { email_verified: true, admin: true } };
const OP = { uid: 'op1', token: { email_verified: true } };
const MEMBER = { uid: 'm1', token: { email_verified: true } };
const OTHER = { uid: 'x1', token: { email_verified: true } };
const FAC = { uid: 'fac1', token: { email_verified: true } };
const CID = 'Abcdefghijklmnopqrstuv';

function setup(seed = {}) {
  let t = Date.UTC(2026, 10, 10, 6);
  const db = memDb({ now: () => t, seed: {
    'staff/op1': { role: 'operator', powers: { c1: ['forms'] } },
    'cohorts/c1': { name: 'Cohort 2' },
    'members/c1_m1': { uid: 'm1', cohortId: 'c1', status: 'Placed', groupId: 'g1' },
    'members/c1_x1': { uid: 'x1', cohortId: 'c1', status: 'Withdrew' },
    'groups/g1': { facilitatorUids: ['fac1'], memberUids: ['m1'] },
    'groups/g2': { facilitatorUids: ['other'], memberUids: [] },
    ...seed,
  } });
  const F = makeForms({ db, FieldValue: MemFieldValue, now: () => t, isAdmin: async (a) => a?.token?.admin === true, key: () => 'test-key', logger: { info() {} } });
  return { db, F, tick: (n) => (t += n), now: () => t };
}
async function refused(p, code) {
  await assert.rejects(p, (e) => e instanceof FormError && e.code === code);
}
async function liveForm(F, data = {}) {
  const { formId } = await F.formCreate({ auth: ADMIN, data: { title: 'Week 3 feedback', cohortId: 'c1' } });
  await F.formPublish({ auth: ADMIN, data: { formId, baseVersion: null, draft: { title: 'Week 3 feedback', sections: V.sections, questions: V.questions } } });
  if (Object.keys(data).length) await F.formSettings({ auth: ADMIN, data: { formId, ...data } });
  return formId;
}

describe('callables', () => {
  test('create: admin and an operator with forms in the cohort; others refused', async () => {
    const { F, db } = setup();
    const a = await F.formCreate({ auth: ADMIN, data: { title: 'A' } });
    assert.equal(db.data(`forms/${a.formId}`).access.admin1, 'edit');
    await F.formCreate({ auth: OP, data: { title: 'B', cohortId: 'c1' } });
    await refused(F.formCreate({ auth: OP, data: { title: 'B' } }), 'permission-denied');
    await refused(F.formCreate({ auth: OTHER, data: { title: 'B', cohortId: 'c1' } }), 'permission-denied');
    await refused(F.formCreate({ auth: null, data: {} }), 'unauthenticated');
  });
  test('publish: versions go up, a stale base is refused, blockers stop it, others refused', async () => {
    const { F, db } = setup();
    const formId = await liveForm(F);
    assert.equal(db.data(`forms/${formId}`).liveVersion, 1);
    assert.equal(db.data(`forms/${formId}/versions/1`).questions.length, 6);
    await refused(F.formPublish({ auth: ADMIN, data: { formId, baseVersion: null, draft: { title: 'x', sections: V.sections, questions: V.questions } } }), 'aborted');
    const changed = V.questions.map((q) => (q.id === 'q1' ? { ...q, type: 'short', options: [] } : q));
    await refused(F.formPublish({ auth: ADMIN, data: { formId, baseVersion: 1, draft: { title: 'x', sections: V.sections, questions: changed } } }), 'failed-precondition');
    await refused(F.formPublish({ auth: OTHER, data: { formId, baseVersion: 1, draft: {} } }), 'permission-denied');
    const r = await F.formPublish({ auth: OP, data: { formId, baseVersion: 1, draft: { title: 'x', sections: V.sections, questions: V.questions.slice(0, 2) } } });
    assert.equal(r.version, 2);
    assert.ok(db.data(`forms/${formId}/versions/1`), 'old versions stay');
  });
  test('settings: open plus one each is refused (F1); times must make sense', async () => {
    const { F, now } = setup();
    const formId = await liveForm(F);
    await refused(F.formSettings({ auth: ADMIN, data: { formId, who: 'open', oneEach: true } }), 'failed-precondition');
    await F.formSettings({ auth: ADMIN, data: { formId, who: 'open', oneEach: false } });
    await refused(F.formSettings({ auth: ADMIN, data: { formId, opensAt: now() + 10, closesAt: now() } }), 'invalid-argument');
    await refused(F.formSettings({ auth: MEMBER, data: { formId, notice: 'x' } }), 'permission-denied');
  });

  test('cohort form: a member answers once; a withdrawn member and strangers are refused', async () => {
    const { F, db } = setup();
    const formId = await liveForm(F, { oneEach: true });
    const L = await F.formLoad({ auth: MEMBER, data: { formId } });
    assert.equal(L.state, 'open');
    assert.equal(L.token, undefined);
    await refused(F.formLoad({ auth: OTHER, data: { formId } }), 'permission-denied');
    await refused(F.formLoad({ auth: null, data: { formId } }), 'unauthenticated');
    const send = (clientId, answers = { q1: 'Boat' }) => F.formSubmit({ auth: MEMBER, data: { formId, version: 1, clientId, answers } });
    assert.equal((await send(CID)).status, 'sent');
    assert.equal(db.data(`formAnswers/${formId}_m1`).groupId, 'g1');
    assert.equal((await send(CID)).status, 'sent', 'the same send again is Sent');
    await refused(send(`${CID}x`, { q1: 'CoinRun' }), 'already-exists');
    assert.equal(db.data(`forms/${formId}`).answerCount, 1);
    assert.equal((await F.formLoad({ auth: MEMBER, data: { formId } })).state, 'answered');
  });

  test('a double tap at once lands one answer', async () => {
    const { F, db } = setup();
    const formId = await liveForm(F, { who: 'signedIn' });
    const d = { formId, version: 1, clientId: CID, answers: { q1: 'Boat' } };
    const r = await Promise.allSettled([F.formSubmit({ auth: MEMBER, data: d }), F.formSubmit({ auth: MEMBER, data: d })]);
    assert.ok(r.every((x) => x.status === 'fulfilled' && x.value.status === 'sent'));
    assert.equal(db.paths('formAnswers').length, 1);
    assert.equal(db.data(`forms/${formId}`).answerCount, 1);
  });

  test('open form: no account; token, fill time, nonce once, honeypot, bad answers', async () => {
    const { F, db, tick } = setup();
    const formId = await liveForm(F, { who: 'open' });
    const L = await F.formLoad({ auth: null, data: { formId } });
    assert.equal(L.state, 'open');
    assert.ok(L.token);
    const req = (o = {}) => ({ auth: null, rawRequest: { ip: '203.0.113.7', headers: {} }, data: { formId, version: 1, clientId: CID, answers: { q1: 'Boat' }, token: L.token, ...o } });
    await refused(F.formSubmit(req()), 'failed-precondition');   // too fast
    tick(MIN_FILL_MS);
    await refused(F.formSubmit(req({ token: `${L.token}x` })), 'failed-precondition');
    await refused(F.formSubmit(req({ answers: { q1: 'Nope' } })), 'invalid-argument');
    assert.equal((await F.formSubmit(req({ hp: 'spam' }))).status, 'sent');
    assert.equal(db.paths('formAnswers').length, 0, 'the honeypot writes nothing');
    assert.equal((await F.formSubmit(req())).status, 'sent');
    assert.equal(db.data(`formAnswers/${formId}_${CID}`).uid, null);
    assert.equal(JSON.stringify(db.dump()).includes('203.0.113'), false, 'no plain address is stored');
    await refused(F.formSubmit(req({ clientId: `${CID}2` })), 'failed-precondition');   // the token was used
    await refused(F.formSubmit(req({ clientId: 'short' })), 'invalid-argument');
    await refused(F.formSubmit(req({ answers: { q1: { a: 1 } } })), 'invalid-argument');
    await refused(F.formSubmit(req({ pad: 'x'.repeat(LIMITS.submissionBytes) })), 'invalid-argument');
    await refused(F.formSubmit({ ...req(), app: { alreadyConsumed: true } }), 'permission-denied');
  });

  test('open form: rate limits per address hold in Firestore', async () => {
    const { F, tick } = setup();
    const formId = await liveForm(F, { who: 'open' });
    const max = RATE.addrMinute[1];
    for (let i = 0; i < max; i++) {
      const L = await F.formLoad({ auth: null, data: { formId } });
      tick(MIN_FILL_MS);
      await F.formSubmit({ auth: null, rawRequest: { ip: '198.51.100.1' }, data: { formId, version: 1, clientId: `${CID}${i}`, answers: { q1: 'Boat' }, token: L.token } });
    }
    const L = await F.formLoad({ auth: null, data: { formId } });
    tick(MIN_FILL_MS);
    await refused(F.formSubmit({ auth: null, rawRequest: { ip: '198.51.100.1' }, data: { formId, version: 1, clientId: `${CID}z`, answers: { q1: 'Boat' }, token: L.token } }), 'resource-exhausted');
  });

  test('closed and not yet open: refused by server time', async () => {
    const { F, tick, now } = setup();
    const formId = await liveForm(F, { who: 'signedIn' });
    await F.formSettings({ auth: ADMIN, data: { formId, closesAt: now() + 1000 } });
    tick(1000);
    assert.equal((await F.formLoad({ auth: MEMBER, data: { formId } })).state, 'closed');
    await refused(F.formSubmit({ auth: MEMBER, data: { formId, version: 1, clientId: CID, answers: { q1: 'Boat' } } }), 'failed-precondition');
  });

  test('results and export: roles, resultsGroup sees only its groups (X2), names for edit only', async () => {
    const { F, db } = setup();
    const formId = await liveForm(F);
    await F.formSubmit({ auth: MEMBER, data: { formId, version: 1, clientId: CID, answers: { q1: 'Boat', q2: '=cmd' } } });
    await db.doc(`formAnswers/${formId}_other`).set({ formId, version: 1, uid: 'zz', groupId: 'g2', answers: { q1: 'CoinRun' }, createdAt: new Date(0) });
    await db.doc(`forms/${formId}`).update({ 'access.fac1': 'resultsGroup' });
    const all = await F.formResults({ auth: ADMIN, data: { formId } });
    assert.equal(all.summary.total, 2);
    const mine = await F.formResults({ auth: FAC, data: { formId } });
    assert.equal(mine.summary.total, 1);
    const ex = await F.formExport({ auth: FAC, data: { formId, names: true } });
    assert.equal(ex.rows, 1);
    assert.doesNotMatch(ex.csv, /Name|CoinRun/);
    assert.match(ex.csv, /"'=cmd"/);
    await db.doc('users/m1').set({ name: 'Kavya' });
    const ed = await F.formExport({ auth: ADMIN, data: { formId, names: true } });
    assert.match(ed.csv, /"Name"/);
    assert.match(ed.csv, /Kavya/);
    // a facilitator who leads no group with answers, and answers with no group, are never shown to resultsGroup
    await db.doc(`formAnswers/${formId}_nogroup`).set({ formId, version: 1, uid: null, answers: { q1: 'Goodhart' }, createdAt: new Date(0) });
    await db.doc(`forms/${formId}`).update({ 'access.lone': 'resultsGroup' });
    const lone = { uid: 'lone', token: { email_verified: true } };
    assert.equal((await F.formResults({ auth: lone, data: { formId } })).summary.total, 0);
    assert.equal((await F.formExport({ auth: lone, data: { formId } })).rows, 0);
    assert.equal((await F.formResults({ auth: FAC, data: { formId } })).summary.total, 1);
    assert.doesNotMatch((await F.formExport({ auth: FAC, data: { formId } })).csv, /Goodhart|CoinRun/);
    await refused(F.formResults({ auth: MEMBER, data: { formId } }), 'permission-denied');
    await refused(F.formExport({ auth: null, data: { formId } }), 'unauthenticated');
  });
});
