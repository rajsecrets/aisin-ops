// AISIN Slides, the sample (mockups/m15-slides, approved round 3). Only ?mock=1 reads this file (api.js loads it with
// import() inside the sample branch). The live path never shows it.
//
//   sampleDecks()        the deck list, each with its first slide
//   SAMPLE_LIVE          what the home's live hero starts from
//   sampleDeck(id)       a deck with every slide; the open evening has every type but the map (no official map yet)
//   samplePeople(n)      500 people across the hubs, seeded so a run looks the same each time
//   sampleAnswer(...)    what one simulated phone sends for a slide

export const SAMPLE_CODE = '482913';
export const HUBS = Object.freeze(['Bengaluru', 'Delhi', 'Mumbai', 'Online']);
const HUBW = [0.32, 0.24, 0.18, 0.26];
const FIRST = 'Meera Dev Lina Karan Priya Arjun Nisha Rahul Tara Om Kabir Ananya Zoya Harsh Yash Sneha Waqar Mohit Nikhil Arin Ira Veda Kiran Noor Avni Rohan Isha Aditi Farhan Sana'.split(' ');

const BY = {
  kavya: { uid: 'u-kavya', name: 'Kavya Iyer' },
  aditya: { uid: 'u-aditya', name: 'Aditya Rao' },
  priya: { uid: 'u-priya', name: 'Priya Das' },
  dev: { uid: 'u-dev', name: 'Dev Nair' },
};

const OPEN_EVENING = [
  // a poll of the hubs, not a map: the map slide has no official map of India drawn yet (audit 25 Nov U29), and the sample
  // never shows a placeholder
  { id: '1', type: 'poll', title: 'Where are you joining from tonight?', options: [...HUBS], w: [...HUBW], notes: '- Welcome everyone by place.\n- Two minutes, then move on.' },
  { id: '2', type: 'poll', title: 'Which risk should we discuss next week?', options: ['Misuse', 'Loss of control', 'Concentration of power', 'Jobs and the economy'], w: [0.28, 0.31, 0.27, 0.14], notes: '- Give it about ninety seconds.\n- If loss of control leads, link it to the next talk.' },
  { id: '3', type: 'scale', title: 'How sure are you that frontier AI will be safe by 2030?', lo: 'Not at all', hi: 'Completely', notes: 'Ask two people at each end of the scale why.' },
  { id: '4', type: 'cloud', title: 'One word: what worries you most about AI?', notes: 'Read the three biggest words out loud.' },
  { id: '5', type: 'qa', title: 'Ask the speakers anything', notes: 'Take the three questions with the most votes.' },
  { id: '6', type: 'quiz', title: 'Reading check: what did the governance paper propose first?', options: ['A global ban', 'Licences for frontier training runs', 'Open sourcing every model', 'No new rules'], correct: 1, secs: 20, notes: '' },
  { id: '7', type: 'spectrum', title: 'Who should decide how powerful AI is used?', left: 'Elected governments', right: 'The labs that build it', notes: 'Invite one person from each end to explain.' },
  { id: '8', type: 'shift', title: 'Should frontier labs pause until safety can be checked?', left: 'Pause now', right: 'Keep building', notes: '- Ask it now, and again at the end.\n- Do not discuss the answers yet.' },
  { id: '9', type: 'claims', title: 'Open source frontier models: risk or safeguard?', notes: 'Pick the claim with the most objections to discuss.' },
  { id: '10', type: 'quiet', title: 'A thought you have not said out loud yet', notes: 'Bring up one or two, read them kindly, never ask who wrote it.' },
  { id: '11', type: 'takeaway', title: 'One line you will take home tonight', notes: 'These save into the class doc.' },
];
const DECKS = [
  { id: 'open-evening', title: 'Cohort 2, open evening: who controls AI?', code: SAMPLE_CODE, theme: 'stage', track: '', klass: 'Open evening, 3 hubs and online', by: BY.kavya, used: 'Live now', live: true, slides: OPEN_EVENING },
  { id: 'c2-class3', title: 'Cohort 2, class 3: alignment', code: '305 118', theme: 'crimson', track: 'technical', klass: 'Cohort 2, Technical, class 3', by: BY.aditya, used: 'Tue 17 Nov', slides: [OPEN_EVENING[1], OPEN_EVENING[5], OPEN_EVENING[2], OPEN_EVENING[7]] },
  { id: 'gov-week4', title: 'Governance week 4: who audits the auditors?', code: '771 204', theme: 'teal', track: 'governance', klass: 'Cohort 2, Governance, week 4', by: BY.priya, used: 'Thu 12 Nov', slides: [OPEN_EVENING[6], OPEN_EVENING[8], OPEN_EVENING[9]] },
  { id: 'delhi-kickoff', title: 'Hackathon kickoff, Delhi', code: '640 552', theme: 'paper', track: '', klass: 'Hackathon, Delhi', by: BY.priya, used: 'Tue 3 Nov', slides: [OPEN_EVENING[0], OPEN_EVENING[3], OPEN_EVENING[1]] },
  { id: 'intro', title: 'Intro to AI safety', code: '118 930', theme: 'paper', track: '', klass: '', by: BY.dev, used: 'Not used yet', slides: [OPEN_EVENING[1], OPEN_EVENING[3], OPEN_EVENING[2], OPEN_EVENING[4]] },
];
const clean = (d) => ({ ...structuredClone(d), code: d.code.replace(/\s/g, ''), slides: d.slides.map(({ w, ...s }) => structuredClone(s)) });
// first: the deck's own first slide, which the Slides home draws as the deck's picture (S1 deck wall)
export const sampleDecks = () => DECKS.map((d) => ({ id: d.id, title: d.title, code: d.code.replace(/\s/g, ''), theme: d.theme, track: d.track, klass: d.klass, by: d.by, used: d.used, live: !!d.live, kinds: d.slides.map((s) => s.type), count: d.slides.length, first: clean(d).slides[0] }));
export const sampleDeck = (id) => { const d = DECKS.find((x) => x.id === id); return d ? clean(d) : null; };
/** the live deck as the Slides home first sees it: the slide the room is on, how many are in the room, how many answered */
export const SAMPLE_LIVE = Object.freeze({ deckId: 'open-evening', at: 0, here: 42, answered: 38 });
/** the poll's sample weights, kept out of the deck so the editor never sees them */
export const sampleWeights = (slideId) => OPEN_EVENING.find((s) => s.id === String(slideId))?.w || null;

