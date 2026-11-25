// Admin Feedback (G17): the ?mock=1 sample, from mockups/cohort-admin/DATA.md and slide 49. "Now" is Tue 1 Dec 2026,
// 9:40 pm IST: Cohort 2, week 3; Groups A and D met tonight (forms still open), B, C, E and F meet later this week.
// Week 2 is complete, so its summaries are waiting. Fictional people only; nothing here is sent anywhere.
//
//   mockInput({ as, state, cohortId })   as: 'owner' | 'operator' | 'facilitating' (an operator with feedback who
//   leads Group A) | 'reports'; state: 'full' | 'ask' | 'low' | 'off' | 'empty' | 'none'
//   mockPreview(input, digestId | { groupId })   what digestPreview (G12) returns for the sample

const HOME = 'Asia/Kolkata';
const H = 3600 * 1000;
const D = 24 * H;
// Tue 1 Dec 2026, 21:40 IST = 16:10 UTC
export const MOCK_NOW = Date.UTC(2026, 11, 1, 16, 10);
export const MOCK_COHORT = 'mock-cohort-2';

const people = {
  priya: { name: 'Priya Sharma' },
  rahul: { name: 'Rahul Desai' },
  nisha: { name: 'Nisha Verma' },
  sana: { name: 'Sana Khan' },
  dhruv: { name: 'Dhruv Patel' },
  leela: { name: 'Leela Rao' },
  ananya: { name: 'Ananya Kulkarni' },
  fatima: { name: 'Fatima Sheikh' },
  rohan: { name: 'Rohan Mehta' },
  tara: { name: 'Tara Bhatt' },
  hira: { name: 'Hira Rizvi' },
  kabir: { name: 'Kabir Singh' },
  meera: { name: 'Meera Iyer' },
  zoya: { name: 'Zoya Ali' },
};

// id, name, track, facilitators, members, start of session 1 (UTC ms)
const GROUPS = [
  ['grp-a', 'Group A', 'technical', ['priya'], 8, Date.UTC(2026, 10, 17, 13, 30)], // Tue 7:00 pm IST
  ['grp-b', 'Group B', 'technical', ['rahul'], 8, Date.UTC(2026, 10, 18, 14, 30)], // Wed 8:00 pm
  ['grp-c', 'Group C', 'technical', ['priya', 'nisha'], 8, Date.UTC(2026, 10, 19, 14, 0)], // Thu 7:30 pm
  ['grp-d', 'Group D', 'governance', ['sana'], 6, Date.UTC(2026, 10, 17, 14, 30)], // Tue 8:00 pm
  ['grp-e', 'Group E', 'governance', ['dhruv'], 6, Date.UTC(2026, 10, 22, 5, 0)], // Sun 10:30 am
  ['grp-f', 'Group F', 'governance', ['leela'], 6, Date.UTC(2026, 10, 21, 10, 30)], // Sat 4:00 pm
];

// sent counts and scores per group for sessions 1, 2, 3 (session 3 only for A and D so far)
const SENT = {
  'grp-a': [[8, 8.4, 8.9], [7, 8.6, 9.0], [6, 8.7, 9.1]],
  'grp-b': [[7, 7.9, 8.2], [8, 8.1, 8.4]],
  'grp-c': [[8, 8.8, 8.6], [6, 8.2, 8.5]],
  'grp-d': [[6, 8.0, 8.8], [5, 8.3, 8.7], [3, 8.4, 8.5]],
  'grp-e': [[5, 7.6, 8.0], [4, 7.4, 7.9]],
  'grp-f': [[5, 8.1, 8.3], [2, 6.5, 7.0]],
};

const WORDS = [
  // sessionKey, uid, values, extras
  ['grp-a_3', 'ananya', { better: 'More time for the exercise would help, we ran out before the last question.', worked: 'The breakout was the best part.' }],
  ['grp-a_3', 'tara', { worked: 'Priya kept everyone talking. Good pace.', docs: 'Could we get the reading a day earlier?' }],
  ['grp-a_3', 'kabir', { other: 'One person talked over everyone for most of the call.' }, { hidden: true, hiddenReason: 'About another participant. Talk to the facilitator instead.' }],
  ['grp-d_3', 'fatima', { worked: 'Sana explained the reading really clearly. The breakout was the best part.' }],
  ['grp-d_3', 'rohan', { better: 'Audio dropped twice on the facilitator side, might be worth a headset.' }],
  ['grp-d_3', 'hira', { worked: 'Loved the debate format.' }, { private: 'I felt uncomfortable with a comment in the chat. Can someone from the team call me?' }],
  ['grp-f_2', 'meera', { better: 'Started ten minutes late and we rushed the end.' }],
  ['grp-f_2', 'zoya', { worked: 'Small group, everyone spoke.' }],
  ['grp-a_2', 'ananya', { worked: 'Clear agenda, I knew what to read.' }],
  ['grp-c_2', 'rohan', { better: 'Two facilitators talking at once at the start.' }],
];

