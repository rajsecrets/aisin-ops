// The free hours grid (task T13; LOGIC.md 2.2 "Confirm a place", 5.2 rule 3, 5.4 rule 1; DECISIONS-v3 B7: Preact).
// A typical week, Monday to Sunday, in 30 minute rows from 00:00 to 24:00, in the person's own zone. Drag to paint,
// drag again (starting on a free half hour) to clear. Night rows are shaded and still selectable unless the cohort
// setting says no. A block (an unbroken run of free half hours, Sunday night running into Monday as in
// shared/time.js freeBlocks) shorter than the track's session length is flagged "Too short": it is kept, never used.
// On a phone the grid shows one day at a time behind day tabs.
//
// The value is the stored shape: slot ids in the person's zone ("tue-19:00", shared/time.js slotId), as written to
// members/{id}.availability (shared/schemas/cohort.js availabilityDoc). The grid never turns them into instants;
// the server does that per week (5.2 rule 3).
//
// No framework import here: the page passes Preact (T01 vendors it in src/static/vendor/) and shared/time.js, so the
// same file loads in the browser and in node --test.
//   import { h, render } from '/vendor/preact.mjs';
//   import { useState, useRef, useEffect, useMemo } from '/vendor/preact-hooks.mjs';
//   import * as time from '/cohort/time.js';            // shared/time.js, served (see INTEGRATION-T13.md)
//   import { createFreeHours } from '/cohort/free-hours.js';
//   const { FreeHours, FreeHoursSummary, mount } = createFreeHours({ h, render, useState, useRef, useEffect, useMemo }, time);
//   mount(el, { value, zone, sessionMinutes, nightStart, nightEnd, nightSelectable, onChange });
// Every setting (session length, night shading hours, night selectable) comes from the cohort record through
// getSetting on the page; nothing is fixed here.
//
// Accessibility (WCAG 2.2 AA): an ARIA grid with one roving tab stop. Arrow keys move, Space or Enter marks or clears
// a half hour, Shift and an arrow marks as you move, Home and End go to 00:00 and 23:30, Page Up and Page Down move
// four hours. A tap marks one half hour, the single pointer alternative to dragging (2.5.7). FreeHoursSummary lists
// the blocks with a Remove button each and an "Add a block" form with full size controls, the equivalent control
// for the small half hour rows (2.5.8). A polite live region reads the result after each change.

