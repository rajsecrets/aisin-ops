// Admin Today (task T08): the ?mock=1 sample, built from mockups/cohort-admin/DATA.md (the one set of facts for every
// slide): "today" is Tue 1 Dec 2026, 9:40 pm IST, Cohort 2 week 3 of 6, Cohort 3 applications open (64 in).
// Fictional people only. These are fixture records (what Firestore would hold), so they carry instants and ids; the
// page code itself never does. Nothing here is sent anywhere.
//
//   mockInput({ as: 'admin' | 'operator', zone: 'home' | 'london' (the ?tz= review state), state: 'full' | 'empty' | 'calm' | 'system' })

import { registerSampleSeeds } from '../admin-v3/sample.cast.js';
import { CHECKINS, GROUPS as COHORT_GROUPS, classStart } from '../admin-v3/sample.cohort.js';

const C2 = 'cohort-2';
const C3 = 'cohort-3';
const C1 = 'cohort-1';
const HOME = 'Asia/Kolkata';

const people = {
  'mock-owner': { name: 'Kavya Rao' },
  'mock-operator': { name: 'Tara Menon' },
  priya: { name: 'Priya Sharma' },
  rahul: { name: 'Rahul Desai', phone: 'on file' },
  nisha: { name: 'Nisha Verma' },
  sana: { name: 'Sana Khan', phone: 'on file' },
  dhruv: { name: 'Dhruv Patel' },
  leela: { name: 'Leela Rao' },
  arjun: { name: 'Arjun Mehta' },
  isha: { name: 'Isha Bose' },
  karan: { name: 'Karan Gupta' },
};

// the six groups, their tracks, facilitators and weekly times: the one sample week (admin-v3/sample.cohort.js)
registerSampleSeeds(Object.entries(people).map(([uid, p]) => [uid, p.name])); // faces that fit the names (sample.cast.js)

const GROUPS = COHORT_GROUPS.map((g) => [`grp-${g.letter.toLowerCase()}`, g.letter, g.track, [...g.facilitators], g.size, g.weekday, g.start]);