function sessionsAndAnswers(state) {
  const sessions = [];
  for (const [gid, , , , size, first] of GROUPS) {
    for (let k = 1; k <= 6; k++) {
      const startsAt = first + (k - 1) * 7 * D;
      const id = `${gid}_s${k}`;
      const closesAt = startsAt + 6 * H;
      const row = SENT[gid][k - 1];
      const started = startsAt <= MOCK_NOW;
      let sent = started && row ? row[0] : 0;
      if (state === 'low' && gid === 'grp-d' && k === 2) sent = 2;
      sessions.push({
        id,
        groupId: gid,
        number: k,
        startsAt,
        status: started ? (closesAt <= MOCK_NOW ? 'Held' : 'Live') : 'Scheduled',
        window: started ? { state: closesAt <= MOCK_NOW ? (k < 3 ? 'Final' : 'Closed') : 'Open', closesAt } : { state: 'NotOpen', closesAt },
        expected: started ? size : 0,
        sent,
        scores: started && row && sent ? { value: row[1], facilitation: row[2] } : null,
      });
    }
  }
  const answers = WORDS.map(([key, uid, values, extra = {}], i) => {
    const [gid, k] = key.split('_');
    const sessionId = `${gid}_s${k}`;
    return { answerId: `${sessionId}_${uid}`, sessionId, uid, name: people[uid].name, values, hidden: false, version: 1 + (i % 3), ...extra };
  });
  return { sessions, answers };
}

function digestsFor(state) {
  const built = Date.UTC(2026, 10, 29, 4, 30); // Sun 29 Nov, 10:00 am IST
  if (state === 'ask') {
    return [
      { id: 'grp-a_2026-11-29', groupId: 'grp-a', state: 'ToApprove', label: 'Session 2', answerCount: 7, sentCount: 0, builtAt: built },
      { id: 'grp-b_2026-11-29', groupId: 'grp-b', state: 'ToApprove', label: 'Session 2', answerCount: 8, sentCount: 0, builtAt: built },
      { id: 'grp-c_2026-11-29', groupId: 'grp-c', state: 'ToApprove', label: 'Session 2', answerCount: 6, sentCount: 0, builtAt: built },
      { id: 'grp-d_2026-11-29', groupId: 'grp-d', state: 'ToApprove', label: 'Session 2', answerCount: 5, sentCount: 0, builtAt: built },
      { id: 'grp-e_2026-11-29', groupId: 'grp-e', state: 'ToApprove', label: 'Session 2', answerCount: 4, sentCount: 0, builtAt: built },
      { id: 'grp-f_2026-11-29', groupId: 'grp-f', state: 'RolledOver', label: 'Session 2', answerCount: 2, sentCount: 0, builtAt: built },
    ];
  }
  return [
    { id: 'grp-a_2026-11-29', groupId: 'grp-a', state: 'Sent', label: 'Session 2', answerCount: 7, sentCount: 1, builtAt: built },
    { id: 'grp-b_2026-11-29', groupId: 'grp-b', state: 'Sent', label: 'Session 2', answerCount: 8, sentCount: 1, builtAt: built },
    { id: 'grp-c_2026-11-29', groupId: 'grp-c', state: 'Ready', label: 'Session 2', answerCount: 6, sentCount: 0, builtAt: built },
    { id: 'grp-d_2026-11-29', groupId: 'grp-d', state: state === 'low' ? 'RolledOver' : 'Sent', label: 'Session 2', answerCount: state === 'low' ? 2 : 5, sentCount: state === 'low' ? 0 : 1, builtAt: built },
    { id: 'grp-e_2026-11-29', groupId: 'grp-e', state: 'ToApprove', label: 'Session 2', answerCount: 4, sentCount: 0, builtAt: built },
    { id: 'grp-f_2026-11-29', groupId: 'grp-f', state: 'RolledOver', label: 'Session 2', answerCount: 2, sentCount: 0, builtAt: built },
  ];
}

