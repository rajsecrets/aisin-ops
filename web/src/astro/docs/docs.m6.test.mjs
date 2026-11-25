// node --test web/src/astro/docs/docs.m6.test.mjs
// Docs M6 (approved 24 Nov 2026, mockups/m6-docs-v2): the doc as a calm page. Cream by default and White as the one choice,
// the title on the page in Libre Baskerville 400, Satoshi for what people write, tools shown on hover and on keyboard
// focus and always on touch, the quiet scroll pill, no dash, no crimson, sizes from the approved set.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const css = read('./docs.m6.css');
const own = css.replace(/\/\*[\s\S]*?\*\//g, '');
const client = read('./docs.doc.client.js');
const page = read('../pages/docs/doc.astro');

test('M6: the stylesheet is loaded last on the doc page', () => {
  const at = page.indexOf("docs.m6.css");
  assert.ok(at > page.indexOf('docs.sheet.css'), 'after the other Docs sheets, so it wins');
});

test('M6: cream page by default, White as the one choice, kept in this browser', () => {
  assert.match(own, /--dd-cream:\s*#F7F5F0/i);
  assert.match(own, /data-paper="cream"/);
  assert.match(own, /data-paper="white"/);
  assert.match(client, /aisin\.docs\.paper/);
  assert.match(client, /'White page'/);
  assert.match(client, /'Cream page'/);
});

test('M6: one serif, Libre Baskerville 400, only for the title, the section titles and the shared top', () => {
  for (const m of own.matchAll(/font\s*:\s*(\d+)\s+(\d+)px\/(\d+)px\s+var\(--dd-serif\)/g)) assert.equal(m[1], '400', 'serif is weight 400 only');
  const serifRules = [...own.matchAll(/([^{}]+)\{[^}]*--dd-serif\)[^}]*\}/g)].map((m) => m[1].trim());
  for (const sel of serifRules) assert.match(sel, /dd-title|dd-label|dd-main|dd-page \{|\.dx\.dd-page/, `serif in ${sel}`);
  assert.match(own, /\.dd-row \.part-slot \.ProseMirror \{[^}]*var\(--f\)/, 'what people write is Satoshi');
});

test('M6: sizes, weights and colours from the approved set; no crimson; no italic; light only', () => {
  for (const m of own.matchAll(/(\d+)px\/(\d+)px/g)) assert.ok([12, 15, 18, 24, 32, 40].includes(Number(m[1])), `size ${m[1]}`);
  for (const m of own.matchAll(/font-size\s*:\s*(\d+)px/g)) assert.ok([12, 15, 18, 24, 32, 40].includes(Number(m[1])), `size ${m[1]}`);
  for (const m of own.matchAll(/(?:font\s*:\s*|font-weight\s*:\s*)(\d{3})/g)) assert.ok(['400', '500', '700'].includes(m[1]), `weight ${m[1]}`);
  assert.doesNotMatch(own, /--aisin|#9B1C2E|crimson/i, 'no crimson on the doc page');
  assert.doesNotMatch(own, /font-style\s*:\s*italic|prefers-color-scheme|color-scheme\s*:\s*dark/i);
});

test('M6: tools wait until wanted, and show on keyboard focus and always on touch', () => {
  assert.match(own, /\.dd-here \{[^}]*opacity:\s*0/);
  assert.match(own, /:focus-within \.dd-here/);
  assert.match(own, /@media \(hover: none\) \{[^}]*\.dd-here \{ opacity: 1/);
});

test('M6: the quiet scroll pill, native bars hidden', () => {
  assert.match(own, /\.pt-scroll \{ scrollbar-width: none; \}/);
  assert.match(client, /attachBars\(scroller\)/);
});

test('M6: no dash in the files', () => {
  for (const f of ['./docs.m6.css', './docs.doc.client.js', './docs.view.doc.js', './docs.m6.test.mjs']) assert.ok(!DASH.test(read(f)), f);
});
