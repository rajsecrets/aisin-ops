// The phone Home's Needs you stack, swiped in a real browser at 390 by 844 (owner chose "Swipe the card", 25 Nov 2026):
// the stack as today.view.js draws it, mounted by today.client.js with the real CSS, on a small page served from the
// repo (skipped, not failed, when no browser can start).
//   swipe right on a destructive card that acts here shows Undo and runs only when the 5 s end; Undo stops it
//   swipe right on a card whose action is a page opens that page
//   swipe left sends the card to the back, with Undo; a short drag springs back; a tap opens the item
//   the long press menu holds every action, the card's own last in crimson; the first-time nudge runs once
//   node --test web/src/astro/admin-v3/today.stack.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildToday } from '../admin-v2/today.model.js';
import { mockInput } from '../admin-v2/today.mock.js';
import { esc } from '../../static/esc.js';
import * as V from './today.view.js';

V.useEscape(esc);
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url)); // the repo
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };

function page() {
  const html = V.phoneHome(buildToday(mockInput({ as: 'admin', zone: 'home', state: 'full' })));
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/web/src/astro/ui/parts.css"><link rel="stylesheet" href="/web/src/astro/ui/phone.css"><link rel="stylesheet" href="/web/src/astro/admin-v3/today.css">
</head><body><div id="today" class="ax-today" style="padding:16px">${html}</div>
<script type="module">
import { mountTodayCards } from '/web/src/astro/admin-v3/today.client.js';
window.ran = [];
window.opened = [];
// a link click is how a card opens its page: kept here, never followed
document.addEventListener('click', (e) => { const a = e.target.closest('a[href]'); if (a) { e.preventDefault(); window.opened.push(a.getAttribute('href')); } });
// the destructive card acts here in this test (no card does yet on the live page: each opens its decision page)
const arjun = document.querySelector('[data-id="ap-removal-arjun"]');
if (new URLSearchParams(location.search).has('run')) arjun.dataset.run = 'remove';
mountTodayCards(document.getElementById('today'), { runs: { remove: (li) => window.ran.push(li.dataset.id) } });
window.ready = true;
</script></body></html>`;
}

function serve() {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(page());
    const file = join(ROOT, normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''));
    if (!file.startsWith(ROOT) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

test('the stack in a browser: swipe right, swipe left, spring back, tap, the menu, Undo, the nudge', async (t) => {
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
  const base = `http://127.0.0.1:${server.address().port}/`;
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}?run=1`);
    await page.waitForFunction(() => window.ready);
    // the lesson: the first time the stack is in view the top card nudges once (right, then left), and it is remembered
    await page.waitForFunction(() => document.querySelector('.td-stk > .td-sc').style.getPropertyValue('--swc-dx') === '44px', null, { timeout: 3000 });
    await page.waitForFunction(() => document.querySelector('.td-stk > .td-sc').style.getPropertyValue('--swc-dx') === '-44px', null, { timeout: 3000 });
    await page.waitForFunction(() => document.querySelector('.td-stk > .td-sc').style.getPropertyValue('--swc-dx') === '', null, { timeout: 3000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('ax-today-swiped')), '1', 'remembered in this browser');
    // from here time is ours: the same page again (the lesson does not come back), with a clock the test moves
    await page.clock.install();
    await page.goto(`${base}?run=1`);
    await page.waitForFunction(() => window.ready);
    const order = () => page.$$eval('.td-stk > .td-sc:not([hidden])', (l) => l.map((x) => x.dataset.id));
    const toast = () => page.evaluate(() => { const e = document.getElementById('pt-toast'); return e?.classList.contains('pt-open') ? e.textContent : ''; });
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const swipe = async (from, to) => {
      const box = await page.locator('.td-stk > .td-sc').first().boundingBox();
      const y = box.y + box.height / 2;
      await touch('touchStart', from, y);
      const n = 20;
      for (let i = 1; i <= n; i++) {
        await touch('touchMove', from + ((to - from) * i) / n, y + 1);
        await page.clock.runFor(16);
      }
      // the finger rests a moment before it lifts: a lift while moving is a fling to Chrome, and its next tap only stops
      // the fling (no click), in the test browser as on a phone
      await page.waitForTimeout(120);
      await touch('touchEnd');
      await page.clock.runFor(300);
      await page.waitForTimeout(300); // the CSS transitions run on real time
    };
    await page.clock.runFor(1500);
    assert.equal(await page.$eval('.td-stk > .td-sc', (l) => l.style.getPropertyValue('--swc-dx')), '', 'no second nudge');

    // no buttons on any card
    assert.equal(await page.locator('.td-stk button, .td-stk a').count(), 0);

    // a short drag springs back: nothing happens
    await swipe(60, 140);
    assert.deepEqual(await order(), ['ap-removal-arjun', 'ap-claim-isha', 'ap-notheld-f2', 'noCheckin:b-2']);
    assert.equal(await toast(), '');

    // swipe right on the destructive card: it leaves, Undo shows, nothing runs until the 5 s end
    await swipe(70, 340);
    assert.match(await toast(), /^Remove from Group CUndo$/);
    assert.deepEqual(await order(), ['ap-claim-isha', 'ap-notheld-f2', 'noCheckin:b-2']);
    await page.clock.runFor(3800); // about 4.4 s since the release (the clock also runs on its own)
    assert.deepEqual(await page.evaluate(() => window.ran), [], 'nothing is final while Undo shows');
    // Undo: it comes back and never runs
    await page.click('.pt-toast-undo');
    await page.clock.runFor(6000);
    assert.deepEqual(await page.evaluate(() => window.ran), []);
    assert.equal((await order())[0], 'ap-removal-arjun', 'back on top');
    // again, and let the time run out: now it runs, once
    await swipe(70, 340);
    await page.clock.runFor(3800);
    assert.deepEqual(await page.evaluate(() => window.ran), []);
    await page.clock.runFor(1200);
    assert.deepEqual(await page.evaluate(() => window.ran), ['ap-removal-arjun']);

    // swipe left: Not now sends the card to the back, with Undo
    await swipe(320, 50);
    assert.match(await toast(), /^Moved to the backUndo$/);
    assert.deepEqual(await order(), ['ap-notheld-f2', 'noCheckin:b-2', 'ap-claim-isha']);

    // swipe right on a card whose action is a page: the page opens (no Undo, nothing acts here)
    await swipe(70, 340);
    assert.deepEqual(await page.evaluate(() => window.opened.splice(0)), [await page.$eval('[data-id="ap-notheld-f2"]', (l) => l.dataset.href)]);

    // a tap opens the item; Enter too
    {
      const b = await page.locator('.td-stk > .td-sc').first().boundingBox();
      await touch('touchStart', b.x + 120, b.y + 30);
      await touch('touchEnd');
      await page.waitForTimeout(100);
    }
    assert.equal((await page.evaluate(() => window.opened.splice(0))).length, 1, 'a tap opens');
    await page.locator('.td-stk > .td-sc').first().focus();
    await page.keyboard.press('Enter');
    assert.equal((await page.evaluate(() => window.opened.splice(0))).length, 1, 'Enter opens');

    // the menu key (and a long press) shows every action, the card's own last; a destructive one in crimson
    await page.goto(base);
    await page.waitForFunction(() => window.ready);
    await page.locator('.td-stk > .td-sc').first().focus();
    await page.keyboard.press('Shift+F10');
    const items = await page.$$eval('.pt-menu .pt-mi', (l) => l.map((b) => [b.textContent, b.classList.contains('pt-danger')]));
    assert.deepEqual(items, [['Open', false], ['Not now', false], ['Copy link', false], ['Done', false], ['Remove from Group C', true]]);
    await page.keyboard.press('Escape');
    const box = await page.locator('.td-stk > .td-sc').first().boundingBox();
    await touch('touchStart', box.x + 100, box.y + 40);
    await page.clock.runFor(700);
    await touch('touchEnd');
    assert.equal(await page.locator('.pt-menu .pt-mi').count(), 5, 'a long press opens the same menu');
    // the action from the menu on a card whose action is a page opens it
    await page.locator('.pt-menu .pt-mi', { hasText: 'Remove from Group C' }).click();
    assert.equal((await page.evaluate(() => window.opened.splice(0))).length, 1, 'the menu action opens the page');

    // under reduced motion there is no nudge at all
    const still = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const p2 = await still.newPage();
    await p2.goto(base);
    await p2.waitForFunction(() => window.ready);
    await p2.waitForTimeout(900);
    assert.equal(await p2.evaluate(() => localStorage.getItem('ax-today-swiped')), null);
    assert.equal(await p2.$eval('.td-stk > .td-sc', (l) => l.style.getPropertyValue('--swc-dx')), '');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
