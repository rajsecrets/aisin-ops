// The phone shell's kit parts (docs/build/PHONE-PLAN.md section 8): the tab bar, the Now strip, the bottom sheet and the
// swiped row buttons. The markup and the rules are checked in Node; the sheet (Esc, Tab kept inside, focus back, swipe
// down) and the swipe (left shows the menu's first actions; a tap picks) in a real browser on a small page served from
// web/src (skipped, not failed, when no browser can start).
//   node --test web/src/astro/ui/phone.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PHONE_MAX, PHONE_MEDIA, dockStep, hideNow, minutesOf, nowHidden, nowRecord, nowStripHtml, ownHref, NOW_OPEN_LABEL, readNow, startedMinutes, tabBadgeHtml, tabBarHtml, writeNow } from './phone.js';
import { sheetHtml, shouldClose, shouldGrow } from './sheet.js';
import { swipeActsHtml, swipeEnds, swipeItems } from './swipe.js';

const TABS = [
  { key: 'today', label: 'Today', href: '/admin-v3/today', badge: { n: 4, urgent: true } },
  { key: 'cohort', label: 'Cohort', href: '#cohort' },
  { key: 'calendar', label: 'Calendar', href: '/admin-v3/calendar' },
  { key: 'inbox', label: 'Inbox', href: '/admin-v3/inbox', badge: { n: 3 } },
];

test('the one phone width: 760, the shell\'s own line; ui/phone.css says the same and no other phone width', () => {
  assert.equal(PHONE_MAX, 760);
  assert.equal(PHONE_MEDIA, '(max-width: 760px)');
  assert.match(readFileSync(fileURLToPath(new URL('../admin-v2/shell.js', import.meta.url)), 'utf8'), /w <= 760 \? 'phone'/);
  const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8');
  assert.match(css, /--ax-phone: 760px/);
  assert.deepEqual([...css.matchAll(/max-width: (\d+)px\)/g)].map((m) => m[1]).filter((w) => w !== '760'), []);
});

test('tabBarHtml: four links, the one you are in crimson and aria-current, a number only for waiting work, escaped', () => {
  const html = tabBarHtml({ tabs: TABS, current: 'cohort' });
  assert.equal((html.match(/<li>/g) || []).length, 4);
  assert.match(html, /^<ul class="pt-pt">/);
  assert.match(html, /<a class="v2-tab pt-pt-tab on" href="#cohort" data-key="cohort" aria-current="page">/);
  assert.equal((html.match(/aria-current/g) || []).length, 1);
  assert.match(html, /data-key="today">.*<span class="v2-tdot pt-pt-n" aria-hidden="true">4<\/span><span class="vh">, 4 waiting<\/span>/);
  assert.doesNotMatch(html, />3<\/span>/, 'a count that does not wait has no badge');
  assert.equal(tabBadgeHtml({ n: 140, urgent: true }).includes('99+'), true);
  const evil = tabBarHtml({ tabs: [{ key: '"><img>', label: '<b>x', href: 'javascript:alert(1)' }] });
  assert.doesNotMatch(evil, /<img|<b>|javascript:/);
  assert.match(evil, /href="#"/);
  assert.equal(tabBarHtml({ tabs: [...TABS, ...TABS] }).match(/<li>/g).length, 5, 'never more than five tabs');
});

