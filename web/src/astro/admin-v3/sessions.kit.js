// The new Admin (v3): the three small moving parts Classes and Groups share. Styles: sessions.kit.css.
//
//   makeSheet(doc)   one <dialog class="ax-sh"> on <body>: set(html, focus) draws and opens it, close() shuts it.
//                    Escape, the backdrop and any [data-close] close it. The html comes from a view (already escaped).
//   makeToast(doc)   one line at the foot of the window, with Undo when there is something to undo. Text only.
//   wireMenus(doc)   a [data-menu] button opens the menu its aria-controls names; a tap elsewhere or Escape closes it.
//   setSlot(el, html) draw a toolbar holder only when its html changed, so an open menu or the focus is not lost.

export function makeSheet(doc = document) {
  let el = null;
  let onClose = null;
  const api = {
    get open() {
      return !!el?.open;
    },
    get el() {
      return el;
    },
    /** Draw the sheet (and open it). focus: a selector inside it; else [data-autofocus], else the title. */
    set(html, focus = null) {
      if (!el?.isConnected) {
        el = doc.createElement('dialog');
        el.className = 'ax-sh';
        el.setAttribute('aria-labelledby', 'ax-sh-h');
        doc.body.append(el);
        el.addEventListener('cancel', (e) => {
          e.preventDefault();
          api.close();
        });
        el.addEventListener('click', (e) => {
          if (e.target === el || (e.target instanceof Element && e.target.closest('[data-close]'))) api.close();
        });
      }
      el.innerHTML = `<div class="ax-sh-in">${html}</div>`;
      if (!el.open) el.showModal?.();
      let to = (focus && el.querySelector(focus)) || el.querySelector('[data-autofocus]') || el.querySelector('h2');
      // a kit menu or date field posts through a hidden input named like the field: its button takes the focus
      if (to?.type === 'hidden' && to.dataset.selFor) to = el.querySelector(`#${CSS.escape(to.dataset.selFor)}`);
      to?.focus();
      return el;
    },
    /** fn runs once, when this sheet closes (by any way). */
    whenClosed(fn) {
      onClose = fn;
    },
    close() {
      const fn = onClose;
      onClose = null;
      if (el?.open) el.close();
      el?.remove();
      el = null;
      fn?.();
    },
  };
  return api;
}

export function makeToast(doc = document) {
  let el = null;
  let timer = null;
  const hide = () => {
    clearInterval(timer);
    el?.remove();
    el = null;
  };
  /**
   * show('Class moved.') or show('Groups published.', { undo: async () => {}, seconds: 10 }).
   * done: when the Undo time runs out, the line says this for a few seconds instead of going (Publish groups, Issue certificates).
   */
  function show(text, { undo = null, seconds = 6, done = '' } = {}) {
    hide();
    el = doc.createElement('div');
    el.className = 'ax-toast';
    el.setAttribute('role', 'status');
    const s = doc.createElement('span');
    s.textContent = text;
    el.append(s);
    let left = Math.max(1, Math.round(seconds) || 6);
    let n = null;
    if (undo) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = 'Undo';
      n = doc.createElement('i');
      n.setAttribute('aria-hidden', 'true');
      n.textContent = String(left);
      b.append(n);
      b.addEventListener('click', () => {
        hide();
        undo();
      });
      el.append(b);
    }
    // on a phone the toast sits above the floating dock: the frame keeps the dock's height on #v2 (shell.phone.js)
    const dock = doc.getElementById('v2')?.style.getPropertyValue('--ax-dock');
    if (dock) el.style.setProperty('--ax-dock', dock); // CSSOM, never an inline style attribute
    doc.body.append(el);
    timer = setInterval(() => {
      left -= 1;
      if (n) n.textContent = String(Math.max(0, left));
      if (left > 0) return;
      if (!done || !undo || !el) return hide();
      // the time is up: no Undo any more, the words say what was done, then the line goes
      clearInterval(timer);
      const mine = el;
      s.textContent = done;
      mine.querySelector('button')?.remove();
      timer = setTimeout(() => {
        if (el === mine) hide();
      }, 4000);
    }, 1000);
  }
  return { show, hide };
}

export function wireMenus(doc = document) {
  const shut = (focus = false) => {
    for (const b of doc.querySelectorAll('[data-menu][aria-expanded="true"]')) {
      b.setAttribute('aria-expanded', 'false');
      const m = doc.getElementById(b.getAttribute('aria-controls'));
      if (m) m.hidden = true;
      if (focus) b.focus();
    }
  };
  doc.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-menu]') : null;
    const was = b?.getAttribute('aria-expanded') === 'true';
    shut();
    if (!b || was) return;
    const m = doc.getElementById(b.getAttribute('aria-controls'));
    if (!m) return;
    m.hidden = false;
    b.setAttribute('aria-expanded', 'true');
    m.querySelector('button')?.focus();
  });
  doc.addEventListener('keydown', (e) => {
    const m = e.target instanceof Element ? e.target.closest('.ax-kit-menu') : null;
    if (e.key === 'Escape' && doc.querySelector('[data-menu][aria-expanded="true"]')) return shut(true);
    if (!m || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const items = [...m.querySelectorAll('button')];
    const i = items.indexOf(doc.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  });
}

const drawn = new WeakMap();
export function setSlot(el, html) {
  if (!el || drawn.get(el) === html) return;
  drawn.set(el, html);
  el.innerHTML = html;
}
