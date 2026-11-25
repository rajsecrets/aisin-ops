// node --test --test-concurrency=1 web/src/astro/forms/forms.grid.test.mjs
// The grid test for the Forms CSS (docs/build/ADMIN-V3-GRID-PLAN.md): the toolbar is 52 high with the title on line 60, the
// page keeps the card edge 48 and the right gutter 24, spacing is on the 4px base, a column is 720 (or the answer page's 560),
// the panel is 300, rows are 44, 56 (or the answer page's 48). No browser.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const here = (p) => new URL(p, import.meta.url);
const grid = readFileSync(here('../../styles/admin-v3-grid.css'), 'utf8');
const files = readdirSync(here('.')).filter((f) => f.endsWith('.css'));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const base = noComments(readFileSync(here('forms.css'), 'utf8'));
const num = (name) => Number(grid.match(new RegExp(`--${name}:\\s*(\\d+)px`))[1]);

test('the Forms page keeps the Admin\'s lines: toolbar 52, card edge 48, right gutter 24, 8 under the toolbar, title on 60', () => {
  assert.equal(num('ax-bar-h'), 52);
  assert.equal(num('ax-gutter-l'), 48);
  assert.equal(num('ax-gutter-r'), 24);
  assert.equal(num('ax-top'), 8);
  assert.match(base, /\.fx-bar\s*\{[^}]*height:\s*52px[^}]*padding:\s*0 24px 0 16px/);
  assert.match(base, /\.fx-main\s*\{[^}]*padding:\s*8px 24px 24px 48px/);
  // 16 + 36 + 8 = 60: the back control and the empty slot are 36 wide, the gap is 8
  assert.match(base, /\.fx-back, \.fx-ib\s*\{[^}]*width:\s*36px[^}]*height:\s*36px/);
  assert.match(base, /\.fx-slot\s*\{[^}]*width:\s*36px[^}]*height:\s*36px/);
  assert.match(base, /\.fx-bar\s*\{[^}]*gap:\s*8px/);
  assert.match(base, /\.fx-in-frame \.fx-main\s*\{[^}]*padding:\s*0/, 'inside the frame the Admin\'s own padding is used');
});

test('the touch size is 36 for a mouse and 44 for a finger, set in two places', () => {
  const defs = [...base.matchAll(/--fx-touch\s*:\s*([\d.]+)px/g)].map((m) => Number(m[1]));
  assert.deepEqual(defs, [36, 44]);
  assert.match(base, /min-height:\s*var\(--fx-touch\)/);
});

// spacing values off the 4px base: hairlines (1px or less), the 2px half step and the drawing inside a mark need no entry
test('spacing in the Forms CSS is on the 4px base', () => {
  const bad = [];
  for (const f of files) {
    noComments(readFileSync(here(f), 'utf8')).split('\n').forEach((line, i) => {
      if (/\.fx-mark/.test(line)) return; // the glyph drawn inside a 20px mark (a dot, a tick, a chevron) is centred, not gridded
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

test('a column is 720 (lists and forms), the answer page is 560, the panel is 360 or 320 (--fx-panel); the small parts have named widths', () => {
  const NAMED = [
    [/^720px$/, /\.fx-(col|empty|skel|build)$/], // the questions editor alone is a 720 column, centred
    [/^1120px$/, /\.fx-colwide$/], // the Responses grid (mockups/m10-forms): wider than a list
    [/^240px$/, /\.fx-hero$/],
    [/^560px$/, /\.fx-acol$/],
    [/^min\(460px,\s*calc\(100vw - 32px\)\)$/, /\.fx-dialog$/],
    [/^min\(480px,\s*calc\(100vw - 32px\)\)$/, /\.fx-toast$/],
    [/^224px$/, /\.fx-menu$/],
  ];
  for (const f of files) {
    const c = noComments(readFileSync(here(f), 'utf8'));
    for (const m of c.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const d of m[2].matchAll(/(?<![\w(-])(max-width|min-width|width)\s*:\s*([^;}]+)/g)) {
        const v = d[2].trim();
        const px = v.match(/^([\d.]+)px$/);
        if (!px) continue;
        const n = Number(px[1]);
        if (n < 200 && !/^720|^560/.test(v)) continue; // controls, marks, icons, switches
        const sel = m[1].trim().split(',').map((x) => x.trim().replace(/^\.fx\s+/, ''));
        assert.ok(NAMED.some(([re, selRe]) => re.test(v) && sel.every((s) => selRe.test(s))), `${f}: ${d[1]}: ${v} on ${m[1].trim()}`);
      }
      assert.doesNotMatch(m[2], /(?<![\w(-])(width|max-width)\s*:\s*(620|760|980)px/, `${f}: a raw column width`);
    }
  }
  const build = noComments(readFileSync(here('forms.build.css'), 'utf8'));
  assert.match(build, /\.fx-build\s*\{[^}]*grid-template-columns:\s*minmax\(0, 720px\)/);
  assert.match(build, /data-panel="column"\]\s*\.fx-build\s*\{[^}]*grid-template-columns:\s*minmax\(0, 720px\) var\(--fx-panel, 320px\)/);
});

test('rows are 44 (one line) or 56 (two lines); the answer page\'s option rows are 48; a question row is 56', () => {
  const heights = new Map();
  for (const f of files) {
    const c = noComments(readFileSync(here(f), 'utf8'));
    for (const m of c.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const h = m[2].match(/(?<![\w-])min-height\s*:\s*(\d+)px/);
      if (/(^|[ ,])\.fx-(row|row2|qrow|choice)\b/.test(m[1].trim().replace(/\.fx\s+/g, '')) && h) heights.set(m[1].trim().replace(/\.fx\s+/g, ''), Number(h[1]));
    }
  }
  assert.equal(heights.get('.fx-row'), 44);
  // the home's list is the kit's compact table now (36 px rows, owner 24 Nov 2026), so no .fx-row2 is left
  assert.ok(!heights.has('.fx-row2') || heights.get('.fx-row2') === 56);
  assert.equal(heights.get('.fx-qrow'), 56);
  assert.equal(heights.get('.fx-choice'), 48);
});

test('a section label is 12, medium, grey, 28 over and 8 under; a card has 12px corners; cards are 16 apart', () => {
  assert.match(base, /\.fx-label\s*\{[^}]*margin:\s*28px 12px 8px[^}]*font:\s*500 12px\/16px/);
  assert.match(base, /\.fx-group\s*\{[^}]*border-radius:\s*12px/);
  assert.match(noComments(readFileSync(here('forms.build.css'), 'utf8')), /\.fx-qgroup \+ \.fx-qgroup\s*\{[^}]*margin-top:\s*16px/);
});
