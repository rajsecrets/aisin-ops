// Admin Sessions (task T30): the server side. Two read-only callables (moves, check-ins and reminders go through the
// callables of the tasks that own them: T26 moves, T25 check-in, T24 reminders; INTEGRATION-T30.md):
//
//   sessionsWeek(auth, { cohortId, week?, trackId? })
//     every instance of one cohort week (Monday to Sunday in the home zone, clash X14) across every group: group,
//     track, number, time, facilitators, status chip, feedback window and how many sent so far (slide 42).
//     One query on (cohortId, startsAt); sent counts are count() aggregations, never the answers themselves.
//   sessionDetail(auth, { cohortId, sessionId })
//     one instance (slide 43): the call (Meet link, co-host state), facilitators and substitutes, who sent feedback and
//     when (names only with attendance or feedback, never what they wrote), the reminder and when attendance becomes
//     final, the check-in, and the instance's own history from the event log.
//
// No imports except the pure rules beside it (the coordinator may move both files into firebase/functions as they are).
// deps: as people.server.js (db, actorFor, getSetting, org, now) plus
//   time             shared/time.js (cohortWeek, feedbackReminderAt, checkinReminderAt, and for anchors addDaysToDate,
//                    localDate, atLocalTime, addDaysInZone)
//   resolveAnchor    optional waitlist.js resolveAnchor(cohort, trackId, key, zone); without it the same rule below
// Windows and marks are T24's: windows/{sessionId} (INTEGRATION-ALL C20; REVIEW-CODE-3 H3).
// The first cohort week is the cohort.firstWeekStart setting (from cohort.publishAt), never only a top level field
// (REVIEW-CODE-3 H4).
//   sessionTimeline  firebase/functions/src/cohort/events.js sessionTimeline (T02)

import { chipFor, groupLetter, lineFor, NEEDS_TEAM, shortName, toMs, weekAt } from './sessions.logic.js';

