// Times and groups (admin v2, task T18): the model behind the screen. No DOM, no clock reads, no Firebase, so Node
// tests it and the browser runs the same file. The grouping rules (free blocks, the heat map, best times, suggested
// groups, clashes, Not placed options, clock changes) all come from shared/logic/grouping.js (T17); this file only
// turns the screen's records into its input and its answers into what the screen shows. LOGIC.md 2.6 (group
// lifecycle and the publish guards), 4.3 (who may build and publish), 5.2 rule 4, 5.4.
//
//   makeCtx(data)                     the facts every check needs: cohort, home zone, anchors (instants), now, people
//   prepFor(ctx, trackId)             grouping.prepareTrack for one track, cached on the context
//   numbersFor(cohort, trackId)       grouping.trackSizes (track > cohort > default)
//   sessionStarts(schedule, ctx, id)  the UTC start of each session of a group's series (grouping.seriesStarts)
//   heat(ctx, tab, zone)              how many are free in each half hour of the week, in one zone, every week
//   best(ctx, trackId, limit)         grouping.bestTimes with the first start as an instant
//   checkBoard(board, ctx)            grouping.checkGroup per group, as the screen's issue list
//   moveMember(board, ...)            drag a person (or a facilitator) to a group or to Not placed
//   closestGroup(person, board, ctx)  grouping.notPlacedOptions: a group that fits, else the closest with a seat
//   publishPlan(board, trackId, ...)  the guards of LOGIC 2.6 (shared/logic group table), with the exceptions to confirm
//   groupChanges(before, after)       what to save after a move: each changed group with the version it saw
//   dstNotes(ctx)                     "London clocks go forward on Sun 28 Mar 2027", from grouping.clockChanges
//
// A group schedule is { weekday (0 = Monday ... 6 = Sunday, as WEEKDAYS), startLocal 'HH:MM', tz, durationMin },
// the same as grouping.js and shared/schemas/cohort.js. No date or cohort id is written here.

import * as G from '../../../../shared/logic/grouping.js';
import { actorMatches, canMove, group as groupTable } from '../../../../shared/logic/index.js';
import { getSetting } from '../../../../shared/settings.js';
import { SLOT_MINUTES, WEEKDAYS, formatTime, toInstant, zonedParts } from '../../../../shared/time.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const SLOTS = 7 * 48;
const DAY_NAMES = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

// Participant records that still need or hold a seat (LOGIC 2.4); closed and finished records stay off the board
const SEATED = new Set(['Confirmed', 'NotPlaced', 'Placed', 'OnTrack', 'AtRisk']);
// Facilitator records that can lead a group (LOGIC 2.5)
const LEADING = new Set(['Confirmed', 'Assigned', 'Pool', 'Active', 'DetailsComplete']);

export const isParticipant = (p) => p?.role === 'participant' && SEATED.has(p.status);
export const isFacilitator = (p) => p?.role === 'facilitator' && LEADING.has(p.status);

// Automation modes: the schemas store Automatic, AskFirst, Off; settings.js has used automatic, ask, off
export function normMode(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'automatic') return 'automatic';
  if (s === 'off') return 'off';
  return 'ask';
}

// ---------- context ----------

export function makeCtx(data) {
  const { cohort, homeZone, anchors = {}, now, people = [] } = data || {};
  if (!cohort) throw new TypeError('makeCtx: cohort is required');
  if (!homeZone) throw new TypeError('makeCtx: homeZone is required');
  if (anchors.firstWeekStart == null) throw new TypeError('makeCtx: anchors.firstWeekStart is required');
  const opt = (x) => (x == null ? null : toInstant(x));
  return Object.freeze({
    cohort,
    homeZone,
    people,
    firstWeekStart: toInstant(anchors.firstWeekStart),
    confirmDeadlineAt: opt(anchors.confirmDeadlineAt),
    publishAt: opt(anchors.publishAt),
    now: toInstant(now),
    preps: new Map(),
  });
}

export const numbersFor = (cohort, trackId) => G.trackSizes(cohort, trackId);

