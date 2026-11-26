// The samples (?mock=1) agree with each other: one "today", one story of Cohort 2, who the sample person is by the same
// as= words on every page, and the small fixes from the independent walk (Decisions without the power, "Not now").
// Not in package.json yet: add web/src/astro/admin-v3/sample.consistency.test.mjs to the "test" list.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mockApi as groupsApi, mockData } from '../admin-v2/groups.mock.js';
import { checkBoard, makeCtx } from '../admin-v2/groups.model.js';
import { MOCK_NOW as FEEDBACK_NOW } from '../admin-v2/feedback.mock.js';
import { mockBackend, mockNow } from '../admin-v2/people.mock.js';
import { MOCK_NOW as TODAY_NOW } from '../admin-v2/today.mock.js';
import { mockInput } from '../admin-v2/today.mock.js';
import { mockApi as docsApi } from '../docs/docs.mock.js';
import { makeApi, sample as formsSample } from '../forms/api.js';
import { sampleAs, frameReview } from '../suite/suite.frame.js';
import { mockDecisionsApi } from './decisions.client.js';
import { esc } from '../../static/esc.js';
import * as DV from './decisions.view.js';
import { eventsFor, mockSource as hackathonsSource } from './hackathons.mock.js';
import * as H from './hackathons.playbook.js';
import { runningGroups } from './groups.mock.js';
import { SAMPLE as IMPACT } from './impact.mock.js';
import { SAMPLE_DAY, SAMPLE_NOW, atOffset, dayOffset, daysFrom, installSampleClock } from './sample.today.js';
import { COHORT2, isRunning } from './sample.story.js';
import { sampleBadges } from './shell.sample.js';

const here = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const istDay = (ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);

// ---------- one today ----------

test('the one sample day is Tue 1 Dec 2026, 9:40 pm IST, and every dated sample reads it', async () => {
  assert.equal(SAMPLE_DAY, '2026-12-01');
  assert.equal(new Date(SAMPLE_NOW).toISOString(), '2026-12-01T16:10:00.000Z');
  assert.equal(istDay(SAMPLE_NOW), SAMPLE_DAY);
  assert.equal(dayOffset(0), SAMPLE_DAY);
  assert.equal(dayOffset(13), '2026-12-14');
  assert.equal(atOffset(1) - SAMPLE_NOW, 86400000);
  assert.equal(daysFrom('2026-11-18', SAMPLE_DAY), 13);
  // the pages that wrote their own day before: Today, Feedback, People and Classes (its Tuesday), Hackathons, Forms, Docs
  assert.equal(+new Date(TODAY_NOW), SAMPLE_NOW, 'Today');
  assert.equal(FEEDBACK_NOW, SAMPLE_NOW, 'Feedback');
  assert.equal(istDay(mockNow(SAMPLE_NOW)), SAMPLE_DAY, 'Classes and People: the Tuesday of the sample week is the sample day');
  assert.equal(mockNow(SAMPLE_NOW), SAMPLE_NOW, 'Classes and People: the same moment as Today, 9:40 pm');
  const hs = hackathonsSource();
  assert.equal(hs.today(), SAMPLE_DAY, 'Hackathons');
  assert.equal(istDay(formsSample().form.closesAt) > SAMPLE_DAY, true, 'Forms: closes after the sample day');
  assert.equal(formsSample().form.closesAt, formsSample(SAMPLE_NOW + 12345).form.closesAt, 'Forms: the close time is fixed, never from the real clock');
  assert.equal(formsSample().form.closesAt, formsSample().form.closesAt);
});

