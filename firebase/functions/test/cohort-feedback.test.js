// T23 feedback form (src/cohort/feedback.js) with fakes only: no Firebase, no push. node --test.
//
// The functions import ../../shared/, the copy tools/bundle-shared.mjs writes. Until that copy holds shared/time.js
// and settings.js, the hook below reads them from the repo's shared/ instead (test only, as T14's test does).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /\/shared\//.test(spec) && ctx.parentURL.includes('/firebase/functions/')) {
      const p = fileURLToPath(new URL(spec, ctx.parentURL));
      if (!existsSync(p)) {
        const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
        if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
      }
    }
    return next(spec, ctx);
  },
});

const fb = await import('../src/cohort/feedback.js');
const { formatTime } = await import('../../../shared/time.js');

const HOUR = 3600 * 1000;
const START = Date.parse('2030-03-05T13:30:00Z'); // any instant; expected values are derived from it
const W = 6 * HOUR; // feedback.windowHours default
const HOME = 'Asia/Kolkata';
const C = 'cohort-t';

function fakeDb(seed) {
  const data = new Map(Object.entries(structuredClone(seed)));
  const snap = (path) => ({ exists: data.has(path), data: () => structuredClone(data.get(path)) });
  return {
    data,
    doc: (path) => ({ path }),
    async runTransaction(fn) {
      const backup = new Map([...data].map(([k, v]) => [k, structuredClone(v)]));
      const tx = {
        get: async (r) => snap(r.path),
        set: (r, d) => data.set(r.path, structuredClone(d)),
        delete: (r) => data.delete(r.path),
      };
      try {
        return await fn(tx);
      } catch (e) {
        data.clear();
        for (const [k, v] of backup) data.set(k, v);
        throw e;
      }
    },
  };
}

function seed(extra = {}) {
  return {
    [`cohorts/${C}`]: { name: 'Cohort Test', testMode: false, tracks: [{ id: 'technical', name: 'Technical AI Safety', weeks: [['The technical challenge with AI', 'Making AI go well']] }] },
    'groups/gA': { cohortId: C, trackId: 'technical', name: 'Group A', facilitatorUids: ['fac1'], memberUids: ['ana', 'ben', 'late'] },
    'groups/gB': { cohortId: C, trackId: 'technical', name: 'Group B', facilitatorUids: ['fac2'], memberUids: ['cai'] },
    'sessions/sA1': { cohortId: C, groupId: 'gA', trackId: 'technical', number: 1, startsAt: START, durationMin: 120, status: 'Scheduled', version: 1 },
    'sessions/sB1': { cohortId: C, groupId: 'gB', trackId: 'technical', number: 1, startsAt: START + 24 * HOUR, durationMin: 120, status: 'Scheduled', version: 1, visitorUids: ['ben'] },
    [`members/${C}_ana`]: { cohortId: C, uid: 'ana', role: 'participant', status: 'OnTrack', trackId: 'technical', tz: 'Europe/London', createdAt: START - 30 * 24 * HOUR },
    [`members/${C}_ben`]: { cohortId: C, uid: 'ben', role: 'participant', status: 'OnTrack', trackId: 'technical', createdAt: START - 30 * 24 * HOUR },
    [`members/${C}_late`]: { cohortId: C, uid: 'late', role: 'participant', status: 'Placed', trackId: 'technical', createdAt: START + HOUR },
    [`members/${C}_fac1`]: { cohortId: C, uid: 'fac1', role: 'facilitator', status: 'Active', createdAt: START - 30 * 24 * HOUR },
    'visits/sA1_ben': { hostSessionId: 'sB1', state: 'Booked' },
    'users/ana': { name: 'Ananya Rao' },
    'users/fac1': { name: 'Priya Sharma' },
    'users/fac2': { name: 'Arjun K' },
    ...extra,
  };
}

function makeDeps(s = seed(), now = START + HOUR) {
  const log = { events: [], pushes: [], answers: [], eventOpts: [] };
  const deps = {
    db: fakeDb(s),
    clock: now,
    now: () => deps.clock,
    org: { homeZone: HOME },
    writeEvent: async (_tx, e, o) => {
      log.events.push(e);
      log.eventOpts.push(o);
    },
    onAnswer: async (a) => log.answers.push(a),
    notify: { send: async (m) => log.pushes.push(m) },
  };
  return { deps, log };
}

