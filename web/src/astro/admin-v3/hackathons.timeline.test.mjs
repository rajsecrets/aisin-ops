// The new Admin (v3), Hackathons: the timeline the owner sets (mockups/m5-hackathon, PLAN-R3.md, approved 24 Nov 2026).
//   node --test web/src/astro/admin-v3/hackathons.timeline.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import { mockSource } from './hackathons.mock.js';
import * as P from './hackathons.playbook.js';
import * as T from './hackathons.timeline.js';
import * as V from './hackathons.view.js';

V.useEscape(esc);
const ev = { id: 'x', d: '2026-11-29', type: 'hub' };
const usual = T.usualPhases(ev);
const overlaps = (ps) => ps.some((p, i) => i && p.a <= ps[i - 1].b);
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

test('Usual phases: the playbook spans counted back from the event day, in order, never overlapping', () => {
  assert.deepEqual(usual.map((p) => p.id), ['intake', 'setup', 'launch', 'submit', 'close']);
  assert.deepEqual(usual.map((p) => p.name), ['Intake', 'Setup', 'Launch and fill', 'Submit', 'Close']);
  assert.equal(usual[0].a, P.addDays(ev.d, -35));
  assert.equal(usual[2].b, P.addDays(ev.d, -1));
  assert.ok(!overlaps(usual));
  assert.deepEqual(T.phasesOf({ ...ev, phases: [] }), [], 'an empty list means not set up yet');
  assert.equal(T.phasesOf(ev).length, 5, 'no list: the usual ones');
});

test('Move: a whole phase moves by whole days and stops at its neighbours', () => {
  const r = T.movePhase(usual, 'setup', 3);
  assert.equal(r.by, 0, 'Setup touches Launch and fill: no room to move later');
  const gap = T.removePhase(usual, 'launch');
  const m = T.movePhase(gap, 'setup', 4);
  assert.equal(m.by, 4);
  assert.equal(m.phases.find((p) => p.id === 'setup').a, P.addDays(usual[1].a, 4));
  const far = T.movePhase(gap, 'setup', 999);
  assert.equal(far.phases.find((p) => p.id === 'setup').b, P.addDays(gap.find((p) => p.id === 'submit').a, -1), 'stopped the day before the next phase');
  assert.ok(!overlaps(far.phases));
  assert.equal(T.movePhase(usual, 'intake', -5).by, -5, 'the first phase can move earlier freely');
  assert.equal(T.movePhase(usual, 'nope', 2).by, 0);
});

test('Resize: either end moves, a phase is at least one day, never into a neighbour', () => {
  const gap = T.removePhase(usual, 'launch');
  const longer = T.resizePhase(gap, 'setup', 'b', 3);
  const s = longer.phases.find((p) => p.id === 'setup');
  assert.equal(s.b, P.addDays(usual[1].b, 3));
  assert.equal(s.a, usual[1].a, 'the start stays');
  const tiny = T.resizePhase(usual, 'setup', 'b', -99).phases.find((p) => p.id === 'setup');
  assert.equal(tiny.a, tiny.b, 'one day at least');
  const intoPrev = T.resizePhase(usual, 'setup', 'a', -10);
  assert.equal(intoPrev.by, 0, 'Intake ends the day before Setup');
  assert.ok(!overlaps(T.resizePhase(gap, 'setup', 'b', 99).phases));
  assert.equal(T.resizePhase(usual, 'setup', 'x', 1).by, 0, 'only a and b are ends');
});

test('Steps follow a moved phase; a resize moves none; steps outside stay', () => {
  const steps = [
    { id: 's1', date: usual[1].a },
    { id: 's2', date: usual[1].b, end: P.addDays(usual[1].b, 2) },
    { id: 's3', date: usual[0].a },
  ];
  const moved = T.followSteps(steps, usual[1], 2);
  assert.equal(moved[0].date, P.addDays(usual[1].a, 2));
  assert.equal(moved[1].end, P.addDays(usual[1].b, 4), 'an end day moves with it');
  assert.equal(moved[2].date, usual[0].a, 'a step in another phase stays');
  assert.deepEqual(T.stepsInside(steps, usual[1]), ['s1', 's2']);
  assert.deepEqual(T.followSteps(steps, usual[1], 0).map((t) => t.date), steps.map((t) => t.date));
});

