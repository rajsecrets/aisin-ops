// Import a v1 cohort into the cohort system v2 (task T11, release 2.11+). Built for Cohort 2, which started on the v1
// applications inbox; nothing here names a cohort: the admin picks one, and every number comes from its record.
//
//   previewImport({ cohortId, choices? })
//     Reads applications where cohortId == the cohort (plus the reviews of waitlisted ones, for the order), the
//     cohort record (its tracks) and what an earlier run already wrote, and returns the plan: one row per application
//     (what will happen to it), the waitlist order per track, the problems list, counts and a digest. Writes nothing.
//   runImport({ cohortId, digest, choices?, dryRun? })
//     Builds the same plan again and refuses when its digest differs from the one the admin previewed (the data moved
//     under them) or when a blocking problem is still open. Then writes, in small transactions, through the event log:
//       members/{cohortId}_{uid}   accepted participant: status Confirmed, free hours still to send (onboarding)
//                                  accepted facilitator: status Invited (they still accept, add details, send hours)
//       waitlists/{cohortId}_{trackId}/entries/{applicationId}  waitlisted participant, T15's entry shape
//                                  (shared/schemas waitlistEntryDoc): state Waiting, rank 1..n per track, offeredCount 0;
//                                  and the list record waitlists/{cohortId}_{trackId} when it is not there yet
//       one event per record written, and one 'cohort.imported' event with the counts
//     NO EMAIL IS SENT: nothing here writes mail/ or outbox/. The people already had their v1 decision email; the v2
//     nudges (T14, T22) pick them up later under their own automation modes and test mode.
//
// choices (all optional, the admin's answers to the problems list):
//   tracks         { [applicationId]: trackId }   a track for an application whose trackInterest maps to none
//   skip           [applicationId, ...]            leave these out (a person with two applications, a test row ...)
//   waitlistOrder  { [trackId]: [applicationId, ...] } the whole waitlist of that track, in the order wanted
//
// Rules this follows (mockups/cohort-admin/LOGIC.md and BUILD-BRIEF.md):
//   - The record shapes are shared/schemas/cohort.js (memberDoc, memberId); the states come from the rule tables in
//     shared/logic (participant null > Confirmed, facilitator null > Invited, waitlist null > Waiting), checked with
//     canMove before anything is written.
//   - Every write goes with one event in the same transaction (LOGIC 0.2 rule 4), through T02's writeEvent(tx, ...),
//     passed in as a dependency so this file runs before and after T02 lands.
//   - Idempotent: every record has a fixed id; a record that already exists is left as it is (a second run writes
//     only what the first did not). One run at a time per cohort (the cohortImports/{cohortId} lock, job key
//     '{cohortId}:import:{digest}' after LOGIC 0.2 rule 5).
//   - Who may run it (proposed): an admin, or an operator holding both 'people' (add people, waitlist order, LOGIC 4.1)
//     and 'decide' (it carries decisions over) for that cohort, with a verified email.
//
// Waitlist order (proposed, the admin can change it in the preview and later on the waitlist screen): the average
// review score (each review's mean of its four rubric scores, then the mean over reviews), highest first; ties and
// unscored ones by submittedAt, earliest first; unscored ones after every scored one, flagged in the problems list.

import { createHash } from 'node:crypto';
import { canMove, facilitator, participant, waitlist } from '../../shared/logic/index.js';
import { OPERATOR } from '../../shared/schemas/cohort-limits.js';
import { memberDoc, memberId, waitlistEntryDoc, waitlistListDoc } from '../../shared/schemas/cohort.js';
import { livePowers } from './team.js';

export const COLLECTIONS = Object.freeze({
  applications: 'applications',
  reviews: 'reviews',
  cohorts: 'cohorts',
  members: 'members',
  waitlists: 'waitlists', // T15's lists: waitlists/{cohortId}_{trackId}, entries/{applicationId} under each (LOGIC 1.1 #17)
  entries: 'entries',
  waitlistEvents: 'waitlistEntries', // the top level ref an entry's events use (events.js takes collection/id only)
  runs: 'cohortImports',
});

