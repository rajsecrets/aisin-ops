// node --test src/astro/member/cohort-facilitator.test.mjs   The facilitator dashboard (task T28): the server view
// (buildView, buildDigest, the callable with a fake Firestore), the page's pure view part (between the "view start"
// and "view end" markers) and house rules on the page files. Fakes only: no Firebase, no clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDigest, buildView, facilitatorCallables, FacilitatorError, nextWeekdayAt, shortName } from './cohort-facilitator.server.js';

const DIR = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(DIR, f), 'utf8');
const page = read('cohort-facilitator.main.html');
const part = page.slice(page.indexOf('// --- view start'), page.indexOf('// --- view end'));
const V = await import(`data:text/javascript,${encodeURIComponent(part)}`);

const H = 3600e3;
const D = 24 * H;
// Test data only: a Tuesday session 1 at 7:00 pm IST (13:30 UTC)
const T0 = Date.parse('2026-12-15T13:30:00Z');
const ME = 'me';
const members = (p) => Array.from({ length: 8 }, (_, i) => `${p}${i + 1}`);
const cohort = { id: 'c1', name: 'Sample cohort', tracks: [{ id: 'technical', name: 'Technical AI Safety' }], settings: {} };
const record = { cohortId: 'c1', uid: ME, role: 'facilitator', status: 'Active', trackId: 'technical' };
const gA = { id: 'gA', cohortId: 'c1', trackId: 'technical', name: 'Group A', status: 'Running', facilitatorUids: [ME], memberUids: members('a'), schedule: { tz: 'Asia/Kolkata' }, calendar: { meetLink: 'https://meet.google.com/abc-defg-hij', cohost: 'added' } };
const gC = { id: 'gC', cohortId: 'c1', trackId: 'technical', name: 'Group C', status: 'Running', facilitatorUids: [ME, 'nisha'], memberUids: members('c'), schedule: { tz: 'Asia/Kolkata' }, calendar: { meetLink: 'https://meet.google.com/xyz', cohost: 'fallback' } };
const sess = (id, groupId, number, start, status, extra = {}) => ({ id, cohortId: 'c1', groupId, number, startsAt: start, durationMin: 120, status, version: 1, checkInDeadlineAt: start + 30 * H, ...extra });
const held = { result: 'Held', by: ME, at: 0 };
const sessions = () => [
  sess('a1', 'gA', 1, T0, 'Held', { checkIn: held }),
  sess('a2', 'gA', 2, T0 + 7 * D, 'Held', { checkIn: held }),
  sess('a3', 'gA', 3, T0 + 14 * D, 'Ended'),
  sess('a4', 'gA', 4, T0 + 21 * D, 'Scheduled'),
  sess('c1s1', 'gC', 1, T0 + 2 * D + 30 * 60e3, 'Held', { checkIn: held }),
  sess('c1s2', 'gC', 2, T0 + 9 * D + 30 * 60e3, 'Held', { checkIn: held }),
  sess('c1s3', 'gC', 3, T0 + 16 * D + 30 * 60e3, 'Scheduled', { visitorUids: ['b1'], docId: 'doc-c3' }),
];
const NOW = T0 + 14 * D + 2 * H + 10 * 60e3; // 9:10 pm IST, ten minutes after session 3 of Group A ended
const names = { a1: 'Ananya Kapoor', a2: 'Dev Nair', a3: 'Harsh Rao', a4: 'Lina Moore', a5: 'Nikhil Joshi', a6: 'Om Shah', a7: 'Tara Bose', a8: 'Yash Khan', nisha: 'Nisha Verma', b1: 'Sneha Patel' };
const people = () => {
  const p = {};
  for (const u of [...members('a'), ...members('c'), 'nisha', 'b1']) p[u] = { name: names[u] || `Person ${u.toUpperCase()}`, tz: 'Asia/Kolkata', status: 'OnTrack' };
  p.a4.tz = 'Europe/London';
  p.a7.status = 'AtRisk';
  p.b1.groupId = 'gB';
  return p;
};
const marks = () => {
  const m = {};
  for (const u of members('a')) for (const k of [1, 2]) m[`${u}_${k}`] = { value: 'Attended', final: true };
  m.a4_1 = { value: 'AttendedElsewhere', final: true };
  m.a7_2 = { value: 'Missed', final: true };
  return m;
};
const digests = () => [
  { id: 'gA_w1', groupId: 'gA', sessionIds: ['a1'], sessionNumbers: [1], state: 'Sent', answerCount: 6, scores: { value: 8.64, facilitation: 9 }, quotes: ['The breakout was the best part.'], sentAt: T0 + 5 * D },
  { id: 'gA_w2', groupId: 'gA', sessionIds: ['a2'], sessionNumbers: [2], state: 'Sent', answerCount: 7, scores: { value: 8.2, facilitation: 8.7 }, quotes: ['More time, please.'], themes: [{ text: 'Ran over time', tone: 'warn' }], sentAt: T0 + 12 * D },
  { id: 'gC_w2', groupId: 'gC', sessionIds: ['c1s1', 'c1s2'], sessionNumbers: [1, 2], state: 'Sent', answerCount: 9, scores: { value: 7.9 }, quotes: [], sentAt: T0 + 12 * D },
];
const input = (o = {}) => ({ now: NOW, uid: ME, zone: 'Asia/Kolkata', cohort, record, me: { name: 'Priya Sharma' }, groups: [gA, gC], sessions: sessions(), people: people(), marks: marks(), sent: { a3: 5 }, away: {}, windows: {}, digests: digests(), groupNames: { gB: 'Group B' }, ...o });

