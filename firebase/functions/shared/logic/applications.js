// Is a cohort taking applications (the applications switch plan, section 3). One rule for the Admin card, the apply
// page, the server action and the tests. Pure: no clock reads, no Firestore. The caller passes "now" in milliseconds.
//
//   windowOf(cohort)                -> { openAt, closeAt, startAt }   milliseconds or null
//   applicationsState(cohort, now)  -> { state, openAt, closeAt, startAt, msLeft }
//   CLOSING_SOON_MS                 the last 3 days before closeAt (owner answer, 12 Nov 2026)
//
// Names: the new ones first (openAt, closeAt, firstWeekStart), then the old ones (opensAt, closesAt, startDate).
// A value may be a Firestore Timestamp (toMillis, or seconds and nanoseconds), a Date, milliseconds or an ISO text.
//
// States:
//   notset     status Planning (or no status word that takes applications)
//   scheduled  takes applications, now before openAt                       msLeft: until openAt
//   open       takes applications, now from openAt, more than 3 days left  msLeft: until closeAt (null with no closeAt)
//   closing    open, 3 days or less left before closeAt                     msLeft: until closeAt
//   closed     now at or after closeAt, or the cohort moved on (Reviewing or later, or the old word closed)
// Status words that take applications: 'open' (old) and 'Applications open' (new). With no openAt a cohort that
// takes applications has been open from the start (as the rules and the old apply page have always read it).

export const CLOSING_SOON_MS = 3 * 24 * 3600 * 1000;
export const TAKING = Object.freeze(['open', 'Applications open']);
export const MOVED_ON = Object.freeze(['Reviewing', 'Onboarding', 'Running', 'Closing', 'Closed', 'Archived', 'closed']);
export const STATES = Object.freeze(['notset', 'scheduled', 'open', 'closing', 'closed']);

// milliseconds from any stored time, or null
export function msOf(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  if (typeof v === 'object') {
    if (typeof v.toMillis === 'function') {
      const t = v.toMillis();
      return Number.isFinite(t) ? t : null;
    }
    const s = v.seconds ?? v._seconds;
    const n = v.nanoseconds ?? v._nanoseconds ?? 0;
    if (typeof s === 'number' && Number.isFinite(s)) return s * 1000 + Math.floor(n / 1e6);
  }
  return null;
}

const first = (...vs) => {
  for (const v of vs) {
    const t = msOf(v);
    if (t !== null) return t;
  }
  return null;
};

export function windowOf(cohort) {
  const c = cohort && typeof cohort === 'object' ? cohort : {};
  return {
    openAt: first(c.openAt, c.opensAt),
    closeAt: first(c.closeAt, c.closesAt),
    startAt: first(c.firstWeekStart, c.startDate),
  };
}

export const takesApplications = (cohort) => TAKING.includes(cohort?.status);

export function applicationsState(cohort, nowMs) {
  const { openAt, closeAt, startAt } = windowOf(cohort);
  const out = (state, msLeft = null) => ({ state, openAt, closeAt, startAt, msLeft });
  const status = cohort?.status;
  if (MOVED_ON.includes(status)) return out('closed');
  if (!TAKING.includes(status)) return out('notset');
  const now = Number(nowMs);
  if (openAt !== null && now < openAt) return out('scheduled', openAt - now);
  if (closeAt !== null && now >= closeAt) return out('closed');
  if (closeAt === null) return out('open');
  const left = closeAt - now;
  return out(left <= CLOSING_SOON_MS ? 'closing' : 'open', left);
}

// Is the cohort taking applications at this moment (open or closing soon)
export const isTakingNow = (cohort, nowMs) => ['open', 'closing'].includes(applicationsState(cohort, nowMs).state);
