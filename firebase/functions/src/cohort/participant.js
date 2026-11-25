// The participant dashboard callable of the cohort system v2 (task G16 for T27; contract in
// src/astro/member/cohort-participant.INTEGRATION-T27.md section 4; LOGIC.md 2.4, 2.7, 2.8, 2.10, 2.13, 5.1, 5.5;
// DECISIONS-v3 R2, R3, R9 "5 of 6 plus the Course reflection").
//
//   const pd = createParticipantDashboard({ db, now, homeZoneOf, ... })
//   pd.dashboard({ auth, data: { cohortId, zone } })   -> the extras T27's page reads (field for field with
//                                                        cohort-participant.data.js and .model.js)
//   pd.callables.participantDashboard(req)            the body for index.js to wrap in onCall (req.auth, req.data)
//
// It only reads: no state changes, so no events, no jobs and no emails. Every read is the caller's own record or one
// their record points to:
//   members/{cohortId}_{uid}         the caller's participant record (uid must be the caller's, role participant)
//   cohorts/{id}                     settings (shared/settings.js getSetting), tracks (curriculum weeks), publishAt,
//                                    homeZone, format
//   cohorts/{id}/tracks/{t}/weeks    the curriculum weeks when they are not kept inline on the track (LOGIC object 8)
//   users/{uid}                      names: the caller's full name; the group's people as first names only
//                                    (facilitators as "Priya S."). Never an email, never anyone else's marks.
//   groups/{id}, sessions (groupId)  the caller's group and its instances (doc links)
//   marks (cohortId, uid)            T24's marks, the caller's only (one path for every module, INTEGRATION-ALL C20)
//   windows/{sessionId}              T24's window (extendedUntil wins)
//   answers/{sessionId}_{uid}        T23: the caller's own answers, for "sent" while a window is open
//   requests (requesterUid, cohortId) kind switchWeek, status Booked: the visits (T26); claim_{sessionId}_{uid}
//                                    (T24) to hide "I was on the call" once sent; notPlaced_{memberId} for pickBy (T19)
//   sessions (cohortId, number)      the make-up hosts of a provisional miss: same track, same number, open group,
//                                    in the make-up period (T24 makeUpPeriod), a visitor seat left (T26 G-V2)
//   reflections/{memberId}           the Course reflection (LOGIC 2.10) while Eligible and open
//   certificates (personId, cohortId) the participant certificate (LOGIC 2.13), Issued or Reissued
// Team-only records (corrections, approvals, other people's marks, answers and requests) are never read: a correction
// already shows in the corrected mark.
//
// Times: every time is a UTC instant (ISO with Z, through shared/time.js toIso); the page writes them in the person's
// zone (member tz, else the browser zone sent in, else the org's home zone), returned as `zone`. No date, zone or
// cohort id is written in this file.

// shared/ is copied into firebase/functions/shared/ by tools/bundle-shared.mjs (never edit the copy)
import { SESSION } from '../../shared/schemas/cohort-limits.js';
import { getSetting as defaultGetSetting } from '../../shared/settings.js';
import { isZone, toIso } from '../../shared/time.js';
import { effectiveClose, makeUpPeriod, ms } from './attendance.js';

const HOUR = 3600 * 1000;

// where the dashboard links to (pages owned by other tasks; the coordinator may change them here)
export const ROUTES = Object.freeze({
  reflection: '/account/reflection', // the Course reflection page (no owner yet; proposed)
  certificate: '/certificate/', // server/ route /certificate/<number>
});