// the powers an operator needs, on top of being an operator in the cohort (proposed)
export const IMPORT_POWERS = Object.freeze(['people', 'decide']);
// rows per transaction: each row is at most 2 reads and 2 writes (record and event), far under Firestore's 500
export const CHUNK = 100;
// a run that holds the lock longer than this is taken to have died; the next run may take over
export const LOCK_MINUTES = 15;
const MINUTE = 60 * 1000;

// v1 statuses (firestore.rules statuses() and the legacy names firebase-account.js maps)
const LEGACY = { applied: 'received', 'under review': 'review', under_review: 'review', waitlisted: 'waitlist', declined: 'rejected' };
const UNDECIDED = new Set(['received', 'review', 'shortlisted', 'interview']);
const DROPPED = new Set(['rejected', 'withdrawn']);
export const normStatus = (s) => {
  const v = String(s ?? '')
    .trim()
    .toLowerCase();
  return LEGACY[v] || v;
};

// Problems: level 'block' stops runImport until the admin answers it (a choice or a skip); 'warn' is shown only.
export const PROBLEM_TEXT = Object.freeze({
  'cohort-missing': 'This cohort does not exist.',
  'no-tracks': 'This cohort has no tracks yet. Add its tracks in cohort setup first.',
  'not-v2': 'This cohort still runs on the old system. Switch it to the new system in cohort setup after the import.',
  'no-user': 'This application has no account, so it cannot become a place. Leave it out.',
  'no-track': 'The track they chose matches no track of this cohort. Choose a track or leave it out.',
  'bad-choice': 'The chosen track is not a track of this cohort.',
  'track-off': 'This track is switched off in this cohort.',
  'two-roles': 'This person has more than one application that would be imported. Leave one out.',
  'same-email': 'Two accounts share this email address. Check they are two people.',
  undecided: 'No decision yet, so it is not imported. Decide it in Applications first, or leave it out.',
  unscored: 'Waitlisted without a review score, so it goes after the scored ones.',
  'facilitator-waitlist': 'A waitlisted facilitator application. The waitlist is for participant places, so it is not imported.',
  'unknown-status': 'An application status the import does not know. It is not imported.',
  'order-bad': 'The waitlist order must list every waitlisted person of this track exactly once.',
});
const BLOCKING = new Set(['cohort-missing', 'no-tracks', 'no-user', 'no-track', 'bad-choice', 'two-roles', 'order-bad']);
const problem = (code, extra = {}) => ({ code, level: BLOCKING.has(code) ? 'block' : 'warn', text: PROBLEM_TEXT[code], ...extra });

// ---------- track mapping ----------

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
// words that every track name shares and so cannot tell two tracks apart
const COMMON = new Set(['ai', 'safety', 'track', 'and', 'the', 'of', 'in', 'course']);
const words = (s) => norm(s).split(' ').filter((w) => w && !COMMON.has(w));

// The cohort track for a v1 trackInterest, or null. Order: the track id, the full name, then the one track whose
// telling words ("technical", "governance") all appear in the answer. "Not sure yet" and blanks map to none.
export function matchTrack(trackInterest, tracks = []) {
  const v = norm(trackInterest);
  if (!v || !Array.isArray(tracks) || !tracks.length) return null;
  const byId = tracks.find((t) => norm(t.id) === v);
  if (byId) return { trackId: byId.id, how: 'id' };
  const byName = tracks.find((t) => norm(t.name) === v);
  if (byName) return { trackId: byName.id, how: 'name' };
  const have = new Set(words(v));
  const fits = tracks.filter((t) => {
    const w = words(t.name);
    return w.length > 0 && w.every((x) => have.has(x));
  });
  return fits.length === 1 ? { trackId: fits[0].id, how: 'words' } : null;
}

// ---------- waitlist order ----------

const isInt = (n) => Number.isInteger(n) && n >= 1 && n <= 5;
const mean = (a) => (a.length ? a.reduce((s, n) => s + n, 0) / a.length : null);
const RUBRIC = ['motivation', 'background', 'fit', 'clarity'];

