// The kit's ONE date element (owner, 24 Nov 2026: "have a proper calendar and keep it as an element"). Used by every
// form and page: the Admin (through datepick.js, Hackathons), applicant forms and website forms. No Admin imports, so a
// guest page can load it.
//
//   Form field:  mountDateField(input, { today, chips: [['As soon as possible', 'asap'], ['Next month', nextMonth(today)],
//                ['Not sure yet', 'unsure']], min: today, onChange: (v) => ... })
//                The input shows the date in words ("Mon 5 Jan 2027") and takes typing (5 Jan, 5/1/27). A calendar opens
//                on the button, on Enter or Alt+Down. Under 600 px wide it is a bottom sheet.
//   Popover:     openCalendar(anchor, { today, start, end, time, range, withTime, chips, footer, min, max, onDone })
//
// Dates are 'YYYY-MM-DD' strings counted in UTC, so no time zone moves a day. Day first when typed (India).
import { esc } from '../../static/esc.js';
import { closeLayers, moveTo, placeNear, trackLayer, viewOf } from './pop.js';

const DAY = 86400000;
export const DAY_MS = DAY;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export const toMs = (iso) => {
  const m = ISO.exec(String(iso || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};
export const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => toIso(toMs(iso) + n * DAY);
export const isIso = (iso) => Number.isFinite(toMs(iso)) && toIso(toMs(iso)) === iso;
const fmt = (iso, o) => new Date(toMs(iso)).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' }).replace(',', '');

/** "Thu 26 Nov" */
export const dayName = (iso) => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' });
/** "Mon 5 Jan 2027": the words a form field shows. */
export const fullName = (iso) => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
/** "Monday 5 January 2027": what a screen reader hears for a day. */
export const longName = (iso) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** The first day of the next month: "Next month" as a chip value. */
export function nextMonth(today) {
  const d = new Date(toMs(today));
  return toIso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

/** The 42 days shown for a month (Monday first), each { iso, out } (out: not in this month). */
export function monthCells(year, month) {
  const first = Date.UTC(year, month, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const ms = first + (i - lead) * DAY;
    return { iso: toIso(ms), out: new Date(ms).getUTCMonth() !== month };
  });
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * What someone typed, as a date: "5 Jan", "5 January 2027", "Jan 5", "5/1/27", "05-01-2027", "2027-01-05", "today",
 * "tomorrow". Day first. With no year, the next such day on or after today. Returns 'YYYY-MM-DD', '' for empty, or null.
 */
export function parseDate(raw, today) {
  const t = String(raw ?? '').trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!t) return '';
  if (t === 'today') return today;
  if (t === 'tomorrow') return addDays(today, 1);
  if (isIso(t)) return t;
  const ty = +today.slice(0, 4);
  const build = (d, m, y) => {
    if (!(m >= 0 && m <= 11) || !(d >= 1 && d <= 31)) return null;
    let year = y;
    if (year == null) {
      year = ty;
      if (toIso(Date.UTC(year, m, d)) < today) year += 1;
    } else if (year < 100) year += 2000;
    const iso = toIso(Date.UTC(year, m, d));
    return +iso.slice(8) === d ? iso : null; // 31 Feb is not a day
  };
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/);
  if (m) return build(+m[1], +m[2] - 1, m[3] == null ? null : +m[3]);
  m = t.match(/^(?:[a-z]+ )?(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{2}|\d{4}))?$/);
  if (m) return build(+m[1], MONTHS.indexOf(m[2].slice(0, 3)), m[3] == null ? null : +m[3]);
  m = t.match(/^(?:[a-z]+ )?([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{2}|\d{4}))?$/);
  if (m) return build(+m[2], MONTHS.indexOf(m[1].slice(0, 3)), m[3] == null ? null : +m[3]);
  return null;
}

