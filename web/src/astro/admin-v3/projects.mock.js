// Projects, sample mode only (?mock=1 on a test host): loaded by projects.client.js through a dynamic import, never in the
// live path. Generated here, never stored: AI Safety India's own projects (a few) and 2,000 cohort and hackathon
// projects, the reading queue of the signed-in reviewer, and People who opted in to help. Dates count back from today,
// so the sample never goes stale. Every change lives in memory until the page reloads.
//
//   mockSource({ state, me, today })   -> the source projects.client.js reads (the calls are listed in the client)
import * as VD from './projects.verdict.js';

const DAY = 864e5;
const RNG = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pick = (r, a) => a[Math.floor(r() * a.length)];
const back = (today, n) => new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
const istToday = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);

const P = (uid, name) => Object.freeze({ uid: `pj-${uid}`, name });
export const PEOPLE = Object.freeze([
  P('ananya', 'Ananya Iyer'), P('arjun', 'Arjun Mehta'), P('dev', 'Dev Malhotra'), P('harsh', 'Harsh Vardhan'), P('isha', 'Isha Kapoor'),
  P('kabir', 'Kabir Sethi'), P('karan', 'Karan Bhatia'), P('lina', 'Lina Thomas'), P('meera', 'Meera Nair'), P('mohit', 'Mohit Jain'),
  P('nikhil', 'Nikhil Rao'), P('nisha', 'Nisha Reddy'), P('om', 'Om Prakash'), P('priya', 'Priya Sharma'), P('rahul', 'Rahul Verma'),
  P('sneha', 'Sneha Pillai'), P('tara', 'Tara Menon'), P('waqar', 'Waqar Ahmed'), P('yash', 'Yash Gupta'), P('zoya', 'Zoya Khan'),
]);
const by = Object.fromEntries(PEOPLE.map((p) => [p.uid.slice(3), p]));
// the team who read projects (the signed-in person joins them)
const READERS = [P('aditya', 'Aditya Rao'), by.zoya, by.meera, by.priya];
export const MAITHILI = Object.freeze({ uid: 'maithili', name: 'Maithili' });

// From People: who chose to be visible and open to help. Two people did not opt in, so they are never suggested.
export const HELPERS = Object.freeze([
  { ...by.meera, line: 'Lawyer, technology policy. Open to mentoring', track: 'governance', can: ['mentoring'], optIn: true },
  { ...by.dev, line: 'Research engineer, interpretability. Open to collaborating', track: 'technical', can: ['collaborators', 'mentoring'], optIn: true },
  { ...by.ananya, line: 'ML engineer at a health startup. Open to mentoring', track: 'technical', can: ['mentoring'], optIn: true },
  { ...by.nikhil, line: 'Founder, small AI audit firm. Can share compute credits', track: 'technical', can: ['compute'], optIn: true },
  { ...by.tara, line: 'Product manager, alumna. Open to collaborating', track: 'both', can: ['collaborators'], optIn: true },
  { ...by.sneha, line: 'Public policy student. Open to collaborating', track: 'governance', can: ['collaborators'], optIn: true },
  { ...by.waqar, line: 'Cloud engineer', track: 'technical', can: ['compute', 'funding'], optIn: false },
  { ...by.om, line: 'Operations', track: 'both', can: ['funding'], optIn: false },
]);

