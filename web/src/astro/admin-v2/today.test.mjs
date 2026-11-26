// Admin Today (task T08): the model, the view and the data layer, on the DATA.md sample (Tue 1 Dec 2026, 9:40 pm IST).
// Run: node --test src/astro/admin-v2/today.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esc } from '../../static/esc.js';
import { firestoreStore, loadToday } from './today.data.js';
import { MOCK_NOW, mockInput } from './today.mock.js';
import { buildToday, cohortWeekAt, duration, listWords, shortName, timeRange, toMs, trackShort } from './today.model.js';
import { renderError, renderLoading, renderToday, useEscape } from './today.view.js';

useEscape(esc);
const DASH = /[—–]/;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

test('header: greeting, date line and the cohort cards, as slide 34', () => {
  const vm = buildToday(mockInput());
  assert.equal(vm.greeting, 'Good evening, Kavya');
  assert.equal(vm.dateLine, 'Tuesday 1 December · 9:40 pm IST · Cohort 2, week 3 of 6');
  assert.deepEqual(
    vm.cohorts.map((c) => [c.name, c.detail, c.selected]),
    [
      ['Cohort 2', 'Running · week 3 of 6', true],
      ['Cohort 3', 'Applications open · 64 in', false],
    ],
  );
  assert.equal(vm.footnote, 'Every cohort · all powers');
});

test('autopilot: counts from the events of today only, with the design lines', () => {
  const vm = buildToday(mockInput());
  const t = Object.fromEntries(vm.autopilot.tiles.map((x) => [x.key, x]));
  assert.deepEqual(
    vm.autopilot.tiles.map((x) => [x.n, x.label]),
    [
      [46, 'emails sent'],
      [9, 'calendar invites updated'],
      [11, 'feedback forms received'],
      [1, 'session held'],
      [1, 'session moved'],
    ],
  );
  assert.equal(t.emails.sub, 'Reminders, catch ups, welcome');
  assert.equal(t.calendar.sub, 'Google emailed the change');
  assert.equal(t.forms.sub, 'Groups A and D');
  assert.equal(t.held.sub, '1 live now');
  assert.equal(t.moved.sub, 'Group E, by Dhruv P.');
  assert.equal(vm.autopilot.liveLabel, 'Group D');
  // last week's check-in reminder is in the log but not counted today
  assert.ok(!vm.autopilot.tiles.some((x) => x.key === 'reminders'));
});

test('autopilot: extra kinds show only when they ran; a held check-in counts, a Not held one does not', () => {
  const input = mockInput();
  input.data['cohort-2'].events.push(
    { type: 'offer.passOn', actorUid: 'system', objectRef: 'offers/o1', at: '2026-12-01T05:00:00Z' },
    { type: 'checkin.save', actorUid: 'leela', objectRef: 'sessions/x', after: { result: 'NotHeld' }, at: '2026-12-01T05:00:00Z' },
  );
  const vm = buildToday(input);
  const keys = vm.autopilot.tiles.map((x) => x.key);
  assert.ok(keys.includes('passOn'));
  assert.ok(!keys.includes('digests'));
  assert.equal(vm.autopilot.tiles.find((x) => x.key === 'held').n, 1);
});

test('Needs you: four items in the design order, one tap each', () => {
  const vm = buildToday(mockInput());
  assert.equal(vm.needs.count, 4);
  assert.deepEqual(
    vm.needs.items.map((i) => [i.title, i.action]),
    [
      ['Remove Arjun M. from Group C', 'Remove'],
      ['Correct a mark for Isha B.', 'Correct'],
      ['Group F, class 2 was not held', 'New date'],
      ['Group B, session 2 has not checked in', 'Call Rahul'],
    ],
  );
  const d = vm.needs.items[3];
  assert.equal(d.text, 'Session 2 ended 10:00 pm IST. We emailed Rahul D. once; no answer yet.');
  assert.equal(d.snoozable, false);
  assert.match(d.age, /^Waiting 5 days · Sessions power$/);
  assert.equal(vm.needs.items[0].snoozeDays, 7, 'removal snoozes 7 days (R7)');
  assert.equal(vm.needs.items[1].snoozeDays, 2, 'every other kind needsYou.snoozeDays');
  assert.equal(vm.needs.items[0].tag, '', 'one cohort only: no cohort tag');
  assert.equal(vm.needs.hint, 'One tap each. Everything else runs by itself.');
});