// ---------- buildView ----------

test('header: greeting, eyebrow with cohort and track, the zone, the switch for two groups', () => {
  const v = buildView(input());
  assert.equal(v.state, 'dashboard');
  assert.equal(v.hello, 'Hi Priya');
  assert.equal(v.eyebrow, 'Facilitator, Sample cohort, Technical AI Safety');
  assert.equal(v.zoneAbbr, 'IST');
  assert.deepEqual(v.groups.map((g) => g.label), ['Group A, Tue', 'Group C, Thu']);
});

test('check-in due: one card for the class that just ended, with the live form count', () => {
  const v = buildView(input());
  assert.equal(v.due.length, 1);
  const d = v.due[0];
  assert.equal(d.sessionId, 'a3');
  assert.equal(d.title, 'Group A, Class 3');
  assert.equal(d.when, 'ended 9:00 pm IST');
  assert.match(d.formLine, /^Feedback form open until Wed 30 Dec, 1:00 am IST\. 5 of 8 sent so far\.$/);
  assert.equal(d.lowShare, '');
  assert.match(d.moved, /result=Moved/);
  assert.match(d.notHeld, /result=NotHeld/);
});

test('check-in due: not before endAt minus 15 minutes, and opens at it', () => {
  const s3 = T0 + 14 * D;
  assert.equal(buildView(input({ now: s3 + 104 * 60e3, sessions: sessions().map((s) => (s.id === 'a3' ? { ...s, status: 'Live' } : s)) })).due.length, 0);
  const v = buildView(input({ now: s3 + 105 * 60e3, sessions: sessions().map((s) => (s.id === 'a3' ? { ...s, status: 'Live' } : s)) }));
  assert.equal(v.due.length, 1);
  assert.equal(v.due[0].when, 'ends 9:00 pm IST');
});

test('G-A4: a low form share asks "Was it held?" before Held', () => {
  const v = buildView(input({ sent: { a3: 1 } }));
  assert.equal(v.due[0].lowShare, 'Only 1 of 8 sent the form. Was it held?');
});

test('Unconfirmed: still due before the deadline, with the late line; gone after it', () => {
  const s = sessions().map((x) => (x.id === 'a3' ? { ...x, status: 'Unconfirmed' } : x));
  const v = buildView(input({ sessions: s, now: T0 + 14 * D + 7 * H }));
  assert.match(v.due[0].late, /^Please check in by .+ IST\. After that it counts as held\.$/);
  assert.match(v.due[0].formLine, /^Feedback form closed\. 5 of 8 sent it\.$/);
  assert.equal(buildView(input({ sessions: s, now: T0 + 14 * D + 31 * H })).due.length, 0);
});