// The mean over reviews of each review's rubric mean (firestore.rules reviewShapeOk); a v3 review's 'score' counts
// as its mean. null when nobody scored it.
export function averageScore(reviews = []) {
  const per = [];
  for (const r of reviews) {
    if (!r || typeof r !== 'object') continue;
    const s = r.scores && typeof r.scores === 'object' ? RUBRIC.map((k) => r.scores[k]).filter(isInt) : [];
    const m = s.length ? mean(s) : isInt(r.score) ? r.score : null;
    if (m != null) per.push(m);
  }
  const m = mean(per);
  return m == null ? null : Math.round(m * 100) / 100;
}

const millis = (v) => {
  if (v == null) return Number.POSITIVE_INFINITY;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const n = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
};
export const byScoreThenTime = (a, b) => {
  const sa = a.score ?? Number.NEGATIVE_INFINITY;
  const sb = b.score ?? Number.NEGATIVE_INFINITY;
  if (sa !== sb) return sb - sa;
  const ta = millis(a.submittedAt);
  const tb = millis(b.submittedAt);
  if (ta !== tb) return ta - tb;
  return a.appId < b.appId ? -1 : a.appId > b.appId ? 1 : 0;
};

// ---------- the plan (pure) ----------

export const roleOf = (app) => (String(app?.applyingAs || '').toLowerCase() === 'facilitator' ? 'facilitator' : 'participant');
export const waitlistId = (cohortId, uid) => `${cohortId}_${uid}`; // one waitlist place per person per cohort (the plan's key)
export const waitlistListId = (cohortId, trackId) => `${cohortId}_${trackId}`;
export const waitlistEntryPath = (cohortId, trackId, applicationId) => `${COLLECTIONS.waitlists}/${waitlistListId(cohortId, trackId)}/${COLLECTIONS.entries}/${applicationId}`;
export const jobKey = (cohortId, digest) => `${cohortId}:import:${String(digest).slice(0, 16)}`;

const SYSTEM = { system: true };
// the one status each kind of record starts in, checked against the rule tables
export const START = Object.freeze({
  participant: { table: participant, to: 'Confirmed', event: 'offerConfirmed', ctx: { actor: SYSTEM } },
  facilitator: {
    table: facilitator,
    to: 'Invited',
    event: 'invite',
    // the import stands in for the v1 acceptance: the email came from a verified account; I7 is checked by two-roles
    ctx: { actor: SYSTEM, domainChecked: true, isParticipantInCohort: false },
  },
  waitlist: { table: waitlist, to: 'Waiting', event: 'decisionSent', ctx: { actor: SYSTEM } },
});
export function startAllowed(kind) {
  const s = START[kind];
  return !!s && canMove(s.table, null, s.to, { ...s.ctx, event: s.event });
}

const cleanChoices = (c) => ({
  tracks: c && c.tracks && typeof c.tracks === 'object' && !Array.isArray(c.tracks) ? c.tracks : {},
  skip: new Set(Array.isArray(c?.skip) ? c.skip.map(String) : []),
  waitlistOrder: c && c.waitlistOrder && typeof c.waitlistOrder === 'object' && !Array.isArray(c.waitlistOrder) ? c.waitlistOrder : {},
});

/**
 * buildPlan({ cohortId, cohort, apps, reviews, existing, choices }) -> plan
 *   apps       [{ id, ...application }]
 *   reviews    { [applicationId]: [review, ...] } (only waitlisted ones are needed)
 *   existing   { members: Set(memberId), waitlist: Set(waitlistId) } what an earlier run (or the v2 system) wrote
 * The plan: { cohortId, rows, waitlist: { [trackId]: [applicationId] }, problems, counts, blocking, digest }
 * Row actions: 'member' (a new members record), 'waitlist' (a new waitlist entry), 'exists' (already there),
 * 'skip' (left out by choice), 'none' (not imported: undecided, rejected, withdrawn, unknown).
 */
