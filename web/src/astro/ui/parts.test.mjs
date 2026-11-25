// Shared parts: faces, names, people, the menu, the peek, the toast, scroll bars, popover placing, and parts.css on the scale.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { nameHtml } from './copy.js';
import { LONG_PRESS_MS, linkItems, makeLongPress, menuHtml } from './ctx.js';
import { assignFaces, faceHtml, safePhoto, stackHtml } from './face.js';
import { stepKey, peekFrameHtml } from './peek.js';
import { namesText, pillHtml, pickerHtml, toggleId } from './people.js';
import { placeAt, placeNear } from './pop.js';
import { barGeometry } from './scrollbars.js';
import { toastHtml, TOAST_MS } from './toast.js';

const here = (f) => new URL(`./${f}`, import.meta.url);

test('faces: unique per conversation, never initials, only safe pictures', () => {
  const m = assignFaces([{ uid: 'u1', name: 'Ritu' }, { uid: 'u2', name: 'Dev' }, { uid: 'u1', name: 'Ritu again' }, { uid: 'u3', photo: '/p/a.png' }, { uid: 'u4', photo: '/p/a.png' }]);
  assert.equal(m.size, 4, 'one entry per person');
  const seeds = [...m.values()].map((f) => f.seed);
  assert.equal(new Set(seeds).size, seeds.length, 'no two people share a seed');
  assert.equal(m.get('u3').photo, '/p/a.png');
  assert.equal(m.get('u4').photo, '', 'a picture already used in this conversation is not used twice');
  const clash = assignFaces([{ uid: 'x' }, { id: 'x' }]);
  assert.equal(clash.size, 1, 'the same key is the same person');
  for (const bad of ['javascript:alert(1)', '//evil.com/a.png', 'http://x.com/a.png', 'data:text/html;base64,AAA', '"><img>', 'https://tracker.example/a.png']) assert.equal(safePhoto(bad), '', bad);
  assert.equal(safePhoto('https://images.lumacdn.com/a.png'), 'https://images.lumacdn.com/a.png', 'a CSP-allowed host is kept');
  const img = faceHtml({ uid: 'u9', name: 'Kavya Rao' }, { size: 28 });
  assert.match(img, /data-avatar-seed="u9"/);
  assert.doesNotMatch(img, />KR<|%3EKR%3C|KR<\/text>/, 'the fallback has no initials');
  assert.match(faceHtml({ uid: 'p', photo: '/faces/a.png' }), /^<img class="pt-face" src="\/faces\/a.png"/);
  assert.match(stackHtml([]), /pt-stack-none/);
});

test('names: copy text behind a quiet button, escaped; no copy text means plain text', () => {
  assert.equal(nameHtml('Ritu <M>', 'r@x.org'), '<button type="button" class="pt-nm" data-copy="r@x.org" title="Click to copy r@x.org">Ritu &lt;M&gt;</button>');
  assert.equal(nameHtml('Ritu', ''), '<span class="pt-nm-plain">Ritu</span>');
});

test('people: everyone named, ticks keep team order', () => {
  assert.equal(namesText([]), 'No one yet');
  assert.equal(namesText(['Om']), 'Om');
  assert.equal(namesText(['Om', 'Dev']), 'Om and Dev');
  assert.equal(namesText(['Om', 'Dev', 'Isha', 'Priya']), 'Om, Dev, Isha and Priya', 'no "and 2 more"');
  assert.deepEqual(toggleId(['a', 'd', 'i', 'o'], ['o'], 'd'), ['d', 'o']);
  assert.deepEqual(toggleId(['a', 'd', 'i', 'o'], ['d', 'o'], 'd'), ['o']);
  const pill = pillHtml([{ id: 'om', name: 'Om Prakash' }, { id: 'dev', name: 'Dev Nair' }], { id: 'H9' });
  assert.match(pill, /data-people="H9" aria-haspopup="dialog" aria-label="Assigned to Om and Dev\. Change"/);
  const pick = pickerHtml([{ id: 'om', name: 'Om', role: 'Ops' }, { id: 'x', name: '<b>X</b>' }], ['om']);
  assert.match(pick, /class="pt-pk pt-sel" role="menuitemcheckbox" aria-checked="true" data-pick="om"/);
  assert.doesNotMatch(pick, /<b>X<\/b>/);
});

