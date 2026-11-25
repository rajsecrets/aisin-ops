// AISIN Docs views, shared helpers: the DOM builder h(), the fixed artwork, the buttons and parts every screen uses.
// Every piece of user text (titles, names, previews, comments) goes in through textContent (h() below), never
// innerHTML (security review E3); the only innerHTML is the fixed icon artwork.
// The screens are in docs.view.list.js, docs.view.doc.js, docs.view.panel.js and docs.view.sheet.js; docs.view.js re-exports all.

import { labelFor, normOption } from '../ui/select.js';

// ---------- a tiny DOM builder ----------

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

// ---------- fixed artwork (kit icons, 24 x 24; the Docs app glyph) ----------

const P = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M14 5h-4M14 19h-4M14 5l-4 14"/>',
  head: '<path d="M6 5v14M18 5v14M6 12h12"/>',
  list: '<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.5" cy="7" r=".9"/><circle cx="4.5" cy="12" r=".9"/><circle cx="4.5" cy="17" r=".9"/>',
  numbered: '<path d="M10 7h10M10 12h10M10 17h10"/><path d="M4 5.5l1.5-1v4M3.8 13.5c0-1 .7-1.5 1.4-1.5s1.3.5 1.3 1.2c0 1-2.7 2-2.7 2.8h2.8"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  comment: '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5M12 8v4l3 2"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  offline: '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 4-2.3M19 12.5a10 10 0 0 0-3-2M2 9a14 14 0 0 1 4.5-2.8M22 9a14 14 0 0 0-9.5-3.9"/><circle cx="12" cy="20" r=".6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  chev: '<path d="m7 10 5 5 5-5"/>',
};
const DOCS_GLYPH =
  '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M19 10h19l10 10v32a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3z" fill="var(--g1)"/><path d="M38 10v8a2 2 0 0 0 2 2h8z" fill="var(--g2)" opacity=".35"/><text x="21.5" y="38" font-family="Libre Baskerville, Georgia, serif" font-size="17" fill="var(--g2)">Aa</text><rect x="22" y="43" width="20" height="2.2" rx="1.1" fill="var(--g2)" opacity=".45"/><rect x="22" y="48" width="13" height="2.2" rx="1.1" fill="var(--g2)" opacity=".45"/></svg>';

export function icon(name) {
  const s = document.createElement('span');
  s.className = 'ic';
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`; // fixed artwork only
  return s;
}
export function appIcon(size = '') {
  const s = h('span', { class: `appicon docs ${size}`.trim(), 'aria-hidden': 'true' });
  s.innerHTML = DOCS_GLYPH; // fixed artwork only
  return s;
}
/** The kit menu (ui/select.js) built with h(): a quiet button with the value and a chevron, and a hidden input with the
 * name for the form. Never the browser's own list (owner, 25 Nov 2026). The value is the first option unless given. */
export function menuPick({ id, name, cls = '', options = [], value = '', label = '' }) {
  const list = options.map(normOption);
  const v = list.some((o) => o.value === String(value ?? '')) ? String(value) : list[0]?.value ?? '';
  const chev = icon('chev');
  chev.className = 'ic pt-pick-ic';
  const btn = h('button', { type: 'button', class: `pt-pick ${cls}`.trim(), id, value: v, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label || null, 'data-opts': JSON.stringify({ o: list }) }, h('span', { class: 'pt-pick-v' }, labelFor(list, v).text), chev);
  return [btn, h('input', { type: 'hidden', name, value: v, 'data-sel-for': id })];
}
export const iconBtn = (name, label, attrs = {}) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, ...attrs }, icon(name));
export const time = (text) => h('span', { class: 'time' }, text);

// ---------- whole-page states ----------

export function statePage(mark, title, text, action) {
  return h('div', { class: 'state-page' }, h('div', {}, h('div', { class: 'mark' }, mark), h('h1', {}, title), h('p', {}, text), action ? h('a', { class: 'btn btn-primary', href: action.href }, action.label) : null));
}


export function themeSwitch(dark) {
  return h('button', { type: 'button', class: 'theme-switch glass', id: 'dx-theme', 'aria-label': dark ? 'Switch to light' : 'Switch to dark' }, icon(dark ? 'sun' : 'moon'), dark ? 'Light' : 'Dark');
}

export function toast(msg, o = {}) {
  let host = document.querySelector('.dx .toast-host');
  if (!host) {
    host = h('div', { class: 'toast-host', role: 'status', 'aria-live': 'polite' });
    document.querySelector('.dx').append(host);
  }
  const t = h('div', { class: 'toast' }, icon(o.icon || 'check'), h('span', {}, msg), o.action ? h('button', { type: 'button' }, o.action) : null);
  host.append(t);
  const bye = () => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 260);
  };
  if (o.action) t.querySelector('button').addEventListener('click', () => {
    o.onAction?.();
    bye();
  });
  setTimeout(bye, o.ms || 5000);
  return t;
}
