// The new Admin (v3), the phone Home's moving parts (variation A, "Lock screen", 25 Nov 2026: docs/build/PHONE-PLAN.md 9).
// today.view.js draws them (phoneHome); this file, mounted once by today.client.js, makes them move:
//   the countdown    each [data-cd] (an instant in ms) shows the time left as h:mm; checked every 15 s, written only when
//                    the minute changes (fixed width figures, so nothing moves); stopped while the tab is hidden
//   the swipe        "Swipe the card" (owner, 25 Nov 2026: mockups/m31-needs-you-gesture A), the kit's ui/swipecard.js:
//                    drag right for the card's action, its words behind the card (crimson when it takes a person out,
//                    ink otherwise); drag left for Not now; past 35 percent of the width or a flick commits, less springs back
//   Not now          sends the top card to the back, in this browser until tomorrow, with Undo
//   the action       today every card's action opens the page where the decision is made, so a swipe right opens it.
//                    An action that acts here instead (runs[key], none yet) waits: a destructive one shows Undo for 5 s
//                    and runs only when that ends; any other runs at once with a short note
//   a tap or Enter   opens the item; the menu key, Shift F10 or a long press shows every action (today.client.js)
//   the lesson       the first time the stack is seen in this browser, the top card nudges right and left once; never
//                    after a first swipe, never under reduced motion
// The stack is drawn again on every refresh; apply() puts the cards back in the order kept here.
import { showToast } from './parts/toast.js';
import { clockLeft } from './today.view.js';
import { bindSwipeCard, nudgeCard, resetCard } from '../ui/swipecard.js';

export const BACK_KEY = 'ax-today-back';
export const TAUGHT_KEY = 'ax-today-swiped';
export const UNDO_MS = 5000;
const ID = /^[\w:.-]{1,128}$/;

/** The cards sent to the back today, in the order they were sent, from a stored { day, ids }. Another day's is empty. */
export function backFor(stored, day) {
  try {
    const v = JSON.parse(stored || 'null');
    return v && v.day === day && Array.isArray(v.ids) ? v.ids.filter((x) => typeof x === 'string' && ID.test(x)) : [];
  } catch {
    return [];
  }
}

/** The stack's order: the cards never sent back in their own order, then the ones sent back, the latest last. */
export function stackOrder(ids, back) {
  const b = (back || []).filter((x) => ids.includes(x));
  return [...ids.filter((x) => !b.includes(x)), ...b];
}

/** The list after one more card goes to the back. */
export const sendBack = (back, id) => [...(back || []).filter((x) => x !== id), id];

