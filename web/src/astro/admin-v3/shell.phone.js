// The phone shell's moving parts (owner chose shell C, 25 Nov 2026: docs/build/PHONE-PLAN.md section 8). The drawing is
// shell.views.js (tab bar, face, Back, the Cohort list, the switch sheet); this file, loaded by layouts/AdminApple.astro
// on every Admin page, does what happens under the phone width (ui/phone.js PHONE_MAX, 760 px):
//   html.ax-phone          set while the window is a phone, so the frame's phone rules and this file agree
//   large title            the page's first heading at the top is the large title; when it scrolls away the page's name
//                          shows in the top bar (html[data-lt="compact"])
//   Cohort list            the Cohort tab and the cohort pages' Back open it at #cohort; Back or Esc closes it
//   Now strip              Today's view keeps the class in progress for this tab (today.view.js afterDraw, writeNow)
//                          until the class ends, and every page but Home (its hero says it) shows it above the tab bar.
//                          A page opened by link or in a new tab, with nothing kept yet, asks the shared source once
//                          (now.source.js through window.aisinLiveClass: Today's own data and model), at most every
//                          5 minutes in a tab. Its X (or a swipe down) hides it until that class ends, in this
//                          browser (ui/phone.js hideNow); the next class shows it again. A swipe up (or a tap on its
//                          handle) opens it in place as a sheet: who is here and Check in (now.sheet.js through
//                          window.aisinNowSheet; PHONE-PLAN.md section 14). A tap on its words still opens the class.
//   sheets                 every sheet and kit menu gets the drag handle and closes on a swipe down
//   the dock               the tab bar and the Now strip float as glass over the page (owner chose variation B, 25 Nov
//                          2026); scrolling the page (or the Cohort list) down shrinks the bar to its icons with the
//                          Now strip beside it, scrolling up or reaching the top brings it back (ui/phone.js dockStep)
// Above the phone width it does nothing but keep html.ax-phone off.
import { PHONE_MEDIA, dockStep, hideNow, nowHidden, nowStripHtml, readNow, writeNow } from '../ui/phone.js';
import { GRAB, dragToClose } from '../ui/sheet.js';

/** The page's large title: its first visible h1 that starts near the top of the page (null when there is none). */
export function largeHeading(content) {
  const top = content.getBoundingClientRect().top - content.scrollTop;
  for (const h of content.querySelectorAll('h1')) {
    const r = h.getBoundingClientRect();
    if (h.closest('[hidden], dialog, [role="dialog"]') || r.width <= 2 || r.height <= 2) continue; // not drawn, or only for a screen reader
    return r.top - top < 240 ? h : null;
  }
  return null;
}

const localOf = (win) => {
  try {
    return win.localStorage;
  } catch {
    return null;
  }
};

