// AI Safety India: real Firebase Auth + Firestore behind the same AUTH object the prototype pages use.
//
// Drop-in: in pages/auth.py AUTH_JS, delete the stand-in `const AUTH = { ... };` block and add, above the page script,
//   <script type="module" src="firebase/firebase-auth.js"></script>
// This module sets window.AUTH, so the page's existing calls (AUTH.google(), AUTH.signIn(...), ...) and the MSG map keep working.
// Module scripts run before any click can happen, so the page needs no other change. See pages/FIREBASE.md.
//
// Needs firebase/firebase-config.js next to this file (copy firebase-config.example.js and fill it in).
// Hosting: plain static files on Hostinger. No build step, no npm: the SDK loads from Google's own CDN (gstatic).

import { firebaseConfig, firestoreDatabaseId, APP_CHECK_SITE_KEY, PICK } from './firebase-config.js';

// Security round 5 (R5-5): a page on a host that is not live (localhost, 127.0.0.1, a preview name) has the demo
// project (firebase-config.js pickConfig). With neither the emulators (?emulator=1 on localhost) nor an explicit
// ?live=1, this module stops here, before any Firebase SDK loads, so no sign in, Firestore read or callable leaves the
// computer. Sample pages (?mock=1) never need it.
if (PICK.demo && !PICK.emulator) {
  const why = `Firebase is off on ${location.hostname}: this is not a live address. Add ?emulator=1 to use the local `
    + 'emulators, or ?live=1 to use the real project, with real data, in this tab.';
  console.error(`[AUTH] ${why}`);
  throw new Error(why);
}
// R5-5: a tab on a host that is not live which asked for ?live=1 talks to the real project: say so on every page, in
// red, for as long as it lasts (?live=0 ends it). Drawn before the SDK loads, so it shows even when that fails.
export const LIVE_OPT_IN = PICK.liveAsked;
if (LIVE_OPT_IN) {
  const show = () => {
    if (document.getElementById('aisin-live-banner')) return;
    const b = document.createElement('div');
    b.id = 'aisin-live-banner';
    b.setAttribute('role', 'alert');
    b.textContent = `LIVE DATA: this tab on ${location.hostname} reads and writes the real project. Add ?live=0 to stop.`;
    b.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483647;background:#B00020;color:#fff;'
      + 'font:600 13px/1.4 system-ui,sans-serif;padding:6px 12px;text-align:center;pointer-events:none';
    document.body.prepend(b);
  };
  if (document.body) show(); else addEventListener('DOMContentLoaded', show, { once: true });
}

// One place to change the SDK version. 12.19.0 is the version the live React site already resolves (bun.lock).
// If gstatic ever 404s on it, 11.0.2 is a known-good fallback with the same API for everything used here.
const SDK = 'https://www.gstatic.com/firebasejs/12.19.0';

const [
  { initializeApp },
  {
    getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
    signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile,
    sendEmailVerification, sendPasswordResetEmail, onAuthStateChanged, signOut: fbSignOut, connectAuthEmulator,
  },
  { getFirestore, doc, getDoc, setDoc, serverTimestamp, connectFirestoreEmulator },
] = await Promise.all([
  import(`${SDK}/firebase-app.js`),
  import(`${SDK}/firebase-auth.js`),
  import(`${SDK}/firebase-firestore.js`),
]);

const app = initializeApp(firebaseConfig);

// App Check (reCAPTCHA Enterprise; Phase 7, item 4). OFF while APP_CHECK_SITE_KEY (firebase-config.js) is '': nothing
// below runs and no extra script loads, exactly as before. With a key it starts right after initializeApp, before Auth or
// Firestore are used, so every request carries a token. Enforcement stays "Unenforced" in the console until the owner
// turns it on, after two weeks of metrics (docs/HARDENING_TODO.md). Skipped under ?mock=1 (nothing talks to Firebase)
// and with ?emulator=1 (the emulators do not check App Check). On localhost it asks for a debug token: register the one
// the console prints in Firebase console > App Check > Manage debug tokens.
const LOCAL = PICK.local;
// v2.10 (red team C1): ?mock=1 is read with URLSearchParams, as the server reads it, and never counts on the live host.
// R5-6: the live hosts come from the one list in shared/sites.js (isLiveHost), never a regex here.
export const LIVE_SITE = PICK.live;
const MOCK = !LIVE_SITE && new URLSearchParams(location.search).get('mock') === '1';
// Local testing only: ?emulator=1 on localhost turns the emulators on for this tab and it stays on as you move between
// pages (sessionStorage), so signing out or following a link does not drop you onto the live project. ?emulator=0
// turns it off. Read once, in firebase-config.js pickConfig, which also picks the demo project for it.
const EMULATOR_ASKED = PICK.emulator;
export const APP_CHECK_ON = !!APP_CHECK_SITE_KEY && !MOCK
  && !EMULATOR_ASKED;
