// Keep the keyboard's place when a screen redraws itself (WCAG 2.4.3), and one polite live region per screen that
// exists before its first message (4.1.3). Shared by the People, Sessions, admin Feedback and Settings screens.
// No imports, no framework.
//
//   const key = focusKey(scope)          a selector for the focused control (id, data-key, or its data-* actions)
//   scope.innerHTML = ...                the redraw
//   refocus(scope, key, ['#fallback'])   focus the same control again, or the first fallback that can take focus
//
//   const box = keepFocus(scope, () => (scope.innerHTML = html), fallbacks)   both steps around one redraw
//   const live = liveRegion('pp-say')    a role=status region on <body>, made once, before any message

// The attributes that say which control it is (the value too: data-tab="facilitators"). data-week is left out on
// purpose: the week arrows carry data-key="prev" / "next", because their numbers change on every step.
const KEY_ATTRS = ['data-tab', 'data-filter', 'data-track', 'data-view', 'data-layout', 'data-more', 'data-retry', 'data-person', 'data-session', 'data-pick', 'data-pick-all', 'data-act', 'data-group', 'data-set', 'data-value', 'data-min', 'data-show', 'data-hide', 'data-approve', 'data-preview', 'data-skip', 'data-copy', 'data-move', 'data-checkin', 'data-remind', 'data-correct', 'data-older', 'data-close', 'data-cancel'];

const cssEsc = (v) => (globalThis.CSS?.escape ? globalThis.CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'));

/** A selector that finds the focused control again after a redraw, or null when focus is not inside scope. */
export function focusKey(scope, doc = globalThis.document) {
  const a = doc?.activeElement;
  if (!a || a === doc.body || !scope?.contains(a)) return null;
  const tag = a.tagName.toLowerCase();
  if (a.id) return `#${cssEsc(a.id)}`;
  if (a.dataset?.key) return `${tag}[data-key="${cssEsc(a.dataset.key)}"]`;
  const parts = KEY_ATTRS.filter((k) => a.hasAttribute(k)).map((k) => `[${k}="${cssEsc(a.getAttribute(k))}"]`);
  if (a.hasAttribute('data-week') && !parts.length) parts.push(`[data-week="${cssEsc(a.getAttribute('data-week'))}"]`);
  return parts.length ? tag + parts.join('') : null;
}

const usable = (el) => el && !el.disabled && !el.hidden && el.getAttribute('aria-hidden') !== 'true' && (el.getClientRects?.().length ?? 1) > 0;

/** Focus the control the key names, else the first usable fallback. Leaves focus alone when it is already inside
 *  scope (someone moved on while the data loaded). Returns the element focused, or null. */
export function refocus(scope, key, fallbacks = [], doc = globalThis.document) {
  if (!scope || (!key && !fallbacks.length)) return null;
  const a = doc?.activeElement;
  if (a && a !== doc.body && scope.contains(a) && a.isConnected) return null;
  for (const sel of [key, ...fallbacks]) {
    if (!sel) continue;
    let el = null;
    try {
      el = typeof sel === 'string' ? scope.querySelector(sel) : sel;
    } catch {
      el = null;
    }
    if (!usable(el)) continue;
    if (!el.matches('a[href],button,input,select,textarea,summary,[tabindex]')) el.setAttribute('tabindex', '-1');
    el.focus();
    return el;
  }
  return null;
}

/** One redraw with the focus kept. */
export function keepFocus(scope, redraw, fallbacks = [], doc = globalThis.document) {
  const key = focusKey(scope, doc);
  redraw();
  return key || fallbacks.length ? refocus(scope, key, key ? fallbacks : [], doc) : null;
}

/** A polite status region on <body>, made once (the first message in a brand new region is often not read). */
export function liveRegion(cls, doc = globalThis.document) {
  let live = doc.querySelector(`body > .${cls}`);
  if (!live) {
    live = doc.createElement('p');
    live.className = cls;
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    doc.body.append(live);
  }
  return live;
}

/** Say a line in the region. The same words twice are still read (cleared first). */
export function announce(cls, text, doc = globalThis.document) {
  const live = liveRegion(cls, doc);
  if (live.textContent === text) live.textContent = '';
  setTimeout(() => (live.textContent = text), 30);
  return live;
}
