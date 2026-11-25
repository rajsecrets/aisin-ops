// Shared part (D1): the date picker, now a thin wrapper over calendar.js (the kit's one date element) (M5, approved 24 Nov 2026). Click a date to open it. Today, Tomorrow, Next week;
// one month; click a day for the start and a later day for an optional end; an optional time ("930", "9:30 pm" all
// work); Cancel and Done. No duration, no repeat. Dates are 'YYYY-MM-DD' strings, counted in UTC so no time zone moves a day.
//
//   openDatePicker(dateButton, { start: '2026-11-26', end: null, time: '', today: '2026-11-24', range: true,
//                                onDone: ({ start, end, time }) => save(...) });
import { esc } from '../../static/esc.js';
import { DAY_MS, addDays, dayName, fullName, isIso, monthCells, openCalendar, parseTime, pickDay, toIso, toMs, calendarHtml } from './calendar.js';
import { addParser, selectHtml } from './select.js';

export { addDays, dayName, isIso, monthCells, parseTime, pickDay, toIso, toMs };

/** "Thu 26 Nov", "Thu 26 to Sat 28 Nov" (same week) or "Sat 31 Oct to Mon 2 Nov", then ", 9:30 am" when there is a time. */
export function whenText({ start, end = null, time = '' } = {}) {
  if (!isIso(start)) return 'No date';
  let t = dayName(start);
  if (end && isIso(end) && end > start) {
    const sameMonth = start.slice(0, 7) === end.slice(0, 7) && toMs(end) - toMs(start) < 7 * DAY_MS;
    t = sameMonth ? `${t.split(' ').slice(0, 2).join(' ')} to ${dayName(end)}` : `${t} to ${dayName(end)}`;
  }
  return time ? `${t}, ${time}` : t;
}

/** Today, Tomorrow, and Monday of next week. */
export function quickDays(today) {
  const dow = (new Date(toMs(today)).getUTCDay() + 6) % 7;
  return [['Today', today], ['Tomorrow', addDays(today, 1)], ['Next week', addDays(today, 7 - dow)]];
}

/** The picker as the Admin shows it: Today, Tomorrow, Next week; a range; a time row; Cancel and Done. */
export function pickerHtml(st, { today, min = null, max = null, range = true } = {}) {
  return calendarHtml(st, { today, min, max, range, chips: quickDays(today), withTime: true, footer: true, jump: false });
}

export function openDatePicker(anchor, { start = null, end = null, time = '', today, min = null, max = null, range = true, onDone = () => {}, now = () => new Date(), doc = globalThis.document, win = globalThis } = {}) {
  if (!isIso(today)) throw new TypeError('openDatePicker needs today as YYYY-MM-DD');
  return openCalendar(anchor, { start, end, time, today, min, max, range, withTime: true, footer: true, jump: false, chips: quickDays(today), onDone: ({ start: s, end: e, time: t }) => onDone({ start: s, end: e, time: t }), now, doc, win });
}

// ---------- Form fields for a date and a time (owner, 25 Nov 2026: never the browser's date or time picker) ----------
// dateHtml draws a quiet button (the date in words and a calendar mark) that opens the kit calendar; its value is
// 'YYYY-MM-DD' (button.value), a hidden input with the name carries it in a form post, and picking fires input and
// change on the button, so page code that read input.value keeps working. timeHtml is the kit menu (select.js) with a
// row every step minutes and "Other time..." for any other; its value is 'HH:MM' (24 hours), like the old time field.