test('nowStripHtml: one link with a ring, the title, until when and the crimson words, and an X to hide it; nothing when nothing is live', () => {
  assert.equal(nowStripHtml(null), '');
  const html = nowStripHtml({ title: 'Group D, in class', until: '10:00 pm', warn: 'not checked in', href: '/admin-v3/sessions?mock=1#session-x', frac: 0.4 });
  assert.match(html, /^<div class="pt-now"><a class="pt-now-go" href="\/admin-v3\/sessions\?mock=1#session-x" aria-label="Group D, in class, until 10:00 pm, not checked in">/);
  assert.match(html, /<button type="button" class="pt-now-x" data-now-hide aria-label="Hide until the next class"><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg><\/button><\/div>$/, 'the X ends the card');
  assert.match(html, /<span class="pt-now-s"><span class="pt-now-u pt-now-hw">Until 10:00 pm<span class="pt-now-w">, <em>not checked in<\/em><\/span><\/span><span class="pt-now-wm" aria-hidden="true"><em>Not checked in<\/em><\/span><\/span>/, 'the small dock keeps "Not checked in" and drops the time');
  assert.match(nowStripHtml({ title: 'Group D, in class', until: '10:00 pm', href: '/x' }), /<span class="pt-now-s"><span class="pt-now-u">Until 10:00 pm<\/span><\/span>/, 'with nothing to ask, the small dock keeps the time');
  assert.match(html, /class="pt-now-arc" stroke-dasharray="37\.7 94\.2"/);
  assert.match(nowStripHtml({ title: 'x', href: '//evil.com' }), /^<div class="pt-now"><span class="pt-now-go" role="status"/, 'never a link off the site');
  assert.doesNotMatch(nowStripHtml({ title: '<img src=x>', until: '"><b>' }), /<img|<b>/);
  assert.equal(ownHref('javascript:alert(1)'), '');
  assert.equal(ownHref('/admin-v3/today'), '/admin-v3/today');
});

test('the live class kept for this tab: read back until it ends, the ring filled by the time gone', () => {
  assert.equal(minutesOf('10:00 pm'), 22 * 60);
  assert.equal(minutesOf('12:00 am'), 0);
  assert.equal(minutesOf('9:30 am'), 9 * 60 + 30);
  assert.ok(Number.isNaN(minutesOf('22:00')));
  assert.equal(startedMinutes('Class 3, Sana K., Started 1 hour 40 min ago'), 100);
  assert.equal(startedMinutes('Started 25 min ago'), 25);
  assert.ok(Number.isNaN(startedMinutes('Class 3')));
  const at = new Date(2026, 11, 1, 21, 40).getTime();
  const rec = nowRecord({ group: 'Group D', until: '10:00 pm', href: '/admin-v3/sessions', startedMin: 100, at });
  assert.equal(rec.title, 'Group D, in class');
  assert.equal(rec.end - at, 20 * 60000);
  assert.equal(at - rec.start, 100 * 60000);
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  writeNow(store, rec);
  const back = readNow(store, at);
  assert.equal(back.until, '10:00 pm');
  assert.ok(Math.abs(back.frac - 100 / 120) < 0.01);
  assert.equal(readNow(store, rec.end), null, 'gone when the class ends');
  store.setItem('aisi:v3:now', '{bad');
  assert.equal(readNow(store, at), null);
  writeNow(store, null);
  assert.equal(mem.size, 0);
  assert.equal(readNow({ getItem: () => { throw new Error('private'); } }, at), null);
});

test('hiding the Now strip: that class only, until it ends; the next class shows again', () => {
  const at = new Date(2026, 11, 1, 21, 40).getTime();
  const mem = new Map();
  const s = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const rec = nowRecord({ group: 'Group D', until: '10:00 pm', href: '/admin-v3/sessions', startedMin: 100, at });
  writeNow(s, rec);
  const d = readNow(s, at);
  assert.equal(nowHidden(s, d, at), false);
  hideNow(s, d);
  assert.equal(nowHidden(s, d, at), true);
  // the same class read again a minute later (Today writes it again each draw, its end a few seconds different)
  writeNow(s, nowRecord({ group: 'Group D', until: '10:00 pm', href: '/admin-v3/sessions', startedMin: 101, at: at + 60000 + 1234 }));
  assert.equal(nowHidden(s, readNow(s, at + 61234), at + 61234), true, 'still hidden for the same class');
  const e = nowRecord({ group: 'Group E', until: '11:00 pm', href: '/admin-v3/sessions', startedMin: 5, at: at + 30 * 60000 });
  writeNow(s, e);
  assert.equal(nowHidden(s, readNow(s, at + 30 * 60000), at + 30 * 60000), false, 'the next class shows');
  assert.equal(nowHidden(s, d, rec.end), false, 'over when the class ends');
  assert.equal(mem.has('aisi:v3:now-hidden'), false, 'and forgotten');
  assert.equal(nowHidden({ getItem: () => { throw new Error('private'); } }, d, at), false);
  hideNow({ setItem: () => { throw new Error('full'); } }, d); // never throws
});

