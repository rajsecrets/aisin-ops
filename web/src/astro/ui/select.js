// The kit's ONE menu for choosing a value (owner, 25 Nov 2026: the browser's own select list "looks like the operating
// system, not us"). Every place that used a native <select> draws this instead: a quiet button (the value and a small
// chevron) that opens our menu, built on pop.js. Satoshi 14 px, 32 px rows, a check on the chosen row, groups with quiet
// grey 12 px titles, counts as a grey number on the right. Keyboard: Up and Down, Home and End, type to jump, Enter or
// Space picks, Esc closes, Tab picks nothing and moves on. A listbox with its button (ARIA 1.2 select-only combobox
// pattern, without the combobox role so every screen reader reads the button as a button with a popup).
//
//   selectHtml({ id: 'f-co', name: 'cohort', value: 'c2', label: 'Cohort',
//                options: [['all', 'All cohorts'], { value: 'c2', label: 'Cohort 2', count: 4, group: 'Open' }],
//                custom: { label: 'Other place...', placeholder: 'Type a city' }, data: { act: 'set' }, cls: 'my-field' })
//
// The button carries the id, the data-* attributes and the value (button.value), so page code that read select.value or
// listened for 'change' keeps working: picking fires 'input' and 'change' on the button. A hidden input with the name
// carries the value in a form post. setSelect(button, value) changes it from code; setOptions(button, list) replaces the list.
// The options live on the button (data-opts, escaped JSON), so one listener on the document serves every menu on a page.
import { esc } from '../../static/esc.js';
import { closeLayers, moveTo, trackLayer, viewOf } from './pop.js';

const CHEVRON = '<svg class="pt-pick-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m7 10 5 5 5-5"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
export const CUSTOM_MAX = 80;

/** One option from [value, label], [value, label, count] or { value, label, count, group, disabled }. */
export function normOption(o) {
  if (Array.isArray(o)) return { value: String(o[0] ?? ''), label: String(o[1] ?? o[0] ?? ''), ...(o[2] !== undefined && o[2] !== null && o[2] !== '' ? { count: o[2] } : {}) };
  const out = { value: String(o?.value ?? ''), label: String(o?.label ?? o?.value ?? '') };
  if (o?.count !== undefined && o?.count !== null && o?.count !== '') out.count = o.count;
  if (o?.group) out.group = String(o.group);
  if (o?.disabled) out.disabled = true;
  if (o?.custom) out.custom = true;
  return out;
}

/** The list with a custom value (not in the list) kept as its own row, so it is shown and can be chosen again. */
export function withValue(options, value, custom) {
  const list = (options || []).map(normOption);
  const v = String(value ?? '');
  if (custom && v && !list.some((o) => o.value === v)) list.push({ value: v, label: customLabel(custom, v), custom: true });
  return list;
}

/** What the button shows for a value: the option's label, a kept custom value, or the placeholder. */
export function labelFor(options, value, { placeholder = 'Choose one', custom = null } = {}) {
  const v = String(value ?? '');
  const hit = (options || []).map(normOption).find((o) => o.value === v);
  if (hit) return { text: hit.label, empty: false };
  if (custom && v) return { text: customLabel(custom, v), empty: false };
  return { text: placeholder, empty: true };
}

function customLabel(custom, v) {
  const f = LABELS[custom?.kind];
  return (f && f(v)) || v;
}

