// The new Admin (v3), Today: what a card does (mockup M9, approved 24 Nov 2026). The page itself is drawn by
// today.view.js through admin-v2/today.client.js; this file adds the gallery's behaviour on top, once per page:
//   a click (or Enter) on a card opens its page; links and buttons inside a card keep their own job
//   right click on a card: Open, Copy link, Hide for today (with Undo); a hidden card stays hidden until tomorrow
//   in this browser, and one quiet button under the cards shows them again
import { bindMenu } from './parts/ctx.js';
import { showToast } from './parts/toast.js';

const KEY = 'ax-today-hidden';

/** The cards hidden today, from a stored value: { day: 'YYYY-MM-DD', cards: [...] }. Another day's list is empty. */
export function hiddenFor(stored, day) {
  try {
    const v = JSON.parse(stored || 'null');
    return v && v.day === day && Array.isArray(v.cards) ? v.cards.filter((c) => /^[a-z]{1,16}$/.test(c)) : [];
  } catch {
    return [];
  }
}

/** Only a path of this app may be opened from a card. */
export const cardHref = (h) => (/^\/admin-v3\/[\w\-./?=&%#]*$/.test(String(h || '')) && !/^\/\//.test(h) ? h : '');

export function mountTodayCards(root, { win = globalThis, store = globalThis.localStorage, onDraw } = {}) {
  const doc = root.ownerDocument;
  const day = () => new Date().toISOString().slice(0, 10);
  const read = () => {
    try {
      return hiddenFor(store?.getItem(KEY), day());
    } catch {
      return [];
    }
  };
  const write = (cards) => {
    try {
      store?.setItem(KEY, JSON.stringify({ day: day(), cards }));
    } catch {}
  };
  const apply = () => {
    const hidden = read();
    for (const c of root.querySelectorAll('[data-card]')) c.hidden = hidden.includes(c.dataset.card);
    const b = root.querySelector('[data-unhide]');
    if (b) {
      b.hidden = !hidden.length;
      b.textContent = hidden.length === 1 ? 'Show the hidden card' : `Show the ${hidden.length} hidden cards`;
    }
  };
  // A card opens its page through a real link click, so the shell's link rule (keepReviewOnLinks) adds the sample's words
  // as it does for every other link of the page; a bare location change dropped ?mock=1 (audit 25 Nov).
  const go = (h) => {
    if (!h) return;
    const a = doc.createElement('a');
    a.href = h;
    a.hidden = true;
    root.appendChild(a);
    a.click();
    a.remove();
  };
  const open = (card) => go(cardHref(card?.dataset.href));
  const copyLink = async (h) => {
    const url = new URL(h, win.location.href).href;
    try {
      await win.navigator.clipboard.writeText(url);
      showToast('Copied the link');
    } catch {
      showToast('Could not copy. Select the address and copy it yourself');
    }
  };
  const hide = (card) => {
    const k = card.dataset.card;
    const before = read();
    write([...new Set([...before, k])]);
    apply();
    showToast('Hidden for today', {
      undo: () => {
        write(before);
        apply();
      },
    });
  };

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-unhide]')) {
      write([]);
      apply();
      showToast('Showing every card');
      return;
    }
    if (e.target.closest('a, button, input, dialog, summary')) return;
    const card = e.target.closest('[data-card][data-href]');
    if (card && root.contains(card)) open(card);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches?.('[data-card][data-href]')) return;
    e.preventDefault();
    open(e.target);
  });
  // One menu for the page: the nearest thing under the pointer wins, so a Needs you row has its own actions (Open, Copy
  // link, Not now), the Done button its own (See what ran), and any card the card's (Open, Copy link, Hide for today).
  const rowHref = (row) => cardHref(row.querySelector('a.ax-rowlink')?.getAttribute('href'));
  bindMenu(
    root,
    '.td-list .ax-row, .td-donebtn, [data-card]',
    (t) => {
      if (t.matches('.ax-row')) {
        const h = rowHref(t);
        const items = h ? [{ key: 'open', label: 'Open' }, { key: 'link', label: 'Copy link' }] : [];
        if (t.querySelector('[data-snooze]')) items.push(...(items.length ? ['-'] : []), { key: 'snooze', label: 'Not now' });
        return items;
      }
      if (t.matches('.td-donebtn')) return [{ key: 'ran', label: 'See what ran' }, '-', { key: 'hide', label: 'Hide for today' }];
      const items = [];
      const h = cardHref(t.dataset.href);
      if (h) items.push({ key: 'open', label: `Open ${t.dataset.name || 'this'}` }, { key: 'link', label: 'Copy link' }, '-');
      items.push({ key: 'hide', label: 'Hide for today' });
      return items;
    },
    async (key, t) => {
      const row = t.matches('.ax-row');
      const card = t.closest('[data-card]');
      if (key === 'open') return row ? go(rowHref(t)) : open(t);
      if (key === 'link') return copyLink(row ? rowHref(t) : cardHref(t.dataset.href));
      if (key === 'snooze') return t.querySelector('[data-snooze]')?.click();
      if (key === 'ran') return t.click();
      if (key === 'hide' && card) return hide(card);
    },
    { doc },
  );
  onDraw?.(apply);
  apply();
  return { apply };
}