export const SOURCES = Object.freeze([
  ['Cohort 1, Technical', 'cohort', 'technical'], ['Cohort 1, Governance', 'cohort', 'governance'], ['Cohort 2, Technical', 'cohort', 'technical'],
  ['Cohort 2, Governance', 'cohort', 'governance'], ['Cohort 3, Technical', 'cohort', 'technical'], ['Cohort 3, Governance', 'cohort', 'governance'],
  ['AI x Epistemics hackathon', 'hackathon', ''], ['Agent Attribution hackathon', 'hackathon', 'technical'], ['Threat Intel hackathon', 'hackathon', ''],
  ['Evaluation sprint, Bengaluru', 'hackathon', 'technical'],
]);
const VERBS = ['Red teaming', 'Evaluating', 'Mapping', 'Measuring', 'Auditing', 'Benchmarking', 'Explaining', 'Stress testing', 'Tracing', 'Documenting'];
const TOPICS = ['a Hindi health chatbot', 'jailbreaks in Bengali prompts', 'model cards for clinicians', 'AI use in district courts', 'hallucinations on Indian law', 'prompt injection in shopping agents', 'consent in school AI tools', 'misinformation in Tamil', 'deepfake detection tools', 'procurement rules for state AI', 'bias in loan approval models', 'agent tool use logs', 'open model licences', 'election misinformation', 'AI in public hiring', 'sycophancy in tutoring bots', 'data protection under the DPDP Act', 'compute governance in India', 'reward hacking in small agents', 'toxicity classifiers in Marathi'];
const PROBLEM = 'People ask models for help in their own language, and most safety tests are in English.\n\n- We collected 120 prompts\n- We tested 3 open models';
const DID = 'We ran each prompt **three times** and marked the unsafe answers.\n\n1. Two models refused well\n2. One model gave risky advice in 14 cases';
const NEEDS = ['mentoring', 'compute', 'funding', 'collaborators'];
const V = VD.VERDICTS.map((x) => x[0]);

function team(r, n) {
  const out = [];
  while (out.length < n) {
    const m = pick(r, PEOPLE);
    if (!out.some((x) => x.uid === m.uid)) out.push({ ...m, role: out.length ? 'Member' : 'Lead' });
  }
  return out;
}
const read = (verdict, at, note = '') => ({ verdict, at, note });

/** AI Safety India's own projects. */
function aisinProjects(today) {
  const t = (uids, roles) => uids.map((u, i) => ({ ...by[u], role: roles[i] || 'Member' }));
  return [
    { id: 'a1', title: 'Hackathon in a box', summary: 'Everything a new hub needs to run its first AI safety hackathon in one weekend.', track: 'both', stage: 'active', team: t(['priya', 'om', 'isha'], ['Owner', 'Ops', 'Comms']), mentor: READERS[0], needs: ['funding'], links: [{ label: 'Project doc', url: 'https://example.org/hackathon-in-a-box' }, { label: 'Checklist', url: 'https://example.org/checklist' }], visibility: 'members', updated: back(today, 12), history: [{ at: back(today, 22), text: 'Priya started it' }, { at: back(today, 12), text: 'Moved to Active' }] },
    { id: 'a2', title: 'Governance reading list for India', summary: 'A short, local reading list for policy people new to AI safety.', track: 'governance', stage: 'proposed', team: t(['meera', 'zoya'], ['Owner']), mentor: by.meera, needs: ['collaborators'], links: [{ label: 'Project doc', url: 'https://example.org/reading-list' }], visibility: 'members', updated: back(today, 41), history: [{ at: back(today, 41), text: 'Meera proposed it' }] },
    { id: 'a3', title: 'Evaluation sprint, Bengaluru', summary: 'Two weeks of small evals on Indian language models, written up for funders.', track: 'technical', stage: 'showcased', team: t(['dev', 'tara'], ['Owner']), mentor: READERS[0], needs: [], links: [{ label: 'Paper', url: 'https://example.org/eval-sprint-paper' }], visibility: 'public', updated: back(today, 25), history: [{ at: back(today, 50), text: 'Started' }, { at: back(today, 25), text: 'Showcased' }] },
    { id: 'a4', title: 'Facilitator handbook', summary: 'How we run a class: before, during and after, with templates.', track: 'both', stage: 'done', team: t(['isha', 'priya'], ['Owner']), mentor: by.priya, needs: [], links: [{ label: 'Project doc', url: 'https://example.org/handbook' }], visibility: 'members', updated: back(today, 18), history: [{ at: back(today, 18), text: 'Done' }] },
    { id: 'a5', title: 'Mapping AI use in district courts', summary: 'Where courts already use AI tools, and what could go wrong.', track: 'governance', stage: 'active', team: t(['lina', 'mohit'], ['Lead']), mentor: by.meera, needs: ['mentoring'], links: [{ label: 'Report', url: 'https://example.org/courts-report' }], visibility: 'members', updated: back(today, 6), promotedFrom: { id: 'c-courts', name: 'Cohort 1, Governance' }, history: [{ at: back(today, 30), text: 'Promoted from Cohort 1, Governance' }] },
  ].map((p) => ({ ...p, space: 'aisin', readers: [], reads: {}, submitted: p.updated }));
}

