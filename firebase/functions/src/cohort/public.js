// The public face of each cohort (release 2.11, task T07): cohortsPublic/{cohortId}, a small projection of
// cohorts/{cohortId} that anyone may read. The website's server (server/cohort-public.js) lists these documents over
// the Firestore REST API with the public web config, like orgs and certificates, and fills the cohort marks on the
// course pages. So no private field of a cohort (form, settings, automations, review anchors, operators) ever needs a
// public read rule.
//
//   publicProjection(cohortId, cohort, { homeZone })  pure: the public document, or null when the cohort must not show
//   syncPublicCohort(db, cohortId, cohort, opts)      writes, rewrites or deletes cohortsPublic/{cohortId}; idempotent
//   syncAllPublicCohorts(db, opts)                    the same for every cohort (backfill, and a repair after a restore)
//
// What is public: name, number, format, a public status, the application window, the start, the home zone the times
// are shown in, and the active tracks (id, name, description). Nothing else.
//
// Public status (the server moves it on with the clock, so a date passing shows without a write):
//   upcoming   v2 Planning with openAt set (announced); v1 never (v1 'draft' is not public)
//   open       v2 Applications open; v1 'open'
//   closed     v2 Reviewing, Onboarding; v1 'closed'
//   running    v2 Running, Closing
//   finished   v2 Closed, Archived
// Not public at all: v1 'draft', v2 Planning without openAt, a cohort with no name, an unknown status.
//
// The cohort record shape is shared/schemas/cohort.js (v2 fields) plus the fields every cohort has (name, status, the
// v1 opensAt, closesAt, startDate; the v2 anchors openAt, closeAt, firstWeekStart of LOGIC.md 1, row 6).
// This file imports nothing, so it runs the same in the functions and in the repo's tests (node --test).
//
// A projection is derived data, not a state change: it writes no event (LOGIC.md 3: events are for state changes),
// sends nothing and ignores test mode and automation modes. It never writes when nothing public changed, so a
// re-delivered trigger costs one read and no write.

export const PUBLIC_COLLECTION = 'cohortsPublic';
export const PUBLIC_STATUSES = Object.freeze(['upcoming', 'open', 'closed', 'running', 'finished']);
export const PUBLIC_LIMITS = Object.freeze({ name: 80, description: 500, maxTracks: 4, id: 100 });

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const TRACK_ID_RE = /^[a-z][a-z0-9-]{0,39}$/;
const DATE_RE = /^\d{4}-\d\d-\d\d$/;

// v1 status -> public status (v1 'draft' and anything else: not public)
const V1 = { open: 'open', closed: 'closed' };
// v2 status (LOGIC 2.14) -> public status
const V2 = {
  'Applications open': 'open',
  Reviewing: 'closed',
  Onboarding: 'closed',
  Running: 'running',
  Closing: 'running',
  Closed: 'finished',
  Archived: 'finished',
};

