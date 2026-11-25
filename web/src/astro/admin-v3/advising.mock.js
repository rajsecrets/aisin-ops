// The new Admin (v3), Advising: the sample (review mode only, ?mock=1). Loaded by advising.client.js with a dynamic
// import only in review mode, so the live page never carries these people. Every change stays in memory.
// Requests made from the Inbox ("Create Advising request", sample mode) wait in sessionStorage under PENDING_KEY and
// are drawn here on every load of this tab (the sample keeps no other store).

import { addDays } from '../ui/calendar.js';
import { PENDING_KEY } from './advising.request.js';

export { PENDING_KEY };

const ADV = Object.freeze({
  maithili: { uid: 'adv-maithili', name: 'Maithili Rao' },
  kabir: { uid: 'adv-kabir', name: 'Kabir Sethi' },
  ananya: { uid: 'adv-ananya', name: 'Ananya Iyer' },
});
export const ADVISORS = Object.freeze(Object.values(ADV));

/** The sample, with dates counted back from today so it always reads as now. */
export function sampleCases(today) {
  const d = (n) => addDays(today, n);
  const p = (uid, name, stage, city, track) => ({ uid, name, stage, city, track });
  return [
    { id: 'a1', person: p('p-riya', 'Riya Kulkarni', 'Student', 'Pune', 'Technical AI Safety'), question: 'Should I do a masters abroad or join a lab in India first?', requested: d(-2), stage: 'requested', advisor: null, last: '', next: '', consent: true, notes: null, steps: [], meetings: [], checkins: [], milestones: [] },
    { id: 'a2', person: p('p-arjun', 'Arjun Mehta', 'Early career', 'Bengaluru', 'AI Governance'), question: 'I work in policy at a think tank. How do I move into AI governance work?', requested: d(-1), stage: 'requested', advisor: null, last: '', next: '', consent: true, notes: null, steps: [], meetings: [], checkins: [], milestones: [] },
    { id: 'a3', person: p('p-sneha', 'Sneha Pillai', 'Mid career', 'Kochi', 'Technical AI Safety'), question: 'Ten years in backend engineering. Where do my skills fit in safety?', requested: d(-30), stage: 'following', advisor: ADV.maithili, last: d(-16), next: d(-2), consent: true,
      notes: { kind: 'gdoc', href: 'https://docs.google.com/document/d/sample-sneha' },
      steps: [{ id: 's1', text: 'Read the ARENA chapter on evals', done: true }, { id: 's2', text: 'Write one page on a project idea', done: false }, { id: 's3', text: 'Apply to the next cohort', done: false }],
      meetings: [{ at: d(-16), note: 'mapped skills to evals work' }], checkins: [], milestones: [] },
    { id: 'a4', person: p('p-vikram', 'Vikram Desai', 'Student', 'Delhi', 'Technical AI Safety'), question: 'How do I pick between interpretability and evals for a first project?', requested: d(-50), stage: 'progressing', advisor: ADV.kabir, last: d(-6), next: d(1), consent: true,
      notes: { kind: 'doc', href: '/docs' },
      steps: [{ id: 's1', text: 'Replicate one interpretability result', done: true }, { id: 's2', text: 'Share the repository', done: true }],
      meetings: [{ at: d(-40), note: 'first call' }, { at: d(-6), note: 'reviewed the replication' }], checkins: [{ sent: d(-26), reply: true, how: 'good', seen: true }],
      milestones: [{ id: 'm1', kind: 'Started a project', at: d(-20), note: 'replication of a probing paper' }] },
    { id: 'a5', person: p('p-meera', 'Meera Joshi', 'Early career', 'Mumbai', 'AI Governance'), question: 'I want to write about AI policy for Indian readers. Where do I start?', requested: d(-70), stage: 'following', advisor: ADV.ananya, last: d(-14), next: d(3), consent: false,
      notes: null, steps: [{ id: 's1', text: 'Pitch one piece to a newsletter', done: false }],
      meetings: [{ at: d(-60), note: 'first call' }], checkins: [{ sent: d(-3), reply: true, how: 'stuck', seen: false }], milestones: [] },
    { id: 'a6', person: p('p-farhan', 'Farhan Siddiqui', 'Senior', 'Hyderabad', 'AI Governance'), question: 'I lead a data team. Is there a part time way to help?', requested: d(-120), stage: 'progressing', advisor: ADV.maithili, last: d(-10), next: d(5), consent: true,
      notes: { kind: 'gdoc', href: 'https://docs.google.com/document/d/sample-farhan' }, steps: [{ id: 's1', text: 'Mentor one hackathon team', done: true }],
      meetings: [{ at: d(-110), note: 'first call' }], checkins: [{ sent: d(-96), reply: true, how: 'good', seen: true }, { sent: d(-5), reply: true, how: 'changed', seen: false }],
      milestones: [{ id: 'm1', kind: 'Joined a cohort', at: d(-80), note: '' }, { id: 'm2', kind: 'Published', at: d(-9), note: 'a post on data governance' }] },
    { id: 'a7', person: p('p-ishita', 'Ishita Banerjee', 'Student', 'Kolkata', 'Technical AI Safety'), question: 'Can you look at my plan for the summer?', requested: d(-12), stage: 'matched', advisor: ADV.kabir, last: '', next: d(-1), consent: true,
      notes: null, steps: [], meetings: [], checkins: [], milestones: [] },
    { id: 'a8', person: p('p-rohan', 'Rohan Nair', 'Early career', 'Chennai', 'Technical AI Safety'), question: 'Should I take a research assistant role at a university?', requested: d(-200), stage: 'closed', advisor: ADV.ananya, last: d(-40), next: '', consent: true,
      notes: { kind: 'doc', href: '/docs' }, steps: [{ id: 's1', text: 'Accept the offer', done: true }],
      meetings: [{ at: d(-190), note: 'first call' }], checkins: [{ sent: d(-176), reply: true, how: 'good', seen: true }, { sent: d(-100), reply: true, how: 'good', seen: true }],
      milestones: [{ id: 'm1', kind: 'Applied', at: d(-150), note: '' }, { id: 'm2', kind: 'Got a role', at: d(-60), note: 'research assistant' }] },
  ];
}

