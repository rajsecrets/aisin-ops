// Grouping (LOGIC 5.4, E19, E23): heat map counts, best times, suggested groups by track, facilitator clash
// avoidance, seats and visitors. Pure functions: no clock reads, no database, no randomness. The same input always
// gives the same groups, so the Times and groups screen, the suggestion job and the tests agree.
//
// Written for AISIN from the rules in LOGIC.md. bluedotimpact/cohort-scheduling-extension was looked at for ideas
// only; it has no licence, so none of its code is used here.
//
//   prepareTrack(input)            the one expensive step: every person's free blocks in UTC for every week of the
//                                  session range, and every candidate time of the week in the group zone
//   heatMap(ctx, { zone })         per half hour of the week in a display zone (the team sees the home zone, R14):
//                                  how many participants and facilitators are free for that half hour, and how many
//                                  can come to a whole session starting there, in every week of the range
//   bestTimes(ctx, { limit })      candidate times ranked by how many can come, then by a facilitator being free
//   suggestGroups(ctx, sizes)      groups of the track (filled to groupTarget), the Not placed list with the groups
//                                  each person could pick, and problems for the team
//   checkGroup(ctx, group, sizes)  the clashes the screen shows at once when the team drags a person or a time
//   notPlacedOptions(ctx, id, groups, sizes, { fromWeek })  groups of the person's own track with a seat (R11, E23)
//   seatsLeft, hasSpace, visitorRoom   seats are members < groupMax; visitors never use a seat (R1, 5.4 rule 3, 4)
//   clockChanges(zones, from, to)  every daylight saving change in the session range, for the page (5.2 rule 4)
//   trackSizes(cohort, trackId)    the size settings through getSetting (track > cohort > default)
//
// A time is a slot id of shared/time.js ("tue-19:00") read in the group zone (default the home zone). A group's
// stored schedule is { weekday, startLocal, tz, durationMin } with weekday the index in WEEKDAYS (0 = mon).
//
// Rules applied (LOGIC 5.4, 5.2 rule 3, SPEC "How a time is suggested"):
//   1. A free block counts only if it is unbroken and at least one session long, for that week, in UTC. Shorter
//      blocks are never used. Free hours are marked in the person's own zone and turned into UTC per week, so a
//      block that shifts across a clock change is caught for that week.
//   2. A time counts for a group if every member and its facilitator(s) are free for the whole block in every week
//      of the session range (weeks 1 to sessionCount from cohort.firstWeekStart).
//   3. Groups are one track only. Suggestions fill to groupTarget; the seats up to groupMax stay for Not placed
//      people, late joiners and switches (Governance: target 6, max 7).
//   4. A facilitator leads at most maxGroups groups (default 1), and their groups' instances never overlap (I8).
//   5. Dates a person can not make (facilitator unavailableDates, in their zone) make them not free that week.

import { getSetting, isKnownKey } from '../settings.js';
import {
  addDaysToDate,
  allSlots,
  atLocalTime,
  fitsBlocks,
  freeBlocks,
  localDate,
  offsetMinutes,
  parseSlotId,
  splitBlocks,
  toInstant,
  WEEKDAYS,
  zonedParts,
} from '../time.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SLOT = 30;

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const posInt = (v, name) => {
  if (!Number.isInteger(v) || v < 1) throw new RangeError(`${name} must be a whole number from 1: ${String(v)}`);
  return v;
};

// ---------- settings ----------

// The size settings of a track, read through getSetting (track override > cohort > default)
export function trackSizes(cohort, trackId) {
  const g = (k) => getSetting(cohort, trackId, k);
  // the session length is stored as cohort.sessionLengthMin (shared/schemas/cohort.js); older settings said sessionMinutes
  const length = isKnownKey('sessionLengthMin') ? 'sessionLengthMin' : 'sessionMinutes';
  return {
    sessionCount: g('sessionCount'),
    sessionMinutes: g(length),
    groupMin: g('groupMin'),
    groupTarget: g('groupTarget'),
    groupMax: g('groupMax'),
    visitorCap: g('visitorCap'),
    facilitatorsPerGroup: g('facilitatorsPerGroup'),
  };
}

