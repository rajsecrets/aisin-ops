// The new Admin (v3), Times and groups: the sample for a RUNNING cohort (?mock=1, review mode only). Admin v2's sample
// (admin-v2/groups.mock.js mockData) is a cohort that has not started: five suggested groups (A to E), 32 people placed,
// 10 waiting, "Publish groups" still to press. That is the right sample for Cohort 3, which is still being set up. Cohort 2
// is running (sample.story.js): its 42 participants are placed in six published groups, A to F, the groups Today lists
// and the People page puts each person in. This turns the first sample into the second, so one page never says
// "Groups, done" in the sidebar and "Suggested" in the list.
import { buildCohortSeed } from '../admin-v2/people.seed.js';
import { COHORT2 } from './sample.story.js';
import { registerSampleSeeds } from './sample.cast.js';
import { CLASS_MINUTES, FIRST_WEEK, HOME_ZONE, classStart, groupOf } from './sample.cohort.js';
import { atLocalTime, zonedParts } from '../../../../shared/time.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * The sample as the running cohort has it: every participant placed, six groups, all published, and the deadlines to confirm
 * and to publish already past. (The first week stays where the sample put it: each person's free hours, and so who misses which
 * class, are worked out from it.) Pure: it returns a new object and leaves the one it was given alone.
 */
export function runningGroups(data) {
  const d = clone(data);
  const placed = new Set(d.groups.flatMap((g) => g.memberUids));
  const waiting = (track) => d.people.filter((p) => p.role === 'participant' && p.trackId === track && !placed.has(p.uid)).map((p) => p.uid);
  // the people the suggestion left waiting join a group of their track that has a free place, or make the sixth group. In a
  // running cohort each of them has settled on that group's hours, so each takes the free hours of the group's first member
  // (otherwise the page would mark ten people as missing every class)
  const settle = (uid, hostUid) => {
    const host = d.people.find((p) => p.uid === hostUid);
    const me = d.people.find((p) => p.uid === uid);
    if (host && me) Object.assign(me, { availability: host.availability, tz: host.tz });
  };
  const join = (g, uid) => {
    settle(uid, g.memberUids[0]);
    g.memberUids.push(uid);
  };
  for (const track of ['tech', 'gov']) {
    const left = waiting(track);
    const groups = d.groups.filter((x) => x.trackId === track);
    for (const g of groups) while (left.length && g.memberUids.length < g.capacity) join(g, left.shift());
    if (left.length) {
      const last = groups[groups.length - 1];
      const used = new Set(d.groups.flatMap((g) => g.facilitatorUids));
      const fac = d.people.find((p) => p.role === 'facilitator' && p.trackId === track && !used.has(p.uid));
      const g = { ...clone(last), id: `g-${track}-${d.groups.length + 1}`, facilitatorUids: fac ? [fac.uid] : [], memberUids: [] };
      d.groups.push(g);
      settle(left[0], last.memberUids[0]);
      g.memberUids.push(left.shift());
      while (left.length) join(g, left.shift());
    }
  }
  // names run A, B, C... across the cohort in order, and every group is published
  d.groups.forEach((g, i) => {
    g.name = `Group ${COHORT2.groupNames[i] || String.fromCharCode(65 + i)}`;
    g.status = 'Published';
  });
  d.anchors = { ...d.anchors, confirmDeadlineAt: d.anchors.firstWeekStart - 14 * 86400000, publishAt: d.anchors.firstWeekStart - 7 * 86400000 };
  return sameCast(d);
}

// The People sample's Cohort 2 (admin-v2/people.mock.js builds it with these words): the same people, ids and groups, so a
// name on Groups opens that very person on People (audit 25 Nov, sample mode only).
export const PEOPLE_SEED = Object.freeze({ cohortId: 'mock-cohort-2', cohortName: 'Cohort 2', cohortNumber: 2, homeZone: 'Asia/Kolkata', participants: 42, facilitators: 7 });
const TRACK = { technical: 'tech', governance: 'gov' };

/**
 * The running board with the People sample's cast: each group A to F holds the People sample's members and facilitators of
 * that group (ids and names), and everyone keeps the free hours of the group they sit in, so nobody misses a class by
 * accident. Someone People shows as not placed is waiting here too. Pure: returns a new object.
 */
