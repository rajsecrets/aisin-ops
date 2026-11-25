// Shared part (D1): the toast. One at a time, bottom centre, read out politely; with Undo when the action can be taken
// back. Undo stays 6 seconds, a plain note 2.4 seconds.
//
//   showToast('Moved to Done', { undo: () => restore() });
import { esc } from '../../static/esc.js';

export const TOAST_MS = { plain: 2400, undo: 6000 };

export function toastHtml(text, { undo = false } = {}) {
  return `<span class="pt-toast-tx">${esc(text)}</span>${undo ? '<button type="button" class="pt-toast-undo">Undo</button>' : ''}`;
}

let timer = 0;
let undoFn = null;

function region(doc) {
  let el = doc.getElementById('pt-toast');
  if (!el) {
    el = doc.createElement('div');
    el.id = 'pt-toast';
    el.className = 'pt-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.addEventListener('click', (e) => {
      if (!e.target.closest('.pt-toast-undo') || !undoFn) return;
      const fn = undoFn;
      undoFn = null;
      fn();
      showToast('Undone', { doc });
    });
    doc.body.appendChild(el);
  }
  return el;
}

/** Shows text; undo is a function to call when Undo is pressed. Returns the region (tests). */
export function showToast(text, { undo = null, doc = globalThis.document } = {}) {
  const el = region(doc);
  undoFn = typeof undo === 'function' ? undo : null;
  el.innerHTML = toastHtml(text, { undo: !!undoFn });
  el.classList.add('pt-open');
  clearTimeout(timer);
  timer = setTimeout(() => {
    el.classList.remove('pt-open');
    undoFn = null;
  }, undoFn ? TOAST_MS.undo : TOAST_MS.plain);
  return el;
}