test('a check-in that can still change shows once, with Change; Not held asks for a new date', () => {
  const s = sessions().map((x) => (x.id === 'a3' ? { ...x, status: 'NotHeld', checkIn: { result: 'NotHeld', by: ME, at: NOW - 60e3 } } : x));
  const v = buildView(input({ sessions: s }));
  assert.equal(v.due.length, 0);
  const c = v.checked.find((x) => x.sessionId === 'a3');
  assert.match(c.text, /^Group A, Class 3: checked in as not held\. Pick a new date by .+ IST\. After that the team picks one\.$/);
  assert.equal(c.action, 'Pick a new date');
  assert.match(c.href, /kind=move/);
});

test('next classes: one per group, co-facilitator, Join as co-host, doc, substitute, move, visitors', () => {
  const v = buildView(input());
  assert.deepEqual(v.next.map((n) => n.sessionId), ['c1s3', 'a4']);
  const c = v.next[0];
  assert.equal(c.rel, 'In 2 days');
  assert.equal(c.title, 'Group C, Thu 31 Dec, 7:30 pm IST');
  assert.equal(c.meta, 'Class 3, Technical AI Safety, 8 people, 2 hours, with Nisha V.');
  assert.deepEqual(c.actions.map((a) => a.label), ['Join the call', 'Class doc', 'Need a substitute']);
  assert.deepEqual(c.visitors, ['Sneha P., visitor from Group B']);
  assert.match(c.move, /kind=move&session=c1s3/);
  assert.equal(v.next[1].actions[0].label, 'Join as co-host');
});

test('move: not offered inside move.minNoticeHours', () => {
  const start = T0 + 16 * D + 30 * 60e3;
  const v = buildView(input({ now: start - 60 * 60e3 }));
  assert.equal(v.next.find((n) => n.sessionId === 'c1s3').move, '');
});

test('a class I cover as a substitute: shown as Covering, no move or substitute buttons, never in the grid', () => {
  const cover = { ...sess('x5', 'gX', 5, T0 + 15 * D, 'Scheduled'), substituteUids: [ME] };
  const gX = { id: 'gX', name: 'Group X', facilitatorUids: ['someone'], memberUids: members('x') };
  const v = buildView(input({ sessions: [...sessions(), cover], coverGroups: { gX } }));
  const n = v.next.find((x) => x.sessionId === 'x5');
  assert.equal(n.covering, true);
  assert.match(n.meta, /You are covering this one/);
  assert.equal(n.move, '');
  assert.ok(!n.actions.some((a) => a.label === 'Need a substitute'));
  assert.ok(!v.attendance.some((a) => a.groupId === 'gX'));
});

test('X20: an open window shows counts only; names only after the digest covering that session', () => {
  const v = buildView(input());
  const a = v.attendance.find((x) => x.groupId === 'gA');
  assert.deepEqual(a.cols.slice(0, 4).map((c) => c.state), ['shown', 'shown', 'counts', 'future']);
  assert.equal(a.cols[2].count, '5 of 8');
  for (const r of a.rows) assert.equal(r.cells[2].mark, 'h');
  assert.match(a.notes[0], /^Class 3: 5 of 8 sent the form so far\. Open until .+ IST\.$/);
});

test('X20: a closed window waits for the digest; a rolled over digest keeps names hidden', () => {
  const later = T0 + 14 * D + 8 * H;
  let a = buildView(input({ now: later })).attendance[0];
  assert.equal(a.cols[2].state, 'counts');
  assert.match(a.notes[0], /^Class 3: 5 of 8 sent the form\. Their answers go into the feedback summary on Sun 3 Jan, 10:00 am IST, without names\.$/);
  const rolled = [...digests(), { id: 'gA_w3', groupId: 'gA', sessionIds: ['a3'], sessionNumbers: [3], state: 'RolledOver', answerCount: 3 }];
  a = buildView(input({ now: later + 5 * D, digests: rolled })).attendance[0];
  assert.equal(a.cols[2].state, 'counts');
  const done = [...digests(), { id: 'gA_w3', groupId: 'gA', sessionIds: ['a3'], sessionNumbers: [3], state: 'Skipped', answerCount: 3 }];
  a = buildView(input({ now: later + 5 * D, digests: done })).attendance[0];
  assert.equal(a.cols[2].state, 'shown');
});

