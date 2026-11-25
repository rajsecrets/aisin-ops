// Tests for the free hours grid (task T13). node --test. Runs here or after the coordinator moves it to
// test/cohort-free-hours.test.mjs: the repo root is found by walking up to shared/time.js.
// The component is rendered with a tiny stand-in for Preact (h plus a hooks runtime), so no npm package is needed.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

let root = dirname(fileURLToPath(import.meta.url));
while (!existsSync(join(root, 'shared', 'time.js'))) {
  const up = dirname(root);
  if (up === root) throw new Error('repo root not found');
  root = up;
}
const time = await import(pathToFileURL(join(root, 'shared', 'time.js')).href);
const fh = await import(pathToFileURL(join(root, 'web', 'src', 'static', 'cohort', 'free-hours.js')).href);
const { readFileSync } = await import('node:fs');

const idx = (id) => time.parseSlotId(id).index;
const set = (...ids) => new Set(ids.map(idx));
const range = (day, from, to) => {
  const out = [];
  const a = fh.cellIndex(day, from);
  for (let i = a; i < fh.cellIndex(day, to); i++) out.push(time.allSlots()[i]);
  return out;
};
// Tue 19:00 to 22:00 (3 hours), Wed 20:00 to 21:00 (1 hour)
const TUE = range(1, 38, 44);
const WED = range(2, 40, 42);

// ---------- pure logic ----------

test('slot ids round trip through cell indexes', () => {
  const s = fh.toIndexSet(['tue-19:00', 'mon-00:00', 'sun-23:30'], time);
  assert.deepEqual([...s].sort((a, b) => a - b), [0, 86, 335]);
  assert.deepEqual(fh.toSlots(s, time), ['mon-00:00', 'tue-19:00', 'sun-23:30']);
  assert.equal(fh.WEEK, 336);
});

test('row labels run from 00:00 to 24:00 in half hours', () => {
  assert.equal(fh.rowLabel(0), '00:00');
  assert.equal(fh.rowLabel(39), '19:30');
  assert.equal(fh.rowLabel(48), '24:00');
});

test('night rows follow the quiet hours, over midnight or not', () => {
  const n = fh.nightRows('22:00', '07:00', time);
  assert.equal(n.filter(Boolean).length, 18);
  assert.ok(n[0] && n[13] && !n[14] && !n[43] && n[44] && n[47]);
  const m = fh.nightRows('01:00', '05:30', time);
  assert.ok(!m[1] && m[2] && m[10] && !m[11]);
  assert.equal(fh.nightRows(undefined, '07:00', time).some(Boolean), false);
  assert.equal(fh.nightRows('07:00', '07:00', time).some(Boolean), false);
});

test('a drag rectangle covers every day and row between the two cells', () => {
  const r = fh.rectangle(fh.cellIndex(3, 40), fh.cellIndex(1, 38));
  assert.equal(r.length, 3 * 3);
  assert.ok(r.includes(fh.cellIndex(2, 39)));
});

test('paint marks, clear clears, blocked cells are never marked', () => {
  const s = fh.applyPaint(new Set(), [1, 2, 3], 'paint', (i) => i === 2);
  assert.deepEqual([...s], [1, 3]);
  assert.deepEqual([...fh.applyPaint(s, [1, 2], 'clear')], [3]);
  assert.deepEqual([...fh.applyPaint(new Set(), [-1, 336], 'paint')], []);
});

test('runs join across midnight and from Sunday night into Monday', () => {
  const s = set('tue-23:00', 'tue-23:30', 'wed-00:00', 'wed-00:30', 'sun-23:30', 'mon-00:00', 'thu-10:00');
  const r = fh.runs(s);
  assert.deepEqual(r, [
    { start: idx('tue-23:00'), len: 4 },
    { start: idx('thu-10:00'), len: 1 },
    { start: idx('sun-23:30'), len: 2 },
  ]);
  const full = new Set(Array.from({ length: 336 }, (_, i) => i));
  assert.deepEqual(fh.runs(full), [{ start: 0, len: 336 }]);
  assert.equal(fh.describeRun(fh.runs(full)[0], 120).label, 'Every hour of the week');
});

