// AISIN Forms: the browser's one door to the server. Live: the callables in firebase/functions/src/forms/forms.js
// (asia-south1) and two Firestore reads the rules allow an editor (forms/{id}, its versions, the list by shareUids).
// The browser never writes Firestore. Review states (?mock=1, never on the live sites): the sample below, with
// &state=closed|notYet|answered|signIn|notMember|draft and &fail=offline|closed|rate|invalid on the next Send.

import { SAMPLE_NOW, dayOffset, installSampleClock } from '../admin-v3/sample.today.js';
import { mockAllowed, plainError } from './ui.js';

const SAMPLE_Q = [
  { id: 'q1', section: 's1', type: 'single', label: 'Which idea stuck with you?', options: ['The boat that circled forever', 'CoinRun, learning the wall', "Goodhart's law", 'Something else'], required: true },
  { id: 'q2', section: 's1', type: 'short', label: 'One word for this week', required: false, maxChars: 40 },
  { id: 'q3', section: 's2', type: 'long', label: 'What should Rahul do more of, or less of?', help: 'Write as much or as little as you like.', required: true, maxWords: 300 },
  { id: 'q4', section: 's2', type: 'multi', label: 'Which parts helped?', options: ['The reading', 'The clips', 'The group talk'], required: false },
  { id: 'q5', section: 's2', type: 'checkbox', label: 'I am happy to be asked a follow up question', required: false },
];
const DAY = 86400000;
// a close time is a fixed evening, 11:59 pm IST, n days after the sample's one day (admin-v3/sample.today.js)
const closeOn = (n) => Date.parse(`${dayOffset(n)}T18:29:00Z`);
export function sample(now = SAMPLE_NOW) {
  return {
    id: 'sampleFormWeek3',
    form: { title: 'Week 3 feedback', purpose: 'Two minutes, after each class. Facilitators see answers from their own group.', kind: 'checkin', cohortId: 'c2', who: 'open', oneEach: false, opensAt: null, closesAt: closeOn(3), notice: 'Answers go to the course team.', thanks: 'What you said goes into next week\'s opener.', liveVersion: 2, state: 'Live', answerCount: 18 },
    version: { version: 2, sections: [{ id: 's1', title: 'The class' }, { id: 's2', title: 'Your facilitator' }], questions: SAMPLE_Q },
  };
}
export function sampleResults(now = SAMPLE_NOW) {
  const s = sample(now);
  const words = ['More of the clips with no context. The boat race made it click.', 'Less reading aloud; we have read it already.', 'Keep the ten minutes for our own examples.', 'More time on our own examples, fewer slides.', 'The CoinRun clip was the best ten minutes of the week.'];
  return {
    form: { title: s.form.title, purpose: s.form.purpose, who: 'open', state: 'open', closesAt: s.form.closesAt, answerCount: 18, liveVersion: 2 },
    role: 'edit', serverNow: now,
    summary: { total: 18, questions: [
      { id: 'q1', n: 1, type: 'single', label: SAMPLE_Q[0].label, answered: 18, kind: 'choice', options: [{ label: SAMPLE_Q[0].options[0], count: 12 }, { label: SAMPLE_Q[0].options[1], count: 3 }, { label: SAMPLE_Q[0].options[2], count: 2 }, { label: SAMPLE_Q[0].options[3], count: 1 }] },
      { id: 'q2', n: 2, type: 'short', label: SAMPLE_Q[1].label, answered: 9, kind: 'words', words: ['Slippery', 'Clear', 'Dense', 'Fun'], more: 5 },
      { id: 'q3', n: 3, type: 'long', label: SAMPLE_Q[2].label, answered: 18, kind: 'words', words, more: 13 },
      { id: 'q4', n: 4, type: 'multi', label: SAMPLE_Q[3].label, answered: 15, kind: 'choice', options: [{ label: 'The reading', count: 8 }, { label: 'The clips', count: 13 }, { label: 'The group talk', count: 10 }] },
      { id: 'q5', n: 5, type: 'checkbox', label: SAMPLE_Q[4].label, answered: 11, kind: 'choice', options: [{ label: 'Ticked', count: 11 }, { label: 'Not ticked', count: 7 }] },
    ] },
  };
}

class ApiError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
export const isOffline = (e) => ['unavailable', 'deadline-exceeded', 'offline'].includes(e?.code) || /network|fetch|offline/i.test(String(e?.message || ''));

// a variable, so the bundler leaves the runtime module (public/firebase/) alone
const AUTH_MODULE = '/firebase/firebase-auth.js';

