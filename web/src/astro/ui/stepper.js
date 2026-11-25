// The kit's ONE number field with minus and plus (owner, 25 Nov 2026: "you have just given the plus and minus icon, it's
// better to click and edit the number and also have plus minus"). The number is a real field: click it and type, Enter
// or leaving the field saves, Esc puts the last saved number back, Up and Down step, Page Up and Page Down step ten
// times, Home and End go to the limits. Every value is clamped to min and max and kept whole; any whole number in range
// can be typed, and minus and plus move by the step from it. The unit ("seats",
// "days") stays as a quiet grey word after the number and changes with it ("1 seat", "2 seats").
//
//   stepperHtml({ id: 'st-seats', value: 12, min: 1, max: 500, step: 1, unit: ['seat', 'seats'],
//                 label: 'Seats', labelledBy: 'row-label', data: { key: 'seats' }, cls: 'my-field', disabled: false })
//
// The input carries the id, the data-* attributes and the value, so page code reads Number(input.value) and listens for
// 'change' on it (fired once per saved change, from a tap, a key or typing). The two buttons are not Tab stops: the
// field is one stop and the arrow keys step it (the ARIA spinbutton pattern). One listener on the document serves every
// stepper on a page; setStepper(input, n) changes one from code.
import { esc } from '../../static/esc.js';

const MINUS = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 12h12"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 6v12M6 12h12"/></svg>';

/** The unit for n: a pair [one, many], a plain word (an s is added for many), or nothing. */
export function unitFor(unit, n) {
  if (!unit) return '';
  if (Array.isArray(unit)) return String(Number(n) === 1 ? unit[0] : unit[1] ?? unit[0]);
  const one = String(unit).replace(/s$/, '');
  return Number(n) === 1 ? one : `${one}s`;
}

