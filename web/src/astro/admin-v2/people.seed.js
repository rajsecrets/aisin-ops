// Admin People and Sessions (task T30): made-up cohort data, as the stored documents of the cohort system v2.
// One generator feeds three things, so they never drift apart:
//   firebase/scripts/seed-cohort-v2.mjs   writes it into the Firestore EMULATOR for load tests (any number of people)
//   people.mock.js / sessions.mock.js     the ?mock=1 review states (the 42 people of mockups/cohort-admin/DATA.md)
//   people.test.mjs / sessions.test.mjs   the tests of the server handlers
//
//   buildCohortSeed({ cohortId, participants, facilitators, now, homeZone, weeksDone, seed, named, cohortName })
//     -> { docs: [{ path, data }], summary: { participants, facilitators, groups, sessions, answers, marks, events, users } }
//
// Everyone is FICTIONAL: names from a fixed list, emails @example.com, uids start with "seed-". No date is written
// here: the cohort's first week is worked out from "now" in the home zone (weeksDone full weeks are over), so the data
// reads the same on any day. Instants are JavaScript Dates (the Admin SDK stores them as Timestamps).
//
// Shapes: shared/schemas/cohort.js (memberDoc, groupDoc, sessionDoc, eventDoc) and the T23 records answers/{sessionId}_{uid}
// and T24 marks/{cohortId}_{uid}_{k} (firebase/functions/src/cohort/attendance.js, one path for every module). Answers hold no free text.

import { CHECKINS, GROUPS as COHORT_GROUPS } from '../admin-v3/sample.cohort.js';
import { addDaysToDate, atLocalTime, localDate, WEEKDAYS, zonedParts } from '../../../../shared/time.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// mulberry32: a small, well known seeded random (public domain)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Aarav', 'Diya', 'Kabir', 'Meera', 'Arjun', 'Tara', 'Ishaan', 'Anika', 'Reyansh', 'Saanvi', 'Vihaan', 'Kiara', 'Aditi', 'Neel', 'Riya', 'Zoya', 'Yash', 'Pooja', 'Kunal', 'Leela', 'Omar', 'Hira', 'Nikhil', 'Sara', 'Rohit', 'Anya', 'Farhan', 'Gauri', 'Manav', 'Nandini'];
const LAST = ['Shah', 'Reddy', 'Menon', 'Bose', 'Kulkarni', 'Joshi', 'Chatterjee', 'Rao', 'Pillai', 'Das', 'Gupta', 'Varma', 'Iyengar', 'Sen', 'Kapoor', 'Malhotra', 'Naidu', 'Thomas', 'Ahmed', 'Bhat'];
const CITIES = ['Pune', 'Delhi', 'Bengaluru', 'Mumbai', 'Chennai', 'Hyderabad', 'Kolkata', 'Kochi', 'Agartala', 'Jaipur', 'Lucknow', 'Ahmedabad', 'Guwahati', 'Bhopal', 'Lahore', 'London'];

// DATA.md: the sample people every slide uses (fictional). force = what their sessions count as, in order
// (A attended, M missed, E attended in another group), so the review states match slides 37 to 39.
const NAMED_PARTICIPANTS = [
  { name: 'Ananya Krishnan', track: 'technical', group: 'A', city: 'Pune', force: 'AA' },
  { name: 'Rohan Mehta', track: 'governance', group: 'D', city: 'Delhi', force: 'AM' },
  { name: 'Sneha Pillai', track: 'technical', group: 'C', city: 'Kochi', force: 'AA' },
  { name: 'Vikram Iyer', track: 'governance', group: 'E', city: 'Chennai', force: 'MM' },
  { name: 'Fatima Sheikh', track: 'governance', group: 'D', city: 'Hyderabad', force: 'AA' },
  { name: 'Karan Gill', track: 'technical', group: 'B', city: 'Agartala', force: 'AE', slack: false },
  { name: 'Isha Banerjee', track: 'governance', group: 'F', city: 'Kolkata', force: 'MA' },
  { name: 'Dev Nair', track: 'technical', group: 'A', city: 'Pune', force: 'AA' },
];
const NAMED_FACILITATORS = [
  { name: 'Priya Sharma', track: 'technical', leads: ['A', 'C'], city: 'Bengaluru' },
  { name: 'Rahul Desai', track: 'technical', leads: ['B'], city: 'Mumbai' },
  { name: 'Nisha Verma', track: 'technical', co: ['C'], city: 'Delhi' },
  { name: 'Omar Farooq', track: 'technical', pool: true, city: 'Hyderabad' },
  { name: 'Sana Khan', track: 'governance', leads: ['D'], city: 'Delhi' },
  { name: 'Dhruv Patel', track: 'governance', leads: ['E'], city: 'Ahmedabad' },
  { name: 'Leela Rao', track: 'governance', leads: ['F'], city: 'Chennai' },
];