test('X20 with the digest Off: names show at the digest hour after the window closes', () => {
  const off = { ...cohort, settings: { automations: { 'auto.digest': 'Off' } } };
  const closed = T0 + 14 * D + 7 * H;
  assert.equal(buildView(input({ cohort: off, now: closed, digests: [] })).attendance[0].cols[2].state, 'counts');
  const sunday = nextWeekdayAt(closed, 'Asia/Kolkata', 'sun', '10:00');
  assert.equal(buildView(input({ cohort: off, now: sunday, digests: [] })).attendance[0].cols[2].state, 'shown');
  assert.equal(buildView(input({ cohort: off })).digest.nextText, 'The feedback summary is off for this cohort.');
});

test('grid rows: short names, each zone, At risk, marks from forms, sorted by name', () => {
  const a = buildView(input()).attendance[0];
  assert.deepEqual(a.rows.map((r) => r.name), ['Ananya K.', 'Dev N.', 'Harsh R.', 'Lina M.', 'Nikhil J.', 'Om S.', 'Tara B.', 'Yash K.']);
  const lina = a.rows.find((r) => r.name === 'Lina M.');
  assert.equal(lina.zone, 'GMT');
  assert.deepEqual(lina.cells.slice(0, 2).map((c) => c.mark), ['o', 'd']);
  const tara = a.rows.find((r) => r.name === 'Tara B.');
  assert.equal(tara.risk, true);
  assert.equal(tara.cells[1].mark, 'x');
  assert.equal(a.when, 'Tue 7:00 pm IST');
  assert.equal(buildView(input()).attendance[1].when, 'Thu 7:30 pm IST, with Nisha V.');
});

test('grid: a Not held session is its own column; the next instance of that number replaces it', () => {
  const s = sessions().map((x) => (x.id === 'a2' ? { ...x, status: 'NotHeld' } : x));
  assert.equal(buildView(input({ sessions: s })).attendance[0].cols[1].state, 'notHeld');
  const again = [...s, sess('a2b', 'gA', 2, T0 + 10 * D, 'Held', { checkIn: held })];
  assert.equal(buildView(input({ sessions: again, digests: [...digests(), { groupId: 'gA', sessionIds: ['a2b'], state: 'Sent', answerCount: 5 }] })).attendance[0].cols[1].state, 'shown');
});

test('digest: sent ones newest first, scores of 10, no names; rolled over ones say so without a number', () => {
  const rolled = [...digests(), { id: 'gA_w3', groupId: 'gA', sessionIds: ['a3'], sessionNumbers: [3], state: 'RolledOver', answerCount: 3 }];
  const dg = buildView(input({ digests: rolled })).digest;
  assert.equal(dg.items.length, 3);
  assert.equal(dg.items[0].title, 'Group A, Class 2');
  assert.equal(dg.items.find((i) => i.groupId === 'gC').title, 'Group C, Classes 1 and 2');
  assert.equal(dg.items.find((i) => i.title === 'Group A, Class 1').value, '8.6');
  assert.match(dg.items[0].meta, /^7 answers, sent Sun 27 Dec, 7:00 pm IST$/);
  assert.deepEqual(dg.waiting.map((w) => w.text), ['Group A, Class 3: not enough answers yet. They go into the next summary.']);
  assert.match(dg.nextText, /^Next feedback summary: Sun 3 Jan, 10:00 am IST\.$/);
  assert.equal(dg.min, 4);
});

test('digest: a sent digest under the minimum is never shown; Ask me first says the team looks first', () => {
  const few = [{ groupId: 'gA', sessionIds: ['a1'], sessionNumbers: [1], state: 'Sent', answerCount: 3, quotes: ['x'] }];
  assert.equal(buildView(input({ digests: few })).digest.items.length, 0);
  const ask = { ...cohort, settings: { automations: { 'auto.digest': 'AskFirst' } } };
  assert.match(buildView(input({ cohort: ask })).digest.nextText, /, after the team has looked at it\.$/);
});

