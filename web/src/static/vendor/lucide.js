// Lucide icons as inline SVG (T01, release 2.11): the set the owner approved in the deck, drawn on the 24 px grid
// with a 1.75 stroke, round caps and joins, no fills, coloured by currentColor (crimson for navigation, ink for
// actions, the chip colour for statuses). Nothing is fetched: the drawings are in lucide-paths.js (ISC licence,
// licenses/lucide-LICENSE.txt). Plain ES module, so the browser, Node and Astro (src/astro/lib/icons-lucide.ts) share it.
//   icon('today')                        decorative, aria-hidden, 20 px
//   icon('missed', { size: 16, label: 'Missed' })   role="img" with an accessible name, when no text sits beside it
//   html`<svg ...${iconProps('join')} />`  in a Preact island (vendor/preact-htm.js)
import { esc } from '../esc.js';
import { ICON_SIZES, ICON_STROKE, ICONS } from './lucide-names.js';
import { LUCIDE_VERSION, PATHS } from './lucide-paths.js';

export { ICON_SIZES, ICON_STROKE, ICONS, LUCIDE_VERSION, PATHS };

/** The Lucide drawing a name stands for: a semantic name ('today') or a Lucide name in the set ('sun'). Throws on others. */
export function lucideName(name) {
  const n = Object.hasOwn(ICONS, name) ? ICONS[name] : name;
  if (!Object.hasOwn(PATHS, n)) throw new Error(`icon: unknown name "${name}" (add it to vendor/lucide-names.js and rerun .dev/build-vendor.mjs)`);
  return n;
}

const sizeOf = (size) => {
  const s = size ?? 20;
  if (!ICON_SIZES.includes(s)) throw new Error(`icon: size ${s} is not one of ${ICON_SIZES.join(', ')}`);
  return s;
};

/** The attributes of the <svg> element as an object (Preact props), with the drawing as dangerouslySetInnerHTML. */
export function iconProps(name, { size, label, cls } = {}) {
  const n = lucideName(name);
  const s = sizeOf(size);
  const a = {
    class: `lc lc-${n}${cls ? ` ${cls}` : ''}`,
    width: s,
    height: s,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': ICON_STROKE,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    focusable: 'false',
  };
  if (label) Object.assign(a, { role: 'img', 'aria-label': String(label) });
  else a['aria-hidden'] = 'true';
  a.dangerouslySetInnerHTML = { __html: PATHS[n] };
  return a;
}

/** The icon as an HTML string. The label and class are escaped; the drawing is our own committed markup. */
export function icon(name, opts = {}) {
  const { dangerouslySetInnerHTML: inner, ...a } = iconProps(name, opts);
  const attrs = Object.entries(a)
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join('');
  return `<svg${attrs}>${inner.__html}</svg>`;
}

/** A hidden sprite with one <symbol id="lc-<lucide name>"> per icon, for pages that repeat icons many times. */
export function iconSprite(names = Object.keys(ICONS)) {
  const ids = [...new Set(names.map(lucideName))];
  const sym = ids
    .map(
      (n) =>
        `<symbol id="lc-${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${ICON_STROKE}" stroke-linecap="round" stroke-linejoin="round">${PATHS[n]}</symbol>`,
    )
    .join('');
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">${sym}</svg>`;
}

/** One icon from the sprite (iconSprite must be on the page): <svg><use href="#lc-sun"/></svg>. */
export function iconUse(name, { size, label, cls } = {}) {
  const n = lucideName(name);
  const s = sizeOf(size);
  const a11y = label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"';
  return `<svg class="lc lc-${n}${cls ? ` ${esc(cls)}` : ''}" width="${s}" height="${s}" focusable="false"${a11y}><use href="#lc-${n}"/></svg>`;
}
