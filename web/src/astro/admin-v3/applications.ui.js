// The new Admin (v3), Applications and Decisions: the two small browser pieces they share, an alert (a modal dialog,
// as a macOS alert) and a toast with Undo. The HTML inside each comes from the views (already escaped there).
// Styles: applications.css (.ap-alert, .ap-toast).

/** A modal alert. html: its inside; onAnswer(answer, button, alert) for every [data-alert] tap. Escape cancels. */
export function openAlert(html, onAnswer) {
  const back = document.activeElement;
  const el = document.createElement('dialog');
  el.className = 'ap-alert';
  el.setAttribute('aria-labelledby', 'ap-alert-h');
  el.innerHTML = html;
  document.body.appendChild(el);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (el.open) el.close();
    el.remove();
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  const self = {
    el,
    close,
    set(h) {
      el.innerHTML = h;
    },
  };
  el.addEventListener('cancel', (e) => {
    if (el.querySelector('[data-alert][aria-busy="true"]')) return e.preventDefault();
    e.preventDefault();
    onAnswer?.('cancel', null, self);
    close();
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-alert]');
    if (!b || b.disabled) return;
    if (b.dataset.alert === 'cancel') {
      onAnswer?.('cancel', b, self);
      return close();
    }
    onAnswer?.(b.dataset.alert, b, self);
  });
  el.showModal();
  (el.querySelector('[data-autofocus]') || el.querySelector('[data-alert="cancel"]'))?.focus();
  return self;
}

/**
 * The toolbar's "more" menu, under its button. html: the menu's inside (buttons with data-menu, from the views);
 * onPick(key, item). It sits on the page itself (not inside the toolbar, which may scroll sideways), closes on a pick,
 * on Escape, on a press outside and when the window changes size; the arrow keys walk its items.
 */
export function openMenu(anchor, html, onPick) {
  document.getElementById('ap-menu')?._close?.();
  const el = document.createElement('div');
  el.id = 'ap-menu';
  el.className = 'ap-menu';
  el.setAttribute('role', 'menu');
  el.tabIndex = -1;
  el.setAttribute('aria-label', anchor.getAttribute('aria-label') || 'More');
  el.innerHTML = html;
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  el.style.top = `${Math.round(r.bottom + 6)}px`;
  el.style.right = `${Math.max(8, Math.round(document.documentElement.clientWidth - r.right))}px`;
  anchor.setAttribute('aria-expanded', 'true');
  const items = () => [...el.querySelectorAll('[role="menuitem"]:not([disabled])')];
  const close = (refocus = false) => {
    if (!el.isConnected) return;
    el.remove();
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', onResize);
    // the toolbar may have been drawn again since: the button in its place takes the state and the focus
    const b = anchor.isConnected ? anchor : document.querySelector('[data-act="more"]');
    b?.setAttribute('aria-expanded', 'false');
    if (refocus) b?.focus({ preventScroll: true });
  };
  const outside = (e) => {
    // a press on the "more" button itself is left to its own tap, which closes the menu
    if (!el.contains(e.target) && !e.target.closest?.('[data-act="more"]')) close(false);
  };
  const onResize = () => close(false);
  el._close = close;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu]');
    if (!b || b.disabled) return;
    close(true);
    onPick?.(b.dataset.menu, b);
  });
  el.addEventListener('keydown', (e) => {
    const l = items();
    const i = l.indexOf(document.activeElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      return close(true);
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      l[(i + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length]?.focus();
    }
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      l[e.key === 'Home' ? 0 : l.length - 1]?.focus();
    }
  });
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', onResize);
  (items()[0] || el).focus?.();
  return { el, close };
}

/** A callable in asia-south1, through the app's own Firebase start (firebase/firebase-auth.js: App Check, emulator). */
export async function liveCall(name, data) {
  const fb = await import(/* @vite-ignore */ `${location.origin}/firebase/firebase-auth.js`);
  const Fn = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
  return (await Fn.httpsCallable(Fn.getFunctions(fb.app, 'asia-south1'), name, { timeout: 60000 })(data)).data;
}

/** Do two boxes { left, top, right, bottom } touch, with `pad` pixels of room around the second? (pure, for the tests) */
export const rectsTouch = (a, b, pad = 8) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;

// where a toast may sit, in order: the bottom middle, the bottom of the list column (it holds no field), the top
export const TOAST_SPOTS = Object.freeze(['', 'ap-toast-list', 'ap-toast-top']);

/** Put the toast where it covers no field (input, text box, menu list): the first spot that is clear, else the top. */
function placeToast(t) {
  const fields = [...document.querySelectorAll('input:not([type="hidden"]), textarea, select')].map((f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  for (const spot of TOAST_SPOTS) {
    for (const c of TOAST_SPOTS) if (c) t.classList.remove(c);
    t.style.left = '';
    if (spot) t.classList.add(spot);
    if (spot === 'ap-toast-list') {
      const l = document.querySelector('.sx-list')?.getBoundingClientRect();
      if (!l) continue;
      t.style.left = `${Math.round(l.left + 8)}px`;
    }
    const r = t.getBoundingClientRect();
    if (!fields.some((f) => rectsTouch(r, f))) return;
  }
  for (const c of TOAST_SPOTS) if (c) t.classList.remove(c);
  t.style.left = '';
  t.classList.add('ap-toast-top');
}

/** The one toast at the bottom (or the top or the right when a field sits there): html from toastHtml; undo() when its Undo is pressed. 8 seconds with Undo, 5 without. */
export function showToast(html, undo = null, ms = null) {
  let t = document.getElementById('ap-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'ap-toast';
    t.className = 'ap-toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.innerHTML = html;
  t.hidden = false;
  placeToast(t);
  clearTimeout(t._k);
  const u = t.querySelector('[data-undo]');
  if (u && undo)
    u.addEventListener('click', () => {
      t.hidden = true;
      undo();
    });
  t._k = setTimeout(() => {
    t.hidden = true;
  }, ms ?? (undo ? 8000 : 5000));
  return t;
}