export function sameCast(data, { now = Date.now() } = {}) {
  const d = clone(data);
  const seed = buildCohortSeed({ ...PEOPLE_SEED, now });
  const docs = (kind) => seed.docs.filter((x) => x.path.startsWith(`${kind}/`)).map((x) => x.data);
  const names = new Map(seed.docs.filter((x) => x.path.startsWith('users/')).map((x) => [x.path.slice(6), x.data.name]));
  const members = docs('members');
  const old = new Map(d.people.map((p) => [p.uid, p]));
  const people = new Map();
  const hours = (p) => (p ? { tz: p.tz, availability: clone(p.availability) } : {});
  const add = (uid, role, trackId, from, extra = {}) => {
    if (!people.has(uid)) people.set(uid, { uid, name: names.get(uid) || uid, role, trackId, status: 'Confirmed', ...hours(from), ...extra });
  };
  const groups = [];
  for (const sg of docs('groups')) {
    const g = d.groups.find((x) => x.name === sg.name);
    if (!g) continue;
    const host = old.get(g.memberUids[0]);
    const fac = old.get(g.facilitatorUids[0]) || host;
    const trackId = TRACK[sg.trackId] || g.trackId;
    for (const uid of sg.memberUids) add(uid, 'participant', trackId, host);
    for (const uid of sg.facilitatorUids) add(uid, 'facilitator', trackId, fac, { maxGroups: 2 });
    groups.push({ ...g, trackId, memberUids: [...sg.memberUids], facilitatorUids: [...sg.facilitatorUids], capacity: Math.max(g.capacity, sg.memberUids.length) });
  }
  // the rest of the cast: not placed participants and facilitators who lead no group, with their track's first hours
  for (const m of members) {
    const trackId = TRACK[m.trackId] || m.trackId;
    const host = old.get(groups.find((g) => g.trackId === trackId)?.memberUids[0]) || old.get(d.people.find((p) => p.trackId === trackId)?.uid);
    add(m.uid, m.role === 'facilitator' ? 'facilitator' : 'participant', trackId, host || [...old.values()][0], m.role === 'facilitator' ? { maxGroups: 2 } : {});
  }
  d.people = [...people.values()];
  d.groups = groups;
  registerSampleSeeds(d.people.map((p) => [p.uid, p.name])); // faces that fit the names (sample.cast.js)
  return sameWeek(d);
}

/**
 * The one sample week (sample.cohort.js): each group meets on the day and at the time Today and Calendar show, from the
 * week of Mon 16 Nov, and everyone in a group is free at their group's class time (in their own zone), so the page marks
 * nobody as missing a class by accident. Pure: returns a new object.
 */
export function sameWeek(data) {
  const d = clone(data);
  const by = new Map(d.people.map((p) => [p.uid, p]));
  const pad = (n) => String(n).padStart(2, '0');
  for (const g of d.groups) {
    const s = groupOf(String(g.name || '').replace(/^Group /, ''));
    if (!s) continue;
    g.schedule = { weekday: s.weekday, startLocal: s.start, tz: HOME_ZONE, durationMin: CLASS_MINUTES };
    const start = classStart(s.letter, 1, { planned: true });
    for (const uid of [...g.memberUids, ...g.facilitatorUids]) {
      const p = by.get(uid);
      if (!p) continue;
      const slots = new Set(p.availability || []);
      for (let m = 0; m < CLASS_MINUTES; m += 30) {
        const t = zonedParts(start + m * 60000, p.tz || HOME_ZONE);
        slots.add(`${t.weekday}-${pad(t.hour)}:${pad(t.minute - (t.minute % 30))}`);
      }
      p.availability = [...slots];
    }
  }
  if (d.anchors) {
      // the confirm and publish deadlines a running cohort has passed: two weeks and one week before class 1
    const first = atLocalTime(FIRST_WEEK, '00:00', HOME_ZONE);
    d.anchors = { ...d.anchors, firstWeekStart: first, confirmDeadlineAt: first - 14 * 86400000, publishAt: first - 7 * 86400000 };
  }
  return d;
}
