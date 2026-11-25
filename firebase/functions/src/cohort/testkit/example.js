// The tiny example scenario (task G13): create a cohort, confirm 3 people, publish a group, run session 1 with
// feedback, check in Held. Made-up people on @example.test. Every time is derived from the one start instant, so the
// run reads the same on any machine; times a person sees are made by the modules in their zone.
//
//   const kit = await createKit({ mode: 'memory', start: EXAMPLE_START })
//   await runScenario(kit, exampleScenario())

export const EXAMPLE_START = '2030-03-01T04:30:00Z'; // a Friday morning in India; session 1 is the next Tuesday
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
// Tue 19:00 IST of the run's first week, from the start (Fri 10:00 IST + 4 days + 9 hours)
export const SESSION_1 = Date.parse(EXAMPLE_START) + 4 * DAY + 9 * HOUR;

// Tue 19:00 to 22:00, enough for one 2 hour session
export const TUESDAY_EVENING = ['tue-19:00', 'tue-19:30', 'tue-20:00', 'tue-20:30', 'tue-21:00', 'tue-21:30'];
export const ANSWERS = { value: 8, facilitation: 9, prep: '30 to 60 min', worked: 'The reading group pace.' };

export const CAST = [
  { uid: 'meenakshi', name: 'Meenakshi Sundaram', tz: 'Asia/Kolkata' },
  { uid: 'jose', name: 'José Fernandes', tz: 'Asia/Dubai' },
  { uid: 'tenzin', name: 'Tenzin', tz: 'Asia/Kolkata' },
];
export const FACILITATOR = { uid: 'ananya', name: 'Ananya Rao', email: 'ananya@aisafetyindia.org', tz: 'Asia/Kolkata' };

export function exampleScenario({ cohortId = 'cohort-demo', groupId = 'demo-g1' } = {}) {
  const sessionId = `${groupId}-s1`;
  return [
    ...[...CAST, FACILITATOR].map((p) => ({ do: 'person', label: `person ${p.uid}`, ...p })),
    { do: 'person', label: 'person admin', uid: 'admin', name: 'Aditya Raj', email: 'admin@example.test' },
    {
      do: 'createCohort',
      id: cohortId,
      name: 'Demo Cohort',
      homeZone: 'Asia/Kolkata',
      tracks: [{ id: 'technical', name: 'Technical AI Safety', overrides: {} }],
      testMode: false,
      testRecipients: ['admin@example.test'],
      publishAt: Date.parse(EXAMPLE_START) + 3 * DAY,
    },
    ...CAST.map((p) => ({ do: 'offer', label: `offer ${p.uid}`, offerId: `of-${p.uid}`, cohortId, uid: p.uid, trackId: 'technical' })),
    ...CAST.map((p) => ({ do: 'confirm', label: `confirm ${p.uid}`, uid: p.uid, offerId: `of-${p.uid}`, slots: TUESDAY_EVENING, zone: 'Asia/Kolkata' })),
    { do: 'advance', label: 'welcome emails go out', minutes: 1 },
    {
      do: 'publishGroup',
      cohortId,
      groupId,
      trackId: 'technical',
      name: 'Group A',
      facilitatorUids: [FACILITATOR.uid],
      memberUids: CAST.map((p) => p.uid),
      firstStartAt: SESSION_1,
      count: 6,
      durationMin: 120,
    },
    { do: 'runDue', label: 'session 1 starts, the window opens', until: SESSION_1 + HOUR },
    ...CAST.map((p) => ({ do: 'feedback', label: `feedback ${p.uid}`, uid: p.uid, sessionId, answers: ANSWERS })),
    { do: 'runDue', label: 'session 1 ends, check-in asked', until: SESSION_1 + 2 * HOUR + 10 * 60 * 1000 },
    { do: 'checkIn', label: 'facilitator: Held', uid: FACILITATOR.uid, sessionId, result: 'Held', note: 'Good first week' },
    { do: 'runDue', label: 'the window closes, misses judged', until: SESSION_1 + 8 * HOUR },
  ];
}
