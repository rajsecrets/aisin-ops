// The new Admin (v3), Calendar: the sample (review mode only, ?mock=1). Loaded by calendar.client.js with a dynamic
// import only in review mode, so the live page never carries these people. Every change stays in memory.
// The classes are the one sample week (sample.cohort.js); the other events are counted from today. Faces follow the names.

import * as T from '../meet/time.js';
import { newCode } from '../meet/poll.js';
import { registerSampleSeeds } from './sample.cast.js';
import { CLASS_COUNT, CLASS_MINUTES, FACILITATORS, GROUPS as COHORT_GROUPS, TRACKS, classStart } from './sample.cohort.js';
import { EVENTS as HACKATHONS, TODAY as HACK_TODAY, addDays as hackDays } from './hackathons.playbook.js';
import { daysFrom } from './sample.today.js';

const Z = T.HOME_ZONE;
const MIN = T.MIN;

// the team, then the cohort's facilitators (the one sample week, sample.cohort.js: the same people Today and Groups name)
const FAC = Object.fromEntries(Object.values(FACILITATORS).map((f) => [f.key, { uid: `f-${f.key}`, name: f.name, role: `Facilitator, ${TRACKS[f.track].short}` }]));
export const TEAM = Object.freeze([
  { uid: 't-isha', name: 'Isha Rao', role: 'Operations' },
  { uid: 't-zoya', name: 'Zoya Khan', role: 'Advisor, Governance' },
  { uid: 't-meera', name: 'Meera Shah', role: 'Advisor' },
  { uid: 't-dev', name: 'Neel Kapoor', role: 'Advisor, Technical' },
  { uid: 't-kabir', name: 'Kabir Sen', role: 'Hackathons' },
  { uid: 't-om', name: 'Om Thakur', role: 'Hackathons' },
  { uid: 't-priya', name: 'Priya Das', role: 'Partnerships' },
  ...Object.values(FAC),
]);
const by = (uid) => TEAM.find((p) => p.uid === uid);
// faces that fit the names (sample.cast.js): the team and the people of the advising and check in events
registerSampleSeeds([...TEAM.map((p) => [p.uid, p.name]), ['p-tara', 'Tara Bose'], ['p-ananya', 'Ananya Krishnan'], ['p-rahul', 'Rahul Menon'], ['p-sneha', 'Sneha Pillai']]);
export const DOCS = Object.freeze([
  { id: 'd-weekly', title: 'Team weekly notes', href: '/docs' },
  { id: 'd-brief', title: 'Hackathon brief', href: '/docs' },
  { id: 'd-tech', title: 'Technical track doc', href: '/docs' },
  { id: 'd-gov', title: 'Governance track doc', href: '/docs' },
]);

// the cohort's six groups, one class a week each, classes 1 to 6 from the week of Mon 16 Nov (sample.cohort.js)
const GROUPS = COHORT_GROUPS.map((g) => ({ letter: g.letter, group: g.name, track: TRACKS[g.track].name, fac: `f-${g.facilitators[0]}`, size: g.size }));
// busy blocks from each person's Google calendar: [weekday from Monday, from, to] in minutes; shown only as Busy
const BUSY = {
  't-zoya': [[0, 9 * 60, 12 * 60], [1, 14 * 60, 16 * 60], [2, 10 * 60, 13 * 60], [3, 9 * 60, 11 * 60], [4, 14 * 60, 18 * 60]],
  't-meera': [[0, 11 * 60, 13 * 60], [1, 10 * 60, 12 * 60], [2, 15 * 60, 17 * 60], [3, 10 * 60, 12 * 60 + 30], [4, 9 * 60, 11 * 60]],
  't-dev': [[0, 14 * 60, 16 * 60], [2, 9 * 60, 11 * 60], [3, 15 * 60, 17 * 60], [4, 10 * 60, 12 * 60]],
  't-isha': [[1, 11 * 60, 13 * 60], [2, 14 * 60, 15 * 60], [3, 13 * 60, 14 * 60], [4, 16 * 60, 18 * 60]],
  't-kabir': [[0, 10 * 60, 12 * 60], [2, 12 * 60, 14 * 60], [3, 9 * 60, 10 * 60], [4, 13 * 60, 15 * 60]],
  't-om': [[1, 9 * 60, 10 * 60], [3, 11 * 60, 12 * 60], [4, 9 * 60, 10 * 60]],
};