test('sheetHtml: a dialog with a drag handle, a title and a 44 px Close; shouldClose: a third of the sheet, 120 px or a flick', () => {
  const html = sheetHtml({ id: 'kt-bs', title: 'Move the class', body: '<p>x</p>' });
  assert.match(html, /^<div class="pt-bs" data-detent="medium" id="kt-bs" role="dialog" aria-modal="true" aria-labelledby="kt-bs-t" tabindex="-1"><div class="pt-grab" aria-hidden="true" data-grab><\/div>/);
  assert.match(html, /<button type="button" class="pt-bs-x" data-sheet-close aria-label="Close">/);
  assert.doesNotMatch(sheetHtml({ title: '<img src=x>' }), /<img/);
  assert.equal(shouldClose(0, 100, 400), false);
  assert.equal(shouldClose(-40, 100, 400), false);
  assert.equal(shouldClose(119, 1000, 600), false);
  assert.equal(shouldClose(120, 1000, 600), true);
  assert.equal(shouldClose(90, 1000, 240), true, 'a third of a short sheet');
  assert.equal(shouldClose(40, 50, 600), true, 'a quick flick');
  const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-bs-x \{[^}]*width: 44px; height: 44px;/);
});

test('swipe: the first two real actions of the menu list, never in the Tab order or read out (the menu has them)', () => {
  const items = [{ key: 'later', label: 'Not now' }, '-', { key: 'off', label: 'Off', disabled: true }, { key: 'done', label: 'Done' }, { key: 'rm', label: 'Remove', danger: true }];
  assert.deepEqual(swipeItems(items).map((i) => i.key), ['later', 'done']);
  assert.deepEqual(swipeItems(items, 3).map((i) => i.key), ['later', 'done', 'rm']);
  const html = swipeActsHtml(swipeItems(items, 3));
  assert.match(html, /^<span class="pt-sw-acts" aria-hidden="true">/);
  assert.equal((html.match(/tabindex="-1"/g) || []).length, 3);
  assert.match(html, /class="pt-sw-a pt-sw-danger" data-sw="rm">Remove/);
  assert.doesNotMatch(swipeActsHtml([{ key: '"><img>', label: '<b>' }]), /<img|<b>/);
  assert.equal(swipeEnds(-90, 400, 168), true);
  assert.equal(swipeEnds(-60, 400, 168), false);
  assert.equal(swipeEnds(-40, 50, 168), true, 'a quick flick');
  assert.equal(swipeEnds(30, 50, 168), false);
});

test('dockStep: down past 48 px shrinks the bar, 12 px back up or the top restores it; small moves do not flicker', () => {
  let st = { mini: false, anchor: 0 };
  const go = (...ys) => {
    for (const y of ys) st = dockStep(st, y);
    return st.mini;
  };
  assert.equal(go(10, 30, 40), false, 'not before 48 px');
  assert.equal(go(60, 120), true, 'down: small');
  assert.equal(go(115, 112), true, 'a few px back up keeps it small');
  assert.equal(st.mini, true);
  assert.equal(go(140, 400), true);
  assert.equal(go(380), false, 'up 20 px: the full bar');
  assert.equal(go(385, 390), false, 'a few px down again keeps it full');
  assert.equal(go(420), true);
  assert.equal(go(6), false, 'the top: always full');
  assert.equal(dockStep(null, 200).mini, false, 'a fresh start is full');
  assert.equal(dockStep({ mini: true, anchor: 300 }, -20).mini, false, 'pulled past the top');
});