const ANSWERS = { value: 8, facilitation: 9, prep: '30 to 60 min', worked: '  The speed 1-1s.  ' };
let n = 0;
const cid = () => `client${String(++n).padStart(4, '0')}`;
const send = (deps, uid, extra = {}) => fb.sendFeedback(deps, { uid }, { sessionId: 'sA1', answers: ANSWERS, clientId: cid(), ...extra });

// ---------- pure parts ----------

test('windowOf: opens at the start, closes start + W, follows the session state', () => {
  const session = { startsAt: START, status: 'Scheduled' };
  assert.equal(fb.windowOf({ session, windowHours: 6, now: START - 1 }).state, 'Pending');
  assert.equal(fb.windowOf({ session, windowHours: 6, now: START }).state, 'Open');
  const w = fb.windowOf({ session, windowHours: 6, now: START + W });
  assert.equal(w.state, 'Closed');
  assert.equal(w.closesAt, START + W);
  assert.equal(fb.windowOf({ session: { ...session, status: 'NotHeld' }, windowHours: 6, now: START + 1 }).state, 'Void');
  assert.equal(fb.windowOf({ session: { ...session, status: 'Cancelled' }, windowHours: 6, now: START + 1 }).state, 'Cancelled');
  // a stretch from T24 keeps it open
  const s = fb.windowOf({ session, stored: { state: 'Open', extendedUntil: START + W + 2 * HOUR }, windowHours: 6, now: START + W + HOUR });
  assert.equal(s.state, 'Open');
  assert.equal(fb.windowOf({ session, stored: { state: 'Final' }, windowHours: 6, now: START + 1 }).state, 'Final');
});

test('acceptTime: G-A3 queued answers written in the window, received inside the grace', () => {
  const win = { opensAt: START, closesAt: START + W, state: 'Closed' };
  const now = START + W + 3 * HOUR;
  const good = { writtenAt: START + W - 10 * 60000, offsetMs: 5000, offsetMeasuredAt: START + W - 2 * HOUR };
  assert.deepEqual(fb.acceptTime({ win, now, queued: good, graceHours: 24 }), { via: 'queued', writtenAt: good.writtenAt + 5000 });
  assert.throws(() => fb.acceptTime({ win, now, queued: null, graceHours: 24 }), { code: 'closed' });
  // written after the close, once corrected
  assert.throws(() => fb.acceptTime({ win, now, queued: { ...good, offsetMs: 11 * 60000 }, graceHours: 24 }), { code: 'closed' });
  // offset measured more than 24 hours before writing
  assert.throws(() => fb.acceptTime({ win, now, queued: { ...good, offsetMeasuredAt: good.writtenAt - 25 * HOUR }, graceHours: 24 }), { code: 'closed' });
  // received after the grace
  assert.throws(() => fb.acceptTime({ win, now: START + W + 25 * HOUR, queued: good, graceHours: 24 }), { code: 'closed' });
  assert.throws(() => fb.acceptTime({ win: { ...win, state: 'Void' }, now, queued: good, graceHours: 24 }), { code: 'not-held' });
  assert.throws(() => fb.acceptTime({ win: { ...win, state: 'Pending' }, now, graceHours: 24 }), { code: 'not-open' });
});

test('checkAnswers: required scales, options only, trimmed text, unknown keys dropped', () => {
  const form = fb.formFor({}, 'technical');
  assert.deepEqual(fb.checkAnswers(form, { ...ANSWERS, sneaky: 'x', other: '   ' }), { value: 8, facilitation: 9, prep: '30 to 60 min', worked: 'The speed 1-1s.' });
  assert.throws(() => fb.checkAnswers(form, { value: 8 }), (e) => e.code === 'missing-answer' && e.details.fields[0] === 'facilitation');
  assert.throws(() => fb.checkAnswers(form, { value: 11, facilitation: 9 }), { code: 'bad-request' });
  assert.throws(() => fb.checkAnswers(form, { value: 8.5, facilitation: 9 }), { code: 'bad-request' });
  assert.throws(() => fb.checkAnswers(form, { value: 8, facilitation: 9, prep: 'Forever' }), { code: 'bad-request' });
  assert.throws(() => fb.checkAnswers(form, { value: 8, facilitation: 9, worked: 'x'.repeat(2001) }), { code: 'bad-request' });
});

