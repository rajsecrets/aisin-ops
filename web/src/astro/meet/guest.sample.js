// Meet guest pages: the sample (review mode only, ?mock=1 on this computer or a test host). Loaded with a dynamic import
// only then, so the live page never carries these people. Dates count from today so it always reads as this week.
import * as T from './time.js';
import { castSeed, registerSampleSeeds } from '../admin-v3/sample.cast.js';

// faces that fit the names (admin-v3/sample.cast.js): Maithili, who sends the invites, and the team
registerSampleSeeds([['voice', 'Maithili'], ['t-meera', 'Meera Shah'], ['t-isha', 'Isha Rao'], ['t-zoya', 'Zoya Khan'], ['t-dev', 'Neel Kapoor']]);

const Z = T.HOME_ZONE;
const freeFrom = (zone, ranges) => {
  const s = new Set();
  for (const [date, a, b] of ranges) for (let m = a; m < b; m += 30) {
    const t = T.localToUtc(zone, date, m);
    if (t !== null) s.add(t);
  }
  return s;
};

export function samplePoll(today, nowMs) {
  const d1 = T.addDays(today, 1);
  const d2 = T.addDays(today, 2);
  const d3 = T.addDays(today, 3);
  return {
    id: 'p1', code: 'k7Fq2mXa9LpQ3r', title: 'Judges sync, Agent Attribution', dates: [d1, d2, d3], startMin: 600, endMin: 1080, stepMin: 30, lengthMin: 60, zone: Z,
    owner: { uid: 't-isha', name: 'Isha Rao' }, status: 'open', booked: null, me: { mode: 'manual', slots: freeFrom(Z, [[d1, 600, 780], [d2, 840, 1080], [d3, 600, 900]]) },
    answers: [
      { id: 'a1', name: 'Zoya Khan', zone: Z, at: nowMs - 95 * T.MIN, slots: freeFrom(Z, [[d1, 600, 780], [d2, 840, 1080], [d3, 600, 720]]) },
      { id: 'a2', name: 'Meera Shah', zone: Z, at: nowMs - 60 * T.MIN, slots: freeFrom(Z, [[d1, 660, 720], [d2, 780, 960], [d3, 840, 1080]]) },
      { id: 'a3', name: 'Neel Kapoor', zone: 'Europe/London', at: nowMs - 1500 * T.MIN, slots: freeFrom('Europe/London', [[d1, 300, 480], [d2, 540, 690], [d3, 480, 720]]) },
    ],
  };
}

/** Advising with Meera: weekdays 2 to 6 pm India time, 30 minutes, two hours notice; busy from her calendar and our classes. */
export function samplePage(today) {
  const w = [[14 * 60, 18 * 60]];
  const busy = [];
  for (let i = 0; i < 21; i++) {
    const d = T.addDays(today, i);
    const wd = T.kp(d).wd;
    if (wd === 2) busy.push([T.localToUtc(Z, d, 15 * 60), T.localToUtc(Z, d, 17 * 60)]);
    if (wd === 4) busy.push([T.localToUtc(Z, d, 14 * 60), T.localToUtc(Z, d, 15 * 60)]);
  }
  return {
    name: 'advising',
    title: 'Advising with Meera Shah',
    line: '30 minutes on a video call.',
    host: { uid: 't-meera', name: 'Meera Shah', seed: castSeed('Meera Shah') },
    lengthMin: 30,
    rule: { zone: Z, windows: { 1: w, 2: w, 3: w, 4: w, 5: w }, lengthMin: 30, stepMin: 30, bufferMin: 0, noticeMin: 120 },
    busy,
    bookings: [],
  };
}