/** 2,000 cohort and hackathon projects. me: the signed-in reviewer, who has 12 to read, the ones waiting longest. */
export function cohortProjects(today, me, n = 2000) {
  const r = RNG(19);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const [name, kind, trk] = pick(r, SOURCES);
    const x = r();
    const stage = x < 0.42 ? 'submitted' : x < 0.66 ? 'reviewed' : x < 0.9 ? 'accepted' : x < 0.93 ? 'promoted' : 'declined';
    const d = Math.floor(r() * 85);
    const readers = [pick(r, READERS)];
    if (r() < 0.6) readers.push(pick(r, READERS.filter((q) => q !== readers[0])));
    const reads = {};
    const give = (who, verdict, k) => {
      reads[who.uid] = read(verdict, back(today, Math.max(0, d - 2 - k)));
    };
    if (stage === 'submitted' && r() < 0.4) give(readers[0], pick(r, V), 0);
    if (stage === 'reviewed') readers.forEach((w, k) => give(w, pick(r, V), k));
    if (stage === 'declined') readers.forEach((w, k) => give(w, pick(r, ['strong_no', 'no']), k));
    if (stage === 'accepted' || stage === 'promoted') readers.forEach((w, k) => give(w, pick(r, ['yes', 'strong_yes']), k));
    if ((stage === 'reviewed' || stage === 'accepted' || stage === 'promoted' || stage === 'declined') && readers.length < 2) {
      const w = READERS.find((q) => q !== readers[0]);
      readers.push(w);
      give(w, stage === 'declined' ? 'no' : pick(r, stage === 'reviewed' ? V : ['yes', 'strong_yes']), 1);
    }
    const tm = team(r, 1 + Math.floor(r() * 3));
    const links = r() < 0.7 ? [{ label: 'Repo', url: `https://example.org/repo/${i + 1}` }] : [];
    if (r() < 0.55) links.push({ label: pick(r, ['Slides', 'Report', 'Demo']), url: `https://example.org/write-up/${i + 1}` });
    out.push({
      id: `c${i + 1}`,
      space: 'cohort',
      title: `${pick(r, VERBS)} ${pick(r, TOPICS)}`,
      summary: '',
      source: { kind, name },
      track: trk || (r() < 0.5 ? 'technical' : 'governance'),
      stage,
      team: tm,
      needs: NEEDS.filter(() => r() < 0.22),
      links,
      problem: PROBLEM,
      did: DID,
      submitted: back(today, d),
      updated: back(today, stage === 'accepted' || stage === 'promoted' ? ((i + 1) * 13) % 70 : d),
      readers: readers.map((w) => w.uid),
      reads,
      visibility: 'members',
      history: [{ at: back(today, d), text: `Sent in from ${name}` }],
    });
  }
  // the reader's queue: twelve still to read, the ones waiting longest
  if (me?.uid) {
    out
      .filter((p) => (p.stage === 'submitted' || p.stage === 'reviewed') && VD.readersOf(p).length < 2)
      .sort((a, b) => a.submitted.localeCompare(b.submitted))
      .slice(0, 12)
      .forEach((p) => {
        if (!p.readers.includes(me.uid)) p.readers = [...p.readers.slice(0, 1), me.uid];
      });
  }
  // the courts project was promoted (it is a5 now)
  const c = out.find((p) => p.stage === 'accepted' && p.source.name === 'Cohort 1, Governance');
  if (c) Object.assign(c, { id: 'c-courts', title: 'Mapping AI use in district courts', stage: 'promoted', promotedTo: 'a5', updated: back(today, 6) });
  return out;
}