test('formFor: a sound track template wins, an unsound one falls back to the default', () => {
  const t = { version: 3, questions: [{ id: 'value', kind: 'scale', required: true, label: 'Useful?' }, { id: 'note', kind: 'text', label: 'Words' }] };
  assert.equal(fb.formFor({ feedbackForms: { technical: t } }, 'technical').version, 3);
  const noScale = { version: 4, questions: [{ id: 'note', kind: 'text', label: 'Words' }] };
  assert.equal(fb.formFor({ feedbackForms: { technical: noScale } }, 'technical').version, fb.DEFAULT_FORM.version);
  const dup = { version: 5, questions: [t.questions[0], t.questions[0]] };
  assert.equal(fb.formFor({ feedbackForms: { technical: dup } }, 'technical').version, fb.DEFAULT_FORM.version);
});

// ---------- feedbackView ----------

test('view: open form in the person own zone, facilitator first name, no answer yet', async () => {
  const { deps } = makeDeps();
  const v = await fb.feedbackView(deps, { uid: 'ana' }, { sessionId: 'sA1', zone: 'Asia/Kolkata' });
  assert.equal(v.state, 'open');
  assert.equal(v.zone, 'Europe/London'); // the saved zone wins over the browser's
  assert.equal(v.closesText, formatTime(START + W, 'Europe/London'));
  assert.equal(v.facilitator, 'Priya');
  assert.equal(v.firstName, 'Ananya');
  assert.equal(v.group.name, 'Group A');
  assert.equal(v.title, 'The technical challenge with AI');
  assert.equal(v.answer, null);
  assert.equal(v.asVisitor, false);
  assert.equal(v.serverNow, START + HOUR);
});

test('view: not yet, closed, void, facilitator, away, not expected, signed out', async () => {
  assert.equal((await fb.feedbackView(makeDeps(seed(), START - HOUR).deps, { uid: 'ana' }, { sessionId: 'sA1' })).state, 'notYet');
  assert.equal((await fb.feedbackView(makeDeps(seed(), START + W).deps, { uid: 'ana' }, { sessionId: 'sA1' })).state, 'closed');
  const notHeld = seed();
  notHeld['sessions/sA1'].status = 'NotHeld';
  assert.equal((await fb.feedbackView(makeDeps(notHeld).deps, { uid: 'ana' }, { sessionId: 'sA1' })).state, 'void');
  const { deps } = makeDeps();
  assert.equal((await fb.feedbackView(deps, { uid: 'fac1' }, { sessionId: 'sA1' })).state, 'facilitator');
  const away = await fb.feedbackView(deps, { uid: 'ben' }, { sessionId: 'sA1' });
  assert.equal(away.state, 'away');
  assert.equal(away.hostSessionId, 'sB1');
  assert.equal((await fb.feedbackView(deps, { uid: 'stranger' }, { sessionId: 'sA1' })).state, 'notExpected');
  // R2: joined after the start, not an expected sender of this instance
  assert.equal((await fb.feedbackView(deps, { uid: 'late' }, { sessionId: 'sA1' })).state, 'notExpected');
  await assert.rejects(fb.feedbackView(deps, null, { sessionId: 'sA1' }), { code: 'unauthenticated' });
  await assert.rejects(fb.feedbackView(deps, { uid: 'ana' }, { sessionId: 'nope' }), { code: 'not-found' });
  await assert.rejects(fb.feedbackView(deps, { uid: 'ana' }, { sessionId: '../x' }), { code: 'bad-request' });
});

// ---------- sendFeedback ----------

test('send: saves the answer, marks Attended, one event each, push after commit, no text in events', async () => {
  const { deps, log } = makeDeps();
  const r = await send(deps, 'ana', { private: 'Something private' });
  assert.equal(r.status, 'sent');
  assert.equal(r.markedPresent, true);
  const a = deps.db.data.get('answers/sA1_ana');
  assert.equal(a.values.worked, 'The speed 1-1s.');
  assert.equal(a.receivedAt, START + HOUR);
  assert.equal(a.via, 'live');
  assert.equal(a.hasPrivate, true);
  assert.equal(deps.db.data.get('feedbackPrivate/sA1_ana').text, 'Something private');
  // the mark is T24's (one path, marks/): onAnswer once, after the commit; no mark written here (C20)
  assert.deepEqual(log.answers, [{ sessionId: 'sA1', uid: 'ana' }]);
  assert.equal([...deps.db.data.keys()].some((k) => k.startsWith('attendance/') || k.startsWith('marks/')), false);
  assert.deepEqual(log.events.map((e) => e.type), ['answer.receive']);
  assert.equal(log.eventOpts[0].db, deps.db);
  assert.ok(!JSON.stringify(log.events).includes('speed'));
  assert.ok(!JSON.stringify(log.events).includes('private'.toUpperCase()) && !JSON.stringify(log.events).includes('Something'));
  assert.equal(log.pushes.length, 1);
});