test('digest: only the groups I lead, not the ones I cover', () => {
  const v = buildView(input({ groups: [gA], digests: digests() }));
  assert.ok(v.digest.items.every((i) => i.groupId === 'gA'));
});

test('states: not a facilitator, ended, pool, empty', () => {
  assert.equal(buildView(input({ record: null })).state, 'notFacilitator');
  assert.equal(buildView(input({ record: { ...record, status: 'Past' } })).state, 'ended');
  assert.equal(buildView(input({ record: { ...record, status: 'Pool' }, groups: [], sessions: [] })).state, 'pool');
  assert.equal(buildView(input({ record: { ...record, status: 'Confirmed' }, groups: [], sessions: [] })).state, 'empty');
});

test('times follow the facilitator zone: a London facilitator reads GMT', () => {
  const v = buildView(input({ zone: 'Europe/London' }));
  assert.equal(v.due[0].when, 'ended 3:30 pm GMT');
  assert.equal(v.next[0].groupTime, "7:30 pm IST, the group's time");
});

test('shortName', () => {
  assert.equal(shortName('Ananya Kapoor'), 'Ananya K.');
  assert.equal(shortName('Madonna'), 'Madonna');
  assert.equal(shortName(''), 'A member');
});

// ---------- buildDigest ----------

test('buildDigest: under the minimum rolls over; averages; hidden and void left out; docs never quoted; sorted', () => {
  assert.deepEqual(buildDigest([{ values: { value: 9 } }], { minAnswers: 4 }), { state: 'RolledOver', answerCount: 1 });
  const a = [
    { values: { value: 9, facilitation: 10, worked: 'Zebra debate', docs: 'reading list broken' } },
    { values: { value: 8, facilitation: 9, better: 'Apples earlier' } },
    { values: { value: 7, facilitation: 8, other: 'Secret' }, hiddenFromFacilitator: true },
    { values: { value: 10, facilitation: 10 } },
    { values: { value: 1, worked: 'void one' }, void: true },
  ];
  const d = buildDigest(a, { minAnswers: 4 });
  assert.equal(d.state, 'Ready');
  assert.equal(d.answerCount, 4);
  assert.deepEqual(d.scores, { value: 8.5, facilitation: 9.3 });
  assert.deepEqual(d.quotes, ['Apples earlier', 'Zebra debate']);
  assert.ok(!JSON.stringify(d).includes('uid'));
});

// ---------- the callable with a fake Firestore ----------

function fakeDb(data) {
  const docOf = (path) => {
    const i = path.lastIndexOf('/');
    const col = path.slice(0, i);
    const id = path.slice(i + 1);
    const v = data[col]?.[id];
    return { exists: v !== undefined, id, data: () => structuredClone(v) };
  };
  const coll = (name, wheres = []) => ({
    where: (f, op, v) => coll(name, [...wheres, [f, op, v]]),
    async get() {
      const docs = Object.entries(data[name] || {})
        .filter(([, d]) => wheres.every(([f, op, v]) => (op === '==' ? d[f] === v : op === 'array-contains' ? (d[f] || []).includes(v) : op === 'in' ? v.includes(d[f]) : false)))
        .map(([id, d]) => ({ id, data: () => structuredClone(d) }));
      return { docs };
    },
  });
  return { doc: (path) => ({ get: async () => docOf(path) }), collection: (name) => coll(name) };
}

function store() {
  const p = people();
  const data = { members: {}, users: {}, groups: { gA, gC, gB: { id: 'gB', cohortId: 'c1', name: 'Group B', facilitatorUids: ['x'], memberUids: ['b1'] } }, sessions: {}, marks: {}, answers: {}, visits: {}, digests: {}, windows: {}, cohorts: { c1: cohort } };
  data.members[`c1_${ME}`] = record;
  data.users[ME] = { name: 'Priya Sharma', tz: 'Asia/Kolkata' };
  for (const [u, x] of Object.entries(p)) {
    data.users[u] = { name: x.name };
    data.members[`c1_${u}`] = { cohortId: 'c1', uid: u, role: 'participant', status: x.status, tz: x.tz, groupId: x.groupId };
  }
  for (const s of sessions()) data.sessions[s.id] = s;
  for (const [key, m] of Object.entries(marks())) {
    const [u, k] = key.split('_');
    data.marks[`c1_${u}_${k}`] = { cohortId: 'c1', uid: u, number: Number(k), ...m };
  }
  for (const u of ['a1', 'a2', 'a3', 'a5', 'a6']) data.answers[`a3_${u}`] = { sessionId: 'a3', uid: u, void: false, values: { worked: 'PRIVATE WORDS' } };
  data.answers.a3_a8 = { sessionId: 'a3', uid: 'a8', void: true, values: {} };
  data.visits.a3_a4 = { hostSessionId: 'c1s3', state: 'Booked' };
  for (const d of digests()) data.digests[d.id] = d;
  return data;
}