function sizesOf(s = {}) {
  const groupMin = posInt(s.groupMin ?? 6, 'groupMin');
  const groupMax = posInt(s.groupMax ?? 8, 'groupMax');
  const groupTarget = Math.min(groupMax, Math.max(groupMin, posInt(s.groupTarget ?? groupMax, 'groupTarget')));
  if (groupMin > groupMax) throw new RangeError('groupMin is more than groupMax');
  const facilitatorsPerGroup = Math.min(2, posInt(s.facilitatorsPerGroup ?? 1, 'facilitatorsPerGroup'));
  return { groupMin, groupTarget, groupMax, facilitatorsPerGroup };
}

// ---------- weeks and series ----------

// The Monday dates ('YYYY-MM-DD', home zone) of weeks 1 to sessionCount
function weekMondays(firstWeekStart, homeZone, sessionCount) {
  const first = localDate(toInstant(firstWeekStart), homeZone);
  return Array.from({ length: sessionCount }, (_, i) => addDaysToDate(first, 7 * i));
}

// The start of the session in each week for a weekday index and a local start in a zone
function startsFor(mondays, weekday, startLocal, zone) {
  return mondays.map((m) => atLocalTime(addDaysToDate(m, weekday), startLocal, zone));
}

// The starts of a stored series rule { weekday (0 = mon), startLocal, tz } in every week of the range
export function seriesStarts(schedule, { firstWeekStart, homeZone, sessionCount }) {
  const w = schedule.weekday;
  if (!Number.isInteger(w) || w < 0 || w > 6) throw new RangeError(`not a weekday index: ${String(w)}`);
  return startsFor(weekMondays(firstWeekStart, homeZone, posInt(sessionCount, 'sessionCount')), w, schedule.startLocal, schedule.tz);
}

// A slot id in a zone as the stored series rule
export function scheduleFromSlot(slot, zone, durationMin) {
  const p = parseSlotId(slot);
  return { weekday: WEEKDAYS.indexOf(p.weekday), startLocal: slot.slice(4), tz: zone, durationMin };
}

const slotOfSchedule = (s) => `${WEEKDAYS[s.weekday]}-${s.startLocal}`;

// ---------- preparing a track ----------

// The Monday on or before an instant, as a date in a zone
function mondayOnOrBefore(instant, zone) {
  const p = zonedParts(instant, zone);
  return addDaysToDate(localDate(instant, zone), -WEEKDAYS.indexOf(p.weekday));
}

function personBlocks(p, rangeStart, weeks) {
  // a week before and after the range, so a block in the person's zone that starts on their Sunday is whole
  const monday = mondayOnOrBefore(rangeStart - 7 * DAY, p.zone);
  return freeBlocks(p.slots, p.zone, monday, weeks + 3);
}

// Is the person free for [start, start + minutes) in every given week start, outside the dates they can not make
function freeAll(person, starts, minutes) {
  for (const s of starts) {
    if (!fitsBlocks(person.blocks, s, minutes)) return false;
    if (
      person.away.size &&
      (person.away.has(localDate(s, person.zone)) || person.away.has(localDate(s + minutes * MINUTE - 1, person.zone)))
    )
      return false;
  }
  return true;
}