// ---------- the room ----------
export function seeded(start = 7) {
  let seed = start;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const pickW = (w) => { let r = rand(), i = 0; for (; i < w.length - 1; i++) { r -= w[i]; if (r <= 0) break; } return i; };
  const gauss = () => { let u = 0; for (let i = 0; i < 6; i++) u += rand(); return u / 6; };
  return { rand, pickW, gauss };
}
export function samplePeople(n = 500, r = seeded(7)) {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: r.rand() < 0.62 ? FIRST[Math.floor(r.rand() * FIRST.length)] : '', hub: HUBS[r.pickW(HUBW)] }));
}

const QA = [
  ['Who decides if a frontier model is safe to release?', 'Who decides whether a model is safe to release', 'who decides if models are safe to release?', 'Who gets to decide a model is safe for release?'],
  ['Can evaluations catch deception in a model?', 'Can evals detect a model that is deceiving us?', 'can evaluations detect deception'],
  ['What can India do that the US and EU cannot?', 'What can India do differently from the US and EU?', 'what can india uniquely do on AI safety'],
  ['How do I start a career in AI safety from here?', 'How can I start working in AI safety from India?', 'how to start a career in ai safety'],
  ['Should open weights models be regulated?', 'Should we regulate open weight models?'],
  ['Is a pause even enforceable?', 'Can a pause be enforced at all?', 'how would anyone enforce a pause'],
  ['Do small models carry real risk?'], ['Who funds independent audits?', 'Who pays for independent audits of labs?'],
  ['Will AI take most jobs in ten years?'], ['Can interpretability scale to large models?'],
];
const CLOUD = [['Alignment', 'alignment', 'aligned', 'Align'], ['misuse', 'Misuse', 'misusing', 'mis-use'], ['regulation', 'Regulations', 'regulate'], ['power', 'Power', 'powerful'], ['jobs', 'Jobs', 'job'], ['trust'], ['evaluation', 'evals', 'Evals'], ['deepfake', 'deepfakes', 'Deep fake'], ['bias', 'biases', 'Biased'], ['government', 'governments', 'govt'], ['speed'], ['transparency'], ['control'], ['education'], ['safety'], ['accountability'], ['privacy'], ['India'], ['open source'], ['hope']];
const CLAIMS = [
  ['Risk', 'Open weights let anyone remove the safety training'], ['Safeguard', 'Outside researchers can only audit what they can run'], ['Safeguard', 'It spreads power away from a few companies'], ['Risk', 'Once released, a model can never be recalled'],
  ['Open', 'It depends on how capable the model is'], ['Risk', 'Fine tuning for misuse is cheap'], ['Safeguard', 'Indian startups cannot build without open models'], ['Open', 'We need a test before release, not a ban'],
  ['Risk', 'Bio and cyber uplift is the real worry'], ['Safeguard', 'Closed labs also leak'], ['Open', 'Thresholds should be public'], ['Safeguard', 'Open models help local languages'],
];
const THOUGHTS = ['I am not sure we can define safe before we pause anything', 'In India the bigger risk might be deployment with no evaluation', 'I worry I am too new to have a view', 'My company uses models nobody here has tested', 'I think the pause debate ignores the Global South', 'I changed my mind tonight and I am not sure why', 'Who checks the checkers?', 'I am scared and also excited, both at once'];
const TAKE = ['Pausing is a governance question, not only a technical one', 'Open weights help auditors and attackers equally', 'Evaluations need people from outside the labs', 'India can lead on evaluation in our own languages', 'Safety is a team sport', 'Ask who decides, every time', 'Small models matter too', 'I will read the governance paper this week', 'Audits need funding we do not have yet', 'Talk to one person outside tech about this'];
const PLACES = { Bengaluru: [0.36, 0.77], Delhi: [0.37, 0.3], Mumbai: [0.24, 0.6] };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** what person p (the i-th) sends for a slide. sum is the slide's live summary (Questions lifts and claims backing read it). */
export function sampleAnswer(slide, p, i, sum, r) {
  const { rand, pickW, gauss } = r;
  switch (slide.type) {
    case 'poll': return { i: pickW(sampleWeights(slide.id) || slide.options.map(() => 1 / slide.options.length)) };
    case 'quiz': { const ok = rand() < 0.64; const wrong = slide.options.map((_, k) => k).filter((k) => k !== slide.correct); return { i: ok ? slide.correct : wrong[Math.floor(rand() * wrong.length)], ms: Math.round(1500 + gauss() * 17000) }; }
    case 'scale': return clamp(Math.round(2 + gauss() * 8), 1, 10);
    case 'cloud': {
      if (rand() < 0.02) return ['damn this', 'www.spam.example', 'stupid question'][Math.floor(rand() * 3)];
      const g = CLOUD[Math.min(CLOUD.length - 1, Math.floor(rand() ** 1.8 * CLOUD.length))];
      return g[Math.floor(rand() * g.length)];
    }
    case 'map': { const c = PLACES[p.hub]; return c ? [clamp(c[0] + (gauss() - 0.5) * 0.08, 0, 1), clamp(c[1] + (gauss() - 0.5) * 0.08, 0, 1)] : [0.15 + rand() * 0.7, 0.15 + rand() * 0.75]; }
    case 'spectrum': return clamp(Math.round((rand() < 0.6 ? 30 : 68) + (gauss() - 0.5) * 50), 0, 99);
    case 'shift': return clamp(Math.round((sum?.phase === 'after' ? 42 : 62) + (gauss() - 0.5) * 60), 0, 99);
    case 'claims': {
      if (i < 60) { const c = CLAIMS[i % CLAIMS.length]; return { group: c[0], claim: c[1] + (i >= CLAIMS.length ? (i % 5 === 0 ? ', again' : ', agreed') : '') }; }
      const list = sum?.claims || [];
      return list.length ? { on: list[Math.floor(rand() ** 2 * list.length)].id, sup: rand() < 0.66 } : { group: 'Open', claim: 'It depends' };
    }
    case 'quiet': return THOUGHTS[i % THOUGHTS.length] + (i >= THOUGHTS.length ? ['', ' (from the back row)', ' (first time here)', ' (as a student)', ' (as a parent)'][i % 5] : '');
    case 'takeaway': return TAKE[i % TAKE.length];
    case 'qa': {
      const list = sum?.qs || [];
      if (!list.length || i % 4 === 0 || rand() < 0.12) { const g = QA[Math.min(QA.length - 1, Math.floor(rand() ** 1.4 * QA.length))]; return { text: g[Math.floor(rand() * g.length)] }; }
      return { up: list[Math.floor(rand() ** 2.2 * list.length)].id };
    }
    default: return null;
  }
}

/** 500 phones over about 19 seconds, plus repeat taps (8 in 100) that the one-answer rule stops */
export function sampleEvents(people, r, spread = 19000) {
  const ev = [];
  people.forEach((p, i) => { ev.push({ t: r.rand() ** 0.8 * spread, p, i }); if (r.rand() < 0.08) ev.push({ t: r.rand() * (spread + 1000), p, i, again: true }); });
  return ev.sort((a, b) => a.t - b.t);
}