test('Hackathons keeps the write-up distances from its day: nothing moves on the playbook day, three events move together', async () => {
  assert.deepEqual(eventsFor(H.TODAY).map((e) => e.d), H.EVENTS.map((e) => e.d));
  const moved = eventsFor(SAMPLE_DAY);
  for (const [i, e] of moved.entries()) {
    assert.equal(daysFrom(SAMPLE_DAY, e.d), daysFrom(H.TODAY, H.EVENTS[i].d), `${e.id} keeps its distance`);
    assert.equal(new Date(`${e.d}T00:00Z`).getUTCDay() !== undefined, true);
  }
  const events = await hackathonsSource().events();
  assert.ok(daysFrom(SAMPLE_DAY, events[0].d) < 0, 'AI x Epistemics is past (Impact says it was held)');
  assert.ok(daysFrom(SAMPLE_DAY, events[1].d) > 0, 'Agent Attribution is still to come (Impact says not held yet)');
  assert.equal(IMPACT.hackathons.find((h) => h.name === events[0].name).held, true);
  assert.equal(IMPACT.hackathons.find((h) => h.name === events[1].name).held, false);
});

test('Docs sample times are fixed from the sample day', async () => {
  const api = docsApi(new URLSearchParams('mock=1&as=owner'));
  const docs = await api.listDocs();
  const week3 = docs.find((d) => d.id === 's_g4w3');
  assert.ok(week3.sessionStartsAt > SAMPLE_NOW && week3.sessionStartsAt - SAMPLE_NOW < 3 * 86400000, 'the class is within three days of the sample day');
  assert.equal(week3.updatedAt, SAMPLE_NOW - 2 * 60000);
});

// the clock install: written into the page's head as text by the layout, so it is a plain function with no outer name
function fakeWindow() {
  return { Date }; // the real Date on a stand-in window: installing changes only the stand-in
}

test('installSampleClock: review mode only, starts at the sample moment and keeps running', () => {
  const off = fakeWindow();
  assert.equal(installSampleClock(off, '?mock=1', false), false, 'a host without review mode');
  assert.equal(installSampleClock(off, '', true), false, 'no mock=1');
  assert.equal(installSampleClock(off, '?mock=0', true), false);
  assert.equal(installSampleClock(null, '?mock=1', true), false, 'no window');
  assert.ok(Math.abs(off.Date.now() - Date.now()) < 5000, 'the clock is the real one until review mode asks');
  const on = fakeWindow();
  assert.equal(installSampleClock(on, '?mock=1&as=owner', true), true);
  const a = on.Date.now();
  assert.ok(Math.abs(a - SAMPLE_NOW) < 5000, 'starts at the sample moment');
  assert.ok(Math.abs(+new on.Date() - SAMPLE_NOW) < 5000, 'new Date() with no argument too');
  assert.equal(new on.Date(2020, 0, 1).getFullYear(), 2020, 'a date with arguments is untouched');
  assert.equal(on.Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 1));
  assert.equal(new on.Date('2026-12-01T00:00:00Z').getTime(), Date.UTC(2026, 11, 1));
  assert.ok(new on.Date() instanceof on.Date);
  // a date the browser makes itself (structuredClone) is still "instanceof Date": the Classes sample's fake database broke when it was not
  assert.ok(structuredClone(new on.Date()) instanceof on.Date, 'a cloned date');
  assert.ok(new Date() instanceof on.Date, 'a real date');
  assert.ok(new on.Date() instanceof Date, 'and the other way round');
  assert.equal(typeof on.Date(), 'string', 'Date() with no new is the text of now');
  assert.equal(installSampleClock(on, '?mock=1', true), true, 'a second call changes nothing');
  assert.ok(on.Date.now() >= a && on.Date.now() - a < 2000, 'the clock runs on, it is not frozen');
});

