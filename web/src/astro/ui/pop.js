// The shared parts of Admin v3 (docs/build/ADMIN-V3-BUILD-PLAN.md, step D1): the one place a small floating layer is
// put next to what opened it. Used by the right-click menu (ctx.js), the date picker (datepick.js) and the people
// picker (people.js). One floating layer at a time: opening one closes the others.

/** Where a layer of size w by h goes: under the anchor, right edges lined up, kept inside the window; above it when it would fall off the bottom. */
export function placeNear(anchor, w, h, view, gap = 6) {
  const pad = 8;
  let left = anchor.right - w;
  let top = anchor.bottom + gap;
  if (top + h > view.h - pad) top = Math.max(pad, anchor.top - h - gap);
  left = Math.max(pad, Math.min(left, view.w - w - pad));
  return { left: Math.round(left), top: Math.round(top) };
}

/** Where a layer opened at a point (a right click) goes, kept inside the window. */
export function placeAt(x, y, w, h, view) {
  const pad = 8;
  return { left: Math.round(Math.max(pad, Math.min(x, view.w - w - pad))), top: Math.round(Math.max(pad, Math.min(y, view.h - h - pad))) };
}

const OPEN = new Set();

/** Closes every floating layer but keep (the one being opened). The closers never clear state the caller just set. */
export function closeLayers(keep) {
  for (const close of [...OPEN]) if (close !== keep) close();
}

/** Registers a layer's close function; returns the function that unregisters it. */
export function trackLayer(close) {
  OPEN.add(close);
  return () => OPEN.delete(close);
}

/** Puts el (already in the page) at a position from placeNear or placeAt. CSSOM, so no inline style attribute is written into HTML. */
export function moveTo(el, pos) {
  // the layer fixes itself, so it works on a page that did not load parts.css (it used to scroll away and close)
  el.style.position = 'fixed';
  if (!el.style.zIndex) el.style.zIndex = '90';
  el.style.left = `${pos.left}px`;
  el.style.top = `${pos.top}px`;
  // inside a transformed parent (a sheet sliding in) fixed is counted from that parent: correct by what was measured
  const r = el.getBoundingClientRect?.();
  if (r && (Math.abs(r.left - pos.left) > 1 || Math.abs(r.top - pos.top) > 1) && r.width) {
    el.style.left = `${pos.left - (r.left - pos.left)}px`;
    el.style.top = `${pos.top - (r.top - pos.top)}px`;
  }
}

export const viewOf = (win = globalThis) => ({ w: win.innerWidth || 1024, h: win.innerHeight || 768 });