// The screen's member records as grouping.js people (only those on the board: seated participants, facilitators)
const asInput = (p) => ({
  id: p.uid,
  role: p.role,
  trackId: p.trackId,
  zone: p.tz,
  slots: Array.isArray(p.availability) ? p.availability : [],
  maxGroups: p.maxGroups,
  unavailableDates: p.unavailableDates,
});

export function prepFor(ctx, trackId) {
  if (!ctx.preps.has(trackId)) {
    const n = numbersFor(ctx.cohort, trackId);
    ctx.preps.set(
      trackId,
      G.prepareTrack({
        trackId,
        firstWeekStart: ctx.firstWeekStart,
        homeZone: ctx.homeZone,
        sessionCount: n.sessionCount,
        sessionMinutes: n.sessionMinutes,
        people: ctx.people.filter((p) => p.trackId === trackId && (isParticipant(p) || isFacilitator(p))).map(asInput),
      }),
    );
  }
  return ctx.preps.get(trackId);
}

const trackIds = (ctx) => (Array.isArray(ctx.cohort.tracks) ? ctx.cohort.tracks.map((t) => t.id) : []);

export function sessionStarts(schedule, ctx, trackId) {
  if (!schedule) return [];
  return G.seriesStarts(schedule, { firstWeekStart: ctx.firstWeekStart, homeZone: ctx.homeZone, sessionCount: numbersFor(ctx.cohort, trackId).sessionCount });
}

// ---------- the heat map ----------

// tab: a track id (its participants), 'all' (every participant) or 'fac' (every facilitator). counts[i] = how many
// are free in half hour i of the week (Monday 00:00 first, in `zone`) in every session week.
export function heat(ctx, tab, zone) {
  const tracks = tab === 'all' || tab === 'fac' ? trackIds(ctx) : [tab];
  const key = tab === 'fac' ? 'facilitators' : 'participants';
  const counts = new Array(SLOTS).fill(0);
  let total = 0;
  for (const t of tracks) {
    const prep = prepFor(ctx, t);
    total += prep.people.filter((p) => p.role === (tab === 'fac' ? 'facilitator' : 'participant')).length;
    G.heatMap(prep, { zone }).forEach((row, i) => {
      counts[i] += row.free[key];
    });
  }
  return { counts, total, max: Math.max(0, ...counts) };
}

// Five steps of colour for the heat map: 0 nobody, 1 to 4 more people free
export const heatLevel = (count, max) => (count <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((count / max) * 4)));

// Is half hour i (0 to 335) inside the quiet hours (email.quietStart to email.quietEnd, the night rule of 3.3)?
export function isNight(i, cohort) {
  const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const qs = toMin(getSetting(cohort, null, 'email.quietStart'));
  const qe = toMin(getSetting(cohort, null, 'email.quietEnd'));
  const m = (i % 48) * SLOT_MINUTES;
  return qs > qe ? m >= qs || m < qe : m >= qs && m < qe;
}

// The half hours a session starting at `start` covers, as heat map indexes in the view zone
export function slotsCovered(start, minutes, zone) {
  const out = [];
  for (let t = start; t < start + minutes * MINUTE; t += SLOT_MINUTES * MINUTE) {
    const p = zonedParts(t, zone);
    out.push(WEEKDAYS.indexOf(p.weekday) * 48 + p.hour * 2 + (p.minute >= 30 ? 1 : 0));
  }
  return out;
}

// ---------- best times ----------

