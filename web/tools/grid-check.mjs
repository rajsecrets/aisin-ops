// The grid check for the new Admin (v3): opens every page in a browser and measures it against the shared numbers of
// web/src/styles/admin-v3-grid.css (the plan: docs/build/ADMIN-V3-GRID-PLAN.md).
//
//   node web/tools/grid-check.mjs            every page, at 1440 and 1024 wide
//   node web/tools/grid-check.mjs people     one page (or several names)
//
// It expects:
//   1. the built pages served at http://localhost:8784 (npm run build, then serve web/dist), or at GRID_URL if set;
//   2. playwright (or @playwright/test) resolvable from the folder it is RUN in. If this folder has no node_modules,
//      run it from one that has, e.g.  cd ../aisafetyindia-app && node ../aisafetyindia-app-admin-v3/web/tools/grid-check.mjs
//
// For each page and width it prints the toolbar height, where the title starts, where the content starts, how wide it
// is and the row heights, then FAIL lines for anything off the grid. The exit code is 1 if any page fails.
// Every page is opened with ?mock=1 (sample data), with service workers blocked, and read 1.7s after it loads.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.GRID_URL || 'http://localhost:8784';
const WIDTHS = [1440, 1024];
// the kind of each page: a 720 list, a 980 table, a board that fills the width, or a list beside a reading pane
const PAGES = {
  today: 'list', people: 'table', inbox: 'split', applications: 'split', decisions: 'list', groups: 'board', sessions: 'list',
  feedback: 'list', certificates: 'list', settings: 'list', team: 'list', orgs: 'table', analytics: 'list', apps: 'list',
};

// the shared numbers, read from the stylesheet itself so this file never holds a second copy
const css = readFileSync(fileURLToPath(new URL('../src/styles/admin-v3-grid.css', import.meta.url)), 'utf8');
const px = (name) => {
  const m = css.match(new RegExp(`--ax-${name}:\\s*(-?[\\d.]+)px`));
  if (!m) throw new Error(`admin-v3-grid.css does not define --ax-${name}`);
  return Number(m[1]);
};
const N = Object.fromEntries(['bar-h', 'bar-pad', 'ctl', 'gutter-l', 'gutter-r', 'pad', 'top', 'w-list', 'w-table', 'row-1', 'row-2', 'row-head', 'row-s',
  'line', 'icon-box', 'row-gap', 'gap-label-bottom', 'split', 'pane-pad', 's2'].map((k) => [k, px(k)]));
const TEXT = N['gutter-l'] + N.pad; // the text line: 60

const require = createRequire(join(process.cwd(), 'grid-check.cjs'));
let chromium;
for (const name of ['playwright', '@playwright/test']) {
  try { ({ chromium } = require(name)); if (chromium) break; } catch (e) { /* try the next name */ }
}
if (!chromium) {
  console.error('grid-check: playwright was not found from this folder. Run it from a folder that has it in node_modules (see the top of this file).');
  process.exit(2);
}