test('Exact days, add, rename, remove: refused when they would overlap; names are cleaned', () => {
  assert.equal(T.setPhaseDays(usual, 'setup', usual[0].a, usual[0].b), null, 'onto Intake: refused');
  const gap = T.removePhase(usual, 'launch');
  const set = T.setPhaseDays(gap, 'setup', usual[2].a, usual[2].b);
  assert.ok(set && !overlaps(set));
  assert.equal(T.addPhase(usual, { day: usual[1].a }), null, 'a day inside a phase');
  const added = T.addPhase(gap, { day: usual[2].a });
  assert.ok(added && !overlaps(added.phases));
  assert.ok(added.phases.find((p) => p.id === added.id).b < usual[3].a, 'it stops before the next phase');
  const named = T.renamePhase(usual, 'setup', '  Venue   and   setup  ');
  assert.equal(named.find((p) => p.id === 'setup').name, 'Venue and setup');
  assert.equal(T.renamePhase(usual, 'setup', '   ').find((p) => p.id === 'setup').name, 'Setup', 'an empty name is ignored');
  assert.equal(T.cleanName('x'.repeat(99)).length, T.NAME_MAX);
});

test('Clean: bad ids, bad days and overlaps from a store are dropped, not thrown on', () => {
  const dirty = [
    { id: '__proto__', name: 'x', a: '2026-11-01', b: '2026-11-02' },
    { id: 'ok', name: '<b>One</b>', a: '2026-11-01', b: '2026-11-05' },
    { id: 'over', name: 'Two', a: '2026-11-03', b: '2026-11-08' },
    { id: 'bad', name: 'Three', a: '2026-13-40', b: '2026-11-08' },
    { id: 'back', name: 'Four', a: '2026-11-10', b: '2026-11-09' },
    null,
  ];
  const c = T.cleanPhases(dirty);
  assert.deepEqual(c.map((p) => p.id), ['ok']);
  assert.equal(c[0].name, '<b>One</b>', 'kept as words; the view escapes it');
  const html = V.phaseLaneHtml({ ev: { ...ev, name: 'E' }, phases: c, gates: [], tasks: [] }, '2026-10-26', 42, { edit: true, today: '2026-11-18' });
  assert.doesNotMatch(html, /<b>One<\/b>/);
  assert.match(html, /&lt;b&gt;One&lt;\/b&gt;/);
});

test('Gates: the owner moves, adds and removes them; the store keeps only what it needs', () => {
  const g = T.gatesOfEv(ev);
  assert.deepEqual(g.map((x) => x.key), ['go', 'booked', 'ready']);
  const moved = T.moveGate(g, 'go', '2026-10-30');
  assert.equal(moved.find((x) => x.key === 'go').date, '2026-10-30');
  const added = T.addGate(g, '2026-11-20', 'Food check');
  const own = added.find((x) => x.own);
  assert.equal(own.name, 'Food check');
  assert.deepEqual(T.gatesToStore(added).find((x) => x.key === own.key), { key: own.key, name: 'Food check', date: '2026-11-20' });
  const back = T.gatesOfEv({ ...ev, gates: T.gatesToStore(T.removeGate(added, 'booked')) });
  assert.deepEqual(back.map((x) => x.key).sort(), ['g1', 'go', 'ready']);
  assert.equal(back.find((x) => x.key === 'go').name, 'Go', 'a playbook gate keeps its name and checks');
});

