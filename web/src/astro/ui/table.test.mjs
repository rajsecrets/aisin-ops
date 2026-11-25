// Shared part: the dense database table (parts/table.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DENSITIES, densityClass, nextSort, sortRows, summarize, tableHtml } from './table.js';

const cols = [
  { key: 'name', label: 'Name', icon: 'person' },
  { key: 'score', label: 'Score', type: 'number', icon: 'number', align: 'end' },
  { key: 'applied', label: 'Applied', type: 'date', icon: 'date' },
];
const rows = [
  { id: 'a', name: 'Meera Shah', score: 8, applied: '2026-11-14' },
  { id: 'b', name: 'lina D Souza', score: null, applied: '2026-11-16' },
  { id: 'c', name: 'Karan Gill', score: 6.5, applied: '2026-11-19' },
  { id: 'd', name: 'Arjun Mehta', score: 8, applied: '' },
];

test('densities: compact 36 by default, short 32, medium 40, tall 56', () => {
  assert.deepEqual(DENSITIES, { short: 32, compact: 36, medium: 40, tall: 56 });
  assert.equal(densityClass(), 'pt-d-compact');
  assert.equal(densityClass('tall'), 'pt-d-tall');
  assert.equal(densityClass('huge'), 'pt-d-compact', 'an unknown density falls back to compact');
  for (const d of ['short', 'compact', 'medium', 'tall']) assert.match(tableHtml({ columns: cols, rows, density: d }), new RegExp(`class="pt-table pt-d-${d}`));
  assert.match(tableHtml({ columns: cols, rows }), /pt-d-compact/);
});

test('sort: numbers, dates and words; empty values last; stable', () => {
  const ids = (s) => sortRows(rows, cols, s).map((r) => r.id).join('');
  assert.equal(ids({ key: 'score', dir: 'asc' }), 'cadb');
  assert.equal(ids({ key: 'score', dir: 'desc' }), 'adcb', 'equal scores keep their order, empty stays last');
  assert.equal(ids({ key: 'applied', dir: 'asc' }), 'abcd');
  assert.equal(ids({ key: 'name', dir: 'asc' }), 'dcbm'.replace('m', 'a'), 'case does not matter');
  assert.equal(ids(null), 'abcd');
  assert.equal(ids({ key: 'nope', dir: 'asc' }), 'abcd');
});

test('a header click goes up, down, then back to the original order', () => {
  assert.deepEqual(nextSort(null, 'score'), { key: 'score', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'score', dir: 'asc' }, 'score'), { key: 'score', dir: 'desc' });
  assert.equal(nextSort({ key: 'score', dir: 'desc' }, 'score'), null);
  assert.deepEqual(nextSort({ key: 'name', dir: 'desc' }, 'score'), { key: 'score', dir: 'asc' });
});

test('summary bar: count and average', () => {
  const s = summarize(rows, cols, [{ key: 'name', kind: 'count' }, { key: 'score', kind: 'avg' }]);
  assert.deepEqual(s.map((x) => x.text), ['4 rows', 'Average 7.5']);
  assert.equal(summarize([], cols, [{ key: 'score', kind: 'avg' }])[0].text, 'No average yet');
  const html = tableHtml({ columns: cols, rows, summary: [{ key: 'name', kind: 'count' }] });
  assert.match(html, /<tfoot><tr class="pt-sum"><td>4 rows<\/td>/);
});

test('head: grey field icons, aria-sort, and the sort arrow on the sorted column', () => {
  const html = tableHtml({ columns: cols, rows, sort: { key: 'score', dir: 'desc' } });
  assert.match(html, /aria-sort="descending"><button type="button" class="pt-th" data-sort="score"><svg class="pt-fi"/);
  assert.equal((html.match(/class="pt-arr"/g) || []).length, 1);
  assert.equal((html.match(/aria-sort="none"/g) || []).length, 2);
});

test('rows: a key to open from, focusable, the first cell a row header; frozen first column', () => {
  const html = tableHtml({ columns: cols, rows, frozen: true, active: 'c' });
  assert.match(html, /<tr class="pt-row" data-row="a" data-ctx="row" tabindex="0" aria-selected="false"><th scope="row" class="pt-frz">Meera Shah<\/th>/);
  assert.match(html, /<tr class="pt-row pt-on" data-row="c"/);
  assert.match(html, /pt-table pt-d-compact pt-frozen/);
  assert.match(tableHtml({ columns: cols, rows: [] }), /<tr class="pt-empty"><td colspan="3">Nothing here yet\.<\/td>/);
});

test('views: tabs with counts, the current one selected', () => {
  const html = tableHtml({ columns: cols, rows, views: [{ key: 'all', label: 'All', count: 4 }, { key: 'rev', label: 'To review', count: 2 }], view: 'rev' });
  assert.match(html, /role="tablist" aria-label="Views"/);
  assert.match(html, /data-view="rev" aria-selected="true">To review<span class="pt-view-n">2<\/span>/);
});

test('every value is escaped', () => {
  const html = tableHtml({ columns: [{ key: 'name', label: '<b>x</b>' }], rows: [{ id: '"><script>', name: '<img src=x onerror=alert(1)>' }], views: [{ key: 'a"', label: '<i>', count: '<1>' }] });
  assert.doesNotMatch(html, /<script>|<img src=x|<b>x<\/b>|<i>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('rowClass adds safe class words to a row; groups draw one table with a heading row per group', () => {
  const html = tableHtml({ columns: cols, rows, rowClass: (r) => (r.id === 'c' ? 'dk-row-next "><x' : ''), groups: { by: (r) => (r.score >= 8 ? 'hi' : 'lo'), list: [{ key: 'hi', label: 'High <b>', note: '2 of 4 seats' }, { key: 'lo', label: 'Low' }, { key: 'none', label: 'Empty' }, { key: 'kept', label: 'Kept', keep: true }] } });
  assert.match(html, /<tr class="pt-row dk-row-next" data-row="c"/);
  assert.doesNotMatch(html, /"><x/, 'only plain class words pass');
  assert.equal((html.match(/<table /g) || []).length, 1);
  const heads = [...html.matchAll(/<span class="pt-grp-l">([^<]*)<\/span><span class="pt-grp-n">(\d+)<\/span>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(heads, [['High &lt;b&gt;', '2'], ['Low', '2'], ['Kept', '0']], 'empty groups are dropped unless kept; labels escaped');
  assert.match(html, /<span class="pt-grp-note">2 of 4 seats<\/span>/);
  const order = [...html.matchAll(/data-row="(\w)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['a', 'd', 'b', 'c'], 'rows stay inside their group, groups in list order');
});
