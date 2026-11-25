// AISIN Forms on the server (ENGINEERING-DOCS-FORMS.md 2.2 and 5.2, owner decision 6 of 9 Nov 2026: forms can be open
// to anyone, no account needed). Every callable checks its permission here; the rules let no browser write forms,
// versions or answers (firestore.rules, the FORMS block).
//
//   formCreate    a new generic form                       admin, or an operator with the 'forms' power in its cohort
//   formPublish   the builder's draft becomes version n+1   edit role
//   formSettings  who answers, opens and closes, notice     edit role. 'one answer each' needs an account (review F1)
//   formLoad      the live version and the server time      by `who`: cohort member, signed in, or anyone (open)
//   formSubmit    checked answers, written once             as formLoad, plus honeypot, load token, rate limits
//   formResults   the counted summary                       results role; resultsGroup sees only groups it leads
//   formExport    CSV, formula-safe, names off by default   results role, the same filter; names for edit only
//
// makeForms(deps) with deps = { db, FieldValue, now(), isAdmin(auth), key(), logger }. key() is the HMAC key for the
// load token and for hashing network addresses (never stored plain). Errors are FormError(code, message, details),
// code being an HttpsError code; index.js maps them.
//
// Open forms (security review F1 to F4): no 'one each' on a typed email; a duplicate clientId with the same answers
// answers Sent, with other answers it is refused, and stored answers are never returned; the body is size-checked
// before anything else; a signed load token (form, version, issue time, nonce) gives the minimum fill time and is
// used once; limits live in Firestore (formRate) per hashed address, per address block, per form and per day.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { CLIENT_ID, KINDS, LIMITS, WHO, answerIdFor, checkDraft, checkSubmission, cleanText, formState, ms, shapeOk, summarise, tidyQuestion, toCsv } from './logic.js';

export class FormError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
const fail = (code, message, details) => { throw new FormError(code, message, details); };

export const FORM_ID = /^[A-Za-z0-9]{8,40}$/;
export const MIN_FILL_MS = 3000;
export const TOKEN_TTL_MS = 24 * 3600 * 1000;
// participants whose place has ended (shared/schemas/cohort-limits.js FEEDBACK.closedStatuses)
const CLOSED_MEMBER = ['Removed', 'Withdrew', 'MovedToNext', 'Ended', 'Past'];
// [scope, window ms, most in the window]
export const RATE = Object.freeze({
  addrMinute: [60e3, 6],
  addrHour: [3600e3, 40],
  blockHour: [3600e3, 200],
  formMinute: [60e3, 120],
  allDay: [86400e3, 20000],
});

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v));
export const answersHash = (answers) => createHash('sha256').update(stable(answers)).digest('hex');

/** the address block: IPv4 /24, IPv6 /56 */
export function addrBlock(ip) {
  const s = String(ip || '').trim().replace(/^::ffff:/i, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s.split('.').slice(0, 3).join('.');
  if (s.includes(':')) {
    const [head, tail] = s.split('::');
    const left = head ? head.split(':') : [];
    const right = tail != null && tail !== '' ? tail.split(':') : [];
    const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].map((h) => h.padStart(4, '0'));
    return `${full.slice(0, 3).join(':')}:${full[3].slice(0, 2)}`;
  }
  return s || 'unknown';
}
// The address that reached Google's front end: the LAST X-Forwarded-For entry, which the front end appends. The first
// entries are whatever the visitor sent, so they never key a limit (security review, 40042eb finding 2).
export function callerIp(req) {
  const raw = req?.rawRequest;
  const h = raw?.headers || {};
  const xff = String((typeof raw?.get === 'function' ? raw.get('x-forwarded-for') : h['x-forwarded-for']) || '');
  const last = xff.split(',').map((x) => x.trim()).filter(Boolean).pop();
  return last || raw?.ip || raw?.socket?.remoteAddress || '';
}