test('installSampleClock can be written into a page as text and still works there', () => {
  const text = installSampleClock.toString();
  assert.match(text, /^function installSampleClock\(/);
  const w = fakeWindow();
  new Function('win', `${text}; installSampleClock(win, '?mock=1', true);`)(w);
  assert.ok(Math.abs(w.Date.now() - SAMPLE_NOW) < 5000);
});

// ---------- one story of Cohort 2 ----------

test('the story adds up', () => {
  assert.equal(COHORT2.accepted + COHORT2.waitlisted + COHORT2.declined, COHORT2.applied);
  assert.equal(COHORT2.decided, COHORT2.applied);
  assert.equal(COHORT2.participants + COHORT2.facilitators, COHORT2.accepted);
  assert.ok(COHORT2.started <= COHORT2.accepted);
  assert.equal(COHORT2.finished, null, 'nobody has finished: Impact keeps "Not known yet"');
  assert.equal(COHORT2.groups, COHORT2.groupNames.length);
  assert.equal(isRunning({ id: 'mock-cohort-2' }), true);
  assert.equal(isRunning({ id: 'x', status: 'Running' }), true);
  assert.equal(isRunning({ id: 'mock-cohort-3', status: 'Applications open' }), false);
  assert.equal(isRunning(null), false);
});

test('Impact reads the story for Cohort 2 and keeps its honesty rule', () => {
  const c2 = IMPACT.cohorts.find((c) => c.id === 'c2');
  assert.deepEqual([c2.applied, c2.accepted, c2.started, c2.finished], [COHORT2.applied, COHORT2.accepted, COHORT2.started, null]);
  assert.equal(IMPACT.alumni.c2, null);
  assert.equal(c2.week, COHORT2.week);
});

test('People: the 42 participants and 7 facilitators are the 49 people of the story', async () => {
  const api = mockBackend({ as: 'owner', now: SAMPLE_NOW });
  const r = await api.listPeople({ cohortId: 'mock-cohort-2', tab: 'participants', filter: null, trackId: null, view: 'checklist', q: '', cursor: null, limit: 25 });
  assert.equal(r.counts.participants, COHORT2.participants);
  assert.equal(r.counts.facilitators, COHORT2.facilitators);
  assert.equal(r.counts.participants + r.counts.facilitators, COHORT2.accepted);
});

DV.useEscape(esc);

test('Decisions for the running cohort say what the story says: 342 decided, 49 + 23 + 270, every letter sent', async () => {
  const D = JSON.parse(readFileSync(new URL('../admin-v2/decisions.mock.json', import.meta.url), 'utf8'));
  const api = mockDecisionsApi(D, 'done');
  const ov = await api.overview();
  const m = DV.buildModel(ov, { now: SAMPLE_NOW, people: {}, cohort: 'Cohort 2' });
  assert.deepEqual([m.tiles.accepted, m.tiles.waitlisted, m.tiles.rejected], [COHORT2.accepted, COHORT2.waitlisted, COHORT2.declined]);
  assert.equal(m.decided, COHORT2.decided);
  assert.equal(m.decided, COHORT2.applied);
  assert.equal(m.missing, 0);
  assert.equal(m.lastSent.total, COHORT2.decided);
  assert.equal(m.next, null, 'nothing waits to be sent');
  const html = DV.lettersNote(m);
  assert.match(html, /342 of 342 decided\. Every letter is sent\./);
  assert.doesNotMatch(html, /R\.\./, 'a name that ends in a full stop does not get two');
  // the review step is still there for the cohort that has not sent its letters
  const ready = DV.buildModel(await mockDecisionsApi(D, 'ready').overview(), { now: SAMPLE_NOW, people: {}, cohort: 'Cohort 3' });
  assert.ok(ready.next, 'state=ready keeps the letters to send');
});

test('Decisions: someone without the power gets the plain message and no toolbar', () => {
  assert.equal(DV.gateBarHtml('no-access'), '');
  assert.equal(DV.gateBarHtml('error'), '');
  const html = DV.renderGate('no-access');
  assert.match(html, /Decide places/);
  assert.doesNotMatch(html, /Preview the letters|Send letters/);
  const client = here('./decisions.client.js');
  assert.match(client, /bar\.innerHTML = V\.gateBarHtml\(kind\)/, 'the gate draws no tab strip and no buttons');
  assert.match(client, /bar\.hidden = true/);
  assert.match(client, /bar\.hidden = false/, 'the page shows the bar again when it draws');
});

test('Groups: Cohort 2 (running) has six published groups A to F with all 42 placed; the cohort still being set up keeps the suggestion', async () => {
  const base = mockData({ now: SAMPLE_NOW });
  assert.ok(base.groups.some((g) => g.status === 'Suggested'), 'the sample itself is a suggestion (the Cohort 3 view)');
  const d = runningGroups(base);
  assert.deepEqual(d.groups.map((g) => g.name), COHORT2.groupNames.map((l) => `Group ${l}`));
  assert.ok(d.groups.every((g) => g.status === 'Published'));
  const placed = d.groups.flatMap((g) => g.memberUids);
  assert.equal(new Set(placed).size, placed.length, 'nobody twice');
  const everyone = d.people.filter((p) => p.role === 'participant').map((p) => p.uid);
  assert.equal(everyone.length, COHORT2.participants);
  // the People sample's cast and groups (audit 25 Nov): the same ids, so a name on Groups opens that person on People; the
  // one person People shows as not placed waits here too
  assert.ok(everyone.every((u) => u.startsWith('seed-mock-cohort-2-p')), 'the People sample ids');
  assert.ok(placed.length >= COHORT2.participants - 2, `${placed.length} placed`);
  assert.ok(d.people.some((p) => p.uid === 'seed-mock-cohort-2-p0001' && p.name === 'Ananya Krishnan'), 'the first person of People, by id and name');
  assert.ok(d.groups.every((g) => g.memberUids.length <= g.capacity));
  assert.ok(d.groups.every((g) => g.facilitatorUids.length >= 1), 'every group has a facilitator');
  // the same six groups Today lists
  const today = mockInput({ as: 'admin', zone: 'home', state: 'full' });
  const names = Object.values(Object.values(today.data)[0].groups || {}).map((g) => g.name || g.label).filter(Boolean);
  assert.equal(names.length, COHORT2.groups);
  assert.deepEqual(names.map((n) => String(n).replace(/^Group /, '')).sort(), COHORT2.groupNames);
  assert.equal(base.groups.length, 5, 'the input is not changed');
  // the page marks "misses classes 1, 2, 3, 4, 5 and 6" in red for anyone whose free hours do not fit their group: in a running
  // cohort that is a few people at most, never the ten who were waiting (the first try put them in a group at random)
  const data = await groupsApi(d).load({ cohortId: d.cohort.id });
  const issues = checkBoard({ groups: data.groups }, makeCtx(data));
  const clashes = [...issues.values()].flatMap((i) => i.clashes);
  assert.ok(clashes.length <= 3, `${clashes.length} people miss classes in the running sample`);
  const client = here('./groups.client.js');
  assert.match(client, /isRunning\(/);
});

// ---------- who the sample person is, by the same words on every page ----------

test('Docs and Forms read the Admin words: owner, operator, reviewer, outsider', async () => {
  const rv = frameReview('?mock=1', 'localhost', []);
  for (const w of ['owner', 'operator', 'reviewer', 'outsider']) for (const kind of ['docs', 'forms']) assert.equal(sampleAs(`?mock=1&as=${w}`, kind, rv), w);
  const forms = (as) => makeApi({ search: `?mock=1&as=${as}`, hostname: 'localhost' });
  assert.equal(await forms('owner').isAdmin(), true);
  for (const w of ['outsider', 'shared', 'operator', 'reviewer']) assert.equal(await forms(w).isAdmin(), false, `${w} cannot make a form`);
  assert.equal((await forms('owner').listForms()).length, 3);
  assert.equal((await forms('outsider').listForms()).length, 3, 'a person a form was shared with sees the shared forms');
  for (const w of ['operator', 'reviewer']) assert.deepEqual(await forms(w).listForms(), [], `${w} holds no Forms power: nothing of the team's forms`);
  const docs = async (as) => (await docsApi(new URLSearchParams(`mock=1&as=${as}`)).listDocs()).map((d) => d.id);
  const owner = await docs('owner');
  assert.ok(owner.length >= 7 && owner.includes('t1'), 'the owner sees every doc and the template');
  assert.deepEqual(await docs('admin'), owner, 'the old word means the same person');
  const op = await docs('operator');
  assert.ok(op.length > 0 && op.length <= owner.length, 'the operator with the Docs power reads the cohort docs');
  assert.deepEqual(await docs('reviewer'), [], 'a reviewer holds no Docs power and is in no group: no doc of the team');
  assert.deepEqual(await docs('outsider'), await docs('member'), 'an outsider is a person who is not on the team: a member');
  assert.equal(docsApi(new URLSearchParams('mock=1&as=nobody')).me.uid, 'kavya', 'a word nobody knows is the member');
});

test('the sidebar badge counts only what the person can act on', () => {
  const all = { today: { n: 4, urgent: true }, people: { n: 64 } };
  assert.deepEqual(sampleBadges('owner', 'mock-cohort-3', all), all);
  assert.deepEqual(sampleBadges('operator', 'mock-cohort-2', all), all);
  assert.deepEqual(sampleBadges('reviewer', 'mock-cohort-3', all), {}, 'the reviewer: Today says nothing needs you, so no 4');
  assert.deepEqual(sampleBadges('outsider', 'mock-cohort-3', all), {});
  assert.deepEqual(sampleBadges(undefined, 'x', undefined), {});
});

// ---------- Today: Not now ----------

test('Today: "Not now" is reachable by keyboard and on every screen that cannot point', () => {
  const css = here('./today.css');
  assert.match(css, /\.ax-today \.ax-notnow:focus-visible \{[^}]*opacity: 1[^}]*pointer-events: auto/, 'focus on the button itself shows it');
  assert.match(css, /@media \(hover: none\), \(pointer: coarse\), \(any-pointer: coarse\) \{[^}]*\.ax-today \.ax-notnow \{[^}]*position: static[^}]*opacity: 1[^}]*pointer-events: auto/, 'a touch screen always shows it, under the words and not over them');
  const shared = readFileSync(new URL('../../styles/admin-v3.css', import.meta.url), 'utf8');
  assert.match(shared, /\.ax-row:hover \.ax-notnow, \.ax-row:focus-within \.ax-notnow \{ opacity: 1; pointer-events: auto; \}/, 'the row shows it for a pointer and for focus on the row');
});

