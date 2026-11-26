import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mockStore } from '../admin-v2/cohort-setup.data.js';
import * as L from '../admin-v2/cohort-setup.logic.js';
import { esc } from '../../static/esc.js';
import { change, pick, VIEWS } from './settings.cohorts.client.js';
import * as V from './settings.cohorts.view.js';
import * as SV from './settings.view.js';

const mock = JSON.parse(readFileSync(new URL('../admin-v2/cohort-setup.mock.json', import.meta.url), 'utf8'));
V.useEscape(esc);
SV.useEscape(esc);

test('the three sheets are the views the Settings hash can open', () => {
  for (const v of VIEWS) assert.ok(SV.EXTRA_VIEWS.includes(v), v);
});

test('the Settings page now draws and opens the cohort sheets (the Cohorts row is no longer empty)', () => {
  const astro = readFileSync(new URL('./settings.astro', import.meta.url), 'utf8');
  assert.match(astro, /mountCohorts\(root/);
});

test('the list loads from the store and a cohort opens with its draft', async () => {
  const s = mockStore(mock, { as: 'admin' });
  const r = await s.load();
  let C = { status: 'ready', cohorts: r.cohorts, actor: r.actor, open: new Set() };
  const list = V.renderCohortSheets(C, { view: 'cohorts' });
  assert.match(list, /data-co="open"/);
  assert.doesNotMatch(list, /Loading the cohorts/);
  const id = r.cohorts[0].id;
  C = pick(C, id);
  assert.equal(C.id, id);
  assert.deepEqual(C.draft, C.saved);
  const edit = V.renderCohortSheets(C, { view: 'cohort' });
  assert.match(edit, /data-co-f="name"/);
  assert.match(edit, /Tracks/);
});

test('a change makes one change to save, and a bad value is refused in words', async () => {
  const r = await mockStore(mock).load();
  const open = r.cohorts.find((c) => !L.CLOSED.includes(c.status)) || r.cohorts[0];
  let C = pick({ status: 'ready', cohorts: r.cohorts, actor: r.actor, open: new Set() }, open.id);
  const f = L.RULES.flatMap((g) => g.fields).find((x) => L.specOf(x.key).allowed.kind === 'int' && L.editableAt(x.key, null) && !L.specOf(x.key).allowed.off);
  assert.ok(f, 'a number rule to change');
  const sp = L.specOf(f.key).allowed;
  const bad = change(C, { k: f.key, kind: 'int', value: String(sp.max + 100) });
  assert.match(bad.msg, /not allowed/);
  const cur = L.valueOf(C.draft, null, f.key);
  const next = cur === sp.min ? sp.min + 1 : sp.min;
  C = change(C, { k: f.key, kind: 'int', value: String(next) });
  assert.equal(C.msg, '');
  assert.ok(V.changeCount(C.saved, C.draft) >= 1);
});

test('save through the store writes the patch', async () => {
  const s = mockStore(mock);
  const r = await s.load();
  const c = r.cohorts[0];
  const draft = { ...V.recordOf(c), name: `${c.name} renamed` };
  await s.save(c.id, L.patchFor(V.recordOf(c), draft), { changes: [], reason: '' });
  const again = await s.load();
  assert.equal(again.cohorts.find((x) => x.id === c.id).name, `${c.name} renamed`);
});

test('New cohort: the tracks from Setup with their seats, and the three dates in one group (first-run test)', async () => {
  const V = await import('./settings.cohorts.view.js');
  const { esc } = await import('../../static/esc.js');
  V.useEscape(esc);
  const programs = [{ name: 'Technical', colour: '#5A1A2A' }, { name: 'Governance', colour: '#123B3D' }];
  const html = V.renderCohortSheets({ status: 'ready', cohorts: [], actor: null, programs, seatsDefault: { Technical: 20, Governance: 15 }, open: new Set() }, { view: 'cohort-new' });
  const sheet = html.slice(html.indexOf('data-coform="new"'), html.indexOf('</form>', html.indexOf('data-coform="new"')));
  assert.match(sheet, /Tracks and seats/);
  assert.match(sheet, /<b id="co-new-t-0">Technical<\/b>/);
  assert.match(sheet, /<b id="co-new-t-1">Governance<\/b>/);
  assert.match(sheet, /data-co-new-seat="Governance"/);
  for (const k of ['openDate', 'closeDate', 'startDate']) assert.match(sheet, new RegExp(`data-co-nd="${k}"`));
  assert.match(sheet, /Course starts/);
  assert.doesNotMatch(sheet, /usual|Applications switch/, 'plain words: no history assumed, no control that is not here');
  // one source: the new cohort's tracks are the setup's names, with the usual rules kept for the usual ones
  const t = V.tracksFromPrograms(programs, { Technical: 24 });
  assert.deepEqual(t.map((x) => x.name), ['Technical', 'Governance']);
  assert.equal(t[0].seats, 24);
  assert.ok(t[1].overrides, 'Governance keeps its group sizes');
  assert.equal(V.tracksFromPrograms([]), null);
});

test('Cohort sheet: plain names for the folded parts', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('./settings.cohorts.view.js', import.meta.url), 'utf8');
  for (const w of ["'Windows'", "'Automations'", "not automatic`", "'Test mode',"]) assert.ok(!src.includes(w), w);
  for (const w of ['Dates and deadlines', 'Automatic steps', 'Who gets emails']) assert.ok(src.includes(w), w);
});