test('callable: signed out is refused; a bad cohort id is refused', async () => {
  const { facilitatorDashboard } = facilitatorCallables({ db: fakeDb(store()), now: () => NOW, org: { homeZone: 'Asia/Kolkata' } });
  await assert.rejects(facilitatorDashboard({ data: {} }), (e) => e instanceof FacilitatorError && e.code === 'unauthenticated');
  await assert.rejects(facilitatorDashboard({ auth: { uid: ME }, data: { cohortId: '../x' } }), (e) => e.code === 'invalid');
});

test('callable: reads my groups and builds the view; counts answers without reading words; away members are not expected', async () => {
  const { facilitatorDashboard } = facilitatorCallables({ db: fakeDb(store()), now: () => NOW, org: { homeZone: 'Asia/Kolkata' } });
  const v = await facilitatorDashboard({ auth: { uid: ME }, data: { zone: 'Asia/Kolkata' } });
  assert.equal(v.state, 'dashboard');
  assert.equal(v.hello, 'Hi Priya');
  assert.equal(v.due[0].formLine.endsWith('5 of 7 sent so far.'), true);
  assert.equal(v.attendance[0].cols[2].count, '5 of 7');
  assert.equal(v.attendance[0].rows.find((r) => r.name === 'Tara B.').risk, true);
  assert.deepEqual(v.next[0].visitors, ['Sneha P., visitor from Group B']);
  const json = JSON.stringify(v);
  assert.ok(!json.includes('PRIVATE WORDS'));
  for (const u of ['a1', 'a2', 'c1', 'nisha', 'b1']) assert.ok(!json.includes(`"${u}"`), `uid ${u} leaked`);
});

test('callable: someone who is not a facilitator gets notFacilitator; uses count() when the SDK has it', async () => {
  const db = fakeDb(store());
  const { facilitatorDashboard } = facilitatorCallables({ db, now: () => NOW, org: { homeZone: 'Asia/Kolkata' } });
  assert.equal((await facilitatorDashboard({ auth: { uid: 'a1' }, data: {} })).state, 'notFacilitator');
  let counted = 0;
  const wrap = (q) => ({ where: (...a) => wrap(q.where(...a)), get: () => q.get(), count: () => ({ get: async () => { counted++; const n = (await q.get()).docs.length; return { data: () => ({ count: n }) }; } }) });
  const db2 = { doc: db.doc, collection: (n) => (n === 'answers' ? wrap(db.collection(n)) : db.collection(n)) };
  const v = await facilitatorCallables({ db: db2, now: () => NOW, org: { homeZone: 'Asia/Kolkata' } }).facilitatorDashboard({ auth: { uid: ME }, data: {} });
  assert.ok(counted > 0);
  assert.equal(v.attendance[0].cols[2].count, '5 of 7');
});

// ---------- the page's view part ----------

