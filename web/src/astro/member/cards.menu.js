// The member pages' cards answer a right-click (owner rule 9: secondary actions live in a right-click menu, never in rows of
// extra buttons). The menu lists the card's own links and buttons, so it never offers what the card cannot do, plus Copy
// link for the first link. A card with nothing to do opens no menu and keeps the browser's own.
import { bindMenu, copyWithToast } from '../ui/ctx.js';

export const CARDS = 'article.card, article.ck-item';

/** The card's actions, in the order they show: { key, label, el }. Visually hidden words stay in the label. */
export function cardActions(card) {
  const seen = new Set();
  const out = [];
  for (const el of card.querySelectorAll('a[href], button:not([disabled])')) {
    // a row's title line, not its quiet line
    const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim().split('\n')[0].replace(/\s+/g, ' ').trim();
    if (!label || seen.has(label) || out.length >= 5 || el.checkVisibility?.() === false) continue; // a hidden part is not an action now
    seen.add(label);
    out.push({ key: String(out.length), label, el });
  }
  return out;
}

export function bindCardMenus(root = document) {
  return bindMenu(root, CARDS, (card) => {
    const acts = cardActions(card);
    if (!acts.length) return [];
    const link = card.querySelector('a[href]');
    return [...acts.map(({ key, label }) => ({ key, label })), ...(link ? ['-', { key: 'link', label: 'Copy link' }] : [])];
  }, (key, card) => {
    if (key === 'link') {
      const a = card.querySelector('a[href]');
      return a && copyWithToast(new URL(a.getAttribute('href'), location.href).href, 'Copied the link');
    }
    cardActions(card).find((x) => x.key === key)?.el.click();
  });
}
