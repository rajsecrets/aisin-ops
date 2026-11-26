// The new Admin (v3), Hackathons: the page's view, the sample source, the live source, the playbook, and the page file.
// The plan these check against: docs/build/ADMIN-V3-HACKATHONS-PLAN.md.
//   node --test --test-concurrency=1 web/src/astro/admin-v3/hackathons.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { esc } from '../../static/esc.js';
import { PAGES } from '../admin-v2/shell.js';
import * as C from './hackathons.client.js';
import { mockSource, seedSteps } from './hackathons.mock.js';
import * as P from './hackathons.playbook.js';
import * as V from './hackathons.view.js';
import { V3_PAGES } from './pages.js';

V.useEscape(esc);
const H = V.H;
const here = (f) => new URL(f, import.meta.url);
const read = (f) => readFileSync(here(f), 'utf8');
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const count = (html, re) => (html.match(re) || []).length;
const HOSTILE = '<img src=x onerror=alert(1)>"\'&';
const RAW = '<img src=x';
const TODAY = H.TODAY; // Wed 18 Nov 2026, as in the mockup
const THIS_WEEK = V.monOf(TODAY); // Mon 16 Nov

/** the sample model, with the sample source's steps */
async function sample(edit) {
  const src = mockSource({ today: H.TODAY });
  const events = await src.events();
  const steps = {};
  for (const ev of events) steps[ev.id] = await src.steps(ev.id);
  return { src, events, steps, model: V.modelOf({ events, steps, today: src.today() }), edit };
}
const attribution = (m) => V.byId(m, 'del-attribution');

// ---------- the playbook is the mockup's, unchanged ----------

test('Playbook: the ES module holds the mockup data unchanged', () => {
  const mockup = new URL('../../../../../mockups/hackathons-admin/playbook.js', import.meta.url);
  if (!existsSync(mockup)) return; // the mockup lives beside the repo, not in it
  const win = {};
  runInNewContext(readFileSync(mockup, 'utf8'), { window: win });
  for (const k of ['STAGES', 'GATES', 'ROLES', 'MODULES', 'TASKS', 'TYPES', 'SIZES', 'TODAY', 'EVENTS', 'RULES', 'OPEN']) {
    assert.deepEqual(JSON.parse(JSON.stringify(P[k])), JSON.parse(JSON.stringify(win.HOS[k])), `${k} changed`);
  }
  const ev = P.EVENTS[1];
  assert.deepEqual(JSON.parse(JSON.stringify(P.tasksFor(ev))), JSON.parse(JSON.stringify(win.HOS.tasksFor(ev))));
  assert.deepEqual(JSON.parse(JSON.stringify(P.gatesFor(ev))), JSON.parse(JSON.stringify(win.HOS.gatesFor(ev))));
});

test('Playbook: 6 stages, 3 gates, no window global', () => {
  assert.equal(P.STAGES.length, 6);
  assert.equal(P.GATES.length, 3);
  assert.doesNotMatch(read('./hackathons.playbook.js'), /window\./);
});

// ---------- the source: the same calls live and sample ----------

const CALLS = ['events', 'steps', 'setDone', 'rename', 'setRole', 'setDate', 'addStep', 'removeStep', 'restoreStep', 'reorder', 'today'];

test('Source: the live and the sample source answer the same calls', () => {
  const live = C.liveSource({ today: () => '2026-11-20' });
  const mock = mockSource({ today: H.TODAY });
  for (const c of CALLS) {
    assert.equal(typeof live[c], 'function', `live.${c}`);
    assert.equal(typeof mock[c], 'function', `mock.${c}`);
  }
  assert.equal(live.mock, false);
  assert.equal(live.canEdit, false, 'live cannot store a step');
  assert.equal(mock.mock, true);
  assert.equal(mock.canEdit, true);
});

test('Source: live has no events and refuses every change', async () => {
  const live = C.liveSource({ today: () => '2026-11-20' });
  assert.deepEqual(await live.events(), []);
  assert.deepEqual(await live.steps('x'), []);
  assert.equal(live.today(), '2026-11-20');
  for (const c of ['setDone', 'rename', 'setRole', 'setDate', 'addStep', 'removeStep', 'restoreStep', 'reorder']) {
    await assert.rejects(() => live[c]('x', 'y', 'z'), /does not exist yet/, c);
  }
});

test('Source: the sample is three events from the playbook, with steps in the playbook order', async () => {
  const { events, steps } = await sample();
  assert.deepEqual(events.map((e) => e.id), P.EVENTS.map((e) => e.id));
  assert.equal(steps['del-attribution'].length, P.tasksFor(P.EVENTS[1]).length);
  assert.deepEqual(steps['del-attribution'].map((s) => s.title), P.tasksFor(P.EVENTS[1]).map((t) => t.title));
  assert.ok(steps['del-attribution'].every((s) => typeof s.id === 'string' && typeof s.done === 'boolean' && /^\d{4}-\d{2}-\d{2}$/.test(s.date)));
  assert.equal(new Set(steps['del-attribution'].map((s) => s.id)).size, steps['del-attribution'].length, 'ids are unique');
});

test('Source: the review states', async () => {
  assert.deepEqual(await mockSource({ state: 'empty' }).events(), []);
  await assert.rejects(() => mockSource({ state: 'error' }).events());
  const never = mockSource({ state: 'loading' }).events();
  assert.equal(await Promise.race([never, new Promise((r) => setTimeout(() => r('waiting'), 30))]), 'waiting');
});

test('Source: the answers are copies; changing one does not change the next', async () => {
  const src = mockSource({ today: H.TODAY });
  const a = await src.steps('del-attribution');
  a[0].title = 'changed outside';
  assert.notEqual((await src.steps('del-attribution'))[0].title, 'changed outside');
});

// ---------- the model ----------

test('Model: a step is late when it is not done and its day has passed', () => {
  assert.equal(V.stepState({ date: '2026-11-17', done: false }, TODAY), 'over');
  assert.equal(V.stepState({ date: '2026-11-17', done: true }, TODAY), 'done');
  assert.equal(V.stepState({ date: TODAY, done: false }, TODAY), 'today');
  assert.equal(V.stepState({ date: '2026-11-19', done: false }, TODAY), 'todo');
});

test('Model: events sort by date and a bad date is dropped', async () => {
  const { model } = await sample();
  assert.deepEqual(model.events.map((e) => e.d), ['2026-11-15', '2026-11-29', '2026-12-05']);
  const m = V.modelOf({ events: [{ id: 'a', name: 'A', city: 'X', d: 'soon', type: 'hub', modules: [] }, null], steps: {}, today: TODAY });
  assert.equal(m.events.length, 0);
});

test('Model: the late steps of the sample are the mockup\'s (4 on Agent Attribution)', async () => {
  const { model } = await sample();
  assert.equal(V.overOf(attribution(model)).length, 4);
  assert.equal(V.lateAll(model), 4);
  assert.equal(V.firstEventId(model), 'del-attribution');
  assert.match(V.nextOf(attribution(model)).title, /^Name the event owner/);
});

// ---------- the four views ----------

