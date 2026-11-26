// The pages and who may see them (audits ROLES, A11Y, LOAD of 20 Nov 2026): the plain power line, the shared Tab trap,
// the Decisions title and sample, the Classes message, the Settings rows, and Today following the frame's person.
//   node --test --test-concurrency=1 src/astro/admin-v3/pages.gate.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import { buildSettings } from '../admin-v2/settings.logic.js';
import { mockSettings } from '../admin-v2/settings.mock.js';
import { mockInput } from '../admin-v2/today.mock.js';
import { buildToday } from '../admin-v2/today.model.js';
import { mockDecisionsApi } from './decisions.client.js';
import * as D from './decisions.view.js';
import { tabHrefs } from './applications.view.js';
import * as G from './groups.view.js';
import { gateHtml, needPower, wrapTab } from './plain.js';
import * as SS from './sessions.view.js';
import * as ST from './settings.view.js';
import { alignIds, sampleInput, viewerFromShell } from './today.sample.js';

for (const m of [D, G, SS, ST]) m.useEscape(esc);
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const here = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const MOCK = JSON.parse(readFileSync(new URL('../admin-v2/decisions.mock.json', import.meta.url), 'utf8'));
const NOW = 1_000_000;
const people = Object.fromEntries(MOCK.tracks.map((t) => [t.track.id, t.people]));
const overview = (canSend = true) => ({ cohort: MOCK.cohort, tracks: structuredClone(MOCK.tracks).map(({ people: _p, ...t }) => t), canSend });

test('needPower and gateHtml: one plain line, no Try again, the title stays for a screen reader', () => {
  assert.equal(needPower('Settings'), 'You need the Settings power for this. Ask an admin.');
  const html = gateHtml('Team', needPower('<b>x</b>'));
  assert.match(html, /<h1 class="vh" tabindex="-1">Team<\/h1>/);
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /<b>x|data-retry|Try again/);
  assert.doesNotMatch(html, DASH);
});

test('wrapTab: Tab and Shift+Tab stay inside a sheet', () => {
  const [a, b, c, out] = ['a', 'b', 'c', 'out'];
  assert.equal(wrapTab([a, b, c], c, false), a, 'Tab on the last control goes to the first');
  assert.equal(wrapTab([a, b, c], a, true), c, 'Shift+Tab on the first goes to the last');
  assert.equal(wrapTab([a, b, c], b, false), null, 'inside the sheet the browser steps by itself');
  assert.equal(wrapTab([a, b, c], b, true), null);
  assert.equal(wrapTab([a, b, c], out, false), a, 'focus outside the sheet is pulled in');
  assert.equal(wrapTab([a, b, c], null, true), c);
  assert.equal(wrapTab([], a, false), null);
});

test('every page that checks a power says it with the one line, and Settings traps Tab with the one rule', () => {
  for (const f of ['decisions.view.js', 'groups.client.js', 'team.client.js', 'settings.astro', 'feedback.astro', 'people.client.js', 'sessions.view.js']) assert.match(here(f), /needPower/, f);
  assert.match(here('settings.astro'), /wrapTab\(items, document\.activeElement, e\.shiftKey\)/);
  // the pages read the power before they build anything (so a gated page holds no data a screen reader could read)
  for (const f of ['decisions.client.js', 'groups.client.js', 'team.client.js', 'people.client.js', 'settings.astro', 'feedback.astro']) assert.match(here(f), /waitShell/, f);
  assert.match(here('today.sample.js'), /waitShell/);
});

test('Decisions: a page title in every state, and the gate says which power (no Try again)', () => {
  const m = D.buildModel(overview(), { now: NOW, people });
  assert.match(D.renderLoading(), /<h1 class="vh">Decisions<\/h1>/);
  // the page itself: the track is the title (M8 variation C, 24 Nov 2026); the letters line follows the letters model,
  // and an empty page says one true thing, with no letters line under it (7f70d6a)
  const empty = D.deskModel({ apps: [], tracks: D.tracksOf(null), track: 'all' });
  const desk = D.renderDesk(empty, { letters: m });
  assert.match(desk, /<h1 class="dk-h1"><button type="button" class="dk-title"[^>]*>All tracks<svg/);
  assert.doesNotMatch(desk, /dk-foot/);
  const some = D.renderDesk({ ...empty, counts: { ...empty.counts, all: 1 } }, { letters: m });
  assert.match(some, /<p class="dk-foot">Letters: /);
  const gate = D.renderGate('no-access');
  assert.match(gate, /<h1[^>]*>Decisions<\/h1>/);
  assert.match(gate, /You need the Decide places power for this\. Ask an admin\./);
  assert.doesNotMatch(gate, /Try again|data-retry/);
});