test('send: the same clientId again changes nothing (retry after a lost reply)', async () => {
  const { deps, log } = makeDeps();
  const clientId = cid();
  await fb.sendFeedback(deps, { uid: 'ana' }, { sessionId: 'sA1', answers: ANSWERS, clientId });
  const again = await fb.sendFeedback(deps, { uid: 'ana' }, { sessionId: 'sA1', answers: { value: 1, facilitation: 1 }, clientId });
  assert.equal(again.status, 'repeat');
  assert.equal(deps.db.data.get('answers/sA1_ana').values.value, 8);
  assert.equal(log.events.length, 1);
  assert.equal(log.answers.length, 1);
});

test('send: edit until the window closes, keeps the mark, removes an emptied private note', async () => {
  const { deps, log } = makeDeps();
  await send(deps, 'ana', { private: 'note' });
  deps.clock = START + 2 * HOUR;
  const r = await send(deps, 'ana', { answers: { value: 6, facilitation: 7 }, private: '' });
  assert.equal(r.status, 'edited');
  assert.equal(r.markedPresent, true);
  const a = deps.db.data.get('answers/sA1_ana');
  assert.equal(a.values.value, 6);
  assert.equal(a.receivedAt, START + HOUR);
  assert.equal(a.editedAt, START + 2 * HOUR);
  assert.equal(a.edits, 1);
  assert.equal(deps.db.data.has('feedbackPrivate/sA1_ana'), false);
  assert.equal(log.events.at(-1).type, 'answer.edit');
  deps.clock = START + W;
  await assert.rejects(send(deps, 'ana'), { code: 'closed' });
});

test('send: after the close only a queued answer written inside the window counts (case 26)', async () => {
  const { deps, log } = makeDeps(seed(), START + W + 2 * HOUR);
  await assert.rejects(send(deps, 'ana'), { code: 'closed' });
  const queued = { writtenAt: START + W - 60000, offsetMs: 0, offsetMeasuredAt: START + HOUR };
  const r = await send(deps, 'ana', { queued });
  assert.equal(r.status, 'sent');
  assert.equal(deps.db.data.get('answers/sA1_ana').via, 'queued');
  assert.equal(deps.db.data.get('answers/sA1_ana').writtenAt, START + W - 60000);
  assert.equal(log.answers.length, 1);
});

test('send: refused before the start, when not held, for facilitators, away members and strangers', async () => {
  await assert.rejects(send(makeDeps(seed(), START - 1).deps, 'ana'), { code: 'not-open' });
  const notHeld = seed();
  notHeld['sessions/sA1'].status = 'NotHeld';
  await assert.rejects(send(makeDeps(notHeld).deps, 'ana'), { code: 'not-held' });
  const { deps } = makeDeps();
  await assert.rejects(send(deps, 'fac1'), { code: 'facilitator' });
  await assert.rejects(send(deps, 'ben'), (e) => e.code === 'away' && e.details.hostSessionId === 'sB1');
  await assert.rejects(send(deps, 'stranger'), { code: 'not-expected' });
  await assert.rejects(send(deps, 'ana', { answers: { value: 8 } }), { code: 'missing-answer' });
  await assert.rejects(send(deps, 'ana', { clientId: 'x' }), { code: 'bad-request' });
  assert.equal(deps.db.data.has('answers/sA1_ana'), false);
});