// ---------- one week of classes (audit 25 Nov: U01, U02, U33, U46, U55) ----------

test('the pages agree on the week: the same group has the same day, time, track and facilitator on Today, Calendar and Groups', async () => {
  const { GROUPS, FACILITATORS, TRACKS, classStart, timeText, weekOfDay } = await import('./sample.cohort.js');
  const { sampleEvents } = await import('./calendar.mock.js');
  const T = await import('../meet/time.js');
  const facName = (k) => FACILITATORS[k].name;
  const istClock = (ms) => timeText(new Date(ms + 5.5 * 3600000).toISOString().slice(11, 16));
  // Today
  const today = mockInput({ as: 'admin', zone: 'home', state: 'full' });
  const c2 = Object.values(today.data)[0];
  const todayPeople = today.people;
  // Calendar, in the week of the sample day
  const cal = sampleEvents(SAMPLE_DAY).filter((e) => e.kind === 'class');
  // Groups
  const board = runningGroups(mockData({ now: SAMPLE_NOW }));
  const boardName = (uid) => board.people.find((p) => p.uid === uid)?.name;
  for (const g of GROUPS) {
    const t = c2.groups.find((x) => x.name === g.name);
    assert.ok(t, `Today has ${g.name}`);
    assert.deepEqual([t.trackId, t.schedule.weekday, t.schedule.startLocal], [g.track, g.weekday, g.start], `Today: ${g.name}`);
    assert.deepEqual(t.facilitatorUids.map((u) => todayPeople[u]?.name), g.facilitators.map(facName), `Today: who leads ${g.name}`);
    const b = board.groups.find((x) => x.name === g.name);
    assert.ok(b, `Groups has ${g.name}`);
    assert.deepEqual([b.schedule.weekday, b.schedule.startLocal, b.schedule.durationMin], [g.weekday, g.start, 120], `Groups: ${g.name}`);
    assert.equal(b.trackId, g.track === 'technical' ? 'tech' : 'gov', `Groups: the track of ${g.name}`);
    assert.deepEqual(b.facilitatorUids.map(boardName), g.facilitators.map(facName), `Groups: who leads ${g.name}`);
    const c = cal.filter((e) => e.group === g.name);
    assert.equal(c.length, 6, `Calendar: six classes of ${g.name}`);
    for (const e of c) {
      assert.equal(e.start, classStart(g.letter, e.session), `Calendar: ${g.name} class ${e.session}`);
      assert.equal(e.track, TRACKS[g.track].name);
      assert.equal(e.fac.name, facName(g.facilitators[0]), `Calendar: who leads ${g.name}`);
    }
    // every Today class of this group is at the same moment as Calendar's
    for (const s of c2.sessions.filter((x) => x.groupId === t.id)) assert.equal(Date.parse(s.startsAt), classStart(g.letter, s.number), `Today: ${g.name} class ${s.number}`);
  }
  // U02: at the sample moment Group D is in class until 10:00 pm, on Calendar as on the Now strip (Today's Live class)
  const d3 = cal.find((e) => e.group === 'Group D' && e.session === 3);
  assert.ok(d3.start <= SAMPLE_NOW && SAMPLE_NOW < d3.end, 'Group D is in class at 9:40 pm');
  assert.equal(istClock(d3.end), '10:00 pm');
  assert.equal(c2.sessions.find((s) => s.groupId === 'grp-d' && s.number === 3).status, 'Live');
  assert.equal(weekOfDay(SAMPLE_DAY), COHORT2.week, 'the sample day is in week 3');
  assert.ok(T.mondayOf(SAMPLE_DAY));
});