export function sampleEvents(today) {
  const mon = T.mondayOf(today);
  const at = (week, wd, min) => T.localToUtc(Z, T.addDays(mon, week * 7 + wd), min);
  const day = (week, wd) => T.addDays(mon, week * 7 + wd);
  const out = [];
  for (let n = 1; n <= CLASS_COUNT; n++) {
    GROUPS.forEach((g, i) => {
      const s = classStart(g.letter, n);
      out.push({ id: `c-${n}-${i}`, kind: 'class', start: s, end: s + CLASS_MINUTES * MIN, title: `${g.group}, ${g.track}`, group: g.group, track: g.track, fac: by(g.fac), session: n, size: g.size,
        links: { doc: `/docs`, slides: '/slides/', call: 'https://meet.google.com/', page: '/admin-v3/sessions' } });
    });
  }
  const p = (...u) => u.map(by);
  // the hackathons on the days the Hackathons page gives them (hackathons.mock.js eventsFor: the write-up's dates moved to
  // the sample day), so AI x Epistemics is past here too and the work of the week is for Agent Attribution
  const shift = daysFrom(HACK_TODAY, today);
  const hack = Object.fromEntries(HACKATHONS.map((e) => [e.id, { ...e, d: hackDays(e.d, shift) }]));
  const next = hack['del-attribution'];
  const luma = (e, id) => ({ id, kind: 'luma', allDay: true, from: e.d, to: e.d, title: e.name, sub: e.city, links: { hack: '/admin-v3/hackathons', luma: 'https://lu.ma/' } });
  out.push(
    { id: 'o-weekly', kind: 'own', start: at(0, 0, 10 * 60), end: at(0, 0, 11 * 60), title: 'Team weekly', people: p('t-isha', 't-dev', 't-om'), links: { call: 'https://meet.google.com/', doc: '/docs' }, docTitle: 'Team weekly notes' },
    { id: 'o-run', kind: 'own', start: at(0, 4, 12 * 60), end: at(0, 4, 13 * 60), title: `Run of show, ${next.name}`, people: p('t-priya', 't-om', 't-isha'), links: { doc: '/docs' }, docTitle: 'Hackathon brief' },
    { id: 'o-partner', kind: 'own', start: at(0, 2, 16 * 60), end: at(0, 2, 16 * 60 + 30), title: 'Partner check in, IIT Madras', people: p('t-priya', 't-isha'), links: { call: 'https://meet.google.com/' } },
    { id: 'a-tara', kind: 'adv', start: at(0, 0, 16 * 60), end: at(0, 0, 16 * 60 + 30), who: { uid: 'p-tara', name: 'Tara Bose' }, with: by('t-meera'), links: { notes: '/admin-v3/advising', call: 'https://meet.google.com/' } },
    { id: 'a-ananya', kind: 'adv', start: at(0, 2, 11 * 60), end: at(0, 2, 11 * 60 + 30), who: { uid: 'p-ananya', name: 'Ananya Krishnan' }, with: by('t-meera'), links: { notes: '/admin-v3/advising', call: 'https://meet.google.com/' } },
    { id: 'a-rahul', kind: 'adv', start: at(0, 4, 15 * 60), end: at(0, 4, 15 * 60 + 30), who: { uid: 'p-rahul', name: 'Rahul Menon' }, with: by('t-isha'), links: { notes: '/admin-v3/advising' } },
    { id: 'ph-launch', kind: 'phase', allDay: true, from: day(0, 0), to: day(0, 4), title: 'Launch and fill', sub: next.name, links: { hack: '/admin-v3/hackathons' } },
    luma(hack['blr-epistemics'], 'h-aixe'),
    luma(next, 'h-attr'),
    { id: 'dl-fb', kind: 'deadline', allDay: true, from: day(0, 2), to: day(0, 2), title: 'Feedback due', sub: '11:59 pm, 4 of 6 groups sent', links: { form: '/forms/' } },
    { id: 'g-ready', kind: 'gate', allDay: true, from: day(0, 3), to: day(0, 3), title: `Gate Ready, ${next.name}`, needs: 'No event owner yet', links: { hack: '/admin-v3/hackathons' } },
    { id: 'ci-sneha', kind: 'checkin', allDay: true, from: day(0, 4), to: day(0, 4), title: 'Check in, Sneha Pillai', who: { uid: 'p-sneha', name: 'Sneha Pillai' }, links: { notes: '/admin-v3/advising' } },
    luma(hack['blr-threat'], 'h-next'),
  );
  return out;
}