// runs in the page: every number is counted from the left edge of the main area and the foot of the toolbar
const measure = () => {
  const main = document.querySelector('.ax-main').getBoundingClientRect();
  const bar = document.querySelector('.ax-bar');
  const barBox = bar.getBoundingClientRect();
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left - main.left, y: r.top - barBox.bottom, w: r.width, h: r.height, r: main.right - r.right }; };
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(shown);
  const round = (n) => Math.round(n * 100) / 100;
  // the first words in the toolbar: the title, or the Back link that stands before it
  const firstText = [...bar.children].find((el) => el.id !== 'ax-sidetoggle' && shown(el) && el.textContent.trim());
  // (a Back link draws its chevron first, so its start is its box plus its own inset)
  const titleX = firstText ? round(firstText.getBoundingClientRect().left + parseFloat(getComputedStyle(firstText).paddingLeft) - main.left) : null;
  // the real title, which a Back link (Organisations) may stand before
  const realTitle = bar.querySelector('.ax-title');
  const backEl = bar.querySelector('#ax-og-back a, .ax-og-back');
  const backBox = backEl && shown(backEl) ? box(backEl) : null;
  const realTitleX = realTitle && shown(realTitle) ? round(realTitle.getBoundingClientRect().left - main.left) : null;
  const controls = all('.p-toolbar-circle, .p-toolbar-group, .p-button, .pv-search, .pv-tb, .pv-seg, .ax-fb-seg', bar).filter((el) => !el.parentElement.closest('.p-toolbar-group'));
  const content = document.getElementById('v2-content');
  const split = content.querySelector('.sx');
  // the column: the first thing inside the page that is given a width
  let col = null;
  if (!split) {
    for (const el of content.querySelectorAll('*')) {
      if (!shown(el)) continue;
      if (getComputedStyle(el).maxWidth !== 'none' && el.getBoundingClientRect().width > 200) { col = el; break; }
    }
  }
  const firstThing = (() => {
    const skip = (el) => !shown(el) || el.classList.contains('vh') || getComputedStyle(el).position === 'absolute' || getComputedStyle(el).position === 'fixed';
    let el = split ? split.querySelector('.sx-head, .ib3-head, .sx-list') : content;
    for (let i = 0; i < 12 && el; i++) {
      const kids = [...el.children].filter((k) => !skip(k));
      if (!kids.length) break;
      const k = kids[0];
      const cs = getComputedStyle(k);
      // stop at the first thing that draws itself: a card, a label, a control, a title
      if (k.matches('.ax-group, .ax-gh, .ax-tiles, .ax-cards, .ax-top, h1, h2, p, ul, ol, table, label, select, button, input, .ib3-pick, .sx-find, .tm-faces, .ax-an-big') || cs.display === 'grid') { el = k; break; }
      el = k;
    }
    return el;
  })();
  const heights = (sel) => all(sel, content).map((el) => round(el.getBoundingClientRect().height));
  const rows = {
    row: all('.ax-group > .ax-row, .ax-fb-q', content).filter((el) => !el.closest('dialog, .ax-sheet')).map((el) => round(el.getBoundingClientRect().height)),
    table: heights('.pv-table .pv-tr:not(.pv-h), .ax-og-tr:not(.ax-og-h), .ax-an-rk, .ax-fb-bar'),
    head: heights('.pv-tr.pv-h, .ax-og-tr.ax-og-h'),
    person: heights('.ax-m'),
    listrow: heights('.sx-row'),
  };
  const icons = all('.ax-group .ax-rowlink > i, .ax-group .ax-row > i, .ax-og-req > i', content).map((el) => { const b = box(el); return { x: round(b.x), w: round(b.w), h: round(b.h) }; });
  const labels = all('.ax-gh', content).filter((el) => !el.closest('dialog, .ax-sheet')).map((el) => {
    const cs = getComputedStyle(el); const b = box(el);
    return { x: round(b.x), size: cs.fontSize, weight: cs.fontWeight, below: cs.marginBottom, colour: cs.color };
  });
  const radii = [...new Set(all('.ax-group, .ax-tile, .ib3-card', content).filter((el) => !el.closest('dialog, .ax-sheet')).map((el) => getComputedStyle(el).borderTopLeftRadius))];
  const out = {
    mainW: round(main.width),
    barH: round(barBox.height),
    toggleX: round(box(document.getElementById('ax-sidetoggle')).x),
    titleX, realTitleX, back: backBox && { x: round(backBox.x), r: round(backBox.x + backBox.w) },
    axis: all('.ax-an-axis > span', content).map((el) => { const b = box(el); return { x: round(b.x), r: round(b.x + b.w) }; }),
    controls: controls.map((el) => ({ end: el.id !== 'ax-sidetoggle' && !el.closest('#ax-sub, .ap-tabs, .ax-ss-bar'), what: (el.className || el.tagName).toString().split(' ').slice(0, 2).join('.'), h: round(el.getBoundingClientRect().height), r: round(main.right - el.getBoundingClientRect().right) })),
    top: firstThing ? round(box(firstThing).y) : null,
    rows, icons, labels, radii,
    scrollX: document.documentElement.scrollWidth > window.innerWidth + 1 || content.scrollWidth > content.clientWidth + 1,
  };
  if (split) {
    const row = all('.sx-row', split)[0];
    const pane = split.querySelector('.sx-pane');
    const inner = pane && [...pane.children].find(shown);
    out.split = {
      listW: round(box(split.querySelector('.sx-col, .ib3-col, .sx-list')).w),
      rowX: row ? round(box(row).x) : null,
      rowTextX: row ? round(box(row).x + parseFloat(getComputedStyle(row).paddingLeft)) : null,
      paneX: inner ? round(box(inner).x) : null,
      paneW: inner ? round(box(inner).w) : null,
      paneFree: pane ? round(pane.clientWidth - parseFloat(getComputedStyle(pane).paddingLeft) - parseFloat(getComputedStyle(pane).paddingRight)) : null,
      panePad: pane ? round(parseFloat(getComputedStyle(pane).paddingLeft)) : null,
    };
  } else if (col) {
    out.col = { x: round(box(col).x), w: round(box(col).w), max: getComputedStyle(col).maxWidth };
  } else {
    const first = content.querySelector('.ax-cards, .ax-group');
    out.col = first ? { x: round(box(first).x), w: round(box(first).w), max: 'none' } : null;
  }
  return out;
};

