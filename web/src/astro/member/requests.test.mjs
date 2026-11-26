// T26 /account/requests page checks (node --test src/astro/member/requests.test.mjs): no dashes, every state has its
// section, review states stay off on the live host, the inline escape is the one esc() expression, no inline handlers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const html = readFileSync(new URL('./requests.main.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('./requests.css', import.meta.url), 'utf8');
const ts = readFileSync(new URL('./requests.ts', import.meta.url), 'utf8');
const esc = readFileSync(new URL('../../static/esc.js', import.meta.url), 'utf8');

test('no em or en dashes in the page, its CSS or its spec', () => {
  for (const [name, s] of [['html', html], ['css', css], ['ts', ts]]) assert.ok(!/[\u2014\u2013]/.test(s), name);
});

test('every review state named in the head script has a section that shows it', () => {
  const states = JSON.parse(html.match(/\.includes\(s\) \? s/) && html.match(/\[('home'[^\]]+)\]/)[0].replace(/'/g, '"'));
  for (const st of states) assert.ok(new RegExp(`data-on="[^"]*\\b${st}\\b`).test(html), st);
});

test('review states are off on aisafetyindia.org', () => {
  assert.match(html, /if \(\/\*IS_LIVE_HOST\*\/false\) \['mock', 'state'\]/); // member/data.ts writes in the one list of live hosts
  assert.match(html, /\['mock', 'state'\]\.forEach\(k => q\.delete\(k\)\)/);
});

test('the inline escape is the exact esc() expression of src/static/esc.js', () => {
  const expr = esc.match(/export const esc = (.+);/)[1];
  assert.ok(html.includes(`const esc = ${expr};`));
});

test('no inline event handlers', () => {
  assert.ok(!/\son[a-z]+="/i.test(html));
});

test('the spec gives a title under 60 characters ending with the brand, and a description', async () => {
  const title = ts.match(/title: '([^']+)'/)[1];
  assert.ok(title.length <= 60 && title.endsWith(' · AI Safety India'));
  assert.ok(ts.match(/description:\s*'([^']+)'/)[1].length >= 100);
});

test('the CSS uses brand tokens for colour (no raw hex except white on crimson)', () => {
  const hex = css.match(/#[0-9a-fA-F]{3,6}\b/g) || [];
  assert.deepEqual([...new Set(hex)], ['#fff']);
});