export function sampleBusy(today) {
  const mon = T.mondayOf(today);
  const out = [];
  for (let w = -1; w <= 2; w++) for (const [uid, rows] of Object.entries(BUSY)) for (const [wd, a, b] of rows) {
    const d = T.addDays(mon, w * 7 + wd);
    out.push({ uid, start: T.localToUtc(Z, d, a), end: T.localToUtc(Z, d, b) });
  }
  return out;
}

const freeFrom = (zone, ranges) => {
  const s = new Set();
  for (const [date, a, b] of ranges) for (let m = a; m < b; m += 30) {
    const t = T.localToUtc(zone, date, m);
    if (t !== null) s.add(t);
  }
  return s;
};
export function samplePolls(today, nowMs, owner) {
  const mon = T.mondayOf(today);
  // the judges poll asks about the next three weekdays after today (or next week's, late in the week)
  const base = T.kp(today).wd >= 4 || T.kp(today).wd === 0 ? T.addDays(mon, 7) : T.addDays(today, 1);
  const d1 = base;
  const d2 = T.addDays(base, 1);
  const d3 = T.addDays(base, 2);
  const codes = ['k7Fq2mXa9LpQ3r', 'Rt5vQ8wZp2LmN6', 'Hn3sD7kYx4QaW9'];
  const back = T.addDays(mon, -6);
  return [
    { id: 'p1', code: codes[0], title: 'Judges sync, Agent Attribution', dates: [d1, d2, d3], startMin: 600, endMin: 1080, stepMin: 30, lengthMin: 60, zone: Z, owner, status: 'open', booked: null, fresh: true, me: { mode: 'auto', slots: null }, answers: [
      { id: 'a1', name: 'Zoya Khan', uid: 't-zoya', zone: Z, at: nowMs - 95 * MIN, slots: freeFrom(Z, [[d1, 600, 780], [d2, 840, 1080], [d3, 600, 720]]) },
      { id: 'a2', name: 'Meera Shah', uid: 't-meera', zone: Z, at: nowMs - 60 * MIN, slots: freeFrom(Z, [[d1, 660, 720], [d2, 780, 960], [d3, 840, 1080]]) },
      { id: 'a3', name: 'Neel Kapoor', uid: 't-dev', zone: 'Europe/London', at: nowMs - 1500 * MIN, slots: freeFrom('Europe/London', [[d1, 300, 480], [d2, 540, 690], [d3, 480, 720]]) },
      { id: 'a4', name: 'Priya Das', uid: 't-priya', zone: Z, at: nowMs - 20 * MIN, slots: freeFrom(Z, [[d1, 600, 1080], [d2, 900, 1020], [d3, 900, 1020]]) },
    ] },
    { id: 'p3', code: codes[1], title: 'Partner call, IIT Madras', dates: [T.addDays(mon, 7), T.addDays(mon, 8), T.addDays(mon, 9)], startMin: 840, endMin: 1080, stepMin: 30, lengthMin: 30, zone: Z, owner, status: 'open', booked: null, me: { mode: 'auto', slots: null }, answers: [] },
    { id: 'p2', code: codes[2], title: 'Advisor onboarding, Cohort 3', dates: [back, T.addDays(back, 1)], startMin: 600, endMin: 1080, stepMin: 30, lengthMin: 60, zone: Z, owner, status: 'booked',
      booked: { start: T.localToUtc(Z, T.addDays(back, 1), 960), end: T.localToUtc(Z, T.addDays(back, 1), 1020) }, me: { mode: 'auto', slots: null },
      answers: [['Meera Shah', 't-meera'], ['Kabir Sen', 't-kabir'], ['Om Thakur', 't-om']].map(([name, uid], i) => ({ id: `b${i}`, name, uid, zone: Z, at: nowMs - (8 - i) * 1440 * MIN, slots: new Set() })) },
  ];
}

