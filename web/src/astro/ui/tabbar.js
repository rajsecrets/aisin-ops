// The kit's top tab bar for the four spaces (owner, 24 Nov 2026: "tabs are nice and calming, just make it hide and
// open when I hover on top"). Hidden by default; it slides down when the pointer reaches the top edge of the window
// (a 12 px zone), on keyboard focus, or from a small grab handle on touch; it stays while hovered or while a menu from
// it is open, then slides away after a short delay; Esc hides it; a pin keeps it shown and is remembered. Built and
// tested here only: it is wired into the frame once the owner picks how the pages inside a space are shown.
//
//   root.innerHTML = tabbarHtml({ spaces: [{ key: 'home', label: 'Home', href: '/admin-v3/today' }, ...], current: 'home' });
//   mountTabbar(root.firstElementChild, { storage: localStorage });
import { esc } from '../../static/esc.js';

export const PIN_KEY = 'aisin.tabbar.pinned';

export function tabbarHtml({ spaces = [], current = '', pinned = false } = {}) {
  const tabs = spaces
    .map((s) => {
      const on = s.key === current;
      const count = s.count ? `<span class="pt-tb-n" aria-label="${esc(String(s.count))} need you">${esc(String(s.count))}</span>` : '';
      return `<a class="pt-tb-tab" href="${esc(s.href || '#')}" data-space="${esc(s.key)}"${on ? ' aria-current="page"' : ''}>${esc(s.label)}${count}</a>`;
    })
    .join('');
  return `<div class="pt-tabbar" data-shown="${pinned}" data-pinned="${pinned}"><div class="pt-tb-zone" aria-hidden="true"></div><nav class="pt-tb pt-fade-x" aria-label="Spaces">${tabs}<button type="button" class="pt-tb-pin" aria-pressed="${pinned}" aria-label="${pinned ? 'Unpin the tab bar' : 'Keep the tab bar shown'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7"/></svg></button></nav><button type="button" class="pt-tb-handle" aria-label="Show the spaces"></button></div>`;
}

/**
 * The bar's state as one function, so it can be tested without a browser. state: { hover, focus, menu, pinned, touch };
 * event: 'enter', 'leave', 'focusin', 'focusout', 'menuopen', 'menuclose', 'esc', 'pin', 'touch'. shown follows.
 */
export function tabbarState(state, event) {
  const s = { hover: false, focus: false, menu: false, pinned: false, touch: false, ...state };
  switch (event) {
    case 'enter': s.hover = true; break;
    case 'leave': s.hover = false; break;
    case 'focusin': s.focus = true; break;
    case 'focusout': s.focus = false; break;
    case 'menuopen': s.menu = true; break;
    case 'menuclose': s.menu = false; break;
    case 'touch': s.touch = !s.touch; break;
    case 'esc': s.hover = false; s.focus = false; s.menu = false; s.touch = false; break;
    case 'pin': s.pinned = !s.pinned; break;
    default: break;
  }
  s.shown = s.pinned || s.hover || s.focus || s.menu || s.touch;
  return s;
}

/** Wires a bar drawn by tabbarHtml. delay: ms before it slides away after the pointer leaves. */
export function mountTabbar(bar, { storage = null, delay = 400, setTimer = globalThis.setTimeout?.bind(globalThis), clearTimer = globalThis.clearTimeout?.bind(globalThis) } = {}) {
  let pinned = false;
  try {
    pinned = storage?.getItem(PIN_KEY) === '1';
  } catch {
    /* no storage: not pinned */
  }
  let st = tabbarState({ pinned }, '');
  let timer = null;
  const pin = bar.querySelector('.pt-tb-pin');
  const paint = () => {
    bar.dataset.shown = String(st.shown);
    bar.dataset.pinned = String(st.pinned);
    pin?.setAttribute('aria-pressed', String(st.pinned));
    pin?.setAttribute('aria-label', st.pinned ? 'Unpin the tab bar' : 'Keep the tab bar shown');
  };
  const send = (ev) => {
    clearTimer?.(timer);
    st = tabbarState(st, ev);
    paint();
  };
  const later = (ev) => {
    clearTimer?.(timer);
    timer = setTimer ? setTimer(() => send(ev), delay) : send(ev);
  };
  paint();
  bar.querySelector('.pt-tb-zone')?.addEventListener('mouseenter', () => send('enter'));
  bar.querySelector('.pt-tb')?.addEventListener('mouseenter', () => send('enter'));
  bar.addEventListener('mouseleave', () => later('leave'));
  bar.addEventListener('focusin', () => send('focusin'));
  bar.addEventListener('focusout', (e) => {
    if (!bar.contains(e.relatedTarget)) send('focusout');
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || st.pinned) return;
    send('esc');
    e.target.blur?.();
  });
  bar.querySelector('.pt-tb-handle')?.addEventListener('click', () => send('touch'));
  pin?.addEventListener('click', () => {
    send('pin');
    try {
      storage?.setItem(PIN_KEY, st.pinned ? '1' : '0');
    } catch {
      /* not remembered */
    }
  });
  bar.addEventListener('tabbar:menu', (e) => send(e.detail?.open ? 'menuopen' : 'menuclose'));
  return { get state() { return st; }, send };
}