// input: { trackId, firstWeekStart, homeZone, groupZone?, sessionCount, sessionMinutes, people, existingGroups? }
//   people: [{ id, role: 'participant' | 'facilitator', trackId, zone, slots: ['tue-19:00', ...], maxGroups?,
//              unavailableDates?: ['YYYY-MM-DD', ...] }]; people of other tracks are left out
//   existingGroups: groups already kept or published in this track, as { id, label, trackId, memberIds,
//              facilitatorIds, schedule }; their members are not suggested again, their facilitators keep them
export function prepareTrack(input) {
  const { trackId, homeZone } = input;
  const groupZone = input.groupZone ?? homeZone;
  const sessionCount = posInt(input.sessionCount, 'sessionCount');
  const sessionMinutes = posInt(input.sessionMinutes, 'sessionMinutes');
  if (sessionMinutes % SLOT) throw new RangeError('sessionMinutes must be whole half hours');
  const range = { firstWeekStart: toInstant(input.firstWeekStart), homeZone, sessionCount };
  const mondays = weekMondays(range.firstWeekStart, homeZone, sessionCount);
  const rangeStart = atLocalTime(mondays[0], '00:00', homeZone);
  const rangeEnd = atLocalTime(addDaysToDate(mondays[mondays.length - 1], 7), '00:00', homeZone);

  const problems = [];
  const seen = new Set();
  const people = [];
  for (const raw of input.people ?? []) {
    if (!raw || raw.trackId !== trackId) continue;
    if (seen.has(raw.id)) throw new RangeError(`person listed twice: ${raw.id}`);
    seen.add(raw.id);
    const p = {
      id: raw.id,
      role: raw.role === 'facilitator' ? 'facilitator' : 'participant',
      zone: raw.zone,
      slots: Array.isArray(raw.slots) ? raw.slots : [],
      maxGroups: Number.isInteger(raw.maxGroups) && raw.maxGroups >= 1 ? raw.maxGroups : 1,
      away: new Set(Array.isArray(raw.unavailableDates) ? raw.unavailableDates : []),
      blocks: [],
      tooShort: [],
      reason: null,
    };
    if (typeof p.zone !== 'string' || !p.zone) {
      // a block without its zone could put someone's session in their night (case 46): never guess the zone
      p.reason = 'noZone';
      problems.push({ kind: 'noZone', id: p.id });
    } else if (!p.slots.length) {
      p.reason = 'noHours';
    } else {
      // only blocks at least one session long are ever used, in the heat map too; the screen shows the rest as
      // Too short from the person's own slots
      const split = splitBlocks(personBlocks(p, rangeStart, sessionCount), sessionMinutes);
      p.blocks = split.usable;
      p.tooShort = split.tooShort.filter((b) => b.end > rangeStart && b.start < rangeEnd);
      if (!p.blocks.some((b) => b.end > rangeStart && b.start < rangeEnd)) p.reason = 'tooShort';
    }
    people.push(p);
  }
  people.sort(byId);

  // every half hour of the week in the group zone is a candidate start
  const candidates = allSlots().map((slot, index) => {
    const p = parseSlotId(slot);
    const starts = startsFor(mondays, WEEKDAYS.indexOf(p.weekday), slot.slice(4), groupZone);
    return { slot, index, starts };
  });
  const free = new Map(); // person id -> Set of candidate indexes
  for (const p of people) {
    const s = new Set();
    if (!p.reason) for (const c of candidates) if (freeAll(p, c.starts, sessionMinutes)) s.add(c.index);
    if (!p.reason && !s.size) p.reason = 'noTimeFits';
    free.set(p.id, s);
  }

  const existingGroups = (input.existingGroups ?? [])
    .filter((g) => g && g.trackId === trackId)
    .map((g) => ({
      ...g,
      memberIds: [...(g.memberIds ?? [])],
      facilitatorIds: [...(g.facilitatorIds ?? [])],
      starts: g.schedule ? seriesStarts(g.schedule, range) : [],
      minutes: g.schedule?.durationMin ?? sessionMinutes,
      slot: g.schedule ? slotOfSchedule(g.schedule) : null,
    }));

  return {
    trackId,
    homeZone,
    groupZone,
    sessionCount,
    sessionMinutes,
    range,
    mondays,
    rangeStart,
    rangeEnd,
    people,
    candidates,
    free,
    existingGroups,
    problems,
    zoneCache: new Map(),
  };
}

const person = (ctx, id) => ctx.people.find((p) => p.id === id);
const participants = (ctx) => ctx.people.filter((p) => p.role === 'participant');
const facilitators = (ctx) => ctx.people.filter((p) => p.role === 'facilitator');