test('Decisions: the sample follows the person (Send off without Decide and Approve) and answers at once', async () => {
  const off = await mockDecisionsApi(MOCK, 'ready', () => NOW, { canSend: false }).overview();
  assert.equal(off.canSend, false);
  const bar = D.barHtml(D.buildModel(off, { now: NOW, people }), tabHrefs(''));
  assert.match(bar, /data-act="send-open"[^>]*disabled/);
  assert.match(bar, /Sending needs the Decide places and Approve powers/);
  assert.equal((await mockDecisionsApi(MOCK, 'ready', () => NOW).overview()).canSend, true, 'the default stays on');
  const t0 = Date.now();
  await mockDecisionsApi(MOCK, 'ready', () => NOW).overview();
  assert.ok(Date.now() - t0 < 120, 'review mode waits a few milliseconds, not 300');
  assert.doesNotMatch(here('team.client.js'), /setTimeout\(r, 200\)/, 'the Team sample no longer waits 200 ms');
});

test('Groups: the power line has no Try again button; a failed load keeps it', () => {
  const gate = G.renderMessage(needPower('Groups and times'), false);
  assert.match(gate, /You need the Groups and times power for this\. Ask an admin\./);
  assert.doesNotMatch(gate, /data-retry|Try again/);
  assert.match(G.renderMessage('Could not load the groups.'), /data-retry/);
});

test('Classes: a refusal for a missing power says which power, with no Try again; other failures keep it', () => {
  const refused = SS.renderError('You need the Sessions, Attendance or Groups power in this cohort.');
  assert.match(refused, /You need the Classes power for this\. Ask an admin\./);
  assert.doesNotMatch(refused, /data-retry|Try again|could not load/i);
  assert.equal(SS.isPowerRefusal('Classes could not load.'), false);
  assert.match(SS.renderError('x'), /data-retry/);
});

test('Settings: a row for a page the person cannot open is not drawn', () => {
  const vm = buildSettings({ ...mockSettings({ state: 'full', as: 'owner', now: Date.UTC(2026, 11, 1, 16, 10) }), now: Date.UTC(2026, 11, 1, 16, 10), host: 'localhost' });
  // the Settings tiles: each tile's controls, joined, are every row the person sees
  const all = () => ['team', 'cohorts', 'data', 'time'].map((id) => ST.controlsHtml(id, vm)).join('\n');
  const before = globalThis.aisinShell;
  try {
    globalThis.aisinShell = { me: { role: 'operator', powers: { 'c-1': ['emails'] } }, can: (p) => p === 'emails' };
    const html = all();
    assert.doesNotMatch(html, /Take applications|href="\/admin-v3\/applications"/);
    for (const gone of ['Organisations', 'Website analytics', 'Team and roles']) assert.ok(!html.includes(gone), gone);
    assert.match(html, /Time zone/);
    globalThis.aisinShell = { me: { role: 'admin' }, can: () => true };
    const full = all();
    assert.match(full, /Take applications/);
    assert.match(full, /Website analytics/);
  } finally {
    globalThis.aisinShell = before;
  }
});

test('Today follows the frame person: no power in Cohort 2 means none of its tasks; an operator sees what the powers cover', async () => {
  const base = () => alignIds(mockInput({ as: 'admin', zone: 'home', state: 'full' }));
  const reviewer = { uid: 'mock-reviewer', name: 'Lina Das', role: 'operator', powers: { 'mock-cohort-3': ['review'] } };
  const operator = { uid: 'mock-operator', name: 'Tara Menon', role: 'operator', powers: { 'mock-cohort-2': ['people', 'groups', 'sessions', 'attendance', 'approve'], '*': ['reports'] } };
  const owner = buildToday(viewerFromShell(base(), { uid: 'mock-owner', name: 'Kavya Rao', role: 'admin' }));
  const rev = buildToday(viewerFromShell(base(), reviewer));
  const op = buildToday(viewerFromShell(base(), operator));
  assert.ok(owner.needs.items.length >= 3, 'the owner keeps every task');
  assert.equal(rev.needs.items.length, 0, 'the reviewer holds no power in Cohort 2');
  assert.equal(rev.sessions.rows.length, 0);
  assert.ok(op.needs.items.length > 0 && op.needs.items.length <= owner.needs.items.length);
  assert.ok(!JSON.stringify(rev).includes('Arjun'), 'no participant name reaches a person with no power');
});

test('Today looks people up only for a cohort the person may see', async () => {
  let asked = 0;
  const find = async () => (asked++, 'u1');
  await sampleInput(mockInput, { as: 'admin', zone: 'home', state: 'full' }, find, () => false);
  assert.equal(asked, 0);
  await sampleInput(mockInput, { as: 'admin', zone: 'home', state: 'full' }, find, () => true);
  assert.ok(asked > 0);
});

test('no em or en dashes in the files of this change', () => {
  for (const f of ['plain.js', 'pages.gate.test.mjs', 'decisions.client.js', 'groups.client.js', 'team.client.js', 'settings.astro', 'feedback.astro', 'people.client.js', 'today.sample.js']) assert.doesNotMatch(here(f), DASH, f);
});
