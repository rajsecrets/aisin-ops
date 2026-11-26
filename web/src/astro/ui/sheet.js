// Shared part: the bottom sheet of the phone (docs/build/PHONE-PLAN.md section 8). Under the phone width every popover
// and menu is a sheet: it rises from the bottom, inset 8 px with round corners, a drag handle on top. Swipe down or Esc
// closes it; Tab stays inside it; when it closes, focus goes back to the button that opened it.
//   openSheet({ title, html, back, onClose, detent })  a new sheet over the page (the kit's own sheets). detent
//                                                 'medium' (the default, Apple's half height: short content is its own
//                                                 height, longer content scrolls and a drag up on the handle opens it
//                                                 to 'large'), or 'large' for a task with typing
//   dragToClose(el, { onClose })                  the handle and the swipe down, for a sheet drawn elsewhere (the
//                                                 shell's menus, the right-click menu): the same gesture everywhere
//   trapTab(el, event)                            keeps Tab and Shift Tab inside el
// No imports, so the Admin frame can load it as /ui/sheet.js.

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const GRAB = '<div class="pt-grab" aria-hidden="true" data-grab></div>';

export const DETENTS = Object.freeze(['medium', 'large']);
/** The sheet's markup: the handle, a title with a Close button (44 px), then the body (already safe HTML). */
export function sheetHtml({ id = '', title = '', body = '', detent = 'medium' } = {}) {
  const tid = id ? `${id}-t` : '';
  const d = DETENTS.includes(detent) ? detent : 'medium';
  return `<div class="pt-bs" data-detent="${d}"${id ? ` id="${esc(id)}"` : ''} role="dialog" aria-modal="true"${tid ? ` aria-labelledby="${esc(tid)}"` : ` aria-label="${esc(title)}"`} tabindex="-1">${GRAB}<div class="pt-bs-h"><h2${tid ? ` id="${esc(tid)}"` : ''}>${esc(title)}</h2><button type="button" class="pt-bs-x" data-sheet-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7 7 17"/></svg></button></div><div class="pt-bs-b">${body}</div></div>`;
}

/** What can take focus inside el, in order. */
export function focusables(el) {
  return [...el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(
    (x) => !x.closest('[hidden]') && x.getClientRects().length,
  );
}

/** Keeps Tab inside el: from the last control Tab goes to the first, Shift Tab from the first to the last. */
export function trapTab(el, e) {
  if (e.key !== 'Tab') return false;
  const all = focusables(el);
  if (!all.length) {
    e.preventDefault();
    el.focus();
    return true;
  }
  const doc = el.ownerDocument;
  const first = all[0];
  const last = all[all.length - 1];
  const at = doc.activeElement;
  if (e.shiftKey && (at === first || !el.contains(at))) {
    e.preventDefault();
    last.focus();
    return true;
  }
  if (!e.shiftKey && (at === last || !el.contains(at))) {
    e.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Does a drag down close the sheet? dy: px moved down; ms: how long the drag took; h: the sheet's height.
 * A third of the sheet, or 120 px, whichever is less; or a quick flick (over 0.6 px per ms and at least 24 px).
 */
export function shouldClose(dy, ms, h) {
  if (!(dy > 0)) return false;
  const far = Math.min(120, (Number(h) || 360) / 3);
  return dy >= far || (dy >= 24 && ms > 0 && dy / ms > 0.6);
}

/** Does a drag up open a medium sheet to large? dy: px moved (negative is up). 48 px up, or a quick flick up. */
export function shouldGrow(dy, ms) {
  if (!(dy < 0)) return false;
  return -dy >= 48 || (-dy >= 16 && ms > 0 && -dy / ms > 0.6);
}

/**
 * Lets a sheet be dragged down by its handle (and its top 56 px). The sheet follows the finger; let go past the line
 * and onClose runs, else it settles back. A medium sheet (data-detent="medium") dragged up opens to large.
 * Returns a function that removes the listeners.
 */
export function dragToClose(el, { onClose, win = globalThis } = {}) {
  let up0 = 0; // px moved up (negative), for the medium detent
  let y0 = null;
  let t0 = 0;
  let dy = 0;
  const inTop = (e) => {
    if (e.target.closest?.('[data-grab]')) return true;
    if (e.target.closest?.('a, button, input, textarea, select, [role="menuitem"], [role="option"]')) return false;
    const r = el.getBoundingClientRect();
    return e.clientY - r.top <= 56 && el.scrollTop <= 0;
  };
  const down = (e) => {
    if (e.button > 0 || !inTop(e)) return;
    y0 = e.clientY;
    t0 = win.performance?.now?.() ?? Date.now();
    dy = 0;
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      /* a pointer the browser no longer tracks: the drag still follows moves over the sheet */
    }
    el.classList.add('pt-dragging');
  };
  const move = (e) => {
    if (y0 === null) return;
    up0 = Math.min(0, e.clientY - y0);
    dy = Math.max(0, e.clientY - y0);
    el.style.transform = dy ? `translateY(${dy}px)` : '';
  };
  const up = () => {
    if (y0 === null) return;
    const ms = (win.performance?.now?.() ?? Date.now()) - t0;
    const h = el.getBoundingClientRect().height;
    y0 = null;
    el.classList.remove('pt-dragging');
    if (shouldClose(dy, ms, h)) {
      el.style.transform = '';
      onClose?.();
    } else el.style.transform = '';
    if (el.dataset.detent === 'medium' && shouldGrow(up0, ms)) el.dataset.detent = 'large';
    dy = 0;
    up0 = 0;
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
  };
}

let open = null; // one sheet at a time

/** Closes the open sheet (if any); focus goes back to its button. */
export function closeSheet() {
  if (!open) return;
  const s = open;
  open = null;
  s.undo();
  s.el.remove();
  s.dim.remove();
  s.back?.focus?.({ preventScroll: true });
  s.onClose?.();
}

/**
 * Opens a sheet over the page. html is the body, already safe HTML. back: the element focus returns to (default: what
 * had focus). Returns { el, close }. Esc, the Close button, a tap on the dim, or a swipe down closes it.
 */
export function openSheet({ id = '', title = '', html = '', back = null, onClose = null, detent = 'medium', doc = globalThis.document, win = globalThis } = {}) {
  closeSheet();
  const host = doc.createElement('div');
  host.innerHTML = `<div class="pt-bs-dim" data-sheet-dim></div>${sheetHtml({ id, title, body: html, detent })}`;
  const dim = host.firstElementChild;
  const el = host.lastElementChild;
  doc.body.append(dim, el);
  const key = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSheet();
    } else trapTab(el, e);
  };
  const click = (e) => {
    if (e.target.closest('[data-sheet-close]')) closeSheet();
  };
  // focus never stays behind the sheet: a click or Tab that lands outside comes back in
  const keepIn = (e) => {
    if (open?.el === el && !el.contains(e.target)) (focusables(el)[0] || el).focus({ preventScroll: true });
  };
  el.addEventListener('keydown', key);
  el.addEventListener('click', click);
  dim.addEventListener('click', closeSheet);
  doc.addEventListener('focusin', keepIn);
  const undrag = dragToClose(el, { onClose: closeSheet, win });
  open = {
    el,
    dim,
    back: back || doc.activeElement,
    onClose,
    undo: () => {
      undrag();
      doc.removeEventListener('focusin', keepIn);
    },
  };
  (focusables(el).find((x) => !x.matches('[data-sheet-close]')) || el).focus({ preventScroll: true });
  return { el, close: closeSheet };
}