// ---------- heat map ----------

// Starts of every slot of the week in a display zone, per week (cached per zone)
function slotStartsIn(ctx, zone) {
  if (!ctx.zoneCache.has(zone)) {
    ctx.zoneCache.set(
      zone,
      allSlots().map((slot) => startsFor(ctx.mondays, WEEKDAYS.indexOf(parseSlotId(slot).weekday), slot.slice(4), zone)),
    );
  }
  return ctx.zoneCache.get(zone);
}

// [{ slot, free: { participants, facilitators }, canStart: { participants, facilitators } }] for all 336 slots
export function heatMap(ctx, { zone = ctx.homeZone } = {}) {
  const starts = slotStartsIn(ctx, zone);
  const usable = ctx.people.filter((p) => !p.reason);
  return allSlots().map((slot, i) => {
    const out = { slot, free: { participants: 0, facilitators: 0 }, canStart: { participants: 0, facilitators: 0 } };
    for (const p of usable) {
      const key = p.role === 'facilitator' ? 'facilitators' : 'participants';
      if (freeAll(p, starts[i], SLOT)) out.free[key]++;
      if (freeAll(p, starts[i], ctx.sessionMinutes)) out.canStart[key]++;
    }
    return out;
  });
}

// ---------- best times ----------

// Candidate times ranked by how many participants can come, then by a facilitator being free, then by how many
// facilitators are free, then earliest in the week. Times nobody can come to are left out.
export function bestTimes(ctx, { limit = 20, onlyUnplaced = false } = {}) {
  const taken = onlyUnplaced ? new Set(ctx.existingGroups.flatMap((g) => g.memberIds)) : new Set();
  const ps = participants(ctx).filter((p) => !taken.has(p.id));
  const fs = facilitators(ctx);
  const rows = ctx.candidates.map((c) => ({
    slot: c.slot,
    zone: ctx.groupZone,
    participantIds: ps.filter((p) => ctx.free.get(p.id).has(c.index)).map((p) => p.id),
    facilitatorIds: fs.filter((p) => ctx.free.get(p.id).has(c.index)).map((p) => p.id),
    index: c.index,
  }));
  return rows
    .filter((r) => r.participantIds.length > 0)
    .sort(
      (a, b) =>
        b.participantIds.length - a.participantIds.length ||
        Number(b.facilitatorIds.length > 0) - Number(a.facilitatorIds.length > 0) ||
        b.facilitatorIds.length - a.facilitatorIds.length ||
        a.index - b.index,
    )
    .slice(0, limit)
    .map(({ index, ...r }) => ({ ...r, participants: r.participantIds.length, facilitators: r.facilitatorIds.length }));
}

// ---------- clashes between series ----------

const overlaps = (aStarts, aMin, bStarts, bMin) => aStarts.some((a) => bStarts.some((b) => a < b + bMin * MINUTE && b < a + aMin * MINUTE));

// ---------- suggested groups ----------

function labels(used) {
  const out = [];
  const name = (n) => (n < 26 ? String.fromCharCode(65 + n) : name(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26)));
  return () => {
    for (let n = 0; ; n++) {
      const l = name(n);
      if (!used.has(l) && !out.includes(l)) {
        out.push(l);
        return l;
      }
    }
  };
}

