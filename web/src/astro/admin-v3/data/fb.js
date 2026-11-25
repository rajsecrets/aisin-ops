// The Firebase modules the v3 data stores use, loaded once from this site's firebase/firebase-auth.js and Google's
// CDN, like every admin page (admin-v2/cohort-setup.data.js liveStore). Tests pass their own loader instead.
let cached = null;

export function firebaseLoader(load = null) {
  return async () => {
    if (load) return load();
    if (cached) return cached;
    const auth = await import(/* @vite-ignore */ `${location.origin}/firebase/firebase-auth.js`);
    const F = await import(/* @vite-ignore */ `${auth.SDK}/firebase-firestore.js`);
    cached = { ...auth, F };
    return cached;
  };
}

/** The signed-in person, waiting for the first auth answer. */
export async function currentUser(fb) {
  if (fb.auth.currentUser) return fb.auth.currentUser;
  return new Promise((resolve) => {
    const off = fb.auth.onAuthStateChanged((u) => {
      off();
      resolve(u);
    });
  });
}

/** Admin as the rules see it: an admin claim or staff/{uid}.role 'admin'. Owners are admins through their claim. */
export async function isAdminNow(fb) {
  const u = await currentUser(fb);
  if (!u) return false;
  const t = await u.getIdTokenResult();
  if (t.claims.admin === true) return true;
  const s = await fb.F.getDoc(fb.F.doc(fb.db, 'staff', u.uid)).catch(() => null);
  return !!(s?.exists() && s.data().role === 'admin');
}

export function plainError(message, code) {
  const e = new Error(message);
  e.code = code;
  return e;
}