/** A request made from an Inbox submission, as a new case. */
export function caseFromRequest(r, today, n) {
  const name = String(r?.name || '').slice(0, 80) || 'No name given';
  return {
    id: `new-${String(r?.id || n).replace(/[^\w-]/g, '').slice(0, 40) || n}`,
    person: { uid: `p-${String(r?.id || n).replace(/[^\w-]/g, '').slice(0, 40)}`, name, stage: String(r?.stage || '').slice(0, 40), city: String(r?.city || '').slice(0, 40), track: String(r?.track || '').slice(0, 40) },
    question: String(r?.question || '').slice(0, 600) || 'Asked for career advice.', requested: today, stage: 'requested', advisor: null, last: '', next: '', consent: false,
    notes: null, steps: [], meetings: [], checkins: [], milestones: [], source: 'inbox',
  };
}

function takePending(store, today) {
  try {
    const raw = store?.getItem(PENDING_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.slice(0, 20).map((r, i) => caseFromRequest(r, today, i)) : [];
  } catch {
    return [];
  }
}

export function mockSource({ state = '', today, store = globalThis.sessionStorage } = {}) {
  const cases = state === 'empty' ? [] : sampleCases(today);
  const ids = new Set(cases.map((c) => c.id));
  for (const c of takePending(store, today)) if (!ids.has(c.id)) cases.unshift(c);
  const find = (id) => cases.find((c) => c.id === id);
  const keep = (id, fn) => {
    const c = find(id);
    if (!c) throw new Error('No such case');
    const before = structuredClone(c);
    fn(c);
    return () => Object.assign(c, before);
  };
  return {
    mock: true,
    canEdit: true,
    advisors: ADVISORS,
    async cases() {
      if (state === 'error') throw new Error('sample error');
      return cases;
    },
    accept: (id, advisor) => keep(id, (c) => { c.stage = 'matched'; c.advisor = advisor || ADV.maithili; c.consent = true; }),
    decline: (id) => keep(id, (c) => { c.stage = 'closed'; }),
    refer: (id, advisor) => keep(id, (c) => { c.stage = 'matched'; c.advisor = advisor; }),
    setStage: (id, stage) => keep(id, (c) => { c.stage = stage; }),
    setNext: (id, iso) => keep(id, (c) => { c.next = iso; }),
    setNotes: (id, notes) => keep(id, (c) => { c.notes = notes; }),
    setStep: (id, step, done) => keep(id, (c) => { const s = c.steps.find((x) => x.id === step); if (s) s.done = done; }),
    addMilestone: (id, kind) => keep(id, (c) => { c.milestones.push({ id: `m${c.milestones.length + 1}`, kind, at: today, note: '' }); }),
    markSeen: (id) => keep(id, (c) => { for (const k of c.checkins) k.seen = true; }),
  };
}
