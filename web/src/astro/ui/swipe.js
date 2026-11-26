// Shared part: row actions on the phone (docs/build/PHONE-PLAN.md section 8). One list of actions per row, three ways in:
//   right click (or the menu key, Shift F10)   the menu (ui/ctx.js), at every width
//   long press on touch                         the same menu; under the phone width it is a bottom sheet (ui/phone.css)
//   swipe left on touch                         the row's first two actions slide in from the right edge
// The swiped buttons are a shortcut for the finger only (aria-hidden, out of the Tab order): a keyboard or a screen
// reader reaches every one of them through the menu, which holds the same list.
//
//   bindRowActions(root, '.row', (row) => [{ key: 'later', label: 'Not now' }, { key: 'done', label: 'Done' }], (key, row) => ...)
import { esc } from '../../static/esc.js';
import { bindMenu } from './ctx.js';

export const ACT_W = 84; // px per swiped button

/** The actions a swipe shows: the first `max` real items of the menu list (no separators, nothing disabled). */
export function swipeItems(items, max = 2) {
  return (items || []).filter((it) => it && it !== '-' && !it.disabled && it.key).slice(0, max);
}

/** The swiped buttons' markup. Not in the Tab order and hidden from screen readers: the menu has the same actions. */
export function swipeActsHtml(items) {
  return `<span class="pt-sw-acts" aria-hidden="true">${items
    .map((it, i) => `<button type="button" tabindex="-1" class="pt-sw-a${it.danger ? ' pt-sw-danger' : i === items.length - 1 ? ' pt-sw-ink' : ''}" data-sw="${esc(it.key)}">${esc(it.label)}</button>`)
    .join('')}</span>`;
}

/**
 * Where a swipe ends: open (the buttons stay out) or closed. dx: px moved (negative is left); w: the buttons' width.
 * Past half the buttons opens; a quick flick left (over 0.5 px per ms) opens too.
 */
export function swipeEnds(dx, ms, w) {
  if (!(dx < 0)) return false;
  return -dx >= w / 2 || (-dx >= 24 && ms > 0 && -dx / ms > 0.5);
}

/** Swipe left on a touch screen shows the row's first actions. Returns a function that removes the listeners. */
export function bindSwipe(root, selector, itemsFor, onPick, { doc = globalThis.document, max = 2 } = {}) {
  let s = null; // the swipe being made: { row, x0, y0, t0, dx, items, acts, w, lock }
  let shown = null; // the row whose buttons are out: { row, acts }
  const shut = () => {
    if (!shown) return;
    shown.row.classList.remove('pt-sw-on');
    shown.acts.remove();
    shown = null;
  };
  const show = (row, items) => {
    const box = doc.createElement('span');
    box.innerHTML = swipeActsHtml(items);
    const acts = box.firstElementChild;
    row.classList.add('pt-sw-row');
    row.append(acts);
    return acts;
  };
  const down = (e) => {
    if (e.pointerType !== 'touch') return;
    const row = e.target.closest?.(selector);
    if (!row || !root.contains(row) || e.target.closest('.pt-sw-acts')) return;
    if (shown && shown.row !== row) shut();
    s = { row, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, dx: 0, items: null, acts: null, w: 0, lock: '' };
  };
  const move = (e) => {
    if (!s) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (!s.lock) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      s.lock = Math.abs(dx) > Math.abs(dy) && dx < 0 ? 'x' : 'y';
      if (s.lock === 'y') return void (s = null);
      s.items = swipeItems(itemsFor(s.row), max);
      if (!s.items.length) return void (s = null);
      s.acts = shown?.row === s.row ? shown.acts : show(s.row, s.items);
      s.w = s.items.length * ACT_W;
      s.row.classList.add('pt-sw-drag');
    }
    s.dx = Math.max(-s.w * 1.2, Math.min(0, dx));
    s.acts.style.width = `${-s.dx}px`;
  };
  const up = (e) => {
    if (!s) return;
    const cur = s;
    s = null;
    if (cur.lock !== 'x') return;
    cur.row.classList.remove('pt-sw-drag');
    if (swipeEnds(cur.dx, e.timeStamp - cur.t0, cur.w)) {
      cur.acts.style.width = `${cur.w}px`;
      cur.row.classList.add('pt-sw-on');
      shown = { row: cur.row, acts: cur.acts };
    } else {
      cur.acts.remove();
      cur.row.classList.remove('pt-sw-on');
      if (shown?.row === cur.row) shown = null;
    }
    // the click that ends a swipe (if the browser sends one) does not open the row
    cur.row.dataset.swiped = '1';
    setTimeout(() => delete cur.row.dataset.swiped, 400);
  };
  const click = (e) => {
    const a = e.target.closest?.('.pt-sw-a');
    if (a && shown && shown.acts.contains(a)) {
      e.preventDefault();
      e.stopPropagation();
      const row = shown.row;
      const key = a.getAttribute('data-sw');
      shut();
      onPick(key, row);
      return;
    }
    const row = e.target.closest?.(selector);
    if (row?.dataset.swiped) {
      delete row.dataset.swiped;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (shown) {
      e.preventDefault();
      e.stopPropagation();
      shut();
    }
  };
  const away = (e) => {
    if (shown && !shown.row.contains(e.target)) shut();
  };
  // the browser must leave sideways moves to us and keep up and down scrolling: set before the finger lands
  const mark = () => {
    for (const r of root.querySelectorAll(selector)) if (!r.style.touchAction) r.style.touchAction = 'pan-y';
  };
  mark();
  const mo = typeof MutationObserver === 'function' ? new MutationObserver(mark) : null;
  mo?.observe(root, { childList: true, subtree: true });
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('click', click, true);
  doc.addEventListener('pointerdown', away, true);
  return () => {
    mo?.disconnect();
    shut();
    root.removeEventListener('pointerdown', down);
    root.removeEventListener('pointermove', move);
    root.removeEventListener('pointerup', up);
    root.removeEventListener('pointercancel', up);
    root.removeEventListener('click', click, true);
    doc.removeEventListener('pointerdown', away, true);
  };
}

