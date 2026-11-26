// The whole-app sweep: every page checked by tools, not by hand (owner, 25 Nov 2026: "use the smart methods of
// testing"). It catches the kinds of issue in docs/build/AUDIT-25-NOV.md and leaves to the guards what they already
// check (balance, fold, copy, the walk's links that keep the sample, one ring per text field).
//
// Serves web/dist on a free port, opens every page in the sample (?mock=1&as=owner) in Chromium at 1440, 1024, 800, 640 and 390
// (800 and 640 since round 3: the widths of the owner's gate, MINIMALISM-GUIDE section 6):
//   1 scroll, overflow, cut-word   no sideways scroll (and no inner strip that scrolls with no cue); no text past its box; no ellipsis without a title; no word
//                                  broken across lines
//   2 overlap, covered             no text or control on top of another; every control's middle can be clicked
//     reach                        on a phone the page scrolls under the floating tab bar by design (those overlaps
//                                  are allowed), so instead: scrolled to its end, the last row is fully above the bar
//   3 type-size, type-weight       sizes 12, 14, 17 (toolbar title), 24 and the title sizes; 13 only in table cells;
//                                  weights 400, 500, 700
//   4 align, gap                   page title, toolbar title and first block on one left edge; gaps on the 4 px base
//   5 click, click-error, dead-link, console, pageerror, 404
//                                  every button, link and menu item, clicked in a fresh page at 1440, does something
//                                  (navigation, DOM change, dialog, popup, clipboard, history); no errors; no 404
//   6 rightclick                   every row, card and [data-ctx] thing opens the ui/ctx.js menu
//   7 initials, native, focus      faces not letters; no native select or date field; one 2 px ink ring by Tab
//   8 a11y-name, a11y-alt, contrast  (axe-core is used when installed; it is not, so these basic checks run)
//   9 visual                       a screenshot per page and width, compared with web/test/sweep/baseline
// Writes web/test/sweep/report.md, worst first, and exits 1 when any check fails. Known exceptions: allow.mjs.
//
//   npm run build, then: npm run test:sweep
//   options: --only=<regex on the path>  --widths=1440,1024  --workers=6  --no-clicks  --no-menus  --update (accept
//            the new screenshots as the baseline)  --per-kind=2 (controls of one kind clicked per page)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { serve, launch, context, openPage, snapshot } from './serve.mjs';
import { PAGES, sampleUrl } from './pages.mjs';
import { MEASURE, COVERED, REACH, LIST, ARM, READ, RING } from './measure.mjs';
import { loadDiff } from './snap.mjs';
import { ALLOW, allowed } from './allow.mjs';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const arg = (k, d) => { const a = process.argv.find((x) => x === `--${k}` || x.startsWith(`--${k}=`)); return a === undefined ? d : a.includes('=') ? a.split('=').slice(1).join('=') : true; };
const ONLY = arg('only', '') ? new RegExp(arg('only')) : null;
const WIDTHS = String(arg('widths', '1440,1024,800,640,390')).split(',').map(Number);
const WORKERS = Number(arg('workers', 6));
const CLICKS = !arg('no-clicks', false);
const MENUS = !arg('no-menus', false);
const UPDATE = !!arg('update', false);
const CLICK_W = 1440;
const CFG = {
  // titles: 17 is the toolbar title (recorded in styles/admin-v3-grid.css); 24, 28, 32, 40 are the title sizes in use
  sizes: [12, 14, 17, 24, 28, 32, 40],
  // under 760 px the phone screens follow Apple's type scale (docs/build/APPLE-MOBILE-GUIDE.md section 4): 34 large
  // title, 22 and 20 headings, 15 subtitles and quiet lines, 13 section headers and footers, 11 the smallest
  phoneSizes: [11, 13, 15, 20, 22, 34],
  // the projected slide and its thumbnails scale with their width (container units), so the type scale does not apply
  scaled: '.sl-frame, .sl-mini',
  perKind: Number(arg('per-kind', 2)),
  perThing: 3,
  // never clicked: they end the sample or remove things (the audit left them out too)
  danger: '\\b(remove|delete|sign out|log out|archive|discard|erase|withdraw)\\b',
};
const TAB_STOPS = 30;
const MENU_ITEMS = 6;
const VISUAL_LIMIT = 0.01; // more than 1% of pixels changed