test('blocks shorter than the session length are flagged Too short', () => {
  const s = fh.summarize(fh.toIndexSet([...TUE, ...WED], time), 120);
  assert.equal(s.usable, 1);
  assert.equal(s.tooShort, 1);
  assert.deepEqual(
    s.blocks.map((b) => [b.label, b.duration, b.tooShort]),
    [
      ['Tue 19:00 to 22:00', '3 hours', false],
      ['Wed 20:00 to 21:00', '1 hour', true],
    ],
  );
  assert.deepEqual(s.days, ['', 'ok', 'warn', '', '', '', '']);
  // exactly one session long is enough; a longer session length flags it
  assert.equal(fh.summarize(fh.toIndexSet(range(0, 20, 24), time), 120).usable, 1);
  assert.equal(fh.summarize(fh.toIndexSet(range(0, 20, 24), time), 150).tooShort, 1);
  // no session length: nothing is flagged
  assert.equal(fh.summarize(fh.toIndexSet(WED, time), undefined).tooShort, 0);
});

test('a block over midnight counts its whole length and labels both days', () => {
  const s = fh.summarize(set('tue-23:00', 'tue-23:30', 'wed-00:00', 'wed-00:30'), 120);
  assert.equal(s.blocks[0].label, 'Tue 23:00 to Wed 01:00');
  assert.equal(s.blocks[0].tooShort, false);
  assert.deepEqual(s.days.slice(1, 3), ['ok', 'ok']);
  assert.deepEqual(fh.segments(s.blocks[0]), [
    { day: 1, a: 46, b: 48, first: true },
    { day: 2, a: 0, b: 2, first: false },
  ]);
  const late = fh.summarize(fh.toIndexSet(range(4, 44, 48), time), 120);
  assert.equal(late.blocks[0].label, 'Fri 22:00 to 24:00');
});

test('durations read in plain words', () => {
  assert.equal(fh.durationText(30), '30 minutes');
  assert.equal(fh.durationText(60), '1 hour');
  assert.equal(fh.durationText(90), '1 hour 30 minutes');
  assert.equal(fh.durationText(180), '3 hours');
});

test('status words for the live region', () => {
  assert.equal(fh.STRINGS.status(fh.summarize(new Set(), 120)), 'No free hours marked.');
  assert.equal(fh.STRINGS.status(fh.summarize(fh.toIndexSet([...TUE, ...WED], time), 120)), '1 block fits a session. 1 is too short.');
});

// ---------- the component, through a stand-in for Preact ----------