let appCheck = null;
if (APP_CHECK_ON) {
  if (LOCAL) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import(`${SDK}/firebase-app-check.js`);
  appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
}

const auth = getAuth(app);
auth.languageCode = 'en';
const db = firestoreDatabaseId && firestoreDatabaseId !== '(default)' ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);

// Local testing only: on localhost, ?emulator=1 talks to the Firebase emulators (cd firebase && firebase emulators:start)
// instead of the live project. Never active on any other host.
export const EMULATOR = EMULATOR_ASKED;
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  // every page's getFunctions(app, 'asia-south1') is this one instance: connect it as soon as the SDK is here (started
  // first, so it runs before any page's own import of it resolves), so no callable from an ?emulator=1 tab goes live.
  // Not awaited: the sign-in page must not wait for it.
  import(`${SDK}/firebase-functions.js`).then((F) => F.connectFunctionsEmulator(F.getFunctions(app, 'asia-south1'), '127.0.0.1', 5001)).catch(() => {});
}
if (EMULATOR && LOCAL) import(/* @vite-ignore */ new URL('/dev/switcher.js', location.origin).href).catch(() => {}); // local "Test as" panel (src/static/dev/); the server 404s /dev/ on every other host

// Shared with sibling modules (firebase/firebase-apply.js, firebase/firebase-admin-db.js), so the app is initialised once.
export { app, auth, db, SDK, appCheck };

// The terms a new account agrees to (the sign-up checkbox): the date of the terms page, src/pages/legal.py UPDATED.
// Change it when the terms change. Stored once on users/{uid} as termsVersion with termsAcceptedAt (server time), firestore.rules termsOk.
export const TERMS_VERSION = '2026-10-20';
// users/{uid}.hub: the hub of the person's city (auth.py HUB_NAMES, firestore.rules userHubs(); a test keeps all three equal)
const HUBS = ['delhi', 'bengaluru', 'agartala'];
// Set by signUp when the terms box was ticked and users/{uid} could not be written yet; saveProfile then writes the terms.
let termsPending = false;
const termsFields = () => ({ termsAcceptedAt: serverTimestamp(), termsVersion: TERMS_VERSION });

const google = new GoogleAuthProvider();
google.setCustomParameters({ prompt: 'select_account' });

