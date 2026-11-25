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