const flat = (c) => (Array.isArray(c) ? c.flatMap(flat) : c == null || c === false ? [] : [c]);
const h = (type, props, ...children) => ({ type, props: props || {}, children: flat(children) });
function harness(Component, props) {
  const slots = [];
  let at = 0;
  let tree;
  const effects = [];
  const ui = {
    h,
    useState(init) {
      const i = at++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    useRef(v) {
      const i = at++;
      if (!(i in slots)) slots[i] = { current: v };
      return slots[i];
    },
    useMemo(f) {
      at++;
      return f();
    },
    useEffect(f, deps) {
      const i = at++;
      const key = deps ? JSON.stringify(deps) : null;
      if (key === null || slots[i] !== key) {
        slots[i] = key ?? slots[i];
        effects.push(f);
      }
    },
  };
  const api = {
    ui,
    render(p = props) {
      props = p;
      at = 0;
      tree = Component(props);
      while (effects.length) effects.shift()();
      return tree;
    },
    get tree() {
      return tree;
    },
  };
  return api;
}
const walk = (n, f, out = []) => {
  if (n && typeof n === 'object') {
    if (f(n)) out.push(n);
    for (const c of n.children || []) walk(c, f, out);
  }
  return out;
};
const text = (n) => (typeof n === 'string' || typeof n === 'number' ? String(n) : (n.children || []).map(text).join(''));

function setup(props) {
  let hx;
  const lazy = {
    h,
    useState: (...a) => hx.ui.useState(...a),
    useRef: (...a) => hx.ui.useRef(...a),
    useMemo: (...a) => hx.ui.useMemo(...a),
    useEffect: (...a) => hx.ui.useEffect(...a),
  };
  const { FreeHours, FreeHoursSummary } = fh.createFreeHours(lazy, time);
  hx = harness(props.summary ? FreeHoursSummary : FreeHours, props);
  hx.render();
  return hx;
}
const base = { zone: 'Asia/Kolkata', now: Date.UTC(2026, 10, 3), sessionMinutes: 120, nightStart: '22:00', nightEnd: '07:00', layout: 'week' };

test('the week grid: 7 days x 48 half hours, zone name, night shaded, ARIA grid', () => {
  const hx = setup({ ...base, value: [...TUE, ...WED] });
  const grid = walk(hx.tree, (n) => n.props.role === 'grid')[0];
  assert.match(grid.props['aria-label'], /times in IST/);
  const cells = walk(grid, (n) => n.props.role === 'gridcell');
  assert.equal(cells.length, 336);
  assert.equal(walk(grid, (n) => n.props.role === 'rowheader').length, 48);
  assert.equal(cells.filter((c) => c.props['aria-selected'] === 'true').length, 8);
  assert.equal(cells.filter((c) => /fhg-n/.test(c.props.class)).length, 7 * 18);
  assert.equal(cells.filter((c) => c.props.tabIndex === 0).length, 1, 'one roving tab stop');
  assert.equal(text(walk(grid, (n) => /fhg-corner/.test(n.props.class || ''))[0]), 'IST');
  const blocks = walk(grid, (n) => /fhg-blk/.test(n.props.class || ''));
  assert.equal(blocks.length, 2);
  assert.equal(blocks.filter((b) => /warn/.test(b.props.class)).length, 1);
  assert.equal(blocks[0].props.style.gridRow, '40 / 46');
  const status = walk(hx.tree, (n) => n.props.role === 'status')[0];
  assert.equal(text(status), '1 block fits a session. 1 is too short.');
  assert.equal(walk(hx.tree, (n) => n.type === 'svg').length, 2, 'moon at 00:00 and 22:00');
});

test('drag to paint, then the Too short tip on a short block', () => {
  let saved;
  const hx = setup({ ...base, value: [], onChange: (s) => { saved = s; } });
  const grid = () => walk(hx.tree, (n) => n.props.role === 'grid')[0];
  const ref = grid().props.ref;
  ref.current = { contains: () => true, setPointerCapture() {} };
  const el = (i) => ({ closest: () => ({ getAttribute: () => String(i) }) });
  globalThis.document = { elementFromPoint: (x) => el(x) };
  grid().props.onPointerDown({ target: el(fh.cellIndex(2, 40)), button: 0, pointerId: 1, preventDefault() {} });
  hx.render();
  grid().props.onPointerMove({ clientX: fh.cellIndex(2, 41), clientY: 0 });
  hx.render();
  assert.equal(walk(grid(), (n) => n.props['aria-selected'] === 'true').length, 2, 'preview while dragging');
  grid().props.onPointerUp({});
  hx.render();
  assert.deepEqual(saved, ['wed-20:00', 'wed-20:30']);
  const tip = walk(grid(), (n) => n.props.class === 'fhg-tip')[0];
  assert.equal(text(tip), 'Too shortSessions are 2 hours');
  // drag again from a free half hour clears
  grid().props.onPointerDown({ target: el(fh.cellIndex(2, 40)), button: 0, pointerId: 1, preventDefault() {} });
  hx.render();
  grid().props.onPointerUp({});
  hx.render();
  assert.deepEqual(saved, ['wed-20:30']);
  delete globalThis.document;
});

test('keyboard: Space marks, Shift and an arrow marks as you move', () => {
  let saved;
  const hx = setup({ ...base, value: ['mon-09:00'], onChange: (s) => { saved = s; } });
  const grid = () => walk(hx.tree, (n) => n.props.role === 'grid')[0];
  const key = (k, shiftKey = false) => {
    grid().props.onKeyDown({ key: k, shiftKey, preventDefault() {} });
    hx.render();
  };
  key('ArrowDown', true);
  key('ArrowDown', true);
  assert.deepEqual(saved, ['mon-09:00', 'mon-09:30', 'mon-10:00']);
  key('ArrowRight');
  key(' ');
  assert.deepEqual(saved, ['mon-09:00', 'mon-09:30', 'mon-10:00', 'tue-10:00']);
  key(' ');
  assert.deepEqual(saved, ['mon-09:00', 'mon-09:30', 'mon-10:00']);
});

test('night not selectable: night cells are disabled and never painted', () => {
  let saved = null;
  const hx = setup({ ...base, nightSelectable: false, value: ['mon-06:30'], onChange: (s) => { saved = s; } });
  const grid = walk(hx.tree, (n) => n.props.role === 'grid')[0];
  assert.equal(walk(grid, (n) => n.props['aria-disabled'] === 'true').length, 7 * 18);
  // the tab stop starts on the saved night cell: clearing is still allowed, marking is not
  grid.props.onKeyDown({ key: ' ', preventDefault() {} });
  hx.render();
  assert.deepEqual(saved, []);
  walk(hx.tree, (n) => n.props.role === 'grid')[0].props.onKeyDown({ key: ' ', preventDefault() {} });
  hx.render();
  assert.deepEqual(saved, [], 'not marked again');
  const legend = walk(hx.tree, (n) => n.props.class === 'fhg-legend')[0];
  assert.match(text(legend), /Night, cannot be marked/);
});

test('phone: day tabs with status dots, one day of 48 rows', () => {
  const hx = setup({ ...base, layout: 'day', startDay: 1, value: [...TUE, ...WED] });
  const tabs = walk(hx.tree, (n) => /fhg-tab\b/.test(n.props.class || ''));
  assert.equal(tabs.length, 7);
  assert.equal(tabs[1].props['aria-pressed'], 'true');
  assert.equal(tabs[1].props['aria-label'], 'Tuesday, has a block that fits');
  assert.equal(tabs[2].props['aria-label'], 'Wednesday, only blocks that are too short');
  const grid = () => walk(hx.tree, (n) => n.props.role === 'grid')[0];
  assert.equal(walk(grid(), (n) => n.props.role === 'gridcell').length, 48);
  assert.equal(grid().props.style['--fhg-cols'], '1');
  tabs[2].props.onClick();
  hx.render();
  const cells = walk(grid(), (n) => n.props.role === 'gridcell');
  assert.equal(cells[0].props['aria-label'], 'Wednesday 00:00 to 00:30');
  assert.equal(cells.filter((c) => c.props.tabIndex === 0).length, 1);
  assert.ok(walk(hx.tree, (n) => n.props.class === 'fhg-hint').length === 1);
});

test('summary: list, Remove, and Add a block (the large control equivalent)', () => {
  let saved;
  const hx = setup({ ...base, summary: true, value: [...TUE, ...WED], onChange: (s) => { saved = s; } });
  const items = walk(hx.tree, (n) => n.type === 'li');
  assert.deepEqual(items.map((li) => text(li.children[0])), ['Tue 19:00 to 22:00 IST', 'Wed 20:00 to 21:00 IST']);
  assert.equal(text(walk(hx.tree, (n) => /fhg-chip ok/.test(n.props.class || ''))[0]), '1 block fits a session');
  const rm = walk(hx.tree, (n) => n.props.class === 'fhg-rm');
  assert.equal(rm[1].props['aria-label'], 'Remove Wed 20:00 to 21:00');
  rm[1].props.onClick();
  assert.deepEqual(saved, TUE);
  const add = walk(hx.tree, (n) => n.type === 'button' && text(n) === 'Add')[0];
  add.props.onClick(); // default form: Monday 19:00 to 21:00
  assert.deepEqual(saved, [...range(0, 38, 42), ...TUE, ...WED]);
  const read = setup({ ...base, summary: true, value: [] });
  assert.equal(walk(read.tree, (n) => n.type === 'details').length, 0, 'read only without onChange');
  assert.equal(text(walk(read.tree, (n) => n.props.class === 'fhg-none')[0]).length > 0, true);
});

test('no dashes, no hard-coded dates, no framework import in the shipped files', () => {
  for (const f of ['web/src/static/cohort/free-hours.js', 'web/src/styles/free-hours.css']) {
    const s = readFileSync(join(root, f), 'utf8');
    assert.doesNotMatch(s, /[—–]/, `${f} has a long dash`);
    assert.doesNotMatch(s, /\b20\d\d-\d\d-\d\d\b/, `${f} has a date`);
    assert.doesNotMatch(s, /^import /m, `${f} imports a module`);
  }
});

// ---------- owner answer 2: a block as long as the cohort's session length on every marked day ----------

test('the rule: the number comes from the session length, in hours and minutes', () => {
  assert.equal(fh.STRINGS.dayWarn(120), 'Mark at least 2 hours in one go on this day');
  assert.equal(fh.STRINGS.dayWarn(90), 'Mark at least 1 hour 30 minutes in one go on this day');
  assert.equal(fh.STRINGS.dayWarn(60), 'Mark at least 1 hour in one go on this day');
  assert.equal(fh.STRINGS.dayWarn(180), 'Mark at least 3 hours in one go on this day');
});

test('a marked day with only short blocks is warned; a day with a full block is not; empty days are not', () => {
  const s = fh.summarize(fh.toIndexSet([...TUE, ...WED], time), 120);
  assert.deepEqual(fh.dayWarnings(s.days), [{ day: 2, name: 'Wednesday' }]);
  // the same hours with a one hour session length: nothing to warn about
  assert.deepEqual(fh.dayWarnings(fh.summarize(fh.toIndexSet([...TUE, ...WED], time), 60).days), []);
  // a longer session length flags the 3 hour block too
  assert.deepEqual(fh.dayWarnings(fh.summarize(fh.toIndexSet([...TUE], time), 240).days), [{ day: 1, name: 'Tuesday' }]);
});

test('submit needs at least one day with a full block, for the cohort session length', () => {
  assert.equal(fh.canSubmitSlots([], 120, time), false);
  assert.equal(fh.canSubmitSlots(WED, 120, time), false, '1 hour only');
  assert.equal(fh.canSubmitSlots([...WED, ...TUE], 120, time), true, 'one good day is enough, the short day only warns');
  assert.equal(fh.canSubmitSlots(TUE, 240, time), false, 'a 4 hour cohort');
  assert.equal(fh.canSubmitSlots(WED, 60, time), true, 'a 1 hour cohort');
});

test('the grid shows the warning on that day (week) and for the day shown (phone), and reports the status', () => {
  const seen = [];
  const hx = setup({ ...base, value: [...TUE, ...WED], onChange() {}, onStatus: (x) => seen.push(x) });
  assert.deepEqual(seen.at(-1), { canSubmit: true, warnDays: [2] });
  const li = walk(hx.tree, (n) => n.props.class === 'fhg-warn');
  assert.equal(li.length, 1);
  assert.equal(text(li[0]), 'Wednesday. Mark at least 2 hours in one go on this day');
  const head = walk(hx.tree, (n) => n.props.role === 'columnheader' && /Wednesday/.test(text(n)));
  assert.match(text(head[0]), /Mark at least 2 hours in one go on this day/);
  const phone = setup({ ...base, layout: 'day', startDay: 2, value: [...WED], onChange() {}, onStatus: (x) => seen.push(x) });
  assert.deepEqual(seen.at(-1), { canSubmit: false, warnDays: [2] });
  assert.equal(text(walk(phone.tree, (n) => n.props.class === 'fhg-warn')[0]), 'Mark at least 2 hours in one go on this day');
  const tue = setup({ ...base, layout: 'day', startDay: 1, value: [...TUE, ...WED], onChange() {} });
  assert.equal(walk(tue.tree, (n) => n.props.class === 'fhg-warn').length, 0, 'Tuesday has its full block');
});