export function makeForms(deps) {
  const { db, FieldValue, now = () => Date.now(), isAdmin, key, logger = console } = deps;
  const mac = (s) => createHmac('sha256', key()).update(s).digest('base64url');

  // ---------- who may do what ----------
  const verified = (auth) => !!auth?.uid && auth.token?.email_verified === true;
  async function operatorHasForms(auth, cohortId) {
    if (typeof cohortId !== 'string' || !cohortId) return false;
    const st = (await db.doc(`staff/${auth.uid}`).get()).data();
    if (st?.role !== 'operator') return false;
    const p = st.powers || {};
    if (![...(p[cohortId] || []), ...(p['*'] || [])].includes('forms')) return false;
    const c = (await db.doc(`cohorts/${cohortId}`).get()).data();
    const end = ms(c?.accessEndsAt);
    return end == null || now() < end;
  }
  /** 'edit' | 'results' | 'resultsGroup' | 'view' | '' */
  async function roleOf(auth, form) {
    if (!verified(auth)) return '';
    if (await isAdmin(auth)) return 'edit';
    const r = form?.access?.[auth.uid] || '';
    if (r === 'edit') return r;
    if (await operatorHasForms(auth, form?.cohortId)) return 'edit';
    return r;
  }
  const needAuth = (auth) => {
    if (!auth?.uid) fail('unauthenticated', 'Sign in first.');
    if (!verified(auth)) fail('permission-denied', 'Confirm your email first.');
  };
  async function readForm(formId) {
    if (!FORM_ID.test(String(formId || ''))) fail('invalid-argument', 'That form link is not right.');
    const snap = await db.doc(`forms/${formId}`).get();
    if (!snap.exists) fail('not-found', 'This form does not exist.');
    return snap.data();
  }
  async function needRole(auth, formId, ok) {
    needAuth(auth);
    const form = await readForm(formId);
    const role = await roleOf(auth, form);
    if (!ok.includes(role)) fail('permission-denied', 'You do not have access to this form.');
    return { form, role };
  }
  // who may answer: the form's `who`. Returns { uid, member } or refuses.
  async function canAnswer(auth, form) {
    if (form.who === 'open') return { uid: auth?.uid || null, member: null };
    if (!auth?.uid) fail('unauthenticated', 'Sign in to answer this form.', { reason: 'signIn' });
    if (!verified(auth)) fail('permission-denied', 'Confirm your email to answer this form.', { reason: 'verify' });
    if (form.who === 'signedIn') return { uid: auth.uid, member: null };
    const m = (await db.doc(`members/${form.cohortId}_${auth.uid}`).get()).data();
    if (!m || CLOSED_MEMBER.includes(m.status)) fail('permission-denied', 'This form is for the members of one cohort.', { reason: 'notMember' });
    return { uid: auth.uid, member: m };
  }

  // ---------- the load token (open forms) ----------
  function issueToken(formId, version) {
    const payload = `${formId}.${version}.${now()}.${b64url(randomBytes(16))}`;
    return `${payload}.${mac(payload)}`;
  }
  function readToken(token, formId, version) {
    const parts = String(token || '').split('.');
    if (parts.length !== 5) return null;
    const [f, v, t, nonce, sig] = parts;
    const want = mac(parts.slice(0, 4).join('.'));
    const a = Buffer.from(sig);
    const b = Buffer.from(want);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    if (f !== formId || Number(v) !== version || !/^[A-Za-z0-9_-]{22}$/.test(nonce)) return null;
    return { issuedAt: Number(t), nonce };
  }

  // ---------- rate limits, in the transaction ----------
  function rateRefs(scopes) {
    const t = now();
    return scopes.map(([name, id]) => {
      const [win, max] = RATE[name];
      const bucket = Math.floor(t / win);
      return { ref: db.doc(`formRate/${name}_${id}_${bucket}`), max, until: new Date((bucket + 1) * win) };
    });
  }

  // ---------- callables ----------
  async function formCreate({ auth, data = {} }) {
    needAuth(auth);
    const title = cleanText(data.title, { oneLine: true }).slice(0, LIMITS.title) || 'Untitled form';
    const kind = KINDS.includes(data.kind) ? data.kind : 'other';
    const cohortId = typeof data.cohortId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(data.cohortId) ? data.cohortId : null;
    const ok = (await isAdmin(auth)) || (cohortId && (await operatorHasForms(auth, cohortId)));
    if (!ok) fail('permission-denied', 'Only the team can make forms.');
    const ref = db.collection('forms').doc();
    const at = new Date(now());
    await ref.set({
      title, purpose: '', kind, ...(cohortId ? { cohortId } : {}),
      access: { [auth.uid]: 'edit' }, shareUids: [auth.uid],
      who: cohortId ? 'cohort' : 'signedIn', oneEach: false, opensAt: null, closesAt: null, notice: '', thanks: '',
      liveVersion: null, state: 'Draft', answerCount: 0, idTypes: {}, trashed: false,
      createdBy: auth.uid, createdAt: at, updatedAt: at, version: 1,
    });
    logger.info?.('formCreate', { formId: ref.id, by: auth.uid });
    return { formId: ref.id };
  }

  async function formPublish({ auth, data = {} }) {
    const { form } = await needRole(auth, data.formId, ['edit']);
    if (JSON.stringify(data.draft ?? null).length > 200 * 1024) fail('invalid-argument', 'The form is too large.');
    const d = data.draft || {};
    const problems = checkDraft(d, form.idTypes || {});
    if (problems.length) fail('failed-precondition', problems[0], { problems });
    const base = data.baseVersion ?? null;
    const ref = db.doc(`forms/${data.formId}`);
    return db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data();
      if ((cur.liveVersion ?? null) !== base) fail('aborted', 'Someone published a newer version. Reload to see it.');
      const n = (cur.liveVersion || 0) + 1;
      const questions = d.questions.map(tidyQuestion);
      const sections = d.sections.map((s) => ({ id: String(s.id), title: cleanText(s.title, { oneLine: true }) }));
      const at = new Date(now());
      tx.set(db.doc(`forms/${data.formId}/versions/${n}`), { version: n, sections, questions, publishedAt: at, publishedBy: auth.uid });
      const idTypes = { ...(cur.idTypes || {}) };
      for (const q of questions) idTypes[q.id] = q.type;
      tx.update(ref, {
        title: cleanText(d.title, { oneLine: true }).slice(0, LIMITS.title), purpose: cleanText(d.purpose || '').slice(0, LIMITS.purpose),
        liveVersion: n, state: cur.state === 'Withdrawn' ? 'Withdrawn' : 'Live', idTypes, updatedAt: at, version: (cur.version || 0) + 1,
      });
      logger.info?.('formPublish', { formId: data.formId, version: n, by: auth.uid });
      return { version: n };
    });
  }

  async function formSettings({ auth, data = {} }) {
    const { form } = await needRole(auth, data.formId, ['edit']);
    const patch = {};
    const locked = (form.answerCount || 0) > 0;
    if ('who' in data) {
      if (!WHO.includes(data.who)) fail('invalid-argument', 'Choose who can answer.');
      if (data.who === 'cohort' && !form.cohortId) fail('invalid-argument', 'This form is not linked to a cohort.');
      if (locked && data.who !== form.who) fail('failed-precondition', 'Who can answer is fixed once answers are in.');
      patch.who = data.who;
    }
    if ('oneEach' in data) {
      if (typeof data.oneEach !== 'boolean') fail('invalid-argument', 'One answer each is on or off.');
      if (locked && data.oneEach !== !!form.oneEach) fail('failed-precondition', 'One answer each is fixed once answers are in.');
      patch.oneEach = data.oneEach;
    }
    const who = patch.who ?? form.who;
    const oneEach = patch.oneEach ?? form.oneEach;
    // review F1: with no account there is nothing to tell one person from another but what they type
    if (who === 'open' && oneEach) fail('failed-precondition', 'One answer each needs people to sign in. Turn it off for an open form.');
    for (const k of ['opensAt', 'closesAt']) {
      if (!(k in data)) continue;
      if (data[k] === null) patch[k] = null;
      else if (Number.isFinite(data[k]) && data[k] > 0 && data[k] < 4102444800000) patch[k] = new Date(data[k]);
      else fail('invalid-argument', 'That time is not right.');
    }
    const o = ms(patch.opensAt !== undefined ? patch.opensAt : form.opensAt);
    const c = ms(patch.closesAt !== undefined ? patch.closesAt : form.closesAt);
    if (o != null && c != null && c <= o) fail('invalid-argument', 'The form must close after it opens.');
    for (const [k, max] of [['notice', LIMITS.notice], ['thanks', LIMITS.thanks]]) {
      if (!(k in data)) continue;
      if (typeof data[k] !== 'string') fail('invalid-argument', 'Text only.');
      const t = cleanText(data[k]);
      if (t.length > max) fail('invalid-argument', `At most ${max} characters.`);
      patch[k] = t;
    }
    if (!Object.keys(patch).length) return { ok: true };
    await db.doc(`forms/${data.formId}`).update({ ...patch, updatedAt: new Date(now()), version: FieldValue.increment(1) });
    return { ok: true };
  }

  async function formLoad(req) {
    const { auth, data = {} } = req;
    if (req.app?.alreadyConsumed) fail('permission-denied', 'Open the form again to answer.');
    const form = await readForm(data.formId);
    const state = formState(form, now());
    const meta = { title: form.title, purpose: form.purpose || '', notice: form.notice || '', thanks: form.thanks || '', who: form.who, opensAt: ms(form.opensAt), closesAt: ms(form.closesAt) };
    if (state === 'draft' || state === 'withdrawn') return { state: 'closed', form: { title: form.title }, serverNow: now() };
    const { uid } = await canAnswer(auth, form);
    if (state !== 'open') return { state, form: meta, serverNow: now() };
    const v = (await db.doc(`forms/${data.formId}/versions/${form.liveVersion}`).get()).data();
    let answered = false;
    if (form.oneEach && uid) answered = (await db.doc(`formAnswers/${answerIdFor(data.formId, { oneEach: true, uid })}`).get()).exists;
    if (answered) return { state: 'answered', form: meta, serverNow: now() };
    return {
      state, form: meta, serverNow: now(),
      version: { version: v.version, sections: v.sections, questions: v.questions },
      ...(form.who === 'open' ? { token: issueToken(data.formId, v.version) } : {}),
    };
  }

  async function formSubmit(req) {
    const { auth, data = {} } = req;
    // F4: the size first, before anything looks inside
    let size = 0;
    try { size = JSON.stringify(data).length; } catch { fail('invalid-argument', 'The answers could not be read.'); }
    if (size > LIMITS.submissionBytes) fail('invalid-argument', 'The answers are too long to send.');
    if (req.app?.alreadyConsumed) fail('permission-denied', 'Open the form again to answer.');
    const { formId, clientId } = data;
    const version = Number(data.version);
    if (!FORM_ID.test(String(formId || '')) || !CLIENT_ID.test(String(clientId || '')) || !Number.isInteger(version) || version < 1) fail('invalid-argument', 'Reload the form and try again.');
    if (!shapeOk(data.answers)) fail('invalid-argument', 'The answers could not be read.');
    const form0 = await readForm(formId);
    const { uid, member } = await canAnswer(auth, form0);
    // the honeypot: a filled hidden field answers Sent and is dropped
    if (typeof data.hp === 'string' && data.hp.trim()) {
      logger.info?.('formSubmit honeypot', { formId });
      return { status: 'sent', serverNow: now() };
    }
    let tok = null;
    if (form0.who === 'open') {
      tok = readToken(data.token, formId, version);
      if (!tok || now() - tok.issuedAt > TOKEN_TTL_MS) fail('failed-precondition', 'This page is old. Reload the form; your answers stay on this device.', { reason: 'reload' });
      if (now() - tok.issuedAt < MIN_FILL_MS) fail('failed-precondition', 'That was quick. Check your answers and send again.', { reason: 'tooFast' });
    }
    const ip = callerIp(req);
    const who = uid ? `u${mac(`uid:${uid}`).slice(0, 22)}` : `a${mac(`addr:${ip}`).slice(0, 22)}`;
    const rates = rateRefs([
      ['addrMinute', who], ['addrHour', who],
      ...(uid ? [] : [['blockHour', `b${mac(`block:${addrBlock(ip)}`).slice(0, 22)}`]]),
      ['formMinute', formId], ['allDay', 'all'],
    ]);
    const formRef = db.doc(`forms/${formId}`);
    const vRef = db.doc(`forms/${formId}/versions/${version}`);
    const aId = answerIdFor(formId, { oneEach: !!form0.oneEach, uid, clientId });
    const aRef = db.doc(`formAnswers/${aId}`);
    const nRef = tok ? db.doc(`formRate/nonce_${tok.nonce}`) : null;

    const once = () => db.runTransaction(async (tx) => {
      const [fs, vs, as, ns, ...rs] = await Promise.all([tx.get(formRef), tx.get(vRef), tx.get(aRef), nRef ? tx.get(nRef) : null, ...rates.map((r) => tx.get(r.ref))]);
      const form = fs.data();
      const state = formState(form, now());
      if (state !== 'open') fail('failed-precondition', state === 'closed' ? 'This form has closed. Your answers stay on this device.' : 'This form is not open.', { reason: state });
      if (!vs.exists || version > form.liveVersion) fail('failed-precondition', 'This form changed. Reload it; your answers stay on this device.', { reason: 'reload' });
      const chk = checkSubmission(vs.data(), data.answers);
      if (!chk.ok) fail('invalid-argument', 'Some answers need a look.', { errors: chk.errors });
      const hash = answersHash(chk.answers);
      if (as.exists) {
        // F3: the same send again answers Sent; anything else is refused, and nothing stored is returned
        if (as.get('clientId') === clientId && as.get('hash') === hash) return { status: 'sent', again: true };
        if (form.oneEach && uid) fail('already-exists', 'You have already answered this form.', { reason: 'answered' });
        fail('already-exists', 'Reload the form and try again.', { reason: 'reload' });
      }
      if (ns?.exists) fail('failed-precondition', 'This page was already used to send. Reload the form; your answers stay on this device.', { reason: 'reload' });
      if ((form.answerCount || 0) >= LIMITS.answersPerForm) fail('resource-exhausted', 'This form has all the answers it can take.');
      rs.forEach((s, i) => { if ((s.data()?.count || 0) >= rates[i].max) fail('resource-exhausted', 'Too many answers from here just now. Try again in a few minutes; your answers stay on this device.', { reason: 'rate' }); });
      const at = new Date(now());
      tx.create(aRef, {
        formId, version, uid: uid || null, answers: chk.answers, clientId, hash, createdAt: at,
        ...(form.cohortId ? { cohortId: form.cohortId } : {}), ...(member?.groupId ? { groupId: member.groupId } : {}),
      });
      tx.update(formRef, { answerCount: FieldValue.increment(1) });
      if (nRef) tx.set(nRef, { usedAt: at, until: new Date(tok.issuedAt + TOKEN_TTL_MS) });
      rs.forEach((s, i) => tx.set(rates[i].ref, { count: (s.data()?.count || 0) + 1, until: rates[i].until }));
      return { status: 'sent' };
    });
    // a double tap that raced past the read: the second try reads the first answer and answers Sent (or refuses)
    let out;
    try { out = await once(); }
    catch (e) {
      if (e instanceof FormError || ![6, 10, 'already-exists', 'aborted'].includes(e?.code)) throw e;
      out = await once();
    }
    logger.info?.('formSubmit', { formId, again: !!out.again, appCheck: req.app ? 'verified' : 'missing' });
    return { status: 'sent', serverNow: now() };
  }

  // the answers a results role may read (X2: the export goes through this same filter)
  async function rowsFor(auth, formId, role) {
    const snap = await db.collection('formAnswers').where('formId', '==', formId).limit(LIMITS.answersPerForm).get();
    let rows = snap.docs.map((d) => d.data());
    if (role === 'resultsGroup') {
      const led = (await db.collection('groups').where('facilitatorUids', 'array-contains', auth.uid).get()).docs.map((d) => d.id);
      rows = rows.filter((r) => r.groupId && led.includes(r.groupId));
    }
    return rows;
  }
  async function liveVersionOf(formId, form) {
    if (!Number.isInteger(form.liveVersion)) return { version: 0, sections: [], questions: [] };
    return (await db.doc(`forms/${formId}/versions/${form.liveVersion}`).get()).data();
  }

  async function formResults({ auth, data = {} }) {
    const { form, role } = await needRole(auth, data.formId, ['edit', 'results', 'resultsGroup']);
    const [v, rows] = await Promise.all([liveVersionOf(data.formId, form), rowsFor(auth, data.formId, role)]);
    return {
      form: { title: form.title, purpose: form.purpose || '', who: form.who, state: formState(form, now()), closesAt: ms(form.closesAt), answerCount: form.answerCount || 0, liveVersion: form.liveVersion ?? null },
      role, serverNow: now(), summary: summarise(v, rows),
    };
  }

  async function formExport({ auth, data = {} }) {
    const { form, role } = await needRole(auth, data.formId, ['edit', 'results', 'resultsGroup']);
    const names = data.names === true && role === 'edit';
    const [v, rows] = await Promise.all([liveVersionOf(data.formId, form), rowsFor(auth, data.formId, role)]);
    rows.sort((a, b) => (ms(a.createdAt) ?? 0) - (ms(b.createdAt) ?? 0));
    if (names) {
      const uids = [...new Set(rows.map((r) => r.uid).filter(Boolean))];
      const byUid = {};
      await Promise.all(uids.map(async (u) => { const d = (await db.doc(`users/${u}`).get()).data(); byUid[u] = d?.name || d?.displayName || ''; }));
      for (const r of rows) r.name = r.uid ? byUid[r.uid] : '';
    }
    const slug = String(form.title || 'form').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'form';
    return { csv: toCsv(v, rows, { names }), filename: `${slug}-answers.csv`, rows: rows.length };
  }

  return { formCreate, formPublish, formSettings, formLoad, formSubmit, formResults, formExport, _internal: { issueToken, readToken, roleOf } };
}

