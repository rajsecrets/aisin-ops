// 44 px targets and axe in dark mode over the new cohort pages' review states (TOOLS-AUDIT; Playwright and axe are
// already installed). Local only: node server.js on a free port with every outside call cut off
// (test/tools-cohort/serve-local.mjs), the pages in their ?mock=1 review states, never a live host.
//   node tools/checks/targets-dark.mjs [--light] [--pages admin-v2/today,account/confirm] [--out file.json]
// For each page, at 375 (phone) and 1280 (desktop), with prefers-color-scheme dark (or light with --light):
//   targets  every visible a, button, input, select, textarea, summary and [role=button|link|checkbox|tab|switch]
//            smaller than 44 x 44 px. A link inside running text is a warning (WCAG 2.5.8 lets inline links be
//            small); anything else is an error.
//   axe      WCAG 2.2 A and AA rules (colour contrast in dark mode is the reason for this run).
// Exit 1 on any error. The JSON report goes to web/test/tools-cohort/reports/targets-dark.json by default.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium } from 'playwright';
import { startServer } from '../../web/test/tools-cohort/serve-local.mjs';
import { ROOT } from './lib.mjs';

const PAGES = [
  '/admin-v2/today?mock=1', '/admin-v2/today?mock=1&state=empty', '/admin-v2/cohorts?mock=1', '/admin-v2/people?mock=1',
  '/admin-v2/groups?mock=1', '/admin-v2/sessions?mock=1', '/admin-v2/feedback?mock=1', '/admin-v2/settings?mock=1',
  '/admin-v2/team?mock=1', '/admin-v2/import?mock=1&state=problems', '/admin-v2/decisions?mock=1&state=ready',
  '/admin-v2/waitlist?mock=1', '/account/confirm?mock=1', '/account/choose-group?mock=1', '/account/checkin?mock=1',
  '/account/feedback?mock=1', '/account/requests?mock=1', '/account/course?mock=1', '/account/facilitator?mock=1',
  '/app?mock=1',
];
const WIDTHS = [[375, 812], [1280, 900]];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const MIN = 44;
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const scheme = process.argv.includes('--light') ? 'light' : 'dark';
const only = arg('--pages')?.split(',').map((p) => p.trim().replace(/^\/?/, '/'));
const pages = only ? PAGES.filter((p) => only.some((o) => p.split('?')[0] === o)) : PAGES;
const out = arg('--out') || join(ROOT, 'web/test/tools-cohort/reports/targets-dark.json');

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

// runs in the page: the small targets, with a short CSS path so a person can find them
function smallTargets(min) {
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=switch]';
  const path = (el) => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 4; e = e.parentElement) {
      parts.unshift(e.id ? `#${e.id}` : e.tagName.toLowerCase() + (e.classList.length ? `.${[...e.classList].slice(0, 2).join('.')}` : ''));
      if (e.id) break;
    }
    return parts.join(' > ');
  };
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (!r.width || !r.height || st.visibility === 'hidden' || st.display === 'none' || el.closest('[hidden],[inert]')) continue;
    if (r.width >= min && r.height >= min) continue;
    const inline = el.tagName === 'A' && st.display === 'inline' && !!el.closest('p, li, td, dd, label');
    out.push({ el: path(el), text: (el.innerText || el.getAttribute('aria-label') || el.value || '').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height), inline });
  }
  return out;
}

const server = await startServer();
const browser = await chromium.launch({ headless: true, executablePath: chromiumPath() });
const report = { scheme, min: MIN, pages: [] };
let errors = 0;
try {
  for (const p of pages) {
    for (const [w, h] of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, reducedMotion: 'reduce' });
      const tab = await ctx.newPage();
      const row = { page: p, width: w, status: null, targets: [], axe: [] };
      try {
        const res = await tab.goto(server.base + p, { waitUntil: 'networkidle', timeout: 30000 });
        row.status = res?.status() ?? null;
        await tab.waitForTimeout(300);
        row.targets = await tab.evaluate(smallTargets, MIN);
        const a = await new AxeBuilder({ page: tab }).withTags(TAGS).analyze();
        row.axe = a.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, first: v.nodes[0]?.target?.join(' ') }));
      } catch (e) {
        row.error = String(e.message || e).slice(0, 300);
      }
      await ctx.close();
      const hard = row.targets.filter((t) => !t.inline);
      errors += hard.length + row.axe.length + (row.error ? 1 : 0);
      console.log(`${hard.length || row.axe.length || row.error ? 'FAIL' : 'ok  '} ${p} @${w} ${scheme}: ${hard.length} small target(s), ${row.targets.length - hard.length} inline link(s), ${row.axe.length} axe rule(s)${row.error ? `, ${row.error}` : ''}`);
      for (const t of hard.slice(0, 8)) console.log(`    target ${t.w}x${t.h} ${t.el} "${t.text}"`);
      for (const v of row.axe) console.log(`    axe ${v.id} (${v.impact}) x${v.nodes}: ${v.first}`);
      report.pages.push(row);
    }
  }
} finally {
  await browser.close();
  await server.stop?.();
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(`${errors} problem(s); report: ${out}`);
process.exitCode = errors ? 1 : 0;
