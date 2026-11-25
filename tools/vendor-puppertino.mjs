// Builds web/src/static/vendor/puppertino.css from the Puppertino CSS kit (MIT, github.com/codedgar/Puppertino),
// keeping only what the new Admin uses and only the light appearance (the Admin is always light).
//   node tools/vendor-puppertino.mjs <folder with Puppertino's css files>
// Kept: @property and variable blocks (:root, .p-light-mode), and every rule whose selector names one of the parts
// in KEEP. Dropped: dark mode (prefers-color-scheme: dark, .p-dark-mode), the glass lens filters, and every other part.
// No dependencies. Run again after updating the kit; review the diff.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const src = process.argv[2];
if (!src) { console.error('usage: node tools/vendor-puppertino.mjs <puppertino css folder>'); process.exit(1); }
const FILES = ['colors', 'shadows', 'materials', 'windows', 'sidebars', 'buttons', 'toolbars', 'notifications', 'progress'];
const KEEP = /p-window|p-sidebar|p-traffic|p-toolbar|p-button|p-progress|p-notification|p-selected|p-light-mode|:root/;
const DARK = /p-dark-mode/;

// split CSS into top-level blocks: [prelude, body] for at-rules and rules, comments dropped
function blocks(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (open < 0) break;
    if (semi >= 0 && semi < open) { out.push([css.slice(i, semi + 1).trim(), null]); i = semi + 1; continue; } // @import, @charset
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    out.push([css.slice(i, open).trim(), css.slice(open + 1, j - 1)]);
    i = j;
  }
  return out;
}

function keep(css) {
  let out = '';
  for (const [pre, body] of blocks(css)) {
    if (body === null) continue;
    if (pre.startsWith('@property')) { out += `${pre}{${body}}\n`; continue; }
    if (pre.startsWith('@media') || pre.startsWith('@supports') || pre.startsWith('@container') || pre.startsWith('@layer')) {
      if (/prefers-color-scheme:\s*dark/.test(pre)) continue;
      const inner = keep(body);
      if (inner.trim()) out += `${pre}{\n${inner}}\n`;
      continue;
    }
    if (pre.startsWith('@keyframes')) { out += `${pre}{${body}}\n`; continue; }
    if (DARK.test(pre) && !/p-light-mode|:root/.test(pre)) continue;
    // a list mixing light and dark scopes: keep only the parts that are not dark
    const sel = pre.split(',').map((s) => s.trim()).filter((s) => !DARK.test(s));
    if (!sel.length) continue;
    const joined = sel.join(',\n');
    if (KEEP.test(joined) || /^:where\(/.test(joined)) out += `${joined}{${body}}\n`;
  }
  return out;
}

let css = '/*! Puppertino (MIT licence, Copyright (c) 2019 Edgar Pérez, github.com/codedgar/Puppertino). Full text: licenses/puppertino-LICENSE.txt.\n    Cut down by tools/vendor-puppertino.mjs to the parts the Admin uses, light appearance only. Do not edit by hand. */\n';
for (const f of FILES) css += `\n/* ${f}.css */\n` + keep(readFileSync(join(src, `${f}.css`), 'utf8'));
// keyframes that nothing kept refers to are harmless; @keyframes stay for the parts that animate
writeFileSync('web/src/static/vendor/puppertino.css', css);
writeFileSync('web/src/static/vendor/licenses/puppertino-LICENSE.txt', readFileSync(join(src, 'LICENSE'), 'utf8'));
console.log('puppertino.css', (css.length / 1024).toFixed(1), 'KB');