export function buildPlan({ cohortId, cohort, apps = [], reviews = {}, existing = {}, choices } = {}) {
  const ch = cleanChoices(choices);
  const problems = [];
  if (!cohort) problems.push(problem('cohort-missing'));
  const tracks = cohort && Array.isArray(cohort.tracks) ? cohort.tracks : [];
  if (cohort && !tracks.length) problems.push(problem('no-tracks'));
  if (cohort && cohort.system !== 'v2') problems.push(problem('not-v2'));
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const haveMembers = existing.members instanceof Set ? existing.members : new Set(existing.members || []);
  const haveWait = existing.waitlist instanceof Set ? existing.waitlist : new Set(existing.waitlist || []);

  const rows = [];
  for (const app of [...apps].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const st = normStatus(app.status);
    const role = roleOf(app);
    const row = {
      appId: app.id,
      uid: typeof app.userId === 'string' && app.userId ? app.userId : null,
      name: String(app.name || '').slice(0, 100),
      email: String(app.email || '').slice(0, 254),
      sourceStatus: st,
      role,
      trackInterest: String(app.trackInterest || '').slice(0, 100),
      trackId: null,
      trackFrom: null,
      action: 'none',
      status: null,
      rank: null,
      score: null,
      submittedAt: app.submittedAt ?? null,
      problems: [],
    };
    rows.push(row);
    const flag = (code) => {
      row.problems.push(code);
      problems.push(problem(code, { appId: row.appId }));
    };

    if (DROPPED.has(st)) continue;
    if (UNDECIDED.has(st)) {
      if (!ch.skip.has(row.appId)) flag('undecided');
      continue;
    }
    if (st !== 'accepted' && st !== 'waitlist') {
      flag('unknown-status');
      continue;
    }
    if (st === 'waitlist' && role === 'facilitator') {
      flag('facilitator-waitlist');
      continue;
    }
    if (ch.skip.has(row.appId)) {
      row.action = 'skip';
      continue;
    }
    if (!row.uid) {
      flag('no-user');
      continue;
    }
    // the track: the admin's choice wins, then the match
    const chosen = ch.tracks[row.appId];
    if (chosen != null && chosen !== '') {
      if (trackById.has(chosen)) {
        row.trackId = chosen;
        row.trackFrom = 'choice';
      } else flag('bad-choice');
    } else {
      const m = matchTrack(app.trackInterest, tracks);
      if (m) {
        row.trackId = m.trackId;
        row.trackFrom = m.how;
      }
    }
    if (!row.trackId) {
      if (!row.problems.includes('bad-choice')) flag('no-track');
      continue;
    }
    if (trackById.get(row.trackId)?.active === false) flag('track-off');

    if (st === 'accepted') {
      row.status = role === 'facilitator' ? START.facilitator.to : START.participant.to;
      row.action = haveMembers.has(memberId(cohortId, row.uid)) ? 'exists' : 'member';
    } else {
      row.status = START.waitlist.to;
      row.score = averageScore(reviews[row.appId] || []);
      row.action = haveWait.has(waitlistId(cohortId, row.uid)) ? 'exists' : 'waitlist';
      if (row.score == null) flag('unscored');
    }
  }

  // one record per person per cohort (I3, I4, I7): two rows of one account that would both be imported
  const byUid = new Map();
  for (const r of rows) if (r.uid && (r.action === 'member' || r.action === 'waitlist' || r.action === 'exists')) byUid.set(r.uid, [...(byUid.get(r.uid) || []), r]);
  for (const list of byUid.values()) {
    if (list.length < 2) continue;
    for (const r of list) {
      r.problems.push('two-roles');
      problems.push(problem('two-roles', { appId: r.appId }));
    }
  }
  // the same email on two accounts: shown, not blocking
  const byEmail = new Map();
  for (const r of rows) {
    if (!r.uid || !r.email || r.action === 'none' || r.action === 'skip') continue;
    const e = r.email.trim().toLowerCase();
    byEmail.set(e, new Set([...(byEmail.get(e) || []), r.uid]));
  }
  for (const r of rows) {
    const e = r.email.trim().toLowerCase();
    if (r.uid && e && byEmail.get(e)?.size > 1 && r.action !== 'none' && r.action !== 'skip') {
      r.problems.push('same-email');
      problems.push(problem('same-email', { appId: r.appId }));
    }
  }

  // the waitlist order per track: the admin's order when it is a whole permutation, else score then time
  const order = {};
  for (const t of tracks) {
    const list = rows.filter((r) => r.trackId === t.id && r.sourceStatus === 'waitlist' && (r.action === 'waitlist' || r.action === 'exists'));
    if (!list.length) continue;
    let sorted = [...list].sort(byScoreThenTime);
    const want = ch.waitlistOrder[t.id];
    if (Array.isArray(want)) {
      const ids = new Set(list.map((r) => r.appId));
      const ok = want.length === ids.size && new Set(want).size === want.length && want.every((id) => ids.has(id));
      if (ok) sorted = want.map((id) => list.find((r) => r.appId === id));
      else problems.push(problem('order-bad', { trackId: t.id }));
    }
    sorted.forEach((r, i) => {
      r.rank = i + 1;
    });
    order[t.id] = sorted.map((r) => r.appId);
  }

  const counts = {
    applications: rows.length,
    participants: rows.filter((r) => r.action === 'member' && r.role === 'participant').length,
    facilitators: rows.filter((r) => r.action === 'member' && r.role === 'facilitator').length,
    waitlist: rows.filter((r) => r.action === 'waitlist').length,
    already: rows.filter((r) => r.action === 'exists').length,
    skipped: rows.filter((r) => r.action === 'skip').length,
    notImported: rows.filter((r) => r.action === 'none').length,
    byTrack: Object.fromEntries(
      tracks.map((t) => [
        t.id,
        {
          name: t.name,
          participants: rows.filter((r) => r.trackId === t.id && r.role === 'participant' && r.sourceStatus === 'accepted' && r.action !== 'skip').length,
          facilitators: rows.filter((r) => r.trackId === t.id && r.role === 'facilitator' && r.sourceStatus === 'accepted' && r.action !== 'skip').length,
          waitlist: (order[t.id] || []).length,
        },
      ]),
    ),
  };
  const blocking = problems.filter((p) => p.level === 'block').length;
  return { cohortId, rows, waitlist: order, problems, counts, blocking, digest: digestOf(cohortId, rows) };
}

