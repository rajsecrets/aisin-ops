// Times and groups (T18): the model over shared/logic/grouping.js, the sample API, and a render of every screen
// state with a stand-in for Preact (htm builds the tree; hooks return their first value), so the copy, the zones
// and the controls are checked without a browser.   node --test src/astro/admin-v2/groups.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import htm from '../../static/vendor/htm.js';
import { addDaysToDate, atLocalTime, localDate, offsetMinutes } from '../../../../shared/time.js';
import * as M from './groups.model.js';
import { mockApi, mockData } from './groups.mock.js';
import { App, bindUi } from './groups.view.js';

const NOW = Date.now();
const HOME = 'Asia/Kolkata';
const data = (state = '') => mockData({ now: NOW, state });
const admin = { admin: true, powers: [] };

// ---------- context and words ----------

test('makeCtx needs the cohort, the home zone and the first week', () => {
  assert.throws(() => M.makeCtx({ homeZone: HOME, anchors: { firstWeekStart: NOW } }), /cohort/);
  assert.throws(() => M.makeCtx({ cohort: {}, anchors: { firstWeekStart: NOW } }), /homeZone/);
  assert.throws(() => M.makeCtx({ cohort: {}, homeZone: HOME, anchors: {} }), /firstWeekStart/);
  const c = M.makeCtx(data());
  assert.equal(typeof c.firstWeekStart, 'number');
});

test('formatBlock writes the times as the design does, with the zone name', () => {
  const d = data();
  const monday = localDate(M.makeCtx(d).firstWeekStart, HOME);
  assert.equal(M.formatBlock(atLocalTime(addDaysToDate(monday, 1), '19:00', HOME), 120, HOME), 'Tue 7:00 to 9:00 pm IST');
  assert.equal(M.formatBlock(atLocalTime(addDaysToDate(monday, 5), '10:30', HOME), 120, HOME), 'Sat 10:30 am to 12:30 pm IST');
  assert.match(M.formatBlock(atLocalTime(addDaysToDate(monday, 1), '19:00', HOME), 120, 'Asia/Karachi'), /^Tue 6:30 to 8:30 pm PKT$/);
  assert.equal(M.lengthWords(120), '2 hour');
  assert.equal(M.lengthWords(90), '90 minute');
  assert.equal(M.shortName('Priya Sharma'), 'Priya S.');
  assert.equal(M.initials('Priya Sharma'), 'PS');
});

test('modes: Automatic, AskFirst and Off in either spelling', () => {
  assert.equal(M.normMode('Automatic'), 'automatic');
  assert.equal(M.normMode('AskFirst'), 'ask');
  assert.equal(M.normMode('ask'), 'ask');
  assert.equal(M.normMode('Off'), 'off');
  assert.equal(M.normMode(undefined), 'ask');
});

test('powers: editing needs Groups, publishing needs Groups and Approve', () => {
  assert.equal(M.canEdit({ powers: ['groups'] }), true);
  assert.equal(M.canEdit({ powers: ['people'] }), false);
  assert.equal(M.canPublish({ powers: ['groups'] }), false);
  assert.equal(M.canPublish({ powers: ['groups', 'approve'] }), true);
  assert.equal(M.canPublish(admin), true);
});

// ---------- heat map and best times (grouping.js) ----------

test('heat map: one count per half hour, never more than the people on the tab, night from the quiet hours', () => {
  const d = data();
  const ctx = M.makeCtx(d);
  const tech = d.people.filter((p) => M.isParticipant(p) && p.trackId === 'tech').length;
  for (const zone of [HOME, 'Europe/London']) {
    const h = M.heat(ctx, 'tech', zone);
    assert.equal(h.counts.length, 336);
    assert.equal(h.total, tech);
    assert.ok(h.max > 0 && h.max <= tech);
    assert.ok(h.counts.every((n) => n >= 0 && n <= tech));
  }
  const all = M.heat(ctx, 'all', HOME);
  assert.equal(all.total, d.people.filter(M.isParticipant).length);
  assert.equal(M.heat(ctx, 'fac', HOME).total, d.people.filter(M.isFacilitator).length);
  assert.equal(M.isNight(23 * 2, d.cohort), true); // Monday 23:00
  assert.equal(M.isNight(19 * 2, d.cohort), false);
  assert.equal(M.isNight(6 * 2 + 1, d.cohort), true); // 06:30
  assert.equal(M.heatLevel(0, 10), 0);
  assert.equal(M.heatLevel(10, 10), 4);
});

test('best times: ranked by who can come, never two overlapping times on one day', () => {
  const ctx = M.makeCtx(data());
  const b = M.best(ctx, 'tech');
  assert.ok(b.length > 0 && b.length <= 4);
  for (let i = 1; i < b.length; i++) assert.ok(b[i - 1].participants >= b[i].participants);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) assert.ok(Math.abs(b[i].startAt - b[j].startAt) >= 120 * 60000);
  assert.ok(b.every((x) => x.schedule.weekday >= 0 && x.schedule.weekday <= 6 && x.participantTotal === 24));
});

