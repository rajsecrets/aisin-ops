// The certificate check (npm run check:certificate): the holder's name on the certificate (1123 x 794) and the share
// image (1200 x 630) drawn in a real browser with the real font, Libre Baskerville (brand.css --serif-display), for a
// short, a long and a very long name. Fails when a name runs past the margins, when the first guess (certificate.js
// nameTag, the size the page arrives with) is more than one 4px step away from the size fitNames() settles on, or
// when the text runs into the footer, or when the browser drew the name in a fallback font. Saves a PNG of each for review:
// web/test/tools-cohort/reports/certificate/. Needs the network for Google Fonts. Free and local: Playwright (already
// installed).
//   node tools/checks/certificate.mjs
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { certMarkup, CHAR_EM } from '../../web/src/static/certificate.js';
import { ROOT } from './lib.mjs';

const OUT = join(ROOT, 'web/test/tools-cohort/reports/certificate');
const NAMES = [
  ['short', 'Ananya Rao'],
  ['long', 'Venkata Subramanian Raghunathan'],
  ['very-long', 'Chandrasekharan Venkataraghavan Iyengar Subramaniam'],
];
const cfg = JSON.parse(readFileSync(join(ROOT, 'web/src/data/certificate.json'), 'utf8'));
const css = readFileSync(join(ROOT, 'web/src/static/certificate.css'), 'utf8').replace(/^﻿/, '');
const logo = readFileSync(join(ROOT, 'web/src/static/logo/horizontal.svg'), 'utf8');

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

const page = (body) => `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Libre+Baskerville:wght@400;700&display=block">
<link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&display=block">
<style>:root{--serif-display:"Libre Baskerville",Georgia,serif;--sans:"Satoshi",system-ui,sans-serif;--ink:#1C1A17;--ink-2:#4A453E;--ink-3:#6B645A}
body{margin:0;background:#F5F3EE}${css}</style></head><body>${body}</body></html>`;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: chromiumPath() });
const errors = [];
const widths = [];
try {
  const tab = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  for (const share of [false, true]) {
    for (const [label, holderName] of NAMES) {
      const c = { id: 'TAS-2026-4F7K9Q', holderName, programme: 'Technical AI Safety', cohort: 'Cohort 2', completedOn: '2026-12-20' };
      const html = certMarkup(c, cfg, { base: '', share }).replace(/<img class="cv-logo"[^>]*>/, `<span class="cv-logo" style="display:block;height:40px">${logo.replace('<svg', '<svg height="40"')}</span>`);
      await tab.setContent(page(html), { waitUntil: 'networkidle' });
      await tab.evaluate(() => document.fonts.ready);
      const guess = await tab.$eval('.cv-name', (el) => parseFloat(getComputedStyle(el).fontSize));
      const mod = await import('../../web/src/static/certificate.js');
      await tab.evaluate(`(${mod.fitNames.toString()})(document)`);
      const r = await tab.$eval('.cv-name', (el) => {
        const body = el.parentElement;
        const room = body.clientWidth - parseFloat(getComputedStyle(body).paddingLeft) * 2;
        const size = parseFloat(getComputedStyle(el).fontSize);
        // the em width per letter at this size, measured without the wrap
        const probe = el.cloneNode(true);
        probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;max-width:none;width:auto;font-size:100px';
        body.append(probe);
        const em = probe.getBoundingClientRect().width / 100 / [...el.textContent].length;
        probe.remove();
        // nothing below the name may run into the footer or past the frame
        const when = body.querySelector('.cv-when').getBoundingClientRect(), foot = body.querySelector('.cv-foot').getBoundingClientRect();
        const frame = body.parentElement.querySelector('.cv-frame').getBoundingClientRect();
        const clash = when.bottom > foot.top || foot.bottom > frame.bottom;
        return { room, size, wrap: el.classList.contains('wrap'), width: el.scrollWidth, em, clash, font: document.fonts.check(`${size}px "Libre Baskerville"`) };
      });
      widths.push(r.em);
      const where = `${share ? 'share' : 'certificate'} ${label}`;
      if (!r.font) errors.push(`${where}: Libre Baskerville did not load`);
      if (r.clash) errors.push(`${where}: the text below the name runs into the footer or past the frame`);
      if (r.width > r.room + 1) errors.push(`${where}: the name is ${r.width}px wide in ${r.room}px of room`);
      if (!r.wrap && Math.abs(guess - r.size) > 4) errors.push(`${where}: nameTag gave ${guess}px, the fit is ${r.size}px`);
      const file = join(OUT, `${share ? 'share' : 'certificate'}-${label}.png`);
      await tab.locator('.cv2').screenshot({ path: file });
      console.log(`${where}: ${r.size}px${r.wrap ? ' (two lines)' : ''}, guess ${guess}px, ${r.width} of ${r.room}px, ${r.em.toFixed(3)}em a letter`);
    }
  }
} finally {
  await browser.close();
}
const avg = widths.reduce((a, b) => a + b, 0) / widths.length;
console.log(`Libre Baskerville: ${avg.toFixed(3)}em a letter on average (certificate.js CHAR_EM ${CHAR_EM}). PNGs in ${OUT}`);
if (Math.abs(avg - CHAR_EM) > 0.03) errors.push(`CHAR_EM ${CHAR_EM} is off: the names measure ${avg.toFixed(3)}em a letter`);
for (const e of errors) console.error(`certificate: ${e}`);
process.exit(errors.length ? 1 : 0);
