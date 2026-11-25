// AI Safety India: the real SUBMIT object behind pages/apply.py (apply.html).
//
// The page loads this with import('./firebase/firebase-apply.js') unless ?mock=1 (or a review state such as ?step=3)
// is in the address, and uses the exported SUBMIT in place of its stand-in. Same methods, same return shapes.
// It reuses the app, auth and db that firebase-auth.js initialised (that module also sets window.AUTH for the header).
//
// What the rules need (firebase/firestore.rules, match /applications/{appId}, create):
//   signed in, email_verified on the ID token, userId == uid, status 'received', ageConfirmed and consentGiven true,
//   submittedAt (and consentTimestamp) == request.time, only the allowed fields with their size limits,
//   and an existing cohorts/{cohortId} document (created by firebase/scripts/seed-cohort.mjs).
//
// Which cohort (2.11, T06): no cohort id is written in the code. ?cohort=<id> in the address picks one; otherwise it is
// the cohort taking applications now, the latest to open first. Taking applications (the applications switch plan,
// sections 2 and 8): status 'open' (old word) or 'Applications open' (new word), and now from openAt (else opensAt)
// and before closeAt (else closesAt), read through shared/logic/applications.js windowOf. pickOpen() is that rule,
// pickScheduled() the next cohort that opens later; test/cohort-apply.test.mjs checks both. chosen() reads Firestore
// once per page. Times people read are in the cohort's home zone when the record names one, else the person's own.
//
// Duplicates: the document id is fixed per person, cohort and role (`${cohortId}_${uid}_${role}`).
// A second create of the same id is an update, which the rules refuse for applicants, so one person
// cannot file the same application twice, even from two tabs or after a retry.

import { auth, db, SDK } from './firebase-auth.js';
import { applicationsState, TAKING, windowOf } from '../shared/logic/applications.js';
import { formatTime, isZone, localDate, zonedParts } from '../shared/time.js';

const [
  { collection, doc, getDoc, getDocs, query, where, setDoc, updateDoc, arrayUnion, serverTimestamp },
  { sendEmailVerification },
] = await Promise.all([
  import(`${SDK}/firebase-firestore.js`),
  import(`${SDK}/firebase-auth.js`),
]);

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;          // a cohort id we make (shared/schemas/cohort-limits.js V2_PATTERNS.ID)
const TRACK_ID = /^[a-z][a-z0-9-]{0,39}$/;         // a track id (V2_PATTERNS.TRACK_ID)
let COHORT = '';                                   // set by chosen(); '' while no cohort is open

// The cohort a page applies to: from a list of { id, data } (data as stored in cohorts/{id}), the open one whose
// application window holds `now`, the latest to open first (then the id, so the answer never depends on the order).
// Returns that { id, data }, or null when none is open.
export function pickOpen(list, now) {
  const open = (list || []).filter((c) => {
    if (!c || typeof c.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(c.id) || !c.data || !['open', 'Applications open'].includes(c.data.status)) return false;
    const w = windowOf(c.data);
    return !(w.openAt !== null && now < w.openAt) && !(w.closeAt !== null && now >= w.closeAt);
  });
  open.sort((a, b) => (windowOf(b.data).openAt || 0) - (windowOf(a.data).openAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return open[0] || null;
}

// The cohort that opens next (status taking applications, openAt after now), the soonest first, or null
export function pickScheduled(list, now) {
  const soon = (list || []).filter((c) => {
    if (!c || typeof c.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(c.id) || !c.data || !['open', 'Applications open'].includes(c.data.status)) return false;
    const w = windowOf(c.data);
    return w.openAt !== null && now < w.openAt && !(w.closeAt !== null && w.closeAt <= w.openAt);
  });
  soon.sort((a, b) => windowOf(a.data).openAt - windowOf(b.data).openAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return soon[0] || null;
}

// "Mon 7 Dec 2026, 11:59 pm IST" in a zone (shared/time.js gives the time and the zone's short name)
const WEEKDAY = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function whenWords(ms, zone) {
  const p = zonedParts(ms, zone);
  return `${WEEKDAY[p.weekday]} ${p.day} ${MONTH[p.month - 1]} ${p.year}, ${formatTime(ms, zone)}`;
}
// the zone a person reads the times in: the cohort's home zone when the record names one, else their own
function zoneFor(d) {
  if (d && isZone(d.homeZone)) return d.homeZone;
  try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (isZone(z)) return z; } catch (e) { /* no Intl zone */ }
  return 'UTC';
}
// The line over the form (plan section 8): when applications close, and "Last days to apply" in the last 3 days
export function deadlineLine(data, now, zone) {
  const s = applicationsState(data, now);
  if (s.closeAt === null || (s.state !== 'open' && s.state !== 'closing')) return '';
  const close = `Applications close ${whenWords(s.closeAt, zone)}`;
  return s.state === 'closing' ? `Last days to apply. ${close}` : close;
}

// Size limits from appShapeOk in firestore.rules. Strings are trimmed to fit, so a long answer never fails the whole write.
const MAX = {
  name: 100, email: 254, role_affiliation: 200, careerStage: 100, linkedinUrl: 300, location: 150,
  applyingAs: 50, trackInterest: 100, backgroundMatch: 2000, whyNow: 4000, priorWork: 4000, proudOf: 4000,
  referralSource: 300, nomineeName: 100, nomineeEmail: 254, nomineeNameEmail: 400,
};
const BOOLS = ['partnerShareConsent', 'updatesConsent'];
const ANSWER_ID = /^q([1-9]|[1-5][0-9]|60)$/;

// A write waits for the server. Offline it would wait for ever, so give up after a while and say so.
const within = (p, ms = 20000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no({ code: 'unavailable' }), ms))]);
// The role part of the fixed application id, as firestore.rules applyingSlug(): no role is 'participant'.
const roleSlug = (applyingAs) => String(applyingAs || 'participant').toLowerCase().replace(/[^a-z]/g, '');
const err = e => { console.warn('[SUBMIT]', e?.code, e?.message || e); return { code: e?.code || 'unknown', cause: e }; };