const near = (a, b, t = 0.6) => a !== null && a !== undefined && Math.abs(a - b) <= t;
const uniq = (list) => [...new Set(list)].sort((a, b) => a - b);
const on4 = (h) => near(h % 4, 0) || near(h % 4, 4); // on a 4px step

function judge(page, kind, m) {
  const bad = [];
  const want = (ok, words) => { if (!ok) bad.push(words); };
  want(near(m.barH, N['bar-h']), `toolbar is ${m.barH}px tall, not ${N['bar-h']}`);
  want(near(m.toggleX, N['bar-pad']), `the sidebar button starts at ${m.toggleX}, not ${N['bar-pad']}`);
  want(near(m.titleX, TEXT, 1.5), `the toolbar's first words start at ${m.titleX}, not on the text line (${TEXT})`);
  // the real title too: on the text line, or, where a Back link stands first (Organisations), straight after the link
  // (the one allowed exception: the link takes the text line, the title follows it, at most 12px later)
  if (m.realTitleX !== null) {
    if (m.back) want(near(m.back.x + 8, TEXT, 1.5) && m.realTitleX >= m.back.r - 1 && m.realTitleX <= m.back.r + 12, `the title starts at ${m.realTitleX}, not straight after the Back link (ends at ${m.back.r})`);
    else want(near(m.realTitleX, TEXT, 1.5), `the title starts at ${m.realTitleX}, not on the text line (${TEXT})`);
  }
  for (const c of m.controls) want(near(c.h, N.ctl), `toolbar control ${c.what} is ${c.h}px tall, not ${N.ctl}`);
  // the controls at the right end (not the sidebar button, nor tabs that sit beside the title)
  const ends = m.controls.filter((c) => c.end);
  if (ends.length) {
    const last = Math.min(...ends.map((c) => c.r));
    want(near(last, N['gutter-r'], 1), `the last toolbar control ends ${last}px from the right edge, not ${N['gutter-r']}`);
  }
  want(!m.scrollX, 'the page scrolls sideways');
  if (m.axis.length && m.col) {
    const lo = Math.min(...m.axis.map((a) => a.x)), hi = Math.max(...m.axis.map((a) => a.r));
    want(lo >= m.col.x - 0.5 && hi <= m.col.x + m.col.w + 0.5, `the chart's dates run from ${lo} to ${hi}, outside the column (${m.col.x} to ${m.col.x + m.col.w})`);
  }
  if (kind === 'split') {
    const s = m.split;
    const narrow = m.mainW <= 1000;
    if (!narrow) {
      want(near(s.listW, N.split, 1), `the list column is ${s.listW}px wide, not ${N.split}`);
      want(near(s.panePad, N['pane-pad']), `the reading pane is inset ${s.panePad}px, not ${N['pane-pad']}`);
      want(near(s.paneW, Math.min(N['w-list'], s.paneFree), 1), `the reading column is ${s.paneW}px wide, not ${Math.min(N['w-list'], s.paneFree)}`);
    }
    want(near(s.rowX, N.s2), `list rows start at ${s.rowX}, not ${N.s2}`);
    want(near(s.rowTextX, N.s2 + N.pad), `list text starts at ${s.rowTextX}, not ${N.s2 + N.pad}`);
    // (the list's head has a 1px line under it, so the first control sits 8 + 1 under the toolbar)
    want(near(m.top, N.top, 1), `the list's first control is ${m.top}px under the toolbar, not ${N.top}`);
  } else {
    const W = kind === 'table' ? N['w-table'] : kind === 'list' ? N['w-list'] : Infinity;
    const free = m.mainW - N['gutter-l'] - N['gutter-r'];
    want(m.col && near(m.col.x, N['gutter-l']), `the content starts at ${m.col && m.col.x}, not ${N['gutter-l']}`);
    want(m.col && near(m.col.w, Math.min(W, free), 1), `the content is ${m.col && m.col.w}px wide, not ${Math.min(W, free)}`);
    want(near(m.top, N.top, 1), `the first thing on the page is ${m.top}px under the toolbar, not ${N.top}`);
  }
  // rows: one line or two; a row whose words wrap grows by whole lines, so it stays on the 4px steps
  for (const h of uniq(m.rows.row)) want(h >= N['row-1'] - 0.6 && on4(h), `a row is ${h}px tall (rows are ${N['row-1']} or ${N['row-2']}, and grow by whole lines)`);
  for (const h of uniq(m.rows.table)) want(h >= N['row-1'] - 0.6 && on4(h), `a table row is ${h}px tall, not ${N['row-1']}`);
  for (const h of uniq(m.rows.head)) want(near(h, N['row-head'], 1), `a table head is ${h}px tall, not ${N['row-head']}`);
  for (const h of uniq(m.rows.person)) want(near(h, N['row-s']), `a person in a group card is ${h}px tall, not ${N['row-s']}`);
  for (const h of uniq(m.rows.listrow)) want(on4(h), `a list row is ${h}px tall, off the 4px steps`);
  for (const i of m.icons) {
    want(near(i.w, N['icon-box']) && near(i.h, N['icon-box']), `a row icon box is ${i.w} by ${i.h}, not ${N['icon-box']}`);
    if (kind !== 'split') want(near(i.x, TEXT), `a row icon starts at ${i.x}, not on the text line (${TEXT})`);
  }
  for (const l of m.labels) {
    want(l.size === '12px' && l.weight === '500', `a section label is ${l.size}/${l.weight}, not 12px/500`);
    want(l.below === `${N['gap-label-bottom']}px`, `a section label has ${l.below} under it, not ${N['gap-label-bottom']}px`);
  }
  for (const r of m.radii) want(r === '12px', `a card has ${r} corners, not 12px`);
  return bad;
}

