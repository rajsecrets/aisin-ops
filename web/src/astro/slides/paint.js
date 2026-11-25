// AISIN Slides: the numbers a view wrote as data-* become CSS custom properties through the CSSOM (the page's policy
// refuses style attributes). A theme on [data-theme] sets the six slide colours.
//   data-p  -> --w (a bar, 0 to 100 %)    data-h -> --h (a column, %)    data-x / data-y -> --x / --y (%)
//   data-fs -> --fs (a word's size)       data-o -> --o (opacity)        data-r -> --r (a circle)
import { applyTheme } from './model.js';

const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
export function paint(root) {
  if (!root) return;
  const all = (sel) => (root.matches?.(sel) ? [root, ...root.querySelectorAll(sel)] : root.querySelectorAll(sel));
  for (const n of all('[data-theme]')) applyTheme(n, n.dataset.theme);
  for (const n of all('[data-p]')) n.style.setProperty('--w', `${num(n.dataset.p, 0, 100)}%`);
  for (const n of all('[data-h]')) n.style.setProperty('--h', `${num(n.dataset.h, 0, 100)}%`);
  for (const n of all('[data-x]')) n.style.setProperty('--x', `${num(n.dataset.x, 0, 100)}%`);
  for (const n of all('[data-y]')) n.style.setProperty('--y', `${num(n.dataset.y, 0, 100)}%`);
  for (const n of all('[data-fs]')) n.style.setProperty('--fs', String(num(n.dataset.fs, 8, 80)));
  for (const n of all('[data-o]')) n.style.setProperty('--o', String(num(n.dataset.o, 0, 1)));
  for (const n of all('[data-r]')) n.style.setProperty('--r', String(num(n.dataset.r, 4, 60)));
}