export const ROWS = 48; // half hours in a day
export const DAYS = 7;
export const WEEK = ROWS * DAYS; // 336, shared/schemas/cohort-limits.js MEMBER.maxSlots
export const DAY_NAMES = Object.freeze(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
export const DAY_SHORT = Object.freeze(DAY_NAMES.map((d) => d.slice(0, 3)));

const pad = (n) => String(n).padStart(2, '0');

// ---------- cells ----------
// A cell index is the slot index of shared/time.js parseSlotId: weekday * 48 + half hour, Monday 00:00 = 0.

export const cellIndex = (day, row) => day * ROWS + row;
export const cellDay = (i) => Math.floor(i / ROWS);
export const cellRow = (i) => i % ROWS;
// "19:00", "19:30"; row 48 is "24:00", the end of the day
export const rowLabel = (r) => `${pad(Math.floor(r / 2))}:${r % 2 ? '30' : '00'}`;

export function toIndexSet(slots, time) {
  const out = new Set();
  for (const id of slots || []) out.add(time.parseSlotId(id).index);
  return out;
}

export function toSlots(set, time) {
  const all = time.allSlots();
  return [...set].sort((a, b) => a - b).map((i) => all[i]);
}

// Which of the 48 rows are night, from the quiet hours setting ('22:00' to '07:00' runs over midnight). Missing or
// equal times: no night rows.
export function nightRows(start, end, time) {
  const rows = new Array(ROWS).fill(false);
  if (!start || !end) return rows;
  const toMin = (t) => {
    const { hour, minute } = time.parseHHMM(t);
    return hour * 60 + minute;
  };
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return rows;
  for (let r = 0; r < ROWS; r++) {
    const m = r * 30;
    rows[r] = s < e ? m >= s && m < e : m >= s || m < e;
  }
  return rows;
}

// Every cell in the rectangle between two cells (days and rows, like a drag across the week)
export function rectangle(a, b) {
  const d0 = Math.min(cellDay(a), cellDay(b));
  const d1 = Math.max(cellDay(a), cellDay(b));
  const r0 = Math.min(cellRow(a), cellRow(b));
  const r1 = Math.max(cellRow(a), cellRow(b));
  const out = [];
  for (let d = d0; d <= d1; d++) for (let r = r0; r <= r1; r++) out.push(cellIndex(d, r));
  return out;
}

// A new set with the cells marked ('paint') or cleared ('clear'). Blocked cells (night when night is not
// selectable) are never marked; clearing them is always allowed.
export function applyPaint(set, cells, mode, blocked = () => false) {
  const out = new Set(set);
  for (const i of cells) {
    if (i < 0 || i >= WEEK) continue;
    if (mode === 'paint') {
      if (!blocked(i)) out.add(i);
    } else out.delete(i);
  }
  return out;
}

// ---------- blocks ----------

// Unbroken runs of marked cells on the weekly wall clock, Sunday 23:30 running into Monday 00:00 (as freeBlocks
// joins them), sorted by start: [{ start, len }]. A fully marked week is one run of 336 from Monday 00:00.
export function runs(set) {
  if (set.size >= WEEK) return [{ start: 0, len: WEEK }];
  const out = [];
  for (let i = 0; i < WEEK; i++) {
    if (!set.has(i) || set.has((i + WEEK - 1) % WEEK)) continue;
    let len = 1;
    while (set.has((i + len) % WEEK)) len++;
    out.push({ start: i, len });
  }
  return out;
}

// "30 minutes", "1 hour", "1 hour 30 minutes", "3 hours"
export function durationText(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts = [];
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  if (m || !h) parts.push(`${m} minutes`);
  return parts.join(' ');
}

// The clock times of a run: from, to ("24:00" when it ends at midnight on its own day) and the end day when it is
// another day
export function runTimes({ start, len }) {
  const day = cellDay(start);
  const row = cellRow(start);
  if (len >= WEEK) return { day, from: rowLabel(0), to: rowLabel(ROWS), endDay: DAYS - 1, sameDay: false, wholeWeek: true };
  const sameDay = row + len <= ROWS;
  const end = start + len;
  if (sameDay) return { day, from: rowLabel(row), to: rowLabel(row + len), endDay: day, sameDay };
  return { day, from: rowLabel(row), to: rowLabel(end % ROWS), endDay: cellDay(end % WEEK), sameDay };
}

// One block, ready to show: { start, len, minutes, tooShort, label ("Tue 19:00 to 22:00", "Tue 23:00 to Wed 01:00"),
// times ("19:00 to 22:00"), duration ("3 hours") }. Without a session length nothing is too short.
export function describeRun(run, sessionMinutes) {
  const t = runTimes(run);
  const minutes = run.len * 30;
  const label = t.wholeWeek
    ? 'Every hour of the week'
    : `${DAY_SHORT[t.day]} ${t.from} to ${t.sameDay ? '' : `${DAY_SHORT[t.endDay]} `}${t.to}`;
  return {
    start: run.start,
    len: run.len,
    minutes,
    tooShort: Number.isFinite(sessionMinutes) && sessionMinutes > 0 ? minutes < sessionMinutes : false,
    label,
    times: `${t.from} to ${t.to}`,
    duration: durationText(minutes),
  };
}

// Split a run at midnight into one piece per day column: [{ day, a, b, first }] with rows a (inclusive) to b
export function segments({ start, len }) {
  const out = [];
  let pos = start;
  let left = len;
  while (left > 0) {
    const i = pos % WEEK;
    const r = cellRow(i);
    const take = Math.min(ROWS - r, left);
    out.push({ day: cellDay(i), a: r, b: r + take, first: pos === start });
    pos += take;
    left -= take;
  }
  return out;
}

export const inRun = (run, i) => (i - run.start + WEEK) % WEEK < run.len;

// Blocks, counts and a per day status for the tabs: 'ok' (a block that fits a session touches the day), 'warn' (only
// too short ones) or ''.
export function summarize(set, sessionMinutes) {
  const blocks = runs(set).map((r) => describeRun(r, sessionMinutes));
  const days = new Array(DAYS).fill('');
  for (const b of blocks) {
    for (const s of segments(b)) {
      if (!b.tooShort) days[s.day] = 'ok';
      else if (!days[s.day]) days[s.day] = 'warn';
    }
  }
  const tooShort = blocks.filter((b) => b.tooShort).length;
  return { blocks, usable: blocks.length - tooShort, tooShort, days, empty: set.size === 0 };
}

// The rule (owner answer 2, 3 Nov 2026): on every day a person marks, at least one unbroken block as long as the cohort's
// session length (getSetting(cohort, 'sessionLengthMin'), 2 hours is only the default, so it always comes in as
// sessionMinutes). A marked day with no such block gets a warning on that day; submit needs at least one day with one.
export function dayWarnings(days) {
  return days.map((s, d) => (s === 'warn' ? { day: d, name: DAY_NAMES[d] } : null)).filter(Boolean);
}
export const canSubmit = (set, sessionMinutes) => (Number.isFinite(sessionMinutes) && sessionMinutes > 0 ? summarize(set, sessionMinutes).usable > 0 : set.size > 0);
export const canSubmitSlots = (slots, sessionMinutes, time) => canSubmit(toIndexSet(slots, time), sessionMinutes);

// ---------- words (plain, no dashes; a page may pass its own) ----------

export const STRINGS = {
  gridLabel: (zone) => `Your free hours, Monday to Sunday, in half hours${zone ? `, times in ${zone}` : ''}`,
  keys: 'Arrow keys move. Space marks or clears a half hour. Shift and an arrow key marks as you move.',
  days: 'Days of the week',
  free: 'Free',
  tooShort: 'Too short',
  night: (selectable) => (selectable ? 'Night, you can still mark it' : 'Night, cannot be marked'),
  sessionsAre: (min) => `Sessions are ${durationText(min)}`,
  dayStatus: (s) => (s === 'ok' ? ', has a block that fits' : s === 'warn' ? ', only blocks that are too short' : ''),
  hintPhone: 'Tap or drag to mark your free hours. To scroll, drag on the hour labels.',
  dayWarn: (min) => `Mark at least ${durationText(min)} in one go on this day`,
  submitNeeds: (min) => `Mark at least ${durationText(min)} in one go on one day to continue`,
  fits: (n) => (n === 0 ? 'No block fits a session yet' : n === 1 ? '1 block fits a session' : `${n} blocks fit a session`),
  status: (s) =>
    s.empty
      ? 'No free hours marked.'
      : `${STRINGS.fits(s.usable)}.${s.tooShort ? ` ${s.tooShort} ${s.tooShort === 1 ? 'is' : 'are'} too short.` : ''}`,
  remove: (label) => `Remove ${label}`,
  removeShort: 'Remove',
  add: 'Add a block',
  day: 'Day',
  from: 'From',
  to: 'To',
  addButton: 'Add',
  none: 'No free hours yet. Paint them on the grid or add a block here.',
};

// ---------- the components ----------

const MOON_PATH = 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z';
let uid = 0;

// ui: { h, render, useState, useRef, useEffect, useMemo } from Preact and preact/hooks. time: shared/time.js.
export function createFreeHours(ui, time) {
  const { h, useState, useRef, useEffect, useMemo } = ui;
  const moon = () =>
    h('svg', { class: 'fhg-moon', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, h('path', { d: MOON_PATH }));
  const zoneName = (p) => p.zoneLabel || (p.zone ? time.zoneAbbr(p.now ?? Date.now(), p.zone) : '');

  function FreeHours(props) {
    const {
      value = [],
      onChange,
      sessionMinutes,
      nightStart,
      nightEnd,
      nightSelectable = true,
      layout = 'auto', // 'auto' (day by day below the breakpoint), 'week' or 'day'
      breakpoint = 640,
      disabled = false,
      legend = true,
    } = props;
    const S = { ...STRINGS, ...props.strings };
    const zone = zoneName(props);
    const valueKey = (value || []).join(',');

    const [sel, setSel] = useState(() => toIndexSet(value, time));
    const [drag, setDrag] = useState(null); // { anchor, cursor, mode }
    const [focus, setFocus] = useState(() => {
      const first = Math.min(...toIndexSet(value, time));
      return Number.isFinite(first) ? first : cellIndex(props.startDay || 0, 18);
    });
    const [day, setDay] = useState(() => props.startDay || 0);
    const [narrow, setNarrow] = useState(false);
    const [tip, setTip] = useState(-1);
    const gridRef = useRef(null);
    const dragRef = useRef(null);
    const moved = useRef(false);
    const ids = useRef(null);
    if (!ids.current) ids.current = { keys: `fhg-keys-${++uid}` };

    useEffect(() => setSel(toIndexSet(value, time)), [valueKey]);
    useEffect(() => {
      if (layout !== 'auto' || typeof matchMedia !== 'function') return undefined;
      const mq = matchMedia(`(max-width: ${breakpoint}px)`);
      const on = () => setNarrow(mq.matches);
      on();
      mq.addEventListener?.('change', on);
      return () => mq.removeEventListener?.('change', on);
    }, [layout, breakpoint]);
    // keyed on the cursor: the render commit() causes (Shift plus an arrow) must not clear the flag before the focus
    // change itself renders, or focus stays one cell behind (A11Y F-03)
    useEffect(() => {
      if (!moved.current) return;
      moved.current = false;
      gridRef.current?.querySelector?.(`[data-i="${focus}"]`)?.focus();
    }, [focus]);

    const compact = layout === 'day' || (layout === 'auto' && narrow);
    const night = useMemo(() => nightRows(nightStart, nightEnd, time), [nightStart, nightEnd]);
    const blocked = (i) => !nightSelectable && night[cellRow(i)];
    const shown = drag ? applyPaint(sel, rectangle(drag.anchor, drag.cursor), drag.mode, blocked) : sel;
    const sum = summarize(shown, sessionMinutes);
    const saved = drag ? summarize(sel, sessionMinutes) : sum;
    const days = compact ? [day] : [0, 1, 2, 3, 4, 5, 6];
    const warns = dayWarnings(saved.days).filter((w) => !compact || w.day === day);
    const ok = canSubmit(sel, sessionMinutes);
    // the page enables Submit from this (owner answer 2): { canSubmit, warnDays: [0..6] }
    const statusKey = `${ok}|${dayWarnings(summarize(sel, sessionMinutes).days).map((w) => w.day)}`;
    useEffect(() => props.onStatus?.({ canSubmit: ok, warnDays: dayWarnings(summarize(sel, sessionMinutes).days).map((w) => w.day) }), [statusKey]);
    const tabCell = compact && cellDay(focus) !== day ? cellIndex(day, cellRow(focus)) : focus;

    const commit = (next, touched) => {
      setSel(next);
      const b = summarize(next, sessionMinutes).blocks.find((x) => inRun(x, touched));
      setTip(b?.tooShort ? b.start : -1);
      onChange?.(toSlots(next, time));
    };

    // pointer: mouse, pen and touch alike. A tap is a drag of one cell.
    const cellAt = (el) => {
      const c = el?.closest?.('[data-i]');
      return c && gridRef.current?.contains(c) ? Number(c.getAttribute('data-i')) : -1;
    };
    const onPointerDown = (e) => {
      if (disabled || (e.button !== undefined && e.button > 0)) return;
      const i = cellAt(e.target);
      if (i < 0) return;
      const mode = sel.has(i) ? 'clear' : 'paint';
      if (mode === 'paint' && blocked(i)) return;
      e.preventDefault();
      gridRef.current?.setPointerCapture?.(e.pointerId);
      const d = { anchor: i, cursor: i, mode };
      dragRef.current = d;
      setDrag(d);
      setFocus(i);
    };
    const onPointerMove = (e) => {
      const d = dragRef.current;
      if (!d || typeof document === 'undefined') return;
      const i = cellAt(document.elementFromPoint(e.clientX, e.clientY));
      if (i < 0 || i === d.cursor) return;
      const n = { ...d, cursor: compact ? cellIndex(cellDay(d.anchor), cellRow(i)) : i };
      dragRef.current = n;
      setDrag(n);
    };
    const onPointerUp = () => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      setDrag(null);
      setFocus(d.cursor);
      commit(applyPaint(sel, rectangle(d.anchor, d.cursor), d.mode, blocked), d.cursor);
    };
    const onPointerCancel = () => {
      dragRef.current = null;
      setDrag(null);
    };

    // keyboard
    const step = (i, key) => {
      let d = cellDay(i);
      let r = cellRow(i);
      if (key === 'ArrowUp') r = Math.max(0, r - 1);
      else if (key === 'ArrowDown') r = Math.min(ROWS - 1, r + 1);
      else if (key === 'ArrowLeft') d = Math.max(0, d - 1);
      else if (key === 'ArrowRight') d = Math.min(DAYS - 1, d + 1);
      else if (key === 'Home') r = 0;
      else if (key === 'End') r = ROWS - 1;
      else if (key === 'PageUp') r = Math.max(0, r - 8);
      else if (key === 'PageDown') r = Math.min(ROWS - 1, r + 8);
      else return -1;
      return cellIndex(d, r);
    };
    const onKeyDown = (e) => {
      if (disabled) return;
      const i = tabCell;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        const mode = sel.has(i) ? 'clear' : 'paint';
        if (mode === 'paint' && blocked(i)) return;
        commit(applyPaint(sel, [i], mode), i);
        return;
      }
      const j = step(i, e.key);
      if (j < 0) return;
      e.preventDefault();
      if (e.shiftKey && j !== i) commit(applyPaint(sel, [i, j], sel.has(i) ? 'paint' : 'clear', blocked), j);
      moved.current = true;
      setFocus(j);
      if (compact) setDay(cellDay(j));
    };

    const pickDay = (d) => {
      setDay(d);
      setFocus(cellIndex(d, cellRow(focus)));
    };

    // ---- render ----
    const kids = [];
    if (compact) {
      kids.push(
        h(
          'div',
          { class: 'fhg-tabs', role: 'group', 'aria-label': S.days },
          DAY_NAMES.map((name, d) =>
            h(
              'button',
              {
                type: 'button',
                key: name,
                class: `fhg-tab${d === day ? ' on' : ''}`,
                'aria-pressed': d === day ? 'true' : 'false',
                'aria-label': name + S.dayStatus(saved.days[d]),
                disabled,
                onClick: () => pickDay(d),
              },
              h('span', { 'aria-hidden': 'true' }, name.slice(0, 1)),
              saved.days[d] ? h('i', { class: `fhg-dot ${saved.days[d]}`, 'aria-hidden': 'true' }) : null,
            ),
          ),
        ),
        h('div', { class: 'fhg-dayhead' }, h('span', { class: 'fhg-dayname' }, DAY_NAMES[day]), zone ? h('span', { class: 'fhg-zone' }, zone) : null),
      );
    }

    const cells = [];
    cells.push(
      h(
        'div',
        { role: 'row', class: 'fhg-r', key: 'head' },
        h('span', { role: 'columnheader', class: 'fhg-zone fhg-corner', style: { gridRow: '1', gridColumn: '1' } }, zone ? h('span', null, zone) : null),
        days.map((d, k) =>
          h(
            'span',
            { role: 'columnheader', key: d, class: 'fhg-dh', style: { gridRow: '1', gridColumn: String(k + 2) } },
            h('span', { 'aria-hidden': 'true' }, DAY_SHORT[d]),
            h('span', { class: 'vh' }, DAY_NAMES[d] + (saved.days[d] === 'warn' ? `. ${S.dayWarn(sessionMinutes)}` : '')),
            saved.days[d] === 'warn' ? h('i', { class: 'fhg-dot warn', 'aria-hidden': 'true' }) : null,
          ),
        ),
      ),
    );
    for (let r = 0; r < ROWS; r++) {
      const n = night[r];
      const edge = n && (r === 0 || !night[r - 1]);
      cells.push(
        h(
          'div',
          { role: 'row', class: 'fhg-r', key: r },
          h(
            'span',
            { role: 'rowheader', class: `fhg-rh${r % 2 ? ' fhg-half' : ''}${n ? ' fhg-n' : ''}`, style: { gridRow: String(r + 2), gridColumn: '1' } },
            r % 2 === 0 && edge ? moon() : null,
            h('span', { class: r % 2 ? 'vh' : 'fhg-t' }, rowLabel(r)),
          ),
          days.map((d, k) => {
            const i = cellIndex(d, r);
            const on = shown.has(i);
            const off = blocked(i);
            return h('div', {
              role: 'gridcell',
              key: i,
              'data-i': String(i),
              class: `fhg-c${r % 2 ? ' fhg-half' : ''}${n ? ' fhg-n' : ''}${on ? ' on' : ''}${off ? ' off' : ''}`,
              style: { gridRow: String(r + 2), gridColumn: String(k + 2) },
              tabIndex: i === tabCell ? 0 : -1,
              'aria-selected': on ? 'true' : 'false',
              'aria-disabled': off || disabled ? 'true' : undefined,
              'aria-label': `${DAY_NAMES[d]} ${rowLabel(r)} to ${rowLabel(r + 1)}`,
            });
          }),
        ),
      );
    }
    // blocks sit on top of the cells (pointer-events: none), one piece per day column
    for (const b of sum.blocks) {
      for (const s of segments(b)) {
        const k = days.indexOf(s.day);
        if (k < 0) continue;
        const rows = s.b - s.a;
        const showTip = !drag && b.tooShort && s.first && tip === b.start;
        cells.push(
          h(
            'div',
            {
              key: `b${b.start}-${s.day}`,
              class: `fhg-blk${b.tooShort ? ' warn' : ''}${rows < 3 ? ' fhg-sm' : ''}${s.first ? '' : ' fhg-cont'}`,
              'aria-hidden': 'true',
              style: { gridRow: `${s.a + 2} / ${s.b + 2}`, gridColumn: String(k + 2) },
            },
            s.first ? h('b', null, b.times) : null,
            s.first && rows >= 3 ? h('span', null, b.duration) : null,
            s.first && b.tooShort && rows < 3 ? h('span', { class: 'vh' }, S.tooShort) : null,
            showTip ? h('span', { class: 'fhg-tip' }, h('b', null, S.tooShort), S.sessionsAre(sessionMinutes)) : null,
          ),
        );
      }
    }

    kids.push(
      h(
        'div',
        {
          ref: gridRef,
          class: 'fhg-grid',
          role: 'grid',
          'aria-label': S.gridLabel(zone),
          'aria-multiselectable': 'true',
          'aria-describedby': ids.current.keys,
          'aria-disabled': disabled ? 'true' : undefined,
          style: { '--fhg-cols': String(days.length) },
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onPointerCancel,
          onLostPointerCapture: onPointerUp,
          onKeyDown,
        },
        cells,
      ),
      h('p', { id: ids.current.keys, class: 'vh' }, S.keys),
    );
    if (compact) kids.push(h('p', { class: 'fhg-hint' }, S.hintPhone));
    if (legend) {
      kids.push(
        h(
          'ul',
          { class: 'fhg-legend' },
          h('li', null, h('i', { class: 'fhg-key f', 'aria-hidden': 'true' }), S.free),
          Number.isFinite(sessionMinutes) ? h('li', null, h('i', { class: 'fhg-key w', 'aria-hidden': 'true' }), S.tooShort) : null,
          night.some(Boolean) ? h('li', null, h('i', { class: 'fhg-key n', 'aria-hidden': 'true' }), S.night(nightSelectable)) : null,
        ),
      );
    }
    if (warns.length && Number.isFinite(sessionMinutes)) {
      kids.push(
        h(
          'ul',
          { class: 'fhg-warns' },
          warns.map((w) => h('li', { key: w.day, class: 'fhg-warn' }, h('i', { class: 'fhg-cdot', 'aria-hidden': 'true' }), compact ? null : h('b', null, `${w.name}. `), S.dayWarn(sessionMinutes))),
        ),
      );
    }
    kids.push(h('p', { class: 'vh', role: 'status', 'aria-live': 'polite' }, S.status(saved)));

    return h('div', { class: `fh${compact ? ' fhg-compact' : ''}${disabled ? ' fhg-disabled' : ''}` }, kids);
  }

  // The list beside the grid: "3 blocks fit a session", each block with its length or "Too short", a Remove button
  // per block, and the "Add a block" form (full size controls; the equivalent of painting for 2.5.8). Without
  // onChange it is a plain read-only list.
  function FreeHoursSummary(props) {
    const { value = [], onChange, sessionMinutes, nightStart, nightEnd, nightSelectable = true, disabled = false } = props;
    const S = { ...STRINGS, ...props.strings };
    const zone = zoneName(props);
    const set = toIndexSet(value, time);
    const sum = summarize(set, sessionMinutes);
    const night = useMemo(() => nightRows(nightStart, nightEnd, time), [nightStart, nightEnd]);
    const blocked = (i) => !nightSelectable && night[cellRow(i)];
    const [form, setForm] = useState({ day: 0, from: 38, to: 42 });
    const ids = useRef(null);
    if (!ids.current) ids.current = `fhg-add-${++uid}`;
    const save = (next) => onChange?.(toSlots(next, time));
    const range = (d, a, b) => Array.from({ length: Math.max(0, b - a) }, (_, k) => cellIndex(d, a + k));
    const allIn = (b) => Array.from({ length: b.len }, (_, k) => (b.start + k) % WEEK);
    const opt = (v, text) => [v, text];
    const fromRows = Array.from({ length: ROWS }, (_, r) => r).filter((r) => nightSelectable || !night[r]);
    const toFrom = Math.min(form.to, ROWS) > form.from ? form.to : form.from + 1;

    const kids = [
      h('p', { class: `fhg-chip ${sum.usable ? 'ok' : 'none'}` }, h('i', { class: 'fhg-cdot', 'aria-hidden': 'true' }), S.fits(sum.usable)),
    ];
    if (sum.empty) kids.push(h('p', { class: 'fhg-none' }, S.none));
    else {
      kids.push(
        h(
          'ul',
          { class: 'fhg-list' },
          sum.blocks.map((b) =>
            h(
              'li',
              { key: b.start },
              h('span', { class: 'fhg-lab' }, `${b.label}${zone ? ` ${zone}` : ''}`),
              b.tooShort
                ? h('span', { class: 'fhg-chip warn' }, h('i', { class: 'fhg-cdot', 'aria-hidden': 'true' }), S.tooShort)
                : h('span', { class: 'fhg-val' }, b.duration),
              onChange
                ? h('button', { type: 'button', class: 'fhg-rm', disabled, 'aria-label': S.remove(b.label), onClick: () => save(applyPaint(set, allIn(b), 'clear')) }, S.removeShort)
                : null,
            ),
          ),
        ),
      );
    }
    if (onChange) {
      // the kit menu (ui/select.js: a button with data-opts that the page's /ui/select.js opens), never the browser's
      // own list (owner, 25 Nov 2026). Picking fires change on the button, so the value is read the same way.
      const field = (key, label, options) => {
        const value = String(key === 'to' ? toFrom : form[key]);
        const shown = (options.find(([v]) => String(v) === value) || options[0] || ['', ''])[1];
        return h(
          'label',
          { class: 'fhg-field' },
          h('span', null, label),
          h(
            'button',
            {
              type: 'button',
              class: 'pt-pick',
              disabled,
              value,
              'aria-haspopup': 'listbox',
              'aria-expanded': 'false',
              'data-opts': JSON.stringify({ o: options.map(([v, text]) => ({ value: String(v), label: text })) }),
              onChange: (e) => setForm({ ...form, [key]: Number(e.currentTarget.value) }),
            },
            h('span', { class: 'pt-pick-v' }, shown),
            h('svg', { class: 'pt-pick-i', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, h('path', { d: 'm7 10 5 5 5-5' })),
          ),
        );
      };
      kids.push(
        h(
          'details',
          { class: 'fhg-add' },
          h('summary', null, S.add),
          h(
            'div',
            { class: 'fhg-addrow', id: ids.current },
            field('day', S.day, DAY_NAMES.map((n, d) => opt(d, n))),
            field('from', S.from, fromRows.map((r) => opt(r, rowLabel(r)))),
            field(
              'to',
              S.to,
              Array.from({ length: ROWS - form.from }, (_, k) => form.from + 1 + k).map((r) => opt(r, rowLabel(r))),
            ),
            h(
              'button',
              { type: 'button', class: 'btn btn-secondary btn-sm', disabled, onClick: () => save(applyPaint(set, range(form.day, form.from, toFrom), 'paint', blocked)) },
              S.addButton,
            ),
          ),
        ),
      );
    }
    return h('div', { class: 'fhg-sum' }, kids);
  }

  // Render the grid into an element; update(props) re-renders with new props (for example a new session length)
  function mount(el, props) {
    let current = props;
    ui.render(h(FreeHours, current), el);
    return {
      update(next) {
        current = { ...current, ...next };
        ui.render(h(FreeHours, current), el);
      },
      unmount() {
        ui.render(null, el);
      },
    };
  }

  return { FreeHours, FreeHoursSummary, mount };
}
