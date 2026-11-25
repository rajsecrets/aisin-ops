// node --test --test-concurrency=1 web/src/astro/suite/suite.size.test.mjs
// The suite's two named widths are written once (suite.size.js) and mirrored in the CSS; a third width may not appear.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { FORMS_PANEL, FORMS_PANEL_AT, FORMS_PANEL_SMALL, NARROW, PANEL, PHONE, formsPanelWidth, panelMode, watchPanel } from './suite.size.js';

const here = (p) => new URL(p, import.meta.url);
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
const cssFiles = readdirSync(here('.')).filter((f) => f.endsWith('.css'));

test('the named widths: NARROW is the Admin\'s 1000, PHONE is 760, PANEL is 1040', () => {
  assert.equal(NARROW, 1000);
  assert.equal(PHONE, 760);
  assert.equal(PANEL, 1040);
  // the Admin's own breakpoint is the same number (AdminApple.astro: 999.98px, one pixel under 1000)
  assert.match(readFileSync(here('../layouts/AdminApple.astro'), 'utf8'), /innerWidth < 1000/);
});

test('every width in a media or container query of the suite CSS is NARROW or PHONE, and PHONE is used', () => {
  assert.ok(cssFiles.includes('suite.css'));
  let phone = 0;
  for (const f of cssFiles) {
    const css = noComments(readFileSync(here(f), 'utf8'));
    for (const m of css.matchAll(/@(media|container)\b([^{]*)\{/g)) {
      for (const w of m[2].matchAll(/(max|min)-width\s*:\s*([\d.]+)px/g)) {
        const n = Number(w[2]);
        assert.ok(n === NARROW || n === PHONE, `${f}: ${m[0].trim()} uses ${n}px, a third width`);
        if (n === PHONE) phone++;
      }
      assert.doesNotMatch(m[2], /(max|min)-width\s*:\s*[\d.]+(?!px)[a-z%]/i, `${f}: widths in queries are in px`);
    }
  }
  assert.ok(phone > 0, 'the CSS mirrors PHONE');
});

test('the CSS reads only the data-panel attribute for the side panel, never a width of its own', () => {
  for (const f of cssFiles) {
    const css = noComments(readFileSync(here(f), 'utf8'));
    assert.doesNotMatch(css, /1040px/, `${f}: PANEL lives in suite.size.js only`);
  }
});

test('panelMode: a column from PANEL wide, otherwise a sheet; nonsense is a sheet', () => {
  assert.equal(panelMode(PANEL), 'column');
  assert.equal(panelMode(PANEL - 1), 'sheet');
  assert.equal(panelMode(2000), 'column');
  assert.equal(panelMode(0), 'sheet');
  for (const bad of [NaN, undefined, null, '1200', Infinity * 0, {}]) assert.equal(panelMode(bad), 'sheet', String(bad));
});

test('watchPanel sets data-panel from the main area, follows it, and stops', () => {
  const attrs = {};
  const page = { setAttribute: (k, v) => { attrs[k] = v; } };
  let width = 1200;
  const area = { getBoundingClientRect: () => ({ width }) };
  let cb = null;
  let stopped = false;
  class RO { constructor(fn) { cb = fn; } observe() {} disconnect() { stopped = true; } }
  const stop = watchPanel(page, area, { ResizeObserver: RO });
  assert.equal(attrs['data-panel'], 'column');
  width = 900;
  cb();
  assert.equal(attrs['data-panel'], 'sheet');
  stop();
  assert.equal(stopped, true);
  // no observer in this browser: set once, no error
  const once = {};
  assert.doesNotThrow(() => watchPanel({ setAttribute: (k, v) => { once[k] = v; } }, area, {})());
  assert.equal(once['data-panel'], 'sheet');
  // nothing to watch: nothing happens
  assert.doesNotThrow(() => watchPanel(null, area, { ResizeObserver: RO })());
  assert.doesNotThrow(() => watchPanel(page, null, { ResizeObserver: RO })());
});

test('the Forms questions panel is 360, or 320 in a window under 1400 (set through the CSSOM, no third media width)', () => {
  assert.equal(FORMS_PANEL, 360);
  assert.equal(FORMS_PANEL_SMALL, 320);
  assert.equal(FORMS_PANEL_AT, 1400);
  assert.equal(formsPanelWidth(1440), 360);
  assert.equal(formsPanelWidth(1400), 360);
  assert.equal(formsPanelWidth(1399), 320);
  assert.equal(formsPanelWidth(1024), 320);
  assert.equal(formsPanelWidth(Number.NaN), 320);
});