const SEV = { load: 3, scroll: 3, 'side-scroll': 2, covered: 3, reach: 2, click: 3, 'click-error': 3, 'dead-link': 3, pageerror: 3, '404': 3, console: 2, rightclick: 2, overflow: 2, 'cut-word': 2, overlap: 2, initials: 2, native: 2, 'a11y-name': 2, 'a11y-alt': 2, contrast: 2, 'type-size': 1, 'type-weight': 1, align: 1, gap: 1, focus: 1, visual: 1 };
const findings = [];
const notes = [];
const stats = { loads: 0, clicks: 0, skipped: 0, menus: 0, rights: 0, tabs: 0 };
const put = (page, width, f) => findings.push({ page, width, check: f.check, sel: f.sel, detail: f.detail });
const slug = (p) => p.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '') || 'root';

async function pool(items, n, fn) {
  let at = 0;
  let done = 0;
  const worker = async () => {
    while (at < items.length) {
      const it = items[at++];
      try { await fn(it); } catch (e) { notes.push(`task failed (${it.page} ${it.width || ''}): ${String(e.message || e).split('\n')[0]}`); }
      done++;
      if (done % 25 === 0 || done === items.length) process.stdout.write(`  ${done}/${items.length}\r`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  process.stdout.write('\n');
}

/** Waits until nothing on the page scrolls any more (two reads 100 ms apart agree), at most about a second. */
async function settle(p) {
  const read = () => p.evaluate(() => [window.scrollY, ...[...document.querySelectorAll('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => e.scrollTop + e.scrollLeft * 1e6)].join(','));
  let was = await read().catch(() => '');
  for (let i = 0; i < 10; i++) {
    await p.waitForTimeout(100);
    const now = await read().catch(() => '');
    if (now === was) return;
    was = now;
  }
}

/** In the page: the middle of the part of an element that is on screen and not under something else, or null. */
const ONSCREEN = (e) => {
  const r = e.getBoundingClientRect();
  const x0 = Math.max(r.left, 0), x1 = Math.min(r.right, innerWidth), y0 = Math.max(r.top, 0), y1 = Math.min(r.bottom, innerHeight);
  if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  // the visible part fully on screen already: Playwright's own click does not scroll either, so use its usual path
  if (r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth) return null;
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.25, 0.5]]) {
    const x = x0 + (x1 - x0) * fx, y = y0 + (y1 - y0) * fy;
    const hit = document.elementFromPoint(x, y);
    if (hit && e.contains(hit)) return { x, y };
  }
  return null;
};

const logBag = () => ({ console: [], errors: [], bad: [] });
function putLog(page, width, log, prefix = '') {
  for (const t of new Set(log.console)) put(page, width, { check: 'console', sel: prefix || '(page)', detail: t });
  for (const t of new Set(log.errors)) put(page, width, { check: 'pageerror', sel: prefix || '(page)', detail: t });
  for (const t of new Set(log.bad)) put(page, width, { check: '404', sel: prefix || '(page)', detail: t });
}

// one page at one width: checks 1 to 4, 7, 8, 9; at the click width also the controls list, Tab and right-click
async function measure(browser, base, diff, { page, width }) {
  const ctx = await context(browser, width);
  const log = logBag();
  try {
    const { p, status } = await openPage(ctx, sampleUrl(base, page), log);
    stats.loads++;
    if (status !== 200) { put(page, width, { check: 'load', sel: '(page)', detail: `status ${status}` }); return null; }
    const m = await p.evaluate(MEASURE, CFG);
    for (const f of m.findings) put(page, width, f);
    let list = null;
    if (width === CLICK_W) list = await p.evaluate(LIST, CFG);
    // 9. the screenshot
    const shot = await p.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', scale: 'css' });
    const name = `${slug(page)}-${width}.png`;
    writeFileSync(join(HERE, 'shots', name), shot);
    const was = join(HERE, 'baseline', name);
    if (!existsSync(was) || UPDATE) writeFileSync(was, shot);
    else if (diff.compare) {
      const d = diff.compare(readFileSync(was), shot);
      if (d.share === null) put(page, width, { check: 'visual', sel: '(page)', detail: `screenshot size changed: ${d.size}` });
      else if (d.share > VISUAL_LIMIT) put(page, width, { check: 'visual', sel: '(page)', detail: `${(d.share * 100).toFixed(1)}% of pixels changed since the baseline (shots/${name})` });
    }
    // 2. covered controls (scrolls, so after the screenshot)
    for (const f of await p.evaluate(COVERED)) put(page, width, f);
    // 2b. on a phone: rows pass under the floating tab bar by design, but the last one must scroll clear of it
    if (width <= 760) for (const f of await p.evaluate(REACH)) put(page, width, f);
    if (width === CLICK_W) {
      // 7. focus by keyboard
      await p.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
      await p.mouse.click(1, 1).catch(() => {});
      await p.evaluate(() => document.activeElement?.blur?.());
      const seen = new Set();
      for (let i = 0; i < TAB_STOPS; i++) {
        await p.keyboard.press('Tab');
        const r = await p.evaluate(RING).catch(() => null);
        if (!r) continue;
        stats.tabs++;
        if (seen.has(r.sel)) continue;
        seen.add(r.sel);
        if (!r.shown) continue;
        if (r.rings === 0 && !r.hint) put(page, width, { check: 'focus', sel: r.sel, detail: `no visible focus when reached by Tab ("${r.label}")` });
        else if (r.rings > 1) put(page, width, { check: 'focus', sel: r.sel, detail: `${r.rings} rings at once when reached by Tab (${r.kinds.join('; ')}) ("${r.label}")` });
        for (const b of r.bad) put(page, width, { check: 'focus', sel: r.sel, detail: b });
      }
      await p.keyboard.press('Escape');
      // 6. right-click
      for (const t of list.things) {
        const loc = p.locator(`[data-sweep-r="${t.i}"]`);
        if (!(await loc.count())) continue;
        stats.rights++;
        try {
          // a thing already on screen (a doc's paper taller than the window, say) is right-clicked where it shows, with no
          // scroll: a scroll lands after the menu opens and closes it (ui/pop.js). KIT-REQUESTS row 7
          let at = await loc.evaluate(ONSCREEN).catch(() => null);
          if (!at) {
            await loc.scrollIntoViewIfNeeded({ timeout: 2000 });
            // menus close on scroll (ui/pop.js), so the right-click waits until every scroller has stopped moving
            await settle(p);
            at = await loc.evaluate(ONSCREEN).catch(() => null);
          }
          if (at) await p.mouse.click(at.x, at.y, { button: 'right' });
          else await loc.click({ button: 'right', timeout: 2000, force: true });
          await p.waitForTimeout(250);
          const open = await p.evaluate(() => [...document.querySelectorAll('.pt-menu, [role=menu]')].some((e) => e.checkVisibility()));
          if (!open) put(page, width, { check: 'rightclick', sel: t.sel, detail: `${t.marked ? 'has data-ctx but ' : ''}no right-click menu ("${t.label}")` });
          await p.keyboard.press('Escape');
          await p.waitForTimeout(80);
        } catch (e) {
          put(page, width, { check: 'rightclick', sel: t.sel, detail: `could not right-click: ${String(e.message).split('\n')[0].slice(0, 80)}` });
        }
      }
    }
    putLog(page, width, log);
    return list;
  } finally {
    await ctx.close();
  }
}

// check 5: one control (or one menu item behind it) in a fresh page
async function clickOne(browser, base, { page, c, item }) {
  const ctx = await context(browser, CLICK_W);
  const log = logBag();
  const seen = { nav: [], popup: 0, dialog: 0, download: 0 };
  try {
    const { p, status } = await openPage(ctx, sampleUrl(base, page), log);
    if (status !== 200) return;
    const before = { console: log.console.length, errors: log.errors.length, bad: log.bad.length };
    const again = await p.evaluate(LIST, CFG);
    const now = again.controls.find((x) => x.i === c.i);
    if (!now || now.sig !== c.sig) { notes.push(`${page}: "${c.label}" was not in the same place on a fresh load; not clicked`); stats.skipped++; return; }
    p.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame()) seen.nav.push(r); });
    ctx.on('page', () => seen.popup++);
    p.on('dialog', (d) => { seen.dialog++; d.dismiss().catch(() => {}); });
    p.on('download', () => seen.download++);
    let target = p.locator(`[data-sweep-c="${c.i}"]`);
    let what = c;
    if (item !== undefined) {
      // the opener is brought into view first and the page let settle: a scroll that lands after the menu opens closes it
      await target.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      await settle(p);
      await target.click({ timeout: 3000 });
      await p.waitForTimeout(300);
      const items = p.locator('.pt-menu [role=menuitem]:not([disabled]):not([aria-disabled=true]):visible, .pt-pop button:not([disabled]):not([aria-disabled=true]):visible, [role=menu] [role=menuitem]:not([disabled]):not([aria-disabled=true]):visible, [role=listbox] [role=option]:not([disabled]):not([aria-disabled=true]):visible'); // a greyed item cannot be clicked, by design
      // the menu opened on the first click, so not opening on a still, fresh page is a broken click (round 3: the Settings
      // hours menu shut the moment it opened)
      if ((await items.count()) <= item.j) { put(page, CLICK_W, { check: 'click', sel: `${c.sel} menu`, detail: `the menu of "${c.label}" did not open again on a fresh page (item ${item.j + 1} missing)` }); stats.skipped++; return; }
      target = items.nth(item.j);
      what = { ...c, label: `${c.label} > ${item.label}`, sel: `${c.sel} menu item` };
      if (new RegExp(CFG.danger, 'i').test(item.label)) { stats.skipped++; return; }
    }
    const isInput = await target.evaluate((e) => e.tagName === 'INPUT').catch(() => false);
    await target.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    if (!isInput) await target.hover({ timeout: 2000 }).catch(() => {});
    await target.evaluate((e) => e.focus?.({ preventScroll: true })).catch(() => {});
    await p.waitForTimeout(150);
    await p.evaluate(ARM);
    stats.clicks++;
    try {
      await target.click({ timeout: 3000, noWaitAfter: true });
    } catch (e) {
      put(page, CLICK_W, { check: 'click', sel: what.sel, detail: `"${what.label}" cannot be clicked: ${String(e.message).split('\n')[0].slice(0, 100)}` });
      return;
    }
    await p.waitForTimeout(600);
    let r = null;
    if (seen.nav.length) {
      await p.waitForLoadState('load', { timeout: 6000 }).catch(() => {});
      const res = await seen.nav[0].response().catch(() => null);
      const url = new URL(seen.nav[0].url());
      if (url.origin.startsWith('http://127.0.0.1') && res && res.status() >= 400) put(page, CLICK_W, { check: 'dead-link', sel: what.sel, detail: `"${what.label}" goes to ${url.pathname}, status ${res.status()}` });
    } else r = await p.evaluate(READ).catch(() => null);
    const did = seen.nav.length || seen.popup || seen.dialog || seen.download || (r && (r.mut || r.clip || r.open || r.hist));
    if (!did) put(page, CLICK_W, { check: 'click', sel: what.sel, detail: `"${what.label}" does nothing (no navigation, change, dialog or copy)` });
    const fresh = { console: log.console.slice(before.console), errors: log.errors.slice(before.errors), bad: log.bad.slice(before.bad) };
    for (const t of new Set(fresh.console)) put(page, CLICK_W, { check: 'click-error', sel: what.sel, detail: `console error after "${what.label}": ${t}` });
    for (const t of new Set(fresh.errors)) put(page, CLICK_W, { check: 'click-error', sel: what.sel, detail: `page error after "${what.label}": ${t}` });
    for (const t of new Set(fresh.bad)) put(page, CLICK_W, { check: '404', sel: what.sel, detail: `after "${what.label}": ${t}` });
    // a menu that opened: its items are clicked one by one, each in a fresh page
    if (MENUS && item === undefined && !seen.nav.length) {
      const labels = await p.evaluate(() => [...document.querySelectorAll('.pt-menu [role=menuitem], .pt-pop button, [role=menu] [role=menuitem], [role=listbox] [role=option]')].filter((e) => e.checkVisibility() && !e.disabled && e.getAttribute('aria-disabled') !== 'true').map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 30))).catch(() => []);
      return labels.slice(0, MENU_ITEMS).map((label, j) => ({ page, c, item: { j, label } }));
    }
  } finally {
    await ctx.close();
  }
}

