// The grid test for the new Admin (v3): no browser, it reads the CSS and the layout as text and fails when a page
// breaks the grid. The plan: docs/build/ADMIN-V3-GRID-PLAN.md. The browser check is web/tools/grid-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (p) => readFileSync(here(p), 'utf8');
const grid = read('../../styles/admin-v3-grid.css');
const layout = read('../layouts/AdminApple.astro');
const pageFiles = readdirSync(here('.')).filter((f) => f.endsWith('.css'));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

test('admin-v3-grid.css defines the shared numbers on :root', () => {
  const root = grid.match(/:root\s*\{([\s\S]*?)\n\}/);
  assert.ok(root, ':root block missing');
  const need = ['bar-h', 'bar-pad', 'ctl', 'ctl-in', 'icon-bar', 'gutter-l', 'gutter-r', 'pad', 'top', 'w-list', 'w-table', 'row-1', 'row-2',
    'row-head', 'row-s', 'icon-box', 'icon', 'row-gap', 'gap-label-top', 'gap-label-bottom', 'gap-card', 'gap-group', 'radius', 'split', 'pane-pad'];
  for (const n of need) assert.match(root[1], new RegExp('--ax-' + n + ':\\s*[\\d.]+px'), `--ax-${n} is not defined`);
  assert.match(root[1], /--ax-w-list:\s*720px/);
  assert.match(root[1], /--ax-w-table:\s*980px/);
});

test('every spacing number in the shared file is on the 4px base', () => {
  const root = grid.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
  for (const m of root.matchAll(/--ax-([\w-]+):\s*([\d.]+)px/g)) {
    // 20 (line height), 44 and 56 (rows) are multiples of 4; 300 and 260 are columns, not spacing
    if (['split', 'split-s'].includes(m[1])) continue;
    assert.equal(Number(m[2]) % 4, 0, `--ax-${m[1]} is ${m[2]}px, not a multiple of 4`);
  }
});

test('the layout loads the grid stylesheet right after admin-v3.css', () => {
  const a = layout.indexOf('admin-v3.css`}>');
  const b = layout.indexOf('admin-v3-grid.css`}>');
  assert.ok(a > 0 && b > a, 'admin-v3-grid.css must be linked after admin-v3.css');
  assert.equal(layout.slice(a, b).split('<link').length, 2, 'nothing else may sit between them');
  assert.match(read('../../../tools/sync-public.mjs'), /'admin-v3\.css', 'admin-v3-grid\.css'/, 'sync-public must copy the grid stylesheet');
});

test('the grid overlay exists only in review mode', () => {
  const at = layout.indexOf("className = 'ax-gridlay'");
  assert.ok(at > 0, 'overlay code missing');
  const guard = layout.lastIndexOf('if (review.mock) {', at);
  assert.ok(guard > 0, 'the overlay must sit inside `if (review.mock) {`');
  // nothing between the guard and the overlay closes that block early
  const between = layout.slice(guard, at);
  assert.equal((between.match(/\}/g) || []).length, 0, 'the review check must still be open where the overlay is made');
  assert.match(layout, /KeyG/);
  assert.match(layout, /get\('grid'\) === '1'/);
  assert.match(grid, /\.ax-gridlay\s*\{\s*display:\s*none/, 'the layer is hidden unless html.ax-grid');
  assert.match(grid, /pointer-events:\s*none/);
  assert.match(grid, /position:\s*absolute/);
});

test('no page sets its own width for the content column', () => {
  const okVar = /^var\(--ax-w-(list|table)\)$/;
  for (const f of pageFiles) {
    const css = noComments(read(f));
    for (const m of css.matchAll(/(?<![\w(-])max-width\s*:\s*([^;}]+)/g)) {
      const v = m[1].trim();
      if (okVar.test(v)) continue;
      // not a column: a percentage, a calc against the window, viewport units, characters, or a small part (a menu, a file chip)
      if (/^(100%|none|60%|calc\(.*\)|\d+vw|\d+ch)$/.test(v)) continue;
      // a small floating part (a toast) sized with min(<= 420px, the window minus a margin)
      const mn = v.match(/^min\((\d+)px,\s*calc\(.*\)\)$/);
      if (mn && Number(mn[1]) <= 420) continue;
      const px = v.match(/^(\d+)px$/);
      assert.ok(px && Number(px[1]) <= 420, `${f}: max-width ${v} is a column width of its own; use var(--ax-w-list) or var(--ax-w-table)`);
    }
    assert.doesNotMatch(css, /(?<![\w(-])(width|max-width)\s*:\s*(620|720|760|980)px/, `${f}: a raw column width`);
  }
});

// The only spacing values allowed off the 4px base, each with its reason. Hairlines (1px) need no entry.
const EXCEPT = [
  ['half step: 2px inside a control (segment pill inset, gap between a button and its icon, small baseline nudges)', (v) => v === 2],
  ['analytics.css: the chart axis and path arrow hang out by design', (v, f, line) => f === 'analytics.css' && v === 14 && /margin-left/.test(line)],
  ['focus rings and switch knobs are drawn with a negative inset so the ring sits outside the box', (v, f, line) => /inset:/.test(line) && [3, 2.5].includes(v)],
];
test('no page CSS uses a margin, padding or gap off the 4px base', () => {
  const bad = [];
  for (const f of pageFiles) {
    noComments(read(f)).split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/(?<![\w-])(margin|padding|gap|row-gap|column-gap|margin-(?:top|right|bottom|left)|padding-(?:top|right|bottom|left)|inset)\s*:\s*([^;}]+)/g)) {
        for (const x of m[2].matchAll(/(-?[\d.]+)px/g)) {
          const v = Math.abs(Number(x[1]));
          if (v <= 1 || v % 4 === 0) continue;
          if (EXCEPT.some(([, ok]) => ok(v, f, line))) continue;
          bad.push(`${f}:${i + 1} ${m[0].trim()}`);
        }
      }
    });
  }
  assert.deepEqual(bad, [], `off the 4px base:\n${bad.join('\n')}`);
});

test('pages use the shared numbers for the things the grid fixes', () => {
  for (const f of pageFiles) {
    const css = noComments(read(f));
    assert.doesNotMatch(css, /\.ax-bar\s*\{[^}]*height\s*:\s*\d+px/, `${f}: the toolbar height is shared`);
  }
});
