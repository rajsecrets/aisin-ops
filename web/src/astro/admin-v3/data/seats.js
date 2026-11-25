// Seats per track per cohort (docs/build/ADMIN-V3-BACKEND-PLAN.md 1.1): cohorts/{id}.tracks[i].seats, a whole number
// 1 to 500, absent when no limit is set. Anyone signed in reads it; only an admin writes it (firestore.rules
// v2TrackOk; operators are refused by the rules). Pages use:
//
//   const S = seatsStore();                         // or seatsStore({ firebase: async () => ({ auth, db, F }) }) in tests
//   await S.loadSeats('cohort-2')                   -> { technical: 20, governance: null }   (by track id)
//   await S.saveSeats('cohort-2', 'technical', 24)  -> { technical: 24, governance: null }   (null takes the limit away)
//
// saveSeats reads the cohort again just before writing and changes only that one track, so an edit made meanwhile in
// Settings is never written over (security review, 24 Nov 2026). It refuses anyone who is not an admin before writing.
import { firebaseLoader, isAdminNow, plainError } from './fb.js';

export const SEATS_MIN = 1;
export const SEATS_MAX = 500;

/** A valid seat count, or null for "no limit set". Anything else throws. */
export function checkSeats(n) {
  if (n === null || n === undefined || n === '') return null;
  const v = Number(n);
  if (!Number.isInteger(v) || v < SEATS_MIN || v > SEATS_MAX) throw plainError(`Seats are a whole number from ${SEATS_MIN} to ${SEATS_MAX}.`, 'bad-seats');
  return v;
}

/** { trackId: seats | null } from a cohort's tracks list. */
export function seatsOf(tracks) {
  const out = {};
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (!t || typeof t.id !== 'string') continue;
    out[t.id] = Number.isInteger(t.seats) ? t.seats : null;
  }
  return out;
}

/** The tracks list with only trackId's seats changed (null removes the field). Throws when the track is not there. */
export function withSeats(tracks, trackId, n) {
  const list = Array.isArray(tracks) ? tracks : [];
  if (!list.some((t) => t?.id === trackId)) throw plainError('That track is not in this cohort any more. Reload the page.', 'no-track');
  return list.map((t) => {
    if (t?.id !== trackId) return t;
    const { seats, ...rest } = t;
    return n == null ? rest : { ...rest, seats: n };
  });
}

export function seatsStore({ firebase = null } = {}) {
  const fb = firebaseLoader(firebase);
  const read = async (cohortId) => {
    const { db, F } = await fb();
    const snap = await F.getDoc(F.doc(db, 'cohorts', cohortId));
    if (!snap.exists()) throw plainError('This cohort was not found.', 'no-cohort');
    return snap.data();
  };
  return {
    async loadSeats(cohortId) {
      return seatsOf((await read(cohortId)).tracks);
    },
    async saveSeats(cohortId, trackId, seats) {
      const n = checkSeats(seats);
      const f = await fb();
      if (!(await isAdminNow(f))) throw plainError('Only an admin can change the seats.', 'not-admin');
      const fresh = await read(cohortId);
      const next = withSeats(fresh.tracks, trackId, n);
      await f.F.updateDoc(f.F.doc(f.db, 'cohorts', cohortId), { tracks: next });
      return seatsOf(next);
    },
  };
}