// sizes: { groupMin, groupTarget, groupMax, facilitatorsPerGroup } (trackSizes gives them from the settings)
// Returns { groups, notPlaced, poolFacilitators, problems }. groups: [{ key, label, trackId, slot, zone, schedule,
//   memberIds, facilitatorIds, size, seatsLeft }]. notPlaced: [{ id, reason, options: [group key or id] }].
export function suggestGroups(ctx, sizes) {
  const { groupMin, groupTarget, groupMax, facilitatorsPerGroup } = sizesOf(sizes);
  const L = ctx.sessionMinutes;
  const problems = [...ctx.problems];
  const nextLabel = labels(new Set(ctx.existingGroups.map((g) => g.label).filter(Boolean)));

  // facilitators: their load and their series so far (the kept groups count, I8)
  const fac = new Map(facilitators(ctx).map((f) => [f.id, { f, options: ctx.free.get(f.id).size, series: [] }]));
  for (const g of ctx.existingGroups) {
    for (const id of g.facilitatorIds) fac.get(id)?.series.push({ starts: g.starts, minutes: g.minutes });
  }
  const canTake = (id, cand) => {
    const x = fac.get(id);
    return (
      x &&
      ctx.free.get(id).has(cand.index) &&
      x.series.length < x.f.maxGroups &&
      !x.series.some((s) => overlaps(s.starts, s.minutes, cand.starts, L))
    );
  };

  const placed = new Set(ctx.existingGroups.flatMap((g) => g.memberIds));
  const open = participants(ctx).filter((p) => !placed.has(p.id) && !p.reason);
  const options = new Map(open.map((p) => [p.id, ctx.free.get(p.id).size]));
  const unassigned = new Set(open.map((p) => p.id));
  const byConstraint = (a, b) => options.get(a) - options.get(b) || (a < b ? -1 : a > b ? 1 : 0);
  const groups = [];

  // 1. Greedy: the time where the most unplaced people can come (up to the target) and a facilitator is free.
  //    Ties go to the time that serves the people with the fewest other times, then the earliest in the week.
  //    Members are the most constrained people who can come.
  for (;;) {
    let best = null;
    for (const c of ctx.candidates) {
      const avail = [];
      for (const id of unassigned) if (ctx.free.get(id).has(c.index)) avail.push(id);
      if (avail.length < groupMin) continue;
      const leads = [...fac.keys()].filter((id) => canTake(id, c));
      if (!leads.length) continue;
      avail.sort(byConstraint);
      const members = avail.slice(0, groupTarget);
      const strain = members.reduce((n, id) => n + options.get(id), 0);
      const better = !best || members.length > best.members.length || (members.length === best.members.length && strain < best.strain);
      if (better) best = { c, members, leads, strain };
    }
    if (!best) break;
    const lead = best.leads.sort(
      (a, b) => fac.get(a).options - fac.get(b).options || fac.get(a).series.length - fac.get(b).series.length || (a < b ? -1 : 1),
    )[0];
    fac.get(lead).series.push({ starts: best.c.starts, minutes: L });
    for (const id of best.members) unassigned.delete(id);
    const label = nextLabel();
    groups.push({
      key: label,
      label,
      trackId: ctx.trackId,
      slot: best.c.slot,
      zone: ctx.groupZone,
      schedule: scheduleFromSlot(best.c.slot, ctx.groupZone, L),
      memberIds: best.members,
      facilitatorIds: [lead],
      cand: best.c,
    });
  }

  // 2. Fill: anyone left who can come to a suggested group below the target joins the smallest such group
  const fill = () => {
    for (const id of [...unassigned].sort(byConstraint)) {
      const fits = groups.filter((g) => g.memberIds.length < groupTarget && ctx.free.get(id).has(g.cand.index));
      if (!fits.length) continue;
      fits.sort((a, b) => a.memberIds.length - b.memberIds.length || (a.key < b.key ? -1 : 1))[0].memberIds.push(id);
      unassigned.delete(id);
    }
  };
  fill();

  // 3. Rescue: people still left who could make a group at a time with a free facilitator if a few members of
  //    groups above groupMin moved there with them (they are free at that time too). Each round makes one group of
  //    groupMin, then the fill step runs again. Ends because every round places at least one more person.
  for (;;) {
    let made = false;
    for (const c of ctx.candidates) {
      const pool = [...unassigned].filter((id) => ctx.free.get(id).has(c.index)).sort(byConstraint);
      if (!pool.length || pool.length >= groupMin) continue;
      const leads = [...fac.keys()].filter((id) => canTake(id, c));
      if (!leads.length) continue;
      const donors = [];
      for (const g of [...groups].sort((a, b) => b.memberIds.length - a.memberIds.length || (a.key < b.key ? -1 : 1))) {
        const spare = g.memberIds.length - groupMin;
        if (spare <= 0) continue;
        // the most flexible members move, so the group keeps the people who have no other time
        const movable = g.memberIds.filter((id) => ctx.free.get(id).has(c.index)).sort((a, b) => byConstraint(b, a));
        for (const id of movable.slice(0, spare)) donors.push({ id, g });
      }
      if (pool.length + donors.length < groupMin) continue;
      const moving = donors.slice(0, groupMin - pool.length);
      for (const { id, g } of moving) g.memberIds.splice(g.memberIds.indexOf(id), 1);
      const lead = leads.sort(
        (a, b) => fac.get(a).options - fac.get(b).options || fac.get(a).series.length - fac.get(b).series.length || (a < b ? -1 : 1),
      )[0];
      fac.get(lead).series.push({ starts: c.starts, minutes: L });
      for (const id of pool) unassigned.delete(id);
      const label = nextLabel();
      groups.push({
        key: label,
        label,
        trackId: ctx.trackId,
        slot: c.slot,
        zone: ctx.groupZone,
        schedule: scheduleFromSlot(c.slot, ctx.groupZone, L),
        memberIds: [...pool, ...moving.map((d) => d.id)],
        facilitatorIds: [lead],
        cand: c,
      });
      made = true;
      break;
    }
    if (!made) break;
    fill();
  }

  // 4. Co-facilitators, up to facilitatorsPerGroup: facilitators with no group first, then those with spare groups
  if (facilitatorsPerGroup > 1) {
    for (const g of groups) {
      while (g.facilitatorIds.length < facilitatorsPerGroup) {
        const co = [...fac.keys()]
          .filter((id) => !g.facilitatorIds.includes(id) && canTake(id, g.cand))
          .sort(
            (a, b) => fac.get(a).series.length - fac.get(b).series.length || fac.get(a).options - fac.get(b).options || (a < b ? -1 : 1),
          )[0];
        if (!co) break;
        fac.get(co).series.push({ starts: g.cand.starts, minutes: L });
        g.facilitatorIds.push(co);
      }
    }
  }

  // 5. Problems the team should see: people who could make a group if a facilitator were free
  if (unassigned.size >= groupMin) {
    for (const c of ctx.candidates) {
      const n = [...unassigned].filter((id) => ctx.free.get(id).has(c.index)).length;
      if (n >= groupMin) {
        problems.push({ kind: 'needsFacilitator', slot: c.slot, zone: ctx.groupZone, count: n });
        break;
      }
    }
  }
  if (participants(ctx).some((p) => !placed.has(p.id)) && !facilitators(ctx).length) problems.push({ kind: 'noFacilitators' });

  const out = groups.map(({ cand, ...g }) => {
    g.memberIds.sort();
    return { ...g, size: g.memberIds.length, seatsLeft: groupMax - g.memberIds.length };
  });

  // 6. Not placed: who, why, and the groups of their own track with a seat they can make (R11)
  const all = [
    ...ctx.existingGroups.map((g) => ({ key: g.id, starts: g.starts, minutes: g.minutes, memberIds: g.memberIds })),
    ...out.map((g) => ({ key: g.key, starts: groups.find((x) => x.key === g.key).cand.starts, minutes: L, memberIds: g.memberIds })),
  ];
  const notPlaced = participants(ctx)
    .filter((p) => !placed.has(p.id) && (p.reason || unassigned.has(p.id)))
    .map((p) => {
      const opts = p.reason ? [] : all.filter((g) => g.memberIds.length < groupMax && freeAll(p, g.starts, g.minutes)).map((g) => g.key);
      // seatAvailable: free for a group whose seats above the target are kept for the Not placed flow (5.4 rule 3)
      return { id: p.id, reason: p.reason ?? (opts.length ? 'seatAvailable' : 'noGroupFits'), options: opts };
    });

  const used = new Set([...ctx.existingGroups.flatMap((g) => g.facilitatorIds), ...out.flatMap((g) => g.facilitatorIds)]);
  const poolFacilitators = facilitators(ctx)
    .map((f) => f.id)
    .filter((id) => !used.has(id));

  return { groups: out, notPlaced, poolFacilitators, problems };
}

