// The new Admin (v3), Today: what a card does (mockup M9, approved 24 Nov 2026). The page itself is drawn by
// today.view.js through admin-v2/today.client.js; this file adds the gallery's behaviour on top, once per page:
//   a click (or Enter) on a card opens its page; links and buttons inside a card keep their own job
//   right click on a card: Open, Copy link, Hide for today (with Undo); a hidden card stays hidden until tomorrow
//   in this browser, and one quiet button under the cards shows them again
//   a Needs you row: right click (or a long press) for Open, Copy link, Not now, Done; on a touch screen a swipe left shows
//   Not now and Done (ui/swipe.js, the same actions). Done puts the row away for today in this browser, with Undo
//   the phone Home's stack (today.stack.js): swipe the card, right for its action, left for Not now; a tap or Enter
//   opens it; a long press, the menu key or Shift F10 opens its menu (Open, Not now, Copy link, Done, then the action,
//   crimson when it takes a person out); the hero's countdown ticks
import { bindMenu } from './parts/ctx.js';
import { bindSwipe } from '../ui/swipe.js';
import { showToast } from './parts/toast.js';
import { mountStack } from './today.stack.js';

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

/** The Needs you rows put away (Done) today, from the same stored value: { day, cards, rows }. */
export function doneFor(stored, day) {
  try {
    const v = JSON.parse(stored || 'null');
    return v && v.day === day && Array.isArray(v.rows) ? v.rows.filter((r) => typeof r === 'string' && /^[\w:.-]{1,128}$/.test(r)) : [];
  } catch {
    return [];
  }
}

/** Only a path of this app may be opened from a card. */
export const cardHref = (h) => (/^\/admin-v3\/[\w\-./?=&%#]*$/.test(String(h || '')) && !/^\/\//.test(h) ? h : '');

export function mountTodayCards(root, { win = globalThis, store = globalThis.localStorage, onDraw, runs } = {}) {
  const doc = root.ownerDocument;
  const day = () => new Date().toISOString().slice(0, 10);
  const read = () => {
    try {
      return hiddenFor(store?.getItem(KEY), day());
    } catch {
      return [];
    }
  };
  const readRows = () => {
    try {
      return doneFor(store?.getItem(KEY), day());
    } catch {
      return [];
    }
  };
  const write = (cards, rows = readRows()) => {
    try {
      store?.setItem(KEY, JSON.stringify({ day: day(), cards, rows }));
    } catch {}
  };
  const apply = () => {
    const hidden = read();
    for (const c of root.querySelectorAll('[data-card]')) c.hidden = hidden.includes(c.dataset.card);
    const done = readRows();
    for (const r of root.querySelectorAll('.td-list .ax-row[data-id], .td-stk .td-sc[data-id]')) r.hidden = done.includes(r.dataset.id);
    stack.apply();
    const ct = root.querySelector('.td-needs .td-ct');
    if (ct) ct.textContent = String(root.querySelectorAll('.td-list .ax-row:not([hidden])').length);
    const b = root.querySelector('[data-unhide]');
    if (b) {
      const put = root.querySelectorAll('.td-list .ax-row[hidden]').length; // rows marked Done today
      b.hidden = !hidden.length && !put;
      b.textContent = !hidden.length ? (put === 1 ? 'Show the row marked done' : `Show the ${put} rows marked done`) : hidden.length === 1 && !put ? 'Show the hidden card' : `Show the ${hidden.length + put} hidden`;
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

  const stack = mountStack(root, { win, store, runs, open: (li) => go(rowHref(li)) });
  const markDone = (row) => {
    const id = row.dataset.id;
    if (!id) return;
    const before = readRows();
    write(read(), [...new Set([...before, id])]);
    apply();
    showToast('Done for today', {
      undo: () => {
        write(read(), before);
        apply();
      },
    });
  };

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-unhide]')) {
      write([], []);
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
  const rowHref = (row) => cardHref(row.matches('.td-sc') ? row.dataset.href : row.querySelector('a.ax-rowlink')?.getAttribute('href'));
  bindMenu(
    root,
    '.td-list .ax-row, .td-stk .td-sc, .td-donebtn, [data-card]',
    (t) => {
      if (t.matches('.td-sc')) {
        // every action of the card, so nothing is reachable by the swipe alone; its own action last, crimson to take a
        // person out (docs/build/APPLE-MOBILE-GUIDE.md section 2: destructive item last, in red)
        const h = rowHref(t);
        const later = 'later' in t.dataset ? [{ key: 'later', label: 'Not now' }] : []; // one card alone has no Not now
        const own = h && t.dataset.act ? ['-', { key: 'act', label: t.dataset.act, danger: 'danger' in t.dataset }] : [];
        return [...(h ? [{ key: 'open', label: 'Open' }] : []), ...later, ...(h ? [{ key: 'link', label: 'Copy link' }] : []), { key: 'done', label: 'Done' }, ...own];
      }
      if (t.matches('.ax-row')) {
        const h = rowHref(t);
        const items = h ? [{ key: 'open', label: 'Open' }, { key: 'link', label: 'Copy link' }] : [];
        if (items.length) items.push('-');
        if (t.querySelector('[data-snooze]')) items.push({ key: 'snooze', label: 'Not now' });
        if (t.dataset.id) items.push({ key: 'done', label: 'Done' });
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
      const row = t.matches('.ax-row, .td-sc');
      if (key === 'later') return stack.later(t);
      if (key === 'act') return stack.act(t);
      const card = t.closest('[data-card]');
      if (key === 'open') return row ? go(rowHref(t)) : open(t);
      if (key === 'link') return copyLink(row ? rowHref(t) : cardHref(t.dataset.href));
      if (key === 'snooze') return t.querySelector('[data-snooze]')?.click();
      if (key === 'done' && row) return markDone(t);
      if (key === 'ran') return t.click();
      if (key === 'hide' && card) return hide(card);
    },
    { doc },
  );
  // the swipe on a touch screen: Not now and Done, the row's own actions from its menu
  bindSwipe(
    root,
    '.td-list .ax-row',
    (t) => [t.querySelector('[data-snooze]') ? { key: 'snooze', label: 'Not now' } : null, t.dataset.id ? { key: 'done', label: 'Done' } : null].filter(Boolean),
    (key, t) => (key === 'snooze' ? t.querySelector('[data-snooze]')?.click() : key === 'done' ? markDone(t) : undefined),
    { doc },
  );
  onDraw?.(apply);
  apply();
  return { apply };
}
