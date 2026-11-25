// The calm check (npm run check:calm): the approved calm pass (mockups/cohort-admin/apple-pass-2/DESIGN-LAWS.md)
// measured in a real browser over every new cohort page's review states. Free and local: Playwright (already
// installed) against `node server.js` on a free port serving dist/ with every outside call cut off
// (test/tools-cohort/serve-local.mjs), never a live host. Build first (npm run build).
//   node tools/checks/calm.mjs [--pages admin-v2/today,account/confirm] [--widths 390,1440] [--schemes light,dark]
//                              [--out file.json] [--quick]   (--quick: the first state of each page only)
// Each state at 390 x 844 and 1440 x 900, light and dark (dark is brand.css's opt in, <html data-theme="dark">, set
// before the page runs, with prefers-color-scheme dark). A view is the content area (the admin shell's #v2-content,
// else <main>), or the open sheet or dialog when one is open; bars (sidebar, tab bar, top bar, nav) are chrome.
//   law 2   more than one filled crimson button in the view
//   law 5   more than 3 distinct font sizes in the view's text
//   law 4   more than 12 items above the tab bar on the phone, 20 in the view on the desktop. A list row (li, tr,
//           role row, listitem or option) counts once with its detail line; any other line of text or control
//           counts as one (a paragraph counts its lines)
//   law 11  crimson on text, icons or fills that cannot be pressed (allowed: links, buttons, the selected tab,
//           labels: <label>, <legend> and .label / *-label section labels; the logo)
//   targets anything you can press under 44 x 44 px, anywhere on the page (a link inside running text is a warning)
// and three checks from the control guide (mockups/cohort-admin/apple-pass-2/CONTROL-GUIDE.md):
//   stepper a stepper for 5 or fewer values (a [data-control=stepper] with data-min, data-max, data-step, or a
//           number field with min, max and step): show the few choices in a picker or a segmented control
//   nest    a panel opened from inside a panel: in an open sheet, panel or dialog, a control marked
//           aria-haspopup="dialog"
//   toggle  two choices that read On and Off (a two item menu, radio group or segmented control): use a switch
// Every finding names the page, the state, the width, the scheme and a CSS path. Exit 1 on any finding.
// The JSON report goes to web/test/tools-cohort/reports/calm.json by default.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from '../../web/test/tools-cohort/serve-local.mjs';
import { ROOT } from './lib.mjs';

// every new page and its review states (from each page's client header comment); loading never settles, so it is out
const A = (page, states) => states.map((s) => `/admin-v2/${page}?mock=1${s ? `&${s}` : ''}`);
const M = (page, states) => states.map((s) => `${page}?mock=1${s ? `&${s}` : ''}`);
export const STATES = [
  ...A('today', ['', 'state=calm', 'state=empty', 'state=system', 'state=error']),
  ...A('cohorts', ['', 'sec=tracks', 'sec=rules', 'sec=windows', 'sec=automations', 'sec=test', 'sec=cohort&q=reminder', 'sec=cohort&panel=size', 'sec=cohort&panel=quiet', 'sec=cohort&sheet=governance', 'sec=cohort&panel=dry']),
  ...A('people', ['', 'view=attendance', 'tab=facilitators', 'filter=atRisk', 'state=empty', 'as=operator']),
  ...A('groups', ['', 'state=published', 'state=empty', 'state=early', 'state=clashes']),
  ...A('sessions', ['', 'state=empty', 'as=operator']),
  ...A('feedback', ['', 'state=ask', 'state=low', 'state=off', 'state=none', 'state=empty']),
  ...A('settings', ['', 'state=full', 'state=fresh', 'state=problem']),
  ...A('team', ['', 'view=add', 'as=operator']),
  ...A('import', ['state=problems', 'state=ready', 'state=done', 'state=changed', 'state=empty']),
  ...A('decisions', ['state=ready', 'state=blocked', 'state=held', 'state=sent', 'state=off', 'state=over', 'state=ready&sheet=preview']),
  ...A('waitlist', ['', 'state=open', 'state=ask', 'state=paused', 'state=before', 'state=closed', 'state=empty']),
  ...A('docs', ['']),
  ...A('growth', ['']),
  ...A('today', ['open=find', 'open=more', 'w=phone']),
  ...M('/account/confirm', ['']),
  ...M('/account/choose-group', ['']),
  ...M('/account/checkin', ['']),
  ...M('/account/feedback', ['', 'state=sent', 'state=edit', 'state=done', 'state=closed', 'state=facilitator']),
  ...M('/account/requests', ['']),
  ...M('/account/course', ['', 'state=live', 'state=open', 'state=missed', 'state=atrisk', 'state=certified', 'state=none']),
  ...M('/account/facilitator', ['']),
  ...M('/app', ['', 'state=ios', 'state=installed', 'state=desktop', 'state=denied']),
];