test('Now line and the range: what phase is on, and a strip that holds every phase and gate', () => {
  assert.equal(T.nowLine(usual, P.addDays(ev.d, -10)).text, `Launch and fill, until ${P.fmt(P.addDays(ev.d, -1))}`);
  assert.equal(T.nowLine(usual, P.addDays(ev.d, -60)).kind, 'next');
  const r = T.rangeOf(ev, usual, T.gatesOfEv(ev));
  assert.ok(r.start <= usual[0].a);
  assert.ok(P.addDays(r.start, r.weeks * 7 - 1) >= usual[usual.length - 1].b);
});

test('Sample source: phases, gates, the event day and who and when of a step are kept; live refuses them', async () => {
  const src = mockSource({ today: P.TODAY });
  const id = 'del-attribution';
  const evs = await src.events();
  const e0 = evs.find((x) => x.id === id);
  assert.ok(Array.isArray(e0.team) && e0.team.length >= 3, 'helpers to give steps to');
  const ps = T.usualPhases(e0);
  await src.setPhases(id, T.movePhase(ps, 'intake', -2).phases);
  assert.equal((await src.events()).find((x) => x.id === id).phases[0].a, P.addDays(ps[0].a, -2));
  await src.setEventDay(id, '2026-12-06');
  const e1 = (await src.events()).find((x) => x.id === id);
  assert.equal(e1.d, '2026-12-06');
  assert.equal(e1.phases[0].a, P.addDays(ps[0].a, -2), 'the phases stay where they are when the day moves');
  const s = (await src.steps(id))[3];
  await src.setWho(id, s.id, ['Isha', 'Om', '  ', 'Isha']);
  await src.setWhen(id, s.id, { date: '2026-11-26', end: '2026-11-28', at: '9:30 am' });
  const s2 = (await src.steps(id)).find((x) => x.id === s.id);
  assert.deepEqual(s2.who, ['Isha', 'Om']);
  assert.equal(s2.end, '2026-11-28');
  assert.equal(s2.at, '9:30 am');
  await src.moveSteps(id, [{ id: s.id, date: '2026-11-27', end: '2026-11-29' }]);
  assert.equal((await src.steps(id)).find((x) => x.id === s.id).date, '2026-11-27');
  const { liveSource } = await import('./hackathons.client.js');
  const live = liveSource();
  for (const k of ['setPhases', 'setGates', 'setEventDay', 'setWho', 'setWhen', 'moveSteps']) await assert.rejects(() => live[k]('x'), k);
});

