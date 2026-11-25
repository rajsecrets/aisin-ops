// Check (i), raw colours: the new cohort CSS takes every colour from the brand.css tokens (var(--...)), never a raw
// value (rule 6, docs/DESIGN_TOKENS.md). Looks at the CSS files and <style> blocks of src/astro/admin-v2,
// src/astro/member, src/static/app, src/static/cohort and src/styles/admin-v2.css. A raw value is a hex colour,
// rgb()/rgba()/hsl()/hsla()/hwb()/lab()/lch()/oklab()/oklch() with numbers, or a named colour (white, black, red ...).
// transparent, currentColor, inherit, initial, unset and none are fine. A line can opt out with /* raw-colour: why */.
import { files, lineAt, read, runIfMain } from './lib.mjs';

export const name = 'raw colours';
const DIRS = ['web/src/astro/admin-v2', 'web/src/astro/member', 'web/src/static/app', 'web/src/static/cohort', 'web/src/styles/admin-v2.css'];
const NAMED = 'white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|maroon|navy|teal|olive|lime|aqua|fuchsia|crimson|gold|beige|ivory|tan|brown|cyan|magenta|indigo|violet|salmon|coral|khaki';
const RAW = new RegExp(`#[0-9a-fA-F]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\(\\s*[\\d.][^)]*\\)|(?<![\\w-])(?:${NAMED})(?![\\w-])`, 'i');
const PROPS = /^\s*(?:--[\w-]+|[a-z-]*(?:color|colour|background|border|outline|shadow|fill|stroke|caret|accent|decoration|column-rule)[a-z-]*)\s*:/i;

function cssBlocks(file, src) {
  if (file.endsWith('.css')) return [{ at: 0, css: src }];
  return [...src.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => ({ at: m.index + m[0].indexOf('>') + 1, css: m[1] }));
}

export function run() {
  const errors = [];
  const list = files(DIRS, ['.css', '.astro', '.html']);
  for (const file of list) {
    const src = read(file);
    for (const { at, css } of cssBlocks(file, src)) {
      const plain = css.replace(/\/\*(?![\s\S]*?raw-colour)[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
      let offset = 0;
      for (const l of plain.split('\n')) {
        // declarations only (prop: value), so selectors (.is-red) and url(#id) are not read as colours
        for (const decl of l.split(';')) {
          if (!PROPS.test(decl) || /raw-colour/.test(decl)) continue;
          const value = decl.slice(decl.indexOf(':') + 1).replace(/url\([^)]*\)/g, '');
          const m = RAW.exec(value);
          if (m) errors.push({ file, line: lineAt(src, at + offset), msg: `raw colour ${m[0].trim()} (use a brand.css token): ${decl.trim().slice(0, 90)}` });
        }
        offset += l.length + 1;
      }
    }
  }
  return { name, errors, warnings: [], notes: [`${list.length} files`] };
}

runIfMain(import.meta, run);