test('Pipeline: the title, the broken rule, the strip, one lane and one card per event', async () => {
  const { model } = await sample();
  const html = V.renderPipeline(model);
  assert.match(html, /<h1 class="hk-h1">Hackathons<\/h1>/);
  assert.match(html, /Delhi has no venue partner yet\./);
  assert.equal(count(html, /class="lb /g), 3);
  assert.equal(count(html, /class="next"/g), 3);
  assert.equal(count(html, /data-open="/g), 9, 'a lane, a card and a phone row per event');
  assert.equal(count(html, /class="hk-pr"/g), 3, 'the phone list: one row per event');
  assert.match(html, /4 late/);
  assert.match(html, /<i class="today"/);
  assert.match(html, /<b>Today<\/b>/);
  assert.equal(count(html, /class="hk-gate s-/g), 9, 'three gates per event');
  assert.match(html, /Report to Apart: photos and 3 lines/);
  assert.match(html, /Aditya, today/);
  assert.match(html, /Program lead, was due Sun 25 Oct/);
});

test('Event: the heading, the team button, the strip with a week marker, the sheet', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const html = V.renderEvent(model, e, { week: THIS_WEEK, openKey: null, kept: new Set() }, true);
  assert.match(html, /<button type="button" class="pt-pick pt-pick-title hk-h1 hk-h1sel" id="hk-evsel" value="[^"]+" aria-haspopup="listbox" aria-expanded="false" aria-label="Event"/);
  assert.doesNotMatch(html, /<select/, 'the title is the kit menu, never the browser list');
  assert.match(html, /Delhi, Sun 29 Nov, 11 days to go/);
  assert.match(html, /4 roles open/);
  assert.match(html, /class="lens" tabindex="0" role="slider"/);
  assert.equal(count(html, /class="hk-gate s-/g), 3);
  assert.match(html, /6 left this week, <span class="need">4 late<\/span>/);
  assert.match(html, /aria-valuetext="Week of Mon 16 Nov"/);
  assert.equal(count(html, /&quot;value&quot;/g) >= 3, true);
  assert.match(html, /placeholder="New step"/);
});

test('New event: the sentence, the chips, the verdict, the one button', async () => {
  const { model } = await sample();
  const d = V.newDraft(model);
  assert.deepEqual({ name: d.name, city: d.city, d: d.d, type: d.type, size: d.size }, { name: 'New hackathon', city: 'Delhi', d: '2027-01-09', type: 'hub', size: 'standard' });
  assert.deepEqual(V.citiesOf(model), ['Bengaluru', 'Delhi', 'Online']);
  const html = V.renderNew(model, d, { canCreate: true });
  assert.match(html, /Run <input class="fld" id="hk-fname"/);
  assert.equal(count(html, /class="chip"/g), 5);
  assert.equal(count(html, /aria-pressed="true"/g), 3, 'a hub starts with Apart hub, Speaker and Food');
  assert.match(html, /id="hk-create"/);
  const p = V.newPlan(model, d);
  assert.equal(p.ok, false);
  assert.match(p.say, /Not ready to go\./);
  assert.match(p.say, /No event owner yet\. No on-site lead yet\./);
  assert.equal(p.button, 'Save draft');
  const ok = V.newPlan(model, { ...d, owner: 'Rishika', onsite: 'Prem' });
  assert.equal(ok.ok, true);
  assert.match(ok.say, /Good to go\./);
  assert.equal(ok.button, 'Create event');
});

test('Weekly sync: the agenda of this week and of a quiet week', async () => {
  const { model } = await sample();
  const a = V.agenda(model, THIS_WEEK);
  assert.deepEqual(a.map((x) => x.kick), ['Overdue', 'Gate', 'Gate', 'Event', 'Playbook', 'Open decision', 'Open decision', 'Open decision']);
  assert.equal(a[0].title, '4 tasks are late');
  assert.match(a[0].why, /The oldest: name the event owner and on-site lead, due Sun 25 Oct\./);
  const html = V.renderSync(model, { syncWeek: THIS_WEEK });
  assert.match(html, /<h1 class="hk-h1">Weekly sync<\/h1>/);
  assert.match(html, /Mon 16 Nov to Sun 22 Nov/);
  assert.match(html, /8 to talk through this week/);
  assert.match(html, /id="hk-lesson"/);
  assert.equal(count(html, /class="lane thin/g), 3);
  const quiet = V.agenda(model, H.addDays(THIS_WEEK, 28));
  assert.equal(quiet.some((x) => x.kick === 'Overdue'), false, 'late steps only list on this week');
  assert.ok(quiet.some((x) => x.kick === 'Playbook'));
});

test('Weekly sync: a ticked item counts down; all ticked says it is done', async () => {
  const { model } = await sample();
  const items = V.agenda(model, THIS_WEEK);
  const some = V.syncSheetHtml(model, THIS_WEEK, new Set([items[0].key]));
  assert.match(some.html, /7 to talk through this week/);
  assert.equal(count(some.html, /class="row[^"]*done/g), 1);
  const all = V.syncSheetHtml(model, THIS_WEEK, new Set(items.map((x) => x.key)));
  assert.match(all.html, /All talked through/);
  const next = V.syncSheetHtml(model, H.addDays(THIS_WEEK, 28), new Set(), null);
  assert.match(next.html, /to talk through, week of Mon 14 Dec/);
});

// ---------- the week sheet ----------

test('Week sheet: this week lists the steps in the week and every late one; counts say so', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const html = V.eventSheetHtml(model, e, { week: THIS_WEEK, kept: new Set() }, true);
  assert.equal(count(html, /<li class="row/g) - 1, 6, 'six steps and the add row');
  assert.match(html, /6 left this week, <span class="need">4 late<\/span>/);
  assert.match(html, /Late, Sun 25 Oct/);
  assert.match(html, /Late, Sun 1 Nov/);
  assert.match(html, /Thu 19 Nov/);
  assert.equal(count(html, /class="row open/g), 1, 'one row is open: the first not done');
});

test('Week sheet: the open row can be chosen; only that one is open', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const second = V.weekSteps(e, { week: THIS_WEEK, thisWeek: THIS_WEEK, today: TODAY })[1];
  const html = V.eventSheetHtml(model, e, { week: THIS_WEEK, openKey: second.id, kept: new Set() }, true);
  assert.equal(count(html, /class="row open/g), 1);
  assert.match(html, new RegExp(`class="row open ed side" data-i="1" data-k="${second.id}"`));
  assert.match(html, /aria-expanded="true"/);
});

test('Week sheet: a step ticked while late stays in this week (kept); a quiet week says so', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const late = V.overOf(e)[0];
  const done = { ...e, tasks: e.tasks.map((t) => (t.id === late.id ? { ...t, done: true, state: 'done' } : t)) };
  assert.equal(V.weekSteps(done, { week: THIS_WEEK, thisWeek: THIS_WEEK, today: TODAY }).some((t) => t.id === late.id), false);
  assert.equal(V.weekSteps(done, { week: THIS_WEEK, thisWeek: THIS_WEEK, today: TODAY, kept: new Set([late.id]) }).some((t) => t.id === late.id), true);
  const quiet = V.eventSheetHtml(model, e, { week: H.addDays(THIS_WEEK, 70), openKey: null, kept: new Set() }, true);
  assert.match(quiet, /Nothing planned that week/);
  assert.match(quiet, /data-wk="0"/);
  assert.match(quiet, /Back to this week/);
  assert.match(V.eventSheetHtml(model, { ...e, tasks: [] }, { week: THIS_WEEK, openKey: null, kept: new Set() }, true), /Look at next week/);
});

test('Week sheet: all done says so', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const ticked = { ...e, tasks: e.tasks.map((t) => ({ ...t, done: true, state: 'done' })) };
  const html = V.eventSheetHtml(model, ticked, { week: THIS_WEEK, openKey: null, kept: new Set() }, true);
  assert.match(html, /All done this week/);
  assert.equal(count(html, /class="row[^"]* done/g), V.weekSteps(ticked, { week: THIS_WEEK, thisWeek: THIS_WEEK, today: TODAY }).length);
  assert.doesNotMatch(html, /\d+ left/);
});

test('Week sheet: a done row is ticked and the tick says what it does', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const ticked = { ...e, tasks: e.tasks.map((t) => (t.id === e.tasks[0].id ? { ...t, done: true, state: 'done' } : t)) };
  const html = V.eventSheetHtml(model, ticked, { week: V.monOf(e.tasks[0].date), openKey: null, kept: new Set() }, true);
  assert.match(html, /aria-pressed="true" aria-label="Done: Pick the sprint/);
});

// ---------- tick, add, reword, move, reorder, remove, Undo: through the source ----------

test('Source: tick and untick', async () => {
  const src = mockSource({ today: H.TODAY });
  const first = (await src.steps('del-attribution')).find((s) => !s.done);
  await src.setDone('del-attribution', first.id, true);
  assert.equal((await src.steps('del-attribution')).find((s) => s.id === first.id).done, true);
  await src.setDone('del-attribution', first.id, false);
  assert.equal((await src.steps('del-attribution')).find((s) => s.id === first.id).done, false);
  // and the page counts it
  const events = await src.events();
  const steps = { 'del-attribution': await src.steps('del-attribution') };
  const before = V.overOf(V.byId(V.modelOf({ events, steps, today: TODAY }), 'del-attribution')).length;
  await src.setDone('del-attribution', first.id, true);
  steps['del-attribution'] = await src.steps('del-attribution');
  assert.equal(V.overOf(V.byId(V.modelOf({ events, steps, today: TODAY }), 'del-attribution')).length, before - 1);
});

test('Source: add a step (today, Event owner) and it shows in the week', async () => {
  const src = mockSource({ today: H.TODAY });
  const s = await src.addStep('del-attribution', { title: 'Call the venue', date: TODAY, role: 'Event owner' });
  assert.equal(s.title, 'Call the venue');
  assert.equal(s.done, false);
  assert.equal(s.own, true);
  assert.ok(s.id);
  const list = await src.steps('del-attribution');
  assert.equal(list[list.length - 1].id, s.id, 'a new step goes last');
  const m = V.modelOf({ events: await src.events(), steps: { 'del-attribution': list }, today: TODAY });
  const html = V.eventSheetHtml(m, attribution(m), { week: THIS_WEEK, openKey: null, kept: new Set() }, true);
  assert.match(html, /Call the venue/);
  assert.match(html, /7 left this week/);
});

test('Source: reword a step', async () => {
  const src = mockSource({ today: H.TODAY });
  const s = (await src.steps('del-attribution'))[3];
  await src.rename('del-attribution', s.id, 'A better words');
  assert.equal((await src.steps('del-attribution'))[3].title, 'A better words');
});

test('Source: move a step to another day; its stage follows and it can leave the week', async () => {
  const src = mockSource({ today: H.TODAY });
  const s = (await src.steps('del-attribution')).find((x) => x.date === '2026-11-19');
  await src.setDate('del-attribution', s.id, '2026-11-26');
  const moved = (await src.steps('del-attribution')).find((x) => x.id === s.id);
  assert.equal(moved.date, '2026-11-26');
  assert.equal(moved.stage, 'launch');
  const m = V.modelOf({ events: await src.events(), steps: { 'del-attribution': await src.steps('del-attribution') }, today: TODAY });
  assert.doesNotMatch(V.eventSheetHtml(m, attribution(m), { week: THIS_WEEK, openKey: null, kept: new Set() }, true), new RegExp(esc(moved.title)));
  assert.match(V.eventSheetHtml(m, attribution(m), { week: H.addDays(THIS_WEEK, 7), openKey: null, kept: new Set() }, true), new RegExp(esc(moved.title)));
});

test('Source: change who does a step', async () => {
  const src = mockSource({ today: H.TODAY });
  const s = (await src.steps('del-attribution'))[5];
  await src.setRole('del-attribution', s.id, 'Comms');
  assert.equal((await src.steps('del-attribution'))[5].role, 'Comms');
});

test('Source: reorder keeps every step and the new order', async () => {
  const src = mockSource({ today: H.TODAY });
  const ids = (await src.steps('del-attribution')).map((s) => s.id);
  const order = [ids[1], ids[0], ...ids.slice(2)];
  await src.reorder('del-attribution', order);
  assert.deepEqual((await src.steps('del-attribution')).map((s) => s.id), order);
  await assert.rejects(() => src.reorder('del-attribution', ids.slice(1)), /every step/);
});

test('Source: remove a step, then Undo puts it back where it was', async () => {
  const src = mockSource({ today: H.TODAY });
  const before = await src.steps('del-attribution');
  const victim = before[4];
  const { step, at } = await src.removeStep('del-attribution', victim.id);
  assert.equal(at, 4);
  assert.equal(step.id, victim.id);
  const gone = await src.steps('del-attribution');
  assert.equal(gone.length, before.length - 1);
  assert.equal(gone.some((s) => s.id === victim.id), false);
  await src.restoreStep('del-attribution', step, at);
  assert.deepEqual((await src.steps('del-attribution')).map((s) => s.id), before.map((s) => s.id));
  await assert.rejects(() => src.removeStep('del-attribution', 'no-such'), /No such step/);
});

// ---------- the calendar rules ----------

test('Rules: the same city on the same weekend clashes; a different weekend does not', async () => {
  const { events } = await sample();
  const ev = { id: 'n', name: 'N', city: 'Bengaluru', d: '2026-12-05', type: 'hub', owner: '', onsite: '' }; // Saturday of Threat Intel
  assert.deepEqual(H.clashes(ev, events), ['Same city, same weekend as Threat Intel, Bengaluru']);
  assert.deepEqual(V.clashIds(ev, events), ['blr-threat']);
  assert.deepEqual(V.clashIds({ ...ev, d: '2026-12-06' }, events), ['blr-threat'], 'the Sunday is the same weekend');
  assert.deepEqual(V.clashIds({ ...ev, d: '2026-12-12' }, events), []);
  assert.deepEqual(V.clashIds({ ...ev, city: 'Delhi' }, events), []);
});

test('Rules: one owner never runs two events in the same week', async () => {
  const { events } = await sample();
  const ev = { id: 'n', name: 'N', city: 'Pune', d: '2026-12-03', type: 'hub', owner: 'Aditya', onsite: 'Prem' }; // the week of Threat Intel, owned by Aditya
  assert.ok(H.clashes(ev, events).includes('Aditya already owns Threat Intel that week'));
  assert.deepEqual(V.clashIds(ev, events), ['blr-threat']);
  assert.deepEqual(V.clashIds({ ...ev, owner: 'Someone else' }, events), []);
});

test('Rules: a draft that clashes cannot go, and the verdict says why', async () => {
  const { model } = await sample();
  const d = { ...V.newDraft(model), city: 'Bengaluru', d: '2026-12-05', owner: 'Aditya', onsite: 'Prem' };
  const p = V.newPlan(model, d);
  assert.equal(p.ok, false);
  assert.match(p.say, /Same city, same weekend as Threat Intel, Bengaluru/);
  assert.match(p.say, /Aditya already owns Threat Intel that week/);
  assert.deepEqual(p.hits, ['blr-threat']);
});

test('Rules: the Go gate needs 4 weeks (2 for a fast hub), an owner and an on-site lead', async () => {
  const { model } = await sample();
  const base = { ...V.newDraft(model), owner: 'Rishika', onsite: 'Prem', d: '2027-03-06' };
  assert.equal(V.newPlan(model, base).ok, true);
  const soon = V.newPlan(model, { ...base, d: '2026-12-12' });
  assert.equal(soon.ok, false);
  assert.match(soon.say, /Only 24 days to go\. Go needs at least 4 weeks/);
  const fast = V.newPlan(model, { ...base, type: 'fast', d: '2026-12-12' });
  assert.equal(fast.ok, true, 'a fast hub needs 2 weeks only');
  const tooFast = V.newPlan(model, { ...base, type: 'fast', d: '2026-11-28' });
  assert.match(tooFast.say, /Even a fast hub needs 2 weeks/);
  const online = V.newPlan(model, { ...base, type: 'online', onsite: '', city: 'Online', d: '2027-03-06' });
  assert.equal(online.ok, true, 'an online sprint needs no on-site lead');
  assert.equal(V.newPlan(model, { ...base, d: '2026-11-01' }).ok, false);
  assert.match(V.newPlan(model, { ...base, d: '2026-11-01' }).say, /The date is in the past/);
});

test('Rules: the Pipeline line names a city with no venue partner and a clash between events', () => {
  const evs = [
    { id: 'a', name: 'A', city: 'Pune', d: '2026-12-05', type: 'hub', modules: [], owner: 'X', onsite: 'Y', comms: '', ops: '', venue: 'V' },
    { id: 'b', name: 'B', city: 'Pune', d: '2026-12-06', type: 'hub', modules: [], owner: 'Z', onsite: 'Y', comms: '', ops: '', venue: '' },
  ];
  const m = V.modelOf({ events: evs, steps: {}, today: TODAY });
  const lines = V.brokenRules(m);
  assert.ok(lines.includes('Same city, same weekend as B, Pune'));
  assert.ok(lines.includes('Pune has no venue partner yet'));
  assert.deepEqual(V.brokenRules(V.modelOf({ events: [{ ...evs[0] }], steps: {}, today: TODAY })), []);
});

test('Gates: a gate in the future is not judged; one in the past passes or is missed', async () => {
  const { model } = await sample();
  const states = (id) => Object.fromEntries(V.byId(model, id).gates.map((g) => [g.key, g.state]));
  assert.deepEqual(states('del-attribution'), { go: 'miss', booked: 'miss', ready: 'todo' });
  assert.deepEqual(states('blr-epistemics'), { go: 'done', booked: 'done', ready: 'done' });
  assert.deepEqual(states('blr-threat'), { go: 'done', booked: 'done', ready: 'todo' });
  assert.match(V.gatePopHtml(attribution(model), 'go'), /Not met: no event owner yet, no on-site lead yet\./);
  assert.doesNotMatch(V.gatePopHtml(V.byId(model, 'blr-threat'), 'ready'), /Not met/);
});

// ---------- every value from data goes through esc() ----------

async function hostileModel() {
  const events = [
    { id: 'h1', name: HOSTILE, city: HOSTILE, d: '2026-12-05', type: 'hub', modules: ['apart', 'food'], size: 'standard', owner: HOSTILE, onsite: HOSTILE, comms: HOSTILE, ops: HOSTILE, venue: '' },
    { id: 'h2', name: 'Calm', city: 'Delhi', d: '2026-11-29', type: 'hub', modules: ['apart'], size: 'standard', owner: '', onsite: '', comms: '', ops: '', venue: HOSTILE },
  ];
  const steps = {
    h1: [
      { id: 's1', title: HOSTILE, date: '2026-11-17', role: 'Event owner', stage: 'launch', module: 'core', done: false },
      { id: 's2', title: 'Fine', date: '2026-11-18', role: HOSTILE, stage: 'launch', module: 'core', done: false, at: HOSTILE },
    ],
    h2: [{ id: 's3', title: HOSTILE, date: '2026-11-19', role: 'Comms', stage: 'launch', module: 'core', done: false }],
  };
  return V.modelOf({ events, steps, today: TODAY });
}
const noRaw = (html, what) => {
  assert.equal(html.includes(RAW), false, `${what}: a raw tag got through`);
  assert.equal(html.includes('onerror=alert(1)>"'), false, `${what}: a raw quote got through`);
};

test('Escape: Pipeline, Event, New event and Weekly sync escape a hostile name, step, person and city', async () => {
  const m = await hostileModel();
  const pipe = V.renderPipeline(m);
  noRaw(pipe, 'Pipeline');
  assert.match(pipe, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/);
  const ev = V.byId(m, 'h1');
  const event = V.renderEvent(m, ev, { week: THIS_WEEK, openKey: 's1', kept: new Set() }, true);
  noRaw(event, 'Event');
  assert.ok(count(event, /&lt;img src=x/g) >= 4);
  noRaw(V.renderEvent(m, V.byId(m, 'h2'), { week: THIS_WEEK, openKey: null, kept: new Set() }, true), 'Event two');
  const d = { ...V.newDraft(m), name: HOSTILE, owner: HOSTILE, onsite: HOSTILE, city: 'Delhi' };
  noRaw(V.renderNew(m, d, { canCreate: true }), 'New event form');
  noRaw(V.newPlan(m, d).strip, 'New event strip');
  noRaw(V.newPlan(m, d).say, 'New event verdict');
  noRaw(V.renderSync(m, { syncWeek: THIS_WEEK }), 'Weekly sync');
  noRaw(V.syncSheetHtml(m, THIS_WEEK).html, 'Weekly sync sheet');
  noRaw(V.teamPopHtml(ev), 'Team');
  noRaw(V.gatePopHtml(ev, 'go'), 'Gate');
  noRaw(V.gatePopHtml(ev, 'ready'), 'Gate two');
  noRaw(V.avsHtml(HOSTILE), 'faces');
  noRaw(V.flashHtml(HOSTILE, true), 'note');
  noRaw(V.renderMessage(HOSTILE, true), 'message');
});

test('Escape: a hostile id, a hostile city option and a hostile module cannot break out of an attribute', async () => {
  const events = [{ id: 'e1', name: 'N', city: '"><u id=zz>c', d: '2026-12-05', type: 'hub', modules: [], size: 'standard', owner: '', onsite: '', comms: '', ops: '', venue: 'v' }];
  events.push({ ...events[0], id: '"><script>x</script>' }); // a hostile id is dropped by the model
  const steps = { [events[0].id]: [{ id: '"><i id=zz2>s', title: 'T', date: '2026-11-18', role: 'Comms', stage: 'launch', module: 'core', done: false }, { id: 's1', title: 'T', date: '2026-11-18', role: 'Comms', stage: 'launch', module: 'core', done: false }] };
  const m = V.modelOf({ events, steps, today: TODAY });
  assert.equal(m.items.length, 1);
  assert.equal(m.items[0].tasks.length, 1);
  for (const html of [V.renderPipeline(m), V.renderEvent(m, m.items[0], { week: THIS_WEEK, openKey: null, kept: new Set() }, true), V.renderNew(m, V.newDraft(m)), V.newPlan(m, V.newDraft(m)).strip, V.renderSync(m, { syncWeek: THIS_WEEK })]) {
    assert.equal(html.includes('<script>x'), false);
    assert.equal(html.includes('<u id=zz>'), false);
    assert.equal(html.includes('<i id=zz2>'), false);
  }
});

test('Escape: useEscape refuses a function that does not escape', () => {
  assert.throws(() => V.useEscape((s) => s), TypeError);
  assert.throws(() => V.useEscape('no'), TypeError);
  V.useEscape(esc);
});

// ---------- outside review mode: nothing that needs a store is drawn ----------

test('Live: the sheet draws no tick, add, move, reword, role or remove without a store', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const html = V.eventSheetHtml(model, e, { week: THIS_WEEK, openKey: V.overOf(e)[0].id, kept: new Set() }, false);
  assert.ok(count(html, /<li class="row/g) >= 6, 'the steps are still listed');
  assert.doesNotMatch(html, /data-act="done"/);
  assert.doesNotMatch(html, /data-act="remove"/);
  assert.doesNotMatch(html, /class="nin"/);
  assert.doesNotMatch(html, /<textarea/);
  assert.doesNotMatch(html, /data-f="role"/);
  assert.doesNotMatch(html, /data-f="date"/);
  assert.doesNotMatch(html, /New step/);
  assert.doesNotMatch(html, /<select/);
});

test('Live: the editable sheet does draw them (so the test above means something)', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const html = V.eventSheetHtml(model, e, { week: THIS_WEEK, openKey: V.overOf(e)[0].id, kept: new Set() }, true);
  assert.match(html, /data-act="done"/);
  assert.match(html, /data-act="remove"/);
  assert.match(html, /class="nin"/);
  assert.match(html, /<textarea/);
  assert.match(html, /class="pt-pill" data-people="/, 'the people on a step, a pill that opens the team');
  assert.match(html, /class="hk-when[^"]*" data-when="/, 'the day, a button that opens the date picker');
  assert.match(html, /data-ctx="step"/, 'a right click menu on each step');
});

test('Live: the new event form draws no create button without a store', async () => {
  const { model } = await sample();
  assert.doesNotMatch(V.renderNew(model, V.newDraft(model), { canCreate: false }), /hk-create/);
  assert.match(V.renderNew(model, V.newDraft(model), { canCreate: true }), /hk-create/);
});

test('Live: the empty page says what is true, in two short lines, with no control', () => {
  const html = V.renderEmptyLive();
  assert.match(html, /Nothing here yet/);
  assert.equal(count(html, /<p[ >]/g), 2);
  assert.doesNotMatch(html, /<button|<input|<select|<textarea|<a /);
  assert.doesNotMatch(html, DASHES);
  assert.ok(html.replace(/<[^>]+>/g, ' ').split(/[.]/).every((s) => s.trim().split(/\s+/).length <= 20), 'short sentences');
});

test('Live: the other states are plain', () => {
  assert.match(V.renderLoading(), /aria-busy="true"/);
  assert.match(V.renderLoading(), /role="status">Loading</);
  assert.match(V.renderMessage('Could not load.', true), /data-retry>Try again</);
  assert.doesNotMatch(V.renderMessage('Could not load.'), /data-retry/);
});

// ---------- the toolbar ----------

test('Toolbar: the four views as one capsule, one selected', () => {
  const html = V.barHtml('event');
  assert.equal(count(html, /role="tab"/g), 4);
  assert.deepEqual([...html.matchAll(/data-v="(\w+)"/g)].map((m) => m[1]), ['pipeline', 'event', 'new', 'sync']);
  assert.equal(count(html, /aria-selected="true"/g), 1);
  assert.match(html, /data-v="event"[^>]*aria-selected="true"/);
  assert.match(html, /class="p-toolbar-group hk-seg"/);
  assert.deepEqual(V.VIEWS.map((v) => v[1]), ['Pipeline', 'Event', 'New event', 'Weekly sync']);
});

// ---------- the strip ----------

test('Strip: the week axis, weekend shading and a marker that stays inside', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const range = V.eventRange(e.ev);
  const html = V.stripHtml({ start: range.start, weeks: range.weeks, lens: 4, pick: true, label: 'X', lanes: '', today: TODAY });
  assert.equal(count(html, /class="we"/g), range.weeks);
  assert.match(html, /aria-valuemax="\d+"/);
  assert.match(html, /aria-valuenow="4"/);
  assert.equal(count(V.stripHtml({ start: range.start, weeks: range.weeks, pick: false, label: 'X', lanes: '', today: TODAY }), /class="lens"/g), 0);
  const far = V.stripHtml({ start: H.addDays(range.start, 700), weeks: 6, label: 'X', lanes: '', today: TODAY });
  assert.doesNotMatch(far, /class="today"/, 'no Today line when today is off the strip');
  assert.equal(V.monOf('2026-11-22'), '2026-11-16', 'a Sunday belongs to the week before');
  assert.equal(V.monOf('2026-11-23'), '2026-11-23');
});

test('Strip: the day, the stages and the gates sit in percent of the strip', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const range = V.allRange(model);
  const lane = V.laneHtml(e, { mode: 'stages', gates: 'row', dots: true, cur: e.stage }, range.start, range.weeks * 7);
  assert.match(lane, /class="day" data-k="day" style="left:\d+\.\d+%">29</);
  assert.match(lane, /class="sp  cur" data-k="launch"|class="sp [^"]*cur" data-k="launch"/);
  assert.equal(count(lane, /class="dt /g), e.tasks.length, 'a dot for every step');
  assert.equal(count(lane, /class="dt done/g), e.tasks.filter((t) => t.state === 'done').length);
  assert.equal(count(lane, /data-gate="/g), 3);
});

// ---------- the files ----------

test('Files: the page exists with the root, "Nothing here yet" and no script before the page loads', () => {
  const page = read('../pages/admin-v3/hackathons.astro');
  assert.match(page, /active="hackathons" heading="Hackathons"/);
  assert.match(page, /<div id="hackathons-v3" class="hk">/);
  assert.match(page, /Nothing here yet/);
  const root = page.slice(page.indexOf('<div id="hackathons-v3"'), page.indexOf('<Hackathons />'));
  assert.match(root, /Nothing here yet/, 'inside the root element');
  assert.match(root, /aria-busy="true"/);
  assert.match(page, /<Hackathons \/>/);
  assert.ok(existsSync(here('./hackathons.astro')));
  assert.match(read('./hackathons.astro'), /import '\.\/hackathons\.css'/);
  assert.match(read('./hackathons.astro'), /import \{ boot \} from '\.\/hackathons\.client\.js'/);
  assert.ok(V3_PAGES.includes('hackathons'));
  assert.ok(PAGES.some((p) => p.key === 'hackathons'));
});

test('Files: no dash, no off-grid column, no extra font or size in the files', () => {
  for (const f of ['./hackathons.view.js', './hackathons.client.js', './hackathons.mock.js', './hackathons.playbook.js', './hackathons.css', './hackathons.astro', '../pages/admin-v3/hackathons.astro', './hackathons.view.test.mjs', '../../../../docs/build/ADMIN-V3-HACKATHONS-PLAN.md']) {
    assert.doesNotMatch(read(f), DASHES, `${f} has an en or em dash`);
  }
  const all = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of all.matchAll(/font-weight:\s*(\d+)|font:\s*(\d+)\s/g)) assert.ok([400, 500, 700].includes(Number(m[1] || m[2])), `weight ${m[1] || m[2]}`);
  // the phone (760 px and under, APPLE-MOBILE-GUIDE.md) has its own scale: 13 footnotes, 15 quiet lines, 17 rows, 22 the
  // Next card title (Title 2); the large title is the kit size (ax-lt)
  const PHONE = /@media \(max-width: 760px\) \{((?:[^{}]*\{[^}]*\})*[^{}]*)\}/g;
  for (const blk of all.matchAll(PHONE)) for (const m of blk[1].matchAll(/font-size:\s*([\d.]+)px|font:\s*\d+\s+([\d.]+)px/g)) assert.ok([12, 13, 15, 17, 22].includes(Number(m[1] || m[2])), `phone size ${m[1] || m[2]}`);
  const css = all.replace(PHONE, '');
  // the event title is the one serif (owner approved Libre Baskerville 400 titles, M5): only the .hk-h1sel rule may use
  // var(--serif) and the 40 px title size; every other rule stays Satoshi at 12, 14 or 24
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  for (const r of rules) {
    const title = /\.hk-h1sel(?![\w-])/.test(r.sel) && !/:hover/.test(r.sel);
    for (const m of r.body.matchAll(/font-size:\s*([\d.]+)px|font:\s*\d+\s+([\d.]+)px/g)) assert.ok((title ? [40] : [12, 14, 24]).includes(Number(m[1] || m[2])), `${r.sel}: size ${m[1] || m[2]}`);
    for (const m of r.body.matchAll(/font-family:\s*([^;]+)/g)) assert.ok(/^var\(--f\)$/.test(m[1].trim()) || (title && /^var\(--serif\)$/.test(m[1].trim())), `${r.sel}: font-family ${m[1]}`);
  }
  assert.doesNotMatch(css, /prefers-color-scheme/, 'light only');
  assert.doesNotMatch(css, /(?<![\w(-])(width|max-width)\s*:\s*(620|720|760|980)px/);
});

test('Files: nothing sends email and nothing writes to a server', () => {
  for (const f of ['./hackathons.view.js', './hackathons.client.js', './hackathons.mock.js']) {
    const s = read(f).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(s, /mailto:|sendMail|fetch\(|XMLHttpRequest|httpsCallable|firebase|firestore|setDoc|addDoc/i, f);
  }
});

test('Files: every link on the page is a page of this app', () => {
  for (const f of ['./hackathons.view.js', './hackathons.client.js']) {
    const links = [...read(f).matchAll(/href=["']([^"']+)["']/g)].map((m) => m[1]);
    assert.deepEqual(links.filter((h) => !h.startsWith('/admin-v3/')), [], f);
  }
});

test('Words: plain, no dash, and the sentences the mockup has', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const all = [
    V.renderPipeline(model),
    V.renderEvent(model, e, { week: THIS_WEEK, openKey: null, kept: new Set() }, true),
    V.renderNew(model, V.newDraft(model), { canCreate: true }),
    V.newPlan(model, V.newDraft(model)).say,
    V.renderSync(model, { syncWeek: THIS_WEEK }),
    V.teamPopHtml(e),
    V.gatePopHtml(e, 'go'),
  ].join('\n');
  assert.doesNotMatch(all, DASHES);
  for (const w of ['Hackathons', 'Weekly sync', 'New step', 'Open event', 'Not ready to go.', 'Modules on: Apart hub and Food', 'Nobody yet']) assert.ok(all.includes(w), w);
});

test('Plan: the plan file exists and names the four views', () => {
  const plan = read('../../../../docs/build/ADMIN-V3-HACKATHONS-PLAN.md');
  for (const w of ['Pipeline', 'Event', 'New event', 'Weekly sync', 'The source', 'What is real and what is sample']) assert.ok(plan.includes(w), w);
});

test('Seed: the mockup\'s rule decides which past steps are done in the sample', () => {
  const ev = P.EVENTS[1]; // Agent Attribution: no owner, no on-site, no venue
  const s = seedSteps(ev, TODAY);
  const by = (re) => s.find((x) => re.test(x.title));
  assert.equal(by(/^Pick the sprint/).done, true);
  assert.equal(by(/^Name the event owner/).done, false);
  assert.equal(by(/^Book the venue/).done, false);
  assert.equal(by(/^Full Luma page/).done, true, 'Comms is Aditya');
  assert.equal(by(/^Second push/).done, false, 'it is not due yet');
  assert.equal(seedSteps(P.EVENTS[0], TODAY).every((x) => x.date >= TODAY || x.done), true, 'the finished event has everything done');
});

// ---------- the security review's findings ----------

test('Review: step, name and person inputs carry a length limit, and the client cuts to it', async () => {
  const { model } = await sample(true);
  const e = V.byId(model, 'del-attribution');
  const sheet = V.sheetHtml({ items: [V.eventItem(e, e.tasks[0], { range: { start: THIS_WEEK, weeks: 6 }, canEdit: true, today: TODAY })], labelHtml: 'x', edit: true, tick: true, addLabel: 'New step' });
  assert.match(sheet, new RegExp(`<textarea class="tin"[^>]*maxlength="${V.LIMITS.step}"`));
  assert.match(sheet, new RegExp(`<input class="nin" maxlength="${V.LIMITS.step}"`));
  const form = V.renderNew(model, V.newDraft(model));
  for (const [id, n] of [['hk-fname', V.LIMITS.name], ['hk-fowner', V.LIMITS.person], ['hk-fonsite', V.LIMITS.person]]) assert.match(form, new RegExp(`id="${id}" maxlength="${n}"`));
  assert.match(V.syncSheetHtml(model, THIS_WEEK, new Set(), null, true).items.map((i) => i.extra || '').join(''), new RegExp(`id="hk-lesson" maxlength="${V.LIMITS.lesson}"`));
  assert.equal(V.cut('x'.repeat(5000), V.LIMITS.step).length, V.LIMITS.step);
  assert.equal(V.cut(null, 5), '');
  const src = mockSource({ today: H.TODAY });
  const s = await src.addStep('del-attribution', { title: 'y'.repeat(9999), date: TODAY, role: 'Comms' });
  assert.equal(s.title.length, V.LIMITS.step);
  await src.rename('del-attribution', s.id, 'z'.repeat(9999));
  assert.equal((await src.steps('del-attribution')).find((t) => t.id === s.id).title.length, V.LIMITS.step);
});

test('Review: the New event date has a latest day, two years on', async () => {
  const { model } = await sample(true);
  assert.equal(V.maxNewDay(TODAY), H.addDays(TODAY, 730));
  assert.doesNotMatch(V.renderNew(model, V.newDraft(model)), /type="date"/, 'the day opens the kit calendar, never the browser picker');
  assert.ok(!V.okIso('+275760-09-10') && !V.okIso('275760-09-10'), 'a six digit year is not a plain date');
  const client = read('./hackathons.client.js');
  assert.match(client, /min: today\(\),\s+max: V\.maxNewDay\(today\(\)\)/);
  assert.match(client, /V\.okIso\(start\) && start >= today\(\) && start <= V\.maxNewDay\(today\(\)\)/);
  assert.match(client, /d > V\.maxNewDay\(today\(\)\) \? V\.maxNewDay\(today\(\)\)/);
});

test('Review: a typed lesson and a half-typed step survive a redraw of the sheet', () => {
  const client = read('./hackathons.client.js');
  assert.match(client, /const typed = \$\$\(typedSel, host\)\.map/);
  assert.match(client, /typed\.forEach\(\(\[k, v\]\) =>/);
  assert.match(client, /\.extra input, \.extra \.pt-pick, \.nin/);
});

test('Review: bad ids and dates from a source are dropped, not thrown on', async () => {
  const { events, steps } = await sample(true);
  const evs = [...events, { id: '__proto__', d: '2026-12-12', name: 'x', city: 'Pune' }, { id: 'ok', d: 'not a date', name: 'y' }];
  const st = Object.create(null);
  for (const [k, v] of Object.entries(steps)) st[k] = v;
  st['del-attribution'] = [...steps['del-attribution'], { id: 'bad', title: 'a', date: '2026-99-99', role: 'Comms' }, { id: '__proto__', title: 'b', date: '2026-12-01' }, null];
  const m = V.modelOf({ events: evs, steps: st, today: TODAY });
  assert.equal(m.events.length, events.length);
  assert.equal(V.byId(m, 'del-attribution').tasks.length, steps['del-attribution'].length);
  assert.ok(V.okId('del-attribution') && V.okId('del-attribution:n3'));
  assert.ok(!V.okId('') && !V.okId(5) && !V.okId('a b') && !V.okId('<x>'));
  assert.match(read('./hackathons.client.js'), /S\.steps = Object\.create\(null\)/);
});

test('Review: the page is for people who may see it, a role is checked, and add waits for the source', () => {
  assert.ok(V.orgWide({ role: 'admin' }));
  assert.ok(V.orgWide({ role: 'operator', powers: { '*': ['analytics'] } }));
  assert.ok(!V.orgWide({ role: 'operator', powers: { c2: ['analytics'] } }));
  assert.ok(!V.orgWide(null));
  const client = read('./hackathons.client.js');
  assert.match(client, /if \(!V\.orgWide\(shell\?\.me\)\)/);
  assert.match(client, /const who = ids\.filter\(\(n\) => team\.some\(\(p\) => p\.id === n\)\)/, 'only people on the team can be put on a step');
  assert.match(client, /x\.isComposing/);
  assert.match(client, /el\.disabled = true/);
});

// ---------- the phone (phone review 25 Nov 2026) ----------

test('Phone: Hackathons sits beside the cohorts, so no tab is lit and Back goes where the person came from', async () => {
  const S = await import('./shell.views.js');
  const { fromPath } = await import('../admin-v2/shell.js');
  const m = (over) => ({ review: { mock: true, as: 'owner' }, active: 'hackathons', path: '/admin-v3/hackathons', cohort: { id: 'mock-cohort-2', name: 'Cohort 2' }, ...over });
  assert.equal(S.phoneTabOf('hackathons', '/admin-v3/hackathons'), '', 'not the Cohort tab');
  assert.equal(S.phoneTabOf('groups'), 'cohort', 'a cohort page still is');
  assert.deepEqual(S.phoneBack(m({ from: '/admin-v3/applications?mock=1&as=owner' })), { href: '/admin-v3/applications?mock=1&as=owner', label: 'Applications' });
  assert.equal(S.phoneBack(m({ from: '/admin-v3/sessions' })).label, 'Classes');
  assert.equal(S.phoneBack(m({ from: '/admin-v3/calendar' })).label, 'Calendar');
  for (const from of ['', '/admin-v3/hackathons?mock=1', 'https://evil.example/admin-v3/today', '//evil.example/admin-v3/today', '/somewhere']) {
    const b = S.phoneBack(m({ from }));
    assert.equal(b.label, 'Today', `from ${from || 'nowhere'}`);
    assert.match(b.href, /\/today\?/, 'the Today tab address');
  }
  assert.doesNotMatch(S.appbarHtml(m({ from: '' }), { esc }), /Cohort|data-cohort-open/);
  assert.equal(fromPath('http://localhost:8784/admin-v3/groups?mock=1#cohort', 'http://localhost:8784'), '/admin-v3/groups?mock=1');
  assert.equal(fromPath('https://evil.example/admin-v3/groups', 'http://localhost:8784'), '');
  assert.equal(fromPath('', 'http://localhost:8784'), '');
  assert.equal(fromPath('not a url', 'http://localhost:8784'), '');
});

test('Phone: the team shows real faces only; open roles are words, never dashed circles; nobody named says No team yet', async () => {
  const { model } = await sample();
  const e = attribution(model);
  const html = V.renderEvent(model, e, { week: THIS_WEEK, openKey: null, kept: new Set() }, true);
  assert.doesNotMatch(html, /hk-tlp/, 'a named person: the faces and "4 roles open"');
  const nobody = { owner: '', onsite: '', comms: '', ops: '' };
  const empty = V.renderEvent(model, { ...e, ev: { ...e.ev, ...nobody } }, { week: THIS_WEEK, openKey: null, kept: new Set() }, true);
  assert.match(empty, /<span class="hk-tlp">No team yet<\/span><\/button>/);
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = [...css.matchAll(/@media \(max-width: 760px\) \{((?:[^{}]*\{[^}]*\})*[^{}]*)\}/g)].map((x) => x[1]).join('\n');
  assert.match(phone, /\.hk \.hk-team \.hk-av\.none \{ display: none; \}/, 'no placeholder circle on a phone');
  assert.match(phone, /\.hk \.hk-team \.hk-tlp \{ display: inline;/);
  assert.match(css, /^\.hk-tlp \{ display: none; \}/m, 'the desktop is unchanged');
});

test('Phone: a step has one check circle; Remove is the long press menu last line in red, with Undo, never a bin on every row', () => {
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = [...css.matchAll(/@media \(max-width: 760px\) \{((?:[^{}]*\{[^}]*\})*[^{}]*)\}/g)].map((x) => x[1]).join('\n');
  assert.match(phone, /\.hk \.hk-side \.pt-pill:has\(\.pt-stack-none\) \{ display: none; \}/, 'nobody named: no second empty circle');
  assert.match(phone, /\.hk \.hk-side \.hk-ia \{ display: none; \}/, 'no bin on a phone row');
  assert.match(phone, /\.hk-flash \{[^}]*bottom: calc\(var\(--ax-dock, 96px\) \+ 84px\)/, 'Undo shows above the dock and the plus');
  const client = read('./hackathons.client.js');
  assert.match(client, /\{ key: 'rm', label: 'Remove', danger: true \}\];/, 'Remove is the last line, the red one');
  assert.match(client, /bindSwipe\(box, '\[data-ctx="step"\]', planItems, planPick/, 'swipe and long press on a step');
  assert.match(client, /flash\('Removed\. ' \+ it\.title, \(\) => \{/, 'with Undo');
});

test('Phone: the list ends above the plus, and the plus sits above the floating dock', () => {
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.ax-body:has\(\.hk-fab:not\(\[hidden\]\)\) \.ax-content \{ padding-bottom: calc\(var\(--ax-dock, 0px\) \+ 88px\); \}/);
  assert.match(read('../ui/phone.css'), /\.pt-fab\.pt-fab\.pt-fab \{[^}]*bottom: calc\(var\(--ax-dock, 0px\) \+ 16px\)/, 'the plus is placed from the dock, never on it');
});

test('Phone: crimson once (the plus); late is said in words, one marked count in ink', () => {
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = [...css.matchAll(/@media \(max-width: 760px\) \{((?:[^{}]*\{[^}]*\})*[^{}]*)\}/g)].map((x) => x[1]).join('\n');
  assert.match(phone, /\.hk \.hk-lab \.need \{ color: var\(--ax-label\); font-weight: 500; \}/);
  assert.match(phone, /\.hk \.hk-when\.late \{ color: var\(--ax-label-2\);/);
  assert.match(phone, /\.hk-pr-q\.late \{ color: var\(--ax-label\); \}/);
  assert.match(phone, /\.hk-pdet li em\.late \{ color: var\(--ax-label\);/);
  // the last word on each, in source order, is the quiet one
  const last = (sel) => [...phone.matchAll(new RegExp(`${sel} \\{ color: ([^;]+);`, 'g'))].pop()?.[1];
  assert.equal(last('\\.hk-pr-q\\.late'), 'var(--ax-label)');
  assert.equal(last('\\.hk-pdet li em\\.late'), 'var(--ax-label)');
});

test('Phone: the three views are one segmented control across the width, each part 44 px', () => {
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.ax-bar \.hk-seg \{ min-height: 44px; flex: 1 1 auto; \}/);
  assert.match(css, /\.ax-bar \.hk-seg \.p-toolbar-btn \{ flex: 1; height: 44px; min-height: 44px; font-size: 15px; \}/);
});

// ---------- the Event on a phone, variation A made calmer (docs/build/PHONE-PLAN.md section 12) ----------

const phoneCss = () => {
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/@media \(max-width: 760px\) \{((?:[^{}]*\{[^}]*\})*[^{}]*)\}/g)].map((x) => x[1]).join('\n');
};
const phoneEvent = async (over = {}) => {
  const { model } = await sample();
  const e = attribution(model);
  return { model, e, html: V.phoneEventHtml(model, e, { week: V.monOf(model.today), ...over }, true) };
};

test('Phone Event: the name is the large title (one h1) with one quiet line; no face and no "open" count in the header', async () => {
  const { e, html } = await phoneEvent();
  assert.equal(count(html, /<h1/g), 1);
  assert.match(html, /<h1 class="hk-pe-t"><button type="button" data-pe="event" aria-haspopup="dialog"[^>]*>Agent Attribution<\/button><\/h1>/);
  assert.ok(html.includes(`<p class="hk-pe-q">Delhi, ${H.fmt(e.ev.d)}, 11 days to go</p>`));
  const head = html.slice(0, html.indexOf('hk-pe-ph'));
  assert.doesNotMatch(head, /<img|pt-face|hk-av|face/, 'no face in the header');
  assert.doesNotMatch(html, /roles? open|4 open/, 'the team lives in the sheet');
});

test('Phone Event: the phase is one quiet line and a thin progress line; the checks not met are said in the plan sheet only', async () => {
  const { model, e, html } = await phoneEvent();
  const now = V.T.nowLine(e.phases, model.today).text;
  assert.match(now, /^Launch and fill, until /);
  assert.ok(html.includes(`<span>${now}</span><span class="hk-pe-bar" aria-hidden="true"><i style="width:`));
  assert.doesNotMatch(html, /not met/, 'not on the screen');
  assert.match(V.phonePlanSheetHtml(e, model.today, true), /^<p class="hk-ps-q">2 checks not met<\/p>/);
  assert.ok(V.planFrac(e, model.today) > 0 && V.planFrac(e, model.today) < 1);
});

test('Phone Event: no week strip; a small "This week" label with the week before and after (44 px)', async () => {
  const { html } = await phoneEvent();
  assert.match(html, /<p class="hk-pe-lab" aria-live="polite">This week<\/p>/);
  assert.match(html, /data-pewk="-1" aria-label="Week before"/);
  assert.match(html, /data-pewk="1" aria-label="Week after"/);
  assert.doesNotMatch(html, /class="lens"|hk-strip|wkd/, 'no strip or day row');
  assert.match(phoneCss(), /\.hk-pe-arr \{[^}]*width: 44px; height: 44px;/);
});

test('Phone Event: one Next card: "Next", late as quiet words, the title, who, and Done; nothing else on it', async () => {
  const { e: e0, html } = await phoneEvent();
  const card = html.match(/<div class="hk-pe-card"[\s\S]*?<\/div>/)[0];
  const first = e0.tasks.find((t) => t.title === 'Name the event owner and on-site lead');
  assert.ok(card.includes(`<p class="hk-pe-k"><span>Next</span><span>Late since ${H.fmt(first.date)}</span></p>`));
  assert.match(card, /<h2 class="hk-pe-ct"><button type="button" class="hk-pe-open" data-pstep="[^"]+" aria-haspopup="dialog">Name the event owner and on-site lead<\/button><\/h2>/);
  assert.match(card, /<p class="hk-pe-who">Nobody yet<\/p>/);
  assert.match(card, />Done<\/button>/);
  assert.doesNotMatch(card, /Assign|Why it matters|<details|<svg|badge/, 'Assign and Why it matters live in the sheet');
  assert.equal(count(html, /class="hk-pe-card"/g), 1);
  // a named person says the name
  const { model, e } = await phoneEvent();
  const wk = V.monOf(model.today);
  const named = { ...e, tasks: e.tasks.map((t) => (t.state === 'over' ? { ...t, state: 'done' } : t)) };
  assert.match(V.phoneEventHtml(model, named, { week: wk }, true), /<p class="hk-pe-who">Aditya<\/p>/);
});

test('Phone Event: crimson once, on Done; the plus is hidden on the Event view; late rows are ink, never crimson', async () => {
  const { html } = await phoneEvent();
  assert.equal(count(html, /p-button-primary/g), 1, 'one filled crimson button');
  assert.match(html, /class="p-button p-button-primary hk-pe-done"/);
  const css = phoneCss();
  const red = [...css.matchAll(/([^{}]+)\{([^}]*var\(--aisin\)[^}]*)\}/g)].map((m) => m[1].trim()).filter((s) => /hk-p[es]/.test(s));
  assert.deepEqual(red, ['.hk-ps-r.danger'], 'only Remove, in a sheet, uses the crimson ink');
  assert.match(css, /\.hk-pe-row\.late \.d \{ color: var\(--ax-label\); font-weight: 500; \}/);
  assert.match(V.barHtml('event'), /class="hk-fab pt-fab" data-new hidden>/, 'no plus on the Event view');
  assert.doesNotMatch(V.barHtml('pipeline'), /data-new hidden/, 'the plus stays on Pipeline');
  assert.match(read('./hackathons.client.js'), /b\.hidden = v === 'new' \|\| v === 'event';/);
});

test('Phone Event: the rest are one line rows (the title and the day), with no check circle; late rows say late to a screen reader', async () => {
  const { e, html } = await phoneEvent();
  const reg = e.tasks.find((t) => t.title === 'Register the hub on the Apart page');
  const rows = [...html.matchAll(/<li class="hk-pe-row[^"]*"[\s\S]*?<\/li>/g)].map((m) => m[0]);
  assert.equal(rows.length, 5);
  for (const r of rows) {
    assert.equal(count(r, /<span class="t">/g), 1);
    assert.equal(count(r, /<span class="d">/g), 1);
    assert.doesNotMatch(r, /hk-tick|<small|<p /, 'one line, no circle');
  }
  assert.ok(rows[0].includes(`aria-label="Register the hub on the Apart page, late since ${H.fmt(reg.date)}"><span class="t">Register the hub on the Apart page</span><span class="d">${V.phoneDay(reg)}</span>`));
  assert.match(V.phoneDay(reg), /^\d+ \w{3}$/, 'the day without the weekday');
  assert.match(phoneCss(), /\.hk-pe-rb \.t \{[^}]*white-space: nowrap;/);
  assert.match(phoneCss(), /\.hk-pe-rb \{[^}]*min-height: 48px;/);
  assert.equal(V.phoneDay({ state: 'today', date: '2026-12-01' }), 'Today');
});

test('Phone Event: a long week shows six rows, then "Show all"; done steps step back', async () => {
  const { model, e } = await phoneEvent();
  const evWeek = V.monOf(e.ev.d);
  const left = V.phoneSteps(e, { week: evWeek, thisWeek: V.monOf(model.today), today: model.today });
  assert.ok(left.length > V.PHONE_ROWS + 1);
  const html = V.phoneEventHtml(model, e, { week: evWeek }, true);
  assert.equal(count(html, /class="hk-pe-row/g), V.PHONE_ROWS);
  assert.match(html, new RegExp(`data-pmore="1"><span class="t">Show all ${left.length}</span>`));
  assert.doesNotMatch(html, /class="hk-pe-card"/, 'no Next card on another week');
  assert.equal(count(V.phoneEventHtml(model, e, { week: evWeek, all: true }, true), /class="hk-pe-row/g), left.length);
  const done = { ...e, tasks: e.tasks.map((t) => ({ ...t, state: 'done' })) };
  assert.match(V.phoneEventHtml(model, done, { week: V.monOf(model.today) }, true), /<p class="hk-pe-none">All done this week<\/p>/);
});

test('Phone Event: the sheets: events and team, a step (who, when, why, actions with Remove last), New step', async () => {
  const { model, e } = await phoneEvent();
  const ev = V.phoneEventSheetHtml(model, e);
  assert.equal(count(ev, /data-pev=/g), 3);
  assert.match(ev, /aria-current="true"/);
  assert.match(ev, /<p class="hk-ps-h">Team<\/p>/);
  assert.match(ev, /<span>Comms<\/span><em>Aditya<\/em>/);
  const t = e.tasks.find((x) => x.state === 'over');
  const st = V.phoneStepSheetHtml(e, t, true);
  assert.match(st, /Program lead, nobody yet/);
  assert.ok(st.includes(`Late since ${H.fmt(t.date)}`));
  assert.match(st, /<p class="hk-ps-h">Why it matters<\/p><p class="hk-ps-p">The Go gate needs an owner and an on-site lead\.<\/p>/);
  assert.deepEqual([...st.matchAll(/data-pact="(\w+)"/g)].map((m) => m[1]), ['done', 'assign', 'when', 'rm']);
  assert.doesNotMatch(V.phoneStepSheetHtml(e, t, false), /data-pact/, 'no actions without a store');
  assert.match(V.phoneNewStepHtml(), new RegExp(`maxlength="${V.LIMITS.step}"`));
  assert.doesNotMatch(V.phoneEventHtml(model, e, { week: V.monOf(model.today) }, false), /data-pdone|data-pnew/, 'live without a store: no Done, no New step');
});

test('Phone Event: drawn for the phone only, the desktop unchanged; escaped; no dash', async () => {
  const css = read('./hackathons.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /^\.hk-pe \{ display: none; \}/m, 'hidden above 760 px');
  assert.match(phoneCss(), /#hk-v-event > \.hk-head, #hk-v-event > \.hk-nowbar, #hk-v-event > \.hk-pplan, #hk-v-event > \.hk-focus \{ display: none; \}/);
  const { model, e } = await phoneEvent();
  const full = V.renderEvent(model, e, { week: THIS_WEEK, openKey: null, kept: new Set() }, true);
  assert.match(full, /id="hk-pe"/);
  const bad = { ...e, ev: { ...e.ev, name: HOSTILE, city: HOSTILE }, tasks: e.tasks.map((t) => ({ ...t, title: HOSTILE, who: [HOSTILE] })) };
  const all = [V.phoneEventHtml(model, bad, { week: V.monOf(model.today) }, true), V.phoneEventSheetHtml(model, bad), V.phoneStepSheetHtml(bad, bad.tasks[0], true)].join('');
  assert.ok(!all.includes(RAW));
  assert.doesNotMatch(all + V.phoneEventHtml(model, e, { week: V.monOf(model.today) }, true), DASHES);
});

test('Phone Event: swipe right ends in Done past 40 percent (or 120 px) or on a quick flick; never to the left', async () => {
  const { swipeRightEnds } = await import('../ui/swipe.js');
  assert.equal(swipeRightEnds(130, 400, 358), true);
  assert.equal(swipeRightEnds(100, 400, 358), false);
  assert.equal(swipeRightEnds(40, 50, 358), true, 'a flick');
  assert.equal(swipeRightEnds(-200, 100, 358), false);
  const client = read('./hackathons.client.js');
  assert.match(client, /bindSwipeRight\(box, '#hk-pe \[data-pk\]'/);
  assert.match(client, /bindMenu\(\s*box,\s*'#hk-pe \[data-pk\]'/);
  assert.match(client, /flash\('Done\. ' \+ t\.title, \(\) => \{/, 'Done has Undo');
});
