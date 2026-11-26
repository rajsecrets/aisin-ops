// AI Safety India: the one write behind our own forms (pages/forms.py, feature #8, and pages/hiring.py): career advising,
// volunteer (the open form and the role pages), project proposals, organisations, contact, the hub join forms, the session
// docs and university groups. No account needed.
//
// The page loads this with import('<base>firebase/firebase-forms.js') when a form is sent (or, for a signed-in person,
// to fill in their name and email). It reuses the app, auth and db that firebase-auth.js initialised.
//
// FORMS.send() is the one way a page sends a form. Every form gets the same spam and review checks here:
//   review   a review state (?mock=1, ?state=..., ?step=...) never writes anything: { review: true }
//   honeypot the hidden hp_url field filled in: a bot. Nothing is written; the page shows its sent state: { bot: true }
//   too fast sent less than MIN_FILL_MS (4 seconds) after the page opened: treated the same as a bot
//   per day  at most PER_DAY (5) sends a day from one device (localStorage 'aisi:form:sends'), across all forms:
//            the sixth throws { code: 'too-many' } and the page says so
//
// What the rules need (firebase/firestore.rules, match /submissions/{id}, create, subCreateOk):
//   type in advising | volunteer | project | org | contact | hub-join (answers.hub) | group-docs | uni-group, status 'new',
//   name 1 to 100, an email matching EMAIL_RE, answers with only the keys of the type and every answer the form requires,
//   links matching URL_RE, consents { privacy: true, updates, at: server time }, ref like ADV-4K7Q, uid only your own,
//   createdAt server time. The id is a fresh random one, so a retry after a timeout cannot overwrite anything.
// Nothing is cut here: the page refuses text over a limit with a message, and the rules refuse it too.
// On create, onSubmissionCreated (functions/src/instant.js) emails a confirmation and a team notice.

import { isLiveHost } from '../shared/sites.js';
import { auth, db, SDK } from './firebase-auth.js';

const { collection, doc, setDoc, serverTimestamp } = await import(`${SDK}/firebase-firestore.js`);

const TYPES = ['advising', 'volunteer', 'project', 'org', 'contact', 'hub-join', 'group-docs', 'uni-group'];
// The one email pattern and the one link rule, as the pages check them (forms.py, hiring.py) and firestore.rules
// emailRe() and urlRe(). A test (firebase/test/forms-required.rules.test.mjs) keeps all of them equal.
export const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const URL_RE = /^https:\/\/\S+\.\S+$/;
// v2.10 (red team B1): the stored address has only plain ASCII address characters (rules emailCharsRe(), PATTERNS.EMAIL_CHARS):
// no '(comments)', quotes or brackets. Invisible characters a paste may carry (soft hyphens, zero widths) are removed first.
export const EMAIL_CHARS_RE = /^[A-Za-z0-9._+=?^{|}~#$&*\/'@-]+$/;
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;
export const cleanEmail = (e) => String(e || '').replace(INVISIBLE, '').trim();
export const MIN_FILL_MS = 4000, PER_DAY = 5;
const SENDS = 'aisi:form:sends';

// A write waits for the server. Offline it would wait for ever, so give up after a while and say so.
const within = (p, ms = 20000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no({ code: 'unavailable' }), ms))]);
const today = () => new Date().toISOString().slice(0, 10);
const sentToday = () => { try { const c = JSON.parse(localStorage.getItem(SENDS) || '{}'); return c.day === today() ? +c.n || 0 : 0; } catch (e) { return 0; } };
const countSend = () => { try { localStorage.setItem(SENDS, JSON.stringify({ day: today(), n: sentToday() + 1 })); } catch (e) { /* storage blocked */ } };
// v2.10 (red team C1, second lock): review states are parsed with URLSearchParams and never honoured on the live host, so
// a crafted ?mock=1 link on aisafetyindia.org can never make a real send look sent while writing nothing.
export const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js
// (test/review-states.test.mjs reads the key list inside isReview: every key must be one the server drops on the live host.)
const isReview = () => {
  if (LIVE_HOST.test(String(location.hostname || ''))) return false;
  const q = new URLSearchParams(location.search);
  return ['mock', 'state', 'step'].some((k) => q.has(k));
};

export const FORMS = {
  real: true,
  EMAIL_RE, URL_RE, MIN_FILL_MS, PER_DAY,

  // the signed-in person, to fill in name and email; null when signed out
  async user() {
    await auth.authStateReady();
    const u = auth.currentUser;
    return u ? { uid: u.uid, name: u.displayName || '', email: u.email || '' } : null;
  },

  // How many more sends this device has today (the page may check before it starts to send).
  left() { return Math.max(0, PER_DAY - sentToday()); },

  // The form send every page uses. payload: { name, email, answers, privacy, updates, ref, page }.
  // guard: { startedAt: the time the page opened (Date.now()), honeypot: the hp_url field's value }.
  // -> { review: true } | { bot: true } (nothing written) | { id, ref } (written). Throws { code: 'too-many' } or the write's error.
  async send(type, payload, { startedAt = 0, honeypot = '' } = {}) {
    if (isReview()) return { review: true, ref: payload?.ref || '' };
    if (String(honeypot || '') !== '' || Date.now() - startedAt < MIN_FILL_MS) return { bot: true, ref: payload?.ref || '' };
    if (sentToday() >= PER_DAY) throw { code: 'too-many' };
    const r = await this.submit(type, payload);
    countSend();
    return r;
  },

  // setDoc(doc(db, 'submissions', <random id>), { ... })  ->  { id, ref }. Use send(), which adds the checks above.
  async submit(type, { name, email, answers, privacy, updates, ref, page } = {}) {
    if (!TYPES.includes(type)) throw { code: 'invalid-argument' };
    if (privacy !== true) throw { code: 'invalid-argument' };
    const mail = cleanEmail(email);
    if (!EMAIL_RE.test(mail) || !EMAIL_CHARS_RE.test(mail)) throw { code: 'invalid-argument' };
    // a Firestore auto id (20 letters and digits): the only id the rules accept (v2.10, red team B3)
    const ref2 = doc(collection(db, 'submissions'));
    const d = {
      type, status: 'new', name: String(name || '').trim(), email: mail,
      answers: answers || {}, consents: { privacy: true, updates: updates === true, at: serverTimestamp() },
      createdAt: serverTimestamp(),
    };
    if (typeof ref === 'string' && ref) d.ref = ref;
    if (typeof page === 'string' && page) d.page = page.slice(0, 200);
    if (auth.currentUser) d.uid = auth.currentUser.uid;
    await within(setDoc(ref2, d));
    return { id: ref2.id, ref: d.ref || '' };
  },
};

export default FORMS;
