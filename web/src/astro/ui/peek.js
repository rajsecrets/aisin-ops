// Shared part (D1): the side peek (M8, approved 24 Nov 2026, like Notion's side peek). Click a row and the item opens in a
// panel that floats over the right of the page: fixed, 560 wide, full height, slides in. The page under it never moves.
//   J or Down: next item. K or Up: the one before. Esc or a click outside closes it, and focus goes back to the row.
//   A click on another row of the list switches the peek to it (it does not close).
//
//   const peek = mountPeek({ label: 'Application', keys: () => visibleIds, render: (id) => html, onShow: (id) => {} });
//   peek.open(id, rowEl);
import { esc } from '../../static/esc.js';

const IC = {
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${IC[k]}</svg>`;

/** The key delta steps away from cur in keys; stays at the ends. */
export function stepKey(keys, cur, delta) {
  const list = keys || [];
  const i = list.indexOf(cur);
  if (i < 0) return list[0] ?? null;
  return list[Math.max(0, Math.min(list.length - 1, i + delta))];
}

export function peekFrameHtml(label) {
  return `<div class="pt-pk-bar"><button type="button" class="pt-pk-b" data-pk="up" aria-label="Previous">${ic('up')}</button><button type="button" class="pt-pk-b" data-pk="down" aria-label="Next">${ic('down')}</button><span class="pt-pk-pos" aria-live="polite"></span><button type="button" class="pt-pk-b pt-pk-x" data-pk="close" aria-label="Close ${esc(label)}">${ic('x')}</button></div><div class="pt-pk-body" tabindex="-1"></div>`;
}

const typing = (el) => !!(el?.isContentEditable || el?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]'));

// top: a CSS length for where the panel starts (e.g. 'calc(var(--ax-bar-h) + 8px)' to open under the toolbar).
export function mountPeek({ label = 'Item', keys = () => [], render = () => '', onShow = () => {}, onClose = () => {}, rowSelector = 'tr[data-row]', doc = globalThis.document, top = null } = {}) {
  const el = doc.createElement('aside');
  el.className = 'pt-peek';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  el.innerHTML = peekFrameHtml(label);
  if (top) el.style.top = String(top); // CSSOM, never an inline style attribute in HTML
  doc.body.appendChild(el);
  const body = el.querySelector('.pt-pk-body');
  const pos = el.querySelector('.pt-pk-pos');
  let cur = null;
  let from = null;

  function show(key) {
    cur = key;
    body.innerHTML = render(key);
    const list = keys();
    const i = list.indexOf(key);
    pos.textContent = i >= 0 ? `${i + 1} of ${list.length}` : '';
    el.querySelector('[data-pk="up"]').disabled = i <= 0;
    el.querySelector('[data-pk="down"]').disabled = i < 0 || i >= list.length - 1;
    for (const r of doc.querySelectorAll(`${rowSelector}.pt-on`)) {
      r.classList.remove('pt-on');
      r.setAttribute('aria-selected', 'false');
    }
    const row = [...doc.querySelectorAll(rowSelector)].find((r) => r.getAttribute('data-row') === String(key));
    if (row) {
      row.classList.add('pt-on');
      row.setAttribute('aria-selected', 'true');
      row.scrollIntoView?.({ block: 'nearest' });
    }
    onShow(key);
  }
  function open(key, opener = null) {
    const was = !el.hidden;
    if (opener) from = opener;
    el.hidden = false;
    if (!was) {
      el.classList.remove('pt-in');
      void el.offsetWidth;
      el.classList.add('pt-in');
    }
    show(key);
    body.focus({ preventScroll: true });
  }
  function close() {
    if (el.hidden) return;
    el.hidden = true;
    for (const r of doc.querySelectorAll(`${rowSelector}.pt-on`)) r.classList.remove('pt-on');
    const back = from && doc.contains(from) ? from : [...doc.querySelectorAll(rowSelector)].find((r) => r.getAttribute('data-row') === String(cur));
    cur = null;
    back?.focus?.();
    onClose();
  }
  const step = (d) => {
    const k = stepKey(keys(), cur, d);
    if (k != null && k !== cur) show(k);
  };

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pk]');
    if (!b) return;
    const a = b.getAttribute('data-pk');
    if (a === 'close') close();
    else step(a === 'down' ? 1 : -1);
  });
  const onKey = (e) => {
    if (el.hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') {
      if (doc.querySelector('.pt-menu, .pt-pop')) return; // a menu on top closes first
      e.preventDefault();
      close();
      return;
    }
    if (typing(e.target)) return;
    if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
      e.preventDefault();
      step(1);
    } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(-1);
    }
  };
  const onDown = (e) => {
    if (el.hidden || el.contains(e.target)) return;
    if (e.target.closest?.(`${rowSelector}, .pt-menu, .pt-pop, .pt-toast`)) return; // another row switches; menus and Undo stay usable
    close();
  };
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('pointerdown', onDown, true);

  return {
    el,
    open,
    close,
    refresh: () => cur != null && show(cur),
    get current() {
      return cur;
    },
    get isOpen() {
      return !el.hidden;
    },
    next: () => step(1),
    destroy() {
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('pointerdown', onDown, true);
      el.remove();
    },
  };
}