export const MARK_VALUES = Object.freeze(['Attended', 'AttendedElsewhere', 'Missed', 'NotHeldForThem', 'OpenNow', 'PendingCheckin', 'NotYet']);
const OPEN_GROUP = Object.freeze(['Published', 'Running']);
const CAN_VISIT = Object.freeze(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending']);
const REFLECTION_OPEN = Object.freeze({ Open: 'closesAt', ReopenedPersonal: 'reopenedUntil', TeamReopened: 'teamReopenedUntil' });
const CERT_OK = Object.freeze(['Issued', 'Reissued']);
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const LIMIT = Object.freeze({ readings: 20, weeks: 30, makeUps: 12, visits: 12, people: 40 });

export class DashboardError extends Error {
  constructor(code, reason) {
    super(reason);
    this.name = 'DashboardError';
    this.code = code;
    this.reason = reason;
  }
}
const fail = (code, reason) => {
  throw new DashboardError(code, reason);
};

/** For index.js: a DashboardError becomes an HttpsError with the same code; anything else is internal. */
export function toHttpsError(e, HttpsError) {
  if (e instanceof DashboardError) return new HttpsError(e.code, e.reason);
  return new HttpsError('internal', 'internal');
}

// ---------- pure helpers ----------

const fin = (x) => Number.isFinite(x);
const iso = (x) => {
  const t = ms(x);
  return fin(t) ? toIso(t) : null;
};
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** "Priya" from "Priya Sharma" */
export const firstName = (name) => str(name, 100).split(/\s+/)[0] || '';

/** "Priya S." from "Priya Sharma" (facilitators); a first name alone stays as it is */
export function shortName(name) {
  const w = str(name, 100).split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return w.length === 1 ? w[0] : `${w[0]} ${[...w[w.length - 1]][0].toLocaleUpperCase('en-IN')}.`;
}

/** A link the page may show: https, or a path on our own site. Anything else (javascript:, data:, http:) is dropped. */
export function safeHref(v) {
  const s = str(v, 2000);
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^\/(?!\/)[^\s"'<>]*$/.test(s)) return s;
  return '';
}

/** The curriculum weeks of a track, from any of the shapes kept: ["title"], [["title", ...]], [{ title, readings }]. */
export function curriculumOf(weeks) {
  const out = [];
  (Array.isArray(weeks) ? weeks : []).slice(0, LIMIT.weeks).forEach((w, i) => {
    let number = i + 1;
    let title = '';
    let readings = [];
    let readingsHref = '';
    if (typeof w === 'string') title = w;
    else if (Array.isArray(w) && typeof w[0] === 'string') title = w[0];
    else if (w && typeof w === 'object') {
      if (Number.isInteger(w.number)) number = w.number;
      title = str(w.title);
      readingsHref = safeHref(w.readingsHref);
      readings = (Array.isArray(w.readings) ? w.readings : []).slice(0, LIMIT.readings).map((r) => ({
        title: str(r?.title) || 'Reading',
        href: safeHref(r?.href ?? r?.url),
        minutes: Number.isFinite(Number(r?.minutes)) && Number(r.minutes) > 0 ? Math.round(Number(r.minutes)) : 0,
      }));
    }
    const row = { number, title: str(title), readings };
    if (readingsHref) row.readingsHref = readingsHref;
    if (row.title || readings.length) out.push(row);
  });
  return out.sort((a, b) => a.number - b.number);
}

/** The instance of each session number that stands now: not Cancelled, the latest start (as the page reads it). */
function byNumber(sessions) {
  const by = new Map();
  for (const s of sessions) {
    if (!s || s.status === 'Cancelled' || !Number.isInteger(s.number)) continue;
    const start = ms(s.startsAt);
    if (!fin(start)) continue;
    const prev = by.get(s.number);
    if (!prev || start > prev.start) by.set(s.number, { ...s, start });
  }
  return by;
}

// ---------- the service ----------

export function createParticipantDashboard({
  db, // Admin SDK shaped: db.collection(path).doc(id).get(), .where(f, '==', v).get()
  now = () => Date.now(),
  getSetting = defaultGetSetting,
  homeZoneOf = async (cohort) => cohort?.homeZone ?? null, // the org's home zone (LOGIC 1.1 Org.homeZone)
  slackLinkOf = async () => '', // T21: the link that opens the group's channel (https), or ''
  routes = ROUTES,
} = {}) {
  if (!db || typeof db.collection !== 'function') throw new TypeError('createParticipantDashboard needs db');

  const data = (snap) => (snap?.exists ? { id: snap.id, ...snap.data() } : null);
  const one = async (coll, id) => (typeof id === 'string' && id ? data(await db.collection(coll).doc(id).get()) : null);
  const many = async (q) => (await q.get()).docs.map(data).filter(Boolean);
  const where = (coll, pairs) => pairs.reduce((q, [f, v]) => q.where(f, '==', v), db.collection(coll));

  async function names(uids) {
    const out = new Map();
    await Promise.all([...new Set(uids)].slice(0, LIMIT.people).map(async (u) => out.set(u, str((await one('users', u))?.name, 100))));
    return out;
  }

  async function curriculum(cohort, trackId) {
    const track = (cohort.tracks || []).find((t) => t?.id === trackId) || null;
    if (Array.isArray(track?.weeks) && track.weeks.length) return curriculumOf(track.weeks);
    if (!trackId || !ID.test(trackId)) return [];
    const weeks = await many(db.collection(`cohorts/${cohort.id}/tracks/${trackId}/weeks`));
    return curriculumOf(weeks.map((w) => ({ ...w, number: Number.isInteger(w.number) ? w.number : Number(w.id) })));
  }

  // T24's marks (C20: no other path)
  async function marksOf(cohortId, uid) {
    const t24 = await many(where('marks', [['cohortId', cohortId], ['uid', uid]]));
    const by = new Map();
    for (const m of t24) {
      if (m.uid !== uid || m.cohortId !== cohortId || !Number.isInteger(m.number) || !MARK_VALUES.includes(m.value)) continue;
      by.set(m.number, m);
    }
    return [...by.values()].sort((a, b) => a.number - b.number);
  }

  async function windowClose(session, cohort, trackId) {
    const w = await one('windows', session.id);
    const close = w ? effectiveClose(w) : Number.NaN;
    if (fin(close)) return close;
    const start = ms(session.startsAt);
    return start + getSetting(cohort, trackId, 'feedback.windowHours') * HOUR;
  }

  async function dashboard({ auth, data: input } = {}) {
    const uid = auth?.uid;
    if (typeof uid !== 'string' || !uid) fail('unauthenticated', 'sign-in');
    const cohortId = input?.cohortId;
    if (typeof cohortId !== 'string' || !ID.test(cohortId)) fail('invalid-argument', 'no-cohort');
    const at = now();
    const memberId = `${cohortId}_${uid}`;

    const member = await one('members', memberId);
    if (!member || member.uid !== uid || member.cohortId !== cohortId || member.role !== 'participant') fail('permission-denied', 'not-participant');
    const cohort = await one('cohorts', cohortId);
    if (!cohort) fail('not-found', 'no-cohort');
    const trackId = member.trackId ?? null;
    const homeZone = await homeZoneOf(cohort);
    const zone = isZone(member.tz) ? member.tz : isZone(input?.zone) ? input.zone : isZone(homeZone) ? homeZone : 'UTC';

    // the caller's group, only when the group really holds them
    let group = member.groupId ? await one('groups', member.groupId) : null;
    if (group && (group.cohortId !== cohortId || !(group.memberUids || []).includes(uid))) group = null;

    const [meUser, ownSessions, marks, requests, curr, reflection, certs] = await Promise.all([
      one('users', uid),
      group ? many(where('sessions', [['groupId', group.id]])) : [],
      marksOf(cohortId, uid),
      many(where('requests', [['requesterUid', uid], ['cohortId', cohortId]])),
      curriculum(cohort, trackId),
      one('reflections', memberId),
      many(where('certificates', [['personId', uid], ['cohortId', cohortId]])),
    ]);
    const own = ownSessions.filter((s) => s.cohortId === cohortId && s.groupId === group?.id);
    const inst = byNumber(own);
    const mine = requests.filter((r) => r.requesterUid === uid && r.cohortId === cohortId);

    // people: the group's facilitators (first name and initial) and members (first name), nothing else
    const people = {};
    if (group) {
      const facs = (group.facilitatorUids || []).filter((u) => typeof u === 'string');
      const mems = (group.memberUids || []).filter((u) => typeof u === 'string');
      const n = await names([...facs, ...mems]);
      for (const u of mems) people[u] = { name: firstName(n.get(u)) };
      for (const u of facs) people[u] = { name: shortName(n.get(u)) };
    }

    // a session's host: the session, its group (open, same cohort), its facilitators' short names
    const hostOf = async (sessionId) => {
      const s = await one('sessions', sessionId);
      if (!s || s.cohortId !== cohortId) return null;
      const g = await one('groups', s.groupId);
      if (!g || g.cohortId !== cohortId) return null;
      const fn = await names(g.facilitatorUids || []);
      return { s, g, facilitatorNames: (g.facilitatorUids || []).map((u) => shortName(fn.get(u))).filter(Boolean) };
    };

    // visits: Booked one-week switches (T26)
    const visits = [];
    for (const r of mine.filter((x) => x.kind === 'switchWeek' && x.status === 'Booked').slice(0, LIMIT.visits)) {
      const h = await hostOf(r.payload?.hostSessionId);
      if (!h || !(h.s.visitorUids || []).includes(uid)) continue;
      visits.push({
        sessionId: h.s.id,
        number: h.s.number,
        groupName: str(h.g.name),
        startsAt: iso(h.s.startsAt),
        durationMin: h.s.durationMin,
        meetLink: safeHref(h.s.meetLink || h.g.calendar?.meetLink),
        facilitatorNames: h.facilitatorNames,
      });
    }

    // marks, with the host of a credit elsewhere and the make-up close of a provisional miss
    const outMarks = [];
    for (const m of marks) {
      const row = { number: m.number, value: m.value, final: m.final === true };
      if (m.value === 'Missed' && m.final !== true) {
        const close = ms(m.makeUpCloseAt ?? m.markFinalAt);
        if (fin(close)) row.makeUpCloseAt = toIso(close);
      }
      if (m.value === 'AttendedElsewhere' && m.creditedSessionId) {
        const h = await hostOf(m.creditedSessionId);
        if (h) {
          row.hostGroupName = str(h.g.name);
          row.hostStartsAt = iso(h.s.startsAt);
        }
      }
      outMarks.push(row);
    }

    // make-ups of each provisional miss still open (LOGIC 5.5, T26 G-V1 to G-V6)
    const makeUps = [];
    const canVisit = CAN_VISIT.includes(member.status) && group;
    for (const m of canVisit ? outMarks.filter((x) => x.value === 'Missed' && !x.final && ms(x.makeUpCloseAt) > at) : []) {
      const ownInst = inst.get(m.number);
      if (!ownInst || !isZone(homeZone)) continue;
      const period = makeUpPeriod(ownInst.start, { homeZone, format: cohort.format || 'weekly' });
      const hosts = await many(where('sessions', [['cohortId', cohortId], ['number', m.number]]));
      for (const s of hosts) {
        const start = ms(s.startsAt);
        if (s.groupId === group.id || s.status !== 'Scheduled' || !(start > at) || start < period.start || start >= period.end) continue;
        if ((s.visitorUids || []).includes(uid)) continue;
        const g = await one('groups', s.groupId);
        if (!g || g.cohortId !== cohortId || g.trackId !== trackId || (s.trackId && s.trackId !== trackId) || !OPEN_GROUP.includes(g.status)) continue;
        const cap = Math.min(g.visitorCap ?? getSetting(cohort, g.trackId, 'visitorCap'), SESSION.maxVisitors);
        const seatsLeft = cap - (s.visitorUids || []).length;
        if (seatsLeft <= 0) continue;
        const fn = await names(g.facilitatorUids || []);
        makeUps.push({ sessionId: s.id, groupId: g.id, groupName: str(g.name), startsAt: toIso(start), facilitatorNames: (g.facilitatorUids || []).map((u) => shortName(fn.get(u))).filter(Boolean), seatsLeft });
        if (makeUps.length >= LIMIT.makeUps) break;
      }
    }
    makeUps.sort((a, b) => ms(a.startsAt) - ms(b.startsAt));

    // sent: the caller's answers received while the window is still open (own instances and visits)
    const sent = [];
    const answerable = [...own.filter((s) => s.status !== 'Cancelled' && s.status !== 'NotHeld'), ...visits.map((v) => ({ id: v.sessionId, startsAt: v.startsAt }))];
    await Promise.all(
      answerable.map(async (s) => {
        const start = ms(s.startsAt);
        if (!(start <= at)) return;
        if (!(at < (await windowClose(s, cohort, trackId)))) return;
        const a = await one('answers', `${s.id}_${uid}`);
        if (a && a.uid === uid && a.void !== true) sent.push(s.id);
      }),
    );
    sent.sort();

    // session docs (2.16+): only a safe link on the instance
    const docs = {};
    for (const [n, s] of inst) {
      const href = safeHref(s.docHref || s.doc?.href);
      if (href) docs[n] = href;
    }

    const out = {
      serverNow: toIso(at),
      zone,
      me: { name: str(meUser?.name, 100) },
      marks: outMarks,
      sent,
      people,
      curriculum: curr,
      docs,
      makeUps,
      visits,
      links: {},
    };

    // Course reflection: Eligible and its link still open (LOGIC 2.10)
    const field = REFLECTION_OPEN[reflection?.state];
    const closes = field ? ms(reflection[field]) : Number.NaN;
    if (member.status === 'Eligible' && fin(closes) && closes > at) out.reflection = { href: `${routes.reflection}?cohort=${encodeURIComponent(cohortId)}`, closesAt: toIso(closes) };

    // certificate (LOGIC 2.13): the participant kind, Issued or Reissued
    const cert = certs.find((c) => c.personId === uid && c.cohortId === cohortId && (c.kind ?? 'participant') === 'participant' && CERT_OK.includes(c.status));
    if (cert) {
      const number = str(cert.number || cert.id, 100);
      out.certificate = { href: `${routes.certificate}${encodeURIComponent(number)}`, number };
    }

    if (member.status === 'Confirmed') {
      const p = iso(cohort.publishAt);
      if (p && ms(p) > at) out.publishAt = p;
    }
    if (member.status === 'NotPlaced') {
      const np = mine.find((r) => r.id === `notPlaced_${memberId}`);
      const by = iso(np?.payload?.pickDueAt);
      if (by && ms(by) > at) out.pickBy = by;
    }

    // links: the group's Slack channel (T21), and "I was on the call" hidden once a claim is in for that miss
    const slack = group ? safeHref(await slackLinkOf({ cohort, group })) : '';
    if (slack) out.links.slack = slack;
    const missed = outMarks.find((x) => x.value === 'Missed' && !x.final && ms(x.makeUpCloseAt) > at);
    const missedSession = missed ? inst.get(missed.number) : null;
    if (missedSession && mine.some((r) => r.id === `claim_${missedSession.id}_${uid}` || (r.kind === 'attendanceClaim' && r.payload?.sessionId === missedSession.id))) out.links.claim = false;

    return out;
  }

  return {
    dashboard,
    callables: { participantDashboard: (req) => dashboard({ auth: req?.auth, data: req?.data }) },
  };
}