function liveApi() {
  let fbP = null;
  let fnP = null;
  const fb = () => (fbP ||= import(/* @vite-ignore */ AUTH_MODULE));
  const functions = async () => {
    const f = await fb();
    fnP ||= import(/* @vite-ignore */ `${f.SDK}/firebase-functions.js`).then((F) => ({ F, inst: F.getFunctions(f.app, 'asia-south1') }));
    return fnP;
  };
  // formLoad and formSubmit are public: they ask for limited use App Check tokens, which the server consumes once
  const call = async (name, data, limited = false) => {
    const { F, inst } = await functions();
    try {
      const r = await F.httpsCallable(inst, name, { timeout: 30000, ...(limited ? { limitedUseAppCheckTokens: true } : {}) })(data);
      return r.data;
    } catch (e) {
      let code = String(e?.code || '').replace(/^functions\//, '');
      if (!code && /network|fetch|offline/i.test(String(e?.message || ''))) code = 'unavailable';
      // our own words by code: the SDK's or the server's text is never shown. details stay for the builder's checks.
      throw new ApiError(code, plainError(code, e?.details?.reason), e?.details);
    }
  };
  const user = async () => {
    const f = await fb();
    return new Promise((res) => {
      const off = f.auth.onAuthStateChanged((u) => { off(); res(u); });
    });
  };
  const fsMod = async () => {
    const f = await fb();
    const S = await import(/* @vite-ignore */ `${f.SDK}/firebase-firestore.js`);
    return { S, db: f.db };
  };
  const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t ?? null);
  return {
    mock: false,
    user,
    async isAdmin() {
      const u = await user();
      if (!u) return false;
      const t = await u.getIdTokenResult();
      return t.claims.admin === true;
    },
    async listForms() {
      const u = await user();
      if (!u) throw new ApiError('unauthenticated', 'Sign in first.');
      const { S, db } = await fsMod();
      const snap = await S.getDocs(S.query(S.collection(db, 'forms'), S.where('shareUids', 'array-contains', u.uid), S.limit(200)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data(), closesAt: ms(d.get('closesAt')), opensAt: ms(d.get('opensAt')), updatedAt: ms(d.get('updatedAt')) }));
    },
    async getForm(id) {
      const { S, db } = await fsMod();
      const f = await S.getDoc(S.doc(db, 'forms', id));
      if (!f.exists()) throw new ApiError('not-found', 'This form does not exist.');
      const form = { ...f.data(), closesAt: ms(f.get('closesAt')), opensAt: ms(f.get('opensAt')) };
      let version = null;
      if (Number.isInteger(form.liveVersion)) version = (await S.getDoc(S.doc(db, 'forms', id, 'versions', String(form.liveVersion)))).data() || null;
      return { id, form, version };
    },
    // the form's own count (the number the Forms home shows): one document read, never a listener on the answers, so
    // a room of 500 answering costs the screen that shows it the same as a room of 5 (Show it in the room)
    async answerCount(id) {
      const { S, db } = await fsMod();
      const f = await S.getDoc(S.doc(db, 'forms', id));
      const n = Number(f.get('answerCount'));
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    },
    create: (d) => call('formCreate', d),
    publish: (d) => call('formPublish', d),
    settings: (d) => call('formSettings', d),
    load: (d) => call('formLoad', d, true),
    submit: (d) => call('formSubmit', d, true),
    results: (d) => call('formResults', d),
    exportCsv: (d) => call('formExport', d),
    // not on the server yet (backend plan steps 6 to 9): null means "arrives with the next server update"
    home: async () => null,
    responses: async () => null,
    rules: async () => null,
    automations: async () => null,
  };
}

// Review: who the sample person is, by the same as= words as the Admin (owner, operator, reviewer, outsider) and the old
// Forms words (admin is the owner, shared is a person a form was shared with). A person who is not on the team (outsider,
// shared) sees only the forms shared with them and cannot make one. An operator or a reviewer holds no Forms power, so
// nothing is shared with them and they cannot make one. Anyone else is the owner.
export const SAMPLE_GUEST = ['shared', 'outsider'];
export const SAMPLE_NO_FORMS = ['operator', 'reviewer'];

