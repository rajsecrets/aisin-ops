// Shared part: swipe the card (owner chose it 25 Nov 2026 for the phone Home's Needs you stack, mockups/m31-needs-you-gesture
// variation A). The whole card is the control, like Mail:
//   drag right     the card's own action ("Remove from Group C"); drag left: Not now
//   let go         past SWIPE_SHARE of the card's width, or a fast flick, commits; anything less springs back
//   up and down    stays the page's scroll: the card carries touch-action: pan-y, every listener is passive, and the drag
//                  only takes the pointer once the move is clearly sideways (LOCK_PX, more sideways than up or down)
//   a tap          is the browser's own click (the page opens the item); the click that ends a drag is swallowed
//   a long press   is left to the menu (ui/ctx.js bindMenu): a finger held still for HOLD_MS ends the drag before it starts
// Mouse and touch both drag (pointer events). The card follows by --swc-dx (px) and says how far by --swc-p (0 to 1 of the
// commit line), a slight tilt by --swc-r, and data-swc="r" or "l"; .swc-past is on once a release would commit. The page draws the label behind.
// Nothing here is reachable by the swipe alone: the page must put every action in the card's menu too.
//
//   bindSwipeCard(list, '.card', { onCommit: (card, dir) => ..., can: (card, dir) => true, onMove: (card, dx, p) => ... })

export const SWIPE_SHARE = 0.35; // of the card's width
export const FLICK_SPEED = 0.6; // px per ms
export const FLICK_MIN = 50; // px: a flick still has to travel this far
export const LOCK_PX = 8;
export const HOLD_MS = 500;
export const RESIST = 0.15; // a direction with nothing behind it moves this much of the finger, and never commits

/** Which way a move is going: '' (not yet clear), 'x' (sideways, the card's) or 'y' (up or down, the page's scroll). */
export function axisOf(dx, dy, slop = LOCK_PX) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax > slop && ax > ay) return 'x';
  if (ay > slop) return 'y';
  return '';
}

/** Where a drag ends: 'right', 'left' or '' (spring back). dx: px moved; vx: px per ms at the end; w: the card's width. */
export function swipeOutcome(dx, vx, w, { share = SWIPE_SHARE, speed = FLICK_SPEED, min = FLICK_MIN } = {}) {
  const line = (Number(w) > 0 ? Number(w) : 320) * share;
  if (dx >= line || (dx >= min && vx >= speed)) return 'right';
  if (-dx >= line || (-dx >= min && -vx >= speed)) return 'left';
  return '';
}

/**
 * The gesture without the page: feed it down, move and up (x, y, ms) and it says what happened. Pure, so it is tested in
 * Node. start() fires when the drag locks sideways, move(dx) on every sideways move, end(dx, vx) on release after a drag,
 * tap() on a release that never moved, and nothing at all once the move went up or down or the finger was held.
 */
export function makeSwipe({ start, move, end, tap, slop = LOCK_PX, holdMs = HOLD_MS } = {}) {
  let s = null;
  return {
    down(x, y, t) {
      s = { x, y, t0: t, lx: x, lt: t, vx: 0, dx: 0, lock: '' };
    },
    /** Returns the lock: 'x' while dragging (the page may take the pointer), 'y' once it is the page's scroll. */
    move(x, y, t) {
      if (!s) return '';
      const dx = x - s.x;
      const dy = y - s.y;
      if (!s.lock) {
        if (t - s.t0 >= holdMs && Math.hypot(dx, dy) <= slop) {
          s = null; // a long press: the menu's
          return '';
        }
        s.lock = axisOf(dx, dy, slop);
        if (!s.lock) return '';
        if (s.lock === 'y') {
          s = null;
          return 'y';
        }
        start?.();
      }
      const dt = Math.max(1, t - s.lt);
      s.vx = (x - s.lx) / dt;
      s.lx = x;
      s.lt = t;
      s.dx = dx;
      move?.(dx);
      return 'x';
    },
    up(x, y, t, cancel = false) {
      if (!s) return '';
      const cur = s;
      s = null;
      if (cur.lock === 'x') {
        // a finger that stopped before lifting is not a flick
        const vx = t - cur.lt > 80 ? 0 : cur.vx;
        end?.(cancel ? 0 : cur.dx, cancel ? 0 : vx);
        return 'drag';
      }
      if (!cancel && t - cur.t0 < holdMs && Math.hypot(x - cur.x, y - cur.y) <= slop) {
        tap?.();
        return 'tap';
      }
      return '';
    },
    get dragging() {
      return s?.lock === 'x';
    },
  };
}

const still = (win) => !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function paint(card, dx, w, share) {
  const line = w * share;
  const p = Math.min(1, Math.abs(dx) / Math.max(1, line));
  card.style.setProperty('--swc-dx', `${dx}px`);
  card.style.setProperty('--swc-p', p.toFixed(3));
  card.style.setProperty('--swc-r', `${(dx / 60).toFixed(2)}deg`); // a slight tilt, as a card held at one edge
  if (dx > 0) card.dataset.swc = 'r';
  else if (dx < 0) card.dataset.swc = 'l';
  else delete card.dataset.swc;
  card.classList.toggle('swc-past', Math.abs(dx) >= line);
  return p;
}

function clear(card) {
  card.classList.remove('swc-drag', 'swc-past');
  card.style.removeProperty('--swc-dx');
  card.style.removeProperty('--swc-p');
  card.style.removeProperty('--swc-r');
  delete card.dataset.swc;
}

