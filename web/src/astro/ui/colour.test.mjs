// The kit's colour picker (ui/colour.js): hex parsing, the readability check, the Tonal rule from any hue, the markup.
//   node --test web/src/astro/ui/colour.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { BRAND_SWATCHES, TAG_SWATCHES, TRACK_SWATCHES, colourHtml, toOklch, contrastOf, parseHex, ratioText, readableOf, tonalOf } from './colour.js';
import { PALETTE } from './pill.js';

test('parseHex takes #RGB and #RRGGBB, with or without #, and refuses the rest', () => {
  assert.equal(parseHex('#9b1c2e'), '#9B1C2E');
  assert.equal(parseHex('9B1C2E'), '#9B1C2E');
  assert.equal(parseHex(' #abc '), '#AABBCC');
  for (const bad of ['', '#12', '#12345', 'red', 'url(x)', '#1234567', '";x', null, undefined]) assert.equal(parseHex(bad), null, String(bad));
});

test('contrast: white on ink is high, white on white is 1, the text rounds down', () => {
  assert.ok(contrastOf('#FFFFFF', '#1D1D1F') > 16);
  assert.equal(contrastOf('#FFFFFF', '#FFFFFF'), 1);
  assert.equal(ratioText('#FFFFFF', '#FFFFFF'), '1.0:1');
  assert.match(ratioText('#FFFFFF', '#9B1C2E'), /^\d+\.\d:1$/);
});

test('readableOf: a pale brand colour gets the nearest darker shade with white text at 4.5:1; a dark one stays', () => {
  assert.equal(readableOf('#9B1C2E'), '#9B1C2E');
  for (const pale of ['#F2A43A', '#E8D44D', '#7FD3C8', '#FF99AA']) {
    const fix = readableOf(pale);
    assert.ok(contrastOf('#FFFFFF', fix) >= 4.5, `${pale} -> ${fix}`);
    assert.notEqual(fix, pale);
  }
  assert.equal(readableOf('nope'), null);
});

test('tonalOf: any hue gives a light background, a thin border and text at 5.7:1 or more', () => {
  for (const h of ['#5A1A2A', '#123B3D', '#1E2042', '#2B58A2', '#F2A43A', '#00FF00', '#FFFFFF', '#000000', '#5B5B5B']) {
    const t = tonalOf(h);
    for (const k of ['bg', 'bd', 'fg']) assert.match(t[k], /^#[0-9A-F]{6}$/, `${h} ${k}`);
    assert.ok(contrastOf(t.fg, t.bg) >= 5.7, `${h}: ${t.ratio}`);
  }
  // the course hues land on the same family as the kit pill's wine and deep teal (close, not exact: one rule, any hue)
  const near = (a, b) => Math.abs(parseInt(a.slice(1, 3), 16) - parseInt(b.slice(1, 3), 16)) < 24;
  assert.ok(near(tonalOf('#5A1A2A').bg, PALETTE.wine.bg), 'wine background');
  assert.ok(near(tonalOf('#123B3D').bg, PALETTE.deepteal.bg), 'deep teal background');
  // a grey stays grey
  const g = tonalOf('#5B5B5B');
  assert.equal(g.bg.slice(1, 3), g.bg.slice(3, 5));
});

test('the swatches: brand starts with crimson; tags start with the course colours, never blue or violet first', () => {
  assert.deepEqual(BRAND_SWATCHES[0], ['Crimson', '#9B1C2E']);
  assert.deepEqual(TAG_SWATCHES.slice(0, 2).map((s) => s[1]), ['#5A1A2A', '#123B3D']);
  for (const [, h] of [...BRAND_SWATCHES, ...TAG_SWATCHES]) assert.equal(parseHex(h), h);
});

test('the markup: escaped label, no style attribute, every colour a checked hex, the hex field labelled', () => {
  const html = colourHtml({ id: 'x1', mode: 'tag', label: '<b>Colour for "x"</b>' });
  assert.doesNotMatch(html, /<b>Colour/);
  assert.match(html, /aria-label="&lt;b&gt;Colour for &quot;x&quot;&lt;\/b&gt;"/);
  assert.doesNotMatch(html, /style=/);
  for (const m of html.matchAll(/data-c="([^"]*)"/g)) assert.match(m[1], /^#[0-9A-F]{6}$/);
  assert.match(html, /<label for="x1-x">Hex<\/label><input id="x1-x" class="pt-finput pt-col-x"/);
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /aria-controls="x1-p"/);
});

test('the file: no em or en dashes, no inline handler, no browser colour input', () => {
  const src = readFileSync(new URL('./colour.js', import.meta.url), 'utf8') + readFileSync(new URL('./colour.css', import.meta.url), 'utf8');
  assert.doesNotMatch(src, new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  assert.doesNotMatch(src, /\son[a-z]+=/);
  assert.doesNotMatch(src, /type="color"/);
  // spacing on the 4px base (2px only inside a control)
  const css = readFileSync(new URL('./colour.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/(?<![\w-])(margin|padding|gap)\s*:\s*([^;}]+)/g)) for (const x of m[2].matchAll(/([\d.]+)px/g)) assert.ok(Number(x[1]) <= 2 || Number(x[1]) % 4 === 0, m[0]);
});

test('tracks never take blue or violet; Settings shows each colour row folded to its one colour', async () => {
  for (const [n, h] of TRACK_SWATCHES) {
    const [, C, hue] = toOklch(h);
    assert.ok(C < 0.03 || !(hue >= 230 && hue <= 330), `${n} ${h} is not blue or violet (hue ${Math.round(hue)})`);
  }
  assert.deepEqual(TRACK_SWATCHES.slice(0, 2).map((s) => s[1]), ['#5A1A2A', '#123B3D'], 'the course colours first');
  const { readFileSync } = await import('node:fs');
  const client = readFileSync(new URL('../admin-v3/settings.tiles.client.js', import.meta.url), 'utf8');
  assert.match(client, /swatches: kind === 'brand' \? BRAND_SWATCHES : TRACK_SWATCHES,\s*folded: true,/);
  const css = readFileSync(new URL('./colour.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-col-fold \.pt-col-s:not\(\[aria-checked="true"\]\)/);
});
