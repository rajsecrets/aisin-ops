// Shared part (D1): the right-click menu (M4 and M5, approved). Actions live on the thing itself and in this menu, never
// in rows of extra buttons. One menu at a time; Up and Down move, Enter picks, Esc or Tab closes; focus goes back.
// The item a page passes is remembered before the old menu is closed, so a pick never finds its state cleared
// (the bug fixed in M4 on 23 Nov 2026).
//
//   bindMenu(root, '[data-ctx]', (target) => [{ key: 'copy', label: 'Copy address' }, '-', { key: 'rm', label: 'Remove', danger: true }],
//            (key, target) => { ... });
import { esc } from '../../static/esc.js';
import { closeLayers, moveTo, placeAt, trackLayer, viewOf } from './pop.js';
import { showToast } from './toast.js';

export function menuHtml(items) {
  return (items || [])
    .map((it) =>
      it === '-'
        ? '<span class="pt-sep" role="separator"></span>'
        : `<button type="button" role="menuitem" class="pt-mi${it.danger ? ' pt-danger' : ''}" data-mi="${esc(it.key)}"${it.disabled ? ' disabled' : ''}>${esc(it.label)}${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ''}</button>`,
    )
    .join('');
}

let current = null; // { el, untrack, back }

// how the last menu was asked for: a key (Enter, the menu key, Shift F10) or a pointer. A menu opened by a pointer has
// no item lit (U89: the first item opened filled black and looked chosen); one opened from the keyboard lights the
// first item with the kit's focus look, so Up and Down start from it.
let byKey = false;
if (typeof globalThis.document?.addEventListener === 'function') {
  globalThis.document.addEventListener('keydown', () => { byKey = true; }, true);
  globalThis.document.addEventListener('pointerdown', () => { byKey = false; }, true);
}

export function closeMenu() {
  if (!current) return;
  const { el, untrack, back } = current;
  current = null;
  untrack();
  el.remove();
  back?.focus?.({ preventScroll: true });
}

/** Opens a menu at x, y. onPick(key) runs after the menu is gone. */
export function openMenu(x, y, items, onPick, { back = null, doc = globalThis.document, win = globalThis, keyboard = byKey } = {}) {
  closeMenu();
  closeLayers();
  const el = doc.createElement('div');
  el.className = 'pt-menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = menuHtml(items);
  // inside an open modal sheet the menu joins the sheet, else it would sit under it (as ui/select.js does)
  (back?.closest?.('dialog[open]') || doc.body).appendChild(el);
  const r = el.getBoundingClientRect();
  moveTo(el, placeAt(x, y, r.width || 200, r.height || 120, viewOf(win)));
  const untrack = trackLayer(closeMenu);
  current = { el, untrack, back };
  const btns = () => [...el.querySelectorAll('.pt-mi:not([disabled])')];
  // from the keyboard the first item takes focus; from a pointer the menu itself does, so the keys still work
  el.tabIndex = -1;
  if (keyboard) btns()[0]?.focus();
  else el.focus({ preventScroll: true });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('.pt-mi');
    if (!b || b.disabled) return;
    const key = b.getAttribute('data-mi');
    closeMenu();
    onPick(key);
  });
  el.addEventListener('keydown', (e) => {
    const list = btns();
    const i = list.indexOf(doc.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = list.length;
      const next = i < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      list[next]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
    }
  });
  return el;
}

/**
 * Long press on touch (owner rule 9, 24 Nov 2026): a finger held still for `delay` ms fires onFire(x, y). Moving more
 * than `slop` px or lifting first cancels. Pure, so it is tested with fake timers.
 */
export const LONG_PRESS_MS = 500;
export function makeLongPress({ delay = LONG_PRESS_MS, slop = 10, setTimer = setTimeout, clearTimer = clearTimeout, onFire } = {}) {
  let t = null;
  let start = null;
  const cancel = () => {
    if (t !== null) clearTimer(t);
    t = null;
    start = null;
  };
  return {
    down(x, y, target) {
      cancel();
      start = { x, y, target };
      t = setTimer(() => {
        const s = start;
        t = null;
        start = null;
        if (s) onFire(s.x, s.y, s.target);
      }, delay);
    },
    move(x, y) {
      if (start && Math.hypot(x - start.x, y - start.y) > slop) cancel();
    },
    up: cancel,
    cancel,
    get pending() {
      return t !== null;
    },
  };
}

