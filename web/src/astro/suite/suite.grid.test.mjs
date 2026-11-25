// node --test --test-concurrency=1 web/src/astro/suite/suite.grid.test.mjs
// The grid test for the suite files (docs/build/ADMIN-V3-GRID-PLAN.md, ADMIN-V3-SUITE-PLAN.md section D): the same checks
// as admin-v3/grid.test.mjs, on the suite's CSS. No browser.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const here = (p) => new URL(p, import.meta.url);
const grid = readFileSync(here('../../styles/admin-v3-grid.css'), 'utf8');
const files = readdirSync(here('.')).filter((f) => f.endsWith('.css'));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

test('the suite uses the grid properties it needs, and every one of them exists', () => {
  const root = grid.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
  for (const f of files) {
    const css = noComments(readFileSync(here(f), 'utf8'));
    for (const m of css.matchAll(/var\(--(ax-[\w-]+)/g)) {
      if (['ax-label', 'ax-label-2', 'ax-label-3', 'ax-sep', 'ax-bg', 'ax-group', 'ax-graphite'].includes(m[1])) continue; // the Admin's inks, in admin-v3.css
      assert.match(root, new RegExp(`--${m[1]}:`), `${f}: var(--${m[1]}) is not a grid property`);
    }
  }
  const all = files.map((f) => readFileSync(here(f), 'utf8')).join('\n');
  for (const p of ['ax-ctl', 'ax-ctl-in', 'ax-s2', 'ax-s4', 'ax-w-list']) assert.match(all, new RegExp(`var\\(--${p}\\)`), `${p} is used`);
});

test('the touch size is the one named property off the 4px base idea: 36 and 44, set once', () => {
  const css = noComments(readFileSync(here('suite.css'), 'utf8'));
  const defs = [...css.matchAll(/--suite-touch\s*:\s*([\d.]+)px/g)].map((m) => Number(m[1]));
  assert.deepEqual(defs, [36, 44, 44]);
  for (const v of defs) assert.equal(v % 4, 0);
  // controls take their height from it
  assert.match(css, /min-height:\s*var\(--suite-touch\)/);
});

// spacing values off the 4px base: hairlines (1px or less) need no entry; the 2px half step is the grid's own exception
test('spacing in the suite CSS is on the 4px base', () => {
  const bad = [];
  for (const f of files) {
    noComments(readFileSync(here(f), 'utf8')).split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/(?<![\w-])(margin|padding|gap|row-gap|column-gap|margin-(?:top|right|bottom|left)|padding-(?:top|right|bottom|left)|inset|top|right|bottom|left)\s*:\s*([^;}]+)/g)) {
        for (const x of m[2].matchAll(/(-?[\d.]+)px/g)) {
          const v = Math.abs(Number(x[1]));
          if (v <= 1 || v % 4 === 0 || v === 2) continue;
          bad.push(`${f}:${i + 1} ${m[0].trim()}`);
        }
      }
    });
  }
  assert.deepEqual(bad, [], `off the 4px base:\n${bad.join('\n')}`);
});

// A page column is 720 (lists and forms) or 980 (tables), through the shared properties; the side panel is 300. A small floating
// part (the dialog, the toast) has its own named width, listed here with its reason.
test('no own column width: only the shared properties, and the named small parts', () => {
  const NAMED = [
    ['the dialog: a flat sheet 460 wide (suite plan, hard part 9)', /^min\(460px,\s*calc\(100vw - 32px\)\)$/],
    ['the toast: at most 480 or the window minus a margin', /^min\(480px,\s*calc\(100vw - 32px\)\)$/],
  ];
  for (const f of files) {
    const css = noComments(readFileSync(here(f), 'utf8'));
    for (const m of css.matchAll(/(?<![\w(-])(max-width|width)\s*:\s*([^;}]+)/g)) {
      const v = m[2].trim();
      if (/^var\(--ax-(w-list|w-table|ctl|chev)\)$/.test(v) || /^(100%|auto|none|25%|50%|75%)$/.test(v)) continue;
      if (NAMED.some(([, re]) => re.test(v))) continue;
      assert.fail(`${f}: ${m[1]}: ${v} is a width of its own; use var(--ax-w-list) or var(--ax-w-table)`);
    }
    assert.doesNotMatch(css, /(?<![\w(-])(width|max-width)\s*:\s*(620|720|760|980)px/, `${f}: a raw column width`);
  }
});

test('the toolbar is the Admin\'s: the suite sets no toolbar height and keeps the title on the text line', () => {
  for (const f of files) {
    const css = noComments(readFileSync(here(f), 'utf8'));
    assert.doesNotMatch(css, /\.ax-bar\s*\{[^}]*(height|padding)\s*:/, `${f}: the toolbar height is shared`);
    assert.doesNotMatch(css, /\.ax-title\s*\{(?!\s*display:\s*none;\s*\})/, `${f}: the title is placed by the grid file (a guest page may only hide it)`);
  }
  // 16 + 36 + 8 = 60: the back control and the empty slot are the toggle's size
  const css = noComments(readFileSync(here('suite.css'), 'utf8'));
  assert.match(css, /\.suite-slot\s*\{[^}]*width:\s*var\(--ax-ctl\)[^}]*height:\s*var\(--ax-ctl\)/);
  assert.match(grid, /--ax-ctl:\s*36px/);
  assert.match(grid, /--ax-bar-pad:\s*16px/);
});
