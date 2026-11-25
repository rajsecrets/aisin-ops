// AI Safety India: the account pages' data (/account, /account/application, /account/journey, /account/settings, from pages/account.py).
//
// Reuses the app, auth and Firestore that firebase-auth.js set up (same SDK URLs, so the same instances),
// and window.AUTH for sign out and the profile write. Every read and write here is one firestore.rules allows:
//   users/{uid}            own read, own create/update (whitelisted fields, emailOptOut for the reminder switch), own delete
//   applications           list where userId == uid (owner read)
//   cohorts/{cohortId}     read when signed in
// Nothing here writes an application. Withdrawing is allowed by the rules but the page does not offer it yet.

import AUTH, { remember } from './firebase-auth.js';
import { firestoreDatabaseId } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/12.19.0';   // keep in step with firebase-auth.js
const [{ getApp }, { getAuth, onAuthStateChanged, updateProfile, deleteUser }, fs] = await Promise.all([
  import(`${SDK}/firebase-app.js`),
  import(`${SDK}/firebase-auth.js`),
  import(`${SDK}/firebase-firestore.js`),
]);
const { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, query, where, limit, getDocs, serverTimestamp } = fs;

const app = getApp();
const auth = getAuth(app);
const db = firestoreDatabaseId && firestoreDatabaseId !== '(default)' ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);

// Older documents use older words (same map as norm() in firestore.rules).
const OLD = { applied: 'received', 'under review': 'review', under_review: 'review', waitlisted: 'waitlist', declined: 'rejected' };
export const norm = s => { const v = String(s || 'received').trim().toLowerCase(); return OLD[v] || v; };
const toDate = v => !v ? null : typeof v.toDate === 'function' ? v.toDate() : new Date(v);
const okDate = d => d instanceof Date && !isNaN(d) ? d : null;

const err = (e, code) => { console.warn('[ACCOUNT]', e?.code, e?.message); return { code: code || e?.code || 'unknown', cause: e }; };

// The first auth answer: the signed-in user, or null.
const ready = () => new Promise(res => { const off = onAuthStateChanged(auth, u => { off(); res(u); }); });

async function load() {
  const u = auth.currentUser;
  if (!u) throw { code: 'auth/no-current-user' };
  // providers: 'google.com', 'password' (the Sign-in methods rows on /account/settings)
  const user = { uid: u.uid, name: u.displayName || '', email: u.email || '', verified: !!u.emailVerified,
                 providers: (u.providerData || []).map(p => p.providerId) };

  const [p, a] = await Promise.allSettled([
    getDoc(doc(db, 'users', u.uid)),
    // Owner read: the query must filter on userId. Sorted here, so documents without submittedAt still count.
    getDocs(query(collection(db, 'applications'), where('userId', '==', u.uid), limit(50))),
  ]);
  if (p.status === 'rejected') console.warn('[ACCOUNT] profile', p.reason?.code);
  if (a.status === 'rejected') console.warn('[ACCOUNT] applications', a.reason?.code);
  const profile = p.status === 'fulfilled' && p.value.exists() ? p.value.data() : null;

  let application = null;
  if (a.status === 'fulfilled') {
    const apps = a.value.docs.map(d => {
      const x = d.data();
      return { id: d.id, status: norm(x.status), cohortId: x.cohortId || '', trackInterest: x.trackInterest || '',
               submittedAt: okDate(toDate(x.submittedAt)), statusChangedAt: okDate(toDate(x.statusChangedAt)),
               completed: x.completed === true, certificateId: typeof x.certificateId === 'string' ? x.certificateId : '',
               data: x };   // the whole document: /account/application shows the answers, read only
    }).sort((x, y) => (y.submittedAt || 0) - (x.submittedAt || 0));
    application = apps[0] || null;
  }

  let cohort = null;
  if (application?.cohortId) {
    try { const c = await getDoc(doc(db, 'cohorts', application.cohortId)); if (c.exists()) cohort = c.data(); }
    catch (e) { console.warn('[ACCOUNT] cohort', e?.code); }
  }
  // failure codes too: a permission-denied read means this device must not keep showing an older view (security review, 24 Nov 2026)
  const code = r => (r.status === 'rejected' ? String(r.reason?.code || 'unknown') : '');
  return { user, profile, application, cohort, failed: { profile: p.status === 'rejected', application: a.status === 'rejected', codes: { profile: code(p), application: code(a) },
           denied: [p, a].some(r => r.status === 'rejected' && /permission-denied/.test(String(r.reason?.code || ''))) } };
}

// Name (Auth displayName and users/{uid}.name), interests, city and hub. Field rules: firestore.rules userShapeOk.
async function saveProfile({ name, interests = [], city = '', hub = '' }) {
  const u = auth.currentUser;
  if (!u) throw { code: 'auth/no-current-user' };
  const n = String(name || '').trim().slice(0, 100);
  if (n && n !== u.displayName) { try { await updateProfile(u, { displayName: n }); } catch (e) { throw err(e); } }
  await AUTH.saveProfile({ interests, city, hub });    // writes name from displayName, email, interests, city, hub, updatedAt
  remember(n || u.displayName || '');
}

// The reminder switch on /account/settings: users/{uid}.emailOptOut (the reminder function skips people who opted out).
// emailOptOutAt must be the server time (firestore.rules REMINDERS). A profile that does not exist yet is created.
async function setEmailOptOut(off) {
  const u = auth.currentUser;
  if (!u) throw { code: 'auth/no-current-user' };
  const ref = doc(db, 'users', u.uid);
  try {
    const exists = (await getDoc(ref)).exists();
    const data = { emailOptOut: !!off, emailOptOutAt: serverTimestamp(), updatedAt: serverTimestamp() };
    if (!exists) Object.assign(data, { name: (u.displayName || '').slice(0, 100), email: u.email || '', createdAt: serverTimestamp(), journeyStep: 1 });
    await setDoc(ref, data, { merge: true });
  } catch (e) { throw err(e); }
}

// A password reset link to the account's own email (only offered when the account has a password).
async function resetPassword() {
  const u = auth.currentUser;
  if (!u || !u.email) throw { code: 'auth/no-current-user' };
  await AUTH.reset(u.email);
}

async function signOut() { await AUTH.signOut(); remember(null); }

// Deleting needs a recent sign-in. Check first, so nothing is deleted when Firebase would refuse the second half.
const RECENT_MS = 5 * 60 * 1000;
async function remove() {
  const u = auth.currentUser;
  if (!u) throw { code: 'auth/no-current-user' };
  try {
    const t = await u.getIdTokenResult();
    const at = Date.parse(t.authTime);
    if (!isNaN(at) && Date.now() - at > RECENT_MS) throw { code: 'auth/requires-recent-login' };
  } catch (e) { if (e?.code === 'auth/requires-recent-login') throw e; }
  try { await deleteDoc(doc(db, 'users', u.uid)); } catch (e) { throw err(e); }
  try { await deleteUser(u); } catch (e) { throw err(e); }
  remember(null);
}

export const ACCOUNT = { ready, load, saveProfile, setEmailOptOut, resetPassword, signOut, remove, norm };
window.ACCOUNT = ACCOUNT;
export default ACCOUNT;