test('one name per class number: Library, Docs, the member course and the one class list agree', async () => {
  const { CLASSES, classTitle, groupOf } = await import('./sample.cohort.js');
  const units = JSON.parse(here('./library.units.json'));
  assert.deepEqual(units.tracks[0].units.map((u) => u.title), [...CLASSES.technical], 'Library: the Technical units');
  const { SAMPLE: LIB } = await import('./library.mock.js');
  assert.equal(LIB.now, COHORT2.week, 'Library shows the class of this week');
  assert.match(LIB.when, /^Wednesday 2 December, 8:00 pm$/, 'Group B, class 3');
  assert.equal(LIB.facilitator.name, 'Rahul Desai');
  const docs = await docsApi(new URLSearchParams('mock=1&as=owner')).listDocs();
  for (const d of docs.filter((x) => x.kind === 'session')) {
    const letter = d.groupName.replace(/^Group /, '');
    assert.ok(groupOf(letter), `Docs: ${d.groupName} is a letter`);
    assert.equal(d.title, classTitle(groupOf(letter).track, d.week), `Docs: ${d.id}`);
    assert.equal(d.trackId, groupOf(letter).track);
  }
  const { sampleInput } = await import('../member/cohort-participant.mock.js');
  const member = sampleInput('before', { now: SAMPLE_NOW });
  assert.deepEqual(member.curriculum.map((c) => c.title), [...CLASSES.technical], 'the member course');
  assert.equal(member.group.name, 'Group B');
  assert.equal(member.people[member.group.facilitatorUids[0]].name, 'Rahul Desai');
  assert.equal(Date.parse(new Date(member.sessions[2].startsAt).toISOString()), Date.parse('2026-12-02T14:30:00Z'), 'class 3 is Wednesday 8:00 pm');
});