function build() {
  const groups = [];
  const members = [];
  for (const [id, letter, trackId, fac, n, weekday, startLocal] of GROUPS) {
    const uids = [];
    for (let i = 1; i <= n; i++) {
      let uid = `${id}-p${i}`;
      if (id === 'grp-c' && i === 1) uid = 'arjun';
      if (id === 'grp-f' && i === 1) uid = 'isha';
      if (id === 'grp-b' && i === 1) uid = 'karan';
      uids.push(uid);
      let status = 'OnTrack';
      if (uid === 'arjun') status = 'RemovalPending';
      else if ((trackId === 'technical' && i === 3 && id !== 'grp-c') || (id === 'grp-c' && i === 4) || (trackId === 'governance' && i === 2 && id !== 'grp-f')) status = 'AtRisk';
      members.push({ id: `${C2}_${uid}`, cohortId: C2, uid, role: 'participant', trackId, status, groupId: id });
    }
    groups.push({
      id,
      cohortId: C2,
      trackId,
      name: `Group ${letter}`,
      status: 'Running',
      facilitatorUids: fac,
      memberUids: uids,
      capacity: n,
      schedule: { weekday, startLocal, tz: HOME, durationMin: 120 },
      calendar: { cohost: id === 'grp-e' ? 'fallback' : 'added' },
    });
  }

  const s = (id, groupId, number, startsAt, status, extra = {}) => ({
    id,
    cohortId: C2,
    groupId,
    number,
    startsAt,
    durationMin: 120,
    status,
    version: 1,
    ...extra,
  });
  const at = (letter, n) => new Date(classStart(letter, n)).toISOString();
  const sessions = [
    s('b-2', 'grp-b', 2, at('B', 2), CHECKINS.B[2], { updatedAt: '2026-11-25T16:30:00Z' }),
    s('f-2', 'grp-f', 2, at('F', 2), 'NotHeld', { checkIn: { result: 'NotHeld', by: 'leela', at: '2026-11-28T13:00:00Z' } }),
    s('a-3', 'grp-a', 3, at('A', 3), 'Held', { checkIn: { result: 'Held', by: 'priya', at: '2026-12-01T15:35:00Z' } }),
    s('d-3', 'grp-d', 3, at('D', 3), 'Live'),
    s('b-3', 'grp-b', 3, at('B', 3), 'Scheduled'),
    s('c-3', 'grp-c', 3, at('C', 3), 'Scheduled'),
    s('f-3', 'grp-f', 3, at('F', 3), 'Scheduled'),
    s('e-3', 'grp-e', 3, at('E', 3), 'Scheduled', { movedFrom: new Date(classStart('E', 3, { planned: true })).toISOString(), version: 2 }),
  ];

  const ev = (type, at, extra = {}) => ({ cohortId: C2, type, actorUid: 'system', actorRole: 'system', objectRef: 'cohorts/cohort-2', at, ...extra });
  const events = [
    ev('checkin.reminder', '2026-11-25T18:30:00Z', { objectRef: 'sessions/b-2' }),
    ev('email.batch', '2026-12-01T04:00:00Z', { after: { count: 30, templateKey: 'sessionReminder' } }),
    ev('email.batch', '2026-12-01T03:30:00Z', { after: { count: 12, templateKey: 'missedEmail' } }),
    ev('email.batch', '2026-12-01T05:00:00Z', { after: { count: 4, templateKey: 'welcome' } }),
    ...Array.from({ length: 9 }, (_, i) => ev('calendar.write', `2026-12-01T0${i}:15:00Z`, { objectRef: 'groups/grp-e' })),
    ...Array.from({ length: 6 }, (_, i) => ev('answer.receive', `2026-12-01T15:${10 + i}:00Z`, { actorUid: `grp-a-p${i + 1}`, actorRole: 'participant', objectRef: 'sessions/a-3' })),
    ...Array.from({ length: 5 }, (_, i) => ev('answer.receive', `2026-12-01T16:0${i}:00Z`, { actorUid: `grp-d-p${i + 1}`, actorRole: 'participant', objectRef: 'sessions/d-3' })),
    ev('checkin.save', '2026-12-01T15:35:00Z', { actorUid: 'priya', actorRole: 'facilitator', objectRef: 'sessions/a-3', after: { result: 'Held' } }),
    ev('session.move', '2026-12-01T06:20:00Z', { actorUid: 'dhruv', actorRole: 'facilitator', objectRef: 'sessions/e-3' }),
  ];

  const approvals = [
    {
      id: 'ap-removal-arjun',
      kind: 'removal',
      subjectRef: `members/${C2}_arjun`,
      state: 'Waiting',
      powerNeeded: 'people',
      version: 1,
      createdAt: '2026-11-30T19:00:00Z',
      preview: { title: 'Remove Arjun M. from Group C', text: 'Missed classes 1 and 2, so 5 of 6 is out of reach. A kind email with a Cohort 3 place is ready.' },
    },
    {
      id: 'ap-claim-isha',
      kind: 'attendanceClaim',
      subjectRef: `members/${C2}_isha`,
      state: 'Waiting',
      powerNeeded: 'attendance',
      version: 1,
      createdAt: '2026-12-01T06:00:00Z',
      preview: { title: 'Correct a mark for Isha B.', text: 'Group F, class 2. The form failed on their phone; they emailed their answers. Needs a reason for the log.' },
    },
    {
      id: 'ap-notheld-f2',
      kind: 'notHeldNoDate',
      subjectRef: 'sessions/f-2',
      state: 'Waiting',
      powerNeeded: 'sessions',
      version: 1,
      createdAt: '2026-11-30T13:00:00Z',
      preview: {
        title: 'Group F, class 2 was not held',
        text: 'Leela R. marked it Not held on Sat 28 Nov. No new date within 2 days, so it is yours. Sun 6 Dec, 4:00 pm IST suits all 6.',
      },
    },
    { id: 'ap-snoozed', kind: 'testimonial', subjectRef: 'testimonials/t1', state: 'NotNow', askAgainAt: '2026-12-03T03:30:00Z', powerNeeded: 'testimonials', version: 2, createdAt: '2026-11-29T03:30:00Z' },
  ];

  const cohorts = [
    {
      id: C1,
      name: 'Cohort 1',
      number: 1,
      status: 'Closed',
      system: 'v1',
    },
    {
      id: C2,
      name: 'Cohort 2',
      number: 2,
      status: 'Running',
      system: 'v2',
      sessionCount: 6,
      firstWeekStart: '2026-11-15T18:30:00Z',
      tracks: [
        { id: 'technical', name: 'Technical AI Safety' },
        { id: 'governance', name: 'AI Governance', overrides: { groupMin: 6, groupMax: 7 } },
      ],
      settings: { windows: {}, automations: {} },
    },
    {
      id: C3,
      name: 'Cohort 3',
      number: 3,
      status: 'Applications open',
      system: 'v2',
      sessionCount: 6,
      counts: { applications: 64 },
      tracks: [
        { id: 'technical', name: 'Technical AI Safety' },
        { id: 'governance', name: 'AI Governance' },
      ],
    },
  ];

  return {
    cohorts,
    people,
    data: {
      [C2]: {
        sessions,
        groups,
        members,
        requests: [],
        approvals,
        events,
        stats: { tracks: { technical: { attendance: 0.92, feedback: 4.4 }, governance: { attendance: 0.88, feedback: 4.5 } } },
      },
      [C3]: { sessions: [], groups: [], members: [], requests: [], approvals: [], events: [] },
    },
  };
}

export const MOCK_NOW = '2026-12-01T16:10:00Z'; // Tue 1 Dec 2026, 9:40 pm IST (DATA.md)

export function mockInput({ as = 'admin', zone = 'home', state = 'full' } = {}) {
  const base = build();
  const viewer =
    as === 'operator'
      ? { uid: 'mock-operator', name: 'Tara Menon', role: 'operator', zone: HOME, powers: { [C2]: ['groups', 'sessions', 'approve', 'people'] } }
      : { uid: 'mock-owner', name: 'Kavya Rao', role: 'admin', zone: HOME };
  if (zone === 'london') viewer.zone = 'Europe/London';
  const input = {
    now: MOCK_NOW,
    viewer,
    org: { homeZone: HOME, adminCount: 2, connectors: { calendar: 'ok', email: 'ok', slack: 'ok' } },
    showIn: 'home',
    selectedCohortId: C2,
    ...base,
    eventsReadable: as !== 'operator',
  };
  if (state === 'calm') {
    input.data[C2].approvals = [];
    input.data[C2].sessions = input.data[C2].sessions.filter((x) => x.status !== 'Unconfirmed' && x.status !== 'NotHeld');
    input.data[C2].members = input.data[C2].members.map((m) => (m.status === 'RemovalPending' ? { ...m, status: 'OnTrack' } : m));
  }
  if (state === 'system') {
    input.org.adminCount = 1;
    input.org.connectors.calendar = 'expired';
  }
  if (state === 'empty') input.cohorts = [];
  return input;
}