test('the series rule: weekday 0 is Monday, one start per session week', () => {
  const ctx = M.makeCtx(data());
  const s = M.sessionStarts({ weekday: 0, startLocal: '19:00', tz: HOME, durationMin: 120 }, ctx, 'tech');
  assert.equal(s.length, 6);
  assert.equal(M.formatBlock(s[0], 120, HOME), 'Mon 7:00 to 9:00 pm IST');
  assert.equal(s[1] - s[0], 7 * 24 * 3600 * 1000);
});

// ---------- the board ----------

test('moves: within a track only, never into a published or full group, two facilitators at most', () => {
  const d = data();
  const [a, b] = d.groups.filter((g) => g.trackId === 'tech');
  const gov = d.groups.find((g) => g.trackId === 'gov');
  const uid = a.memberUids[0];
  const r = M.moveMember(d, uid, b.id, d.people);
  assert.ok(r.board);
  assert.ok(!r.board.groups.find((g) => g.id === a.id).memberUids.includes(uid));
  assert.ok(r.board.groups.find((g) => g.id === b.id).memberUids.includes(uid));
  assert.deepEqual(M.groupChanges(d, r.board).map((c) => [c.groupId, c.version]).sort(), [[a.id, 1], [b.id, 1]].sort());
  assert.equal(M.moveMember(d, uid, gov.id, d.people).error, 'other-track');
  assert.equal(M.moveMember(d, uid, 'nope', d.people).error, 'unknown-group');
  assert.equal(M.moveMember(d, 'nobody', b.id, d.people).error, 'unknown-person');
  const out = M.moveMember(d, uid, null, d.people).board;
  assert.ok(M.notPlaced(out, d.people, 'tech').some((p) => p.uid === uid));
  const full = { groups: d.groups.map((g) => (g.id === b.id ? { ...g, capacity: g.memberUids.length - 1 } : g)) };
  assert.equal(M.moveMember(full, uid, b.id, d.people).error, 'full');
  const pub = { groups: d.groups.map((g) => (g.id === b.id ? { ...g, status: 'Published' } : g)) };
  assert.equal(M.moveMember(pub, uid, b.id, d.people).error, 'published');
  const fac = d.people.find((p) => M.isFacilitator(p) && p.trackId === 'tech' && !b.facilitatorUids.includes(p.uid));
  const two = { groups: d.groups.map((g) => (g.id === b.id ? { ...g, facilitatorUids: ['x1', 'x2'] } : g)) };
  assert.equal(M.moveMember(two, fac.uid, b.id, d.people).error, 'two-facilitators');
  // a facilitator dragged to a second group keeps the first (they may lead up to maxGroups)
  const lead = a.facilitatorUids[0];
  const c = d.groups.filter((g) => g.trackId === 'tech').find((g) => g.facilitatorUids.length < 2 && g.id !== a.id);
  const both = M.moveMember(d, lead, c.id, d.people).board;
  assert.ok(both.groups.find((g) => g.id === a.id).facilitatorUids.includes(lead));
  assert.ok(both.groups.find((g) => g.id === c.id).facilitatorUids.includes(lead));
  assert.ok(!M.removeFacilitator(both, lead, c.id).board.groups.find((g) => g.id === c.id).facilitatorUids.includes(lead));
});

test('clashes show at once: a person not free, a facilitator on more groups than they can take', () => {
  const d = data('clashes');
  const ctx = M.makeCtx(d);
  const issues = M.checkBoard(d, ctx);
  const a = d.groups.find((g) => g.trackId === 'tech');
  const ia = issues.get(a.id);
  assert.ok(ia.clashes.some((c) => c.uid === 'u22' && c.missed.length === 6));
  assert.ok(ia.overMax.includes(a.facilitatorUids[0]));
  // the plain suggestion has no clash
  const clean = M.checkBoard(data(), M.makeCtx(data()));
  assert.ok([...clean.values()].every((i) => i.clashes.length === 0 && i.overlaps.length === 0 && i.overMax.length === 0));
});

test('Not placed: the people of the track in no group, with a group of their own track to offer', () => {
  const d = data();
  const ctx = M.makeCtx(d);
  const np = M.notPlaced(d, d.people, 'tech');
  assert.ok(np.length > 0);
  for (const p of np) {
    const c = M.closestGroup(p, d, ctx);
    assert.ok(c.reason in M.REASON_WORDS);
    if (c.groupId) assert.equal(d.groups.find((g) => g.id === c.groupId).trackId, 'tech');
  }
});

// ---------- publish (LOGIC 2.6) ----------

