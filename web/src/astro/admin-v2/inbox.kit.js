// The kit the six screens brought in from the old admin share (2.11: Forms, Inbox, Analytics, Applications,
// Certificates, Organisations). Pure string building and small browser helpers, so node --test loads the same file.
// The calm pieces (rows, groups, sheets, the one More menu) are calm.css; nothing here brings its own look.
//
// Review states (localhost and the test host only; dropped on aisafetyindia.org as every admin page does, v2.10 C1):
//   ?mock=1             the old admin's sample data (src/astro/admin/*.mock.json), nothing written anywhere
//   &state=<word>       the screen's own states (each client's header lists them)

import { isLiveHost } from '../../../../shared/sites.js';
import { esc } from '../../static/esc.js';

export { esc };

export const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js
export const TZ = 'Asia/Kolkata';

/** The review state from the address: { mock, state, live, q }. On the live host every key is dropped. */
export function reviewOf(search, host) {
  if (LIVE_HOST.test(String(host || ''))) return { mock: false, state: null, live: true, q: new URLSearchParams() };
  const q = new URLSearchParams(search || '');
  const st = q.get('state') || '';
  return { mock: q.get('mock') === '1', state: /^[a-z][a-z-]{0,23}$/.test(st) ? st : null, live: false, q };
}

// ---------- words and dates (India time, as the old admin printed them) ----------

const fmt = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...o });
export const toDate = (v) =>
  v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : (typeof v === 'string' || typeof v === 'number') && !Number.isNaN(+new Date(v)) ? new Date(v) : null;
export const dShort = (d) => (d ? fmt({ day: 'numeric', month: 'short' }).format(d) : '');
export const dTime = (d) => (d ? `${dShort(d)}, ${fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(d)}` : '');
export const istKey = (d) => new Date(+d + 5.5 * 36e5).toISOString().slice(0, 10);
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
export const fmtN = (n) => Math.round(n || 0).toLocaleString('en-IN');
export const pct = (n) => (!Number.isFinite(n) ? 'n/a' : `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10}%`);