const LIMITS = { phoneItems: 12, deskItems: 20, fills: 1, sizes: 3, target: 44 };
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : null;
};
const list = (n, d) => (arg(n) ? arg(n).split(',').map((s) => s.trim()).filter(Boolean) : d);
const only = arg('--pages')?.split(',').map((p) => p.trim().replace(/^\/?/, '/'));
const widths = list('--widths', ['390', '1440']).map(Number);
const schemes = list('--schemes', ['light', 'dark']);
const out = arg('--out') || join(ROOT, 'web/test/tools-cohort/reports/calm.json');
const SIZES = { 390: 844, 1440: 900 };

function pick() {
  let urls = only ? STATES.filter((u) => only.some((o) => u.split('?')[0] === o)) : STATES;
  if (process.argv.includes('--quick')) {
    const seen = new Set();
    urls = urls.filter((u) => !seen.has(u.split('?')[0]) && seen.add(u.split('?')[0]));
  }
  return urls;
}

function chromiumPath() {
  if (process.platform !== 'win32') return undefined;
  const ms = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const shells = existsSync(ms) ? readdirSync(ms).filter((d) => d.startsWith('chromium_headless_shell-')) : [];
  for (const d of shells.sort().reverse()) {
    const exe = join(ms, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

// runs in the page: every measure for one view. Kept self contained (it is serialised into the page).
function measure(L) {
  const doc = document;
  const path = (el) => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 4; e = e.parentElement) {
      parts.unshift(e.id ? `#${e.id}` : e.tagName.toLowerCase() + (e.classList.length ? `.${[...e.classList].slice(0, 2).join('.')}` : ''));
      if (e.id) break;
    }
    return parts.join(' > ');
  };
  const shown = (el) => {
    if (!el || el.closest('[hidden],[inert]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false; // visually hidden (.vh) is 1 x 1
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    }
    return true;
  };
  const rgb = (s) => (s || '').replace(/\s+/g, '');
  const CRIMSON = new Set(['rgb(155,28,46)', 'rgb(126,23,37)', 'rgb(255,154,163)']); // --red, --red-hover, --red-on-dark
  const isCrimson = (c) => CRIMSON.has(rgb(c));
  const PRESS = 'a[href], button, input, select, textarea, summary, label, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch], [role=radio], [role=option], [role=menuitem], [tabindex]:not([tabindex="-1"])';
  const CONTROL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch], [role=radio]';
  const LABEL = (el) => !!el.closest('label, legend, [class*="label"], [class*="eyebrow"], .logo, [class*="logo"]');

  // the view: an open sheet or dialog wins, else the content area
  const dialogs = [...doc.querySelectorAll('dialog[open], [role=dialog], [aria-modal=true], .sheet, [class*="sheet"]')].filter((d) => shown(d) && d.getBoundingClientRect().height > 80);
  const content = doc.getElementById('v2-content') || doc.querySelector('main') || doc.body;
  const view = dialogs.length ? dialogs[dialogs.length - 1] : content;
  const chrome = (el) => !dialogs.length && !!el.closest('nav, [role=navigation], [role=tablist].tabbar, .v2-side, .v2-tabs, .v2-top');
  const all = [...view.querySelectorAll('*')].filter((el) => !chrome(el));

  // the fold: above the tab bar on the phone (the lowest fixed or absolute bar at the bottom), the viewport otherwise
  const vh = innerHeight;
  let fold = vh;
  if (innerWidth < 700 && !dialogs.length) {
    for (const el of doc.querySelectorAll('#v2-tabs, nav, [role=tablist], .tabbar, [class*="tabbar"], [class*="tab-bar"]')) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      const pos = getComputedStyle(el).position;
      if ((pos === 'fixed' || pos === 'absolute' || pos === 'sticky' || el.id === 'v2-tabs') && r.bottom >= vh - 40 && r.height < 140) fold = Math.min(fold, r.top);
    }
  }
  const vr = view.getBoundingClientRect();
  const top = Math.max(0, vr.top);
  const above = (r) => r.bottom > top + 1 && r.top < fold - 1;

  // law 2: filled crimson buttons
  const fills = all.filter((el) => el.matches(CONTROL) && shown(el) && isCrimson(getComputedStyle(el).backgroundColor)).map((el) => ({ el: path(el), text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40) }));

  // law 5: distinct font sizes of the visible text
  const sizes = new Map();
  const texts = [];
  const walker = doc.createTreeWalker(view, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!n.textContent.trim() || !el || chrome(el) || el.closest('script, style, noscript, svg, option, select, textarea') || !shown(el)) continue;
    const fs = Math.round(Number.parseFloat(getComputedStyle(el).fontSize) * 2) / 2;
    if (!sizes.has(fs)) sizes.set(fs, { el: path(el), text: n.textContent.trim().slice(0, 30) });
    texts.push(el);
  }

  // law 4: items above the fold. Unit = the list row, else the control, else the text block (counted by its lines)
  const units = new Map();
  const ROW = 'li, tr, [role=row], [role=listitem], [role=option]';
  const add = (el, n) => {
    const r = el.getBoundingClientRect();
    if (!above(r)) return;
    if (!units.has(el)) units.set(el, n);
  };
  for (const el of all) if (el.matches(CONTROL) && shown(el) && !el.closest(ROW)) add(el, 1);
  for (const el of texts) {
    const row = el.closest(ROW);
    if (row && view.contains(row)) {
      add(row, 1);
      continue;
    }
    const ctl = el.closest(CONTROL);
    if (ctl) {
      add(ctl, 1);
      continue;
    }
    let block = el;
    while (block.parentElement && block !== view && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
    const r = block.getBoundingClientRect();
    const lh = Number.parseFloat(getComputedStyle(block).lineHeight) || Number.parseFloat(getComputedStyle(block).fontSize) * 1.4;
    const visible = Math.min(r.bottom, fold) - Math.max(r.top, top);
    add(block, Math.max(1, Math.round(visible / lh)));
  }
  let items = 0;
  for (const n of units.values()) items += n;
  const sample = [...units.keys()].slice(0, 40).map(path);

  // law 11: crimson that cannot be pressed (text, icons, fills)
  const crimson = [];
  for (const el of all) {
    if (!shown(el) || el.closest(PRESS) || LABEL(el)) continue;
    const st = getComputedStyle(el);
    const svg = el.closest('svg');
    const hasText = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    const why = (hasText && isCrimson(st.color) && 'text') || (svg && el === svg && isCrimson(st.color) && 'icon') || (svg && (isCrimson(st.stroke) || isCrimson(st.fill)) && 'icon') || (isCrimson(st.backgroundColor) && 'fill') || null;
    if (why && !(why === 'icon' && el !== svg && crimson.some((c) => c.svg === svg))) crimson.push({ el: path(el), why, text: (el.textContent || '').trim().slice(0, 30), svg: svg || null });
  }

  // targets: anything you can press, anywhere on the page
  const small = [];
  for (const el of doc.querySelectorAll(CONTROL)) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width >= L.target && r.height >= L.target) continue;
    const st = getComputedStyle(el);
    const inline = el.tagName === 'A' && st.display === 'inline' && !!el.closest('p, li, td, dd, label');
    small.push({ el: path(el), text: (el.innerText || el.getAttribute('aria-label') || el.value || '').trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height), inline });
  }
  // the control guide: a stepper for 5 or fewer values
  const steppers = [];
  const count = (min, max, step) => (Number.isFinite(min) && Number.isFinite(max) && step > 0 ? Math.floor((max - min) / step) + 1 : Infinity);
  for (const el of doc.querySelectorAll('[data-control="stepper"]')) {
    if (!shown(el)) continue;
    const n = count(Number(el.dataset.min), Number(el.dataset.max), Number(el.dataset.step || 1));
    if (n <= 5) steppers.push({ el: path(el), n });
  }
  for (const el of doc.querySelectorAll('input[type=number][min][max]')) {
    if (!shown(el) || el.closest('[data-control="stepper"]')) continue;
    const n = count(Number(el.min), Number(el.max), Number(el.step || 1));
    if (n <= 5) steppers.push({ el: path(el), n });
  }
  // a panel from inside a panel: anything in the open sheet or dialog that opens another one
  const nested = [];
  for (const d of dialogs) for (const el of d.querySelectorAll('[aria-haspopup="dialog"]')) if (shown(el)) nested.push({ el: path(el), text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40) });
  // two choices that read On and Off
  const onOff = [];
  const norm = (t) => (t || '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const g of view.querySelectorAll('select, [role=radiogroup], fieldset, [role=group], .cm-seg')) {
    if (!shown(g) || chrome(g)) continue;
    let labels;
    if (g.tagName === 'SELECT') labels = [...g.options].filter((o) => !o.disabled).map((o) => norm(o.text));
    else {
      const opts = [...g.querySelectorAll('input[type=radio], [role=radio], button, [role=tab]')].filter((o) => o.closest('select, [role=radiogroup], fieldset, [role=group], .cm-seg') === g);
      labels = opts.map((o) => norm(o.matches('input') ? o.closest('label')?.innerText || o.getAttribute('aria-label') : o.innerText || o.getAttribute('aria-label')));
    }
    if (labels.length === 2 && labels.includes('on') && labels.includes('off')) onOff.push({ el: path(g) });
  }
  return {
    steppers,
    nested,
    onOff,
    view: path(view),
    fills,
    sizes: [...sizes.entries()].sort((a, b) => b[0] - a[0]).map(([px, s]) => ({ px, ...s })),
    items,
    fold: Math.round(fold),
    sample,
    crimson: crimson.map(({ svg, ...c }) => c),
    small,
  };
}

