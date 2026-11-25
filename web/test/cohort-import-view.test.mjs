// T11: the import preview's markup (src/astro/admin-v2/import.view.js) against its fictional sample
// (import.mock.json, made with buildPlan). Pure string checks, no DOM. Run: node --test test/cohort-import-view.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const V = await import('../src/astro/admin-v2/import.view.js');
const M = JSON.parse(readFileSync(new URL('../src/astro/admin-v2/import.mock.json', import.meta.url), 'utf8'));
const base = (extra = {}) => ({ plan: structuredClone(M.problems), tracks: M.tracks, cohortName: M.cohortName, zone: 'Asia/Kolkata', choices: { tracks: {}, skip: [], waitlistOrder: {} }, step: 'preview', ...extra });

test('loading: the heading and a status line, no plan', () => {
  const h = V.render({ plan: null, cohortName: 'Cohort 2', zone: 'UTC' });
  assert.match(h, /<h1 class="imp-h1">Bring Cohort 2 into the new system<\/h1>/);
  assert.match(h, /role="status">Reading the applications/);
});

test('with a blocking question: Import is disabled and the fix sits beside it', () => {
  const h = V.render(base());
  assert.match(h, /Needs you: 1 question/);
  assert.match(h, /Answer the 1 question below first/);
  assert.match(h, /<button type="button" class="imp-btn" disabled>Import<\/button>/);
  assert.match(h, /<button type="button" class="pt-pick imp-select" value="" aria-haspopup="listbox"[^>]*data-pick="track"/);
  assert.doesNotMatch(h, /<select/, 'the kit menu, never the browser list');
  assert.match(h, /data-act="skip"/);
  // the notes are folded, not blocking
  assert.match(h, /<details class="imp-more"><summary>2 notes to read/);
});

test('ready: counts, waitlist order with up and down, the Import button and its confirm step', () => {
  const s = base({ plan: structuredClone(M.ready) });
  const h = V.render(s);
  assert.doesNotMatch(h, /Needs you/);
  assert.match(h, /data-act="confirm">Import<\/button>/);
  assert.match(h, /<b>5<\/b><span>participant places<\/span>/);
  assert.match(h, /aria-label="Move Karan G\. up" disabled/);
  assert.match(h, /aria-label="Move Karan G\. down"(?! disabled)/);
  const c = V.render({ ...s, step: 'confirm' });
  assert.match(c, /Write 6 places and 3 waitlist entries\?/);
  assert.match(c, /No email is sent/);
  assert.match(c, /data-act="run">Import now/);
});

test('done, changed and busy banners', () => {
  assert.match(V.render(base({ plan: structuredClone(M.ready), step: 'done', result: { written: { members: 6, waitlist: 3 }, kept: 0 } })), /Imported\.<\/b> 6 places and 3 waitlist entries written\. No email was sent/);
  assert.match(V.render(base({ error: 'changed' })), /role="alert" tabindex="-1"><b>Something changed since you looked/);
  assert.match(V.render(base({ error: 'busy' })), /Another import of this cohort is running/);
});

test('the last run shows in the reader zone with its name', () => {
  const plan = structuredClone(M.ready);
  plan.lastRun = { state: 'Done', at: '2026-11-03T06:00:00.000Z' };
  assert.match(V.render(base({ plan })), /Last imported Tue 3 Nov, 11:30 am IST\./);
  assert.match(V.render(base({ plan, zone: 'Europe/London' })), /Last imported Tue 3 Nov, 6:00 am GMT\./);
});

test('filters and paging', () => {
  const rows = M.problems.rows;
  assert.equal(V.filterRows(rows, 'all').length, rows.length);
  assert.ok(V.filterRows(rows, 'places').every((r) => r.action === 'member' || r.action === 'exists'));
  assert.ok(V.filterRows(rows, 'problems').every((r) => r.problems.length));
  const many = structuredClone(M.ready);
  many.rows = Array.from({ length: V.PAGE_SIZE + 3 }, (_, i) => ({ ...many.rows[0], appId: `x${i}`, name: `N${i}` }));
  const p2 = V.render(base({ plan: many, page: 2 }));
  assert.match(p2, /Page 2 of 2/);
  assert.match(p2, /N52/);
  assert.doesNotMatch(p2, />N0</);
});

test('moveInOrder swaps neighbours and stops at the ends', () => {
  assert.deepEqual(V.moveInOrder(['a', 'b', 'c'], 'b', 'up'), ['b', 'a', 'c']);
  assert.deepEqual(V.moveInOrder(['a', 'b', 'c'], 'c', 'down'), ['a', 'b', 'c']);
  assert.deepEqual(V.moveInOrder(['a'], 'z', 'up'), ['a']);
});

test('names and emails are escaped', () => {
  const plan = structuredClone(M.ready);
  plan.rows[0].name = '<img src=x onerror=alert(1)>';
  const h = V.render(base({ plan }));
  assert.doesNotMatch(h, /<img src=x/);
  assert.match(h, /&lt;img src=x/);
});

test('no em or en dash in the screen files or the sample', () => {
  for (const f of ['import.view.js', 'import.client.js', 'import.css', 'import.astro', 'import.mock.json']) {
    const s = readFileSync(new URL(`../src/astro/admin-v2/${f}`, import.meta.url), 'utf8');
    assert.equal(/[\u2014\u2013]/.test(s), false, f);
  }
  assert.equal(/[\u2014\u2013]/.test(V.render(base())), false);
});