/** "3 hours ago", "Yesterday", "Last week", "12 Oct" (the old admin's rel()) */
export function rel(d, now) {
  if (!d) return '';
  const h = (now - d) / 36e5;
  const n = Math.floor(h / 24);
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min ago`;
  if (h < 24) {
    const x = Math.round(h);
    return `${x} ${x === 1 ? 'hour' : 'hours'} ago`;
  }
  if (n < 2) return 'Yesterday';
  if (n < 7) return `${n} days ago`;
  if (n < 14) return 'Last week';
  return dShort(d);
}

// ---------- markup (every value from data goes through esc) ----------

const svg = (p, cls = 'cm-chev') => `<svg class="${cls}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${p}</svg>`;
export const CHEV = svg('<path d="m9 18 6-6-6-6"/>');
export const ICON = {
  more: svg('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>', ''),
  x: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', ''),
  search: svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', ''),
  back: svg('<path d="m15 18-6-6 6-6"/>', ''),
};

/** one status word, tinted or plain (law 10: one per row, always a word) */
export const word = (text, tone = 'plain') => `<span class="cm-word ${tone}">${esc(text)}</span>`;

/**
 * A row: a title and one line of detail, then a value or a status word, then a chevron when it opens something.
 * act: the data-act it sends; id: the data-id. A row without act is plain text.
 */
export function row({ act = '', id = '', title, line = '', val = '', tag = '', chev = true, link = false, attrs = '' }) {
  const inner = `<span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span>${line ? `<span class="cm-ts">${esc(line)}</span>` : ''}</span>${val ? `<span class="cm-val">${esc(val)}</span>` : ''}${tag}${act && chev ? CHEV : ''}</span>`;
  if (!act) return `<li><div class="cm-row">${inner}</div></li>`;
  return `<li><button type="button" class="cm-row${link ? ' is-link' : ''}" data-act="${esc(act)}"${id !== '' ? ` data-id="${esc(id)}"` : ''}${attrs}>${inner}</button></li>`;
}
export const group = (rows) => `<ul class="cm-group">${rows.join('')}</ul>`;
export const section = (label, inner, foot = '') => `<section class="cm-sec">${label ? `<h2 class="cm-label">${esc(label)}</h2>` : ''}${inner}${foot ? `<p class="cm-foot">${esc(foot)}</p>` : ''}</section>`;

/** the one More menu: items [{ act, label, id? }] */
export function moreMenu(items, label = 'More') {
  if (!items.length) return '';
  return `<details class="cm-more"><summary class="cm-circ" aria-label="${esc(label)}">${ICON.more}</summary><ul class="cm-menu" role="menu">${items
    .map((i) => `<li role="none"><button type="button" class="cm-mi" role="menuitem" data-act="${esc(i.act)}"${i.id != null ? ` data-id="${esc(i.id)}"` : ''}${i.disabled ? ' disabled' : ''}>${esc(i.label)}</button></li>`)
    .join('')}</ul></details>`;
}

/** a segmented control: opts [[value, label]] */
export const seg = (name, opts, cur, label) =>
  `<div class="cm-seg" role="group" aria-label="${esc(label)}">${opts.map(([v, l]) => `<button type="button" data-seg="${esc(name)}" data-v="${esc(v)}" aria-pressed="${v === cur}">${esc(l)}</button>`).join('')}</div>`;

/** the page head: the one title, one line, and the one More menu */
export const head = (id, title, lead, more = '') =>
  `<header class="cm-head"><div><h1 class="cm-title" id="${esc(id)}" tabindex="-1">${esc(title)}</h1>${lead ? `<p class="cm-lead">${esc(lead)}</p>` : ''}</div>${more}</header>`;

/** a sheet (law 2: one filled button, law 3: one other). primary/secondary: { act, label, disabled? } */
export function sheet({ title, lead = '', body = '', primary = null, secondary = null }) {
  const b = (x, cls) => (x ? `<button type="button" class="cm-btn ${cls}" data-act="${esc(x.act)}"${x.disabled ? ' disabled' : ''}>${esc(x.label)}</button>` : '');
  return `<div class="cm-grab" aria-hidden="true"></div><div class="cm-sheet-bar"><button type="button" class="cm-circ sm" data-close aria-label="Close">${ICON.x}</button></div>
<h2 id="kit-sh-t" tabindex="-1">${esc(title)}</h2>${lead ? `<p class="cm-lead">${esc(lead)}</p>` : ''}${body}${primary || secondary ? `<div class="cm-stack">${b(primary, 'fill')}${b(secondary, 'gray')}</div>` : ''}`;
}

/** law 15: one sentence and one action */
export const empty = (sentence, action = null) =>
  `<p class="cm-empty">${esc(sentence)}${action ? `<br><button type="button" class="cm-btn gray" data-act="${esc(action.act)}">${esc(action.label)}</button>` : ''}</p>`;

export const field = (id, label, control) => `<label class="cm-field" for="${esc(id)}"><span>${esc(label)}</span>${control}</label>`;

/** a CSV file's text; a cell that starts like a formula gets a quote first (the old admin's subCSV) */
export function csvText(rows) {
  const cell = (v) => {
    let x = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(x)) x = `'${x}`;
    return `"${x.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

// ---------- browser helpers ----------

/** Hand a CSV to the viewer. */
export function downloadCsv(rows, name) {
  const url = URL.createObjectURL(new Blob([`﻿${csvText(rows)}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** the shell's state once it is ready (window.aisinShell), or null after `ms` */
export function waitShell(ms = 8000) {
  if (window.aisinShell?.me) return Promise.resolve(window.aisinShell);
  return new Promise((done) => {
    const t = setTimeout(() => done(window.aisinShell || null), ms);
    document.addEventListener(
      'v2:ready',
      (e) => {
        clearTimeout(t);
        done(window.aisinShell || e.detail || null);
      },
      { once: true },
    );
  });
}

/** May this person open the area? Admins always; an operator with the power (this cohort or all cohorts). */
export function allowed(shell, powers) {
  const me = shell?.me;
  if (!me) return false;
  if (me.role === 'admin') return true;
  const all = me.powers?.['*'] || [];
  return powers.some((p) => all.includes(p) || (typeof shell.can === 'function' && shell.can(p)));
}

export const gate = (id, title, line) => `<div class="cm-pg">${head(id, title, line)}</div>`;

/** A sheet as a modal dialog; returns { el, close }. onAct(act, button, event) handles its data-act taps. */
export function openSheet(html, { onAct, onClose, wide = false } = {}) {
  const back = document.activeElement;
  const el = document.createElement('dialog');
  el.className = `cm-sheet kit-sheet${wide ? ' wide' : ''}`;
  el.setAttribute('aria-labelledby', 'kit-sh-t');
  el.innerHTML = html;
  document.body.appendChild(el);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (el.open) el.close();
    el.remove();
    onClose?.();
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  el.addEventListener('close', close);
  el.addEventListener('click', (e) => {
    if (e.target === el) return close();
    if (e.target.closest('[data-close]')) return close();
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) onAct?.(b.dataset.act, b, e);
  });
  el.showModal();
  (el.querySelector('[data-autofocus]') || el.querySelector('h2'))?.focus();
  return { el, close, set: (h) => { el.innerHTML = h; el.querySelector('h2')?.focus(); } };
}

/** saved in place, then Undo (law 16); a short message without undo otherwise */
export function toast(text, undo = null) {
  let t = document.getElementById('kit-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'kit-toast';
    t.className = 'cm-undo';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button type="button" class="cm-btn plain" data-undo>Undo</button>' : ''}`;
  t.hidden = false;
  clearTimeout(t._k);
  t.querySelector('[data-undo]')?.addEventListener('click', () => {
    t.hidden = true;
    undo();
  });
  t._k = setTimeout(() => { t.hidden = true; }, undo ? 8000 : 5000);
}

/** close any open More menu (after a tap on one of its items) */
export const closeMenus = (root) => {
  for (const d of root.querySelectorAll('details.cm-more[open]')) d.open = false;
};

/** the person as the old admin modules know them (firebase-team.js whoAmI): { uid, name, email, role, canShortlist } */
export async function liveMe() {
  const auth = await import(/* @vite-ignore */ `${location.origin}/firebase/firebase-auth.js`);
  await auth.AUTH.ready();
  const team = await import(/* @vite-ignore */ `${location.origin}/firebase/firebase-team.js`);
  return team.whoAmI({ refresh: true });
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