// An instant from what Firestore gives (an Admin SDK Timestamp, a {seconds, nanoseconds} map), a Date, epoch
// milliseconds or an ISO string with a zone; null for anything else (a string with no zone is never guessed).
export function instantOf(x) {
  if (x === null || x === undefined || x === '') return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (x instanceof Date) return Number.isFinite(x.getTime()) ? x.getTime() : null;
  if (typeof x === 'object' && typeof x.toMillis === 'function') {
    const ms = x.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof x === 'object' && Number.isFinite(x.seconds)) return x.seconds * 1000 + Math.floor((x.nanoseconds || 0) / 1e6);
  if (typeof x === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(x)) {
    const ms = Date.parse(x);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}
const iso = (x) => {
  const ms = instantOf(x);
  return ms === null ? null : new Date(ms).toISOString();
};

export function isZone(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function publicStatus(cohort) {
  const s = cohort.status;
  if (cohort.system === 'v2') {
    if (s === 'Planning') return instantOf(cohort.openAt) !== null ? 'upcoming' : null;
    return V2[s] || null;
  }
  // v1 (no 'system'), and a v2 status written on a cohort without 'system' (the import of Cohort 2 may do that)
  return V1[s] || V2[s] || (s === 'Planning' && instantOf(cohort.openAt) !== null ? 'upcoming' : null);
}

function publicTracks(tracks) {
  if (!Array.isArray(tracks)) return [];
  const out = [];
  for (const t of tracks) {
    if (!t || typeof t !== 'object' || t.active === false || !TRACK_ID_RE.test(String(t.id || ''))) continue;
    const name = text(t.name, PUBLIC_LIMITS.name);
    if (!name || out.some((x) => x.id === t.id)) continue;
    out.push({ id: t.id, name, description: text(t.description, PUBLIC_LIMITS.description) });
    if (out.length === PUBLIC_LIMITS.maxTracks) break;
  }
  return out;
}

// The public document for one cohort, or null when it must not show. opts.homeZone: the org's home zone (LOGIC 0,
// "Home zone"), used when the cohort has no homeZone of its own; the times on the site are shown in it.
export function publicProjection(cohortId, cohort, opts = {}) {
  if (!ID_RE.test(String(cohortId || '')) || !cohort || typeof cohort !== 'object') return null;
  const name = text(cohort.name, PUBLIC_LIMITS.name);
  const status = publicStatus(cohort);
  if (!name || !status) return null;
  const zone = [cohort.homeZone, opts.homeZone].find(isZone) || null;
  const number = Number.isInteger(cohort.number) && cohort.number > 0 && cohort.number < 1000 ? cohort.number : null;
  return {
    cohortId,
    name,
    number,
    format: ['weekly', 'flexible', 'intensive'].includes(cohort.format) ? cohort.format : null,
    status,
    // v2 anchors first, then the v1 fields
    opensAt: iso(cohort.openAt ?? cohort.opensAt),
    closesAt: iso(cohort.closeAt ?? cohort.closesAt),
    startsAt: iso(cohort.firstWeekStart),
    // v1 keeps the start as a local date (YYYY-MM-DD in the home zone)
    startDate: typeof cohort.startDate === 'string' && DATE_RE.test(cohort.startDate) ? cohort.startDate : null,
    homeZone: zone,
    tracks: publicTracks(cohort.tracks),
  };
}

// Same public content? (updatedAt is not content)
const same = (a, b) => {
  if (!a || !b) return false;
  const { updatedAt: _a, ...x } = a;
  const { updatedAt: _b, ...y } = b;
  return JSON.stringify(x) === JSON.stringify(y);
};

// db: an Admin SDK Firestore, or anything with doc(path) -> { get(), set(data), delete() } (the tests use a fake).
// cohort: the cohort's data now, or null when it was deleted. opts: { homeZone, now } (now: ms, for the tests).
// Returns 'written', 'unchanged', 'deleted' or 'absent'.
export async function syncPublicCohort(db, cohortId, cohort, opts = {}) {
  if (!ID_RE.test(String(cohortId || ''))) throw new TypeError(`not a cohort id: ${String(cohortId)}`);
  const ref = db.doc(`${PUBLIC_COLLECTION}/${cohortId}`);
  const want = publicProjection(cohortId, cohort, opts);
  const snap = await ref.get();
  const have = snap.exists ? snap.data() : null;
  if (!want) {
    if (!have) return 'absent';
    await ref.delete();
    return 'deleted';
  }
  if (same(have, want)) return 'unchanged';
  await ref.set({ ...want, updatedAt: new Date(opts.now ?? Date.now()).toISOString() });
  return 'written';
}

// Every cohort once, and every public document whose cohort is gone removed. db must also give
// collection(name).get() -> { docs: [{ id, data() }] }. Returns { written, unchanged, deleted, absent }.
export async function syncAllPublicCohorts(db, opts = {}) {
  const count = { written: 0, unchanged: 0, deleted: 0, absent: 0 };
  const cohorts = await db.collection('cohorts').get();
  const seen = new Set();
  for (const d of cohorts.docs) {
    if (!ID_RE.test(d.id)) continue;
    seen.add(d.id);
    count[await syncPublicCohort(db, d.id, d.data(), opts)]++;
  }
  const pub = await db.collection(PUBLIC_COLLECTION).get();
  for (const d of pub.docs) {
    if (seen.has(d.id) || !ID_RE.test(d.id)) continue;
    count[await syncPublicCohort(db, d.id, null, opts)]++;
  }
  return count;
}

// The trigger body for onDocumentWritten('cohorts/{cohortId}') (registered in index.js by the coordinator).
export function onCohortWritten(db, event, opts = {}) {
  const after = event?.data?.after;
  return syncPublicCohort(db, event.params.cohortId, after && after.exists ? after.data() : null, opts);
}