const VIEWERS = {
  owner: { uid: 'mock-owner', role: 'admin', powers: [], leads: [] },
  // the shell's sample operator (Tara Menon): attendance and reports, no feedback power: counts and nameless words
  operator: { uid: 'mock-operator', role: 'operator', powers: ['people', 'groups', 'sessions', 'attendance', 'approve', 'reports'], leads: [] },
  // an operator with the Feedback power who also leads Group A (LOGIC case 18): no names on Group A
  facilitating: { uid: 'mock-priya', role: 'operator', powers: ['feedback', 'approve', 'settings'], leads: ['grp-a', 'grp-c'] },
  reports: { uid: 'mock-reports', role: 'operator', powers: ['reports'], leads: [] },
};

export function mockInput({ as = 'owner', state = 'full', cohortId = MOCK_COHORT } = {}) {
  const mode = state === 'ask' ? 'AskFirst' : state === 'off' ? 'Off' : 'Automatic';
  const cohort = {
    id: cohortId,
    name: 'Cohort 2',
    status: 'Running',
    tracks: [
      { id: 'technical', name: 'Technical AI Safety' },
      { id: 'governance', name: 'AI Governance' },
    ],
    settings: { windows: {}, automations: { 'auto.digest': mode } },
    settingsVersion: 4,
  };
  const viewer = VIEWERS[as] || VIEWERS.owner;
  const other = cohortId !== MOCK_COHORT;
  if (state === 'empty' || other) {
    return { now: MOCK_NOW, homeZone: HOME, zone: HOME, viewer, cohort: { ...cohort, name: other ? 'This cohort' : cohort.name, status: 'Planning' }, groups: [], sessions: [], answers: [], digests: [], people };
  }
  const groups = GROUPS.map(([id, name, trackId, fac]) => ({ id, name, trackId, facilitatorUids: fac }));
  if (state === 'none') {
    const { sessions } = sessionsAndAnswers(state);
    const later = sessions.map((s) => ({ ...s, startsAt: s.startsAt + 21 * D, status: 'Scheduled', window: { state: 'NotOpen' }, expected: 0, sent: 0, scores: null }));
    return { now: MOCK_NOW, homeZone: HOME, zone: HOME, viewer, cohort, groups, sessions: later, answers: [], digests: [], people };
  }
  const { sessions, answers } = sessionsAndAnswers(state);
  return { now: MOCK_NOW, homeZone: HOME, zone: HOME, viewer, cohort, groups, sessions, answers, digests: digestsFor(state), people };
}

// What digestPreview returns for the sample: the shape of digest.js digestPreview, built from the sample answers
export function mockPreview(input, ref) {
  const d = typeof ref === 'string' ? input.digests.find((x) => x.id === ref) : null;
  const groupId = d?.groupId || ref?.groupId;
  const g = input.groups.find((x) => x.id === groupId);
  if (!g) throw new Error('not-found');
  const number = d ? Number(/\d+/.exec(d.label || '')?.[0]) || 2 : 3;
  const s = input.sessions.find((x) => x.groupId === groupId && x.number === number);
  const words = input.answers.filter((a) => a.sessionId === s?.id);
  const shown = words.filter((a) => !a.hidden);
  const pick = (f) => shown.map((a) => a.values[f]).filter(Boolean).sort();
  const count = d ? d.answerCount : s?.sent || 0;
  const enough = count >= 4;
  return {
    digest: {
      id: d?.id || null,
      state: d?.state || 'Draft',
      label: d?.label || `Session ${number}`,
      sessionNumbers: [number],
      answerCount: count,
      minAnswers: 4,
      enough,
      scores: enough && s?.scores ? { ...s.scores } : null,
      worked: enough ? pick('worked') : [],
      better: enough ? pick('better') : [],
      other: enough ? pick('other') : [],
      prepLine: enough ? 'Most often 30 to 60 min' : '',
      hiddenLeftOut: words.length - shown.length,
      skipReason: '',
    },
    recipients: g.facilitatorUids.map((uid) => ({
      uid,
      name: input.people[uid]?.name || '',
      zone: HOME,
      due: d?.state === 'Sent' ? '' : 'Sun 6 Dec, 10:00 am IST',
      sent: d?.state === 'Sent' ? 'Sun 29 Nov, 10:00 am IST' : '',
    })),
    settings: { mode: input.cohort.settings.automations['auto.digest'], cadence: 'weekly', day: 'sun', hour: '10:00', testMode: false },
    zone: HOME,
  };
}