export function mountPhone(doc = document, { win = window, store = win.sessionStorage, keep = localOf(win) } = {}) {
  const html = doc.documentElement;
  const root = doc.getElementById('v2');
  const content = doc.getElementById('v2-content');
  const layer = doc.getElementById('v2-layer');
  const tabs = doc.getElementById('v2-tabs');
  if (!root || !content || !layer || !tabs) return null;
  const mq = win.matchMedia(PHONE_MEDIA);
  const phone = () => mq.matches;
  const soon = (fn) => {
    let q = false;
    return () => {
      if (q) return;
      q = true;
      win.requestAnimationFrame(() => {
        q = false;
        fn();
      });
    };
  };

  // ---------- large title ----------
  let lt = null;
  const titles = () => {
    if (!phone()) {
      delete html.dataset.lt;
      return;
    }
    const h = largeHeading(content);
    if (h !== lt) {
      lt?.classList.remove('ax-lt');
      h?.classList.add('ax-lt');
      lt = h;
    }
    const gone = !h || h.getBoundingClientRect().bottom <= content.getBoundingClientRect().top + 8;
    html.dataset.lt = gone ? 'compact' : 'large';
  };
  const titlesSoon = soon(titles);
  content.addEventListener('scroll', titlesSoon, { passive: true });
  new win.MutationObserver(titlesSoon).observe(content, { childList: true, subtree: true });

  // ---------- the Cohort list (#cohort) ----------
  const co = () => doc.getElementById('ax-co');
  let opened = false; // opened here, by a tap: Back and Esc go back in history
  const cohortOn = () => phone() && win.location.hash === '#cohort';
  const syncTabs = (on) => {
    for (const t of tabs.querySelectorAll('.v2-tab')) {
      if (!('was' in t.dataset)) t.dataset.was = t.classList.contains('on') ? '1' : '0'; // the tab of the page itself
      const want = on ? t.dataset.key === 'cohort' : t.dataset.was === '1';
      t.classList.toggle('on', want);
      if (want) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    }
  };
  const cohort = (focus = false) => {
    const el = co();
    const on = cohortOn();
    if (el) el.hidden = !on;
    html.classList.toggle('ax-co-open', on);
    syncTabs(on);
    dockScroll();
    if (on && focus) el?.focus({ preventScroll: true });
  };
  const closeCohort = () => {
    if (!cohortOn()) return;
    if (opened) win.history.back();
    else {
      win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
      cohort();
    }
    opened = false;
    tabs.querySelector('.v2-tab[data-key="cohort"]')?.focus({ preventScroll: true });
  };
  win.addEventListener('hashchange', () => {
    if (win.location.hash === '#cohort') opened = true;
    cohort(true);
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !cohortOn()) return;
    if (layer.querySelector('.v2-pop:not([hidden])') || doc.querySelector('.pt-menu, .pt-pop, .pt-bs')) return; // a sheet closes first
    e.preventDefault();
    closeCohort();
  });
  // the list's own title shrinks into its bar the same way
  layer.addEventListener(
    'scroll',
    (e) => {
      if (e.target.classList?.contains('ax-co-in')) co()?.classList.toggle('ax-co-sc', e.target.scrollTop > 44);
    },
    { capture: true, passive: true },
  );
  // the face in the Cohort list's bar opens the same Me menu as the face in the page's bar
  layer.addEventListener('click', (e) => {
    if (e.target.closest('[data-me-open]')) doc.getElementById('v2-tabme')?.click();
  });

  // ---------- the Now strip ----------
  const today = root.dataset.active === 'today';
  const warnWords = () => (doc.querySelector('#v2-side .v2-nv[data-key="sessions"] .v2-n') ? 'not checked in' : '');
  const paintNow = () => {
    const slot = doc.getElementById('ax-now');
    if (!slot) return;
    if (slot.querySelector('.pt-now-out, .pt-now-drag')) return; // being put away or dragged: left alone
    const at = Date.now();
    let now = phone() && !today ? readNow(store, at) : null; // on Home the hero is the live class: no strip there
    if (now && nowHidden(keep, now, at)) now = null; // hidden with its X until this class ends
    if (!now && phone() && !today && !readNow(store, at)) ask();
    shown = now;
    const want = now ? nowStripHtml({ ...now, warn: warnWords() }) : '';
    if (slot.innerHTML !== want) slot.innerHTML = want;
    slot.hidden = !want;
    html.classList.toggle('ax-has-now', !!want);
  };
  let shown = null;
  // nothing kept in this tab yet (opened by link, a new tab): the class from the shared source, once, at most every 5 min
  const ASKED = 'aisi:v3:now-asked';
  let asking = false;
  const ask = () => {
    const shell = win.aisinShell;
    if (asking || typeof win.aisinLiveClass !== 'function' || !shell?.me) return; // the shell has not loaded: asked again when it draws
    let last = 0;
    try {
      last = Number(store?.getItem(ASKED)) || 0;
    } catch {
      /* storage blocked */
    }
    if (Date.now() - last < 5 * 60000) return;
    asking = true;
    try {
      store?.setItem(ASKED, String(Date.now()));
    } catch {
      /* storage blocked */
    }
    Promise.resolve(win.aisinLiveClass(shell))
      .then((rec) => {
        if (rec) writeNow(store, rec);
      })
      .catch(() => {})
      .finally(() => {
        asking = false;
        paintNow();
        dock();
      });
  };
  // the X, or a swipe down: hidden for this class on every page of this browser; a short fade, then gone
  const putAway = (focus) => {
    const slot = doc.getElementById('ax-now');
    const card = slot?.querySelector('.pt-now');
    if (!card || !shown) return;
    hideNow(keep, shown);
    const done = () => {
      card.classList.remove('pt-now-out', 'pt-now-drag');
      paintNow();
      dock();
      if (focus) tabs.querySelector('.v2-tab.on, .v2-tab')?.focus({ preventScroll: true }); // the X is gone: focus the tab you are in
    };
    card.style.transform = '';
    card.classList.remove('pt-now-drag');
    card.classList.add('pt-now-out');
    if (win.matchMedia('(prefers-reduced-motion: reduce)').matches) done();
    else win.setTimeout(done, 200);
  };
  // the swipe up, or the handle: the class opens in place as a sheet over the page (now.sheet.js); closing gives focus back
  const openHere = (back) => {
    if (!shown || typeof win.aisinNowSheet !== 'function') return;
    Promise.resolve(win.aisinNowSheet({ now: shown, back, doc, win })).catch(() => {});
  };
  // the click that ends a gesture must not open the class
  const swallow = (card) => {
    const stop = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    card.addEventListener('click', stop, { capture: true, once: true });
    win.setTimeout(() => card.removeEventListener('click', stop, { capture: true }), 400);
  };
  tabs.addEventListener('click', (e) => {
    const hd = e.target.closest?.('#ax-now [data-now-open]');
    if (hd) {
      e.preventDefault();
      return void openHere(hd);
    }
    const x = e.target.closest?.('[data-now-hide]');
    if (!x) return;
    e.preventDefault();
    putAway(e.detail === 0 || x.matches(':focus-visible')); // a key press moves focus on; a tap does not
  });
  // swipe the strip down to put it away (over 48 px); a shorter drag springs back; a drag never opens the class.
  // Swipe it up (over 18 px, more up than sideways) to open it in place
  let drag = null;
  tabs.addEventListener('pointerdown', (e) => {
    const card = e.target.closest?.('#ax-now .pt-now');
    if (!card || e.button > 0 || e.target.closest('[data-now-hide]')) return;
    drag = { card, y: e.clientY, x: e.clientX, dy: 0, moved: false, id: e.pointerId };
  });
  tabs.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    const dx = Math.abs(e.clientX - drag.x);
    if (!drag.moved && dy < -18 && dx < -dy) {
      const { card } = drag;
      drag = null; // up: the sheet
      try {
        card.setPointerCapture(e.pointerId); // the click that follows lands on the strip, and is swallowed there
      } catch {
        /* the pointer is gone */
      }
      swallow(card);
      return void openHere(card.querySelector('[data-now-open]') || card);
    }
    if (!drag.moved && dx > 10 && dx >= Math.abs(dy)) {
      drag = null; // sideways: not ours
      return;
    }
    if (!drag.moved && dy > 8) {
      drag.moved = true;
      drag.card.classList.add('pt-now-drag');
      try {
        drag.card.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer is gone */
      }
    }
    if (drag.moved) {
      drag.dy = Math.max(0, dy);
      drag.card.style.transform = `translateY(${drag.dy}px)`;
      drag.card.style.opacity = String(Math.max(0.3, 1 - drag.dy / 160));
    }
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.moved) return;
    d.card.style.opacity = '';
    swallow(d.card); // the click that follows a drag must not open the class
    if (e.type === 'pointerup' && d.dy > 48) putAway(false);
    else {
      d.card.classList.remove('pt-now-drag');
      d.card.style.transform = '';
    }
  };
  tabs.addEventListener('dragstart', (e) => e.target.closest?.('#ax-now') && e.preventDefault()); // a link drag would cancel the swipe
  tabs.addEventListener('pointerup', endDrag);
  tabs.addEventListener('pointercancel', endDrag);
  if (today) {
    const t = doc.getElementById('today');
    if (t) new win.MutationObserver(soon(paintNow)).observe(t, { childList: true, subtree: true }); // the view wrote the record
  }
  win.setInterval(paintNow, 60000);

  // ---------- the cohort list's end values: the sidebar's waiting counts, the same numbers ----------
  const ends = () => {
    const el = co();
    if (!el) return;
    for (const e of el.querySelectorAll('[data-end]')) {
      const n = Number(doc.querySelector(`#v2-side .v2-nv[data-key="${e.dataset.end}"] .v2-n [aria-hidden]`)?.textContent) || 0;
      const want = n ? `${n} waiting` : '';
      if (e.textContent !== want) e.textContent = want;
    }
  };

  // ---------- sheets: the handle and the swipe down ----------
  const dragged = new WeakSet();
  const escOn = (el) => () => el.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  const sheets = () => {
    if (!phone()) return;
    for (const p of layer.querySelectorAll('.v2-pop.as-sheet:not([hidden])')) {
      if (!p.querySelector(':scope > .pt-grab')) p.insertAdjacentHTML('afterbegin', GRAB);
      if (!dragged.has(p)) {
        dragged.add(p);
        dragToClose(p, { onClose: escOn(doc), win });
      }
    }
    for (const p of doc.querySelectorAll('body > .pt-menu, body > .pt-pop')) {
      if (!dragged.has(p)) {
        dragged.add(p);
        dragToClose(p, { onClose: escOn(p), win });
      }
    }
  };
  const sheetsSoon = soon(sheets);
  new win.MutationObserver(sheetsSoon).observe(layer, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  new win.MutationObserver(sheetsSoon).observe(doc.body, { childList: true });

  // ---------- the dock: glass over the page; small while the page scrolls down ----------
  tabs.classList.add('pt-dock');
  let st = { mini: false, anchor: 0 };
  const setMini = (on) => {
    if (tabs.classList.contains('pt-mini') === on) return;
    tabs.classList.add('pt-moved'); // the settle plays from the first change on, never at the first paint
    tabs.classList.toggle('pt-mini', on);
  };
  const follow = (y) => {
    st = phone() ? dockStep(st, y) : { mini: false, anchor: 0 };
    setMini(st.mini);
  };
  // the scroller in front: the Cohort list when it is open, else the page
  const scroller = () => (cohortOn() ? co()?.querySelector('.ax-co-in') : null) || content;
  let lastScroller = null;
  // scroll events already come once a frame: one read of scrollTop, one class at most, no layout read after a write
  const dockScroll = () => {
    const sc = scroller();
    if (sc !== lastScroller) st = { mini: false, anchor: sc.scrollTop }; // a new list starts with the full bar
    lastScroller = sc;
    follow(sc.scrollTop);
  };
  content.addEventListener('scroll', dockScroll, { passive: true });
  layer.addEventListener('scroll', (e) => e.target.classList?.contains('ax-co-in') && dockScroll(), { capture: true, passive: true });

  // the room the dock takes at rest, from its top to the frame's foot: the page and the Cohort list end above it. Not
  // measured while small, so the page's foot never moves while you scroll
  const dock = () => {
    if (tabs.classList.contains('pt-mini')) return;
    const room = phone() && tabs.offsetParent ? Math.max(0, root.clientHeight - tabs.offsetTop) : 0;
    const want = `${Math.round(room)}px`;
    if (root.style.getPropertyValue('--ax-dock') !== want) root.style.setProperty('--ax-dock', want);
  };
  if (win.ResizeObserver) new win.ResizeObserver(() => dock()).observe(tabs);

  // ---------- whenever the shell draws again (sign-in done, cohort changed, counts arrived) ----------
  const side = doc.getElementById('v2-side');
  const all = () => {
    html.classList.toggle('ax-phone', phone());
    cohort();
    titles();
    paintNow();
    ends();
    sheets();
    dock();
    dockScroll();
  };
  const allSoon = soon(all);
  new win.MutationObserver(allSoon).observe(layer, { childList: true });
  new win.MutationObserver(allSoon).observe(tabs, { childList: true });
  if (side) new win.MutationObserver(soon(() => (ends(), paintNow()))).observe(side, { childList: true, subtree: true });
  mq.addEventListener?.('change', allSoon);
  if (win.location.hash === '#cohort') opened = false;
  all();
  return { refresh: all };
}
