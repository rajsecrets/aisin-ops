// Participant dashboard (task T27): review states for ?mock=1&state=<state> (off on aisafetyindia.org, like every
// account page). Fictional people from the deck; every time is made from the `now` passed in, so a sample never
// carries a calendar date and the tests can fix the clock. The shapes are the ones loadParticipant() returns.
//
// States: before (default), live, open, sent, missed, atrisk, outofreach, confirmed, notplaced, reflection, certified,
//         left, none. Add &zone=Asia/Karachi (or any zone) to see the two clocks of a person outside the group's zone.

export const STATES = Object.freeze(['before', 'live', 'open', 'sent', 'missed', 'atrisk', 'outofreach', 'confirmed', 'notplaced', 'reflection', 'certified', 'left', 'none']);

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const half = (t) => Math.round(t / (30 * MIN)) * 30 * MIN;

const UID = { me: 'u-ananya', fac: 'u-priya', dev: 'u-dev', nikhil: 'u-nikhil', tara: 'u-tara', harsh: 'u-harsh', lina: 'u-lina', om: 'u-om', yash: 'u-yash' };
const PEOPLE = {
  [UID.me]: { name: 'Priya Sharma' }, // one sample me for every member page: the header's person (data.ts MOCK_NAME)
  [UID.fac]: { name: 'Rahul Menon' },
  [UID.dev]: { name: 'Dev Nair' },
  [UID.nikhil]: { name: 'Nikhil Joshi' },
  [UID.tara]: { name: 'Tara Bose' },
  [UID.harsh]: { name: 'Harsh Rao' },
  [UID.lina]: { name: 'Lina Mathew' },
  [UID.om]: { name: 'Om Sethi' },
  [UID.yash]: { name: 'Yash Kulkarni' },
};
const TITLES = ['Why AI safety matters', 'Goals, rewards and what goes wrong', 'Scalable oversight', 'Looking inside models', 'Evaluations and red teaming', 'Your next step'];
const READS = [3, 3, 4, 3, 3, 2];

const curriculum = () =>
  TITLES.map((title, i) => ({
    number: i + 1,
    title,
    readings: Array.from({ length: READS[i] }, (_, k) => ({ title: `Week ${i + 1} reading ${k + 1}`, href: '#', minutes: 12 })),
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
  id: 'grp-a',
  cohortId: 'sample',
  trackId: 'technical',
  name: 'Group A',
  status: 'Running',
  facilitatorUids: [UID.fac],
  memberUids: [UID.me, UID.dev, UID.nikhil, UID.tara, UID.harsh, UID.lina, UID.om, UID.yash],
  capacity: 8,
  schedule: { weekday: 1, startLocal: '19:00', tz: 'Asia/Kolkata', durationMin: 120 },
  calendar: { meetLink: '#meet', slackChannel: 'sample-group-a' },
});

// session k of Group A, given when session `at` (1 to 6) starts
const sessions = (s3, at = 3) =>
  TITLES.map((_, i) => ({ id: `ses-${i + 1}`, groupId: 'grp-a', cohortId: 'sample', number: i + 1, startsAt: s3 + (i + 1 - at) * 7 * DAY, durationMin: 120, status: 'Scheduled', version: 1 }));

function past(list, now) {
  return list.map((s) => (s.startsAt + 8 * HOUR < now ? { ...s, status: 'Held' } : s));
}

/** The loadParticipant() shape for one review state. */
export function sampleInput(state = 'before', { now = Date.now(), zone = 'Asia/Kolkata' } = {}) {
  const st = STATES.includes(state) ? state : 'before';
  const me = { uid: UID.me, name: PEOPLE[UID.me].name };
  if (st === 'none') return { now, zone, me, problems: [] };

  let s3 = half(now + 2 * HOUR);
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
    member: { cohortId: 'sample', uid: UID.me, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId: 'grp-a', tz: zone, availability: ['tue-19:00', 'tue-19:30', 'tue-20:00', 'tue-20:30', 'thu-19:00', 'thu-19:30', 'thu-20:00', 'thu-20:30', 'sat-10:00', 'sat-10:30', 'sat-11:00', 'sat-11:30', 'sat-12:00', 'sat-12:30', 'tue-21:00', 'tue-21:30', 'thu-21:00', 'thu-21:30'], finalMisses: 0 },
    group: group(),
    sessions: past(sessions(s3), now),
    visits: [],
    marks: [
      { number: 1, value: 'Attended', final: true },
      { number: 2, value: 'AttendedElsewhere', final: true, hostGroupName: 'Group B', hostStartsAt: s3 - 7 * DAY + DAY + HOUR },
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

  switch (st) {
    case 'sent':
      return { ...base, sent: ['ses-3'] };
    case 'missed':
      return {
        ...base,
        marks: [...base.marks, { number: 3, value: 'Missed', final: false, makeUpCloseAt: half(now + 2 * DAY + 3 * HOUR) }],
        makeUps: [
          { sessionId: 'ses-b3', groupId: 'grp-b', groupName: 'Group B', startsAt: half(now + 21 * HOUR), facilitatorNames: ['Rahul D.'], seatsLeft: 1 },
          { sessionId: 'ses-c3', groupId: 'grp-c', groupName: 'Group C', startsAt: half(now + 45 * HOUR), facilitatorNames: ['Meera S.', 'Nisha V.'], seatsLeft: 2 },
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