test('the dock in ui/phone.css: glass capsule at rest, white 94 percent without blur, 11 px labels, 44 px targets, short settle', () => {
  const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-dock \{ --pt-glass: rgba\(255, 255, 255, \.62\)/);
  assert.match(css, /backdrop-filter: blur\(24px\) saturate\(1\.6\)/);
  assert.match(css, /@supports not \(\(-webkit-backdrop-filter: blur\(1px\)\) or \(backdrop-filter: blur\(1px\)\)\) \{ \.pt-dock \{ --pt-glass: rgba\(255, 255, 255, \.94\); \} \}/);
  assert.match(css, /prefers-reduced-transparency: reduce\) \{\s*\.pt-dock \{ --pt-glass: rgba\(255, 255, 255, \.94\)/);
  assert.match(css, /\.pt-dock > \.pt-pt \{ padding: 6px; border-radius: 30px; \}/);
  assert.match(css, /\.pt-dock \.pt-pt-tab \{ min-height: 50px;[^}]*font: 500 11px/);
  assert.match(css, /\.pt-dock\.pt-mini \.pt-pt-tab \{ width: 46px; min-height: 48px; \}/);
  assert.match(css, /\.pt-dock\.pt-mini \.pt-pt-l \{[^}]*clip-path: inset\(50%\)/, 'labels hidden but still read out');
  const ms = [...css.matchAll(/animation: pt-dock-a \.(\d+)s/g)].map((m) => Number(m[1]) * 10);
  assert.ok(ms.length && ms.every((v) => v <= 200), 'the settle is 200 ms or less');
  assert.match(css, /prefers-reduced-motion: reduce\) \{[^}]*\.pt-dock > \*[^}]*animation: none/);
});

test('no hover-only action in the phone parts: every :hover rule in ui/phone.css has a tap or focus twin', () => {
  const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /:hover/);
});