/** The sample source: the same interface as liveSource in calendar.client.js, every change in memory with an undo. */
export function mockSource({ state = '', today, nowMs, me = null, rand = () => Math.floor(Math.random() * 256) } = {}) {
  const owner = { uid: me?.uid || 't-isha', name: me?.name || 'Isha Rao' };
  let events = state === 'empty' ? [] : sampleEvents(today);
  const busy = state === 'empty' ? [] : sampleBusy(today);
  const polls = state === 'empty' ? [] : samplePolls(today, nowMs, owner);
  const team = TEAM.map((p) => (p.uid === 't-isha' ? { ...p, ...owner } : p));
  const fail = () => {
    if (state === 'error') throw new Error('sample failure');
  };
  const undoable = (fn) => {
    const before = events.slice();
    fn();
    return () => {
      events = before;
    };
  };
  return {
    mock: true,
    canEdit: true,
    me: owner,
    team,
    docs: DOCS,
    google: { connected: false, setup: false },
    async events() {
      fail();
      return events;
    },
    async busy() {
      return busy;
    },
    ownerBusy() {
      return busy.filter((b) => b.uid === 't-isha').map((b) => [b.start, b.end]).concat(events.filter((e) => !e.allDay && (e.fac?.uid === owner.uid || e.with?.uid === owner.uid || (e.people || []).some((p) => p.uid === owner.uid))).map((e) => [e.start, e.end]));
    },
    add(e) {
      return undoable(() => events.push({ ...e, id: `o-${Date.now().toString(36)}-${events.length}` }));
    },
    move(id, start, end) {
      return undoable(() => {
        events = events.map((e) => (e.id === id ? { ...e, start, end } : e));
      });
    },
    remove(id) {
      return undoable(() => {
        events = events.filter((e) => e.id !== id);
      });
    },
    get list() {
      return events;
    },
    /** Who can come if a class moves to start (the phone's move sheet): the group's members and its facilitator. The
     *  facilitator is busy where their sample calendar or another of their classes says so; in the sample one member
     *  (Harsh) has Friday evenings taken before 8:00 pm, so the sheet can show a clash. */
    moveCheck(e, start) {
      const end = start + (e.end - e.start);
      const fac = e.fac;
      const facBusy = !!fac && (busy.some((b) => b.uid === fac.uid && b.start < end && b.end > start) || events.some((x) => x.id !== e.id && !x.allDay && x.fac?.uid === fac.uid && x.start < end && x.end > start));
      const p = T.localParts(Z, start);
      const member = T.kp(p.date).wd === 5 && p.min < 20 * 60 ? ['Harsh'] : [];
      const firstName = (n) => String(n || '').split(/\s+/)[0];
      return { total: Number(e.size) || 0, fac: firstName(fac?.name), busy: [...member, ...(facBusy ? [firstName(fac.name)] : [])] };
    },
    polls,
    newCode: () => newCode(Array.from({ length: 14 }, rand)),
    addPoll(p) {
      polls.unshift(p);
      return () => polls.splice(polls.indexOf(p), 1);
    },
    setPoll(p, patch) {
      const was = Object.fromEntries(Object.keys(patch).map((k) => [k, p[k]]));
      Object.assign(p, patch);
      return () => Object.assign(p, was);
    },
    removePoll(p) {
      const i = polls.indexOf(p);
      polls.splice(i, 1);
      return () => polls.splice(i, 0, p);
    },
    removeAnswer(p, a) {
      const i = p.answers.indexOf(a);
      p.answers.splice(i, 1);
      return () => p.answers.splice(i, 0, a);
    },
  };
}
