// AISIN Forms, the one place that knows about the frame (docs/build/ADMIN-V3-FORMS-PLAN.md, "One rule for the frame").
//
// Today a Forms page is wrapped by Bare: no Admin toolbar, so the page draws its own (.fx-bar). When the page is wrapped by
// the Admin frame (layouts/AdminApple.astro, later step) the Admin toolbar is there (#v2-topr): the page waits until the
// frame says who the person is, sets the toolbar's title and puts its tools in it. The frame draws the back control (the page only gives it the real address).
//
//   framed(doc)                 is the Admin toolbar here?
//   whenReady(doc)              resolves true when the frame approved the person (ready or empty), false on gate, offline, error or no answer in 8 s; true at once when not framed
//   mountBar(root, spec)        draws the toolbar: { title, back, backLabel, tools, titled } (backLabel names the parent: "Forms") -> { tools: Element, setTitle(text) }; the frame's
//                               title shows only with titled (the page has no title of its own: answers, the deck)
//   observePanel(el, onChange)  data-panel "column" or "sheet" from the width of the main area (1040 or more: a column)
//   applyWidths(el)             a bar's width as a custom property (--w) from its data-w: a view writes no style attribute
//   toaster(root)               one status line at the bottom, gone by itself after 3.2 seconds
//   openDialog(root, html, on)  a <dialog> opened with showModal: Esc, focus trap and return of focus are the browser's
//   PHONE, PANEL                the two named widths, written once in suite/suite.size.js

import { PANEL, PHONE, formsPanelWidth, panelMode } from '../suite/suite.size.js';

export { PANEL, PHONE };

export const framed = (doc = document) => !!doc.getElementById('v2-topr');

// true: boot the page. false: the frame did not approve the person (gate, offline, error) or never answered: draw nothing.
export const OPEN_STATES = ['ready', 'empty'];
export function whenReady(doc = document) {
  const v2 = doc.getElementById('v2');
  if (!framed(doc) || !v2) return Promise.resolve(true);
  const st = () => v2.dataset.state || 'loading';
  if (st() !== 'loading') return Promise.resolve(OPEN_STATES.includes(st()));
  return new Promise((resolve) => {
    const mo = new MutationObserver(() => { if (st() !== 'loading') { mo.disconnect(); resolve(OPEN_STATES.includes(st())); } });
    mo.observe(v2, { attributes: true, attributeFilter: ['data-state'] });
    setTimeout(() => { mo.disconnect(); resolve(false); }, 8000);
  });
}

const BACK = '<svg class="fx-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7"/></svg>';

export function mountBar(root, { title = '', back = '', backLabel = '', tools = '', titled = false } = {}) {
  const doc = root.ownerDocument;
  if (framed(doc)) {
    doc.documentElement.classList.add('fx-framed');
    root.classList.add('fx-in-frame');
    const t = doc.querySelector('.ax-title');
    const slot = doc.getElementById('v2-topr');
    slot.innerHTML = tools;
    if (t && title) { t.textContent = title; t.title = title; } // the whole name on hover when a phone cuts it
    t?.classList.toggle('fx-titled', !!titled); // forms.css shows the frame's title only then (U66: the form's name)
    // the frame draws the back control with a fixed path; a page that knows the real place (the form's id) gives it
    if (back) for (const id of ['suite-teamback', 'suite-back']) doc.getElementById(id)?.setAttribute('href', back);
    if (backLabel) {
      const tb = doc.getElementById('suite-teamback');
      const word = tb?.querySelector('span');
      if (word) word.textContent = backLabel;
      for (const id of ['suite-teamback', 'suite-back']) doc.getElementById(id)?.setAttribute('aria-label', `Back to ${backLabel}`);
    }
    return { tools: slot, setTitle: (text) => { if (t) { t.textContent = text; t.title = text; } } };
  }
  let bar = root.querySelector(':scope > .fx-bar');
  if (!bar) {
    bar = doc.createElement('header');
    bar.className = 'fx-bar';
    root.prepend(bar);
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  bar.innerHTML = `${back ? `<a class="fx-back" href="${esc(back)}" aria-label="Back">${BACK}</a>` : '<span class="fx-slot" aria-hidden="true"></span>'}<b class="fx-title"></b><div class="fx-tools">${tools}</div>`;
  const t = bar.querySelector('.fx-title');
  t.textContent = title;
  return { tools: bar.querySelector('.fx-tools'), setTitle: (text) => { t.textContent = text; } };
}

/** data-panel on the page: "column" when the main area is PANEL wide or more, otherwise "sheet" */
export function observePanel(el, onChange) {
  const area = el.closest('#v2-content') || el;
  const set = () => {
    el.style.setProperty('--fx-panel', `${formsPanelWidth(window.innerWidth)}px`);
    const mode = panelMode(area.clientWidth);
    if (el.dataset.panel !== mode) { el.dataset.panel = mode; if (onChange) onChange(mode); }
  };
  set();
  if (typeof ResizeObserver === 'function') new ResizeObserver(set).observe(area);
  addEventListener('resize', set);
  return set;
}

/** the views write data-w="37"; this sets --w on the element through the CSSOM (the page's policy refuses a style attribute) */
export function applyWidths(el) {
  for (const n of el.querySelectorAll('[data-w]')) n.style.setProperty('--w', `${Math.max(0, Math.min(100, Number(n.dataset.w) || 0))}%`);
}

export function toaster(root) {
  let t = null;
  let h = null;
  return (msg) => {
    if (!t) {
      t = root.ownerDocument.createElement('p');
      t.className = 'fx-toast';
      t.setAttribute('role', 'status');
      root.appendChild(t);
    }
    t.hidden = false;
    t.textContent = msg;
    clearTimeout(h);
    h = setTimeout(() => { t.hidden = true; }, 3200);
  };
}

/** html is the dialog's inside; on(act, dialog, close, event) answers a click on [data-act]. Cancel always closes. */
export function openDialog(root, html, on, cls = '') {
  const d = root.ownerDocument.createElement('dialog');
  d.className = `fx-dialog ${cls}`.trim();
  d.innerHTML = html;
  root.appendChild(d);
  const close = () => { d.close(); d.remove(); };
  d.addEventListener('click', async (e) => {
    if (e.target === d) return close();
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'cancel') return close();
    if (a && on) await on(a, d, close, e);
  });
  d.addEventListener('close', () => d.remove());
  d.showModal();
  return d;
}
