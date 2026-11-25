// The new Admin (v3), Hackathons: the sample source for ?mock=1 (nothing is read from or sent to a server). It is made
// from the owner's playbook (hackathons.playbook.js, unchanged): the three events of the write-up, each with the steps
// the playbook gives it, and which steps are already done, which is sample. "Today" is the mockup's day, Wed 18 Nov
// 2026, so the page matches the approved mockup. Every change lives in memory and is lost on reload.
// The same calls as the live source (hackathons.view.js lists them), so the page cannot tell them apart.
//
// Review states: &state=loading (never answers), &state=empty (no events), &state=error (the source fails).
import * as H from './hackathons.playbook.js';
import * as T from './hackathons.timeline.js';
import { cut, LIMITS, person } from './hackathons.view.js';
import { SAMPLE_DAY, daysFrom } from './sample.today.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

/** Which past steps are already done in the sample: the mockup's own rule. Steps from today on are not done. */
export function seedDone(ev, t, today) {
  const n = H.daysBetween(today, t.date);
  if (n >= 0) return false;
  if (/^Name the event owner/.test(t.title)) return !!(ev.owner && ev.onsite);
  if (/^Pick the sprint|^Choose the event type|^Check for clashes/.test(t.title)) return true;
  if (t.venue && !ev.venue) return false;
  if (t.role === 'Program lead') return true;
  return !!person(ev, t.role);
}

/** the steps of one event as stored: an id, the playbook's step, and its done mark */
export function seedSteps(ev, today) {
  return H.tasksFor(ev).map((t, i) => ({
    id: `${ev.id}:${i + 1}`,
    title: t.title,
    date: t.date,
    role: t.role,
    stage: t.stage,
    module: t.module,
    ...(t.at ? { at: t.at } : {}),
    done: seedDone(ev, t, today),
  }));
}

/** helpers the sample adds to each event's team, so a step can be given to more than one person */
export const SAMPLE_TEAM = [
  { name: 'Isha', role: 'Comms help' },
  { name: 'Om', role: 'Ops help' },
  { name: 'Dev', role: 'On-site help' },
];

/** the playbook's events moved by the days between the playbook's day and the sample's day (nothing moves on its own day) */
export function eventsFor(today) {
  const by = daysFrom(H.TODAY, today);
  return clone(H.EVENTS).map((e) => ({ ...e, d: by ? H.addDays(e.d, by) : e.d, team: clone(SAMPLE_TEAM) }));
}

export function mockSource({ state = null, today = SAMPLE_DAY } = {}) {
  let events = eventsFor(today);
  const steps = Object.fromEntries(events.map((ev) => [ev.id, seedSteps(ev, today)]));
  let next = 1000;
  const list = (id) => {
    if (!steps[id]) throw new Error('No such event');
    return steps[id];
  };
  const evOf = (id) => {
    const ev = events.find((e) => e.id === id);
    if (!ev) throw new Error('No such event');
    return ev;
  };
  const find = (id, sid) => {
    const s = list(id).find((x) => x.id === sid);
    if (!s) throw new Error('No such step');
    return s;
  };
  return {
    mock: true,
    canEdit: true,
    today: () => today,
    async events() {
      if (state === 'loading') return new Promise(() => {});
      if (state === 'error') throw new Error('The sample source fails on purpose');
      return state === 'empty' ? [] : clone(events);
    },
    // the sample's Luma feed, in the /api/luma-events shape: the first two events are on Luma (their day is read from
    // here and shows "from Luma"), the third is not yet, so its day is still set by hand
    async luma() {
      return events.slice(0, 2).map((ev) => ({ name: ev.name, start: `${ev.d}T10:00:00+05:30`, timezone: 'Asia/Kolkata', url: 'https://luma.com/aisafetyindia' }));
    },
    async steps(id) {
      return clone(list(id));
    },
    async setDone(id, sid, done) {
      find(id, sid).done = !!done;
    },
    async rename(id, sid, title) {
      find(id, sid).title = cut(title, LIMITS.step);
    },
    async setRole(id, sid, role) {
      find(id, sid).role = String(role);
    },
    async setDate(id, sid, date) {
      const s = find(id, sid);
      const ev = events.find((e) => e.id === id);
      const st = H.stageOn(ev, date);
      s.date = date;
      s.stage = st === 'done' ? 'close' : st;
    },
    async addStep(id, { title, date, role = 'Event owner' }) {
      const ev = events.find((e) => e.id === id);
      const st = H.stageOn(ev, date);
      const s = { id: `${id}:n${next++}`, title: cut(title, LIMITS.step), date, role, stage: st === 'done' ? 'close' : st, module: 'core', own: true, done: false };
      list(id).push(s);
      return clone(s);
    },
    async removeStep(id, sid) {
      const l = list(id);
      const at = l.findIndex((x) => x.id === sid);
      if (at < 0) throw new Error('No such step');
      return { step: clone(l.splice(at, 1)[0]), at };
    },
    async restoreStep(id, step, at) {
      const l = list(id);
      l.splice(Math.max(0, Math.min(l.length, at)), 0, clone(step));
    },
    // the timeline the owner sets: phases and gates of an event, its day, and who and when of a step
    async setPhases(id, phases) {
      evOf(id).phases = T.cleanPhases(phases);
    },
    async setGates(id, gates) {
      evOf(id).gates = clone(T.gatesToStore(T.gatesOfEv({ ...evOf(id), gates })));
    },
    async setEventDay(id, d) {
      if (!T.okIso(d)) throw new Error('Not a day');
      const ev = evOf(id);
      if (!Array.isArray(ev.phases)) ev.phases = T.usualPhases(ev); // the phases stay where they are when the day moves
      if (!Array.isArray(ev.gates)) ev.gates = T.gatesToStore(T.gatesOfEv(ev));
      ev.d = d;
    },
    async setWho(id, sid, who) {
      find(id, sid).who = [...new Set((Array.isArray(who) ? who : []).map((n) => cut(n, LIMITS.person).trim()).filter(Boolean))].slice(0, 12);
    },
    async setWhen(id, sid, { date, end = null, at = '' } = {}) {
      if (!T.okIso(date)) throw new Error('Not a day');
      const s = find(id, sid);
      s.date = date;
      if (T.okIso(end) && end > date) s.end = end;
      else delete s.end;
      if (at) s.at = cut(at, 20);
      else delete s.at;
    },
    async moveSteps(id, moves) {
      for (const m of Array.isArray(moves) ? moves : []) {
        if (!T.okIso(m.date)) continue;
        const s = find(id, m.id);
        s.date = m.date;
        if (T.okIso(m.end)) s.end = m.end;
      }
    },
    async reorder(id, ids) {
      const l = list(id);
      const by = new Map(l.map((s) => [s.id, s]));
      const order = ids.filter((x) => by.has(x));
      if (order.length !== l.length) throw new Error('The order must name every step');
      steps[id] = order.map((x) => by.get(x));
    },
  };
}