// ---------- checks for one group (drag and drop, publish) ----------

// group: { key?, trackId, memberIds, facilitatorIds, schedule } or with slot instead of schedule.
// otherGroups: the other groups on screen (suggested and kept), for facilitator overlaps (I8).
// Returns { ok, size, sizeOk, tooSmall, tooBig, wrongTrack, notFree: [{ id, role, weeks }], noFacilitator,
//   tooManyFacilitators, facilitatorClashes: [{ id, withGroup }], facilitatorOverLimit: [id], everyoneFree }
export function checkGroup(ctx, group, sizes, otherGroups = []) {
  const { groupMin, groupMax } = sizesOf(sizes);
  const sched = group.schedule ?? scheduleFromSlot(group.slot, ctx.groupZone, ctx.sessionMinutes);
  const starts = seriesStarts(sched, ctx.range);
  const minutes = sched.durationMin ?? ctx.sessionMinutes;
  const memberIds = group.memberIds ?? [];
  const facilitatorIds = group.facilitatorIds ?? [];
  const wrongTrack = [];
  const notFree = [];
  for (const id of [...memberIds, ...facilitatorIds]) {
    const p = person(ctx, id);
    if (!p) {
      wrongTrack.push(id);
      continue;
    }
    const weeks =
      p.reason && p.reason !== 'noTimeFits'
        ? starts.map((_, i) => i + 1)
        : starts.map((s, i) => (freeAll(p, [s], minutes) ? 0 : i + 1)).filter(Boolean);
    if (weeks.length) notFree.push({ id, role: p.role, weeks });
  }
  const wrongRole = [
    ...memberIds.filter((id) => person(ctx, id)?.role === 'facilitator'),
    ...facilitatorIds.filter((id) => person(ctx, id)?.role === 'participant'),
  ];
  const facilitatorClashes = [];
  const facilitatorOverLimit = [];
  for (const id of facilitatorIds) {
    const mine = otherGroups.filter(
      (o) => o !== group && (o.key ?? o.id) !== (group.key ?? group.id) && (o.facilitatorIds ?? []).includes(id),
    );
    for (const o of mine) {
      const os = o.schedule ?? scheduleFromSlot(o.slot, ctx.groupZone, ctx.sessionMinutes);
      if (overlaps(starts, minutes, seriesStarts(os, ctx.range), os.durationMin ?? ctx.sessionMinutes))
        facilitatorClashes.push({ id, withGroup: o.key ?? o.id });
    }
    const p = person(ctx, id);
    if (p && mine.length + 1 > p.maxGroups) facilitatorOverLimit.push(id);
  }
  const size = memberIds.length;
  const res = {
    size,
    tooSmall: size < groupMin,
    tooBig: size > groupMax,
    sizeOk: size >= groupMin && size <= groupMax,
    wrongTrack,
    wrongRole,
    notFree,
    everyoneFree: notFree.length === 0,
    noFacilitator: facilitatorIds.length === 0,
    tooManyFacilitators: facilitatorIds.length > 2,
    facilitatorClashes,
    facilitatorOverLimit,
  };
  res.ok =
    res.sizeOk &&
    res.everyoneFree &&
    !wrongTrack.length &&
    !wrongRole.length &&
    !res.noFacilitator &&
    !res.tooManyFacilitators &&
    !facilitatorClashes.length &&
    !facilitatorOverLimit.length;
  return res;
}