const attrName = (k) => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/[^a-z0-9-]/g, '')}`;

/** The button (and a hidden input when it has a name). Every value is escaped. */
export function selectHtml(o = {}) {
  const custom = o.custom ? { label: String(o.custom.label || 'Other...'), placeholder: String(o.custom.placeholder || 'Type and press Enter'), ...(o.custom.kind ? { kind: String(o.custom.kind) } : {}) } : null;
  let value = String(o.value ?? '');
  // like the browser's list: with no placeholder and no custom value, an unknown value means the first row
  if (!custom && !o.placeholder) {
    const rows = (o.options || []).map(normOption);
    if (rows.length && !rows.some((x) => x.value === value)) value = (rows.find((x) => !x.disabled) || rows[0]).value;
  }
  const list = withValue(o.options, value, custom);
  const shown = labelFor(list, value, { placeholder: o.placeholder || 'Choose one', custom });
  const cfg = { o: list, ...(custom ? { c: custom } : {}), ...(o.placeholder ? { p: String(o.placeholder) } : {}) };
  const a = [
    'type="button"',
    `class="pt-pick${o.title ? ' pt-pick-title' : ''}${o.cls ? ` ${esc(o.cls)}` : ''}"`,
    o.id ? `id="${esc(o.id)}"` : '',
    `value="${esc(value)}"`,
    'aria-haspopup="listbox"',
    'aria-expanded="false"',
    o.label && !o.labelledBy ? `aria-label="${esc(o.label)}"` : '',
    o.labelledBy ? `aria-labelledby="${esc(o.labelledBy)}${o.id ? ` ${esc(o.id)}` : ''}"` : '',
    o.describedBy ? `aria-describedby="${esc(o.describedBy)}"` : '',
    o.required ? 'aria-required="true"' : '',
    o.invalid ? 'aria-invalid="true"' : '',
    o.disabled ? 'disabled' : '',
    o.autofocus ? 'data-autofocus' : '',
    ...Object.entries(o.data || {}).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => (v === true ? attrName(k) : `${attrName(k)}="${esc(v)}"`)),
    `data-opts="${esc(JSON.stringify(cfg))}"`,
  ].filter(Boolean);
  const hidden = o.name ? `<input type="hidden" name="${esc(o.name)}" value="${esc(value)}"${o.id ? ` data-sel-for="${esc(o.id)}"` : ''}>` : '';
  return `<button ${a.join(' ')}><span class="pt-pick-v${shown.empty ? ' pt-pick-ph' : ''}">${esc(shown.text)}</span>${CHEVRON}</button>${hidden}`;
}

/** The same button as an element, for pages that build with a DOM helper (Docs). */
export function selectEl(o = {}, doc = globalThis.document) {
  const t = doc.createElement('template');
  t.innerHTML = selectHtml(o);
  const frag = t.content;
  return frag.childNodes.length === 1 ? frag.firstChild : frag;
}

/** The menu's rows for a list: groups with quiet titles, a check on the chosen row, a count on the right, the custom row last. */
export function listHtml(list, value, { base = 'pt-lb', custom = null } = {}) {
  const v = String(value ?? '');
  let html = '';
  let group = null;
  let gi = 0;
  list.forEach((o, i) => {
    const g = o.group || '';
    if (g !== group) {
      if (group !== null && group !== '') html += '</div>';
      group = g;
      if (g) {
        gi++;
        html += `<div role="group" aria-labelledby="${base}-g${gi}"><div class="pt-lg" id="${base}-g${gi}" role="presentation">${esc(g)}</div>`;
      }
    }
    const sel = o.value === v;
    const n = o.count !== undefined ? `<span class="pt-ln">${esc(o.count)}</span>` : '';
    html += `<div role="option" class="pt-lo" id="${base}-o${i}" data-i="${i}" aria-selected="${sel}"${o.disabled ? ' aria-disabled="true"' : ''}><span class="pt-lc">${sel ? CHECK : ''}</span><span class="pt-lt">${esc(o.label)}</span>${n}</div>`;
  });
  if (group) html += '</div>';
  if (custom) html += `${list.length ? '<span class="pt-sep" role="separator"></span>' : ''}<div role="option" class="pt-lo pt-lo-cu" id="${base}-cu" data-custom="1" aria-selected="false"><span class="pt-lc"></span><span class="pt-lt">${esc(custom.label)}</span></div>`;
  return html;
}

/** The next option whose label starts with what was typed, after the active one (type to jump). */
export function jumpTo(list, typed, from = -1) {
  const t = String(typed || '').toLowerCase();
  if (!t) return -1;
  const n = list.length;
  const cycle = [...t].every((c) => c === t[0]); // "d", "dd", "ddd": the next row starting with d each time
  const needle = cycle ? t[0] : t;
  const start = cycle ? from + 1 : Math.max(from, 0);
  for (let k = 0; k < n; k++) {
    const i = (((start + k) % n) + n) % n;
    if (!list[i].disabled && list[i].label.toLowerCase().startsWith(needle)) return i;
  }
  return -1;
}

/** Parsers for custom values (datepick.js adds 'time'). A parser returns the value to keep, or null when it is unclear. */
const PARSERS = { text: (raw) => String(raw || '').trim().replace(/\s+/g, ' ').slice(0, CUSTOM_MAX) || null };
const LABELS = {};
/** A kind of custom value: parse(raw) gives the value to keep (or null), label(value) the words shown for it. */
export function addParser(kind, parse, label = null) {
  PARSERS[kind] = parse;
  if (label) LABELS[kind] = label;
}

const readCfg = (btn) => {
  try {
    const c = JSON.parse(btn.getAttribute('data-opts') || '{}');
    return { o: Array.isArray(c.o) ? c.o.map(normOption) : [], c: c.c || null, p: c.p || 'Choose one' };
  } catch {
    return { o: [], c: null, p: 'Choose one' };
  }
};
const writeCfg = (btn, cfg) => btn.setAttribute('data-opts', JSON.stringify({ o: cfg.o, ...(cfg.c ? { c: cfg.c } : {}), ...(cfg.p !== 'Choose one' ? { p: cfg.p } : {}) }));

const hiddenOf = (btn) => {
  const n = btn.nextElementSibling;
  return n && n.tagName === 'INPUT' && n.type === 'hidden' && (!btn.id || n.getAttribute('data-sel-for') === btn.id) ? n : null;
};

const paint = (btn, cfg) => {
  const shown = labelFor(cfg.o, btn.value, { placeholder: cfg.p, custom: cfg.c });
  const v = btn.querySelector('.pt-pick-v');
  if (v) {
    v.textContent = shown.text;
    v.classList.toggle('pt-pick-ph', shown.empty);
  }
};

/** Changes the value from code. Fires input and change unless quiet. A value not in the list is kept when the menu takes custom values. */
export function setSelect(btn, value, { quiet = false } = {}) {
  if (!btn) return;
  const cfg = readCfg(btn);
  const v = String(value ?? '');
  if (cfg.c && v && !cfg.o.some((o) => o.value === v)) {
    cfg.o.push({ value: v, label: customLabel(cfg.c, v), custom: true });
    writeCfg(btn, cfg);
  }
  btn.value = v;
  btn.setAttribute('value', v);
  const h = hiddenOf(btn);
  if (h) h.value = v;
  paint(btn, cfg);
  if (!quiet) {
    btn.dispatchEvent(new Event('input', { bubbles: true }));
    btn.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/** Replaces the list (for menus filled after the page loads). Keeps the value when it is still there. */
export function setOptions(btn, options, { value = btn?.value, placeholder } = {}) {
  if (!btn) return;
  const cfg = readCfg(btn);
  cfg.o = withValue(options, value, cfg.c);
  if (placeholder) cfg.p = placeholder;
  writeCfg(btn, cfg);
  const v = cfg.o.some((o) => o.value === String(value ?? '')) || cfg.c ? String(value ?? '') : '';
  setSelect(btn, v, { quiet: true });
}

/** The options of a menu button, as { value, label } rows (the way a page read select.options). */
export const optionsOf = (btn) => readCfg(btn).o;

let current = null; // { btn, el, close }
let seq = 0;

export function closeSelect() {
  current?.close(false);
}

const tabbables = (doc) => [...doc.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((e) => e.offsetParent !== null || e.getClientRects().length);

/** Opens the menu for a button. Returns { el, close }. */
export function openSelect(btn, { doc = globalThis.document, win = globalThis, typed = '' } = {}) {
  if (!btn || btn.disabled) return null;
  if (current?.btn === btn) return current;
  closeSelect();
  closeLayers();
  const cfg = readCfg(btn);
  const base = `pt-lb${++seq}`;
  const el = doc.createElement('div');
  el.className = 'pt-pop pt-lb';
  el.id = base;
  el.setAttribute('role', 'listbox');
  el.tabIndex = -1;
  const lab = btn.getAttribute('aria-labelledby');
  if (lab) el.setAttribute('aria-labelledby', lab);
  else el.setAttribute('aria-label', btn.getAttribute('aria-label') || btn.textContent.trim() || 'Choose');
  const draw = () => {
    el.innerHTML = listHtml(cfg.o, btn.value, { base, custom: cfg.c });
  };
  draw();
  // inside an open modal dialog the menu goes into the dialog, or the dialog would cover it and make it inert
  (btn.closest?.('dialog[open]') || doc.body).appendChild(el);
  const rows = () => [...el.querySelectorAll('.pt-lo')];
  let active = -1;
  const setActive = (i, scroll = true) => {
    const r = rows();
    if (!r.length) return;
    active = Math.max(0, Math.min(i, r.length - 1));
    r.forEach((x, k) => x.classList.toggle('pt-la', k === active));
    el.setAttribute('aria-activedescendant', r[active].id);
    // scroll the list only: scrollIntoView also scrolls the page's boxes under it, and that scroll closed the menu the
    // moment it opened (round 3, 25 Nov 2026: Settings "No email until")
    if (scroll) {
      const rr = r[active].getBoundingClientRect?.();
      const er = el.getBoundingClientRect?.();
      if (rr && er && rr.top < er.top) el.scrollTop -= er.top - rr.top;
      else if (rr && er && rr.bottom > er.bottom) el.scrollTop += rr.bottom - er.bottom;
    }
  };
  // place it: left edges lined up under the button, at least as wide, kept inside the window, above when it would fall off
  const place = () => {
    const a = btn.getBoundingClientRect();
    const view = viewOf(win);
    el.style.minWidth = `${Math.min(Math.max(a.width, 160), view.w - 16)}px`;
    el.style.maxHeight = `${Math.max(160, Math.min(360, view.h - 16))}px`;
    const r = el.getBoundingClientRect();
    const w = r.width || 200;
    const h = r.height || 200;
    let top = a.bottom + 4;
    if (top + h > view.h - 8) top = a.top - h - 4 >= 8 ? a.top - h - 4 : Math.max(8, view.h - 8 - h);
    const left = Math.max(8, Math.min(a.left, view.w - w - 8));
    moveTo(el, { left: Math.round(left), top: Math.round(top) });
  };
  place();
  btn.setAttribute('aria-expanded', 'true');
  btn.setAttribute('aria-controls', base);
  const choose = (i) => {
    const o = cfg.o[i];
    if (!o || o.disabled) return;
    const changed = o.value !== btn.value;
    close(true);
    if (changed) setSelect(btn, o.value);
  };
  let typedBuf = '';
  let typedAt = 0;
  const type = (ch) => {
    const t = Date.now();
    typedBuf = t - typedAt > 600 ? ch : typedBuf + ch;
    typedAt = t;
    const i = jumpTo(cfg.o, typedBuf, active < cfg.o.length ? active : -1);
    if (i >= 0) setActive(i);
  };
  const customRow = () => el.querySelector('.pt-lo-cu');
  const openCustom = () => {
    const row = customRow();
    if (!row) return;
    row.classList.add('pt-lo-edit');
    row.innerHTML = `<input class="pt-lin" type="text" maxlength="${CUSTOM_MAX}" autocomplete="off" placeholder="${esc(cfg.c.placeholder)}" aria-label="${esc(cfg.c.label.replace(/\.+$/, ''))}">`;
    const input = row.querySelector('input');
    input.focus();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const parse = PARSERS[cfg.c.kind || 'text'] || PARSERS.text;
        const v = parse(input.value);
        if (!v) {
          input.setAttribute('aria-invalid', 'true');
          return;
        }
        close(true);
        setSelect(btn, v);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        draw();
        el.focus();
        setActive(rows().length - 1);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        close(true);
      }
      e.stopPropagation();
    });
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
  };
  const close = (back = true) => {
    if (!el.isConnected) return;
    untrack();
    el.remove();
    doc.removeEventListener('pointerdown', away, true);
    win.removeEventListener?.('resize', onResize);
    doc.removeEventListener('scroll', onScroll, true);
    btn.setAttribute('aria-expanded', 'false');
    btn.removeAttribute('aria-controls');
    if (current?.el === el) current = null;
    if (back) btn.focus({ preventScroll: true });
  };
  const untrack = trackLayer(() => close(false));
  // the custom field's own typing never reaches the page as a change of the menu
  for (const ev of ['input', 'change']) el.addEventListener(ev, (e) => e.stopPropagation());
  el.addEventListener('pointermove', (e) => {
    const r = e.target.closest?.('.pt-lo');
    if (r && !r.classList.contains('pt-lo-edit')) setActive(rows().indexOf(r), false);
  });
  el.addEventListener('click', (e) => {
    const r = e.target.closest?.('.pt-lo');
    if (!r || r.classList.contains('pt-lo-edit')) return;
    if (r.dataset.custom) return openCustom();
    choose(Number(r.dataset.i));
  });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    const n = rows().length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active < 0 ? 0 : (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
    } else if (e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : active + (e.key === 'PageDown' ? 8 : -8));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.key === ' ' && typedBuf && Date.now() - typedAt < 600) return type(' ');
      const r = rows()[active];
      if (!r) return;
      if (r.dataset.custom) openCustom();
      else choose(Number(r.dataset.i));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      // Tab picks nothing and moves on from the button, the way a closed menu would
      e.preventDefault();
      close(false);
      const list = tabbables(doc);
      const i = list.indexOf(btn);
      (list[i + (e.shiftKey ? -1 : 1)] || btn).focus();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      type(e.key);
    }
  });
  const away = (e) => {
    if (!el.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(false);
  };
  const onResize = () => close(false);
  // a scroll closes the menu only when it moved the button away from the menu (a box elsewhere scrolling does not)
  const at = btn.getBoundingClientRect();
  const onScroll = (e) => {
    if (el.contains(e.target)) return;
    const now = btn.getBoundingClientRect();
    if (Math.abs(now.top - at.top) > 1 || Math.abs(now.left - at.left) > 1) close(false);
  };
  doc.addEventListener('pointerdown', away, true);
  win.addEventListener?.('resize', onResize);
  doc.addEventListener('scroll', onScroll, true);
  el.focus({ preventScroll: true });
  const chosen = cfg.o.findIndex((o) => o.value === btn.value);
  setActive(chosen >= 0 ? chosen : 0);
  if (typed) type(typed);
  current = { btn, el, close };
  return current;
}

/** One listener on the document opens every menu button (class pt-pick with data-opts). Safe to call twice. */
export function bindSelects(doc = globalThis.document, win = globalThis) {
  if (!doc || doc.__ptSel) return;
  doc.__ptSel = true;
  const isSel = (t) => t?.closest?.('button.pt-pick[data-opts]');
  doc.addEventListener('click', (e) => {
    const btn = isSel(e.target);
    if (!btn || btn.disabled) return;
    e.preventDefault();
    if (current?.btn === btn) return closeSelect();
    openSelect(btn, { doc, win });
  });
  doc.addEventListener('keydown', (e) => {
    const btn = isSel(e.target);
    if (!btn || btn.disabled || current?.btn === btn) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openSelect(btn, { doc, win });
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openSelect(btn, { doc, win, typed: e.key });
    }
  });
  // a <label for="id"> names the button: clicking the label opens nothing twice (the browser clicks the button)
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  bindSelects(document, window);
  // plain HTML pages (the member pages) use the menu from their classic scripts through this one name
  window.aisinPick = { ...(window.aisinPick || {}), setSelect, setOptions, optionsOf, selectHtml };
}
