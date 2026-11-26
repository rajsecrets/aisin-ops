// The kit's swipe the card (ui/swipecard.js): the rules (which way, the line, a flick, spring back, a long press, a tap)
// in Node; a mouse drag, a touch drag and a vertical touch scroll in a real browser on a small page served from web/src
// (skipped, not failed, when no browser can start).
//   node --test web/src/astro/ui/swipecard.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { axisOf, makeSwipe, swipeOutcome, SWIPE_SHARE, HOLD_MS } from './swipecard.js';

test('axisOf: sideways only once clearly sideways; up and down is the page', () => {
  assert.equal(axisOf(4, 3), '', 'too small to tell');
  assert.equal(axisOf(12, 4), 'x');
  assert.equal(axisOf(-12, 4), 'x');
  assert.equal(axisOf(6, 14), 'y');
  assert.equal(axisOf(10, 10), 'y', 'a diagonal is a scroll, never a drag');
});

test('swipeOutcome: past 35 percent of the width commits, short springs back, a fast flick commits', () => {
  assert.equal(SWIPE_SHARE, 0.35);
  const w = 358; // the card at 390 px
  assert.equal(swipeOutcome(126, 0, w), 'right', 'past the line');
  assert.equal(swipeOutcome(-126, 0, w), 'left');
  assert.equal(swipeOutcome(120, 0, w), '', 'just short: springs back');
  assert.equal(swipeOutcome(-40, -0.2, w), '', 'slow and short: springs back');
  assert.equal(swipeOutcome(60, 0.9, w), 'right', 'a flick');
  assert.equal(swipeOutcome(-60, -0.9, w), 'left', 'a flick left');
  assert.equal(swipeOutcome(30, 2, w), '', 'a flick still has to travel');
  assert.equal(swipeOutcome(60, -0.9, w), '', 'a flick back the other way is not a commit');
});

test('makeSwipe: a sideways drag, a vertical move, a tap, a long press', () => {
  const log = [];
  const m = makeSwipe({ start: () => log.push('start'), move: (dx) => log.push(dx), end: (dx, vx) => log.push(['end', dx, Math.round(vx * 10) / 10]), tap: () => log.push('tap') });
  m.down(100, 100, 0);
  assert.equal(m.move(104, 101, 10), '', 'not yet');
  assert.equal(m.move(130, 103, 30), 'x');
  assert.equal(m.move(160, 104, 50), 'x');
  assert.equal(m.up(160, 104, 60), 'drag');
  assert.deepEqual(log, ['start', 30, 60, ['end', 60, 1.5]]);

  log.length = 0;
  m.down(100, 100, 0);
  assert.equal(m.move(102, 130, 20), 'y', 'up and down: the page scrolls');
  assert.equal(m.move(160, 140, 40), '', 'and stays the page\'s');
  assert.equal(m.up(160, 140, 60), '');
  assert.deepEqual(log, [], 'the card never moved');

  m.down(100, 100, 0);
  assert.equal(m.up(102, 101, 120), 'tap');
  assert.deepEqual(log, ['tap']);

  log.length = 0;
  m.down(100, 100, 0);
  assert.equal(m.move(101, 100, HOLD_MS + 10), '', 'held still: the long press menu takes it');
  assert.equal(m.move(200, 100, HOLD_MS + 40), '');
  assert.equal(m.up(200, 100, HOLD_MS + 60), '');
  assert.deepEqual(log, []);

  m.down(100, 100, 0);
  m.move(130, 100, 20);
  m.move(140, 100, 40);
  m.up(140, 100, 400);
  assert.deepEqual(log.at(-1), ['end', 40, 0], 'a finger that stopped before lifting is not a flick');
});

test('the file: passive listeners, pan-y, no dashes', () => {
  const src = readFileSync(new URL('./swipecard.js', import.meta.url), 'utf8');
  assert.match(src, /const passive = \{ passive: true \};/);
  assert.match(src, /c\.style\.touchAction = 'pan-y'/);
  assert.match(src, /setPointerCapture/);
  assert.doesNotMatch(src, new RegExp(`[${String.fromCharCode(8211, 8212)}]`));
});