function report(ms) {
  const kept = [];
  let dropped = 0;
  const used = new Map();
  for (const f of findings) { const a = allowed(f); if (a) { dropped++; used.set(a, (used.get(a) || 0) + 1); } else kept.push(f); }
  // one row per page, check and selector; the widths it shows at are listed together
  const rows = new Map();
  for (const f of kept) {
    // a focus problem repeats on every control of one kind: one row per page and problem
    const k = f.check === 'focus' ? `${f.page}|focus|${f.detail.replace(/ \("[^"]*"\)$/, '')}` : `${f.page}|${f.check}|${f.sel}|${f.check === 'type-size' || f.check === 'type-weight' ? f.detail : ''}`;
    if (!rows.has(k)) rows.set(k, { ...f, widths: new Set(), n: 0 });
    const r = rows.get(k);
    r.widths.add(f.width);
    r.n++;
  }
  const list = [...rows.values()].sort((a, b) => (SEV[b.check] || 0) - (SEV[a.check] || 0) || a.page.localeCompare(b.page) || a.check.localeCompare(b.check));
  const per = new Map();
  for (const r of list) { const x = per.get(r.check) || { rows: 0, raw: 0 }; x.rows++; x.raw += r.n; per.set(r.check, x); }
  const pages = new Map();
  for (const r of list) { const x = pages.get(r.page) || { n: 0, sev: 0 }; x.n++; x.sev = Math.max(x.sev, SEV[r.check] || 0); pages.set(r.page, x); }
  const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/[\u2013\u2014]/g, '-').replace(/\n/g, ' ');
  const L = [];
  L.push('# Whole-app sweep report', '');
  L.push(`Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, ${(ms / 60000).toFixed(1)} min. ${PAGES.filter((p) => !ONLY || ONLY.test(p)).length} pages at ${WIDTHS.join(', ')} px (${stats.loads} loads), ${stats.clicks} clicks in fresh pages at ${CLICK_W}, ${stats.skipped} skipped, ${stats.rights} right-clicks, ${stats.tabs} Tab stops.`);
  L.push(`Generated by web/test/sweep/sweep.mjs (npm run test:sweep). ${dropped} findings matched the allowlist (allow.mjs).`, '');
  L.push('Severity: 3 broken, 2 clearly wrong, 1 polish. A row is one page, check and selector; "Widths" lists where it shows, "Hits" how often.', '');
  L.push('## Counts per check', '', '| Check | Severity | Rows | Hits |', '|---|---|---|---|');
  for (const [c, x] of [...per.entries()].sort((a, b) => (SEV[b[0]] || 0) - (SEV[a[0]] || 0) || b[1].rows - a[1].rows)) L.push(`| ${c} | ${SEV[c] || 0} | ${x.rows} | ${x.raw} |`);
  L.push(`| **all** | | **${list.length}** | **${kept.length}** |`, '');
  L.push('## Pages, worst first', '', '| Page | Rows | Worst |', '|---|---|---|');
  for (const [p, x] of [...pages.entries()].sort((a, b) => b[1].sev - a[1].sev || b[1].n - a[1].n)) L.push(`| ${p} | ${x.n} | ${x.sev} |`);
  L.push('');
  L.push('## Allowlist (allow.mjs)', '', '| Check | Hits dropped | Reason |', '|---|---|---|');
  for (const a of ALLOW) L.push(`| ${a.check} | ${used.get(a) || 0} | ${cell(a.reason)} |`);
  L.push('');
  if (notes.length) { L.push('## Notes', ''); for (const n of [...new Set(notes)]) L.push(`- ${cell(n)}`); L.push(''); }
  L.push('## Findings', '', '| Page | Width | Check | Selector | Detail |', '|---|---|---|---|---|');
  for (const r of list) L.push(`| ${r.page} | ${[...r.widths].sort((a, b) => b - a).join(', ')} | ${r.check}${r.n > r.widths.size ? ` (${r.n})` : ''} | \`${cell(r.sel).replace(/`/g, "'")}\` | ${cell(r.detail)} |`);
  writeFileSync(join(HERE, 'report.md'), `${L.join('\n')}\n`);
  return { list, per, kept };
}

