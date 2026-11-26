// The new Admin (v3), Library: the sample (?mock=1 on a test host only, never on aisafetyindia.org). Cohort 2's Group B
// in class 3 of the Technical track (mockups/m21c-library), on the day, time and facilitator of the one sample week
// (sample.cohort.js): Wednesday 2 December, 8:00 pm, with Rahul Desai. Meera is the participant whose view the page
// shows, and each of the others has read a little or a lot. Nothing here leaves the page: read marks, answers,
// reminders and the class doc change this memory only.
import { registerSampleSeeds } from './sample.cast.js';
import { classDay, facilitatorsOf, groupOf, timeText } from './sample.cohort.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const GROUP = groupOf('B');
const NOW = 3; // the class of the sample week (sample.today.js: Tue 1 Dec is in week 3)
const whenOf = (letter, n) => {
  const day = new Date(`${classDay(letter, n)}T12:00:00Z`);
  return `${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}, ${timeText(groupOf(letter).start)}`;
};

export const SAMPLE = Object.freeze({
  now: NOW,
  when: whenOf(GROUP.letter, NOW),
  facilitator: { uid: 'lb-rahul', name: facilitatorsOf(GROUP.letter)[0].name },
  group: {
    name: GROUP.name,
    people: [
      { uid: 'lb-meera', name: 'Meera Shah' },
      { uid: 'lb-lina', name: 'Lina D Souza' },
      { uid: 'lb-waqar', name: 'Waqar Ali' },
      { uid: 'lb-karan', name: 'Karan Gill' },
      { uid: 'lb-nisha', name: 'Nisha Verma' },
      { uid: 'lb-yash', name: 'Yash Kumar' },
    ],
  },
  me: 'lb-meera',
  progress: {
    'lb-meera': { read: ['r1', 'r2'], answered: [], hard: [], answers: {} },
    'lb-lina': { read: ['r1', 'r2', 'r3', 'r4'], answered: ['q1', 'q2', 'q3'], hard: ['r4'], answers: { q1: 'The task was too easy to fake. I would want a held-out version the lab never saw.' } },
    'lb-waqar': { read: ['r1', 'r2'], answered: [], hard: ['r4'] },
    'lb-karan': { read: ['r1', 'r2', 'r3'], answered: ['q1', 'q2', 'q3'], hard: [], answers: { q1: 'If the model fails when the prompt is reworded, the evaluation measured the prompt, not the model.' } },
    'lb-nisha': { read: [], answered: [], hard: [] },
    'lb-yash': { read: ['r1', 'r2', 'r3', 'r4'], answered: ['q1', 'q2', 'q3'], hard: ['r4'] },
  },
});

// faces that fit the names (sample.cast.js)
registerSampleSeeds([[SAMPLE.facilitator.uid, SAMPLE.facilitator.name], ...SAMPLE.group.people.map((p) => [p.uid, p.name])]);

/** The sample source: the same shape as the live one (library.client.js). units: library.units.json (the client passes
 * it in, so this file stays plain for the tests). state: empty|error for the plain states. */
export function mockSource({ units, state = null } = {}) {
  return {
    mock: true,
    canRemind: true,
    canSend: true,
    async load() {
      if (state === 'error') throw new Error('sample error');
      if (state === 'empty') return { track: null, mock: true };
      return { ...clone(SAMPLE), track: clone(units.tracks[0]), known: true, mock: true };
    },
  };
}