// DATA.md group times (weekday 0 = Monday, local start): the one sample week (admin-v3/sample.cohort.js), then a cycle
// for any further group
const TIMES = Object.fromEntries(COHORT_GROUPS.map((g) => [g.letter, [g.weekday, g.start]]));
const CYCLE = [
  [0, '19:00'],
  [1, '18:30'],
  [2, '19:00'],
  [3, '20:00'],
  [4, '19:00'],
  [5, '11:00'],
  [6, '17:00'],
  [6, '10:00'],
];

const TRACKS = [
  { id: 'technical', name: 'Technical AI Safety', share: 24 / 42, target: 8, capacity: 8 },
  { id: 'governance', name: 'AI Governance', share: 18 / 42, target: 6, capacity: 7 },
];

const letterOf = (i) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
const pad = (n, w = 4) => String(n).padStart(w, '0');

function mondayOf(instant, zone) {
  const back = WEEKDAYS.indexOf(zonedParts(instant, zone).weekday);
  return atLocalTime(addDaysToDate(localDate(instant, zone), -back), '00:00', zone);
}

function meetCode(r) {
  const s = (n) => Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(r() * 26))).join('');
  return `https://meet.google.com/${s(3)}-${s(4)}-${s(3)}`;
}

export function buildCohortSeed({
  cohortId = 'seed-cohort',
  cohortName = 'Load test cohort',
  cohortNumber = 99,
  participants = 42,
  facilitators = 7,
  now = Date.now(),
  homeZone,
  weeksDone = 2,
  seed = 1,
  named = true,
  sessionCount = 6,
  windowHours = 6,
  maxMissed = 1,
} = {}) {
  if (!homeZone) throw new TypeError('buildCohortSeed: homeZone is required (the org setting, never guessed)');
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(cohortId)) throw new RangeError('buildCohortSeed: bad cohort id');
  if (!Number.isInteger(participants) || participants < 0 || participants > 100000) throw new RangeError('participants: 0 to 100000');
  if (!Number.isInteger(facilitators) || facilitators < 0) throw new RangeError('facilitators: 0 or more');
  const r = rng(seed);
  const docs = [];
  const put = (path, data) => docs.push({ path, data });
  const at = (ms) => new Date(ms);
  const first = mondayOf(now, homeZone) - weeksDone * 7 * DAY;
  // keep the wall clock in the home zone across a clock change: step dates, not milliseconds
  const firstDate = localDate(first, homeZone);
  const firstWeekStart = atLocalTime(firstDate, '00:00', homeZone);
  const weekStart = (k) => atLocalTime(addDaysToDate(firstDate, 7 * (k - 1)), '00:00', homeZone);
  const created = firstWeekStart - 10 * DAY;
  const summary = { participants: 0, facilitators: 0, groups: 0, sessions: 0, answers: 0, marks: 0, events: 0, users: 0 };
  let ev = 0;
  const event = (e) => {
    ev += 1;
    summary.events += 1;
    const doc = { cohortId, ...e, at: at(e.at) };
    if (doc.actorUid === 'system') doc.actorRole = 'system';
    for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
    put(`events/${cohortId}-ev${pad(ev, 7)}`, doc);
  };
  const uidOf = (kind, i) => `seed-${cohortId}-${kind}${pad(i)}`;
  // the surname steps by 7 through the list (7 and 20 share no factor), so neighbours never share one; the first name, and
  // so the face (drawn from the uid, never the name), stays the person's own (audit 25 Nov U43: 16 of 25 were Shah)
  const nameAt = (i) => `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length]}`;

  put(`cohorts/${cohortId}`, {
    name: cohortName,
    number: cohortNumber,
    status: 'Running',
    system: 'v2',
    tracks: [
      { id: 'technical', name: 'Technical AI Safety' },
      { id: 'governance', name: 'AI Governance', overrides: { groupMin: 6, groupTarget: 6, groupMax: 7 } },
    ],
    sessionCount,
    sessionLengthMin: 120,
    firstWeekStart: at(firstWeekStart),
    settings: { windows: { 'feedback.windowHours': windowHours }, automations: {} },
    testMode: true,
    seeded: true,
    createdAt: at(created),
    updatedAt: at(created),
  });

  // ---------- people per track ----------
  const namedP = named ? NAMED_PARTICIPANTS.slice(0, participants) : [];
  const techCount = Math.round(participants * TRACKS[0].share);
  const perTrack = { technical: [], governance: [] };
  let pi = 0;
  for (const p of namedP) perTrack[p.track].push({ ...p, i: ++pi });
  let filler = 0;
  while (perTrack.technical.length + perTrack.governance.length < participants) {
    const track = perTrack.technical.length < techCount ? 'technical' : 'governance';
    perTrack[track].push({ name: nameAt(filler), city: CITIES[filler % CITIES.length], track, i: ++pi });
    filler += 1;
  }

  // ---------- groups ----------
  const groups = [];
  let gi = 0;
  for (const t of TRACKS) {
    const list = perTrack[t.id];
    const n = list.length ? Math.ceil(list.length / t.target) : 0;
    const mine = [];
    for (let j = 0; j < n; j++) {
      const letter = letterOf(gi);
      const [weekday, startLocal] = TIMES[letter] || CYCLE[gi % CYCLE.length];
      const g = { id: `${cohortId}-g${pad(gi + 1, 3)}`, letter, track: t, weekday, startLocal, members: [], facilitators: [], co: [] };
      groups.push(g);
      mine.push(g);
      gi += 1;
    }
    // named people go to their group; the rest fill the groups in turn, never past the target
    const byLetter = Object.fromEntries(mine.map((g) => [g.letter, g]));
    let k = 0;
    for (const p of list) {
      if (p.group && byLetter[p.group] && byLetter[p.group].members.length < t.capacity) {
        byLetter[p.group].members.push(p);
        continue;
      }
      // about 2 in 100 are not placed (no block fitted a group)
      if (!p.group && r() < 0.02) {
        p.notPlaced = true;
        continue;
      }
      let tries = 0;
      while (mine.length && mine[k % mine.length].members.length >= t.target && tries < mine.length) {
        k += 1;
        tries += 1;
      }
      if (!mine.length || tries >= mine.length) {
        p.notPlaced = true;
        continue;
      }
      mine[k % mine.length].members.push(p);
      k += 1;
    }
  }

  // ---------- facilitators ----------
  const facs = [];
  const namedF = named ? NAMED_FACILITATORS.slice(0, facilitators) : [];
  for (const f of namedF) facs.push({ ...f });
  for (let j = facs.length; j < facilitators; j++) {
    const t = TRACKS[j % 2].id;
    facs.push({ name: nameAt(500 + j), city: CITIES[(j * 7) % CITIES.length], track: t });
  }
  facs.forEach((f, j) => {
    f.uid = uidOf('f', j + 1);
  });
  for (const t of TRACKS) {
    const gs = groups.filter((g) => g.track.id === t.id);
    const fs = facs.filter((f) => f.track === t.id);
    const letter = Object.fromEntries(gs.map((g) => [g.letter, g]));
    for (const f of fs) {
      for (const l of f.leads || []) if (letter[l]) letter[l].facilitators.push(f);
      for (const l of f.co || []) if (letter[l]) letter[l].co.push(f);
    }
    const free = fs.filter((f) => !f.leads && !f.co && !f.pool);
    let fi = 0;
    for (const g of gs) {
      if (g.facilitators.length) continue;
      if (!free.length) {
        const any = fs.filter((f) => !f.pool);
        if (any.length) g.facilitators.push(any[fi++ % any.length]);
        continue;
      }
      g.facilitators.push(free[fi++ % free.length]);
    }
    // a facilitator left over in a track with every group led is in the substitute pool
    for (const f of fs) if (!gs.some((g) => g.facilitators.includes(f) || g.co.includes(f))) f.pool = true;
  }

  // ---------- users ----------
  const user = (uid, name, city, i) => {
    summary.users += 1;
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}.${i}@example.com`;
    put(`users/${uid}`, { name, email, city, createdAt: at(created), updatedAt: at(created) });
  };

  // ---------- groups, sessions, members, answers, marks ----------
  const sessionStart = (g, k) => atLocalTime(addDaysToDate(localDate(weekStart(k), homeZone), g.weekday), g.startLocal, homeZone);
  const reliability = (p) => (p.force ? 1 : r() < 0.12 ? 0.45 : 0.8 + r() * 0.19);

  for (const g of groups) {
    const leaders = [...g.facilitators, ...g.co].slice(0, 2);
    summary.groups += 1;
    put(`groups/${g.id}`, {
      cohortId,
      trackId: g.track.id,
      name: `Group ${g.letter}`,
      status: weeksDone > 0 ? 'Running' : 'Published',
      facilitatorUids: leaders.map((f) => f.uid),
      memberUids: g.members.map((p) => uidOf('p', p.i)),
      capacity: g.track.capacity,
      visitorCap: 2,
      schedule: { weekday: g.weekday, startLocal: g.startLocal, tz: homeZone, durationMin: 120 },
      calendar: { meetLink: meetCode(r), cohost: g.letter === 'D' ? 'pending' : 'added' },
      createdAt: at(created + 3 * DAY),
      updatedAt: at(created + 3 * DAY),
    });
    g.sessions = [];
    for (let k = 1; k <= sessionCount; k++) {
      // the DATA.md sample week (named): Group A held, Group D waiting for its check-in, Group E moved a day on
      const thisWeek = named && k === weeksDone + 1;
      const planned = sessionStart(g, k);
      const moved = thisWeek && g.letter === 'E' && now < planned;
      const start = moved ? planned + DAY : planned;
      const end = start + 120 * MIN;
      const close = start + windowHours * HOUR;
      let status = 'Scheduled';
      let checkIn;
      if (now >= close) status = now < close + DAY && r() < 0.2 ? 'Unconfirmed' : 'Held';
      else if (now >= end) status = thisWeek && g.letter === 'A' ? 'Held' : thisWeek && g.letter === 'D' ? 'Ended' : r() < 0.5 ? 'Held' : 'Ended';
      else if (now >= start) status = 'Live';
      // the sample's past classes with no check-in yet (sample.cohort.js CHECKINS): Classes says what Today says
      const told = named ? CHECKINS[g.letter]?.[k] : null;
      if (told && now >= close) status = told;
      if (status === 'Held') checkIn = { result: 'Held', by: leaders[0]?.uid || 'system', at: at(end + 20 * MIN) };
      const id = `${g.id}-s${k}`;
      const doc = {
        cohortId,
        groupId: g.id,
        trackId: g.track.id,
        number: k,
        startsAt: at(start),
        durationMin: 120,
        status,
        version: moved ? 2 : 1,
        checkInDeadlineAt: at(close + DAY),
        createdAt: at(created + 3 * DAY),
        updatedAt: at(Math.min(now, Math.max(created + 3 * DAY, end))),
      };
      if (checkIn) doc.checkIn = checkIn;
      if (moved) doc.movedFrom = at(planned);
      put(`sessions/${id}`, doc);
      summary.sessions += 1;
      g.sessions.push({ id, k, start, end, close, status, weekEnd: weekStart(k + 1) });
    }
  }

  const memberEvents = (uid, objectRef, steps) => {
    for (const s of steps) event({ cohortId, objectRef, ...s, actorUid: s.actorUid || 'system' });
  };

  for (const g of groups) {
    for (const p of g.members) p.group = g;
  }
  for (const t of TRACKS) {
    for (const p of perTrack[t.id]) {
      const uid = uidOf('p', p.i);
      const g = p.notPlaced ? null : p.group && typeof p.group === 'object' ? p.group : null;
      user(uid, p.name, p.city, p.i);
      summary.participants += 1;
      const rel = reliability(p);
      let finalMisses = 0;
      let started = false;
      const confirmedAt = created + (1 + r() * 3) * DAY;
      const memberRef = `members/${cohortId}_${uid}`;
      if (g) {
        g.sessions.forEach((s, idx) => {
          if (now < s.start) return;
          started = true;          const f = p.force ? p.force[idx] : null;
          const elsewhere = f === 'E';
          const attends = f ? f !== 'M' : r() < rel;
          const markPath = `marks/${cohortId}_${uid}_${s.k}`;
          if (attends && !elsewhere) {
            // most forms come in at the end of the call or soon after, a few late in the night
            const sentAt = Math.min(s.end - 10 * MIN + r() ** 3 * (s.close - s.end), s.close - MIN);
            if (sentAt <= now) {
              summary.answers += 1;
              put(`answers/${s.id}_${uid}`, { cohortId, sessionId: s.id, groupId: g.id, trackId: t.id, number: s.k, uid, asVisitor: false, credit: s.status !== 'NotHeld', void: false, formVersion: 1, values: {}, hasPrivate: false, receivedAt: Math.round(sentAt), edits: 0 });
              summary.marks += 1;
              put(markPath, { cohortId, uid, number: s.k, value: 'Attended', final: now >= s.weekEnd, source: 'form', sessionId: s.id, answerId: `${s.id}_${uid}`, version: 1, at: at(Math.round(sentAt)) });
            }
          } else if (elsewhere && now >= s.close) {
            summary.marks += 1;
            put(markPath, { cohortId, uid, number: s.k, value: 'AttendedElsewhere', final: now >= s.weekEnd, source: 'form', version: 1, at: at(s.close - HOUR) });
          } else if (!attends && now >= s.close && s.status === 'Held') {
            const final = now >= s.weekEnd;
            summary.marks += 1;
            put(markPath, { cohortId, uid, number: s.k, value: 'Missed', final, source: 'rule', sessionId: s.id, version: 1, at: at(s.close) });
            memberEvents(uid, markPath, [{ type: 'attendance.mark', after: { value: 'Missed', number: s.k }, reason: 'no feedback in the window', at: s.close }]);
            memberEvents(uid, memberRef, [{ type: 'email.sent', after: { template: 'missedSession', number: s.k }, at: s.close + MIN }]);
            if (final) finalMisses += 1;
          }
        });
      }
      let status = 'Confirmed';
      if (p.notPlaced) status = 'NotPlaced';
      else if (g) status = !started ? 'Placed' : finalMisses > maxMissed ? 'OutOfReach' : finalMisses === maxMissed && maxMissed > 0 ? 'AtRisk' : 'OnTrack';
      const slack = p.slack === false ? null : r() < 0.95 ? at(confirmedAt + DAY) : null;
      put(memberRef, {
        cohortId,
        uid,
        role: 'participant',
        trackId: t.id,
        status,
        groupId: g ? g.id : null,
        onboarding: { confirmed: at(confirmedAt), freeHours: at(confirmedAt), slack, calendar: g ? at(created + 3 * DAY) : null },
        tz: p.city === 'London' ? 'Europe/London' : p.city === 'Lahore' ? 'Asia/Karachi' : homeZone,
        availability: [`${WEEKDAYS[g ? g.weekday : 1]}-${g ? g.startLocal : '19:00'}`],
        createdAt: at(confirmedAt),
        updatedAt: at(Math.min(now, confirmedAt + 20 * DAY)),
      });
      memberEvents(uid, memberRef, [
        { type: 'member.statusChanged', before: null, after: { status: 'Confirmed' }, reason: 'free hours sent', actorUid: uid, actorRole: 'participant', at: confirmedAt },
        { type: 'email.sent', after: { template: 'confirmed' }, at: confirmedAt + MIN },
      ]);
      if (g) memberEvents(uid, memberRef, [{ type: 'member.statusChanged', before: { status: 'Confirmed' }, after: { status: 'Placed' }, reason: 'groups published', at: created + 3 * DAY }]);
      if (['AtRisk', 'OutOfReach'].includes(status)) {
        memberEvents(uid, memberRef, [{ type: 'member.statusChanged', before: { status: 'OnTrack' }, after: { status }, reason: 'a missed session became final', at: Math.min(now, firstWeekStart + 7 * DAY * weeksDone) }]);
      }
    }
  }

  facs.forEach((f, j) => {
    user(f.uid, f.name, f.city, 900 + j);
    summary.facilitators += 1;
    const led = groups.filter((g) => g.facilitators.includes(f) || g.co.includes(f));
    const status = f.pool ? 'Pool' : weeksDone > 0 ? 'Active' : 'Assigned';
    put(`members/${cohortId}_${f.uid}`, {
      cohortId,
      uid: f.uid,
      role: 'facilitator',
      trackId: f.track,
      status,
      groupId: led[0]?.id || null,
      onboarding: { confirmed: at(created), freeHours: at(created), slack: at(created + DAY), calendar: led.length ? at(created + 3 * DAY) : null },
      tz: homeZone,
      availability: led.map((g) => `${WEEKDAYS[g.weekday]}-${g.startLocal}`).filter((v, i, a) => a.indexOf(v) === i),
      createdAt: at(created),
      updatedAt: at(created + 3 * DAY),
    });
  });

  return { docs, summary, firstWeekStart };
}

export const _test = { rng, mondayOf, NAMED_PARTICIPANTS, NAMED_FACILITATORS };