// ---------- in a real browser ----------
const SRC = fileURLToPath(new URL('../../', import.meta.url)); // web/src
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body{margin:0;font:16px sans-serif} #list{padding:16px} .card{height:140px;border-radius:20px;background:#eee;transform:translateX(var(--swc-dx,0px));transition:transform .2s;user-select:none}
.card.swc-drag{transition:none} .pad{height:2000px}</style></head><body>
<div id="list"><div class="card" id="c">Card</div></div><div class="pad"></div>
<script type="module">
import { bindSwipeCard } from '/astro/ui/swipecard.js';
window.log = [];
const list = document.getElementById('list');
list.addEventListener('click', (e) => { if (e.target.closest('.card')) window.log.push('click'); });
bindSwipeCard(list, '.card', { onCommit: (c, dir) => window.log.push(dir), can: (c, dir) => window.allow?.[dir] ?? true });
window.ready = true;
</script></body></html>`;

function serve() {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(PAGE);
    const file = join(SRC, normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''));
    if (!file.startsWith(SRC) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function drag(page, from, to, steps, stepMs) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
    if (stepMs) await page.waitForTimeout(stepMs);
  }
  await page.mouse.up();
}

async function touch(cdp, type, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
}

test('in a browser: a mouse drag past the line commits, a short one springs back, the click after a drag is swallowed, a touch drag commits, a vertical touch still scrolls', async (t) => {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return t.skip('playwright is not installed');
  }
  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    return t.skip('no browser can start here');
  }
  const server = await serve();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready);
    const log = () => page.evaluate(() => window.log.splice(0));
    assert.equal(await page.evaluate(() => document.getElementById('c').style.touchAction), 'pan-y');

    // right past 35 percent of 358 px (125 px), slowly: commits right; the click that ends it does not open
    await drag(page, [100, 80], [260, 82], 10, 16);
    assert.deepEqual(await log(), ['right']);
    assert.equal(await page.evaluate(() => document.getElementById('c').classList.contains('swc-out')), true);
    await page.evaluate(() => { const c = document.getElementById('c'); c.classList.remove('swc-out'); c.style.removeProperty('--swc-dx'); });

    // short and slow: springs back, nothing committed, the card is home
    await drag(page, [100, 80], [160, 80], 10, 30);
    assert.deepEqual(await log(), []);
    assert.equal(await page.evaluate(() => document.getElementById('c').style.getPropertyValue('--swc-dx')), '');

    // a fast flick left, short: commits left
    await drag(page, [250, 80], [180, 80], 3, 0);
    assert.deepEqual(await log(), ['left']);
    await page.evaluate(() => { const c = document.getElementById('c'); c.classList.remove('swc-out'); c.style.removeProperty('--swc-dx'); });

    // a way with nothing behind it barely moves and never commits
    await page.evaluate(() => { window.allow = { right: false }; });
    await drag(page, [100, 80], [300, 80], 10, 16);
    assert.deepEqual(await log(), []);
    await page.evaluate(() => { window.allow = null; });

    // a plain click still reaches the page (it opens the item)
    await page.mouse.click(150, 80);
    assert.deepEqual(await log(), ['click']);

    // touch: a sideways drag commits
    const cdp = await ctx.newCDPSession(page);
    await touch(cdp, 'touchStart', 80, 80);
    for (let x = 100; x <= 280; x += 20) await touch(cdp, 'touchMove', x, 82);
    await touch(cdp, 'touchEnd');
    await page.waitForTimeout(50);
    assert.deepEqual((await log()).filter((x) => x !== 'click'), ['right']);
    await page.evaluate(() => { const c = document.getElementById('c'); c.classList.remove('swc-out'); c.style.removeProperty('--swc-dx'); });

    // touch: up the card scrolls the page; the card never moves
    await touch(cdp, 'touchStart', 200, 140);
    for (let y = 120; y >= 0; y -= 20) await touch(cdp, 'touchMove', 202, y);
    await touch(cdp, 'touchEnd');
    await page.waitForTimeout(100);
    assert.ok((await page.evaluate(() => window.scrollY)) > 60, 'the page scrolled');
    assert.deepEqual(await log(), []);
    assert.equal(await page.evaluate(() => document.getElementById('c').style.getPropertyValue('--swc-dx')), '');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