test('menu: items, separators, danger, keys, escaped', () => {
  const html = menuHtml([{ key: 'copy', label: 'Copy address', kbd: 'Ctrl C' }, '-', { key: 'rm', label: 'Remove <now>', danger: true }]);
  assert.match(html, /role="menuitem" class="pt-mi" data-mi="copy">Copy address<kbd>Ctrl C<\/kbd>/);
  assert.match(html, /role="separator"/);
  assert.match(html, /class="pt-mi pt-danger" data-mi="rm">Remove &lt;now&gt;/);
});

test('peek: J and K step and stop at the ends; the bar has up, down and close', () => {
  const k = ['a', 'b', 'c'];
  assert.equal(stepKey(k, 'a', 1), 'b');
  assert.equal(stepKey(k, 'c', 1), 'c');
  assert.equal(stepKey(k, 'a', -1), 'a');
  assert.equal(stepKey(k, 'gone', 1), 'a', 'when the current row left the view, start at the top');
  assert.equal(stepKey([], 'a', 1), null);
  const bar = peekFrameHtml('Application');
  for (const a of ['up', 'down', 'close']) assert.match(bar, new RegExp(`data-pk="${a}"`));
  assert.match(bar, /aria-label="Close Application"/);
});

test('toast: Undo only with an undo; 6 s with Undo, 2.4 s without; escaped', () => {
  assert.equal(toastHtml('Moved <b>'), '<span class="pt-toast-tx">Moved &lt;b&gt;</span>');
  assert.match(toastHtml('Removed', { undo: true }), /<button type="button" class="pt-toast-undo">Undo<\/button>/);
  assert.deepEqual(TOAST_MS, { plain: 2400, undo: 6000 });
});

test('scroll bars and popovers: the numbers', () => {
  assert.equal(barGeometry(500, 500, 0), null, 'nothing scrolls, no pill');
  assert.deepEqual(barGeometry(500, 1000, 0), { h: 250, top: 0 });
  assert.deepEqual(barGeometry(500, 1000, 500), { h: 250, top: 250 });
  assert.equal(barGeometry(100, 100000, 0).h, 24, 'never thinner than 24');
  assert.deepEqual(placeNear({ top: 100, bottom: 130, right: 400 }, 300, 200, { w: 1200, h: 800 }), { left: 100, top: 136 });
  assert.deepEqual(placeNear({ top: 700, bottom: 730, right: 400 }, 300, 200, { w: 1200, h: 800 }), { left: 100, top: 494 }, 'flips above near the bottom');
  assert.deepEqual(placeNear({ top: 10, bottom: 40, right: 50 }, 300, 200, { w: 1200, h: 800 }), { left: 8, top: 46 }, 'kept inside on the left');
  assert.deepEqual(placeAt(1190, 790, 200, 120, { w: 1200, h: 800 }), { left: 992, top: 672 });
});