// The rules read email_verified from the ID token, which can be older than the account.
// After someone verifies, refresh the token once so the first submit is not refused.
async function freshVerified(u) {
  if (!u) return false;
  try { await u.reload(); } catch (e) { console.warn('[SUBMIT] reload', e?.code); }
  const now = auth.currentUser || u;
  if (!now.emailVerified) return false;
  try {
    const t = await now.getIdTokenResult();
    if (t.claims.email_verified !== true) await now.getIdToken(true);
  } catch (e) { console.warn('[SUBMIT] token', e?.code); }
  return true;
}

// Read once per page: the asked-for cohort (?cohort=<id>), else the open one. Resolves to { id, data } or null.
let CHOSEN = null;
let TAKING_LIST = [];   // the cohorts with a status that takes applications, as read by chosen() (for the scheduled line)
function chosen() {
  if (!CHOSEN) CHOSEN = (async () => {
    const asked = new URLSearchParams(location.search).get('cohort');
    let c = null;
    if (asked && ID_RE.test(asked)) {
      const s = await within(getDoc(doc(db, 'cohorts', asked)), 15000);
      c = s.exists() ? { id: s.id, data: s.data() } : null;
    } else {
      // both words: 'open' (the v1 cohorts and the old seed) and 'Applications open' (the Admin switch)
      const s = await within(getDocs(query(collection(db, 'cohorts'), where('status', 'in', [...TAKING]))), 15000);
      TAKING_LIST = s.docs.map((d) => ({ id: d.id, data: d.data() }));
      c = pickOpen(TAKING_LIST, Date.now());
    }
    COHORT = c ? c.id : '';
    return c;
  })().catch((e) => { CHOSEN = null; throw e; });   // a failed read is tried again next time
  return CHOSEN;
}
// the tracks an applicant may choose (2.11 cohorts/{id}.tracks): the ones not turned off, in their order
const tracksOf = (d) => (Array.isArray(d && d.tracks) ? d.tracks : [])
  .filter((t) => t && t.active !== false && TRACK_ID.test(String(t.id || '')) && typeof t.name === 'string' && t.name.trim())
  .map((t) => ({ id: t.id, name: t.name.trim(), description: typeof t.description === 'string' ? t.description : '' }));