export function mockSource({ state = null, me = null, today = istToday() } = {}) {
  const fail = state === 'error';
  const empty = state === 'empty';
  const list = empty ? [] : [...aisinProjects(today), ...cohortProjects(today, me)];
  const byId = new Map(list.map((p) => [p.id, p]));
  let next = 1;
  const keep = (id, fn) => {
    const p = byId.get(id);
    if (!p) throw new Error('That project is no longer here');
    const was = structuredClone(p);
    fn(p);
    p.updated = today;
    return () => Object.assign(p, was);
  };
  const note = (p, text) => p.history.push({ at: today, text });
  return {
    mock: true,
    canEdit: true,
    today: () => today,
    async load() {
      if (fail) throw new Error('sample error');
      return { projects: list, helpers: empty ? [] : HELPERS, readers: [...READERS, ...PEOPLE], sources: SOURCES.map(([n, k]) => [n, k]), team: [...READERS, by.om, by.isha], maithili: MAITHILI };
    },
    async read(id, verdict, text = '') {
      if (VD.verdictRank(verdict) < 0) throw new Error('Pick one of the four reads');
      return keep(id, (p) => {
        p.reads = { ...p.reads, [me.uid]: read(verdict, today, String(text).slice(0, 200)) };
        if (p.stage === 'submitted' && VD.readersOf(p).length >= 2) p.stage = 'reviewed';
      });
    },
    async setStage(id, stage) {
      return keep(id, (p) => {
        p.stage = stage;
        note(p, `Moved to ${stage}`);
      });
    },
    async assign(ids, uids) {
      const undo = ids.map((id) => keep(id, (p) => (p.readers = [...uids])));
      return () => undo.forEach((u) => u());
    },
    async nudge(id) {
      return keep(id, (p) => note(p, 'Maithili checked in with the team'));
    },
    async introduce(id, uid) {
      return keep(id, (p) => note(p, `Maithili introduced ${HELPERS.find((h) => h.uid === uid)?.name || 'a helper'}`));
    },
    async promote(id, { owner, support, vis, link }) {
      const c = byId.get(id);
      if (!c || !VD.twoStrong(c)) throw new Error('This project is not ready to promote');
      const pid = `a${100 + next++}`;
      const links = [...c.links];
      if (link && !links.some((l) => l.url === link)) links.push({ label: 'Write up', url: link });
      const p = { ...structuredClone(c), id: pid, space: 'aisin', stage: 'active', summary: c.summary || `Promoted from ${c.source.name}.`, mentor: owner, needs: [...support], links, visibility: vis, promotedFrom: { id: c.id, name: c.source.name }, updated: today, history: [...c.history, { at: today, text: `Promoted from ${c.source.name}` }] };
      delete p.source;
      list.push(p);
      byId.set(pid, p);
      const was = { stage: c.stage, promotedTo: c.promotedTo };
      c.stage = 'promoted';
      c.promotedTo = pid;
      return {
        id: pid,
        undo: () => {
          list.splice(list.indexOf(p), 1);
          byId.delete(pid);
          Object.assign(c, was);
        },
      };
    },
    async add(p) {
      const id = `${p.space === 'aisin' ? 'a' : 'c'}n${next++}`;
      const rec = { ...p, id, submitted: today, updated: today, history: [{ at: today, text: p.space === 'aisin' ? 'Proposed' : `Sent in from ${p.source?.name || 'a cohort'}` }] };
      list.push(rec);
      byId.set(id, rec);
      return { id, undo: () => (list.splice(list.indexOf(rec), 1), byId.delete(id)) };
    },
  };
}