test('page view: the dashboard renders all four parts, escaped', () => {
  const v = buildView(input({ me: { name: '<b>Priya</b>' } }));
  const html = V.viewHtml(v);
  // calm pass (apple-pass-2): the due check-in question is the title; the greeting is a small line with the face
  assert.match(html, /<span id="fd-hello">Hi &lt;b&gt;Priya&lt;\/b&gt;<\/span>/);
  assert.match(html, /<h1 class="cm-title" id="fd-h" tabindex="-1">Did the class happen\?<\/h1>/);
  assert.match(html, /Check-in due/);
  assert.match(html, /data-held="a3"/);
  assert.match(html, /Who came, from feedback forms/);
  assert.match(html, /<caption class="vh">Who came to Group A, from feedback forms<\/caption>/);
  assert.match(html, /Feedback, nameless/);
  assert.match(html, /Why nameless/);
  assert.match(html, /aria-pressed="true"><span class="fd-long">Both my groups<\/span><span class="fd-short" aria-hidden="true">Both<\/span>/);
  assert.match(html, /<span class="fd-short" aria-hidden="true">A, Tue<\/span>/);
  assert.match(html, /<p class="cm-small fd-hi"><span class="fd-face" id="fd-face"><\/span><span id="fd-hello">/);
  assert.match(html, /rel="noopener" target="_blank">Join the call</);
});

test('page view: a low share puts the question on the Held button', () => {
  const html = V.dueHtml(buildView(input({ sent: { a3: 1 } })).due[0]);
  assert.match(html, /data-low="Only 1 of 8 sent the form\. Was it held\?"/);
  assert.match(html, /Yes, it was held/);
});

test('page view: hidden cells say why to screen readers; other states have one card', () => {
  const html = V.gridHtml(buildView(input()).attendance[0]);
  assert.match(html, /<span class="vh">Shown in the next feedback summary, without names<\/span>/);
  for (const state of ['empty', 'pool', 'ended', 'notFacilitator']) {
    const out = V.viewHtml({ state, hello: 'Hi Priya', eyebrow: 'Facilitator', cohorts: [] });
    assert.equal((out.match(/class="fd-card"/g) || []).length, 1, state);
  }
  assert.equal(V.switchHtml([{ id: 'gA', label: 'Group A, Tue' }]), '');
  assert.equal(V.errorText('nope'), 'That did not save. Please try again.');
});

// ---------- house rules ----------

test('no em or en dashes in any T28 file', () => {
  const dash = new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`);
  for (const f of ['cohort-facilitator.main.html', 'cohort-facilitator.css', 'cohort-facilitator.ts', 'cohort-facilitator.server.js', 'cohort-facilitator.test.mjs', 'INTEGRATION-T28.md']) {
    assert.ok(!dash.test(read(f)), f);
  }
  assert.ok(!dash.test(JSON.stringify(buildView(input()))));
});

test('the page: review states are off on the live site, and no hard-coded dates in the server view', () => {
  assert.match(page, /if \(\/\*IS_LIVE_HOST\*\/false\) \['mock'/); // member/data.ts writes in the one list of live hosts
  assert.ok(!/20\d\d-\d\d-\d\d/.test(read('cohort-facilitator.server.js')));
  assert.ok(!/20\d\d-\d\d-\d\d/.test(page));
});

test('W7: marks come only from T24 marks/ (the old attendance/ path is not read; REVIEW-CODE-2 M4, C20)', async () => {
  const s = store();
  s.attendance = {};
  for (const [k, m] of Object.entries(s.marks)) s.attendance[k.replace(/_(\d+)$/, '_s$1')] = m;
  s.marks = {};
  const { facilitatorDashboard } = facilitatorCallables({ db: fakeDb(s), now: () => NOW, org: { homeZone: 'Asia/Kolkata' } });
  const old = await facilitatorDashboard({ auth: { uid: ME }, data: { zone: 'Asia/Kolkata' } });
  const t = facilitatorCallables({ db: fakeDb(store()), now: () => NOW, org: { homeZone: 'Asia/Kolkata' } });
  const now = await t.facilitatorDashboard({ auth: { uid: ME }, data: { zone: 'Asia/Kolkata' } });
  assert.notDeepEqual(old.attendance[0].rows.map((r) => r.cells), now.attendance[0].rows.map((r) => r.cells));
});

test('U56: the facilitator lines separate with commas like the Admin, never middle dots (the server source and the page)', () => {
  for (const f of ['cohort-facilitator.server.js', 'cohort-facilitator.main.html']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8').split('\n').filter((l) => !/const SYM = /.test(l)).join('\n');
    assert.doesNotMatch(src, / · /, `${f} joins words with a middle dot`);
  }
});
