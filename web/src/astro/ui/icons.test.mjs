import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { iconSvg, LINE, FILLED } from './icons.js';

test('icons: line drawings by default, filled only for the four spaces, paint in CSS', () => {
  const line = iconSvg('cohort');
  assert.match(line, /^<svg class="ax-ic" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">/);
  assert.doesNotMatch(line, /fill=|stroke=/, 'paint lives in CSS so a kept menu keeps its look');
  for (const k of ['home', 'cohort', 'hackathons', 'suite']) {
    assert.ok(LINE[k] && FILLED[k], k);
    assert.match(iconSvg(k, { filled: true }), /class="ax-ic ax-ic-fill"/);
  }
  assert.match(iconSvg('find', { filled: true }), /class="ax-ic"/, 'no filled form: the line drawing');
});

test('icons: unknown or hostile names give an empty svg, sizes are numbers, classes are cleaned', () => {
  assert.match(iconSvg('nope'), /focusable="false"><\/svg>$/);
  assert.match(iconSvg('<script>'), /focusable="false"><\/svg>$/);
  assert.match(iconSvg('find', { size: '16' }), /width="16" height="16"/);
  assert.match(iconSvg('find', { size: 'x' }), /width="20"/);
  assert.doesNotMatch(iconSvg('find', { cls: '"><img onerror=1>' }), /<img|onerror="/);
});

test('icons: no imports, no dashes, CSS for the fill exists', () => {
  const src = readFileSync(new URL('./icons.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^import /m);
  assert.doesNotMatch(src, new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`));
  const css = readFileSync(new URL('../../styles/admin-v3.css', import.meta.url), 'utf8');
  assert.match(css, /\.ax-ic-fill \{ fill: currentColor; stroke: none; \}/);
});