// Where the links in verification and reset emails send people back to. Must be an Authorised domain.
// The page's return path (?next=/apply, ?next=/account/application) rides along, so after the link the person signs in
// and lands where they started. Only an address on this site: one leading slash, then a letter or digit (never //host).
// app 0.1 (security review F7): and only a page of the app, never a full address or a public site path.
export const APP_NEXT = /^\/(?:account|admin-v2|admin-v3|app|apply|docs|forms|join)(?:\.html)?(?:[/?#]|$)/i;
export const safeNext = n => {
  const v = String(n || '');
  return /^\/[a-z0-9][\w\-\/.]*(?:[?#][^\s<>"'`\\]*)?$/i.test(v) && !v.includes('..') && !v.includes('//') && APP_NEXT.test(v) ? v : '';
};
const continueUrl = () => {
  let n = ''; try { n = safeNext(new URLSearchParams(location.search).get('next')); } catch (e) { /* no query */ }
  return { url: `${location.origin}/signin${n ? '?next=' + encodeURIComponent(n) : ''}`, handleCodeInApp: false };
};

// Firebase has several codes for the same human situation. Fold them into the codes the page MSG map knows.
const FOLD = {
  'auth/wrong-password': 'auth/invalid-credential',
  'auth/user-not-found': 'auth/invalid-credential',
  'auth/invalid-login-credentials': 'auth/invalid-credential',
  'auth/invalid-email': 'auth/invalid-credential',
  'auth/user-disabled': 'auth/invalid-credential',
  'auth/cancelled-popup-request': 'auth/popup-closed-by-user',
  'auth/user-cancelled': 'auth/popup-closed-by-user',
  'auth/quota-exceeded': 'auth/too-many-requests',
  'resource-exhausted': 'auth/too-many-requests',
  'unavailable': 'auth/network-request-failed',
  'auth/timeout': 'auth/network-request-failed',
  'auth/internal-error': 'auth/network-request-failed',
};
// Anything not folded keeps its own code (for example auth/weak-password, auth/operation-not-allowed,
// permission-denied) so the page falls back to its generic line and the console still shows the real cause.
function fail(e) {
  const code = FOLD[e?.code] || e?.code || 'unknown';
  if (!FOLD[e?.code]) console.warn('[AUTH]', e?.code, e?.message);
  throw { code, cause: e };
}
const who = u => ({ name: u?.displayName || '', email: u?.email || '', uid: u?.uid || '', verified: !!u?.emailVerified });

// The header shows the signed-in person from this small per-browser note (name and user id only, nothing private): the
// uid is the seed of their face (ui/face.js, never initials). The real check is always Firebase; this only decides
// which header to draw.
export function remember(name) {
  try {
    if (name === null) { localStorage.removeItem('aisi:user'); return; }
    const n = String(name || '').trim(), uid = auth.currentUser?.uid || '';
    localStorage.setItem('aisi:user', JSON.stringify(uid ? { name: n, uid } : { name: n }));
  } catch (e) { /* storage blocked: the header stays signed-out */ }
}

// v2.10 (red team C5): signing out takes every form and application draft off this device: the forms (forms.js
// 'aisi:form:<type>@<who>', volunteer-form.js 'aisi:hiring:<role>@<who>') and the application (firebase-apply.js
// 'aisin-apply-<cohort>-<uid>'). The day's send count ('aisi:form:sends', firebase-forms.js) stays.
export const DRAFT_RE = /^(aisi:form:|aisi:hiring:|aisin-apply-)/;
export function clearDrafts() {
  try { Object.keys(localStorage).filter(k => DRAFT_RE.test(k) && k !== 'aisi:form:sends').forEach(k => localStorage.removeItem(k)); }
  catch (e) { /* storage blocked: nothing was kept */ }
}

// 2.12 (load speed): the per-tab "last known data" cache (/cohort/cache.js, keys 'aisin-c:*' in sessionStorage) goes
// on sign-out, whenever nobody is signed in, and when a different person is signed in than the one it was kept for,
// so a page never paints one person's data for another. Done here without importing cache.js.
export const TAB_CACHE_PREFIX = 'aisin-c:';
export function clearTabCache(keepFor) {
  try {
    const s = sessionStorage;
    if (keepFor && s.getItem(TAB_CACHE_PREFIX + 'owner') === keepFor) return;
    const ks = []; for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(TAB_CACHE_PREFIX)) ks.push(k); }
    ks.forEach(k => s.removeItem(k));
  } catch (e) { /* storage blocked: nothing was kept */ }
}

// Popup first everywhere (it works on phones too). Redirect only when the browser will not open a popup.
// Note: redirect sign-in on a site not hosted on Firebase Hosting is unreliable in Safari and other browsers that
// block third-party storage, unless authDomain is served from the site's own domain. See pages/FIREBASE.md.
const NEEDS_REDIRECT = new Set(['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported']);

// After a redirect, the page reloads and the original AUTH.google() promise is gone.
// The result arrives here instead; pages listen with:
//   window.addEventListener('aisi:google-return', e => { who = e.detail; show(2); });   // signup
//   window.addEventListener('aisi:google-return', () => show('done'));                  // signin
const redirectResult = getRedirectResult(auth).then(r => {
  if (!r) return null;
  const u = who(r.user);
  window.dispatchEvent(new CustomEvent('aisi:google-return', { detail: u }));
  return u;
}).catch(e => { console.warn('[AUTH] redirect', e?.code); return null; });

export const AUTH = {
  async google() {
    try {
      const r = await signInWithPopup(auth, google);
      return who(r.user);
    } catch (e) {
      if (NEEDS_REDIRECT.has(e?.code)) {
        await signInWithRedirect(auth, google);       // navigates away; the page never sees this resolve
        return new Promise(() => {});
      }
      fail(e);
    }
  },

  async signIn(email, pw) {
    try {
      const r = await signInWithEmailAndPassword(auth, email.trim(), pw);
      return who(r.user);
    } catch (e) { fail(e); }
  },

  // opts.terms: the person ticked "I agree to the terms" (auth.py checks it before calling). The terms are recorded on
  // users/{uid} at once, with the profile's first fields; if that write fails, saveProfile records them on create.
  async signUp(name, email, pw, { terms = false } = {}) {
    let r;
    try {
      r = await createUserWithEmailAndPassword(auth, email.trim(), pw);
    } catch (e) { fail(e); }
    // The account exists now. A failure below must not show "something went wrong" and invite a second sign-up.
    try { await updateProfile(r.user, { displayName: name.trim().slice(0, 100) }); } catch (e) { console.warn('[AUTH] name', e?.code); }
    if (terms === true) {
      termsPending = true;
      try {
        await setDoc(doc(db, 'users', r.user.uid), { name: name.trim().slice(0, 100), email: r.user.email || '', journeyStep: 1,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...termsFields() });
        termsPending = false;
      } catch (e) { console.warn('[AUTH] terms', e?.code); }
    }
    // the header shows the person only once the email is verified (see onAuthStateChanged below)
    try { await sendEmailVerification(r.user, continueUrl()); } catch (e) { console.warn('[AUTH] verify mail', e?.code); }
    return { ...who(r.user), name: name.trim() };
  },

  // Always resolves for a well-formed email, so the page cannot be used to test which emails have accounts
  // (pair with Email enumeration protection in the console).
  async reset(email) {
    try {
      await sendPasswordResetEmail(auth, email.trim(), continueUrl());
    } catch (e) {
      if (['auth/user-not-found', 'auth/invalid-email', 'auth/missing-email'].includes(e?.code)) return;
      fail(e);
    }
  },

  // users/{uid}: the only profile write the pages make. Field names and limits match firestore.rules.
  async saveProfile({ interests = [], city = '', hub = '' } = {}) {
    const u = auth.currentUser;
    if (!u) throw { code: 'auth/no-current-user' };
    const ref = doc(db, 'users', u.uid);
    try {
      const exists = (await getDoc(ref)).exists();
      const data = {
        name: (u.displayName || '').slice(0, 100),
        email: u.email || '',
        interests: [...new Set(interests)].slice(0, 4),
        city: String(city).slice(0, 80),
        hub: HUBS.includes(hub) ? hub : '',
        updatedAt: serverTimestamp(),
      };
      // termsAcceptedAt and termsVersion go only on create: the rules refuse any later change
      if (!exists) Object.assign(data, { createdAt: serverTimestamp(), journeyStep: 1 }, termsPending ? termsFields() : {});
      try { await setDoc(ref, data, { merge: true }); }
      catch (e) {
        // rules from before the terms fields refuse them: save the profile without them rather than fail the step
        if (!(e?.code === 'permission-denied' && 'termsVersion' in data)) throw e;
        console.warn('[AUTH] terms not accepted by the rules', e?.code);
        delete data.termsAcceptedAt; delete data.termsVersion;
        await setDoc(ref, data, { merge: true });
      }
      if (!exists) termsPending = false;
    } catch (e) { fail(e); }
  },

  // cb(user | null), where user is { name, email, uid, verified }. Returns the unsubscribe function.
  onUser(cb) { return onAuthStateChanged(auth, u => cb(u ? who(u) : null)); },


  // Email and password accounts must verify their email before they get in. Google accounts arrive verified.
  async checkVerified() {
    const u = auth.currentUser; if (!u) throw { code: 'auth/no-current-user' };
    try { await u.reload(); } catch (e) { fail(e); }
    if (u.emailVerified) { await u.getIdToken(true); remember(u.displayName || ''); }
    return !!u.emailVerified;
  },
  async resendVerification() {
    const u = auth.currentUser; if (!u) throw { code: 'auth/no-current-user' };
    try { await sendEmailVerification(u, continueUrl()); } catch (e) { fail(e); }
  },
  currentEmail() { return auth.currentUser?.email || ''; },
  async ready() { await auth.authStateReady(); return auth.currentUser ? who(auth.currentUser) : null; },
  // the person who just came back from a Google redirect (sign up then goes on to its questions), else null
  googleReturn() { return redirectResult; },
  async signOut() {
    clearDrafts();
    clearTabCache();
    // R5-4: Class now's kept attendance is parked, not handed on: each queue is named by its person's uid
    // (aisin:queue:v1:classes:<uid>, admin-v3/classnow.js), so the next person here never sees or sends it, and its
    // owner finds it again on their next sign in. The old shared queue (classes:me, from before the fix) goes.
    try { localStorage.removeItem('aisin:queue:v1:classes:me'); } catch (e) { /* blocked */ }
    forgetAccountView();
    // REVIEW-CODE-3 H2, a shared phone: while still signed in, ask the server to drop this phone's push token (G8's
    // unregisterPushDevice), drop the push subscription and forget the saved token, so the next person here never
    // gets this person's notifications. Never holds the sign-out for more than 6 seconds (offline).
    let saved = null; try { saved = localStorage.getItem('aisin-app-push'); } catch (e) { /* blocked */ }
    if (saved && auth.currentUser && !MOCK) {
      const off = (async () => {
        const [p, F] = await Promise.all([import(new URL('../app/push.js', import.meta.url).href), import(`${SDK}/firebase-functions.js`)]);
        const fns = F.getFunctions(app, 'asia-south1');
        if (EMULATOR) F.connectFunctionsEmulator(fns, '127.0.0.1', 5001);
        const sw = globalThis.navigator && navigator.serviceWorker;
        const registration = sw && sw.getRegistration ? await sw.getRegistration('/').catch(() => null) : null;
        await p.disablePush({ unregister: (d) => F.httpsCallable(fns, 'unregisterPushDevice', { timeout: 6000 })(d), registration });
      })().catch(() => {});
      let t; await Promise.race([off, new Promise((r) => { t = setTimeout(r, 6000); })]); clearTimeout(t);
    }
    try { localStorage.removeItem('aisin-app-push'); } catch (e) { /* blocked */ }
    try { await fbSignOut(auth); } catch (e) { fail(e); }
  },

  // Resolves to the user who just came back from a Google redirect, or null.
  redirectResult,
};

window.AUTH = AUTH;
// Signed out anywhere (a sign-out button on any page, another tab, an ended session): the drafts go too (C5). Only on the
// way out: someone who was signed in on this page, or whose header note says they were signed in on this device.
// Checked before the note is cleared below, in the same callback.
let wasIn = false;
// The account pages keep the last view of the signed-in person on this device (account.script.html, aisin:account:v1).
// Any way out (any sign-out button, another tab, an expired session) or a different person signing in drops it, so a
// shared computer never keeps one person's profile or application on disk for the next.
function forgetAccountView(keepFor) {
  try { const k = 'aisin:account:v1', v = localStorage.getItem(k); if (!v) return;
    if (keepFor) { try { if (JSON.parse(v).uid === keepFor) return; } catch (e) {} }
    localStorage.removeItem(k);
  } catch (e) { /* storage blocked: nothing was kept */ }
}
onAuthStateChanged(auth, u => {
  clearTabCache(u ? u.uid : null);
  forgetAccountView(u ? u.uid : null);
  if (!u) { let note = false; try { note = !!localStorage.getItem('aisi:user'); } catch (e) {} if (wasIn || note) clearDrafts(); }
  wasIn = !!u;
  if (u && u.emailVerified) { if (u.displayName) remember(u.displayName); else try { if (!localStorage.getItem('aisi:user')) remember(''); } catch (e) {} } else remember(null);
});
export default AUTH;