// [{ startAt, participants, participantTotal, facilitators, facilitatorTotal, schedule }]: grouping.bestTimes in its
// order, leaving out a time that overlaps one already listed (10:00, 10:30 and 11:00 on one Saturday are one choice)
export function best(ctx, trackId, limit = 4) {
  const prep = prepFor(ctx, trackId);
  const n = numbersFor(ctx.cohort, trackId);
  const pt = prep.people.filter((p) => p.role === 'participant').length;
  const ft = prep.people.filter((p) => p.role === 'facilitator').length;
  const out = [];
  for (const r of G.bestTimes(prep, { limit: 336 })) {
    const schedule = G.scheduleFromSlot(r.slot, r.zone, n.sessionMinutes);
    const startAt = sessionStarts(schedule, ctx, trackId)[0];
    if (out.some((o) => Math.abs(o.startAt - startAt) < n.sessionMinutes * MINUTE)) continue;
    out.push({ startAt, participants: r.participants, participantTotal: pt, facilitators: r.facilitators, facilitatorTotal: ft, schedule });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- words ----------

const clock = (p) => `${p.hour % 12 === 0 ? 12 : p.hour % 12}:${pad(p.minute)}`;
const meridiem = (p) => (p.hour < 12 ? 'am' : 'pm');

// "Tue 7:00 to 9:00 pm IST", "Sat 10:30 am to 12:30 pm IST"
export function formatBlock(start, minutes, zone) {
  const a = zonedParts(start, zone);
  const end = start + minutes * MINUTE;
  const b = zonedParts(end, zone);
  const from = meridiem(a) === meridiem(b) && a.day === b.day ? clock(a) : `${clock(a)} ${meridiem(a)}`;
  return `${DAY_NAMES[a.weekday]} ${from} to ${formatTime(end, zone)}`;
}

// "Tue 15 Dec" in a zone
export function formatDay(instant, zone) {
  const p = zonedParts(instant, zone);
  return `${DAY_NAMES[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
}

// "2 hour", "90 minute"
export const lengthWords = (minutes) => (minutes % 60 === 0 ? `${minutes / 60} hour` : `${minutes} minute`);

export const initials = (name) =>
  String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || '?';

// "Priya S."
export const shortName = (name) => {
  const w = String(name || '').trim().split(/\s+/);
  return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : w[0] || '';
};

// Why a person is Not placed, from grouping.js reasons
export const REASON_WORDS = {
  noZone: 'No time zone yet',
  noHours: 'No free hours yet',
  tooShort: 'Free hours too short for a session',
  noTimeFits: 'No time fits every week',
  seatAvailable: 'A group with a seat fits',
  noGroupFits: 'No group time fits',
};

// ---------- the board ----------
// board = { groups: [{ id, trackId, name, status, facilitatorUids, memberUids, capacity, schedule, version }] }
// A seated participant of a track who is in no group of that track is Not placed.

export function notPlaced(board, people, trackId) {
  const placed = new Set(board.groups.flatMap((g) => g.memberUids));
  return people.filter((p) => isParticipant(p) && (trackId == null || p.trackId === trackId) && !placed.has(p.uid));
}

const asGroup = (g) => ({ id: g.id, key: g.id, trackId: g.trackId, memberIds: g.memberUids, facilitatorIds: g.facilitatorUids, schedule: g.schedule });

// Issues per group id: { size: 'small'|'big'|null, facilitators: 'none'|'many'|null, clashes: [{ uid, missed }],
// overlaps: [{ uid, groupId }], overMax: [uid], starts, minutes, numbers }
export function checkBoard(board, ctx) {
  const out = new Map();
  for (const g of board.groups) {
    const num = numbersFor(ctx.cohort, g.trackId);
    if (!g.schedule) {
      out.set(g.id, { size: null, facilitators: g.facilitatorUids.length ? null : 'none', clashes: [], overlaps: [], overMax: [], starts: [], minutes: num.sessionMinutes, numbers: num });
      continue;
    }
    const others = board.groups.filter((o) => o.trackId === g.trackId && o.id !== g.id && o.schedule).map(asGroup);
    const r = G.checkGroup(prepFor(ctx, g.trackId), asGroup(g), num, others);
    out.set(g.id, {
      size: r.tooSmall ? 'small' : r.tooBig ? 'big' : null,
      facilitators: r.noFacilitator ? 'none' : r.tooManyFacilitators || g.facilitatorUids.length > num.facilitatorsPerGroup ? 'many' : null,
      clashes: r.notFree.map((x) => ({ uid: x.id, missed: x.weeks })),
      overlaps: r.facilitatorClashes.map((x) => ({ uid: x.id, groupId: x.withGroup })),
      overMax: r.facilitatorOverLimit,
      starts: sessionStarts(g.schedule, ctx, g.trackId),
      minutes: g.schedule.durationMin ?? num.sessionMinutes,
      numbers: num,
    });
  }
  return out;
}

const clone = (board) => ({ ...board, groups: board.groups.map((g) => ({ ...g, memberUids: [...g.memberUids], facilitatorUids: [...g.facilitatorUids] })) });

// Move a participant or a facilitator to a group (toGroupId) or out of every group of their track (null). Refuses a
// group of another track (LOGIC 2.6 impossible: a group with two tracks), a published group, a full group (capacity
// + 1, I41) and a third facilitator. A facilitator dragged to a group also keeps their other groups (they may lead up
// to maxGroups; the check shows when that is too many). Returns { board } or { error }.
export function moveMember(board, uid, toGroupId, people) {
  const p = people.find((x) => x.uid === uid);
  if (!p) return { error: 'unknown-person' };
  const kind = isFacilitator(p) ? 'facilitatorUids' : isParticipant(p) ? 'memberUids' : null;
  if (!kind) return { error: 'not-on-board' };
  const target = toGroupId == null ? null : board.groups.find((g) => g.id === toGroupId);
  if (toGroupId != null && !target) return { error: 'unknown-group' };
  if (target && target.trackId !== p.trackId) return { error: 'other-track' };
  if (target && target.status !== 'Suggested') return { error: 'published' };
  const from = board.groups.filter((g) => g[kind].includes(uid) && g.trackId === p.trackId);
  if (kind === 'memberUids' && from.some((g) => g.status !== 'Suggested')) return { error: 'published' };
  if (target && target[kind].includes(uid)) return { board };
  if (target && kind === 'memberUids' && target.memberUids.length >= target.capacity + 1) return { error: 'full' };
  if (target && kind === 'facilitatorUids' && target.facilitatorUids.length >= 2) return { error: 'two-facilitators' };
  const next = clone(board);
  if (kind === 'memberUids') for (const g of next.groups) if (g.trackId === p.trackId) g.memberUids = g.memberUids.filter((u) => u !== uid);
  if (kind === 'facilitatorUids' && !target) {
    for (const g of next.groups) if (g.trackId === p.trackId && g.status === 'Suggested') g.facilitatorUids = g.facilitatorUids.filter((u) => u !== uid);
  }
  if (target) next.groups.find((g) => g.id === target.id)[kind].push(uid);
  return { board: next };
}

// Take a facilitator off one group
export function removeFacilitator(board, uid, groupId) {
  const g = board.groups.find((x) => x.id === groupId);
  if (!g || !g.facilitatorUids.includes(uid)) return { error: 'not-in-group' };
  if (g.status !== 'Suggested') return { error: 'published' };
  const next = clone(board);
  const t = next.groups.find((x) => x.id === groupId);
  t.facilitatorUids = t.facilitatorUids.filter((u) => u !== uid);
  return { board: next };
}

// For a Not placed person: a same-track group with a seat that fits every session, else the one they miss least
// (grouping.notPlacedOptions, E24a). { groupId, fits, missed, reason } or { groupId: null, reason }.
export function closestGroup(person, board, ctx) {
  const groups = board.groups.filter((g) => g.trackId === person.trackId && g.schedule).map(asGroup);
  const num = numbersFor(ctx.cohort, person.trackId);
  const o = G.notPlacedOptions(prepFor(ctx, person.trackId), person.uid, groups, num);
  const top = o.fitting[0] || o.closest[0];
  if (!top) return { groupId: null, fits: false, missed: 0, reason: o.reason ?? 'noGroupFits' };
  const fits = o.fitting[0] === top;
  return { groupId: top.key, fits, missed: top.weeks - top.weeksFree, reason: o.reason ?? (fits ? 'seatAvailable' : 'noGroupFits') };
}

// ---------- permissions ----------

export const canEdit = (actor) => actorMatches(['team:groups'], actor);
export const canPublish = (actor) => actorMatches(['team:groups+approve'], actor);

// ---------- publish (LOGIC 2.6, E20) ----------
// opts: { typed, sizesConfirmed, clashesConfirmed, previewShown, actor, trackName }
// Returns { ok, groups: [{ id, ok, reason }], sizeExceptions, clashGroups, facilitatorIssues, notPlaced, beforeDeadline }
export function publishPlan(board, trackId, people, ctx, opts = {}) {
  const issues = checkBoard(board, ctx);
  const groups = board.groups.filter((g) => g.trackId === trackId && g.status === 'Suggested');
  const ids = (f) => groups.filter((g) => f(issues.get(g.id))).map((g) => g.id);
  const sizeExceptions = ids((i) => i.size);
  const clashGroups = ids((i) => i.clashes.length);
  const facilitatorIssues = ids((i) => i.facilitators || i.overlaps.length || i.overMax.length || !i.starts.length);
  const beforeDeadline = !(typeof ctx.confirmDeadlineAt === 'number' && ctx.confirmDeadlineAt < ctx.now);
  const rows = groups.map((g) => {
    const i = issues.get(g.id);
    const c = {
      event: 'publish',
      actor: opts.actor,
      now: ctx.now,
      confirmDeadlineAt: ctx.confirmDeadlineAt,
      facilitatorCount: g.facilitatorUids.length,
      sizesInRange: !i.size,
      sizeExceptionsConfirmed: opts.sizesConfirmed === true,
      everyoneFree: i.clashes.length === 0,
      clashesConfirmed: opts.clashesConfirmed === true,
      previewShown: opts.previewShown === true,
      trackName: opts.trackName,
      typedTrackName: typeof opts.typed === 'string' ? opts.typed.trim() : undefined,
    };
    const facOk = !i.overlaps.length && !i.overMax.length && i.starts.length > 0 && g.facilitatorUids.length <= i.numbers.facilitatorsPerGroup;
    const ok = canMove(groupTable, 'Suggested', 'Published', c) && facOk;
    let reason = null;
    if (!ok) {
      if (!canPublish(opts.actor)) reason = 'not-permitted';
      else if (beforeDeadline) reason = 'before-deadline';
      else if (!facOk || i.facilitators) reason = 'facilitators';
      else if (i.size && !c.sizeExceptionsConfirmed) reason = 'size';
      else if (i.clashes.length && !c.clashesConfirmed) reason = 'clashes';
      else if (!c.previewShown) reason = 'preview';
      else reason = 'track-name';
    }
    return { id: g.id, ok, reason };
  });
  return {
    ok: rows.length > 0 && rows.every((r) => r.ok),
    groups: rows,
    sizeExceptions,
    clashGroups,
    facilitatorIssues,
    notPlaced: notPlaced(board, people, trackId).map((p) => p.uid),
    beforeDeadline,
  };
}

// ---------- saving ----------

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Each group whose members or facilitators changed, with the version it was read at (LOGIC 4.4 rule 3)
export function groupChanges(before, after) {
  const old = new Map(before.groups.map((g) => [g.id, g]));
  return after.groups
    .filter((g) => {
      const o = old.get(g.id);
      return !o || !same(o.memberUids, g.memberUids) || !same(o.facilitatorUids, g.facilitatorUids);
    })
    .map((g) => ({ groupId: g.id, memberUids: [...g.memberUids], facilitatorUids: [...g.facilitatorUids], version: old.get(g.id)?.version ?? 0 }));
}

// ---------- daylight saving inside the session range (5.2 rule 4) ----------

const place = (zone) => zone.split('/').pop().replace(/_/g, ' ');

// Every clock change in any member's zone from a week before the first session to a week after the last:
// [{ zone, at, text }], text like "London clocks go forward on Sun 28 Mar 2027", the date in that zone
export function dstNotes(ctx) {
  const weeks = Math.max(numbersFor(ctx.cohort, null).sessionCount, ...trackIds(ctx).map((t) => numbersFor(ctx.cohort, t).sessionCount));
  const from = ctx.firstWeekStart - 7 * DAY;
  const to = ctx.firstWeekStart + (weeks + 1) * 7 * DAY;
  return G.clockChanges(
    ctx.people.map((p) => p.tz),
    from,
    to,
  ).map((c) => ({ zone: c.zone, at: c.at, text: `${place(c.zone)} clocks go ${c.direction} on ${formatDay(c.at, c.zone)} ${zonedParts(c.at, c.zone).year}` }));
}
