// The new Admin (v3): the two floating parts Team and Organisations share. No words and no data here; the html comes
// from a view (already escaped). Styles are each page's own (team.css: .tm-sheet; orgs.css: .og-sheet, .og-menu).
//
//   makeSheet(doc, { cls, labelId, on, busy, onClose })
//       one <dialog class="cls"> on <body>. set(html, focus) draws and opens it; close() shuts it and gives the
//       keyboard back to where it was. Escape and the dimmed backdrop close it, unless busy() says a save is running.
//       on: { click, change, input, ... } listeners, added once to the dialog.
//   makeMenu(doc, { cls, onPick })
//       one small menu on <body>, opened under a button. show(button, html) opens it, hide() closes it. A tap
//       elsewhere, Escape, a scroll or a resize closes it. Arrow keys move in it. onPick(item, button) for each tap.

export function makeSheet(doc, { cls, labelId, on = {}, busy = () => false, onClose = null } = {}) {
  let el = null;
  let back = null;
  const api = {
    get el() {
      return el;
    },
    get open() {
      return !!el?.open;
    },
    set(html, focus = null) {
      if (!el?.isConnected) {
        back = doc.activeElement;
        el = doc.createElement('dialog');
        el.className = cls;
        el.setAttribute('aria-labelledby', labelId);
        doc.body.append(el);
        el.addEventListener('cancel', (e) => {
          e.preventDefault();
          if (!busy()) api.close();
        });
        // the dialog has no padding of its own, so a tap that lands on it is a tap on the backdrop
        el.addEventListener('mousedown', (e) => {
          if (e.target === el && !busy()) api.close();
        });
        for (const [type, fn] of Object.entries(on)) el.addEventListener(type, fn);
      }
      el.innerHTML = `<div class="${cls}-in">${html}</div>`;
      if (!el.open) el.showModal?.();
      const to = (focus && el.querySelector(focus)) || el.querySelector('[data-autofocus]') || el.querySelector(`#${labelId}`);
      to?.focus();
      return el;
    },
    close() {
      if (!el) return;
      const was = el;
      const to = back;
      el = null;
      back = null;
      if (was.open) was.close();
      was.remove();
      onClose?.();
      if (to?.isConnected) to.focus?.();
    },
  };
  return api;
}

export function makeMenu(doc, { cls, onPick } = {}) {
  let el = null;
  let from = null;
  const win = doc.defaultView;
  const items = () => [...(el?.querySelectorAll('[role="menuitem"]:not([disabled])') || [])];
  const hide = (refocus = false) => {
    if (!el) return;
    el.remove();
    el = null;
    from?.setAttribute('aria-expanded', 'false');
    if (refocus && from?.isConnected) from.focus();
    from = null;
  };
  const onDoc = (e) => {
    if (!el) return;
    if (e.type === 'keydown') {
      if (e.key === 'Escape') {
        e.preventDefault();
        return hide(true);
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const list = items();
      const i = list.indexOf(doc.activeElement);
      list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
      return;
    }
    if (e.type === 'mousedown' && (el.contains(e.target) || from?.contains(e.target))) return;
    hide();
  };
  doc.addEventListener('mousedown', onDoc);
  doc.addEventListener('keydown', onDoc);
  doc.addEventListener('scroll', onDoc, true);
  win?.addEventListener('resize', onDoc);
  return {
    get from() {
      return from;
    },
    hide,
    /** Open under `button` (its right edges line up); a second tap on the same button closes it. */
    show(button, html) {
      if (el && from === button) return hide(true);
      hide();
      from = button;
      el = doc.createElement('div');
      el.className = cls;
      el.setAttribute('role', 'menu');
      el.innerHTML = html;
      doc.body.append(el);
      const r = button.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = win?.innerWidth || 1024;
      const vh = win?.innerHeight || 768;
      const up = r.bottom + 6 + h > vh - 8 && r.top - 6 - h > 8;
      el.style.left = `${Math.max(8, Math.min(r.right - w, vw - w - 8))}px`;
      el.style.top = `${up ? r.top - 6 - h : r.bottom + 6}px`;
      el.style.transformOrigin = up ? 'bottom right' : 'top right';
      button.setAttribute('aria-expanded', 'true');
      el.addEventListener('click', (e) => {
        const it = e.target.closest('[role="menuitem"]');
        if (!it || it.disabled) return;
        const b = from;
        hide(it.tagName !== 'A');
        onPick?.(it, b);
      });
      items()[0]?.focus();
    },
  };
}