export const READ_POWERS = Object.freeze(['sessions', 'attendance', 'groups']);
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const SID = /^[A-Za-z0-9_-]{1,200}$/;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export class SessionsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const fail = (code, message) => {
  throw new SessionsError(code, message);
};
const uniq = (a) => [...new Set(a.filter(Boolean))];
const initials = (name) => {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  return p.length ? (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase() : '?';
};

export function makeSessionsApi(deps) {
  const { db, time } = deps;
  const may = (actor, ...powers) => actor.admin || powers.some((p) => actor.powers?.includes(p));
  const getAll = async (paths) => (paths.length ? db.getAll(...paths.map((p) => db.doc(p))) : []);
  const byId = async (coll, ids) => {
    const out = {};
    for (const s of await getAll(uniq(ids).map((id) => `${coll}/${id}`))) if (s.exists) out[s.id] = s.data();
    return out;
  };

  async function open(auth, cohortId) {
    if (!auth?.uid) fail('unauthenticated', 'Sign in first.');
    if (typeof cohortId !== 'string' || !ID.test(cohortId)) fail('invalid-argument', 'Choose a cohort.');
    const actor = await deps.actorFor(auth, cohortId);
    if (!actor || !may(actor, ...READ_POWERS)) fail('permission-denied', 'You need the Sessions, Attendance or Groups power in this cohort.');
    const snap = await db.doc(`cohorts/${cohortId}`).get();
    if (!snap.exists) fail('not-found', 'That cohort does not exist.');
    const cohort = { id: cohortId, ...snap.data() };
    const homeZone = deps.org?.homeZone;
    if (!homeZone) fail('failed-precondition', 'The organisation has no home time zone yet. Set it in Settings.');
    const setting = (trackId, key, fallback) => {
      try {
        return deps.getSetting(cohort, trackId, key, deps.org) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const tracks = (Array.isArray(cohort.tracks) ? cohort.tracks : []).filter((t) => t && t.active !== false).map((t) => ({ id: t.id, name: t.name, sessionCount: setting(t.id, 'sessionCount', 6) }));
    return { actor, cohort, homeZone, setting, tracks };
  }

  // The cohort.firstWeekStart anchor (shared/settings.js: { from: 'cohort.publishAt', days, weekday, at }), as
  // waitlist.js resolveAnchor reads it; a stored top level firstWeekStart (older records, the load seed) still wins.
  const WEEKDAY = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  function anchorOf(ctx, key, depth = 0) {
    if (depth > 10) return null;
    const v = ctx.setting(null, key, null);
    if (v == null) return null;
    // an instant must say its zone (Z or an offset), as waitlist.js resolveAnchor
    if (typeof v === 'string') return /(Z|[+-]\d\d:?\d\d)$/.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;
    if (typeof v === 'number' || v instanceof Date || typeof v?.toMillis === 'function') return toMs(v);
    const base = anchorOf(ctx, v.from, depth + 1);
    if (base == null) return null;
    const t = deps.time;
    const days = Number.isInteger(v.days) ? v.days : 0;
    if (!v.at && !v.weekday) return t.addDaysInZone(base, days, ctx.homeZone);
    let date = t.addDaysToDate(t.localDate(base, ctx.homeZone), days);
    if (v.weekday && Object.hasOwn(WEEKDAY, v.weekday)) while (new Date(`${date}T00:00:00Z`).getUTCDay() !== WEEKDAY[v.weekday]) date = t.addDaysToDate(date, 1);
    return t.atLocalTime(date, v.at || '00:00', ctx.homeZone);
  }
  function firstWeekOf(ctx) {
    const stored = toMs(ctx.cohort.firstWeekStart ?? ctx.cohort.anchors?.firstWeekStart);
    if (stored != null) return stored;
    if (typeof deps.resolveAnchor === 'function') return deps.resolveAnchor(ctx.cohort, null, 'cohort.firstWeekStart', ctx.homeZone);
    try {
      return anchorOf(ctx, 'cohort.firstWeekStart');
    } catch {
      return null;
    }
  }

  // the effective window: windows/{id} once the attendance engine (T24) writes it, else start + W
  function windowOf(s, win, wh) {
    const start = toMs(s.startsAt);
    const closes = toMs(win?.extendedUntil) ?? toMs(win?.closesAt) ?? (start == null ? null : start + wh * HOUR);
    return { opensAt: toMs(win?.opensAt) ?? start, closesAt: closes, state: win?.state || null };
  }

  async function sentCount(sessionId) {
    const r = await db.collection('answers').where('sessionId', '==', sessionId).where('void', '==', false).count().get();
    return r.data().count;
  }

  function rowOf(ctx, s, g, win, names, sent, now) {
    const wh = ctx.setting(s.trackId || g?.trackId, 'feedback.windowHours', 6);
    const start = toMs(s.startsAt);
    const endsAt = start == null ? null : start + (s.durationMin || 120) * MIN;
    const w = windowOf(s, win, wh);
    const rh = ctx.setting(s.trackId || g?.trackId, 'checkin.reminderHours', 2);
    const reminderAt = endsAt == null ? null : endsAt + rh * HOUR;
    const trackId = s.trackId || g?.trackId || null;
    const row = {
      id: s.id,
      groupId: s.groupId,
      groupName: g?.name || 'Group',
      letter: groupLetter(g?.name),
      trackId,
      trackName: ctx.tracks.find((t) => t.id === trackId)?.name || trackId || '',
      number: s.number,
      startsAt: start,
      endsAt,
      closesAt: w.closesAt,
      groupZone: g?.schedule?.tz || ctx.homeZone,
      status: s.status,
      version: s.version || 1,
      movedFrom: toMs(s.movedFrom),
      facilitators: (g?.facilitatorUids || []).map((u) => shortName(names[u]?.name)).filter(Boolean),
      substitutes: (s.substituteUids || []).map((u) => shortName(names[u]?.name)).filter(Boolean),
      expected: (g?.memberUids?.length || 0) + (s.visitorUids?.length || 0),
      sent,
      meet: !!g?.calendar?.meetLink,
    };
    row.chip = chipFor({ session: s, now, endsAt, reminderAt });
    row.needsTeam = NEEDS_TEAM.includes(row.chip);
    row.line = lineFor(row, now);
    return row;
  }

  // What the Add session and Skip a week sheets need (sessionsWeek with addInfo: true, no new callable): the live
  // groups (one query on cohortId) and, for one groupId, the next session number and the last start (one query on
  // groupId). Cancelled sessions keep their number, as in G21 admin-actions.js runAdd.
  async function addInfo(ctx, cohortId, groupId) {
    const snap = await db.collection('groups').where('cohortId', '==', cohortId).get();
    const groups = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((g) => ['Published', 'Running'].includes(g.status))
      .map((g) => ({ id: g.id, name: g.name || 'Group', trackId: g.trackId || null, trackName: ctx.tracks.find((t) => t.id === g.trackId)?.name || '', zone: g.schedule?.tz || ctx.homeZone, startLocal: g.schedule?.startLocal || null, durationMin: g.schedule?.durationMin || null }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    let next = null;
    if (groupId != null) {
      if (typeof groupId !== 'string' || !ID.test(groupId) || !groups.some((g) => g.id === groupId)) fail('invalid-argument', 'That group is not running in this cohort.');
      const ss = (await db.collection('sessions').where('groupId', '==', groupId).get()).docs.map((d) => d.data());
      const last = ss.reduce((m, s) => ((s.number || 0) > (m?.number || 0) ? s : m), null);
      next = { groupId, number: (last?.number || 0) + 1, lastStartsAt: toMs(last?.startsAt) };
    }
    return { homeZone: ctx.homeZone, now: deps.now(), groups, next, can: { add: may(ctx.actor, 'sessions') } };
  }

  async function sessionsWeek(auth, data = {}) {
    const { cohortId, week = null, trackId = null } = data || {};
    const ctx = await open(auth, cohortId);
    if (data?.addInfo === true) return addInfo(ctx, cohortId, data.groupId ?? null);
    if (week != null && (!Number.isInteger(week) || week < 1 || week > 60)) fail('invalid-argument', 'Choose a week.');
    if (trackId != null && !ctx.tracks.some((t) => t.id === trackId)) fail('invalid-argument', 'Choose a track of this cohort.');
    const now = deps.now();
    const first = firstWeekOf(ctx);
    const maxWeeks = Math.max(1, ...ctx.tracks.map((t) => t.sessionCount)) + ctx.setting(null, 'schedule.slackWeeks', 2);
    const base = { cohort: { id: cohortId, name: ctx.cohort.name || '' }, homeZone: ctx.homeZone, now, tracks: ctx.tracks, can: { move: may(ctx.actor, 'sessions'), checkIn: may(ctx.actor, 'sessions') } };
    if (first == null) return { ...base, week: null, items: [] };
    const at = weekAt(first, now, maxWeeks, time.cohortWeek, ctx.homeZone);
    const w = week == null ? at : { n: Math.min(week, maxWeeks), ...time.cohortWeek(first, Math.min(week, maxWeeks), ctx.homeZone) };
    const r = await db
      .collection('sessions')
      .where('cohortId', '==', cohortId)
      .where('startsAt', '>=', new Date(w.start))
      .where('startsAt', '<', new Date(w.end))
      .orderBy('startsAt')
      .get();
    let list = r.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (trackId) list = list.filter((s) => s.trackId === trackId);
    const groups = await byId('groups', list.map((s) => s.groupId));
    if (trackId) list = list.filter((s) => (s.trackId || groups[s.groupId]?.trackId) === trackId);
    const names = await byId('users', list.flatMap((s) => [...(groups[s.groupId]?.facilitatorUids || []), ...(s.substituteUids || [])]));
    const wins = await byId('windows', list.map((s) => s.id));
    const sent = await Promise.all(list.map((s) => (now >= (toMs(s.startsAt) ?? Number.POSITIVE_INFINITY) && s.status !== 'Cancelled' ? sentCount(s.id) : 0)));
    const items = list.map((s, i) => rowOf(ctx, s, groups[s.groupId], wins[s.id], names, sent[i], now));
    return { ...base, week: { n: w.n, of: maxWeeks, start: w.start, end: w.end, current: at?.n === w.n }, items };
  }

  async function sessionDetail(auth, data = {}) {
    const { cohortId, sessionId } = data || {};
    const ctx = await open(auth, cohortId);
    if (typeof sessionId !== 'string' || !SID.test(sessionId)) fail('invalid-argument', 'Choose a session.');
    const snap = await db.doc(`sessions/${sessionId}`).get();
    if (!snap.exists || snap.data().cohortId !== cohortId) fail('not-found', 'That session is not in this cohort.');
    const s = { id: sessionId, ...snap.data() };
    const now = deps.now();
    const g = (await db.doc(`groups/${s.groupId}`).get()).data() || null;
    const winSnap = await db.doc(`windows/${sessionId}`).get();
    const people = uniq([...(g?.facilitatorUids || []), ...(s.substituteUids || []), ...(g?.memberUids || []), ...(s.visitorUids || []), s.checkIn?.by]);
    const names = await byId('users', people);
    const isTeamVisible = may(ctx.actor, 'attendance', 'feedback');
    const sent = now >= (toMs(s.startsAt) ?? Number.POSITIVE_INFINITY) ? await sentCount(sessionId) : 0;
    const row = rowOf(ctx, s, g, winSnap.exists ? winSnap.data() : null, names, sent, now);
    const trackId = row.trackId;
    const wh = ctx.setting(trackId, 'feedback.windowHours', 6);
    let reminderAt = null;
    try {
      reminderAt = time.feedbackReminderAt({ startAt: row.startsAt, sessionMinutes: s.durationMin || 120, windowHours: wh, reminderHours: ctx.setting(trackId, 'feedback.reminderHours', 2) });
    } catch {
      reminderAt = null;
    }

    let senders = null;
    if (isTeamVisible) {
      const expected = [...(g?.memberUids || []).map((u) => ({ uid: u, visitor: false })), ...(s.visitorUids || []).map((u) => ({ uid: u, visitor: true }))];
      const answers = await getAll(expected.map((e) => `answers/${sessionId}_${e.uid}`));
      senders = expected.map((e, i) => {
        const a = answers[i]?.exists ? answers[i].data() : null;
        const name = names[e.uid]?.name || 'Name not given';
        return { uid: e.uid, name: shortName(name), initials: initials(name), city: names[e.uid]?.city || '', visitor: e.visitor, sentAt: a && a.void !== true ? toMs(a.receivedAt) : null };
      });
      senders.sort((a, b) => (a.sentAt == null) - (b.sentAt == null) || (a.sentAt ?? 0) - (b.sentAt ?? 0) || a.name.localeCompare(b.name));
    }

    const tl = await deps.sessionTimeline(db, { sessionId, limit: 20 });
    const actorNames = await byId('users', tl.items.map((e) => (e.actorUid !== 'system' ? e.actorUid : null)));
    const finalAt = s.status === 'Unconfirmed' || row.chip === 'waiting' || row.chip === 'reminded' ? toMs(s.checkInDeadlineAt) : row.closesAt;
    return {
      cohort: { id: cohortId, name: ctx.cohort.name || '' },
      homeZone: ctx.homeZone,
      now,
      session: row,
      call: { meetLink: g?.calendar?.meetLink || null, cohost: g?.calendar?.cohost || null, guests: (g?.memberUids?.length || 0) + (g?.facilitatorUids?.length || 0) },
      facilitators: (g?.facilitatorUids || []).map((u, i) => ({ uid: u, name: shortName(names[u]?.name), role: i === 0 ? 'lead' : 'co' })),
      substitutes: (s.substituteUids || []).map((u) => ({ uid: u, name: shortName(names[u]?.name) })),
      senders,
      counts: { sent, expected: row.expected },
      reminderAt,
      finalAt,
      checkIn: s.checkIn ? { result: s.checkIn.result, note: s.checkIn.note || '', by: shortName(names[s.checkIn.by]?.name) || 'Someone on the team', at: toMs(s.checkIn.at) } : null,
      timeline: {
        items: tl.items.map((e) => ({ id: e.id, at: toMs(e.at), type: e.type, actorName: e.actorUid === 'system' ? null : actorNames[e.actorUid]?.name || null, reason: typeof e.reason === 'string' ? e.reason.slice(0, 300) : '' })),
        next: tl.next,
      },
      can: { move: may(ctx.actor, 'sessions') && row.startsAt > now, checkIn: may(ctx.actor, 'sessions') && row.endsAt - 15 * MIN <= now, remind: may(ctx.actor, 'sessions', 'attendance') && row.line.kind === 'open', senders: isTeamVisible },
    };
  }

  return { sessionsWeek, sessionDetail };
}