export const SUBMIT = {
  real: true,
  get cohortId() { return COHORT; },

  // onAuthStateChanged, first answer: the signed-in person or null.
  async user() {
    await auth.authStateReady();
    const u = auth.currentUser;
    if (!u) return null;
    const verified = u.emailVerified || await freshVerified(u);
    return { uid: u.uid, name: u.displayName || '', email: u.email || '', emailVerified: verified };
  },

  async recheckVerified() { return freshVerified(auth.currentUser); },

  async resendVerification() {
    const u = auth.currentUser;
    if (!u) throw { code: 'permission-denied' };
    try { await sendEmailVerification(u, { url: `${location.origin}${location.pathname}`, handleCodeInApp: false }); }
    catch (e) { throw err(e); }
  },

  // Is the cohort taking applications? cohorts/{id} is readable by anyone signed in.
  // Open means: the document exists, its status takes applications ('open' or 'Applications open'), and now is from
  // openAt (else opensAt) and before closeAt (else closesAt) when those are set (pickOpen, as the rules).
  // Read again each time (the page asks again on submit), so a cohort that closed while someone wrote is caught.
  async cohortOpen() {
    try {
      const c = await chosen();
      if (!c) return false;
      const s = await within(getDoc(doc(db, 'cohorts', c.id)), 15000);
      return !!(s.exists() && pickOpen([{ id: s.id, data: s.data() }], Date.now()));
    } catch (e) { throw err(e); }
  },

  // What the page shows of the cohort: its name and start date, the tracks to choose from (none on a v1 cohort), and
  // the deadline line over the form ('' when the cohort has no close date). The start date is firstWeekStart (a time,
  // read as a date in the cohort's zone), else the old startDate text.
  async cohort() {
    try {
      const c = await chosen();
      if (!c) return null;
      const d = c.data || {};
      const zone = zoneFor(d);
      const first = windowOf({ firstWeekStart: d.firstWeekStart }).startAt;
      const startDate = first !== null ? localDate(first, zone) : typeof d.startDate === 'string' ? d.startDate : '';
      return { id: c.id, name: typeof d.name === 'string' ? d.name : '', startDate,
        system: d.system === 'v2' ? 'v2' : 'v1', tracks: tracksOf(d), deadline: deadlineLine(d, Date.now(), zone) };
    } catch (e) { throw err(e); }
  },

  // The closed card's line when a cohort is scheduled to open later (plan section 8), else ''. With ?cohort=<id> in
  // the address, that cohort only.
  async scheduled() {
    try {
      const c = await chosen();
      const next = pickScheduled(c ? [c] : TAKING_LIST, Date.now());
      return next ? `Applications open on ${whenWords(windowOf(next.data).openAt, zoneFor(next.data))}.` : '';
    } catch (e) { return ''; }
  },

  // The form built in admin Settings (cohorts/{id}.form), or null so the page uses its built-in one.
  async form() {
    try {
      const c = await chosen();
      const f = c && c.data ? c.data.form : null;
      return f && Array.isArray(f.questions) && f.questions.length ? f : null;
    } catch (e) { throw err(e); }
  },

  // Drafts stay on this device, one per account and cohort (a shared laptop never shows one person's answers to another).
  key() { return `aisin-apply-${COHORT}-${auth.currentUser?.uid || 'anon'}`; },
  async loadDraft() { try { await chosen(); return COHORT ? JSON.parse(localStorage.getItem(this.key()) || 'null') : null; } catch (e) { return null; } },
  async saveDraft(d) { try { await chosen(); if (COHORT) localStorage.setItem(this.key(), JSON.stringify(d)); } catch (e) { /* storage blocked */ } },
  async clearDraft() { try { await chosen(); if (COHORT) localStorage.removeItem(this.key()); } catch (e) { /* storage blocked */ } },

  // Own applications for this cohort (the rules only allow a query filtered on userId == uid).
  // Equality filters only, so no composite index is needed. Also catches documents the earlier site wrote with random ids.
  async alreadyApplied(uid, applyingAs) {
    try {
      await chosen();
      if (!COHORT) return false;
      const snap = await within(getDocs(query(collection(db, 'applications'), where('userId', '==', uid), where('cohortId', '==', COHORT))), 15000);
      // v2.10: compared as the id's role part (firestore.rules applyingSlug), so '' and 'Participant' are the same role,
      // exactly as the fixed id {cohort}_{uid}_{role} treats them. Withdrawn counts: the fixed id is taken.
      const mine = roleSlug(applyingAs);
      return snap.docs.some(d => roleSlug(d.data().applyingAs) === mine);
    } catch (e) { throw err(e); }
  },

  // v2.9, the "started" marker for the reminder emails (pages/REMINDERS.md): users/{uid}.applyStarted =
  // { cohort, at, step, updatedAt }, and never any answers. at is the first start for this cohort, kept on later writes;
  // step is the apply page's step, 2 to 7. The page calls this at most once per step change, debounced. Any failure is
  // silent and never reaches the form. Rules: applyStartedShapeOk and applyStartedWriteOk in firestore.rules.
  _started: undefined,   // the stored marker as last read; undefined = read it (again) before the next write
  _noProfile: false,     // no users/{uid} document: the rules only allow an update, so there is nothing to mark
  async markStarted(step) {
    try {
      const u = auth.currentUser;
      await chosen();
      if (this._noProfile || !COHORT || !u || !u.emailVerified || !Number.isInteger(step) || step < 2 || step > 7) return;
      const ref = doc(db, 'users', u.uid);
      if (this._started === undefined) {
        const s = await within(getDoc(ref), 10000);
        if (!s.exists()) { this._noProfile = true; return; }
        this._started = s.data().applyStarted || null;
      }
      const old = this._started, keep = !!(old && old.cohort === COHORT && old.at);
      await within(updateDoc(ref, { applyStarted: { cohort: COHORT, at: keep ? old.at : serverTimestamp(), step, updatedAt: serverTimestamp() } }), 10000);
      // a first start was stamped by the server: read it back before the next write, which must keep it
      this._started = keep ? { ...old, step } : undefined;
    } catch (e) { this._started = undefined; console.warn('[SUBMIT] started marker', e?.code); }
  },

  docId(uid, applyingAs) { return `${COHORT}_${uid}_${roleSlug(applyingAs)}`; },

  async submit(uid, answers) {
    const u = auth.currentUser;
    if (!u || u.uid !== uid) throw { code: 'permission-denied' };
    if (!(await freshVerified(u))) throw { code: 'unverified' };
    if (!(await chosen()) || !COHORT) throw { code: 'cohort-closed' };

    const data = {};
    for (const [k, max] of Object.entries(MAX)) if (k in answers) data[k] = String(answers[k] ?? '').trim().slice(0, max);
    for (const k of BOOLS) if (k in answers) data[k] = !!answers[k];
    // custom questions (answersOk in the rules): ids q1 to q60, a string up to 8,000 characters or up to 20 choices of 200
    const extra = {};
    for (const [k, v] of Object.entries(answers.answers || {})) {
      if (!ANSWER_ID.test(k)) continue;
      if (Array.isArray(v)) extra[k] = v.slice(0, 20).map(x => String(x).slice(0, 200));
      else extra[k] = String(v ?? '').trim().slice(0, 8000);
    }
    if (Object.keys(extra).length) data.answers = extra;
    if (Number.isInteger(answers.formVersion) && answers.formVersion >= 1) data.formVersion = answers.formVersion;
    // 2.11 (T06): the chosen track's id; the page sends it only for a v2 cohort with tracks (needs the trackId rule)
    if (typeof answers.trackId === 'string' && TRACK_ID.test(answers.trackId)) data.trackId = answers.trackId;
    Object.assign(data, {
      email: (u.email || data.email || '').slice(0, 254),
      ageConfirmed: true,
      userId: uid,
      cohortId: COHORT,
      status: 'received',
      submittedAt: serverTimestamp(),
      consentGiven: true,
      consentTimestamp: serverTimestamp(),
    });

    const id = this.docId(uid, data.applyingAs);
    try { await within(setDoc(doc(db, 'applications', id), data)); }
    catch (e) {
      // v2.10 (one application per person, cohort and role): the fixed id is already there, so the write was an update the
      // rules refuse. Say so plainly instead of "your session has ended" ({ code: 'already-applied', id }).
      if (e?.code === 'permission-denied') {
        let taken = false;
        try { taken = (await within(getDoc(doc(db, 'applications', id)), 10000)).exists(); } catch (e2) { /* not ours to read, or offline */ }
        if (taken) throw { code: 'already-applied', id };
      }
      throw err(e);
    }

    // The account page lists applicationIds. Best effort: the application itself is already saved.
    const uref = doc(db, 'users', uid);
    try { await within(updateDoc(uref, { applicationIds: arrayUnion(id), updatedAt: serverTimestamp() }), 10000); }
    catch (e) {
      if (e?.code === 'not-found') {
        try {
          await within(setDoc(uref, { name: (u.displayName || '').slice(0, 100), email: u.email || '', applicationIds: [id],
            journeyStep: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }), 10000);
        } catch (e2) { console.warn('[SUBMIT] profile create', e2?.code); }
      } else console.warn('[SUBMIT] profile link', e?.code);
    }

    // A short reference people can quote in an email; the full id is what admins see.
    return { id, ref: uid.slice(0, 6).toUpperCase() };
  },
};

export default SUBMIT;