// ---------- Not placed and late joiners (R11, E23, E24a) ----------

// The groups of the person's own track with a seat (members < groupMax) the person can come to from week fromWeek
// (1 based) to the end. fitting: free for every remaining session, earliest in the week first. closest: the others
// with a seat, most weeks free first, for the team's "add to the closest group" choice (E24a).
export function notPlacedOptions(ctx, personId, groups, sizes, { fromWeek = 1 } = {}) {
  const { groupMax } = sizesOf(sizes);
  const p = person(ctx, personId);
  if (!p) return { fitting: [], closest: [], reason: 'otherTrack' };
  const rows = groups
    .filter((g) => g.trackId === ctx.trackId && (g.memberIds?.length ?? 0) < groupMax && !(g.memberIds ?? []).includes(personId))
    .map((g) => {
      const sched = g.schedule ?? scheduleFromSlot(g.slot, ctx.groupZone, ctx.sessionMinutes);
      const starts = seriesStarts(sched, ctx.range).slice(Math.max(0, fromWeek - 1));
      const minutes = sched.durationMin ?? ctx.sessionMinutes;
      const weeksFree = p.reason && p.reason !== 'noTimeFits' ? 0 : starts.filter((s) => freeAll(p, [s], minutes)).length;
      return {
        key: g.key ?? g.id,
        slot: slotOfSchedule(sched),
        zone: sched.tz,
        seatsLeft: groupMax - (g.memberIds?.length ?? 0),
        weeksFree,
        weeks: starts.length,
        first: starts[0] ?? Infinity,
      };
    });
  const fitting = rows.filter((r) => r.weeks > 0 && r.weeksFree === r.weeks).sort((a, b) => a.first - b.first || (a.key < b.key ? -1 : 1));
  const closest = rows
    .filter((r) => !(r.weeks > 0 && r.weeksFree === r.weeks))
    .sort((a, b) => b.weeksFree - a.weeksFree || a.first - b.first || (a.key < b.key ? -1 : 1));
  const strip = ({ first, ...r }) => r;
  return { fitting: fitting.map(strip), closest: closest.map(strip), reason: p.reason };
}