test('View: several people on a step, faces never letters, the editable row and the read only row', async () => {
  const src = mockSource({ today: P.TODAY });
  const events = await src.events();
  const steps = {};
  for (const e of events) steps[e.id] = await src.steps(e.id);
  const s = steps['blr-threat'][0];
  s.who = ['Aditya', 'Isha', 'Om'];
  const m = V.modelOf({ events, steps, today: P.TODAY });
  const e = V.byId(m, 'blr-threat');
  const t = e.tasks.find((x) => x.id === s.id);
  const side = V.stepSideHtml(e, t, { late: false });
  assert.match(side, /Aditya, Isha and Om/);
  assert.match(side, /class="hk-when" data-when=/);
  assert.match(side, /data-act="remove"/);
  assert.doesNotMatch(V.avsHtml('Aditya and Prem'), /hk-av">A</, 'no letter in a face');
  assert.match(V.avsHtml('Aditya and Prem'), /data-avatar-seed="Aditya"/);
  const team = V.teamOf(e.ev).map((p) => p.name);
  for (const n of ['Aditya', 'Prem', 'Dhruva', 'Isha', 'Om', 'Dev']) assert.ok(team.includes(n), n);
  const ro = V.eventSheetHtml(m, e, { week: V.monOf(t.date), kept: new Set() }, false);
  assert.doesNotMatch(ro, /data-people=|data-when=|data-ctx="step"/, 'no pickers or menu without a store');
});

test('View: a phase shows its own span and its own steps; no phases shows the set-up card', async () => {
  const src = mockSource({ today: P.TODAY });
  const events = await src.events();
  const steps = {};
  for (const e of events) steps[e.id] = await src.steps(e.id);
  const m = V.modelOf({ events, steps, today: P.TODAY });
  const e = V.byId(m, 'del-attribution');
  const setup = e.phases.find((p) => p.id === 'setup');
  const html = V.renderEvent(m, e, { week: V.monOf(P.TODAY), openKey: null, kept: new Set(), stage: 'setup' }, true);
  assert.match(html, /<h2 class="hk-h2">Setup<\/h2><span class="hk-rng">/);
  assert.match(html, new RegExp(`${P.fmt(setup.a)} to ${P.fmt(setup.b)}`));
  assert.match(html, /class="band"[^>]*><b>Showing Setup<\/b>/);
  assert.doesNotMatch(html, /class="lens"/, 'no week marker while a phase is shown');
  assert.equal((html.match(/data-k="del-attribution:/g) || []).length, V.phaseSteps(e, setup).length, 'only its steps');
  const bare = V.modelOf({ events: events.map((x) => (x.id === 'del-attribution' ? { ...x, phases: [] } : x)), steps, today: P.TODAY });
  const empty = V.renderEvent(bare, V.byId(bare, 'del-attribution'), { week: V.monOf(P.TODAY), kept: new Set() }, true);
  assert.match(empty, /Set up the timeline/);
  assert.match(empty, /data-usual="1">Use the usual phases/);
  assert.match(V.renderEvent(m, e, { week: V.monOf(P.TODAY), kept: new Set() }, true), /<b>Now:<\/b> Launch and fill, until /);
});

test('Files: no dash and the plain rules in the timeline file', () => {
  for (const f of ['./hackathons.timeline.js', './hackathons.timeline.test.mjs']) assert.doesNotMatch(read(f), new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`), f);
  assert.doesNotMatch(read('./hackathons.timeline.js'), /document|window|fetch\(|Date\.now/, 'pure');
});

// night task 13 (SYSTEM-MAP gap 2): Luma is the source of truth for the event day
test('the event day is read from Luma when Luma has the event, never typed over it', async () => {
  const T2 = await import('./hackathons.timeline.js');
  const evs = [{ id: 'a', name: 'Agent  Attribution', d: '2026-11-29' }, { id: 'b', name: 'Threat Intel', d: '2026-12-05', luma: 'https://luma.com/threat/' }, { id: 'c', name: 'Not on Luma', d: '2026-12-12' }];
  const luma = [
    { name: 'agent attribution', start: '2026-11-30T20:00:00Z', timezone: 'Asia/Kolkata' },   // 1:30 on 1 Dec in India
    { name: 'Something else', start: '2026-12-06T04:30:00Z', url: 'https://luma.com/threat' },
    { name: 'Not on Luma', start: 'not a date' },
  ];
  const out = T2.withLuma(evs, luma);
  assert.equal(out[0].d, '2026-12-01');
  assert.equal(out[0].dFrom, 'luma');
  assert.equal(out[1].d, '2026-12-06', 'matched by its own Luma address');
  assert.deepEqual(out[2], evs[2], 'no usable Luma date: unchanged');
  assert.deepEqual(T2.withLuma(evs, null), evs);
  assert.equal(T2.dayIn('2026-11-30T20:00:00Z', 'Not/AZone'), '2026-12-01', 'a bad zone falls back to India');
  assert.equal(T2.dayIn('2026-11-30T20:00:00Z', 'Europe/London'), '2026-11-30');
  assert.equal(T2.lumaOf({ name: 'x', luma: 'javascript:alert(1)' }, [{ url: 'javascript:alert(1)', name: 'y', start: '2026-01-01' }]), null);
  const { mockSource } = await import('./hackathons.mock.js');
  const src = mockSource();
  const withDay = T2.withLuma(await src.events(), await src.luma());
  assert.deepEqual(withDay.map((e) => e.dFrom || ''), ['luma', 'luma', '']);
});