const only = process.argv.slice(2).filter((a) => PAGES[a]);
const names = only.length ? only : Object.keys(PAGES);
const browser = await chromium.launch();
let failed = 0;
try {
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    const pg = await ctx.newPage();
    console.log(`\n=== ${width} wide ===`);
    console.log('page           bar  title  content-left  content-width  top  rows');
    for (const name of names) {
      const kind = PAGES[name];
      let m = null;
      for (let attempt = 0; attempt < 2 && !m; attempt++) {
        try {
          await pg.goto(`${BASE}/admin-v3/${name}?mock=1`, { waitUntil: 'load' });
          await pg.waitForTimeout(1700);
          m = await pg.evaluate(measure);
        } catch (e) { if (attempt) throw e; await pg.waitForTimeout(3000); }
      }
      const left = kind === 'split' ? `${m.split.rowX} | ${m.split.paneX}` : m.col ? m.col.x : '?';
      const wide = kind === 'split' ? `${m.split.listW} | ${m.split.paneW}` : m.col ? m.col.w : '?';
      const rows = Object.entries(m.rows).filter(([, v]) => v.length).map(([k, v]) => `${k} ${uniq(v).join('/')}`).join(', ') || 'none';
      console.log(`${name.padEnd(14)} ${String(m.barH).padEnd(4)} ${String(m.titleX).padEnd(6)} ${String(left).padEnd(13)} ${String(wide).padEnd(14)} ${String(m.top).padEnd(4)} ${rows}`);
      const bad = judge(name, kind, m);
      for (const b of bad) console.log(`  FAIL ${name} at ${width}: ${b}`);
      failed += bad.length;
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} thing(s) off the grid.` : '\nEvery page is on the grid.');
process.exit(failed ? 1 : 0);