test('send: a booked visitor sends the host form and gets AttendedElsewhere', async () => {
  const { deps, log } = makeDeps(seed(), START + 25 * HOUR);
  const v = await fb.feedbackView(deps, { uid: 'ben' }, { sessionId: 'sB1' });
  assert.equal(v.state, 'open');
  assert.equal(v.asVisitor, true);
  assert.equal(v.facilitator, 'Arjun');
  const r = await fb.sendFeedback(deps, { uid: 'ben' }, { sessionId: 'sB1', answers: ANSWERS, clientId: cid() });
  assert.equal(r.asVisitor, true);
  assert.equal(r.markedPresent, true);
  assert.deepEqual(log.answers, [{ sessionId: 'sB1', uid: 'ben' }]);
  assert.equal(deps.db.data.get('answers/sB1_ben').asVisitor, true);
});

test('send: a second answer for the same session number gives no second credit (I18, case 9)', async () => {
  const s = seed();
  s[`marks/${C}_ana_1`] = { cohortId: C, uid: 'ana', number: 1, value: 'AttendedElsewhere', final: false, sessionId: 'sX1', version: 1 };
  const { deps, log } = makeDeps(s);
  const r = await send(deps, 'ana');
  assert.equal(r.markedPresent, false);
  assert.equal(deps.db.data.get('answers/sA1_ana').credit, false);
  assert.equal(deps.db.data.get(`marks/${C}_ana_1`).sessionId, 'sX1');
  assert.deepEqual(log.events.map((e) => e.type), ['answer.receive']);
});

test('send: test mode sends no push; a failing push never fails the send', async () => {
  const s = seed();
  s[`cohorts/${C}`].testMode = true;
  const { deps, log } = makeDeps(s);
  await send(deps, 'ana');
  assert.equal(log.pushes.length, 0);
  // no testMode field means test mode ON (jobs.js testModeOn): still no push
  const s2 = seed();
  delete s2[`cohorts/${C}`].testMode;
  const d2 = makeDeps(s2);
  await send(d2.deps, 'ana');
  assert.equal(d2.log.pushes.length, 0);
  const b = makeDeps();
  b.deps.notify.send = async () => {
    throw new Error('push down');
  };
  assert.equal((await send(b.deps, 'ana')).status, 'sent');
});

test('callables and toHttpsError wrap the functions', async () => {
  const { deps } = makeDeps();
  const c = fb.callables(deps);
  const v = await c.feedbackView({ auth: { uid: 'ana' }, data: { sessionId: 'sA1' } });
  assert.equal(v.state, 'open');
  class HttpsError extends Error {
    constructor(code, message, details) {
      super(message);
      this.code = code;
      this.details = details;
    }
  }
  const e = fb.toHttpsError(new fb.FeedbackError('facilitator', fb.MESSAGES.facilitator), HttpsError);
  assert.equal(e.code, 'permission-denied');
  assert.equal(e.details.code, 'facilitator');
  assert.ok(!/[\u2014\u2013]/.test(Object.values(fb.MESSAGES).join(' ')));
});

test('send: the window comes from T24 windows/ (a stretch there keeps the form open; one path, C20)', async () => {
  const s = seed();
  s['windows/sA1'] = { state: 'Open', opensAt: START, closesAt: START + W, extendedUntil: START + W + 2 * HOUR };
  const { deps } = makeDeps(s, START + W + HOUR);
  assert.equal((await send(deps, 'ana')).status, 'sent');
  const s2 = seed();
  s2['feedbackWindows/sA1'] = { state: 'Open', opensAt: START, closesAt: START + W, extendedUntil: START + W + 2 * HOUR };
  await assert.rejects(send(makeDeps(s2, START + W + HOUR).deps, 'ana'), { code: 'closed' });
});

// ---------- G17: feedbackOverview and feedbackHide ----------