test('publish: after the deadline, the typed track name, sizes and clashes confirmed, the right powers', () => {
  const d = data('clashes');
  const ctx = M.makeCtx(d);
  const name = 'Technical AI Safety';
  const base = { actor: admin, trackName: name, previewShown: true };
  const p0 = M.publishPlan(d, 'tech', d.people, ctx, { ...base, typed: name });
  assert.equal(p0.ok, false);
  assert.ok(p0.clashGroups.length > 0);
  assert.ok(p0.facilitatorIssues.length > 0);
  assert.ok(p0.groups.some((g) => g.reason === 'facilitators'));

  const fine = data();
  const fctx = M.makeCtx(fine);
  const plan = (o) => M.publishPlan(fine, 'tech', fine.people, fctx, { ...base, ...o });
  assert.equal(plan({ typed: name, sizesConfirmed: true, clashesConfirmed: true }).ok, true);
  assert.equal(plan({ typed: 'technical' }).groups.find((g) => !g.ok)?.reason, 'track-name');
  assert.equal(plan({ typed: name, actor: { powers: ['groups'] } }).groups[0].reason, 'not-permitted');
  assert.ok(plan({ typed: name }).notPlaced.length > 0);

  const early = data('early');
  const e = M.publishPlan(early, 'tech', early.people, M.makeCtx(early), { ...base, typed: name });
  assert.equal(e.beforeDeadline, true);
  assert.equal(e.groups[0].reason, 'before-deadline');

  // a size out of range needs its own confirmation
  const small = { groups: fine.groups.map((g, i) => (i === 0 ? { ...g, memberUids: g.memberUids.slice(0, 2) } : g)) };
  const s = M.publishPlan(small, 'tech', fine.people, fctx, { ...base, typed: name, clashesConfirmed: true });
  assert.deepEqual(s.sizeExceptions, [fine.groups[0].id]);
  assert.equal(s.ok, false);
  assert.equal(M.publishPlan(small, 'tech', fine.people, fctx, { ...base, typed: name, clashesConfirmed: true, sizesConfirmed: true }).ok, true);
});

// ---------- clock changes ----------

test('clock changes in a member zone during the course are written out', () => {
  // the next London change after now, found with time.js, and a cohort that starts the week before it
  const UK = 'Europe/London';
  let t = NOW;
  const o = offsetMinutes(t, UK);
  while (offsetMinutes(t, UK) === o) t += 24 * 3600 * 1000;
  const d = data();
  d.anchors = { ...d.anchors, firstWeekStart: t - 7 * 24 * 3600 * 1000 };
  d.people = [...d.people, { uid: 'uk1', name: 'Test Person', role: 'participant', trackId: 'tech', status: 'Confirmed', tz: UK, availability: [] }];
  const notes = M.dstNotes(M.makeCtx(d));
  assert.ok(notes.some((n) => /^London clocks go (forward|back) on [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d{4}$/.test(n.text)), JSON.stringify(notes));
});

// ---------- the sample API ----------

test('sample API: a stale version is refused, publish and undo', async () => {
  const d = data();
  const api = mockApi(d);
  const b0 = await api.load();
  const g = b0.groups[0];
  const r = await api.saveGroups({ changes: [{ groupId: g.id, memberUids: g.memberUids, facilitatorUids: g.facilitatorUids, version: g.version }] });
  assert.equal(r.versions[g.id], g.version + 1);
  await assert.rejects(api.saveGroups({ changes: [{ groupId: g.id, memberUids: [], facilitatorUids: [], version: g.version }] }), (e) => e.code === 'aborted');
  const pub = await api.publish({ trackId: 'tech', typedTrackName: 'Technical AI Safety' });
  assert.ok(pub.undoToken && pub.seconds > 0);
  assert.ok((await api.load()).groups.filter((x) => x.trackId === 'tech').every((x) => x.status === 'Published'));
  assert.deepEqual(await api.undo({ undoToken: pub.undoToken }), { ok: true });
  assert.ok((await api.load()).groups.filter((x) => x.trackId === 'tech').every((x) => x.status === 'Suggested'));
  const fresh = await api.suggestAgain({ trackId: 'gov' });
  assert.ok(fresh.groups.some((x) => x.trackId === 'gov'));
});

// ---------- every screen state, rendered ----------

function fakeUi() {
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) });
  return {
    h,
    html: htm.bind(h),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useMemo: (fn) => fn(),
    useEffect: () => {},
    useRef: () => ({ current: null }),
  };
}

// Walks the tree: function components are called, elements are kept as { tag, props, kids }
function flat(node, out = { text: [], els: [] }) {
  if (node == null || node === false || node === true || node === '') return out;
  if (Array.isArray(node)) {
    for (const n of node) flat(n, out);
    return out;
  }
  if (typeof node !== 'object') {
    out.text.push(String(node));
    return out;
  }
  if (typeof node.type === 'function') return flat(node.type({ ...node.props, children: node.children }), out);
  out.els.push(node);
  for (const c of node.children) flat(c, out);
  return out;
}

