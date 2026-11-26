// Participant dashboard (task T27): review states for ?mock=1&state=<state> (off on aisafetyindia.org, like every
// account page). Fictional people from the deck; every time is made from the `now` passed in, so a sample never
// carries a calendar date and the tests can fix the clock. The shapes are the ones loadParticipant() returns.
// The page's clock is the one sample day of the Admin (admin-v3/sample.today.js, Tue 1 Dec), and the course is the one
// sample week (admin-v3/sample.cohort.js): the person is in Group B, Wednesday 8:00 pm with Rahul Desai, and each class
// number has the one name the Library, Docs and the Admin use.
//
// States: before (default), live, open, sent, missed, atrisk, outofreach, confirmed, notplaced, reflection, certified,
//         left, none. Add &zone=Asia/Karachi (or any zone) to see the two clocks of a person outside the group's zone.

import { CLASSES, classStart, facilitatorsOf, groupOf } from '../admin-v3/sample.cohort.js';
import { SAMPLE_NOW, installSampleClock } from '../admin-v3/sample.today.js';
import { registerSampleSeeds } from '../admin-v3/sample.cast.js';
import { sampleClassRows } from './cohort-participant.group.js';

export const STATES = Object.freeze(['before', 'live', 'open', 'sent', 'missed', 'atrisk', 'outofreach', 'confirmed', 'notplaced', 'reflection', 'certified', 'left', 'none']);

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const half = (t) => Math.round(t / (30 * MIN)) * 30 * MIN;

const UID = { me: 'u-pooja', fac: 'u-priya', dev: 'u-dev', nikhil: 'u-nikhil', tara: 'u-tara', harsh: 'u-harsh', lina: 'u-lina', om: 'u-om', yash: 'u-yash' };
const PEOPLE = {
  [UID.me]: { name: 'Pooja Bhat' }, // one sample me for every member page: the header's person (data.ts MOCK_NAME), a Group B participant in the Admin's sample, never a facilitator
  // the email shows the Message button on Me; the live callable sends no facilitator contact yet (a new field, M30 plan)
  [UID.fac]: { name: facilitatorsOf('B')[0].name, email: 'rahul.desai@example.org' },
  [UID.dev]: { name: 'Dev Nair' },
  [UID.nikhil]: { name: 'Nikhil Joshi' },
  [UID.tara]: { name: 'Tara Bose' },
  [UID.harsh]: { name: 'Harsh Rao' },
  [UID.lina]: { name: 'Lina Mathew' },
  [UID.om]: { name: 'Om Sethi' },
  [UID.yash]: { name: 'Yash Kulkarni' },
};
registerSampleSeeds(Object.entries(PEOPLE).map(([uid, p]) => [uid, p.name])); // faces that fit the names (sample.cast.js)
const TITLES = CLASSES.technical;
const GROUP = groupOf('B');
const READS = [3, 3, 4, 3, 3, 2];
// Class 3's readings by name, as Today shows them (mockups/m30-member-portal, the sample week's class)
const NAMED = { 3: ['Red teaming language models', 'Evaluating dangerous capabilities', 'Model organisms of misalignment', 'Spotting trouble inside the activations'] };

const curriculum = () =>
  TITLES.map((title, i) => ({
    number: i + 1,
    title,
    readings: Array.from({ length: READS[i] }, (_, k) => ({ title: NAMED[i + 1]?.[k] || `Week ${i + 1} reading ${k + 1}`, href: '#', minutes: 12 })),
  }));

const cohort = () => ({
  id: 'sample',
  name: 'Sample cohort',
  system: 'v2',
  tracks: [{ id: 'technical', name: 'Technical AI Safety' }],
  sessionCount: 6,
  sessionLengthMin: 120,
});

const group = () => ({
  id: 'grp-b',
  cohortId: 'sample',
  trackId: 'technical',
  name: GROUP.name,
  status: 'Running',
  facilitatorUids: [UID.fac],
  memberUids: [UID.me, UID.dev, UID.nikhil, UID.tara, UID.harsh, UID.lina, UID.om, UID.yash],
  capacity: 8,
  schedule: { weekday: GROUP.weekday, startLocal: GROUP.start, tz: 'Asia/Kolkata', durationMin: 120 },
  calendar: { meetLink: '#meet', slackChannel: 'sample-group-b' },
});

// class k of Group B, given when class `at` (1 to 6) starts
const sessions = (s3, at = 3) =>
  TITLES.map((_, i) => ({ id: `ses-${i + 1}`, groupId: 'grp-b', cohortId: 'sample', number: i + 1, startsAt: s3 + (i + 1 - at) * 7 * DAY, durationMin: 120, status: 'Scheduled', version: 1 }));

function past(list, now) {
  return list.map((s) => (s.startsAt + 8 * HOUR < now ? { ...s, status: 'Held' } : s));
}

