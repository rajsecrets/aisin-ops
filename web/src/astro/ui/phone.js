// Shared part: the phone shell's own pieces (owner chose shell C, 25 Nov 2026: docs/build/PHONE-PLAN.md section 8).
//   PHONE_MAX            the one width: a frame this wide or less is a phone (the shell's own line, admin-v2/shell.js)
//   tabBarHtml(...)      the bottom tab bar: four tabs, an icon over a 12 px word, a crimson number for waiting work
//   nowStripHtml(now)    the Now strip, like the mini player in Music: a ring, what is live, until when; one tap opens it;
//                        an X hides it until the next class (hideNow / nowHidden, in this browser); its handle (or
//                        a swipe up) opens it in place as a sheet: who is here and Check in (PHONE-PLAN.md section 14)
//   writeNow / readNow   the live class kept for this tab (Today draws it; every other page reads it, nothing is fetched)
//   dockStep(state, y)   the floating glass dock (owner chose variation B, 25 Nov 2026): scrolling down shrinks the tab
//                        bar to its icons with the Now strip beside it; scrolling up or the top brings the full bar back
// No imports, so the Admin frame can load it as /ui/phone.js. Every value is escaped here.

export const PHONE_MAX = 760;
export const PHONE_MEDIA = `(max-width: ${PHONE_MAX}px)`;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// only a path of this site may be a link here (never //host, a scheme or javascript:)
export const ownHref = (h) => (/^\/(?![/\\])[^\s"'<>]*$/.test(String(h || '')) || /^#[\w-]*$/.test(String(h || '')) || /^\?[^\s"'<>]*$/.test(String(h || '')) ? String(h) : '');

// the four tab drawings, line and filled (filled only for the tab you are in), on a 24 grid
const TAB_ICON = {
  today: [
    '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
    '<circle cx="12" cy="12" r="4.6" fill="currentColor"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  ],
  cohort: [
    '<circle cx="9" cy="8.5" r="3.25"/><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M15.5 5.6a3.1 3.1 0 0 1 0 5.8M17 14.7c2 .6 3.3 2.3 3.5 4.8"/>',
    '<circle cx="9" cy="8.5" r="3.6" fill="currentColor"/><path d="M2.9 19.4c.6-3.6 3.1-5.6 6.1-5.6s5.5 2 6.1 5.6a.9.9 0 0 1-.9 1.1H3.8a.9.9 0 0 1-.9-1.1z" fill="currentColor"/><path d="M15.5 5.6a3.1 3.1 0 0 1 0 5.8M17 14.7c2 .6 3.3 2.3 3.5 4.8"/>',
  ],
  calendar: [
    '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8.5 3v4M15.5 3v4"/>',
    '<path d="M6.5 5h11a3 3 0 0 1 3 3v2h-17V8a3 3 0 0 1 3-3z" fill="currentColor"/><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8.5 3v4M15.5 3v4"/>',
  ],
  inbox: [
    '<path d="M4 13.5 6.2 5.5h11.6L20 13.5v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M4 13.5h4.5a3.5 3.5 0 0 0 7 0H20"/>',
    '<path d="M4 13.5 6.2 5.5h11.6L20 13.5v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z" fill="currentColor"/><path d="M4 13.5h4.5a3.5 3.5 0 0 0 7 0H20" stroke="#fff"/>',
  ],
};
export const tabIcon = (key, on = false) =>
  `<svg class="pt-pt-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${(TAB_ICON[key] || ['', ''])[on ? 1 : 0]}</svg>`;

/** The waiting number on a tab: only work that waits (urgent, more than 0); a word for a screen reader. */
export function tabBadgeHtml(b) {
  if (!b || !b.urgent || !Number.isFinite(b.n) || b.n <= 0) return '';
  const n = b.n > 99 ? '99+' : String(Math.round(b.n));
  return `<span class="v2-tdot pt-pt-n" aria-hidden="true">${esc(n)}</span><span class="vh">, ${esc(b.n)} waiting</span>`;
}

/**
 * The bottom tab bar. tabs: [{ key, label, href, badge }] (at most five; the shell passes four). current: the key of the
 * tab you are in, or ''. The list is plain links (a tab is a place); the one you are in is aria-current="page".
 * Each tab carries class v2-tab and data-key so the shell can patch its badge in place.
 */
export function tabBarHtml({ tabs = [], current = '' } = {}) {
  const items = tabs.slice(0, 5).map((t) => {
    const on = t.key === current;
    const href = ownHref(t.href) || '#';
    return `<li><a class="v2-tab pt-pt-tab${on ? ' on' : ''}" href="${esc(href)}" data-key="${esc(t.key)}"${on ? ' aria-current="page"' : ''}>${tabIcon(t.key, on)}<span class="pt-pt-l">${esc(t.label)}</span>${tabBadgeHtml(t.badge)}</a></li>`;
  });
  return `<ul class="pt-pt">${items.join('')}</ul>`;
}

/** The ring of the Now strip: how much of the class has gone (0 to 1), crimson on a light track. */
export function nowRing(frac) {
  const p = Math.max(0, Math.min(1, Number(frac) || 0));
  const C = 2 * Math.PI * 15;
  return `<svg class="pt-now-ring" viewBox="0 0 36 36" aria-hidden="true" focusable="false"><circle cx="18" cy="18" r="15" class="pt-now-trk"/><circle cx="18" cy="18" r="15" class="pt-now-arc" stroke-dasharray="${(C * p).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 18 18)"/></svg>`;
}

export const NOW_OPEN_LABEL = 'Check in here: who is here';

const X_ICON = '<svg class="pt-now-xi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7 7 17"/></svg>';
export const NOW_HIDE_LABEL = 'Hide until the next class';

/**
 * The Now strip. now: { title, until, warn, href, frac } (title "Group D, in class"; until "10:00 pm"; warn "not checked
 * in", the crimson words, optional). '' when nothing is live. The card is one link that opens the class, and at its end
 * a close button (an X, 44 px, data-now-hide) that hides the strip until the next class (owner, 25 Nov 2026). The
 * handle on its top edge (a 44 px button, data-now-open) opens the class in place as a sheet (PHONE-PLAN.md section 14).
 */
export function nowStripHtml(now) {
  if (!now || !now.title) return '';
  const href = ownHref(now.href);
  // the small pill (scrolling down) has room for one thing: the crimson words when there are some, as "Not checked in"
  const warn = String(now.warn || '');
  const short = warn ? `<span class="pt-now-wm" aria-hidden="true"><em>${esc(warn.charAt(0).toUpperCase() + warn.slice(1))}</em></span>` : '';
  const line = `<span class="pt-now-u${warn ? ' pt-now-hw' : ''}">${now.until ? `Until ${esc(now.until)}` : 'Live now'}${warn ? `<span class="pt-now-w">, <em>${esc(warn)}</em></span>` : ''}</span>${short}`;
  const inner = `${nowRing(now.frac)}<span class="pt-now-tx"><span class="pt-now-t">${esc(now.title)}</span><span class="pt-now-s">${line}</span></span>`;
  const label = `${now.title}, ${now.until ? `until ${now.until}` : 'live now'}${now.warn ? `, ${now.warn}` : ''}`;
  const go = href
    ? `<a class="pt-now-go" href="${esc(href)}" aria-label="${esc(label)}">${inner}</a>`
    : `<span class="pt-now-go" role="status" aria-label="${esc(label)}">${inner}</span>`;
  const hd = `<button type="button" class="pt-now-hd" data-now-open aria-label="${NOW_OPEN_LABEL}"><i aria-hidden="true"></i></button>`;
  return `<div class="pt-now">${go}${hd}<button type="button" class="pt-now-x" data-now-hide aria-label="${NOW_HIDE_LABEL}">${X_ICON}</button></div>`;
}

export const NOW_KEY = 'aisi:v3:now';
const HOUR = 3600000;

/**
 * Minutes after midnight for "10:00 pm", "9:30 am", "12:00 pm"; NaN when it is not a time.
 */
export function minutesOf(text) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(am|pm)\s*$/i.exec(String(text || ''));
  if (!m) return NaN;
  const h = Number(m[1]) % 12;
  return (h + (m[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(m[2]);
}

/**
 * The live class as kept for this tab: { title, until, warn?, href, start?, end }. end is when it stops showing (ms).
 * From what Today drew: the group, "until 10:00 pm" and when it started ("Started 1 hour 40 min ago"); the end is the
 * time the class ends today, never more than four hours from now.
 */
export function nowRecord({ group, until, href, startedMin = NaN, at }) {
  if (!group || !Number.isFinite(at)) return null;
  const d = new Date(at);
  const nowMin = d.getHours() * 60 + d.getMinutes();
  let left = minutesOf(until) - nowMin;
  if (Number.isFinite(left) && left < 0) left += 24 * 60;
  const leftMs = Number.isFinite(left) && left > 0 ? Math.min(left * 60000, 4 * HOUR) : 2 * HOUR;
  const end = at + leftMs;
  const start = Number.isFinite(startedMin) ? at - startedMin * 60000 : null;
  return { title: `${group}, in class`, until: String(until || ''), href: ownHref(href), start, end };
}

/** "Started 1 hour 40 min ago" -> 100; "Started 25 min ago" -> 25; NaN otherwise. */
export function startedMinutes(text) {
  const m = /Started\s+(?:(\d+)\s*h(?:ours?)?\s*)?(?:(\d+)\s*min)?\s*ago/i.exec(String(text || ''));
  if (!m || (!m[1] && !m[2])) return NaN;
  return Number(m[1] || 0) * 60 + Number(m[2] || 0);
}

/** Keeps the record (or forgets it with null). Never throws. */
export function writeNow(store, rec) {
  try {
    if (!rec) store?.removeItem(NOW_KEY);
    else store?.setItem(NOW_KEY, JSON.stringify(rec));
  } catch {
    /* private mode: the strip shows only on Today */
  }
}

/** The record still live at `at`, with its ring filled to how much has gone; null when none or ended. */
export function readNow(store, at) {
  let r = null;
  try {
    r = JSON.parse(store?.getItem(NOW_KEY) || 'null');
  } catch {
    return null;
  }
  if (!r || typeof r.title !== 'string' || !Number.isFinite(r.end) || !(at < r.end)) return null;
  const start = Number.isFinite(r.start) ? r.start : null;
  const frac = start && r.end > start ? (at - start) / (r.end - start) : 0.5;
  const title = r.title.slice(0, 80);
  const until = String(r.until || '').slice(0, 12);
  return { title, until, href: ownHref(r.href), frac, end: r.end, id: nowId(title, until, r.end) };
}

/** One class's name for the Hide button: the title, until when and the day it ends (the same class on another day is
 * another class). */
export function nowId(title, until, end) {
  const d = new Date(end);
  return `${title}|${until}|${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export const NOW_HIDE_KEY = 'aisi:v3:now-hidden';
/** Hides the strip for this class (now from readNow) in this browser until it ends. Never throws. */
export function hideNow(store, now) {
  if (!now?.id) return;
  try {
    store?.setItem(NOW_HIDE_KEY, JSON.stringify({ id: now.id, end: now.end }));
  } catch {
    /* storage blocked: hidden for this page only */
  }
}
/** True when this class was hidden and has not ended yet. */
export function nowHidden(store, now, at) {
  if (!now?.id) return false;
  try {
    const h = JSON.parse(store?.getItem(NOW_HIDE_KEY) || 'null');
    if (h && Number.isFinite(h.end) && !(at < h.end)) store.removeItem(NOW_HIDE_KEY); // that class is over
    return !!h && h.id === now.id && at < h.end;
  } catch {
    return false;
  }
}

/**
 * The dock's state after the scroller moved to y (px from its top). state: { mini, anchor } (start { mini: false,
 * anchor: 0 }). anchor is the furthest point in the direction you are going: 12 px the other way turns it. Down past
 * 48 px shrinks the bar to its icons; up 12 px, or the top 8 px, brings it back. Pure, so it is tested without a page.
 */
export const DOCK_TURN = 12;
export function dockStep(state, y) {
  const at = Number(y) || 0;
  const st = state && Number.isFinite(state.anchor) ? state : { mini: false, anchor: at }; // a fresh start is the full bar
  if (at <= 8) return st.mini || st.anchor !== at ? { mini: false, anchor: at } : st;
  if (st.mini) {
    if (at > st.anchor) return { mini: true, anchor: at };
    return st.anchor - at > DOCK_TURN ? { mini: false, anchor: at } : st;
  }
  if (at < st.anchor) return { mini: false, anchor: at };
  return at - st.anchor > DOCK_TURN && at > 48 ? { mini: true, anchor: at } : st;
}
