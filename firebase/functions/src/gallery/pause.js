// People gallery (Community): the server's pause (night security S10, 25 Nov 2026). Written and tested, NOT exported from
// index.js, not deployed. The signals step (docs/build/ADMIN-V3-BACKEND-PLAN.md, "Signals and the pause") calls
// pauseMember when it decides a member is scraping; Maithili's appeal review calls resumeMember.
//
// One batch, so the two never disagree:
//   galleryAccess/{uid}    paused true: the member reads and writes nothing in Community (rules galleryAccessOk)
//   galleryProfiles/{uid}  visibility 'held', the old one kept in heldVisibility: the profile stops showing to others at
//                          once, in reads and in lists (every list filters on visibility), and the owner cannot write
//                          or clear it (rules: owner writes allow only everyone or group, and a held profile is
//                          refused for update)
// The owner's own pause (the "Pause my profile" switch, field paused) is theirs and is left alone.
// db is a Firestore (firebase-admin) instance, or a fake with doc(path), batch() and get(). FieldValue is firebase-admin's
// (passed in, as alerts.js does), so the lifted pause leaves no field behind that the owner's rules would refuse.

const UID = /^[A-Za-z0-9_-]{1,128}$/;
const WHY = new Set(['scraping', 'reports', 'signals', 'team']);

function checkUid(uid) {
  if (typeof uid !== 'string' || !UID.test(uid)) throw new Error('pause: a member uid is needed');
}

/** Pause a member in Community: access and profile in one batch. Returns { profile: true } when a profile was marked. */
export async function pauseMember(db, uid, { why = 'signals', now = new Date() } = {}) {
  checkUid(uid);
  const reason = WHY.has(why) ? why : 'signals';
  const access = db.doc(`galleryAccess/${uid}`);
  const profile = db.doc(`galleryProfiles/${uid}`);
  const snap = await profile.get();
  const b = db.batch();
  b.set(access, { paused: true, pausedWhy: reason, pausedAt: now }, { merge: true });
  const was = snap.exists ? snap.data()?.visibility : null;
  if (snap.exists && was !== 'held') b.set(profile, { visibility: 'held', heldVisibility: was === 'group' ? 'group' : 'everyone' }, { merge: true });
  await b.commit();
  return { profile: !!snap.exists };
}

/** Lift the server's pause (after an appeal): access opens again and the profile shows as its owner left it. */
export async function resumeMember(db, uid, { FieldValue } = {}) {
  checkUid(uid);
  const access = db.doc(`galleryAccess/${uid}`);
  const profile = db.doc(`galleryProfiles/${uid}`);
  const snap = await profile.get();
  const b = db.batch();
  if (!FieldValue?.delete) throw new Error('resume: FieldValue is needed');
  b.set(access, { paused: false, pausedWhy: FieldValue.delete(), pausedAt: FieldValue.delete() }, { merge: true });
  const held = snap.exists ? snap.data()?.heldVisibility : null;
  if (snap.exists && snap.data()?.visibility === 'held') b.set(profile, { visibility: held === 'group' ? 'group' : 'everyone', heldVisibility: FieldValue.delete() }, { merge: true });
  await b.commit();
  return { profile: !!snap.exists };
}