function mockApi(q) {
  // the browser's clock starts at the sample's one day, so the pages that ask it (what is open, what is closed) agree
  installSampleClock(typeof window === 'object' ? window : null, `?mock=1`, true);
  const as = q.get('as') || '';
  const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
  const st = q.get('state') || '';
  let failNext = q.get('fail');
  const s = sample();
  const sent = new Set();
  let roomT0 = null;
  return {
    mock: true,
    user: async () => (st === 'signIn' ? null : { uid: 'mock', email: 'kavya@example.com', displayName: 'Kavya' }),
    isAdmin: async () => !SAMPLE_GUEST.includes(as) && !SAMPLE_NO_FORMS.includes(as), // review: not on the team, or no Forms power: cannot make a form
    async listForms() {
      await wait();
      if (st === 'empty' || SAMPLE_NO_FORMS.includes(as)) return [];
      return [
        { id: s.id, ...s.form },
        { id: 'sampleFormEvent1', title: 'Delhi meetup sign up', kind: 'event', who: 'open', liveVersion: 1, state: 'Live', answerCount: 42, closesAt: closeOn(10) },
        { id: 'sampleFormCheck01', title: 'Course reflection', kind: 'reflection', who: 'cohort', liveVersion: null, state: 'Draft', answerCount: 0, closesAt: null },
      ];
    },
    async getForm() {
      await wait();
      return st === 'draft' ? { id: s.id, form: { ...s.form, liveVersion: null, state: 'Draft', answerCount: 0 }, version: null } : s;
    },
    // the room's count: the meetup sign up goes up by one every 2.6 seconds from 42 to 60; the others hold still
    async answerCount(id) {
      const base = { sampleFormEvent1: 42, [s.id]: s.form.answerCount }[id] ?? 0;
      if (id !== 'sampleFormEvent1') return base;
      roomT0 ??= Date.now();
      return Math.min(60, base + Math.floor((Date.now() - roomT0) / 2600));
    },
    create: async () => (await wait(), { formId: 'sampleFormNew001' }),
    async publish({ baseVersion }) {
      await wait(500);
      return { version: (baseVersion || 0) + 1 };
    },
    settings: async () => (await wait(), { ok: true }),
    async load() {
      await wait();
      const meta = { title: s.form.title, purpose: s.form.purpose, notice: s.form.notice, thanks: s.form.thanks, who: s.form.who, opensAt: st === 'notYet' ? SAMPLE_NOW + DAY : null, closesAt: s.form.closesAt };
      if (st === 'signIn') throw new ApiError('unauthenticated', 'Sign in to answer this form.', { reason: 'signIn' });
      if (st === 'notMember') throw new ApiError('permission-denied', 'This form is for the members of one cohort.', { reason: 'notMember' });
      if (['closed', 'notYet', 'answered'].includes(st)) return { state: st, form: meta, serverNow: SAMPLE_NOW };
      if (st === 'missing') throw new ApiError('not-found', 'This form does not exist.');
      return { state: 'open', form: meta, version: s.version, token: 'mock.token', serverNow: SAMPLE_NOW };
    },
    async submit(d) {
      await wait(600);
      const f = failNext;
      failNext = null;
      if (f === 'offline') throw new ApiError('unavailable', 'No connection.');
      if (f === 'closed') throw new ApiError('failed-precondition', 'This form has closed. Your answers stay on this device.', { reason: 'closed' });
      if (f === 'rate') throw new ApiError('resource-exhausted', 'Too many answers from here just now. Try again in a few minutes; your answers stay on this device.', { reason: 'rate' });
      if (f === 'invalid') throw new ApiError('invalid-argument', 'Some answers need a look.', { errors: { q3: 'required' } });
      sent.add(d.clientId);
      return { status: 'sent', serverNow: SAMPLE_NOW };
    },
    results: async () => (await wait(), sampleResults()),
    // the sample for what the server does not give yet: loaded only here, so no live page carries it
    home: async (formId) => (await import('./forms.mock.js')).SAMPLE_HOME[formId] || null,
    responses: async () => (await wait(), (await import('./forms.mock.js')).sampleResponses()),
    rules: async () => JSON.parse(JSON.stringify((await import('./forms.mock.js')).SAMPLE_RULES)),
    automations: async () => JSON.parse(JSON.stringify((await import('./forms.mock.js')).SAMPLE_AUTOMATIONS)),
    async exportCsv() {
      await wait();
      return { csv: '"Sent at","Which idea stuck with you?"\r\n"2026-11-10T06:00:00.000Z","The boat that circled forever"\r\n', filename: 'week-3-feedback-answers.csv', rows: 1 };
    },
  };
}

export function makeApi(loc = window.location) {
  const q = new URLSearchParams(loc.search);
  return q.get('mock') === '1' && mockAllowed(loc.hostname) ? mockApi(q) : liveApi();
}