/** Right click (or the menu key, or Shift F10, or a long press on touch) on selector under root opens itemsFor(target). */
export function bindMenu(root, selector, itemsFor, onPick, { doc = globalThis.document } = {}) {
  const open = (t, x, y, keyboard = false) => {
    const items = itemsFor(t);
    if (!items?.length) return false;
    openMenu(x, y, items, (k) => onPick(k, t), { back: t, doc, keyboard });
    return true;
  };
  const onCtx = (e) => {
    const t = e.target.closest(selector);
    if (!t || !root.contains(t)) return;
    if (open(t, e.clientX, e.clientY)) e.preventDefault();
  };
  const onKey = (e) => {
    if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
    const t = e.target.closest?.(selector);
    if (!t || !root.contains(t)) return;
    const r = t.getBoundingClientRect();
    if (open(t, r.left + 16, r.bottom, true)) e.preventDefault();
  };
  const onAway = (e) => {
    if (current && !current.el.contains(e.target)) closeMenu();
  };
  // long press on touch: open the same menu, then swallow the click that ends the press
  let fired = false;
  const lp = makeLongPress({
    onFire: (x, y, t) => {
      fired = open(t, x, y);
    },
  });
  const onDown = (e) => {
    if (e.pointerType !== 'touch') return;
    const t = e.target.closest?.(selector);
    if (!t || !root.contains(t)) return;
    fired = false;
    lp.down(e.clientX, e.clientY, t);
  };
  const onMove = (e) => lp.move(e.clientX, e.clientY);
  const onUp = () => lp.up();
  const onClick = (e) => {
    if (!fired) return;
    fired = false;
    e.preventDefault();
    e.stopPropagation();
  };
  const onScroll = () => closeMenu();
  root.addEventListener('contextmenu', onCtx);
  root.addEventListener('keydown', onKey);
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onUp);
  root.addEventListener('click', onClick, true);
  doc.addEventListener('pointerdown', onAway, true);
  doc.addEventListener('scroll', onScroll, true);
  return () => {
    root.removeEventListener('contextmenu', onCtx);
    root.removeEventListener('keydown', onKey);
    root.removeEventListener('pointerdown', onDown);
    root.removeEventListener('pointermove', onMove);
    root.removeEventListener('pointerup', onUp);
    root.removeEventListener('pointercancel', onUp);
    root.removeEventListener('click', onClick, true);
    lp.cancel();
    doc.removeEventListener('pointerdown', onAway, true);
    doc.removeEventListener('scroll', onScroll, true);
  };
}

/** Copies text and says so in the toast (or says how to copy by hand). Never used for an email inside a name outside Email:
 * pages offer "Copy email" here, in the menu, instead. */
export async function copyWithToast(text, done = 'Copied', { nav = globalThis.navigator, toast = showToast } = {}) {
  try {
    await nav.clipboard.writeText(String(text));
    toast(done);
    return true;
  } catch {
    toast('Could not copy. Select the text and copy it yourself');
    return false;
  }
}

/** The items every link-like thing gets: Open, Open in a new tab, Copy link (plus Copy email when the row carries one). */
export function linkItems(el, extra = []) {
  const href = el.getAttribute('href') || el.querySelector?.('a[href]')?.getAttribute('href');
  const email = el.getAttribute('data-email');
  return [
    { key: 'open', label: 'Open' },
    ...(href ? [{ key: 'tab', label: 'Open in a new tab' }, { key: 'link', label: 'Copy link' }] : []),
    ...(email ? [{ key: 'email', label: 'Copy email' }] : []),
    ...(extra.length ? ['-', ...extra] : []),
  ];
}

/** Right-click menu for rows and cards that open something. onExtra(key, el) handles the page's own extra items. */
export function bindLinkMenu(root, selector, { extra = () => [], onExtra = () => {}, win = globalThis } = {}) {
  return bindMenu(
    root,
    selector,
    (el) => linkItems(el, extra(el)),
    (key, el) => {
      const a = el.matches('a[href]') ? el : el.querySelector('a[href]');
      const href = a?.getAttribute('href');
      if (key === 'open') return (a || el).click();
      if (key === 'tab' && href) return win.open(new URL(href, win.location.href).href, '_blank', 'noopener');
      if (key === 'link' && href) return copyWithToast(new URL(href, win.location.href).href, 'Copied the link');
      if (key === 'email') return copyWithToast(el.getAttribute('data-email'), 'Copied the email');
      return onExtra(key, el);
    },
  );
}
