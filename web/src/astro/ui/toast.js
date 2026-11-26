// Shared part (D1): the toast. One at a time, bottom centre, read out politely; with Undo when the action can be taken
// back. Undo stays 6 seconds, a plain note 2.4 seconds.
//
//   showToast('Moved to Done', { undo: () => restore() });
// An action that is not final until the toast ends (a destructive swipe) passes onEnd and its own ms: onEnd runs when
// the time is up, or at once when another toast takes the place, and never after Undo.
//   showToast('Removed from Group C', { undo: () => putBack(), ms: 5000, onEnd: () => remove() });
import { esc } from '../../static/esc.js';

export const TOAST_MS = { plain: 2400, undo: 6000 };

export function toastHtml(text, { undo = false } = {}) {
  return `<span class="pt-toast-tx">${esc(text)}</span>${undo ? '<button type="button" class="pt-toast-undo">Undo</button>' : ''}`;
}

let timer = 0;
let undoFn = null;
let endFn = null; // what runs when the toast ends without Undo

const finish = () => {
  const fn = endFn;
  endFn = null;
  fn?.();
};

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
      endFn = null;
      fn();
      showToast('Undone', { doc });
    });
    doc.body.appendChild(el);
  }
  return el;
}

/** Shows text; undo is a function to call when Undo is pressed. Returns the region (tests). */
export function showToast(text, { undo = null, doc = globalThis.document, ms = 0, onEnd = null } = {}) {
  const el = region(doc);
  finish(); // the toast it replaces ends now: its action runs
  undoFn = typeof undo === 'function' ? undo : null;
  endFn = typeof onEnd === 'function' ? onEnd : null;
  el.innerHTML = toastHtml(text, { undo: !!undoFn });
  // on a phone the toast sits just above the floating tab bar (ui/phone.css), wherever the bar is at this moment
  const dock = doc.querySelector?.('.pt-dock');
  const top = dock && dock.offsetParent ? dock.getBoundingClientRect().top : 0;
  const view = doc.defaultView?.innerHeight || 0;
  if (top > 0 && view > top) el.style.setProperty('--pt-toast-b', `${Math.round(view - top + 12)}px`);
  else el.style.removeProperty('--pt-toast-b');
  el.classList.add('pt-open');
  clearTimeout(timer);
  timer = setTimeout(() => {
    el.classList.remove('pt-open');
    undoFn = null;
    finish();
  }, ms > 0 ? ms : undoFn ? TOAST_MS.undo : TOAST_MS.plain);
  return el;
}