// ---------- faces that fit the names (audit 25 Nov: U68, U78) ----------

test('every sample person is drawn with a cast face of their kind: a woman\'s name a woman\'s face, a man\'s a man\'s', async () => {
  const C = await import('./sample.cast.js');
  // the cast's own list: every key is in CAST with its seed, every seed is of one kind only
  assert.equal(new Set([...C.SEEDS_W, ...C.SEEDS_M]).size, C.SEEDS_W.length + C.SEEDS_M.length);
  for (const [name, seed] of Object.entries(C.CAST)) assert.ok(C.SEEDS_W.includes(seed) || C.SEEDS_M.includes(seed), `${name}: ${seed} is a cast face`);
  // the sample people of People, Classes and Groups (the People seed), Calendar, Meet, Today, Library and the member course
  mockBackend({ as: 'owner', now: SAMPLE_NOW });
  const { TEAM } = await import('./calendar.mock.js');
  await import('../meet/guest.sample.js');
  await import('./library.mock.js');
  await import('../member/cohort-participant.mock.js');
  mockInput({});
  runningGroups(mockData({ now: SAMPLE_NOW }));
  const seeds = globalThis.__aisinSampleSeeds;
  const { buildCohortSeed } = await import('../admin-v2/people.seed.js');
  const seed = buildCohortSeed({ cohortId: 'mock-cohort-2', homeZone: 'Asia/Kolkata', now: SAMPLE_NOW, participants: 42, facilitators: 7 });
  const named = [
    ...seed.docs.filter((d) => d.path.startsWith('users/')).map((d) => [d.path.slice(6), d.data.name]),
    ...TEAM.map((p) => [p.uid, p.name]),
    ['t-meera', 'Meera Shah'],
    ['voice', 'Maithili'],
  ];
  for (const [uid, name] of named) {
    const kind = C.kindOf(name);
    assert.ok(kind, `${name}: add the first name to WOMEN or MEN in sample.cast.js`);
    const s = seeds.get(uid);
    assert.ok(s, `${name} (${uid}) has a cast seed`);
    assert.ok((kind === 'w' ? C.SEEDS_W : C.SEEDS_M).includes(s), `${name} is drawn with a ${kind === 'w' ? 'woman' : 'man'}'s face (${s})`);
  }
  for (const n of ['Nandini Bose', 'Fatima Sheikh', 'Meera Shah']) assert.ok(C.SEEDS_W.includes(C.castSeed(n)), `${n}: a woman's face`);
  assert.ok(C.SEEDS_M.includes(C.castSeed('Farhan Menon')), 'Farhan: a man\'s face');
});