// ---------- in a real browser ----------
const SRC = fileURLToPath(new URL('../../', import.meta.url)); // web/src
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/astro/ui/parts.css"><link rel="stylesheet" href="/astro/ui/phone.css"></head><body style="margin:0;font-family:sans-serif">
<button type="button" id="opener">Open</button>
<ul id="rows" style="list-style:none;margin:0;padding:0"><li class="row" style="height:56px;background:#fff">Meera Shah</li><li class="row" style="height:56px;background:#fff">Karan Gill</li></ul>
<script type="module">
import { openSheet } from '/astro/ui/sheet.js';
import { bindSwipe } from '/astro/ui/swipe.js';
window.picked = [];
document.getElementById('opener').addEventListener('click', () => openSheet({ id: 'bs', title: 'Move the class', html: '<button type="button" id="a">One</button><button type="button" id="b">Two</button>', onClose: () => (window.shut = (window.shut || 0) + 1) }));
bindSwipe(document.getElementById('rows'), '.row', () => [{ key: 'later', label: 'Not now' }, { key: 'done', label: 'Done' }, { key: 'rm', label: 'Remove', danger: true }], (k, row) => window.picked.push(k + ':' + row.textContent.trim().slice(0, 5)));
window.ready = true;
</script></body></html>`;

function serve() {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(PAGE);
    const file = normalize(join(SRC, decodeURIComponent(path).replace(/^\/+/, '')));
    if (!file.startsWith(SRC) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

test('browser: the sheet keeps Tab inside, closes on Esc and on a swipe down, and gives focus back; a swipe shows two actions', async (t) => {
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
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }); // a still sheet is measured where it rests
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready);
    // the sheet
    await page.focus('#opener');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#bs');
    const box = await page.locator('#bs').boundingBox();
    assert.ok(box.x >= 8 && box.x + box.width <= 382, 'inset from both edges');
    const vh = await page.evaluate(() => innerHeight);
    assert.ok(Math.abs(box.y + box.height - (vh - 8)) <= 1, `sits on the bottom, 8 px up (${box.y + box.height} of ${vh})`);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'a', 'focus goes to the first control');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.closest('#bs') !== null), true, 'Tab stays inside');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#bs').count(), 0, 'Esc closes');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'opener', 'focus goes back to its button');
    // swipe down on the handle closes
    await page.click('#opener');
    await page.waitForSelector('#bs');
    const g = await page.locator('#bs .pt-grab').boundingBox();
    const x = g.x + g.width / 2;
    const y = g.y + 2;
    await page.evaluate(({ x, y }) => {
      const el = document.getElementById('bs');
      const ev = (type, yy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: yy, pointerId: 1, pointerType: 'touch', isPrimary: true }));
      ev('pointerdown', y);
      ev('pointermove', y + 80);
      ev('pointermove', y + 200);
      ev('pointerup', y + 200);
    }, { x, y });
    assert.equal(await page.locator('#bs').count(), 0, 'a swipe down closes');
    assert.equal(await page.evaluate(() => window.shut), 2);
    // a swipe left on a row shows the first two actions; a tap on one picks it for that row
    const r = await page.locator('.row').first().boundingBox();
    await page.evaluate(({ r }) => {
      const el = document.querySelector('.row');
      const ev = (type, xx) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: xx, clientY: r.y + 20, pointerId: 2, pointerType: 'touch', isPrimary: true }));
      ev('pointerdown', r.x + 300);
      ev('pointermove', r.x + 280);
      ev('pointermove', r.x + 150);
      ev('pointerup', r.x + 150);
    }, { r });
    await page.waitForTimeout(300);
    const acts = await page.$$eval('.row .pt-sw-a', (b) => b.map((x) => [x.textContent, Math.round(x.getBoundingClientRect().height)]));
    assert.deepEqual(acts.map((a) => a[0]), ['Not now', 'Done']);
    assert.ok(acts.every((a) => a[1] >= 44), '44 px tall');
    await page.locator('.row .pt-sw-a', { hasText: 'Done' }).click();
    assert.deepEqual(await page.evaluate(() => window.picked), ['done:Meera']);
    assert.equal(await page.locator('.pt-sw-acts').count(), 0, 'the buttons go after a pick');
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }
});

test('the kit catalogue has a Phone section that shows each part', () => {
  const kit = readFileSync(fileURLToPath(new URL('../admin-v3/kit.client.js', import.meta.url)), 'utf8');
  assert.match(kit, /section\('kt-phone', 'Phone shell \(phone\.js, sheet\.js, swipe\.js\)'/);
  for (const f of ['phone.js', 'sheet.js', 'swipe.js', 'phone.css']) assert.ok(readdirSync(fileURLToPath(new URL('./', import.meta.url))).includes(f), f);
});

test('sheets have detents: medium by default (half the screen, short content its own height), a drag up opens large', () => {
  assert.match(sheetHtml({ title: 'Pick' }), /class="pt-bs" data-detent="medium"/);
  assert.match(sheetHtml({ title: 'Write', detent: 'large' }), /data-detent="large"/);
  assert.match(sheetHtml({ title: 'x', detent: '"><b>' }), /data-detent="medium"/, 'only a known detent is written');
  assert.equal(shouldGrow(-48, 1000), true);
  assert.equal(shouldGrow(-30, 1000), false);
  assert.equal(shouldGrow(-20, 20), true, 'a quick flick up');
  assert.equal(shouldGrow(30, 100), false);
  const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-bs\[data-detent="medium"\] \{ max-height: 50%; \}/);
});

test('nowStripHtml: a handle on the top edge opens the class in place (a 44 px button, never the link), between the link and the X', () => {
  const html = nowStripHtml({ title: 'Group D, in class', until: '10:00 pm', href: '/admin-v3/sessions?cohort=c#session-s', frac: 0.4 });
  assert.match(html, /<\/a><button type="button" class="pt-now-hd" data-now-open aria-label="Check in here: who is here"><i aria-hidden="true"><\/i><\/button><button type="button" class="pt-now-x"/);
  assert.equal(NOW_OPEN_LABEL, 'Check in here: who is here');
  const css = readFileSync(new URL('./phone.css', import.meta.url), 'utf8');
  assert.match(css, /\.pt-now-hd \{[^}]*width: 64px; height: 44px;/, 'a 44 px target');
  assert.match(css, /\.pt-dock\.pt-mini \.pt-now-hd \{ display: none; \}/);
});