const CAL = '<svg class="pt-pick-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
const attrName = (k) => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/[^a-z0-9-]/g, '')}`;
const localToday = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** "9:30 am" (or "9:30", "21:00", "930") as 'HH:MM'; '' for empty; null when unclear. */
export function to24(raw) {
  const t = parseTime(raw);
  if (t === null || t === '') return t;
  const m = t.match(/^(\d{1,2}):(\d{2}) (am|pm)$/);
  let h = +m[1] % 12;
  if (m[3] === 'pm') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}
/** 'HH:MM' as "9:30 am". */
export const timeWords = (hhmm) => (/^\d{2}:\d{2}$/.test(String(hhmm || '')) ? parseTime(hhmm) : '');
addParser('time', (raw) => to24(raw) || null, timeWords);

/** The rows of a time menu: every step minutes from 00:00 (default 30). */
export function timeOptions(step = 30) {
  const s = Math.max(5, Math.min(60, Math.round(+step || 30)));
  const out = [];
  for (let m = 0; m < 24 * 60; m += s) {
    const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    out.push([v, parseTime(v)]);
  }
  return out;
}

/** A time field as the kit menu. value 'HH:MM'. o: { id, name, value, step (minutes), label, labelledBy, cls, data, required, disabled }. */
export function timeHtml(o = {}) {
  const v = /^\d{2}:\d{2}/.test(String(o.value || '')) ? String(o.value).slice(0, 5) : '';
  return selectHtml({ placeholder: 'Choose a time', ...o, value: v, options: timeOptions(o.step || 30), custom: { label: 'Other time...', placeholder: 'For example 9:45 am', kind: 'time' } });
}

/** A date field as a quiet button that opens the kit calendar. value 'YYYY-MM-DD'.
 * o: { id, name, value, min, max, today, label, labelledBy, describedBy, cls, data, placeholder, optional (adds "No date"), required, disabled, invalid, short (no year) }. */
export function dateHtml(o = {}) {
  const v = isIso(o.value) ? o.value : '';
  const cfg = { ...(isIso(o.min) ? { min: o.min } : {}), ...(isIso(o.max) ? { max: o.max } : {}), ...(isIso(o.today) ? { today: o.today } : {}), ...(o.optional ? { opt: 1 } : {}), ...(o.short ? { short: 1 } : {}), ...(o.label ? { label: String(o.label) } : {}), ...(o.placeholder ? { p: String(o.placeholder) } : {}) };
  const text = v ? (o.short ? dayName(v) : fullName(v)) : o.placeholder || 'Choose a date';
  const a = [
    'type="button"',
    `class="pt-pick pt-date${o.cls ? ` ${esc(o.cls)}` : ''}"`,
    o.id ? `id="${esc(o.id)}"` : '',
    `value="${esc(v)}"`,
    'aria-haspopup="dialog"',
    'aria-expanded="false"',
    o.label && !o.labelledBy ? `aria-label="${esc(o.label)}"` : '',
    o.labelledBy ? `aria-labelledby="${esc(o.labelledBy)}${o.id ? ` ${esc(o.id)}` : ''}"` : '',
    o.describedBy ? `aria-describedby="${esc(o.describedBy)}"` : '',
    o.required ? 'aria-required="true"' : '',
    o.invalid ? 'aria-invalid="true"' : '',
    o.disabled ? 'disabled' : '',
    o.autofocus ? 'data-autofocus' : '',
    ...Object.entries(o.data || {}).filter(([, x]) => x !== undefined && x !== null && x !== false).map(([k, x]) => (x === true ? attrName(k) : `${attrName(k)}="${esc(x)}"`)),
    `data-date="${esc(JSON.stringify(cfg))}"`,
  ].filter(Boolean);
  const hidden = o.name ? `<input type="hidden" name="${esc(o.name)}" value="${esc(v)}"${o.id ? ` data-sel-for="${esc(o.id)}"` : ''}>` : '';
  return `<button ${a.join(' ')}><span class="pt-pick-v${v ? '' : ' pt-pick-ph'}">${esc(text)}</span>${CAL}</button>${hidden}`;
}

const dateCfg = (btn) => {
  try {
    return JSON.parse(btn.getAttribute('data-date') || '{}');
  } catch {
    return {};
  }
};

/** Changes a date field from code. Fires input and change unless quiet. */
export function setDate(btn, iso, { quiet = false } = {}) {
  if (!btn) return;
  const v = isIso(iso) ? iso : '';
  const c = dateCfg(btn);
  btn.value = v;
  btn.setAttribute('value', v);
  const h = btn.nextElementSibling;
  if (h && h.tagName === 'INPUT' && h.type === 'hidden') h.value = v;
  const t = btn.querySelector('.pt-pick-v');
  if (t) {
    t.textContent = v ? (c.short ? dayName(v) : fullName(v)) : c.p || 'Choose a date';
    t.classList.toggle('pt-pick-ph', !v);
  }
  if (!quiet) {
    btn.dispatchEvent(new Event('input', { bubbles: true }));
    btn.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/** Sets a date field's earliest or latest day from code. */
export function setDateLimits(btn, { min, max } = {}) {
  if (!btn) return;
  const c = dateCfg(btn);
  if (min !== undefined) {
    if (isIso(min)) c.min = min;
    else delete c.min;
  }
  if (max !== undefined) {
    if (isIso(max)) c.max = max;
    else delete c.max;
  }
  btn.setAttribute('data-date', JSON.stringify(c));
}

/** Opens the calendar for a date field. */
export function openDateField(btn, { doc = globalThis.document, win = globalThis } = {}) {
  if (!btn || btn.disabled) return null;
  const c = dateCfg(btn);
  const today = isIso(c.today) ? c.today : localToday();
  btn.setAttribute('aria-expanded', 'true');
  return openCalendar(btn, {
    today,
    start: isIso(btn.value) ? btn.value : null,
    min: c.min || null,
    max: c.max || null,
    range: false,
    chips: c.opt ? [['No date', 'none']] : [],
    label: c.label ? `Pick a date for ${c.label}` : 'Pick a date',
    onDone: ({ start, word }) => {
      const v = word === 'none' ? '' : start || '';
      if (v !== btn.value) setDate(btn, v);
    },
    onClose: () => btn.setAttribute('aria-expanded', 'false'),
    doc,
    win,
  });
}

/** One listener on the document opens every date field (button.pt-date with data-date). Safe to call twice. */
export function bindDates(doc = globalThis.document, win = globalThis) {
  if (!doc || doc.__ptDate) return;
  doc.__ptDate = true;
  doc.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('button.pt-date[data-date]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    openDateField(btn, { doc, win });
  });
  doc.addEventListener('keydown', (e) => {
    const btn = e.target?.closest?.('button.pt-date[data-date]');
    if (!btn || btn.disabled || e.key !== 'ArrowDown') return;
    e.preventDefault();
    openDateField(btn, { doc, win });
  });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  bindDates(document, window);
  window.aisinPick = { ...(window.aisinPick || {}), setDate, setDateLimits, dateHtml, timeHtml };
}