test('Needs you: an Approval wins over the flag for the same subject (no double Group F)', () => {
  const vm = buildToday(mockInput());
  assert.equal(vm.needs.items.filter((i) => i.kind === 'notHeldNoDate').length, 1);
  assert.equal(vm.needs.items.filter((i) => i.kind === 'removal').length, 1);
});

test('Needs you: a Not now item comes back when its time to ask again has passed', () => {
  const input = mockInput();
  assert.ok(!buildToday(input).needs.items.some((i) => i.kind === 'testimonial'));
  input.now = toMs('2026-12-03T04:00:00Z');
  const vm = buildToday(input);
  assert.ok(vm.needs.items.some((i) => i.kind === 'testimonial'));
});

test('Needs you: requests waiting for the team and flagged substitutes', () => {
  const input = mockInput();
  input.people.karan = { name: 'Karan Gupta' };
  input.data['cohort-2'].requests = [
    { id: 'r1', kind: 'switchGroup', status: 'WaitingForTeam', requesterUid: 'karan', payload: { toGroupId: 'grp-a' }, createdAt: '2026-12-01T10:00:00Z' },
    { id: 'r2', kind: 'switchWeek', status: 'Booked', requesterUid: 'karan', payload: {} },
    { id: 'r3', kind: 'substitute', status: 'Flagged', requesterUid: 'rahul', payload: { sessionId: 'b-3' }, updatedAt: '2026-12-01T14:30:00Z' },
  ];
  const vm = buildToday(input);
  const sw = vm.needs.items.find((i) => i.kind === 'switchNeedsLook');
  assert.equal(sw.title, 'Karan G. asks to change group to Group A');
  assert.equal(sw.text, 'Group A is full.');
  assert.match(sw.href, /^\/admin-v2\/groups\?cohort=cohort-2#request-r1$/);
  const sub = vm.needs.items.find((i) => i.kind === 'noSubstitute');
  assert.equal(sub.title, 'No substitute yet for Group B, session 3');
  assert.equal(sub.text, 'It starts Wed 2 Dec, 8:00 pm IST. Assign, move or merge it.');
  assert.ok(!vm.needs.items.some((i) => i.id === 'r2'));
});

test('Needs you: the admin sees system health (slide 67); calm days say so', () => {
  const sys = buildToday(mockInput({ state: 'system' }));
  const titles = sys.needs.items.map((i) => i.title);
  assert.ok(titles.includes('Google sign-in expired'));
  assert.ok(titles.includes('Second admin missing'));
  const calm = buildToday(mockInput({ state: 'calm' }));
  assert.equal(calm.needs.count, 0);
  assert.equal(calm.needs.hint, 'Nothing needs you. Everything else runs by itself.');
});

test('operator: only granted powers, only her cohorts, no log without auditRead', () => {
  const vm = buildToday(mockInput({ as: 'operator' }));
  assert.equal(vm.role, 'operator');
  assert.equal(vm.autopilot, null);
  assert.deepEqual(
    vm.cohorts.map((c) => c.name),
    ['Cohort 2'],
  );
  const kinds = vm.needs.items.map((i) => i.kind);
  assert.ok(!kinds.includes('attendanceClaim'), 'no attendance power');
  assert.ok(kinds.includes('removal') && kinds.includes('notHeldNoDate') && kinds.includes('noCheckin'));
  assert.equal(vm.footnote, 'Only what Tara was granted');
  assert.ok(!vm.needs.items.some((i) => i.kind === 'secondAdmin' || i.kind === 'googleSignIn'));
});

test('operator without approve sees no Ask me first items; with no power in a cohort it is hidden', () => {
  const input = mockInput({ as: 'operator' });
  input.viewer.powers = { 'cohort-2': ['sessions'] };
  const vm = buildToday(input);
  assert.equal(vm.needs.count, 0);
  assert.equal(vm.sessions.rows.length, 6);
  input.viewer.powers = {};
  const none = buildToday(input);
  assert.equal(none.empty, true);
  assert.match(renderToday(none), /No cohort is open to you yet/);
});

test('sessions this week: from today to Sunday, live, held, tomorrow and moved, as slide 34', () => {
  const vm = buildToday(mockInput());
  assert.equal(vm.sessions.label, 'Week 3 · both tracks · shown in IST');
  const rows = vm.sessions.rows;
  assert.deepEqual(
    rows.map((r) => `${r.day} ${r.time} ${r.group}`),
    ['Tue 7:00 pm IST Group A', 'Tue 8:00 pm IST Group D', 'Wed 8:00 pm IST Group B', 'Thu 7:30 pm IST Group C', 'Sat 4:00 pm IST Group F', 'Sun 10:30 am IST Group E'],
  );
  const [a, d, b, , , e] = rows;
  assert.deepEqual(a.chips.map((c) => c.text), ['Held', 'Feedback open until 1:00 am IST']);
  assert.equal(a.meta, 'Session 3 · Priya S. · 6 of 8 sent so far');
  assert.equal(a.track, 'Technical');
  assert.ok(d.live);
  assert.equal(d.meta, 'Session 3 · Sana K. · Started 1 hour 40 min ago');
  assert.deepEqual(b.chips.map((c) => c.text), ['Tomorrow']);
  assert.equal(b.meta, 'Session 3 · Rahul D. · Wed 2 Dec, 8:00 to 10:00 pm IST');
  assert.ok(e.moved);
  assert.equal(e.meta, 'Session 3 · Dhruv P. · From Sat 5 Dec, by Dhruv P. in the app');
  assert.equal(e.cohost, 'Co-host: not possible, fallback on');
  assert.equal(a.cohost, 'Co-host: added');
});

test('sessions: the feedback window follows the cohort setting; after it closes the count stays', () => {
  const input = mockInput();
  input.cohorts.find((c) => c.id === 'cohort-2').settings = { 'feedback.windowHours': 12, windows: { 'feedback.windowHours': 12 } }; // both shapes, during T03
  const a = buildToday(input).sessions.rows[0];
  assert.equal(a.chips[1].text, 'Feedback open until 7:00 am IST');
  input.now = toMs('2026-12-02T02:00:00Z');
  const later = buildToday(input).sessions.rows.find((r) => r.id === 'a-3');
  assert.equal(later, undefined, 'a new day starts the list at today');
});

test('My zone: every time in the viewer zone with its name', () => {
  const input = mockInput({ zone: 'london' });
  input.showIn = 'mine';
  const vm = buildToday(input);
  assert.equal(vm.zoneAbbr, 'GMT');
  assert.equal(vm.greeting, 'Good afternoon, Kavya');
  assert.equal(vm.dateLine, 'Tuesday 1 December · 4:10 pm GMT · Cohort 2, week 3 of 6');
  assert.equal(vm.sessions.rows[0].time, '1:30 pm GMT');
  assert.equal(vm.sessions.label, 'Week 3 · both tracks · shown in GMT');
  assert.ok(vm.canShowMine);
  assert.match(renderToday(vm), /data-zone="mine" aria-pressed="true"/);
  // inside the shell, its zone wins and the page draws no switch of its own
  const shell = buildToday({ ...mockInput({ zone: 'london' }), zone: 'Europe/London' });
  assert.equal(shell.sessions.rows[0].time, '1:30 pm GMT');
  assert.doesNotMatch(renderToday(shell), /data-zone=/);
});

test('track cards: groups, people, attendance, at risk and score', () => {
  const vm = buildToday(mockInput());
  assert.deepEqual(
    vm.tracks.map((t) => [t.name, t.sub, t.figures.map((f) => f.value).join(' ')]),
    [
      ['Technical AI Safety', 'Groups A, B, C · 24 people', '92% 3 4.4'],
      ['AI Governance', 'Groups D, E, F · 18 people', '88% 2 4.5'],
    ],
  );
  const input = mockInput();
  delete input.data['cohort-2'].stats;
  assert.equal(buildToday(input).tracks[0].figures[0].value, 'Not yet');
});

test('cohort weeks: before week 1 and after the last week there is no week', () => {
  const c = mockInput().cohorts[1];
  assert.equal(cohortWeekAt(c, toMs('2026-11-15T18:00:00Z'), 'Asia/Kolkata'), null);
  assert.equal(cohortWeekAt(c, toMs('2026-11-15T18:30:00Z'), 'Asia/Kolkata').n, 1);
  assert.equal(cohortWeekAt(c, toMs('2026-12-27T18:30:00Z'), 'Asia/Kolkata'), null);
  assert.equal(cohortWeekAt({ ...c, firstWeekStart: undefined }, toMs(MOCK_NOW), 'Asia/Kolkata'), null);
});

test('helpers', () => {
  assert.equal(shortName({ name: 'Priya Sharma' }), 'Priya S.');
  assert.equal(shortName({ name: 'Omar' }), 'Omar');
  assert.equal(listWords(['A', 'B', 'C']), 'A, B and C');
  assert.equal(trackShort({ name: 'Technical AI Safety' }), 'Technical');
  assert.equal(trackShort({ name: 'AI Governance' }), 'Governance');
  assert.equal(trackShort({ name: 'AI' }), 'AI');
  assert.equal(duration(100 * 60 * 1000), '1 hour 40 min');
  assert.equal(duration(2 * HOUR), '2 hours');
  assert.equal(timeRange(toMs('2026-12-05T05:00:00Z'), toMs('2026-12-05T07:00:00Z'), 'Asia/Kolkata'), '10:30 am to 12:30 pm IST');
  assert.equal(toMs({ seconds: 10, nanoseconds: 5e6 }), 10005);
  assert.equal(toMs({ toMillis: () => 7 }), 7);
  assert.equal(toMs('2026-12-01'), null, 'a date without a zone is refused');
  assert.throws(() => buildToday({}), /now/);
});

test('view: escapes every value, no dashes, routes to the shell pages', () => {
  const input = mockInput();
  input.data['cohort-2'].approvals[0].preview.title = '<img src=x onerror=alert(1)> "q"';
  const html = renderToday(buildToday(input));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &quot;q&quot;'));
  assert.doesNotMatch(html, DASH);
  assert.match(html, /href="\/admin-v2\/people\?cohort=cohort-2#approval-ap-removal-arjun"/);
  assert.match(html, /href="\/admin-v2\/sessions\?cohort=cohort-2#session-b-2"/);
  assert.match(html, /data-snooze="ap-claim-isha" data-version="1" data-days="2"/);
  assert.equal((html.match(/<h1>/g) || []).length, 1);
  for (const s of ['full', 'calm', 'system', 'empty']) for (const as of ['admin', 'operator']) assert.doesNotMatch(renderToday(buildToday(mockInput({ as, state: s }))), DASH);
  assert.doesNotMatch(renderLoading() + renderError(), DASH);
});

test('view: refuses to draw without the one escape', async () => {
  const fresh = await import(`./today.view.js?fresh=${Date.now()}`);
  assert.throws(() => fresh.renderToday(buildToday(mockInput())), /useEscape/);
  assert.throws(() => fresh.useEscape((s) => s), TypeError);
});

// ---------- the data layer ----------

function fakeStore(input, { fail = [] } = {}) {
  const calls = [];
  const rec =
    (name, fn) =>
    (...a) => {
      calls.push(name);
      if (fail.includes(name)) throw Object.assign(new Error('denied'), { code: 'permission-denied' });
      return fn(...a);
    };
  const d = (id) => input.data[id] || {};
  return {
    calls,
    store: {
      serverNow: rec('serverNow', () => input.now),
      viewer: rec('viewer', () => input.viewer),
      org: rec('org', () => input.org),
      cohorts: rec('cohorts', () => input.cohorts),
      sessions: rec('sessions', (c, from, to) => (d(c).sessions || []).filter((s) => toMs(s.startsAt) >= from && toMs(s.startsAt) < to)),
      groups: rec('groups', (c) => d(c).groups || []),
      members: rec('members', (c) => d(c).members || []),
      requests: rec('requests', (c) => d(c).requests || []),
      approvals: rec('approvals', (c) => d(c).approvals || []),
      events: rec('events', (c) => d(c).events || []),
      stats: rec('stats', (c) => d(c).stats || null),
      people: rec('people', (uids) => Object.fromEntries(uids.filter((u) => input.people[u]).map((u) => [u, input.people[u]]))),
    },
  };
}

test('loadToday: the admin reads everything and the result builds the same page', async () => {
  const input = mockInput();
  const { store } = fakeStore(input);
  const loaded = await loadToday(store);
  assert.deepEqual(loaded.problems, []);
  assert.equal(loaded.selectedCohortId, 'cohort-2');
  const vm = buildToday(loaded);
  assert.equal(vm.needs.count, 4);
  assert.equal(vm.autopilot.tiles[0].n, 46);
  assert.ok(loaded.people.sana && loaded.people.dhruv && loaded.people.leela);
});

test('loadToday: an operator never asks for what her powers do not open', async () => {
  const input = mockInput({ as: 'operator' });
  input.viewer.powers = { 'cohort-2': ['sessions'] };
  const { store, calls } = fakeStore(input);
  const loaded = await loadToday(store);
  assert.ok(calls.includes('sessions') && calls.includes('groups'));
  for (const no of ['members', 'approvals', 'events', 'stats']) assert.ok(!calls.includes(no), no);
  assert.ok(calls.includes('requests'), 'substitute requests need sessions');
  assert.ok(!('cohort-3' in loaded.data));
});

test('loadToday: a failed piece is reported and the page still builds', async () => {
  const input = mockInput();
  const { store } = fakeStore(input, { fail: ['events'] });
  const loaded = await loadToday(store);
  assert.deepEqual(
    loaded.problems.map((p) => p.what).sort(),
    ['events:cohort-2', 'events:cohort-3'],
  );
  const vm = buildToday(loaded);
  assert.equal(vm.autopilot.tiles[0].n, 0);
  assert.equal(vm.needs.count, 4);
  assert.equal(vm.needs.items[3].text, 'Session 2 ended 10:00 pm IST. No check-in yet.');
  const noClock = await loadToday(fakeStore(input, { fail: ['serverNow'] }).store);
  assert.equal(noClock.problems[0].what, 'serverNow');
  assert.ok(Math.abs(noClock.now - Date.now()) < 5000, 'falls back to this clock, for display only');
});

test('firestoreStore: reads only, with the cohort filter on every query', async () => {
  const log = [];
  const fs = {
    collection: (_db, name) => ({ name }),
    where: (f, op, v) => ({ f, op, v }),
    orderBy: (f, dir) => ({ orderBy: f, dir }),
    limit: (n) => ({ limit: n }),
    query: (c, ...parts) => ({ c: c.name, parts }),
    getDocs: async (q) => {
      log.push(q);
      return { docs: [{ id: 'x', data: () => ({ cohortId: 'c1' }) }] };
    },
    doc: (_db, coll, id) => ({ coll, id }),
    getDoc: async (ref) => ({ exists: () => ref.coll === 'staff', data: () => ({ role: 'operator', powers: { c1: ['sessions'] } }) }),
    Timestamp: { fromMillis: (ms) => ({ ms }) },
  };
  const st = firestoreStore({ db: {}, fs, me: { uid: 'u1', role: null, name: 'N' } });
  const v = await st.viewer();
  assert.equal(v.role, 'operator');
  assert.deepEqual(v.powers, { c1: ['sessions'] });
  assert.equal(await st.org().then((o) => Object.keys(o).length), 0);
  await st.sessions('c1', 1, 2);
  await st.events('c1', 5);
  await st.requests('c1', ['substitute']);
  for (const q of log) assert.deepEqual(q.parts[0], { f: 'cohortId', op: '==', v: 'c1' });
  assert.deepEqual(log[0].parts[1], { f: 'startsAt', op: '>=', v: { ms: 1 } });
  assert.deepEqual(log[1].parts.at(-1), { limit: 2000 });
  assert.equal((await st.groups('c1'))[0].id, 'x');
  assert.deepEqual(await st.people(['a']), {});
});

test('nothing in the page code names a date, a zone or a cohort id', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['today.model.js', 'today.view.js', 'today.client.js', 'today.data.js', 'today.astro']) {
    const src = await readFile(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\b20\d\d-\d\d-\d\d|Asia\/|Europe\/|cohort-\d/, f);
    assert.doesNotMatch(src, DASH, f);
  }
  assert.ok(DAY > 0);
});

test('an admin with no cohort sees one tap to make the first; an operator is told to wait', () => {
  const admin = renderToday(buildToday(mockInput({ as: 'admin', state: 'empty' })));
  assert.match(admin, /Create your first cohort/);
  assert.match(admin, /href="\/admin-v2\/cohorts#new"/);
  assert.doesNotMatch(admin, /No cohort is open to you yet/);
  const op = renderToday(buildToday(mockInput({ as: 'operator', state: 'empty' })));
  assert.match(op, /No cohort is open to you yet/);
  assert.doesNotMatch(op, /Create your first cohort/);
});