// What the admin saw, as a hash: every row's id, action, role, track, status and rank. Names and emails are left out
// (a typo fix in v1 does not invalidate a preview); anything that changes what gets written does.
export function digestOf(cohortId, rows) {
  const body = JSON.stringify([cohortId, rows.map((r) => [r.appId, r.uid, r.action, r.role, r.trackId, r.status, r.rank])]);
  return createHash('sha256').update(body).digest('hex');
}

// ---------- the records (pure) ----------

export function memberRecord(cohortId, row, now) {
  const doc = {
    cohortId,
    uid: row.uid,
    role: row.role,
    trackId: row.trackId,
    status: row.status,
    groupId: null,
    // free hours still to send: T14's confirm page and nudges read this step
    onboarding: { freeHours: null },
    createdAt: now,
    updatedAt: now,
  };
  const r = memberDoc.safeParse(doc);
  if (!r.success) throw new Error(`member ${row.appId}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  return doc;
}

// T15's entry, exactly (shared/schemas waitlistEntryDoc): what waitlist.js fillSeats reads and offers
export function waitlistRecord(cohortId, row, now) {
  const doc = {
    applicationId: row.appId,
    personId: row.uid,
    cohortId,
    trackId: row.trackId,
    rank: row.rank,
    state: START.waitlist.to,
    offeredCount: 0,
    lastOfferId: null,
    createdAt: now,
    updatedAt: now,
  };
  const r = waitlistEntryDoc.safeParse(doc);
  if (!r.success) throw new Error(`waitlist ${row.appId}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  return doc;
}
export function waitlistListRecord(cohortId, trackId, now) {
  const doc = { cohortId, trackId, createdAt: now, updatedAt: now };
  const r = waitlistListDoc.safeParse(doc);
  if (!r.success) throw new Error(`waitlist list ${trackId}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  return doc;
}

// ---------- access ----------

/**
 * ctx: { auth: { uid, token: { email_verified } }, admin: boolean, staff: staff/{uid} data or null }
 * at: { cohort, now } for an operator: no power without 2-step in this sign-in or after cohort.accessEndsAt
 *     (team.js livePowers, LOGIC 4.2; G19, H6)
 * -> { ok: true, actor: { uid, role, powers? } } or { ok: false, error }
 */
export function accessFor(ctx, cohortId, { cohort = null, now = Date.now() } = {}) {
  const auth = ctx?.auth;
  if (!auth || !auth.uid) return { ok: false, error: 'unauthenticated' };
  if (auth.token?.email_verified !== true) return { ok: false, error: 'permission-denied' };
  if (ctx.admin === true) return { ok: true, actor: { uid: auth.uid, role: 'admin' } };
  const staff = ctx.staff;
  if (staff?.role === OPERATOR.role) {
    // fails closed: no cohort record read, no operator access (RULES-ATTACK C2)
    const p = cohort ? livePowers({ staff, auth, cohort, cohortId, now: millis(now) ?? Date.now() }) : [];
    if (IMPORT_POWERS.every((x) => p.includes(x))) return { ok: true, actor: { uid: auth.uid, role: 'operator', powers: [...IMPORT_POWERS] } };
  }
  return { ok: false, error: 'permission-denied' };
}

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
export function cleanInput(data) {
  const d = data && typeof data === 'object' ? data : {};
  const cohortId = typeof d.cohortId === 'string' ? d.cohortId : '';
  if (!ID_RE.test(cohortId)) return { ok: false, error: 'invalid-argument', field: 'cohortId' };
  const c = d.choices && typeof d.choices === 'object' ? d.choices : {};
  const tracks = {};
  if (c.tracks && typeof c.tracks === 'object' && !Array.isArray(c.tracks)) {
    for (const [k, v] of Object.entries(c.tracks).slice(0, 10000)) if (typeof v === 'string' && v.length <= 40) tracks[String(k).slice(0, 300)] = v;
  }
  const skip = Array.isArray(c.skip) ? c.skip.filter((x) => typeof x === 'string' && x.length <= 300).slice(0, 10000) : [];
  const waitlistOrder = {};
  if (c.waitlistOrder && typeof c.waitlistOrder === 'object' && !Array.isArray(c.waitlistOrder)) {
    for (const [k, v] of Object.entries(c.waitlistOrder).slice(0, 10)) if (Array.isArray(v)) waitlistOrder[k] = v.filter((x) => typeof x === 'string').slice(0, 10000);
  }
  return {
    ok: true,
    cohortId,
    choices: { tracks, skip, waitlistOrder },
    digest: typeof d.digest === 'string' ? d.digest.slice(0, 64) : '',
    dryRun: d.dryRun === true,
  };
}

// ---------- reading (Firestore Admin SDK, or a fake with the same calls) ----------

async function readCohort(db, cohortId) {
  const s = await db.collection(COLLECTIONS.cohorts).doc(cohortId).get();
  return s.exists ? s.data() : null;
}

export async function loadSource(db, cohortId) {
  const cSnap = await db.collection(COLLECTIONS.cohorts).doc(cohortId).get();
  const cohort = cSnap.exists ? cSnap.data() : null;
  const aSnap = await db.collection(COLLECTIONS.applications).where('cohortId', '==', cohortId).get();
  const apps = aSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const reviews = {};
  for (const a of apps) {
    if (normStatus(a.status) !== 'waitlist') continue;
    const r = await db.collection(COLLECTIONS.applications).doc(a.id).collection(COLLECTIONS.reviews).get();
    reviews[a.id] = r.docs.map((d) => d.data());
  }
  const mSnap = await db.collection(COLLECTIONS.members).where('cohortId', '==', cohortId).get();
  const waitlisted = new Set();
  for (const t of Array.isArray(cohort?.tracks) ? cohort.tracks : []) {
    if (!t || typeof t.id !== 'string') continue;
    const w = await db.collection(`${COLLECTIONS.waitlists}/${waitlistListId(cohortId, t.id)}/${COLLECTIONS.entries}`).get();
    for (const d of w.docs) {
      const e = d.data();
      if (e?.personId) waitlisted.add(waitlistId(cohortId, e.personId));
    }
  }
  const runSnap = await db.collection(COLLECTIONS.runs).doc(cohortId).get();
  return {
    cohort,
    apps,
    reviews,
    existing: { members: new Set(mSnap.docs.map((d) => d.id)), waitlist: waitlisted },
    lastRun: runSnap.exists ? runSnap.data() : null,
  };
}

// The plan as the screen gets it: rows without the submitted time object, problems, counts, the waitlist, the digest.
const iso = (v) => {
  const ms = millis(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
export function publicPlan(plan, lastRun) {
  return {
    cohortId: plan.cohortId,
    digest: plan.digest,
    blocking: plan.blocking,
    counts: plan.counts,
    problems: plan.problems,
    waitlist: plan.waitlist,
    rows: plan.rows.map((r) => ({ ...r, submittedAt: iso(r.submittedAt) })),
    lastRun: lastRun
      ? { state: lastRun.state, by: lastRun.by || null, at: iso(lastRun.finishedAt || lastRun.startedAt), counts: lastRun.counts || null, digest: lastRun.digest || null }
      : null,
  };
}

// ---------- the two callables ----------

/** previewImport: deps { db }, ctx (accessFor), data. Writes nothing. */
export async function previewImport({ db }, ctx, data) {
  const input = cleanInput(data);
  if (!input.ok) return input;
  const cohort0 = await readCohort(db, input.cohortId);
  const access = accessFor(ctx, input.cohortId, { cohort: cohort0, now: Date.now() });
  if (!access.ok) return access;
  const src = await loadSource(db, input.cohortId);
  const plan = buildPlan({ cohortId: input.cohortId, ...src, choices: input.choices });
  return { ok: true, ...publicPlan(plan, src.lastRun) };
}

/**
 * runImport: deps { db, writeEvent(tx, { type, actor, object, before, after, reason, cohortId }), now() }.
 * -> { ok: true, written: { members, waitlist }, kept, jobKey } | { ok: false, error, ... }
 */
export async function runImport(deps, ctx, data) {
  const { db } = deps;
  const now = deps.now || (() => new Date());
  if (typeof deps.writeEvent !== 'function') throw new Error('runImport needs writeEvent (T02, firebase/functions/src/cohort/events.js)');
  // events.js needs the db (G19, H7)
  const writeEvent = (tx, input) => deps.writeEvent(tx, input, { db });
  const input = cleanInput(data);
  if (!input.ok) return input;
  const cohort0 = await readCohort(db, input.cohortId);
  const access = accessFor(ctx, input.cohortId, { cohort: cohort0, now: now() });
  if (!access.ok) return access;
  const { cohortId } = input;
  const src = await loadSource(db, cohortId);
  const plan = buildPlan({ cohortId, ...src, choices: input.choices });
  if (!input.digest || input.digest !== plan.digest) return { ok: false, error: 'changed', ...publicPlan(plan, src.lastRun) };
  if (plan.blocking) return { ok: false, error: 'problems', ...publicPlan(plan, src.lastRun) };
  for (const k of ['participant', 'facilitator', 'waitlist']) if (!startAllowed(k)) throw new Error(`rule table refuses the ${k} start state`);
  if (input.dryRun) return { ok: true, dryRun: true, ...publicPlan(plan, src.lastRun) };

  const actor = access.actor;
  const key = jobKey(cohortId, plan.digest);
  const runRef = db.collection(COLLECTIONS.runs).doc(cohortId);

  // the lock: one run at a time per cohort
  const t0 = now();
  const locked = await db.runTransaction(async (tx) => {
    const s = await tx.get(runRef);
    const d = s.exists ? s.data() : null;
    if (d && d.state === 'Running' && millis(t0) - millis(d.startedAt) < LOCK_MINUTES * MINUTE) return false;
    tx.set(runRef, { cohortId, state: 'Running', jobKey: key, digest: plan.digest, by: actor.uid, startedAt: t0, counts: null });
    return true;
  });
  if (!locked) return { ok: false, error: 'busy' };

  const todo = plan.rows.filter((r) => r.action === 'member' || r.action === 'waitlist');
  const written = { members: 0, waitlist: 0 };
  let kept = 0;
  try {
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK);
      const at = now();
      const res = await db.runTransaction(async (tx) => {
        // every read first (Firestore: no read after a write in a transaction)
        const refs = part.map((r) =>
          r.action === 'member'
            ? db.collection(COLLECTIONS.members).doc(memberId(cohortId, r.uid))
            : db.collection(`${COLLECTIONS.waitlists}/${waitlistListId(cohortId, r.trackId)}/${COLLECTIONS.entries}`).doc(r.appId),
        );
        const snaps = [];
        for (const ref of refs) snaps.push(await tx.get(ref));
        // the list record of each track this chunk adds to (T15 reads it; made once)
        const lists = [...new Set(part.filter((r) => r.action === 'waitlist').map((r) => r.trackId))].map((t) => ({ t, ref: db.collection(COLLECTIONS.waitlists).doc(waitlistListId(cohortId, t)) }));
        for (const l of lists) l.snap = await tx.get(l.ref);
        for (const l of lists) if (!l.snap.exists) tx.set(l.ref, waitlistListRecord(cohortId, l.t, at));
        const out = { members: 0, waitlist: 0, kept: 0 };
        part.forEach((r, j) => {
          if (snaps[j].exists) {
            out.kept++;
            return;
          }
          if (r.action === 'member') {
            const doc = memberRecord(cohortId, r, at);
            tx.set(refs[j], doc);
            writeEvent(tx, {
              cohortId,
              type: 'member.imported',
              actor,
              object: `${COLLECTIONS.members}/${refs[j].id}`,
              before: null,
              after: { role: doc.role, status: doc.status, trackId: doc.trackId, applicationId: r.appId },
              reason: `Imported from the application (${key})`,
            });
            out.members++;
          } else {
            const doc = waitlistRecord(cohortId, r, at);
            tx.set(refs[j], doc);
            writeEvent(tx, {
              cohortId,
              type: 'waitlist.imported',
              actor,
              object: `${COLLECTIONS.waitlistEvents}/${waitlistListId(cohortId, r.trackId)}_${r.appId}`,
              before: null,
              after: { trackId: doc.trackId, rank: doc.rank, state: doc.state, applicationId: r.appId },
              reason: `Imported from the application (${key})`,
            });
            out.waitlist++;
          }
        });
        return out;
      });
      written.members += res.members;
      written.waitlist += res.waitlist;
      kept += res.kept;
    }
  } catch (e) {
    await db.runTransaction(async (tx) => {
      tx.set(runRef, { cohortId, state: 'Failed', jobKey: key, digest: plan.digest, by: actor.uid, startedAt: t0, finishedAt: now(), counts: { ...written, kept }, error: String(e?.message || e).slice(0, 300) });
    });
    throw e;
  }

  const counts = { ...written, kept, skipped: plan.counts.skipped, notImported: plan.counts.notImported };
  await db.runTransaction(async (tx) => {
    tx.set(runRef, { cohortId, state: 'Done', jobKey: key, digest: plan.digest, by: actor.uid, startedAt: t0, finishedAt: now(), counts });
    writeEvent(tx, {
      cohortId,
      type: 'cohort.imported',
      actor,
      object: `${COLLECTIONS.cohorts}/${cohortId}`,
      before: null,
      after: counts,
      reason: `Import of the cohort's applications (${key})`,
    });
  });
  return { ok: true, written, kept, jobKey: key, counts };
}

// ---------- wiring for index.js (the coordinator registers these) ----------

/**
 * makeImportCallables({ db, writeEvent, isAdmin(auth) -> Promise<boolean>, getStaff(uid) -> Promise<data|null>, now? })
 * -> { previewImport(req), runImport(req) }, each returning the result or throwing { code } for an HttpsError.
 */
export function makeImportCallables({ db, writeEvent, isAdmin, getStaff, now }) {
  const ctxOf = async (req) => {
    const auth = req?.auth ? { uid: req.auth.uid, token: req.auth.token || {} } : null;
    if (!auth) return { auth: null };
    const admin = (await isAdmin(req.auth)) === true;
    const staff = admin ? null : await getStaff(auth.uid);
    return { auth, admin, staff };
  };
  const guard = (r) => {
    if (r && r.ok === false && ['unauthenticated', 'permission-denied', 'invalid-argument'].includes(r.error)) {
      const e = new Error(r.error);
      e.code = r.error;
      throw e;
    }
    return r;
  };
  return {
    previewImport: async (req) => guard(await previewImport({ db }, await ctxOf(req), req?.data)),
    runImport: async (req) => guard(await runImport({ db, writeEvent, now }, await ctxOf(req), req?.data)),
  };
}