test('parts.css: on the scale, no dashes, every class starts with pt-', () => {
  const css = readFileSync(here('parts.css'), 'utf8');
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of code.matchAll(/font-size:\s*(\d+)px/g)) assert.ok(['12', '14', '24'].includes(m[1]), `font-size ${m[1]}px`);
  for (const m of code.matchAll(/font:\s*(\d{3})\s+(\d+)px/g)) {
    assert.ok(['400', '500', '700'].includes(m[1]), `font weight ${m[1]}`);
    assert.ok(['12', '14', '24'].includes(m[2]), `font size ${m[2]}px`);
  }
  for (const m of code.matchAll(/font-weight:\s*(\d+)/g)) assert.ok(['400', '500', '700'].includes(m[1]), `font-weight ${m[1]}`);
  for (const m of code.matchAll(/border-radius:\s*([^;]+);/g)) assert.ok(['0', '4px', '8px', '12px', '999px', '50%'].includes(m[1].trim()), `radius ${m[1]}`);
  for (const m of code.matchAll(/\.([a-z][\w-]*)/g)) if (!/^\d/.test(m[1])) assert.ok(m[1].startsWith('pt-') || ['ax-'].some((p) => m[1].startsWith(p)), `class .${m[1]} does not start with pt-`);
  assert.doesNotMatch(css, /prefers-color-scheme:\s*dark/, 'light mode only');
  for (const f of readdirSync(here('.'))) {
    if (!/\.(js|css|mjs)$/.test(f)) continue;
    assert.doesNotMatch(readFileSync(here(f), 'utf8'), new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`), `${f} has an en or em dash`);
  }
});

test('the table rows are dense: header 32, cells padded 0 10px, densities in CSS', () => {
  const css = readFileSync(here('parts.css'), 'utf8');
  assert.match(css, /\.pt-table \{ --pt-row: 36px;/);
  for (const [d, px] of [['short', 32], ['compact', 36], ['medium', 40], ['tall', 56]]) assert.match(css, new RegExp(`\\.pt-table\\.pt-d-${d} \\{ --pt-row: ${px}px; \\}`));
  assert.match(css, /thead th \{ position: sticky; top: 0; z-index: 2; height: 32px;/);
  assert.match(css, /tbody :is\(th, td\) \{ height: var\(--pt-row\); padding: 0 10px;/);
});

test('moveTo fixes the layer itself (works without parts.css) and keeps a set z-index', async () => {
  const { moveTo } = await import('./pop.js');
  const el = { style: {} };
  moveTo(el, { left: 10, top: 20 });
  assert.equal(el.style.position, 'fixed');
  assert.equal(el.style.zIndex, '90');
  assert.equal(el.style.left, '10px');
  const el2 = { style: { zIndex: '120' } };
  moveTo(el2, { left: 0, top: 0 });
  assert.equal(el2.style.zIndex, '120');
});

test('ctx: a long press on touch opens the menu; moving or lifting first cancels it', () => {
  const timers = new Map();
  let n = 0;
  const setTimer = (fn, ms) => {
    timers.set(++n, { fn, ms });
    return n;
  };
  const clearTimer = (id) => timers.delete(id);
  const fired = [];
  const lp = makeLongPress({ setTimer, clearTimer, onFire: (x, y, t) => fired.push([x, y, t]) });
  lp.down(10, 20, 'row');
  assert.equal([...timers.values()][0].ms, LONG_PRESS_MS);
  [...timers.values()][0].fn();
  assert.deepEqual(fired, [[10, 20, 'row']]);
  lp.down(10, 20, 'row');
  lp.move(30, 40); // more than 10 px: a scroll, not a press
  assert.equal(lp.pending, false);
  lp.down(10, 20, 'row');
  lp.move(14, 22); // a small wobble keeps the press
  assert.equal(lp.pending, true);
  lp.up();
  assert.equal(lp.pending, false);
  assert.equal(fired.length, 1);
});

test('ctx: link-like things get Open, a new tab, Copy link, and Copy email only when the row carries one', () => {
  const el = (attrs) => ({ getAttribute: (k) => attrs[k] ?? null, querySelector: () => null });
  assert.deepEqual(linkItems(el({ href: '/p/1' })).map((i) => i.key), ['open', 'tab', 'link']);
  assert.deepEqual(linkItems(el({})).map((i) => i.key), ['open']);
  const withMail = linkItems(el({ href: '/p/1', 'data-email': 'a@b.org' }), [{ key: 'x', label: 'X' }]);
  assert.deepEqual(withMail.map((i) => (i === '-' ? '-' : i.key)), ['open', 'tab', 'link', 'email', '-', 'x']);
});

test('R3-4: on the live site a seed never changes a face; only the sample honours the cast seed', () => {
  assert.equal(globalThis.location, undefined, 'Node has no page: this is the live case');
  assert.equal(faceHtml({ uid: 'a', seed: 'b' }), faceHtml({ uid: 'a' }));
  const was = Object.getOwnPropertyDescriptor(globalThis, 'location');
  try {
    Object.defineProperty(globalThis, 'location', { value: { hostname: 'localhost', search: '?mock=1' }, configurable: true });
    assert.notEqual(faceHtml({ uid: 'a', seed: 'b' }), faceHtml({ uid: 'a' }), 'the sample uses the cast seed');
    Object.defineProperty(globalThis, 'location', { value: { hostname: 'aisafetyindia.org', search: '?mock=1' }, configurable: true });
    assert.equal(faceHtml({ uid: 'a', seed: 'b' }), faceHtml({ uid: 'a' }), 'mock=1 on the live host is still live');
  } finally {
    if (was) Object.defineProperty(globalThis, 'location', was);
    else delete globalThis.location;
  }
});