/** "9", "930", "9:30", "9:30 pm", "21:00" become "9:30 am" style. '' stays ''. Anything unclear is null. */
export function parseTime(raw) {
  const t = String(raw ?? '').trim().toLowerCase().replace(/\./g, '');
  if (!t) return '';
  const m = t.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = +m[1];
  const mi = m[2] ? +m[2] : 0;
  const ap = m[3] ? m[3][0] : null;
  if (h > 23 || mi > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
  }
  return `${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * A day click. The first click after opening sets the start (and clears the end). After that, a later day sets the
 * end when range is on; an earlier or equal day starts again.
 */
export function pickDay(state, iso, { range = true } = {}) {
  const s = { ...state };
  if (range && s.picked && s.end == null && iso > s.start) s.end = iso;
  else {
    s.start = iso;
    s.end = null;
  }
  s.picked = true;
  return s;
}

export const inRange = (iso, min, max) => (!min || iso >= min) && (!max || iso <= max);

/** Where a key moves the focused day: arrows, Page Up/Down (a month), Home/End (the week). null for other keys. */
export function moveDay(iso, key, { shift = false } = {}) {
  const d = new Date(toMs(iso));
  const dow = (d.getUTCDay() + 6) % 7;
  const month = (n) => {
    const y = d.getUTCFullYear() + (shift ? n : 0);
    const mo = d.getUTCMonth() + (shift ? 0 : n);
    const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return toIso(Date.UTC(y, mo, Math.min(d.getUTCDate(), last)));
  };
  switch (key) {
    case 'ArrowLeft': return addDays(iso, -1);
    case 'ArrowRight': return addDays(iso, 1);
    case 'ArrowUp': return addDays(iso, -7);
    case 'ArrowDown': return addDays(iso, 7);
    case 'PageUp': return month(-1);
    case 'PageDown': return month(1);
    case 'Home': return addDays(iso, -dow);
    case 'End': return addDays(iso, 6 - dow);
    default: return null;
  }
}

const viewFor = (iso) => [+iso.slice(0, 4), +iso.slice(5, 7) - 1];
const ARROW = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

/**
 * The calendar's inside. st: { start, end, time, view: [year, month], months: bool (the month and year grid), focus }.
 * chips: [[label, value]] where value is a date or a word ('asap', 'unsure'); withTime shows the time row; footer shows
 * Cancel and Done (without it a day click finishes).
 */
export function calendarHtml(st, { today, min = null, max = null, range = false, chips = [], withTime = false, footer = false, jump = true } = {}) {
  const [y, m] = st.view;
  const title = fmt(toIso(Date.UTC(y, m, 1)), { month: 'long', year: 'numeric' });
  const chipRow = chips.length
    ? `<div class="pt-qk">${chips
        .map(([t, v]) => {
          const date = isIso(v);
          const on = date ? st.start === v && !st.end : st.word === v;
          return `<button type="button" data-qk="${esc(v)}" class="${on ? 'pt-sel' : ''}"${date && !inRange(v, min, max) ? ' disabled' : ''}>${esc(t)}</button>`;
        })
        .join('')}</div>`
    : '';
  const titleEl = jump
    ? `<button type="button" class="pt-ym" data-ym="1" aria-expanded="${!!st.months}" aria-label="${esc(title)}, choose a month">${esc(st.months ? String(y) : title)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 10 4 4 4-4"/></svg></button>`
    : `<b>${esc(title)}</b>`;
  const head = `<div class="pt-mh">${titleEl}<span><button type="button" class="pt-ar" data-mo="-1" aria-label="${st.months ? 'Previous year' : 'Previous month'}">${ARROW('m14.5 6-6 6 6 6')}</button><button type="button" class="pt-ar" data-mo="1" aria-label="${st.months ? 'Next year' : 'Next month'}">${ARROW('m9.5 6 6 6-6 6')}</button></span></div>`;
  let body;
  if (st.months) {
    body = `<div class="pt-mons" role="group" aria-label="Months of ${y}">${MONTHS.map((_, i) => {
      const iso = toIso(Date.UTC(y, i, 1));
      const lastIso = toIso(Date.UTC(y, i + 1, 0));
      const ok = (!min || lastIso >= min) && (!max || iso <= max);
      return `<button type="button" class="pt-mon${i === m ? ' pt-sel' : ''}" data-mon="${i}"${ok ? '' : ' disabled'}>${esc(fmt(iso, { month: 'short' }))}</button>`;
    }).join('')}</div>`;
  } else {
    const ym = toIso(Date.UTC(y, m, 1)).slice(0, 7);
    // one day takes the Tab stop (roving tabindex): the focused day, else the chosen one, else today, else the 1st
    const stopDay = [st.focus, st.start, today].find((d) => isIso(d) && d.slice(0, 7) === ym) || `${ym}-01`;
    const cells = monthCells(y, m)
      .map(({ iso, out }) => {
        const on = iso === st.start || iso === st.end;
        const cls = ['pt-cd', out && 'pt-out', on && 'pt-sel', st.end && iso > st.start && iso < st.end && 'pt-mid', st.end && iso === st.start && 'pt-from', st.end && iso === st.end && 'pt-to', iso === today && 'pt-tdy']
          .filter(Boolean)
          .join(' ');
        return `<button type="button" class="${cls}" data-cd="${iso}" aria-label="${esc(longName(iso))}${iso === today ? ', today' : ''}" aria-pressed="${on}"${inRange(iso, min, max) ? '' : ' disabled'} tabindex="${iso === stopDay ? 0 : -1}">${+iso.slice(8)}</button>`;
      })
      .join('');
    body = `<div class="pt-wk" aria-hidden="true">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => `<i>${w}</i>`).join('')}</div>
<div class="pt-days" role="group" aria-label="${esc(title)}">${cells}</div>`;
  }
  const note = !isIso(st.start) ? 'Pick a day.' : st.end ? `${dayName(st.start)} to ${dayName(st.end)}, ${Math.round((toMs(st.end) - toMs(st.start)) / DAY) + 1} days` : range ? `${dayName(st.start)}. Click a later day to make it run until then.` : dayName(st.start);
  const rg = range || footer ? `<p class="pt-rg" aria-live="polite">${esc(note)}</p>` : '';
  const time = withTime
    ? `<div class="pt-tm"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg><input class="pt-tmin" type="text" inputmode="numeric" placeholder="No time" value="${esc(st.time || '')}" aria-label="Time, optional" autocomplete="off"><button type="button" class="pt-lk" data-tnow="1">Now</button><button type="button" class="pt-lk" data-tclear="1">No time</button></div>`
    : '';
  const foot = footer ? `<div class="pt-cf"><button type="button" class="pt-lk pt-grey" data-cancel="1">Cancel</button><button type="button" class="pt-done" data-done="1">Done</button></div>` : '';
  return `${chipRow}\n${head}\n${body}\n${rg}${time ? `\n${time}` : ''}${foot ? `\n${foot}` : ''}`;
}

/** True when the window is narrow enough that the calendar is a bottom sheet. */
export const isSheet = (win = globalThis) => (win.innerWidth || 1024) < 600;

let closeOpen = null;

/**
 * Opens the calendar next to anchor (a bottom sheet under 600 px). onDone({ start, end, time, word }) runs on Done,
 * on a day click when there is no footer, or on a word chip ('asap', 'unsure').
 */
export function openCalendar(anchor, { start = null, end = null, time = '', word = '', today, min = null, max = null, range = false, withTime = false, footer = false, jump = true, chips = [], label = 'Pick a date', onDone = () => {}, onClose = () => {}, now = () => new Date(), doc = globalThis.document, win = globalThis } = {}) {
  if (!isIso(today)) throw new TypeError('openCalendar needs today as YYYY-MM-DD');
  closeOpen?.();
  closeLayers();
  const s0 = isIso(start) ? start : null;
  const v0 = s0 || (min && today < min ? min : today);
  let st = { start: s0 || (footer ? today : null), end: isIso(end) && s0 && end > s0 ? end : null, time: time || '', word, picked: false, view: viewFor(v0), months: false, focus: null };
  const sheet = isSheet(win);
  const el = doc.createElement('div');
  el.className = `pt-pop pt-cal${sheet ? ' pt-sheet' : ''}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  if (sheet) el.setAttribute('aria-modal', 'true');
  const scrim = sheet ? doc.createElement('div') : null;
  if (scrim) {
    scrim.className = 'pt-scrim';
    (anchor.closest?.('dialog[open]') || doc.body).appendChild(scrim);
  }
  // inside an open modal dialog the calendar goes into the dialog, or the dialog would cover it and make it inert
  (anchor.closest?.('dialog[open]') || doc.body).appendChild(el);
  const opts = () => ({ today, min, max, range, chips, withTime, footer, jump });
  const draw = (focusSel) => {
    const tv = el.querySelector('.pt-tmin');
    if (tv) st.time = tv.value;
    el.innerHTML = calendarHtml(st, opts());
    (focusSel && el.querySelector(focusSel))?.focus();
  };
  draw();
  if (!sheet) {
    const r = el.getBoundingClientRect();
    moveTo(el, placeNear(anchor.getBoundingClientRect(), r.width || 320, r.height || 440, viewOf(win)));
  }
  const close = (back = true) => {
    if (!el.isConnected) return;
    untrack();
    el.remove();
    scrim?.remove();
    doc.removeEventListener('pointerdown', away, true);
    closeOpen = null;
    onClose();
    if (back) anchor.focus?.();
  };
  const untrack = trackLayer(() => close(false));
  closeOpen = () => close(false);
  const finish = (out) => {
    close();
    onDone(out);
  };
  const done = () => {
    const tv = el.querySelector('.pt-tmin');
    const t = tv ? parseTime(tv.value) : '';
    if (t === null) {
      tv.classList.add('pt-bad');
      tv.setAttribute('aria-invalid', 'true');
      tv.focus();
      return;
    }
    finish({ start: st.start, end: st.end, time: t, word: '' });
  };
  const goView = (dy, dm) => {
    const [y, m] = st.view;
    const d = new Date(Date.UTC(y + dy, m + dm, 1));
    st.view = [d.getUTCFullYear(), d.getUTCMonth()];
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.qk) {
      const v = b.dataset.qk;
      if (!isIso(v)) return finish({ start: null, end: null, time: '', word: v });
      st = { ...st, start: v, end: null, word: '', picked: true, view: viewFor(v), focus: v };
      if (!footer) return finish({ start: v, end: null, time: '', word: '' });
      draw(`[data-qk="${v}"]`);
    } else if (b.dataset.cd) {
      st = { ...pickDay(st, b.dataset.cd, { range }), view: st.view, word: '', focus: b.dataset.cd, time: el.querySelector('.pt-tmin')?.value ?? st.time };
      if (!footer && !range) return finish({ start: st.start, end: null, time: '', word: '' });
      if (!footer && range && st.end) return finish({ start: st.start, end: st.end, time: '', word: '' });
      draw(`[data-cd="${b.dataset.cd}"]`);
    } else if (b.dataset.ym) {
      st.months = !st.months;
      draw('[data-ym]');
    } else if (b.dataset.mon) {
      st.view = [st.view[0], +b.dataset.mon];
      st.months = false;
      draw('.pt-cd[tabindex="0"]');
    } else if (b.dataset.mo) {
      if (st.months) goView(Number(b.dataset.mo), 0);
      else goView(0, Number(b.dataset.mo));
      st.focus = null;
      draw(`[data-mo="${b.dataset.mo}"]`);
    } else if (b.dataset.tnow) {
      const n = now();
      const mm = Math.round(n.getMinutes() / 5) * 5;
      el.querySelector('.pt-tmin').value = parseTime(`${(n.getHours() + (mm === 60 ? 1 : 0)) % 24}:${String(mm % 60).padStart(2, '0')}`);
      draw('.pt-tmin');
    } else if (b.dataset.tclear) {
      el.querySelector('.pt-tmin').value = '';
      draw('.pt-tmin');
    } else if (b.dataset.cancel) close();
    else if (b.dataset.done) done();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Enter' && e.target.classList?.contains('pt-tmin')) {
      e.preventDefault();
      done();
      return;
    }
    const day = e.target.closest?.('.pt-cd');
    if (!day) return;
    const to = moveDay(day.dataset.cd, e.key, { shift: e.shiftKey });
    if (!to) return;
    e.preventDefault();
    st.focus = to;
    const v = viewFor(to);
    if (v[0] !== st.view[0] || v[1] !== st.view[1]) st.view = v;
    draw(`[data-cd="${to}"]`);
  });
  const away = (e) => {
    if (!el.contains(e.target) && e.target !== anchor && !anchor.contains?.(e.target)) close(false);
  };
  doc.addEventListener('pointerdown', away, true);
  (el.querySelector('.pt-cd.pt-sel') || el.querySelector('.pt-cd[tabindex="0"]') || el.querySelector('.pt-qk button'))?.focus();
  return { el, close };
}

/** What a date field shows for a value: the date in words, or the chip's label for a word value. */
export function fieldText(v, chips = []) {
  if (!v) return '';
  if (isIso(v)) return fullName(v);
  return (chips.find(([, c]) => c === v) || [])[0] || '';
}

/**
 * Turns a plain text input into the date field: it shows the date in words, takes typing (checked when the person
 * leaves the field), and opens the calendar from its button, Enter or Alt+Down. The value lives in input.dataset.value
 * ('YYYY-MM-DD', a chip word, or ''); a hidden input named like the field carries it in a form post.
 */
export function mountDateField(input, { today, chips = [], min = null, max = null, value = '', label = '', onChange = () => {}, doc = globalThis.document, win = globalThis } = {}) {
  if (!isIso(today)) throw new TypeError('mountDateField needs today as YYYY-MM-DD');
  input.type = 'text';
  input.autocomplete = 'off';
  input.placeholder ||= 'For example 5 Jan 2027';
  input.setAttribute('aria-haspopup', 'dialog');
  const wrap = doc.createElement('span');
  wrap.className = 'pt-datef';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'pt-datef-b';
  btn.setAttribute('aria-label', `Open the calendar${label ? ` for ${label}` : ''}`);
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
  wrap.appendChild(btn);
  let hidden = null;
  if (input.name) {
    hidden = doc.createElement('input');
    hidden.type = 'hidden';
    hidden.name = input.name;
    input.removeAttribute('name');
    wrap.appendChild(hidden);
  }
  const set = (v, { quiet = false } = {}) => {
    input.dataset.value = v || '';
    if (hidden) hidden.value = v || '';
    input.value = fieldText(v, chips);
    input.removeAttribute('aria-invalid');
    if (!quiet) onChange(v || '');
  };
  set(value, { quiet: true });
  const open = () =>
    openCalendar(btn, {
      today,
      min,
      max,
      chips,
      start: isIso(input.dataset.value) ? input.dataset.value : null,
      word: isIso(input.dataset.value) ? '' : input.dataset.value,
      label: label ? `Pick a date for ${label}` : 'Pick a date',
      onDone: (o) => {
        set(o.word || o.start || '');
        input.focus();
      },
      doc,
      win,
    });
  btn.addEventListener('click', open);
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' && !input.value.trim()) || (e.key === 'ArrowDown' && e.altKey)) {
      e.preventDefault();
      open();
    }
  });
  input.addEventListener('blur', () => {
    const raw = input.value.trim();
    if (raw === fieldText(input.dataset.value, chips)) return;
    const chip = chips.find(([t]) => t.toLowerCase() === raw.toLowerCase());
    if (chip) return set(chip[1]);
    const iso = parseDate(raw, today);
    if (iso === '') return set('');
    if (iso && inRange(iso, min, max)) return set(iso);
    input.setAttribute('aria-invalid', 'true');
    input.dispatchEvent(new CustomEvent('datefield:invalid', { bubbles: true, detail: { raw, reason: iso ? 'range' : 'unclear' } }));
  });
  return { set, open, get value() { return input.dataset.value || ''; } };
}