export function mountStack(root, { win = globalThis, store = globalThis.localStorage, open = () => {}, runs = {} } = {}) {
  const doc = root.ownerDocument;
  const day = () => new Date().toISOString().slice(0, 10);
  const read = () => {
    try {
      return backFor(store?.getItem(BACK_KEY), day());
    } catch {
      return [];
    }
  };
  const write = (ids) => {
    try {
      store?.setItem(BACK_KEY, JSON.stringify({ day: day(), ids }));
    } catch {}
  };
  const still = () => win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // ---------- the countdown ----------
  const tick = () => {
    for (const el of root.querySelectorAll('[data-cd]')) {
      const at = Number(el.dataset.cd);
      if (!Number.isFinite(at)) continue;
      const want = clockLeft(at - Date.now()) || '0:00';
      if (el.textContent !== want) el.textContent = want;
    }
  };
  let timer = 0;
  const run = () => {
    win.clearInterval(timer);
    timer = 0;
    if (doc.visibilityState === 'hidden') return;
    tick();
    timer = win.setInterval(tick, 15000);
  };
  doc.addEventListener('visibilitychange', run);

  // ---------- the stack ----------
  const first = new WeakMap(); // each drawn stack (it is drawn again on every refresh) -> its cards in the model's order
  const apply = () => {
    tick();
    const ol = root.querySelector('[data-stack]');
    if (!ol) return;
    if (!first.has(ol)) first.set(ol, [...ol.children]); // the order as drawn, so Undo can put it back
    const cards = first.get(ol);
    const byId = new Map(cards.map((li) => [li.dataset.id, li]));
    const shown = stackOrder(cards.filter((li) => !li.hidden).map((li) => li.dataset.id), read());
    for (const id of shown) ol.append(byId.get(id));
    for (const li of cards) if (li.hidden) ol.append(li); // put away (Done): at the end, out of the stack's depth
    shown.forEach((id, i) => {
      const li = byId.get(id);
      li.classList.remove('gone');
      resetCard(li);
      li.inert = i > 0; // only the top card takes a tap or a key; the ones behind only peek
    });
    const ct = root.querySelector('.td-stw .td-ct');
    if (ct) ct.textContent = String(shown.length);
    watch();
  };

  const later = (li) => {
    const id = li?.dataset.id;
    if (!id) return;
    const before = read();
    write(sendBack(before, id));
    li.classList.add('gone');
    win.setTimeout(apply, still() ? 0 : 220);
    showToast('Moved to the back', {
      undo: () => {
        write(before);
        apply();
      },
    });
  };

  // the card's own action. An action that acts here is named by data-run and found in runs; when it is destructive
  // nothing is final until the toast ends. Every card today opens its decision page instead.
  const runOf = (li) => {
    const k = li?.dataset.run;
    return k && Object.hasOwn(runs, k) && typeof runs[k] === 'function' ? runs[k] : null;
  };
  const act = (li) => {
    const run = runOf(li);
    if (!run) {
      resetCard(li);
      return open(li);
    }
    const label = li.dataset.act || 'Done';
    li.classList.add('gone');
    win.setTimeout(() => {
      li.hidden = true;
      apply();
    }, still() ? 0 : 220);
    if (!('danger' in li.dataset)) {
      run(li);
      return showToast(label);
    }
    showToast(label, {
      ms: UNDO_MS,
      undo: () => {
        li.hidden = false;
        resetCard(li);
        apply();
      },
      onEnd: () => run(li),
    });
  };

  // ---------- the swipe ----------
  const taught = () => {
    try {
      return !!store?.getItem(TAUGHT_KEY);
    } catch {
      return true;
    }
  };
  const teach = () => {
    try {
      store?.setItem(TAUGHT_KEY, '1');
    } catch {}
  };
  // the words behind the card are the list's (its ::before and ::after, today.css), so the card itself never changes
  const reveal = (li, dx) => {
    const ol = li.parentElement;
    if (!ol) return;
    if (!dx) {
      delete ol.dataset.swr;
      ol.style.removeProperty('--td-swp');
      ol.classList.remove('td-swr-past');
      return;
    }
    ol.dataset.swr = dx > 0 ? 'r' : 'l';
    ol.dataset.act = li.dataset.act || '';
    ol.classList.toggle('td-swr-danger', 'danger' in li.dataset);
    ol.classList.toggle('td-swr-past', li.classList.contains('swc-past'));
    ol.style.setProperty('--td-swp', String(Math.min(1, Math.abs(dx) / 40)));
  };
  bindSwipeCard(root, '.td-stk > .td-sc', {
    win,
    can: (li, dir) => (dir === 'left' ? 'later' in li.dataset : !!li.dataset.href || !!runOf(li)),
    onMove: reveal,
    onCommit: (li, dir) => {
      teach();
      reveal(li, 0);
      if (dir === 'left') later(li);
      else act(li);
    },
  });

  // a tap opens the item (the click that ends a drag never gets here); Enter too
  root.addEventListener('click', (e) => {
    const li = e.target.closest('.td-stk > .td-sc');
    if (li && root.contains(li) && !li.inert) open(li);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches?.('.td-stk > .td-sc')) return;
    e.preventDefault();
    open(e.target);
  });

  // the lesson: once, when the stack is first in view on a phone
  const lesson = () => {
    if (taught() || still() || !win.matchMedia?.('(max-width: 760px)').matches) return;
    const li = root.querySelector('.td-stk > .td-sc:not([hidden])');
    if (!li) return;
    teach();
    win.setTimeout(() => {
      if (li.isConnected && !li.classList.contains('swc-drag')) nudgeCard(li, { win, onMove: reveal });
    }, 700);
  };
  let watching = false;
  const watch = () => {
    if (watching || taught()) return;
    const ol = root.querySelector('[data-stack]');
    if (!ol) return;
    watching = true;
    if (typeof win.IntersectionObserver !== 'function') return lesson();
    const io = new win.IntersectionObserver((es) => {
      if (!es.some((x) => x.isIntersecting)) return;
      io.disconnect();
      lesson();
    }, { threshold: 0.6 });
    io.observe(ol);
  };

  run();
  return { apply, later, act, tick, watch };
}