const urls = pick();
const server = await startServer();
const browser = await chromium.launch({ headless: true, executablePath: chromiumPath() });
const report = { laws: LIMITS, results: [] };
const totals = {};
let problems = 0;
try {
  for (const u of urls) {
    for (const w of widths) {
      for (const scheme of schemes) {
        const ctx = await browser.newContext({ viewport: { width: w, height: SIZES[w] || 900 }, colorScheme: scheme, reducedMotion: 'reduce' });
        if (scheme === 'dark')
          await ctx.addInitScript(() => {
            const set = () => document.documentElement?.setAttribute('data-theme', 'dark');
            if (document.documentElement) return set();
            new MutationObserver((_, o) => document.documentElement && (set(), o.disconnect())).observe(document, { childList: true });
          });
        const tab = await ctx.newPage();
        const [page, state = ''] = [u.split('?')[0], (u.split('?')[1] || '').replace(/^mock=1&?/, '') || 'default'];
        const row = { page, state, width: w, scheme, url: u, findings: [] };
        try {
          const res = await tab.goto(server.base + u, { waitUntil: 'networkidle', timeout: 30000 });
          row.status = res?.status() ?? null;
          await tab.waitForTimeout(400);
          const r = await tab.evaluate(measure, LIMITS);
          row.view = r.view;
          row.items = r.items;
          row.sizes = r.sizes.map((s) => s.px);
          const f = (law, msg, el) => row.findings.push({ law, msg, el });
          if (r.fills.length > LIMITS.fills) for (const x of r.fills) f('law 2', `filled crimson button ${r.fills.length} of ${r.fills.length} (1 allowed) "${x.text}"`, x.el);
          if (r.sizes.length > LIMITS.sizes) f('law 5', `${r.sizes.length} font sizes (3 allowed): ${r.sizes.map((s) => `${s.px}px "${s.text}" at ${s.el}`).join('; ')}`, r.view);
          const cap = w < 700 ? LIMITS.phoneItems : LIMITS.deskItems;
          if (r.items > cap) f('law 4', `${r.items} items above the ${w < 700 ? `tab bar (fold ${r.fold}px)` : 'fold'} (${cap} allowed)`, r.sample.slice(0, 6).join(' | '));
          for (const x of r.crimson) f('law 11', `crimson ${x.why} that cannot be pressed "${x.text}"`, x.el);
          for (const x of r.small) if (!x.inline) f('targets', `${x.w}x${x.h} target (44 needed) "${x.text}"`, x.el);
          for (const x of r.steppers) f('stepper', `a stepper for ${x.n} values (more than 5 needed): use a picker or a segmented control`, x.el);
          for (const x of r.nested) f('nest', `a panel opens from inside a panel "${x.text}"`, x.el);
          for (const x of r.onOff) f('toggle', 'two choices On and Off: use a switch', x.el);
          row.warnings = r.small.filter((x) => x.inline).map((x) => `${x.w}x${x.h} inline link ${x.el}`);
        } catch (e) {
          row.findings.push({ law: 'load', msg: String(e.message || e).slice(0, 200), el: '' });
        }
        await ctx.close();
        problems += row.findings.length;
        for (const x of row.findings) totals[x.law] = (totals[x.law] || 0) + 1;
        const tag = row.findings.length ? 'FAIL' : 'ok  ';
        console.log(`${tag} ${page} [${state}] @${w} ${scheme}: ${row.findings.length} finding(s), ${row.items ?? '?'} items, sizes ${(row.sizes || []).join('/')}`);
        for (const x of row.findings.slice(0, 10)) console.log(`    ${x.law}: ${x.msg}${x.el ? `  @ ${x.el}` : ''}`);
        if (row.findings.length > 10) console.log(`    ... ${row.findings.length - 10} more in the report`);
        report.results.push(row);
      }
    }
  }
} finally {
  await browser.close();
  await server.stop?.();
}
// the summary per page: how many of its views pass
const byPage = {};
for (const r of report.results) {
  const p = (byPage[r.page] ||= { views: 0, pass: 0, laws: {} });
  p.views++;
  if (!r.findings.length) p.pass++;
  for (const x of r.findings) p.laws[x.law] = (p.laws[x.law] || 0) + 1;
}
report.byPage = byPage;
report.totals = totals;
console.log('\nper page (views passing, findings by law):');
for (const [p, s] of Object.entries(byPage)) console.log(`  ${s.pass === s.views ? 'ok  ' : 'FAIL'} ${p}: ${s.pass}/${s.views}${Object.keys(s.laws).length ? `  ${Object.entries(s.laws).map(([k, v]) => `${k} x${v}`).join(', ')}` : ''}`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(`${problems} finding(s) in ${report.results.length} views; report: ${out}`);
process.exitCode = problems ? 1 : 0;