test('Forms: the reminder goes on a day after the sample day, never one that has passed (U36)', async () => {
  const { SAMPLE_HOME } = await import('../forms/forms.mock.js');
  for (const h of Object.values(SAMPLE_HOME)) assert.equal(h.reminder, 'A reminder goes Fri 4 Dec', 'the Friday after Tue 1 Dec');
});

test('Certificates: issued only for the earlier cohort, before Cohort 2 began; the sample day is the one day (U45)', async () => {
  const M = JSON.parse(here('../admin/admin-certificates.mock.json'));
  const { FIRST_WEEK } = await import('./sample.cohort.js');
  assert.equal(Date.parse(M.now), SAMPLE_NOW);
  assert.ok(M.certs.length > 0);
  for (const c of M.certs) {
    assert.notEqual(c.cohort, 'Cohort 2', 'Cohort 2 is in week 3: nobody has finished');
    assert.ok(c.issuedAt.slice(0, 10) < FIRST_WEEK, `${c.id} issued before Cohort 2 began`);
  }
  assert.ok(M.cohorts.every((c) => c.name !== 'Cohort 2' && c.endDate < FIRST_WEEK));
});

test('Slides: no sample deck has a map slide, so no placeholder map shows (U29)', async () => {
  const S = await import('../slides/slides.mock.js');
  for (const d of S.sampleDecks()) {
    assert.ok(!d.kinds.includes('map'), `${d.title}: no map slide`);
    assert.ok(!S.sampleDeck(d.id).slides.some((s) => s.type === 'map'));
  }
});

test('Classes has the six weeks of the course, as Today, Library and Feedback (U60)', async () => {
  const r = await mockBackend({ as: 'owner', now: SAMPLE_NOW }).sessionsWeek({ cohortId: 'mock-cohort-2' });
  assert.deepEqual([r.week.n, r.week.of], [COHORT2.week, COHORT2.weeks]);
});

test('Applications: each sample cohort has its own applicants by the sidebar ids; Cohort 3 its own 64, none decided (U59)', async () => {
  const { sampleCohortApps } = await import('./sample.applications.js');
  const { hydrateMock } = await import('../admin-v2/applications.view.js');
  const D = JSON.parse(here('../admin/admin.mock.json'));
  const { apps, cohorts } = sampleCohortApps(hydrateMock(D), D.cohorts);
  const of = (id) => apps.filter((a) => a.cohort === id);
  assert.equal(of(COHORT2.id).length, COHORT2.applied);
  assert.equal(of('mock-cohort-3').length, 64);
  assert.ok(of('mock-cohort-3').every((a) => a.status === 'received' && !Object.keys(a.R).length));
  const names2 = new Set(of(COHORT2.id).map((a) => a.name));
  assert.ok(of('mock-cohort-3').every((a) => !names2.has(a.name)), 'new people, not Cohort 2 again');
  assert.equal(new Set(apps.map((a) => a.id)).size, apps.length);
  assert.ok(of('mock-cohort-3').every((a) => +a.at <= SAMPLE_NOW && +a.at >= Date.UTC(2026, 10, 20)));
  assert.deepEqual([cohorts[COHORT2.id].status, cohorts['mock-cohort-3'].status], ['closed', 'open']);
});