function readDb(s) {
  const db = fakeDb(s);
  const snap = (path) => ({ exists: db.data.has(path), data: () => structuredClone(db.data.get(path)) });
  db.doc = (path) => ({ path, get: async () => snap(path) });
  db.collection = (name) => ({
    where: (f, _op, v) => ({
      get: async () => ({
        docs: [...db.data.keys()].filter((k) => k.startsWith(`${name}/`) && k.split('/').length === 2 && db.data.get(k)[f] === v).map((k) => ({ id: k.slice(name.length + 1), data: () => structuredClone(db.data.get(k)) })),
      }),
    }),
  });
  return db;
}
function adminDeps(extra = {}, team = {}) {
  const s = seed(extra);
  s['answers/sA1_ana'] = { cohortId: C, sessionId: 'sA1', groupId: 'gA', uid: 'ana', number: 1, values: { value: 8, facilitation: 6, worked: 'The 1-1s', better: '' }, hasPrivate: true, void: false };
  s['feedbackPrivate/sA1_ana'] = { text: 'A private note' };
  s['answers/sA1_ben'] = { cohortId: C, sessionId: 'sA1', groupId: 'gA', uid: 'ben', number: 1, values: { value: 6, facilitation: 8 }, void: false };
  s['digests/gA_w1'] = { groupId: 'gA', sessionIds: ['sB1'], state: 'Sent' };
  const log = { events: [] };
  const deps = { db: readDb(s), now: () => START + HOUR, org: { homeZone: HOME }, writeEvent: async (_tx, e, o) => log.events.push({ e, o }), actorFor: async (auth) => team[auth.uid] || null };
  return { deps, log };
}
const OP = (powers) => ({ admin: false, powers });

test('feedbackOverview: counts for the team; scores and words with feedback or reports; names and private only with feedback, never for a led group', async () => {
  const team = { fbk: OP(['feedback']), rep: OP(['reports']), att: OP(['attendance']), fac1: OP(['feedback']), none: OP(['people']), boss: { admin: true } };
  const { deps } = adminDeps({}, team);
  await assert.rejects(fb.feedbackOverview(deps, { uid: 'none' }, { cohortId: C }), { code: 'not-allowed' });
  const att = await fb.feedbackOverview(deps, { uid: 'att' }, { cohortId: C });
  const s1 = att.sessions.find((x) => x.id === 'sA1');
  assert.deepEqual([s1.expected, s1.sent, s1.scores], [3, 2, null]);
  assert.deepEqual(att.answers, []);
  const rep = await fb.feedbackOverview(deps, { uid: 'rep' }, { cohortId: C });
  assert.deepEqual(rep.sessions.find((x) => x.id === 'sA1').scores, { value: 7, facilitation: 7 });
  assert.equal(rep.answers.length, 1); // only answers with words
  assert.equal(rep.answers[0].uid, undefined);
  assert.equal(rep.answers[0].private, undefined);
  const f = await fb.feedbackOverview(deps, { uid: 'fbk' }, { cohortId: C });
  assert.deepEqual([f.answers[0].uid, f.answers[0].name, f.answers[0].private], ['ana', 'Ananya Rao', 'A private note']);
  const led = await fb.feedbackOverview(deps, { uid: 'fac1' }, { cohortId: C });
  assert.deepEqual(led.viewer.leads, ['gA']);
  assert.equal(led.answers[0].uid, undefined);
  assert.equal(led.answers[0].name, undefined);
  assert.deepEqual(led.people, {});
});

test('feedbackHide: feedback power, not a lead of the group, a reason, before the digest; no free text in events', async () => {
  const team = { fbk: OP(['feedback']), rep: OP(['reports']), fac1: OP(['feedback']) };
  const { deps, log } = adminDeps({}, team);
  const go = (uid, d) => fb.feedbackHide(deps, { uid }, { answerId: 'sA1_ana', hidden: true, reason: 'Names a member', version: 0, ...d });
  await assert.rejects(go('rep'), { code: 'not-allowed' });
  await assert.rejects(go('fac1'), { code: 'conflict' });
  await assert.rejects(go('fbk', { reason: ' ' }), { code: 'reason-needed' });
  assert.deepEqual(await go('fbk'), { hidden: true, version: 1 });
  const a = deps.db.data.get('answers/sA1_ana');
  assert.deepEqual([a.hiddenFromFacilitator, a.hiddenReason, a.hiddenBy], [true, 'Names a member', 'fbk']);
  assert.equal(log.events[0].e.type, 'answer.hide');
  assert.equal(log.events[0].o.db, deps.db);
  assert.ok(!JSON.stringify(log.events).includes('Names a member') && !JSON.stringify(log.events).includes('1-1s'));
  await assert.rejects(go('fbk', { hidden: false, version: 0 }), { code: 'stale' });
  // the digest of that session already went
  deps.db.data.set('digests/gA_w1', { groupId: 'gA', sessionIds: ['sA1'], state: 'Sent' });
  await assert.rejects(go('fbk', { hidden: false, version: 1 }), { code: 'digest-done' });
});