const textOf = (el) => flat(el.children).text.join('');

function screen(state, start = {}, me) {
  bindUi(fakeUi());
  const d = data(state);
  if (me) d.me = { ...d.me, ...me };
  const tree = fakeUi().h(App, { api: mockApi(d), initial: d, cohortId: d.cohort.id, start });
  const r = flat(tree);
  return { text: r.text.join(''), els: r.els, buttons: r.els.filter((e) => e.type === 'button').map(textOf) };
}

test('the screen: heading, zones, heat map, best times, groups, Not placed and Publish', () => {
  const s = screen('');
  for (const want of ['Times and groups', 'Show in', 'Best times', 'a full 2 hour block free', 'Suggested groups', 'Technical AI Safety', 'Not placed', 'confirmed', 'facilitators', 'Night, 22:00 to 07:00 IST']) {
    assert.ok(s.text.includes(want), want);
  }
  for (const b of ['Everyone', 'Technical', 'Governance', 'Facilitators', 'IST', 'Suggest again', 'Publish groups', 'Ask for more hours', 'Offer the next cohort']) {
    assert.ok(s.buttons.some((t) => t.includes(b)), b);
  }
  // every time on screen carries a zone name (a range carries it once, at its end)
  const times = s.text.match(/\d{1,2}:\d\d (am|pm)(?! [A-Z]{2,4}| to \d)/g) || [];
  assert.deepEqual(times, []);
  assert.equal(s.els.filter((e) => e.props.class?.startsWith?.('gh-b')).length, 336);
  // members can be dragged and also moved from a menu (WCAG 2.5.7)
  const chips = s.els.filter((e) => e.type === 'button' && /ga-chip/.test(e.props.class || ''));
  assert.ok(chips.length > 0 && chips.every((c) => c.props.draggable === 'true' && typeof c.props.onClick === 'function'));
});

test('the screen in each state and for each role', () => {
  const mine = screen('', { zone: 'mine' });
  assert.ok(mine.text.includes('Times in GMT') || mine.text.includes('Times in BST'));
  const all = screen('', { tab: 'all' });
  assert.ok(all.text.includes('Pick a track to see its best times'));
  assert.ok(all.text.includes('AI Governance'));
  const pub = screen('published', { tab: 'tech' });
  assert.ok(pub.text.includes('Published. Changes from now on are switches'));
  assert.ok(!pub.buttons.some((t) => t.includes('Publish groups')));
  const empty = screen('empty');
  assert.ok(empty.text.includes('No suggestion yet'));
  assert.ok(empty.buttons.some((t) => t.includes('Suggest now')));
  const early = screen('early');
  assert.ok(early.text.includes('Publishing opens after the confirm deadline'));
  const clash = screen('clashes');
  assert.ok(clash.text.includes('is not free for session 1, 2, 3, 4, 5, 6'));
  assert.ok(clash.text.includes('is on more groups than they can take'));
  const viewer = screen('', {}, { admin: false, powers: ['people'] });
  assert.ok(viewer.text.includes('Changing them needs the Groups and times power'));
  assert.ok(!viewer.buttons.some((t) => t.includes('Suggest again')));
  assert.equal(viewer.els.filter((e) => e.type === 'button' && /ga-chip/.test(e.props.class || '')).length, 0);
  const op = screen('', {}, { admin: false, powers: ['groups'] });
  const pubBtn = op.els.find((e) => e.type === 'button' && textOf(e) === 'Publish groups');
  assert.equal(pubBtn.props.disabled, true);
});

test('the publish preview: groups, what happens, the typed name, the mode and test mode', () => {
  const s = screen('clashes', { dialog: 'publish' });
  for (const want of ['Publish Technical AI Safety groups', 'Google Calendar sends every invite', 'Type', 'Ask me first', 'Test mode: emails go to the team only', 'not placed get an email to choose a group of their own track']) {
    assert.ok(s.text.includes(want), want);
  }
  const go = s.els.find((e) => e.type === 'button' && textOf(e) === 'Publish groups' && e.props.disabled === true);
  assert.ok(go, 'Publish stays off until everything is confirmed');
  assert.ok(s.els.some((e) => e.type === 'dialog'));
});

test('no em or en dashes in the screen files', () => {
  const bad = /[—–]/;
  for (const f of ['groups.model.js', 'groups.view.js', 'groups.js', 'groups.api.js', 'groups.mock.js', 'groups.css', 'groups.astro', 'INTEGRATION-T18.md']) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!bad.test(s), f);
  }
  for (const state of ['', 'clashes', 'published', 'empty', 'early']) assert.ok(!bad.test(screen(state, { dialog: 'publish' }).text), state);
});