/**
 * Binds the swipe on every card matching selector inside root (delegated, so a list drawn again keeps working).
 *   onCommit(card, 'right' | 'left')   after a release past the line; the card is left where it was let go, with
 *                                      .swc-out and data-swc, so the page can fly it off (or fade it under reduced motion)
 *   can(card, dir)                     false: that way moves only a little and never commits (nothing behind it)
 *   onMove(card, dx, p)                every frame of the drag, and once with 0 when it springs back
 * Returns a function that removes the listeners.
 */
export function bindSwipeCard(root, selector, { onCommit, can = () => true, onMove, share = SWIPE_SHARE, doc = root.ownerDocument, win = doc?.defaultView || globalThis } = {}) {
  let g = null; // { card, id, w, m, swiped }
  let swallow = null; // the card whose next click ends a drag
  const begin = (e) => {
    swallow = null; // a new press: the click that ended the last drag has come and gone
    if (e.button !== 0 || g) return;
    const card = e.target.closest?.(selector);
    if (!card || !root.contains(card) || card.inert || e.target.closest('a, button, input, select, textarea')) return;
    const w = card.getBoundingClientRect().width || 320;
    let frame = 0;
    let want = 0;
    const draw = () => {
      frame = 0;
      const dir = want > 0 ? 'right' : 'left';
      const dx = want && !can(card, dir) ? want * RESIST : want;
      g.shown = dx;
      const p = paint(card, dx, w, share);
      onMove?.(card, dx, p);
    };
    const m = makeSwipe({
      start: () => {
        card.classList.add('swc-drag');
        try {
          card.setPointerCapture(e.pointerId);
        } catch {}
      },
      move: (dx) => {
        want = dx;
        if (!frame) frame = win.requestAnimationFrame ? win.requestAnimationFrame(draw) : (draw(), 0);
      },
      end: (dx, vx) => {
        if (frame) win.cancelAnimationFrame?.(frame);
        frame = 0;
        swallow = card;
        win.setTimeout(() => {
          if (swallow === card) swallow = null;
        }, 400);
        let dir = swipeOutcome(dx, vx, w, { share });
        if (dir && !can(card, dir)) dir = '';
        card.classList.remove('swc-drag');
        if (dir) {
          card.classList.add('swc-out');
          card.dataset.swc = dir === 'right' ? 'r' : 'l';
          onCommit?.(card, dir);
          return;
        }
        clear(card); // springs back by the page's transition
        onMove?.(card, 0, 0);
      },
    });
    m.down(e.clientX, e.clientY, e.timeStamp);
    g = { card, id: e.pointerId, m, shown: 0 };
  };
  const moving = (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (g.m.move(e.clientX, e.clientY, e.timeStamp) === 'y') g = null; // the page's scroll: let go at once
  };
  const ending = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const cur = g;
    g = null;
    cur.m.up(e.clientX, e.clientY, e.timeStamp, e.type === 'pointercancel');
  };
  const click = (e) => {
    if (!swallow) return;
    const card = e.target.closest?.(selector);
    if (card !== swallow) return;
    swallow = null;
    e.preventDefault();
    e.stopPropagation();
  };
  // a text selection must not start under a mouse drag (the card's own CSS sets user-select: none as well)
  const noSelect = (e) => {
    if (g && g.m.dragging) e.preventDefault();
  };
  const mark = () => {
    for (const c of root.querySelectorAll(selector)) if (!c.style.touchAction) c.style.touchAction = 'pan-y';
  };
  mark();
  const mo = typeof win.MutationObserver === 'function' ? new win.MutationObserver(mark) : null;
  mo?.observe(root, { childList: true, subtree: true });
  const passive = { passive: true };
  root.addEventListener('pointerdown', begin, passive);
  root.addEventListener('pointermove', moving, passive);
  root.addEventListener('pointerup', ending, passive);
  root.addEventListener('pointercancel', ending, passive);
  root.addEventListener('click', click, true);
  doc.addEventListener('selectstart', noSelect);
  return () => {
    mo?.disconnect();
    root.removeEventListener('pointerdown', begin, passive);
    root.removeEventListener('pointermove', moving, passive);
    root.removeEventListener('pointerup', ending, passive);
    root.removeEventListener('pointercancel', ending, passive);
    root.removeEventListener('click', click, true);
    doc.removeEventListener('selectstart', noSelect);
  };
}

/** Puts a card back after a commit the page did not follow through (Undo, or a card drawn again). */
export const resetCard = (card) => {
  card.classList.remove('swc-out');
  clear(card);
};

/**
 * The first-time lesson: the card slides a little right, then left, then home, so the colours behind it peek out once.
 * Nothing under reduced motion. Returns false when it did not run.
 */
export function nudgeCard(card, { px = 44, step = 420, win = card?.ownerDocument?.defaultView || globalThis, onMove } = {}) {
  if (!card || still(win)) return false;
  const w = card.getBoundingClientRect().width || 320;
  const at = (dx) => {
    paint(card, dx, w, SWIPE_SHARE);
    card.classList.remove('swc-past');
    onMove?.(card, dx, Math.min(1, Math.abs(dx) / (w * SWIPE_SHARE)));
  };
  card.classList.add('swc-nudge');
  at(px);
  win.setTimeout(() => at(-px), step);
  win.setTimeout(() => {
    clear(card);
    card.classList.remove('swc-nudge');
    onMove?.(card, 0, 0);
  }, step * 2);
  return true;
}
