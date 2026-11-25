// The admin shell's sample data for design review (?mock=1). Fictional people (@example.com); nothing is read from or
// sent to Firebase. No date is written here: every anchor is worked out from "now" in the org's home zone with
// shared/time.js (passed in as deps.time), so the sample reads the same on any day ("Running, week 3 of 6").
//
//   mockSource(review, deps)   the same interface as the live source (see shell.js, "THE SOURCE"):
//     load()            -> { org, me, cohorts }
//     badges(cohortId)  -> { today: { n, urgent }, people: { n }, ... }
//     signOut()         -> nothing (the sample only says so)
//     people(cohortId)  -> [{ name, line }] the names search can find (optional in a source)
//     setup()           -> what the first-run guide reads (guide.js): all set, or nothing set for &state=new-org
//
// Review states that change the sample: &as=owner|operator|reviewer|outsider, &state=loading|empty|gate|new-org.

const DAY = 24 * 60 * 60 * 1000;

// Monday 00:00 in the zone of the week that holds the instant
function mondayOf(instant, zone, time) {
  const date = time.localDate(instant, zone);
  const back = time.WEEKDAYS.indexOf(time.zonedParts(instant, zone).weekday);
  return time.atLocalTime(time.addDaysToDate(date, -back), '00:00', zone);
}

const TRACKS = [
  { id: 'technical', name: 'Technical AI Safety' },
  { id: 'governance', name: 'AI Governance', overrides: { groupMin: 6, groupMax: 7 } },
];

export const MOCK_PEOPLE = {
  owner: { uid: 'mock-owner', name: 'Kavya Rao', email: 'kavya.rao@example.com', role: 'admin', allCohorts: true, facilitates: false },
  operator: {
    uid: 'mock-operator',
    name: 'Tara Menon',
    email: 'tara.menon@example.com',
    role: 'operator',
    tz: 'Europe/London',
    facilitates: true,
    powers: { 'mock-cohort-2': ['people', 'groups', 'sessions', 'attendance', 'approve'], '*': ['reports'] },
  },
  reviewer: { uid: 'mock-reviewer', name: 'Lina Das', email: 'lina.das@example.com', role: 'operator', powers: { 'mock-cohort-3': ['review'] } },
  outsider: { uid: 'mock-outsider', name: 'Dev Nair', email: 'dev.nair@example.com', role: 'participant' },
};

// the three sample cohorts, from now: one running (week 3), one taking applications, one closed
export function mockCohorts(now, zone, time) {
  const thisMonday = mondayOf(now, zone, time);
  const running = time.addDaysInZone(thisMonday, -14, zone);
  return [
    {
      id: 'mock-cohort-3',
      name: 'Cohort 3',
      number: 3,
      status: 'Applications open',
      system: 'v2',
      tracks: TRACKS,
      sessionCount: 6,
      openAt: time.addDaysInZone(thisMonday, -10, zone),
      closeAt: time.addDaysInZone(thisMonday, 18, zone),
      counts: { applications: 64 },
    },
    {
      id: 'mock-cohort-2',
      name: 'Cohort 2',
      number: 2,
      status: 'Running',
      system: 'v2',
      tracks: TRACKS,
      sessionCount: 6,
      firstWeekStart: running,
      counts: { people: 49 },
    },
    {
      id: 'mock-cohort-1',
      name: 'Cohort 1',
      number: 1,
      status: 'Closed',
      system: 'v1',
      tracks: [TRACKS[0]],
      sessionCount: 6,
      firstWeekStart: time.addDaysInZone(running, -26 * 7, zone),
      counts: {},
    },
  ];
}

// the named sample people of mockups/cohort-admin/DATA.md (people.seed.js), for search in the shell
const MOCK_NAMES = Object.freeze(
  [
    ['Ananya Krishnan', 'Participant, Group A'],
    ['Rohan Mehta', 'Participant, Group D'],
    ['Sneha Pillai', 'Participant, Group C'],
    ['Vikram Iyer', 'Participant, Group E'],
    ['Fatima Sheikh', 'Participant, Group D'],
    ['Karan Gill', 'Participant, Group B'],
    ['Isha Banerjee', 'Participant, Group F'],
    ['Dev Nair', 'Participant, Group A'],
    ['Priya Sharma', 'Facilitator, Groups A and C'],
    ['Rahul Desai', 'Facilitator, Group B'],
    ['Nisha Verma', 'Co-host, Group C'],
    ['Omar Farooq', 'Facilitator, cover pool'],
    ['Sana Khan', 'Facilitator, Group D'],
    ['Dhruv Patel', 'Facilitator, Group E'],
    ['Leela Rao', 'Facilitator, Group F'],
  ].map(([name, line]) => Object.freeze({ name, line })),
);

const BADGES = {
  'mock-cohort-2': { today: { n: 4, urgent: true }, people: { n: 49 }, sessions: { n: 1, urgent: true }, feedback: { n: 14 } },
  'mock-cohort-3': { today: { n: 4, urgent: true }, people: { n: 64 } },
};

export function mockSource(review, deps) {
  const zone = 'Asia/Kolkata';
  const state = review.state;
  const me = MOCK_PEOPLE[review.as] || MOCK_PEOPLE.owner;
  return {
    mock: true,
    load() {
      if (state === 'loading') return new Promise(() => {}); // stays loading, for review
      const now = deps.now();
      const cohorts = state === 'empty' || state === 'new-org' ? [] : mockCohorts(now, zone, deps.time);
      return Promise.resolve({ org: { homeZone: zone, name: 'AI Safety India' }, me: state === 'gate' ? MOCK_PEOPLE.outsider : me, cohorts });
    },
    badges(cohortId) {
      return Promise.resolve(BADGES[cohortId] || {});
    },
    signOut() {
      return Promise.resolve({ mock: true });
    },
    // the names search can find (the named sample people of people.seed.js; fictional)
    people(cohortId) {
      return Promise.resolve(cohortId === 'mock-cohort-2' && state !== 'empty' ? MOCK_NAMES : []);
    },
    // what the first-run guide reads (the orgSettings shape, plus the team and the form): a new org has nothing set
    setup() {
      if (state === 'new-org') return Promise.resolve({ homeZone: null, adminCount: 1, teamCount: 1, connectors: {}, formChecked: false });
      return Promise.resolve({ homeZone: zone, adminCount: 2, teamCount: 4, connectors: { calendar: 'connected', slack: 'connected' }, formChecked: true });
    },
  };
}

export const _test = { mondayOf, DAY };