async function main() {
  const t0 = Date.now();
  const { browser, why } = await launch();
  if (!browser) { console.log(`sweep skipped: ${why}`); process.exit(0); }
  for (const d of ['shots', 'baseline']) mkdirSync(join(HERE, d), { recursive: true });
  const diff = await loadDiff();
  if (diff.why) notes.push(`visual: ${diff.why}`);
  else notes.push(`visual: compared with ${diff.how}${UPDATE ? '; --update: the baseline was replaced' : ''}`);
  const r = createRequire(import.meta.url);
  try { r.resolve('axe-core'); notes.push('a11y: axe-core is installed but not wired in yet; basic checks ran'); } catch { notes.push('a11y: axe-core is not installed, so the basic checks ran (names, alt, contrast from computed styles)'); }
  const root = await snapshot(PAGES.map((p) => p.split('?')[0]));
  const server = await serve(root);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const pages = PAGES.filter((p) => !ONLY || ONLY.test(p));
    console.log(`sweep: ${pages.length} pages x ${WIDTHS.length} widths`);
    const lists = new Map();
    await pool(pages.flatMap((page) => WIDTHS.map((width) => ({ page, width }))), WORKERS, async (t) => {
      const l = await measure(browser, base, diff, t);
      if (l) lists.set(t.page, l);
    });
    if (CLICKS && WIDTHS.includes(CLICK_W)) {
      const tasks = [];
      for (const [page, l] of lists) for (const c of l.controls) { if (c.danger) stats.skipped++; else tasks.push({ page, c }); }
      console.log(`clicks: ${tasks.length} controls`);
      const more = [];
      await pool(tasks, WORKERS, async (t) => { const m = await clickOne(browser, base, t); if (m) more.push(...m); });
      if (more.length) {
        console.log(`menu items: ${more.length}`);
        stats.menus = more.length;
        await pool(more, WORKERS, (t) => clickOne(browser, base, t));
      }
    }
  } finally {
    await browser.close();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
  const { list, per, kept } = report(Date.now() - t0);
  console.log(`\n${list.length} rows (${kept.length} hits) in ${((Date.now() - t0) / 60000).toFixed(1)} min; report: web/test/sweep/report.md`);
  for (const [c, x] of per) console.log(`  ${c.padEnd(12)} ${x.rows}`);
  process.exit(list.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