/** What a person typed, as a number, or null when it is not one ("12", " 12 seats ", "1,000" read as 12 and 1000). */
export function parseNum(text) {
  const s = String(text ?? '').replace(/,/g, '').trim();
  const m = s.match(/^-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** n clamped to min and max and rounded to the step (counted from min). */
export function clampStep(n, { min = -Infinity, max = Infinity, step = 1 } = {}) {
  let v = Number(n);
  if (!Number.isFinite(v)) v = Number.isFinite(min) ? min : 0;
  const base = Number.isFinite(min) ? min : 0;
  if (step > 0) v = base + Math.round((v - base) / step) * step;
  v = Math.min(max, Math.max(min, v));
  return Number(v.toFixed(6));
}

const attrName = (k) => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/[^a-z0-9-]/g, '')}`;
const unitAttr = (unit) => (Array.isArray(unit) ? unit.join('|') : String(unit || ''));
const unitOf = (attr) => (attr && attr.includes('|') ? attr.split('|') : attr || '');

/** The field with its two buttons. Every value is escaped. */
export function stepperHtml(o = {}) {
  const min = Number.isFinite(Number(o.min)) ? Number(o.min) : 0;
  const max = Number.isFinite(Number(o.max)) ? Number(o.max) : 999;
  const step = Number(o.step) > 0 ? Number(o.step) : 1;
  const v = clampStep(o.value ?? min, { min, max, step: 1 });
  const u = unitFor(o.unit, v);
  const dis = !!o.disabled;
  const data = Object.entries(o.data || {}).map(([k, val]) => `${attrName(k)}="${esc(val)}"`).join(' ');
  const name = o.label && !o.labelledBy ? esc(o.label) : '';
  const input = [
    'type="text"',
    'inputmode="numeric"',
    'autocomplete="off"',
    'class="pt-stp-in"',
    o.id ? `id="${esc(o.id)}"` : '',
    o.name ? `name="${esc(o.name)}"` : '',
    'role="spinbutton"',
    `value="${esc(v)}"`,
    `aria-valuemin="${esc(min)}"`,
    `aria-valuemax="${esc(max)}"`,
    `aria-valuenow="${esc(v)}"`,
    u ? `aria-valuetext="${esc(`${v} ${u}`)}"` : '',
    name ? `aria-label="${name}"` : '',
    o.labelledBy ? `aria-labelledby="${esc(o.labelledBy)}"` : '',
    o.describedBy ? `aria-describedby="${esc(o.describedBy)}"` : '',
    `data-stp-min="${esc(min)}" data-stp-max="${esc(max)}" data-stp-step="${esc(step)}" data-stp-saved="${esc(v)}"`,
    o.unit ? `data-stp-unit="${esc(unitAttr(o.unit))}"` : '',
    `size="${Math.max(String(max).length, String(min).length, 1)}"`,
    data,
    dis ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  // the field is as wide as the largest number and the unit as wide as its longer word, so minus, the number and plus
  // never move while the number grows (12 to 120) or the unit changes (seat to seats)
  const digits = Math.min(6, Math.max(String(max).length, String(min).length, 1));
  const longUnit = o.unit ? [unitFor(o.unit, 1), unitFor(o.unit, 2)].sort((a, b) => b.length - a.length)[0] : '';
  const btn = (d, label, svg, off) => `<button type="button" class="pt-stp-b" data-stp-d="${d}" tabindex="-1" aria-label="${label}"${dis || off ? ' disabled' : ''}>${svg}</button>`;
  return `<span class="pt-stp pt-stp-w${digits}${o.cls ? ` ${esc(o.cls)}` : ''}${dis ? ' pt-stp-off' : ''}">${btn(-1, `${esc(o.lessLabel || 'One less')}`, MINUS, v <= min)}<label class="pt-stp-f"><input ${input}>${o.unit ? `<span class="pt-stp-u" aria-hidden="true" data-stp-long="${esc(longUnit)}">${esc(u)}</span>` : ''}</label>${btn(1, `${esc(o.moreLabel || 'One more')}`, PLUS, v >= max)}</span>`;
}

const limits = (input) => ({ min: Number(input.dataset.stpMin), max: Number(input.dataset.stpMax), step: Number(input.dataset.stpStep) || 1 });

/** Shows n in the field (clamped), updates the unit, the buttons and the reading for screen readers. No event. */
function show(input, n) {
  // any whole number in range can be typed; minus and plus move by the step from there
  const v = clampStep(n, { ...limits(input), step: 1 });
  input.value = String(v);
  input.setAttribute('aria-valuenow', String(v));
  const unit = unitOf(input.dataset.stpUnit);
  const u = unitFor(unit, v);
  if (u) input.setAttribute('aria-valuetext', `${v} ${u}`);
  const box = input.closest('.pt-stp');
  const ut = box?.querySelector('.pt-stp-u');
  if (ut) ut.textContent = u;
  const { min, max } = limits(input);
  for (const b of box?.querySelectorAll('.pt-stp-b') || []) b.disabled = input.disabled || (Number(b.dataset.stpD) < 0 ? v <= min : v >= max);
  return v;
}

/** Saves n: shows it and fires input and change when it differs from the last saved number. Returns the saved number. */
function save(input, n) {
  const v = show(input, n);
  if (String(v) !== input.dataset.stpSaved) {
    input.dataset.stpSaved = String(v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return v;
}

/** Changes a stepper from code, without a change event. */
export function setStepper(input, n) {
  if (!input?.classList?.contains('pt-stp-in')) return null;
  const v = show(input, n);
  input.dataset.stpSaved = String(v);
  return v;
}

/** What a typed field saves: the typed number clamped, or the last saved number when the text is not a number. */
export function typedValue(text, saved, lim) {
  const n = parseNum(text);
  return clampStep(n === null ? saved : n, { ...lim, step: 1 });
}

/** One set of listeners on the document serves every stepper. Safe to call twice. */
export function bindSteppers(doc = globalThis.document) {
  if (!doc || doc.__ptStp) return;
  doc.__ptStp = true;
  const field = (t) => t?.closest?.('.pt-stp')?.querySelector('.pt-stp-in');
  doc.addEventListener('click', (e) => {
    const b = e.target.closest?.('.pt-stp-b');
    if (!b || b.disabled) return;
    const input = field(b);
    if (!input || input.disabled) return;
    e.preventDefault();
    const cur = typedValue(input.value, Number(input.dataset.stpSaved), limits(input));
    save(input, cur + Number(b.dataset.stpD) * limits(input).step);
  });
  // a tap on the minus or plus keeps the focus where it was (the field when typing, else nothing moves)
  doc.addEventListener('mousedown', (e) => {
    if (e.target.closest?.('.pt-stp-b')) e.preventDefault();
  });
  doc.addEventListener('keydown', (e) => {
    const input = e.target;
    if (!input?.classList?.contains('pt-stp-in') || input.disabled) return;
    const lim = limits(input);
    const cur = typedValue(input.value, Number(input.dataset.stpSaved), lim);
    const by = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (by) {
      e.preventDefault();
      save(input, cur + by * lim.step);
    } else if (e.key === 'Home' && Number.isFinite(lim.min)) {
      e.preventDefault();
      save(input, lim.min);
    } else if (e.key === 'End' && Number.isFinite(lim.max)) {
      e.preventDefault();
      save(input, lim.max);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      save(input, cur);
      input.select?.();
    } else if (e.key === 'Escape') {
      if (input.value !== input.dataset.stpSaved) {
        e.preventDefault();
        e.stopPropagation();
        show(input, Number(input.dataset.stpSaved));
        input.select?.();
      }
    }
  });
  // the field's own change event (on blur after typing) is replaced by the saved, clamped one
  doc.addEventListener('change', (e) => {
    const input = e.target;
    if (!input?.classList?.contains('pt-stp-in') || !e.isTrusted) return;
    e.stopImmediatePropagation();
  }, true);
  doc.addEventListener('focusout', (e) => {
    const input = e.target;
    if (!input?.classList?.contains('pt-stp-in') || input.disabled) return;
    save(input, typedValue(input.value, Number(input.dataset.stpSaved), limits(input)));
  });
  // typing: the unit follows the number as it is typed
  doc.addEventListener('input', (e) => {
    const input = e.target;
    if (!input?.classList?.contains('pt-stp-in') || !e.isTrusted) return;
    e.stopImmediatePropagation();
    const n = parseNum(input.value);
    const ut = input.closest('.pt-stp')?.querySelector('.pt-stp-u');
    if (ut && n !== null) ut.textContent = unitFor(unitOf(input.dataset.stpUnit), n);
  }, true);
  // focus on the field selects the number, so typing replaces it
  // (the mouseup of the click that focused it would clear the selection, so that one mouseup is skipped)
  doc.addEventListener('focusin', (e) => {
    if (!e.target?.classList?.contains('pt-stp-in')) return;
    e.target.select?.();
    e.target.__stpFresh = true;
  });
  doc.addEventListener('mouseup', (e) => {
    const t = e.target;
    if (t?.__stpFresh) {
      t.__stpFresh = false;
      e.preventDefault();
    }
  });
  doc.addEventListener('keydown', (e) => {
    if (e.target?.__stpFresh) e.target.__stpFresh = false;
  }, true);
}

if (typeof document !== 'undefined') {
  bindSteppers(document);
  window.aisinStepper = { ...(window.aisinStepper || {}), stepperHtml, setStepper };
}
