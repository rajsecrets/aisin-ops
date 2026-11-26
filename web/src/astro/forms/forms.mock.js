// AISIN Forms, the sample data for what has no server yet (mockups/m10-forms, approved 24 Nov 2026). Only ?mock=1 reads
// this file (api.js mockApi). The live path never shows it: until the backend plan steps 6 to 9 land, the live pages say
// so in one plain line (LATER in ui.js).
//
//   home        the Live card numbers: answers today, started but not sent, the newest people
//   responses   one row per answer for the Responses grid (Week 3 feedback)
//   rules       logic rules per question ("Show this question when ...")
//   automations the four sentences, all off for sending in this build (nothing is ever sent)

import { dayOffset } from '../admin-v3/sample.today.js';

// the reminder goes on the Friday after the sample day (admin-v3/sample.today.js, Tue 1 Dec), never a day that has passed
const dayText = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
const REMINDER = `A reminder goes ${dayText(dayOffset(3))}`;

export const SAMPLE_HOME = {
  // the Live card shows the open form with the most answers: the Delhi meetup sign up in the sample
  sampleFormEvent1: { today: 5, started: 4, reminder: REMINDER, newest: [{ uid: 'u-priya', name: 'Priya Das', when: '12 min ago' }, { uid: 'u-kabir', name: 'Kabir Sen', when: '40 min ago' }, { uid: 'u-om', name: 'Om Thakur', when: '2 h ago' }, { uid: 'u-tara', name: 'Tara Bose', when: '5 h ago' }, { uid: 'u-dev', name: 'Dev Nair', when: 'Yesterday' }] },
  sampleFormWeek3: { today: 3, started: 6, reminder: REMINDER, newest: [{ uid: 'u-harsh', name: 'Harsh Vardhan', when: '20 min ago' }, { uid: 'u-yash', name: 'Yash Kumar', when: '1 h ago' }, { uid: 'u-sneha', name: 'Sneha Pillai', when: '3 h ago' }, { uid: 'u-nikhil', name: 'Nikhil Joshi', when: 'Yesterday' }, { uid: 'u-arjun', name: 'Arjun Mehta', when: 'Yesterday' }] },
};

const NAMES = [
  ['u-meera', 'Meera Shah', 'Mumbai'], ['u-lina', 'Lina D Souza', 'Goa'], ['u-waqar', 'Waqar Ali', 'Srinagar'], ['u-karan', 'Karan Gill', 'Chandigarh'],
  ['u-harsh', 'Harsh Vardhan', 'Delhi'], ['u-nisha', 'Nisha Verma', 'Delhi'], ['u-yash', 'Yash Kumar', 'Indore'], ['u-zoya', 'Zoya Khan', 'Delhi'],
  ['u-mohit', 'Mohit Rao', 'Jaipur'], ['u-rahul', 'Rahul Menon', 'Chennai'], ['u-ananya', 'Ananya Krishnan', 'Bengaluru'], ['u-dev', 'Dev Nair', 'Kochi'],
  ['u-tara', 'Tara Bose', 'Kolkata'], ['u-om', 'Om Thakur', 'Pune'], ['u-kabir', 'Kabir Sen', 'Mumbai'], ['u-priya', 'Priya Das', 'Bengaluru'],
  ['u-arjun', 'Arjun Mehta', 'Delhi'], ['u-nikhil', 'Nikhil Joshi', 'Pune'],
];
const IDEAS = ['The boat that circled forever', 'CoinRun, learning the wall', "Goodhart's law", 'Something else'];
const WORDS = ['Slippery', 'Clear', 'Dense', 'Fun', 'Sharp', 'Slow'];
const MORE = ['More of the clips with no context. The boat race made it click.', 'Less reading aloud; we have read it already.', 'Keep the ten minutes for our own examples.', 'A short recap at the start would help.', 'The group talk ran long, but it was the best part.'];
const PARTS = [['The clips'], ['The reading', 'The group talk'], ['The clips', 'The group talk'], ['The reading'], ['The group talk']];

// sample faces that fit the names: the cast's seeds (mockups/avatars-cast/CAST.json, as admin-v3/certificates.view.js),
// a woman's face for a woman's name, a man's for a man's. ui/face.js reads a seed only in the sample.
const CAST = { Ananya: 'Ananya', Meera: 'Harsh', Priya: 'Kabir', Tara: 'Nikhil', Sneha: 'Sneha', Nisha: 'Aditya', Lina: 'Priya', Zoya: 'Zoya', Dev: 'Dev', Karan: 'Karan', Kabir: 'Lina', Om: 'Om', Mohit: 'Mohit', Nikhil: 'Nisha', Harsh: 'Meera', Rahul: 'Rahul', Yash: 'Yash', Arjun: 'Arjun', Waqar: 'Waqar' };
export const sampleSeed = (name) => CAST[String(name || '').split(' ')[0]] || '';

/** One row per answer. The day is counted back from the sample's one day, so the order is stable. */
export function sampleResponses() {
  return NAMES.map(([uid, name, city], i) => ({
    id: `r${String(i + 1).padStart(2, '0')}`,
    uid,
    seed: sampleSeed(name),
    name,
    city,
    sentAt: Date.UTC(2026, 10, 23, 14, 0) - i * 3 * 3600000,
    answers: { q1: IDEAS[i % 4], q2: WORDS[i % WORDS.length], q3: MORE[i % MORE.length], q4: PARTS[i % PARTS.length], q5: i % 3 !== 2 },
  }));
}

export const SAMPLE_RULES = {
  q3: { join: 'all', rules: [{ q: 'q1', op: 'is', value: 'Something else' }] },
};

export const SAMPLE_AUTOMATIONS = [
  { id: 'a1', on: true, when: 'submitted', to: 'the person', email: 'Thank you', subject: 'Thank you, {first name}', body: 'Thank you for your answers, {first name}. They go into next week\'s opener.\n\n{signature}', runs: [{ at: '20 min ago', who: 'Harsh Vardhan', result: 'Would send' }, { at: '1 h ago', who: 'Yash Kumar', result: 'Would send' }] },
  { id: 'a2', on: true, when: 'twoDaysBefore', to: 'people who started but did not send', email: 'A gentle reminder', subject: 'Two days left, {first name}', body: 'Hello {first name},\n\nThe form closes on {close date}. Your answers so far are saved, so it takes a minute.\n\n{continue link}\n\n{signature}', runs: [] },
  { id: 'a3', on: false, when: 'fieldAccepted', to: 'the person', email: 'You are in', subject: 'Welcome to Cohort 2, {first name}', body: 'Hello {first name},\n\nYou are in the {track} track. Your group and first class come next week.\n\n{signature}', runs: [] },
  { id: 'a4', on: false, when: 'fieldDeclined', to: 'the person', email: 'Not this time', subject: 'About your application, {first name}', body: 'Hello {first name},\n\nThank you for applying. We could not offer a place this time.\n\n{signature}', runs: [] },
];