/** The loadParticipant() shape for one review state. */
export function sampleInput(state = 'before', { now, zone = 'Asia/Kolkata' } = {}) {
  // the browser's clock starts at the Admin's sample day (this runs only in review mode, ?mock=1)
  if (now == null) {
    installSampleClock(typeof window === 'object' ? window : null, '?mock=1', true);
    now = SAMPLE_NOW; // the fixed sample moment, so a class time never moves with the clock between loads (U85)
  }
  const st = STATES.includes(state) ? state : 'before';
  const me = { uid: UID.me, name: PEOPLE[UID.me].name };
  if (st === 'none') return { now, zone, me, problems: [] };

  // before: Group B's class 3 of the sample week when it is still to come in the next week, else two hours from now
  const b3 = classStart(GROUP.letter, 3);
  let s3 = b3 > now && b3 - now < 7 * DAY ? b3 : half(now + 2 * HOUR);
  if (st === 'live') s3 = half(now - 30 * MIN);
  if (st === 'open' || st === 'sent') s3 = half(now - 2 * HOUR - 40 * MIN);
  if (st === 'missed') s3 = half(now - 14 * HOUR);
  if (st === 'atrisk' || st === 'outofreach') s3 = half(now + 2 * DAY);
  if (st === 'reflection' || st === 'certified') s3 = half(now - 24 * DAY);

  const base = {
    now,
    zone,
    me,
    cohort: cohort(),
    member: { cohortId: 'sample', uid: UID.me, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId: 'grp-b', tz: zone, availability: ['wed-20:00', 'wed-20:30', 'wed-21:00', 'wed-21:30', 'tue-19:00', 'tue-19:30', 'tue-20:00', 'tue-20:30', 'thu-19:00', 'thu-19:30', 'thu-20:00', 'thu-20:30', 'sat-10:00', 'sat-10:30', 'sat-11:00', 'sat-11:30', 'sat-12:00', 'sat-12:30', 'tue-21:00', 'tue-21:30', 'thu-21:00', 'thu-21:30'], finalMisses: 0 },
    group: group(),
    sessions: past(sessions(s3), now),
    visits: [],
    marks: [
      { number: 1, value: 'Attended', final: true },
      { number: 2, value: 'AttendedElsewhere', final: true, hostGroupName: 'Group A', hostStartsAt: s3 - 8 * DAY - HOUR },
    ],
    sent: [],
    people: PEOPLE,
    curriculum: curriculum(),
    docs: Object.fromEntries(TITLES.map((_, i) => [i + 1, '#doc'])),
    makeUps: [],
    requests: [],
    reflection: null,
    certificate: null,
    links: { slack: '#slack' },
    problems: [],
  };
  // this week's rows in the class doc (Group A): five of eight written, newest first
  base.classRows = sampleClassRows(base.sessions, 'grp-b', now);

  switch (st) {
    case 'sent':
      return { ...base, sent: ['ses-3'] };
    case 'missed':
      return {
        ...base,
        marks: [...base.marks, { number: 3, value: 'Missed', final: false, makeUpCloseAt: half(now + 2 * DAY + 3 * HOUR) }],
        makeUps: [
          { sessionId: 'ses-a3', groupId: 'grp-a', groupName: 'Group A', startsAt: half(now + 21 * HOUR), facilitatorNames: ['Priya S.'], seatsLeft: 1 },
          { sessionId: 'ses-c3', groupId: 'grp-c', groupName: 'Group C', startsAt: half(now + 45 * HOUR), facilitatorNames: ['Priya S.', 'Nisha V.'], seatsLeft: 2 },
        ],
      };
    case 'atrisk':
      return {
        ...base,
        member: { ...base.member, status: 'AtRisk', finalMisses: 1 },
        marks: [base.marks[0], { number: 2, value: 'Missed', final: true }],
        requests: [{ id: 'req-1', kind: 'switchGroup', status: 'WaitingForTeam', createdAt: now - DAY }],
      };
    case 'outofreach':
      return {
        ...base,
        member: { ...base.member, status: 'OutOfReach', finalMisses: 2 },
        marks: [
          { number: 1, value: 'Missed', final: true },
          { number: 2, value: 'Missed', final: true },
        ],
      };
    case 'confirmed':
      return { ...base, member: { ...base.member, status: 'Confirmed', groupId: null }, group: null, sessions: [], marks: [], publishAt: half(now + 3 * DAY) };
    case 'notplaced':
      return { ...base, member: { ...base.member, status: 'NotPlaced', groupId: null }, group: null, sessions: [], marks: [], pickBy: half(now + 2 * DAY) };
    case 'reflection':
    case 'certified': {
      const marks = [1, 2, 3, 4, 6].map((n) => ({ number: n, value: 'Attended', final: true }));
      marks.splice(4, 0, { number: 5, value: 'Missed', final: true });
      return {
        ...base,
        member: { ...base.member, status: st === 'reflection' ? 'Eligible' : 'Certified', finalMisses: 1 },
        marks,
        reflection: st === 'reflection' ? { href: '#reflection', closesAt: half(now + 10 * DAY) } : null,
        certificate: st === 'certified' ? { href: '#certificate', number: 'AISIN-SAMPLE-0001' } : null,
      };
    }
    case 'left':
      return { ...base, member: { ...base.member, status: 'Withdrew' } };
    default:
      return base;
  }
}