test('Cohort 1 in one number: Impact finished, the certificates issued and the accepted people agree (24 of 30)', async () => {
  const M = JSON.parse(here('../admin/admin-certificates.mock.json'));
  const c1 = IMPACT.cohorts.find((c) => c.name === 'Cohort 1');
  assert.equal(M.certs.filter((c) => c.cohort === 'Cohort 1').length, c1.finished, 'Impact Finished is the certificates issued');
  assert.equal(M.apps.filter((a) => a.cohortId === 'cohort-1' && a.status === 'accepted').length, c1.accepted, 'Impact Accepted is the people Certificates lists');
});

test('Certificates lists only the cohort chosen in the frame: Cohort 2 never shows Cohort 1\'s people', async () => {
  const CV = await import('./certificates.view.js');
  const { fromApp, fromCert } = await import('../admin-v2/certificates.view.js');
  const M = JSON.parse(here('../admin/admin-certificates.mock.json'));
  const apps = new Map(M.apps.map((a) => [a.id, fromApp(a.id, a)]));
  const certs = new Map(M.certs.map((c) => [c.id, fromCert(c.id, c)]));
  const rec = { id: 'cohort-1', ...M.cohorts[0] };
  const at = (shell, record) => CV.buildCertificates({ apps, certs, mock: true, cohort: CV.cohortNow(shell, record) }).people;
  assert.equal(at({ id: 'mock-cohort-2', name: 'Cohort 2', status: 'Running' }, null).length, 0, 'Cohort 2: nobody from Cohort 1');
  assert.equal(at({ id: 'mock-cohort-1', name: 'Cohort 1', status: 'Closed' }, rec).length, M.apps.length, 'Cohort 1 (found by name): its people');
});

test('Calendar puts the hackathons on the days Hackathons gives them: AI x Epistemics is past, the week works on the next one', async () => {
  const { sampleEvents } = await import('./calendar.mock.js');
  const cal = sampleEvents(SAMPLE_DAY);
  for (const e of eventsFor(SAMPLE_DAY)) {
    const on = cal.find((x) => x.kind === 'luma' && x.title === e.name);
    assert.ok(on, `${e.name} is on the calendar`);
    assert.equal(on.from, e.d, `${e.name}: the day Hackathons gives it`);
  }
  const held = eventsFor(SAMPLE_DAY).find((e) => e.name === 'AI x Epistemics');
  assert.ok(held.d < SAMPLE_DAY, 'AI x Epistemics was held, as Hackathons and Impact say');
  assert.ok(!cal.some((x) => x.kind !== 'luma' && /AI x Epistemics/.test(`${x.title} ${x.sub || ''}`)), 'no gate, phase or run of show for a hackathon that was held');
});

test('Forms automations: the preview close date is the sample form close, after the sample day, and each date has its own weekday', async () => {
  const { SAMPLE_PERSON } = await import('../forms/automations.view.js');
  const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  const closes = formsSample().form.closesAt;
  assert.equal(SAMPLE_PERSON['close date'], day(closes), 'the close date the form has');
  assert.ok(istDay(closes) > SAMPLE_DAY, 'after the sample day');
  for (const k of ['close date', 'decision date']) {
    const [wd, d, mon] = SAMPLE_PERSON[k].split(' ');
    assert.equal(day(Date.UTC(2026, mon === 'Nov' ? 10 : 11, +d, 6)), `${wd} ${d} ${mon}`, `${k}: the weekday fits the date`);
  }
});