// ---------- seats and visitors ----------

// "Has space" always means members < groupMax (5.4 rule 4); visitors never use a seat (R1)
export const seatsLeft = (group, groupMax) => Math.max(0, groupMax - (group.memberIds?.length ?? 0));
export const hasSpace = (group, groupMax) => seatsLeft(group, groupMax) > 0;
// A one-week visitor may join an instance while booked visitors < visitorCap, even when the group is full (R1, G-V2)
export const visitorRoom = (bookedVisitors, visitorCap) =>
  Number.isInteger(bookedVisitors) && Number.isInteger(visitorCap) && bookedVisitors < visitorCap;

// ---------- clock changes (5.2 rule 4) ----------

// Every daylight saving change in [from, to) in any of the zones: [{ zone, at, before, after, direction }] with
// offsets in minutes east of UTC; at is the first instant of the new offset (to the minute). Sorted by time.
export function clockChanges(zones, from, to) {
  const a = toInstant(from);
  const b = toInstant(to);
  const out = [];
  for (const zone of [...new Set(zones)].filter(Boolean).sort()) {
    let prev = offsetMinutes(a, zone);
    for (let t = a + 6 * HOUR; t < b + 6 * HOUR; t += 6 * HOUR) {
      const cur = offsetMinutes(Math.min(t, b), zone);
      if (cur !== prev) {
        let lo = t - 6 * HOUR;
        let hi = Math.min(t, b);
        while (hi - lo > MINUTE) {
          const mid = lo + Math.floor((hi - lo) / MINUTE / 2) * MINUTE;
          if (offsetMinutes(mid, zone) === prev) lo = mid;
          else hi = mid;
        }
        if (hi < b) out.push({ zone, at: hi, before: prev, after: cur, direction: cur > prev ? 'forward' : 'back' });
        prev = cur;
      }
      if (t >= b) break;
    }
  }
  return out.sort((x, y) => x.at - y.at || (x.zone < y.zone ? -1 : 1));
}