/** The right-click menu, the long press and the swipe, from one list of actions. Returns a function that removes all. */
export function bindRowActions(root, selector, itemsFor, onPick, opts = {}) {
  const a = bindMenu(root, selector, itemsFor, onPick, opts);
  const b = bindSwipe(root, selector, itemsFor, onPick, opts);
  return () => {
    a();
    b();
  };
}

/**
 * Does a swipe right end in its action (Apple's leading swipe: one positive action, such as Done)? dx: px moved right;
 * w: the row's width. Past 40 percent of the row (or 120 px, whichever is less), or a quick flick right.
 */
export function swipeRightEnds(dx, ms, w) {
  if (!(dx > 0)) return false;
  return dx >= Math.min(120, (Number(w) || 300) * 0.4) || (dx >= 32 && ms > 0 && dx / ms > 0.6);
}

/**
 * Swipe right on a touch screen runs one positive action (onSwipe(row)). The row follows the finger (a transform) and
 * carries --pt-swr, 0 to 1, so the page can fade in its own label behind it. A swipe that ends short settles back.
 * The same action must also be in the row's menu and on a button, so nothing is reachable by the swipe alone.
 * Returns a function that removes the listeners.
 */
export function bindSwipeRight(root, selector, onSwipe) {
  let s = null; // { row, x0, y0, t0, dx, lock }
  const reset = (row) => {
    row.classList.remove('pt-swr-drag');
    row.style.transform = '';
    row.style.removeProperty('--pt-swr');
  };
  const down = (e) => {
    if (e.pointerType !== 'touch') return;
    const row = e.target.closest?.(selector);
    if (!row || !root.contains(row)) return;
    s = { row, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, dx: 0, lock: '' };
  };
  const move = (e) => {
    if (!s) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (!s.lock) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      s.lock = Math.abs(dx) > Math.abs(dy) && dx > 0 ? 'x' : 'y';
      if (s.lock === 'y') return void (s = null);
      s.row.classList.add('pt-swr-drag');
    }
    s.dx = Math.max(0, dx);
    const w = s.row.getBoundingClientRect().width || 300;
    s.row.style.transform = `translateX(${s.dx}px)`;
    s.row.style.setProperty('--pt-swr', String(Math.min(1, s.dx / Math.min(120, w * 0.4))));
  };
  const up = (e) => {
    if (!s) return;
    const cur = s;
    s = null;
    if (cur.lock !== 'x') return;
    const w = cur.row.getBoundingClientRect().width || 300;
    const go = swipeRightEnds(cur.dx, e.timeStamp - cur.t0, w);
    reset(cur.row);
    // the click that ends a swipe (if the browser sends one) does not open the row
    cur.row.dataset.swiped = '1';
    setTimeout(() => delete cur.row.dataset.swiped, 400);
    if (go) onSwipe(cur.row);
  };
  const click = (e) => {
    const row = e.target.closest?.(selector);
    if (row?.dataset.swiped) {
      delete row.dataset.swiped;
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const mark = () => {
    for (const r of root.querySelectorAll(selector)) if (!r.style.touchAction) r.style.touchAction = 'pan-y';
  };
  mark();
  const mo = typeof MutationObserver === 'function' ? new MutationObserver(mark) : null;
  mo?.observe(root, { childList: true, subtree: true });
  root.addEventListener('pointerdown', down);
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('click', click, true);
  return () => {
    mo?.disconnect();
    root.removeEventListener('pointerdown', down);
    root.removeEventListener('pointermove', move);
    root.removeEventListener('pointerup', up);
    root.removeEventListener('pointercancel', up);
    root.removeEventListener('click', click, true);
  };
}
