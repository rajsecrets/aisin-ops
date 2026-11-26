// The new Admin (v3), Calendar with Meet inside it: the drawing and the rules (docs/build/CALENDAR-PLAN.md; design
// mockups/m22-calendar, layout 1 Programme week, with layout 3 "Time for people" as a layer you switch on).
// Pure: no DOM, no fetch, no clock reads. calendar.client.js mounts it; calendar.mock.js holds the sample.
//
// An event: { id, kind, start, end (instants, timed kinds) | allDay: true, from, to ('YYYY-MM-DD', all day kinds),
//   title, sub, who: { uid, name } (advising, check-in), with: { uid, name }, people: [{ uid, name }], track, fac: { name },
//   session, links: { doc, slides, call, notes, hack, luma, form, gate, page } (each an address) }
// Kinds: class (from Groups, never dragged here), adv (advising, drags with Undo), own (the team's own, drags with Undo),
//   luma (a hackathon from Luma, read only), phase and gate (from Hackathons), deadline, checkin.
// Kinds differ by shape: a class is a tonal block in its course colour (AGENT-GUIDE rule 12), advising carries the
// person's face, own events are outlined, Luma is an ink bar on top, a deadline or a gate a small diamond.
// Crimson only for today, the time now and what needs you.

import { esc } from '../../static/esc.js';
import { faceHtml, stackHtml } from '../ui/face.js';
import { namesText } from '../ui/people.js';
import { normaliseLink } from '../ui/link.js';
import * as T from '../meet/time.js';
import * as P from '../meet/poll.js';

export const MODES = Object.freeze(['day', 'week', 'month', 'agenda']);
export const MOVABLE = Object.freeze(['own', 'adv']);
export const TIMED = Object.freeze(['class', 'adv', 'own']);
export const H0 = 0; // the grid is the whole day, midnight to midnight (owner, 25 Nov 2026); it opens scrolled to the morning
export const H1 = 24 * 60;
export const MORNING = 8 * 60; // where the grid opens when the time now is not in view
export const PX_HOUR = 44;
export const PPM = PX_HOUR / 60;
export const SNAP = 30;
/**
 * Where the week or day grid opens (scrollTop in px), so nothing is cut at the top: the first timed event of the days in
 * view starts whole (or the morning when there is none); on a view that holds today, the current hour is whole too.
 * The top always sits on an hour line, and moves up to the start of an event it would cut while the hour still fits.
 * now: { date, min }; view: the scroller's height in px.
 */
export function openTop(m, now, view = 600) {
  const days = daysOf(m);
  const pieces = days.flatMap((d) => piecesOn(m.events, m.zone, d)).filter((p) => p.to > p.from);
  const first = pieces.length ? Math.min(...pieces.map((p) => p.from)) : MORNING;
  const hour = (min) => Math.floor(min / 60) * 60;
  let topMin = hour(Math.min(first, MORNING + 4 * 60)); // an early event wins; a day of only evening events opens at noon
  if (days.includes(now?.date)) {
    const end = hour(now.min) + 60; // the current hour, whole
    const fits = Math.floor(view / PX_HOUR) * 60; // whole hours the view shows
    if (end - topMin > fits) topMin = end - fits;
    if (end - 60 < topMin) topMin = end - 60; // the current hour comes before the first event: start there
    const cut = pieces.filter((p) => p.from < topMin && p.to > topMin).map((p) => hour(p.from));
    const up = cut.length ? Math.min(...cut) : topMin;
    if (end - up <= fits) topMin = up;
  }
  topMin = Math.max(H0, Math.min(topMin, H1 - Math.floor(view / PX_HOUR) * 60));
  // 8 px above the hour line, so the hour's label (centred on its line) is not cut either
  return Math.max(0, Math.round((topMin - H0) * PPM) - 8);
}

/** The ghost block a click on an empty slot draws: where it sits in the column and the words on it ("1 to 2 pm"). */
export const ghostOf = (min, len) => ({ top: Math.round((min - H0) * PPM) + 1, height: Math.max(18, Math.round(Math.min(len, H1 - min) * PPM) - 3), words: T.spanWords(min, Math.min(min + len, H1)) });
const MIN = T.MIN;

// ---------- icons (SF Symbols manner, 24 grid, 1.7 stroke; the same drawings as the mockup) ----------
const ICON = {
  doc: '<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z"/><path d="M14 3.5V8h4M9.5 12h5M9.5 15.5h5"/>',
  play: '<rect x="3.5" y="5" width="17" height="12" rx="2"/><path d="M8.5 21h7M12 17v4"/>',
  video: '<rect x="3.5" y="6.5" width="12" height="11" rx="2.5"/><path d="m15.5 11 5-3v8l-5-3"/>',
  out: '<path d="M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  flag: '<path d="M5.5 21V4.5M5.5 5h11l-2 4 2 4h-11"/>',
  form: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  more: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
  bolt: '<path d="M13 3 5.5 13.5H12l-1 7.5 7.5-10.5H12z"/>',
  people: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9.5" r="2.6"/><path d="M15.5 14.6c2.6.2 4.4 1.9 5 4.9"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  findtime: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="m9 15 2 2 4-4"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
};
export const ic = (k) => `<svg class="cl-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[k] || ''}</svg>`;

// ---------- the course colours (AGENT-GUIDE rule 12, the Tonal rule) ----------
export function trackOf(t) {
  const s = String(t || '').toLowerCase();
  if (/govern/.test(s) && /technical/.test(s)) return 'tag';
  if (/govern|policy/.test(s)) return 'gov';
  if (/technical|alignment|interp|evals/.test(s)) return 'tech';
  return 'none';
}

// ---------- addresses: our own paths (with the sample switch in review) or https outside ----------
export function safeHref(href, mock = false) {
  const s = String(href || '');
  if (/^\/(?![/\\])[\w\-./?=&#%]*$/.test(s)) {
    if (!mock) return s;
    const [path, hash = ''] = s.split('#');
    // a suite page opened from the Admin's sample opens as the team (walk.test.mjs), never as a guest
    const as = /^\/(?:docs|forms|slides)(?:[/?]|$)/.test(path) && !/[?&]as=/.test(path) ? '&as=admin' : '';
    return `${path}${path.includes('?') ? '&' : '?'}mock=1${as}${hash ? `#${hash}` : ''}`;
  }
  // outside addresses go through the one link check (ui/link.js), https only (night security S15)
  if (/^https:\/\//i.test(s)) {
    const n = normaliseLink(s);
    return n.ok && /^https:\/\//i.test(n.url) ? n.url : '';
  }
  return '';
}
const isOut = (href) => /^https:/i.test(href);

// ---------- days in view ----------
/** The day keys shown: one (Day), seven from Monday (Week), three on a phone (Week, a pocket diary). */
export function daysOf(m) {
  if (m.mode === 'day') return [m.anchor];
  if (m.mode === 'agenda') return Array.from({ length: 14 }, (_, i) => T.addDays(m.anchor, i));
  if (m.narrow) return [0, 1, 2].map((i) => T.addDays(m.anchor, i));
  const mon = T.mondayOf(m.anchor);
  return Array.from({ length: 7 }, (_, i) => T.addDays(mon, i));
}
/** Where Previous and Next go from the day in view. */
export function stepAnchor(m, n) {
  if (m.mode === 'day') return T.addDays(m.anchor, n);
  if (m.mode === 'agenda') return T.addDays(m.anchor, 14 * n);
  if (m.mode === 'month') {
    const { y, m: mo } = T.kp(m.anchor);
    return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 10);
  }
  return T.addDays(m.anchor, (m.narrow ? 3 : 7) * n);
}
/** The title: "November 2026", or "November and December 2026" for a week across months. */
export function titleOf(m) {
  if (m.mode === 'month' || m.mode === 'day' || m.mode === 'agenda') return T.monthName(m.anchor.slice(0, 7));
  const d = daysOf(m);
  const a = d[0].slice(0, 7);
  const b = d[d.length - 1].slice(0, 7);
  if (a === b) return T.monthName(a);
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return ya === yb ? `${T.MONTH[ma - 1]} and ${T.MONTH[mb - 1]} ${yb}` : `${T.monthName(a)} and ${T.monthName(b)}`;
}
/** The span of instants to load for the view (a day either side, so a zone edge never drops an event). */
export function rangeOf(m) {
  let a;
  let b;
  if (m.mode === 'month') {
    const c = T.monthCells(m.anchor.slice(0, 7));
    a = c[0];
    b = c[41];
  } else {
    const d = daysOf(m);
    a = d[0];
    b = d[d.length - 1];
  }
  return { from: T.localToUtc(m.zone, T.addDays(a, -1), 0), to: T.localToUtc(m.zone, T.addDays(b, 2), 0), fromKey: a, toKey: b };
}

// ---------- placing timed events ----------
const isTimed = (e) => !e.allDay && Number.isFinite(e.start) && Number.isFinite(e.end) && e.end > e.start;
/** The pieces of timed events on one day: [{ e, from, to }] in minutes of the home zone. */
export function piecesOn(events, zone, date) {
  const out = [];
  for (const e of events) {
    if (!isTimed(e)) continue;
    for (const p of T.partsOf(zone, e.start, e.end)) if (p.date === date) out.push({ e, from: p.from, to: Math.max(p.to, p.from + 15) });
  }
  return out.sort((a, b) => a.from - b.from || b.to - a.to);
}
/** Side by side lanes for events that overlap: each piece gets { lane, lanes }. */
export function lanes(pieces) {
  const out = pieces.map((p) => ({ ...p, lane: 0, lanes: 1 }));
  let group = [];
  let end = -1;
  const close = () => {
    const n = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) g.lanes = n;
    group = [];
  };
  for (const p of out) {
    if (p.from >= end) close();
    const used = new Set(group.filter((g) => g.to > p.from).map((g) => g.lane));
    let l = 0;
    while (used.has(l)) l++;
    p.lane = l;
    group.push(p);
    end = Math.max(end, p.to);
  }
  close();
  return out;
}
const top = (min) => Math.round((Math.max(H0, Math.min(H1, min)) - H0) * PPM);
/** The start a drop lands on: snapped to 30 minutes, inside the grid, keeping the length. */
export function dropStart(fromMin, dyPx, lenMin) {
  const raw = fromMin + dyPx / PPM;
  const s = Math.round(raw / SNAP) * SNAP;
  return Math.max(H0, Math.min(H1 - lenMin, s));
}
/** The minute of the day under a point (dy px from the grid's top), snapped down to 30 minutes. */
export const minuteAt = (dy) => Math.max(H0, Math.min(H1 - SNAP, Math.floor((dy / PPM + H0) / SNAP) * SNAP));

export const canMove = (e) => !!e && MOVABLE.includes(e.kind) && isTimed(e);
export const whyNotMove = (e) => (e?.kind === 'class' ? 'Move a class from its class page, because moving it emails people' : e?.kind === 'luma' ? 'This comes from Luma. Change it there' : 'This cannot be moved here');
/** The moved copy of an event: the same length, a new start (day key and minute in the zone). */
export function movedTo(e, zone, date, min) {
  const start = T.localToUtc(zone, date, min);
  return start === null ? null : { start, end: start + (e.end - e.start) };
}

// ---------- where New puts an event: the next free hour of the working day (U57) ----------
// The working day a new event may start in (a default: New never offers 10:00 pm at night). Busy is any timed event
// already on the calendar; a later day is tried when today has no free hour left.
export const WORK_HOURS = Object.freeze({ from: 9 * 60, to: 18 * 60 });
export function nextSlot(m, { len = 60, work = WORK_HOURS } = {}) {
  const now = T.localParts(m.zone, m.nowMs);
  const days = m.mode === 'month' ? [m.anchor] : daysOf(m);
  let date = days.includes(now.date) ? now.date : m.mode === 'day' ? m.anchor : days[0];
  if (date < now.date) date = now.date; // never a day already gone
  for (let i = 0; i < 14; i++, date = T.addDays(date, 1)) {
    const busy = [];
    for (const e of m.events || []) if (isTimed(e)) for (const p of T.partsOf(m.zone, e.start, e.end)) if (p.date === date) busy.push([p.from, p.to]);
    let min = work.from;
    if (date === now.date) min = Math.max(min, Math.ceil((now.min + 1) / 30) * 30);
    for (; min + len <= work.to; min += 30) if (!busy.some(([a, b]) => min < b && min + len > a)) return { date, min };
  }
  return { date: days.includes(now.date) ? now.date : days[0], min: work.from };
}

// ---------- the people layer (layout 3): busy bands and the first time free for all ----------
/** Busy bands on one day for the people picked: [{ from, to, who: [names] }]. Titles never shown. */
export function busyOn(m, date) {
  const L = m.people;
  if (!L?.on) return [];
  const name = (uid) => L.team.find((p) => p.uid === uid)?.name || '';
  const parts = [];
  for (const b of L.busy || []) {
    if (!L.pick.includes(b.uid)) continue;
    for (const p of T.partsOf(m.zone, b.start, b.end)) if (p.date === date) parts.push([p.from, p.to, name(b.uid)]);
  }
  for (const e of m.events) {
    if (!isTimed(e)) continue;
    const uids = [e.fac?.uid, e.with?.uid, ...(e.people || []).map((p) => p.uid)].filter((u) => u && L.pick.includes(u));
    if (!uids.length) continue;
    for (const p of T.partsOf(m.zone, e.start, e.end)) if (p.date === date) for (const u of uids) parts.push([p.from, p.to, name(u)]);
  }
  parts.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b, n] of parts) {
    const l = out[out.length - 1];
    if (l && a < l.to) {
      l.to = Math.max(l.to, b);
      if (n && !l.who.includes(n)) l.who.push(n);
    } else out.push({ from: a, to: b, who: n ? [n] : [] });
  }
  return out;
}
/** The first hour, from now, between 10 am and 6 pm on a shown day, when everyone picked is free. */
export function firstFree(m, len = 60) {
  if (!m.people?.on || !m.people.pick.length) return null;
  const now = T.localParts(m.zone, m.nowMs);
  for (const date of daysOf(m)) {
    if (date < now.date) continue;
    const busy = busyOn(m, date);
    for (let s = 10 * 60; s + len <= 18 * 60; s += 30) {
      if (date === now.date && s <= now.min) continue;
      if (!busy.some((b) => b.from < s + len && b.to > s)) return { date, from: s, to: s + len };
    }
  }
  return null;
}

// ---------- the toolbar ----------
function toolbar(m) {
  const seg = [['day', 'Day'], ['week', m.narrow ? '3 days' : 'Week'], ['month', 'Month'], ['agenda', 'Agenda']]
    .map(([k, l]) => `<button type="button" data-mode="${k}" aria-pressed="${m.mode === k}">${l}</button>`)
    .join('');
  const fresh = (m.polls || []).some((p) => p.fresh);
  // one line (declutter review 25 Nov 2026): Today is a click on the title; who is free and Find a time share one menu
  const title = esc(titleOf(m));
  return `<header class="cl-tb"><h1 class="cl-title" id="cl-title"><button type="button" class="cl-tbtn" data-today="1" title="Go to today" aria-label="${title}. Go to today">${title}</button></h1>
<div class="cl-tbr"><div class="cl-seg" role="group" aria-label="View">${seg}</div>
<span class="cl-nav"><button type="button" class="cl-ibtn" data-step="-1" aria-label="Previous">${ic('left')}</button><button type="button" class="cl-ibtn" data-step="1" aria-label="Next">${ic('right')}</button></span>
<button type="button" class="cl-ibtn cl-pbtn" data-pmenu="1" aria-haspopup="menu" aria-pressed="${!!m.people?.on}" aria-label="People: who is free, find a time${fresh ? '. A poll has new answers' : ''}" title="People">${ic('people')}</button>
<button type="button" class="cl-btn cl-main" data-new="1">${ic('plus')}<span>New</span></button></div></header>`;
}

/** The People menu's rows: who is free on the grid, and Find a time (with new answers said in words, never a dot). */
export function peopleMenuItems(m) {
  const fresh = (m.polls || []).some((p) => p.fresh);
  return [
    { key: 'layer', label: m.people?.on ? 'Hide who is free' : 'Show who is free' },
    { key: 'meet', label: fresh ? 'Find a time, new answers' : 'Find a time' },
  ];
}

function peopleRow(m) {
  const L = m.people;
  if (!L?.on) return '';
  const chips = L.team
    .map((p) => `<button type="button" class="cl-pc" data-pick="${esc(p.uid)}" aria-pressed="${L.pick.includes(p.uid)}">${faceHtml(p, { size: 20 })}<span>${esc(first(p.name))}</span></button>`)
    .join('');
  const note = m.google?.connected || m.mock ? 'Busy only, never titles.' : 'Classes and advising only, until Google Calendar is connected.';
  return `<div class="cl-pr" role="group" aria-label="Show free and busy for"><span class="cl-q">Free and busy for</span>${chips}<span class="cl-q cl-prn">${esc(note)}</span></div>`;
}
const first = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// ---------- one event on the grid ----------
function evHtml(pc, m) {
  const { e, from, to, lane, lanes: n } = pc;
  const h = Math.max(18, Math.round((Math.min(to, H1) - Math.max(from, H0)) * PPM) - 3);
  const st = `top:${top(from) + 1}px;height:${h}px;left:calc(${((lane / n) * 100).toFixed(3)}% + 3px);width:calc(${(100 / n).toFixed(3)}% - 6px)`;
  const when = T.spanWords(from, to >= 1440 ? 1440 : to);
  const tall = to - from >= 50;
  const live = m.nowMs >= e.start && m.nowMs < e.end;
  const move = canMove(e) && m.canEdit !== false ? ' data-move="1"' : '';
  // a short event (under half an hour tall) drops its vertical padding so its one line is never cut
  const short = h < 32 ? ' cl-short' : '';
  const full = e.kind === 'adv' ? `Advising with ${e.who?.name || ''}, ${when}` : e.kind === 'class' ? [e.group || e.title, e.track, e.fac?.name, when].filter(Boolean).join(', ') : `${e.title}, ${when}`;
  const base = `data-ev="${esc(e.id)}" data-ctx="ev" tabindex="0" role="button" title="${esc(full)}"${move} style="${st}"`;
  if (e.kind === 'class') {
    return `<div class="cl-ev${short} cl-class cl-tr-${trackOf(e.track)}${live ? ' cl-live' : ''}" ${base} aria-label="${esc(e.title)}, ${esc(when)}, class${live ? ', now' : ''}"><b>${esc(e.group || e.title)}</b>${tall ? `<small>${esc([e.track, first(e.fac?.name)].filter(Boolean).join(', '))}</small>` : ''}${live ? '<em>Now</em>' : ''}</div>`;
  }
  if (e.kind === 'adv') {
    return `<div class="cl-ev${short} cl-adv" ${base} aria-label="Advising with ${esc(e.who?.name)}, ${esc(when)}">${faceHtml(e.who, { size: 18 })}<b>${esc(first(e.who?.name))}</b></div>`;
  }
  return `<div class="cl-ev${short} cl-own" ${base} aria-label="${esc(e.title)}, ${esc(when)}"><b>${esc(e.title)}</b>${tall ? `<small>${esc(when)}</small>` : ''}</div>`;
}

// ---------- all day: bars (Luma, phases) and marks (deadlines, gates, check-ins) in one strip ----------
function allDayHtml(m, days, cols) {
  const items = m.events.filter((e) => e.allDay && e.from <= days[days.length - 1] && (e.to || e.from) >= days[0]);
  if (!items.length) return '';
  const col = (d) => days.indexOf(d) + 2;
  const clamp = (k) => (k < days[0] ? days[0] : k > days[days.length - 1] ? days[days.length - 1] : k);
  const bars = items.filter((e) => e.kind === 'luma' || e.kind === 'phase');
  const marks = items.filter((e) => !(e.kind === 'luma' || e.kind === 'phase'));
  // a bar takes the first row where it fits
  const rows = [];
  const markCols = new Set(marks.filter((x) => days.includes(x.from)).map((x) => col(x.from))); // marks sit in row 1
  const barHtml = bars
    .sort((a, b) => (a.from < b.from ? -1 : 1))
    .map((e) => {
      const a = col(clamp(e.from));
      const b = col(clamp(e.to || e.from)) + 1;
      let r = rows.findIndex((end) => end <= a);
      if (r < 0) r = rows.push(0) - 1;
      rows[r] = b;
      // the bar is a band across its days; its name is a button across them up to the first day with a mark, so a mark
      // sits on the band (never on the button), the strip stays one row, and the name is cut only where a mark is (U25)
      let end = b;
      if (r === 0) for (let c = a + 1; c < b; c++) if (markCols.has(c)) { end = c; break; }
      const name = [e.title, e.sub].filter(Boolean).join(', ');
      return `<span class="cl-band cl-bar-${e.kind}" aria-hidden="true" style="grid-column:${a} / ${b};grid-row:${r + 1}"></span><button type="button" class="cl-bar cl-bar-${e.kind}" data-ev="${esc(e.id)}" data-ctx="ev" title="${esc(name)}" aria-label="${esc(name)}" style="grid-column:${a} / ${end};grid-row:${r + 1}">${esc(e.title)}${e.sub ? `<small>${esc(e.sub)}</small>` : ''}</button>`;
    })
    .join('');
  // marks sit in the all-day strip itself, one row with the bars (declutter review 25 Nov 2026: one strip, not two):
  // each day's marks are compact chips at the end of that day's cell, over a bar when one runs through it
  const byDay = new Map();
  for (const e of marks.filter((x) => days.includes(x.from))) byDay.set(e.from, [...(byDay.get(e.from) || []), e]);
  const markHtml = [...byDay]
    .map(([d, list]) => {
      const chips = list
        .map((e) => {
          const sign = e.who ? faceHtml(e.who, { size: 16 }) : '<i class="cl-dia" aria-hidden="true"></i>';
          return `<button type="button" class="cl-mk${e.needs ? ' cl-needs' : ''}" data-ev="${esc(e.id)}" data-ctx="ev" title="${esc(e.title)}" aria-label="${esc(e.title)}">${sign}<span>${esc(e.title)}</span></button>`;
        })
        .join('');
      return `<span class="cl-mks" style="grid-column:${col(d)};grid-row:1">${chips}</span>`;
    })
    .join('');
  return `<div class="cl-ad" style="${cols}"><span class="cl-gl" style="grid-row:1">all day</span>${barHtml}${markHtml}</div>`;
}

// ---------- Day and Week ----------
export function weekHtml(m) {
  const days = daysOf(m);
  const now = T.localParts(m.zone, m.nowMs);
  const cols = `grid-template-columns:56px repeat(${days.length}, minmax(0, 1fr))`;
  const head = days
    .map((d) => {
      const p = T.kp(d);
      const td = d === m.today;
      return `<button type="button" class="cl-dh${td ? ' cl-td' : ''}" data-dayhead="${d}" aria-label="${esc(T.dayKeyWords(d))}${td ? ', today' : ''}, open the day"><small>${T.WD[p.wd]}</small><b>${p.d}</b></button>`;
    })
    .join('');
  const free = firstFree(m);
  const body = days
    .map((d) => {
      const td = d === m.today;
      const bands = busyOn(m, d)
        .filter((b) => b.to > H0 && b.from < H1)
        .map((b) => `<div class="cl-busy" style="top:${top(b.from)}px;height:${top(b.to) - top(b.from)}px" title="Busy: ${esc(namesText(b.who))}"></div>`)
        .join('');
      const evs = lanes(piecesOn(m.events, m.zone, d)).map((pc) => evHtml(pc, m)).join('');
      const fr = free && free.date === d ? `<div class="cl-free" style="top:${top(free.from)}px;height:${top(free.to) - top(free.from) - 2}px"><b>Free for all ${m.people.pick.length}</b><button type="button" class="cl-btn cl-main cl-sm" data-bookfree="1">Book</button></div>` : '';
      const nowLine = td && now.min >= H0 && now.min <= H1 ? `<i class="cl-now" style="top:${top(now.min)}px" role="img" aria-label="Now, ${esc(T.clock(now.min))}"></i>` : '';
      return `<div class="cl-col${td ? ' cl-tdc' : ''}" data-day="${d}" data-ctx="slot">${bands}${evs}${fr}${nowLine}</div>`;
    })
    .join('');
  const hours = [];
  for (let h = H0 + 60; h < H1; h += 60) hours.push(`<span style="top:${top(h)}px">${T.hourLabel(h)}</span>`);
  return `<div class="cl-cal${m.mode === 'day' ? ' cl-day' : ''}">
<div class="cl-head" style="${cols}"><span class="cl-gl">${esc(T.cityOf(m.zone) === 'India' ? 'IST' : T.cityOf(m.zone))}</span>${head}</div>
${allDayHtml(m, days, cols)}
<div class="cl-scroll" id="cl-scroll"><div class="cl-grid" style="${cols};height:${top(H1)}px"><div class="cl-hours" aria-hidden="true">${hours.join('')}</div>${body}</div></div></div>`;
}

// ---------- Month ----------
const shortWhat = (e) => (e.kind === 'adv' ? first(e.who?.name) : e.kind === 'class' ? e.group || e.title : e.title);
export function monthHtml(m) {
  const month = m.anchor.slice(0, 7);
  // a weekly class says its time once, the first week it shows; after that its name and track colour are enough
  // (declutter review 25 Nov 2026: "6 pm Group C" printed every Monday)
  const seen = new Set();
  const cells = T.monthCells(month)
    .map((d) => {
      const ad = m.events.filter((e) => e.allDay && e.from <= d && (e.to || e.from) >= d && (e.kind !== 'phase' || e.from === d));
      const timed = piecesOn(m.events, m.zone, d);
      const items = [
        ...ad.map((e) => `<button type="button" class="cl-mi cl-mi-ad" data-ev="${esc(e.id)}" data-ctx="ev">${esc(e.title)}</button>`),
        ...timed.map(({ e, from }) => {
          if (e.kind !== 'class') return `<button type="button" class="cl-mi" data-ev="${esc(e.id)}" data-ctx="ev"><span class="cl-mt">${T.clock(from)}</span> ${esc(shortWhat(e))}</button>`;
          const key = `${e.group || e.title}|${T.kp(d).wd}|${from}`;
          const again = seen.has(key);
          seen.add(key);
          const label = `${shortWhat(e)}, ${T.clock(from)}${e.track ? `, ${e.track}` : ''}`;
          return `<button type="button" class="cl-mi cl-mi-cls cl-tr-${trackOf(e.track)}" data-ev="${esc(e.id)}" data-ctx="ev" aria-label="${esc(label)}" title="${esc(label)}">${again ? '' : `<span class="cl-mt">${T.clock(from)}</span> `}${esc(shortWhat(e))}</button>`;
        }),
      ].join('');
      const td = d === m.today;
      return `<div class="cl-mc${d.slice(0, 7) !== month ? ' cl-out' : ''}" data-mday="${d}"><button type="button" class="cl-mn${td ? ' cl-tdn' : ''}" data-dayhead="${d}" aria-label="${esc(T.dayKeyWords(d))}${td ? ', today' : ''}">${T.kp(d).d}</button>${items}</div>`;
    })
    .join('');
  return `<div class="cl-month"><div class="cl-mh" aria-hidden="true">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => `<span>${w}</span>`).join('')}</div><div class="cl-mg">${cells}</div></div>`;
}

// ---------- Agenda (Focus Dial calpage.jsx: 14 days from the day in view, empty days left out) ----------
const agendaMark = (e) => (e.who && (e.kind === 'adv' || e.kind === 'checkin') ? faceHtml(e.who, { size: 18 }) : `<i class="cl-agm cl-agm-${e.kind === 'deadline' || e.kind === 'gate' ? 'dia' : e.kind === 'class' ? `class cl-tr-${trackOf(e.track)}` : e.kind}" aria-hidden="true"></i>`);
const agendaSub = (e) => (e.kind === 'class' ? [e.session ? `Session ${e.session}` : '', e.fac?.name].filter(Boolean).join(', ') : e.kind === 'adv' ? `Advising${e.with?.name ? ` with ${e.with.name}` : ''}` : e.kind === 'own' ? namesText((e.people || []).map((p) => first(p.name))) : e.sub || '');
export function agendaHtml(m) {
  let html = '';
  for (let i = 0; i < 14; i++) {
    const d = T.addDays(m.anchor, i);
    const ad = m.events.filter((e) => e.allDay && (e.from === d || (i === 0 && e.from < d && (e.to || e.from) >= d)));
    const timed = piecesOn(m.events, m.zone, d);
    if (!ad.length && !timed.length) continue;
    const rows = [...ad.map((e) => ({ e, t: '' })), ...timed.map(({ e, from, to }) => ({ e, t: T.spanWords(from, Math.min(1440, to)) }))]
      .map(({ e, t }) => `<button type="button" class="cl-agi" data-ev="${esc(e.id)}" data-ctx="ev"><span class="cl-agt">${esc(t)}</span>${agendaMark(e)}<span class="cl-agn"><b>${esc(e.kind === 'adv' ? e.who?.name : e.title)}</b><small>${esc(agendaSub(e))}</small></span></button>`)
      .join('');
    html += `<div class="cl-agd"><h3 class="cl-agh">${esc(T.dayKeyWords(d))}${d === m.today ? '<small>Today</small>' : ''}</h3><div class="cl-agl">${rows}</div></div>`;
  }
  return `<div class="cl-ag">${html || '<p class="cl-q">Nothing in the next two weeks.</p>'}</div>`;
}

export function calendarHtml(m) {
  // the toolbar is the page's toolbar row, on the page; the grid is the one card under it (U24)
  return `<div class="cl cl-v-cal" data-mode="${esc(m.mode)}">${toolbar(m)}<div class="cl-body">${peopleRow(m)}${m.mode === 'month' ? monthHtml(m) : m.mode === 'agenda' ? agendaHtml(m) : weekHtml(m)}</div></div>`;
}

// ---------- the event card (opens beside what was clicked) ----------
const linkRow = (k, label, href, m) => {
  const h = safeHref(href, m.mock && !isOut(String(href || '')));
  if (!h) return '';
  return `<a class="cl-row" href="${esc(h)}"${isOut(h) ? ' target="_blank" rel="noopener noreferrer"' : ''} data-ctx="link">${ic(k)}<span>${esc(label)}</span>${isOut(h) ? ic('out') : ''}</a>`;
};
const whenOf = (e, m) => {
  if (e.allDay) return e.to && e.to !== e.from ? `${T.dayKeyWords(e.from)} to ${T.dayKeyWords(e.to)}` : T.dayKeyWords(e.from);
  return `${T.dayWords(m.zone, e.start)}, ${T.spanOf(m.zone, e.start, e.end)}`;
};
export function eventCardHtml(e, m) {
  const L = e.links || {};
  const voice = m.voiceName || 'Maithili';
  let h = '';
  if (e.kind === 'class') {
    h = `<b class="cl-pt1">${esc(e.title)}</b><small>${esc(whenOf(e, m))}${e.session ? `. Session ${esc(e.session)}` : ''}</small>
${e.fac?.name ? `<span class="cl-pw">${faceHtml(e.fac, { size: 22 })}${esc(e.fac.name)} leads${e.size ? `, ${esc(e.size)} people` : ''}</span>` : ''}
${linkRow('doc', e.session ? `Open the class doc, session ${e.session}` : 'Open the class doc', L.doc, m)}${linkRow('play', 'Open slides', L.slides, m)}${linkRow('video', 'Join the call', L.call, m)}
${m.phone && e.start > m.nowMs ? `<button type="button" class="cl-row cl-pmove" data-movecls="${esc(e.id)}">${ic('cal')}<span>Move this class</span></button>` : '<p class="cl-pn">Moved from its class page, because moving it emails people.</p>'}${linkRow('cal', 'Open the class page', L.page, m)}`;
  } else if (e.kind === 'adv') {
    h = `<span class="cl-pw cl-pw1">${faceHtml(e.who, { size: 32 })}<span><b>${esc(e.who?.name)}</b><small>Advising${e.with?.name ? ` with ${esc(e.with.name)}` : ''}</small></span></span><small>${esc(whenOf(e, m))}</small>
${linkRow('doc', 'Open advising notes', L.notes, m)}${linkRow('video', 'Join the call', L.call, m)}<p class="cl-pn">Drag to move. ${esc(voice)} tells ${esc(first(e.who?.name))}.</p>`;
  } else if (e.kind === 'own') {
    const ppl = e.people || [];
    h = `<b class="cl-pt1">${esc(e.title)}</b><small>${esc(whenOf(e, m))}</small>${ppl.length ? `<span class="cl-pw">${stackHtml(ppl, { size: 22, max: 6 })}${esc(namesText(ppl.map((p) => first(p.name))))}</span>` : ''}
${linkRow('video', 'Join the call', L.call, m)}${e.place ? `<span class="cl-pw">${esc(e.place)}</span>` : ''}${L.doc ? linkRow('doc', `Open ${e.docTitle || 'the doc'}`, L.doc, m) : ''}<p class="cl-pn">Drag to move. Right-click for more.</p>`;
  } else if (e.kind === 'luma') {
    h = `<b class="cl-pt1">${esc(e.title)}</b><small>${esc(whenOf(e, m))}${e.sub ? `, ${esc(e.sub)}` : ''}. From Luma</small>${linkRow('bolt', 'Open the hackathon page', L.hack, m)}${linkRow('out', 'Open on Luma', L.luma, m)}<p class="cl-pn">Change it on Luma; this follows.</p>`;
  } else if (e.kind === 'phase') {
    h = `<b class="cl-pt1">${esc(e.title)}</b><small>${esc(whenOf(e, m))}${e.sub ? `. ${esc(e.sub)}` : ''}</small>${linkRow('bolt', 'Open the hackathon page', L.hack, m)}`;
  } else if (e.kind === 'gate') {
    h = `<b class="cl-pt1">${esc(e.title)}</b><small>${esc(whenOf(e, m))}${e.needs ? `. <span class="cl-red">${esc(e.needs)}</span>` : ''}</small>${linkRow('flag', 'Open the gate', L.gate || L.hack, m)}${L.hack && L.gate ? linkRow('bolt', 'Open the hackathon page', L.hack, m) : ''}`;
  } else if (e.kind === 'deadline') {
    h = `<b class="cl-pt1">${esc(e.title)}</b><small>${esc(whenOf(e, m))}${e.sub ? `. ${esc(e.sub)}` : ''}</small>${linkRow('form', 'Open the form', L.form, m)}`;
  } else if (e.kind === 'checkin') {
    h = `<span class="cl-pw cl-pw1">${faceHtml(e.who, { size: 32 })}<span><b>${esc(e.title)}</b><small>${esc(whenOf(e, m))}. ${esc(voice)} sends two questions</small></span></span>${linkRow('doc', 'Open advising notes', L.notes, m)}`;
  }
  return `<button type="button" class="cl-px" aria-label="Close" data-pclose="1">${ic('close')}</button>${h}`;
}

// ---------- the create card (Focus Dial cal.jsx QuickCard, in our kit) ----------
// how long an event can be, offered as end times after the start (one control for the time: start to end, never a
// range plus length chips; declutter review 25 Nov 2026)
export const LENGTHS = Object.freeze([[30, '30 min'], [60, '1 hour'], [90, '1 hour 30 min'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours']]);
/** The end-time menu's rows for an event starting at min: "11:00 pm, 1 hour", never past midnight. */
export const endItems = (min, len) => LENGTHS.filter(([v]) => min + v <= H1).map(([v, l]) => ({ key: String(v), label: `${T.clock(min + v)}, ${l}`, checked: v === len }));
export function createCardHtml(st, m) {
  const ppl = st.people.map((u) => m.team.find((p) => p.uid === u)).filter(Boolean);
  return `<input class="pt-finput cl-ct" id="cl-ctitle" placeholder="New event" aria-label="Title" maxlength="120" autocomplete="off" value="${esc(st.title)}">
<div class="cl-crow"><button type="button" class="cl-chip" data-cdate="1" aria-haspopup="dialog">${ic('cal')}<span>${esc(T.dayKeyWords(st.date))}</span></button></div>
<div class="cl-crow"><button type="button" class="cl-chip" data-ctime="1" aria-haspopup="menu" aria-label="${esc(`Starts ${T.clock(st.min)}`)}"><span>${esc(T.clock(st.min))}</span>${ic('down')}</button><span class="cl-q">to</span><button type="button" class="cl-chip" data-cend="1" aria-haspopup="menu" aria-label="${esc(`Ends ${T.clock(Math.min(H1, st.min + st.len))}`)}"><span>${esc(T.clock(Math.min(H1, st.min + st.len)))}</span>${ic('down')}</button></div>
<button type="button" class="pt-pill cl-cpp" data-cpeople="1" aria-haspopup="dialog" aria-label="People: ${esc(namesText(ppl.map((p) => first(p.name))))}. Change">${stackHtml(ppl, { size: 20, max: 6 })}<span>${esc(namesText(ppl.map((p) => first(p.name))))}</span></button>
<div class="cl-mrow">${ic('video')}<span><b>Google Meet</b><small>${m.google?.connected ? 'Adds a link when saved' : 'Added once Google Calendar is connected'}</small></span><button type="button" class="cl-tg" role="switch" aria-checked="${!!st.meet && !!m.google?.connected}" data-cmeet="1" aria-label="Google Meet"${m.google?.connected ? '' : ' disabled'}></button></div>
<input class="cl-cl" id="cl-clink" placeholder="Add a place or a link" aria-label="Place or link" maxlength="300" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(st.link)}">
<button type="button" class="cl-row" data-cdoc="1" aria-haspopup="menu">${ic('doc')}<span>${esc(st.docTitle || 'Link a doc')}</span></button>
${st.note ? `<p class="cl-nz">${esc(st.note)}</p>` : ''}<p class="cl-nz cl-nerr" role="alert">${esc(st.err || '')}</p>
<div class="cl-cb"><button type="button" class="cl-btn" data-pclose="1">Cancel</button><button type="button" class="cl-btn cl-main" data-csave="1">Save</button></div>`;
}

// ---------- Meet: Find a time (Focus Dial MeetPage, MeetResults) ----------
const meetBar = (title, back, tools) => `<header class="cl-tb"><button type="button" class="cl-back" data-go="${esc(back.go)}">${ic('left')}${esc(back.label)}</button>${title}<div class="cl-tbr">${tools}</div></header>`;

export function pollHomeHtml(m) {
  const f = m.meet.filter;
  const shown = m.polls.filter((p) => (f === 'open' ? p.status === 'open' : f === 'booked' ? p.status === 'booked' : true));
  const seg = [['open', 'Open'], ['booked', 'Booked'], ['all', 'All']].map(([k, l]) => `<button type="button" data-mfilter="${k}" aria-pressed="${f === k}">${l}</button>`).join('');
  const cards = shown.map((p) => pollCard(p, m)).join('') || `<p class="cl-q cl-none">${f === 'booked' ? 'No booked polls yet.' : 'No polls yet. New poll asks for days and hours, then gives you a link to send.'}</p>`;
  return `<div class="cl cl-v-meet">${meetBar('<h1 class="cl-title">Find a time</h1>', { go: 'cal', label: 'Calendar' }, `<button type="button" class="cl-btn cl-main" data-newpoll="1">${ic('plus')}<span>New poll</span></button>`)}
<div class="cl-meet"><div class="cl-mh2"><div class="cl-seg" role="group" aria-label="Show">${seg}</div></div><div class="cl-cards">${cards}</div></div></div>`;
}
function pollCard(p, m) {
  const cov = T.coverOf(p.dates);
  const st = P.statusOf(p, m.ownerBusy);
  const ppl = [p.owner, ...p.answers];
  return `<article class="cl-pcard" data-poll="${esc(p.id)}" data-ctx="poll" tabindex="0" role="button" aria-label="${esc(p.title)}, ${esc(T.rangeText(p.dates))}, ${esc(P.answeredText(p))}, ${esc(st.text)}">
<div class="cl-cov" aria-hidden="true"><small>${cov.month}</small><b>${esc(cov.days)}</b></div>
<div class="cl-cbd"><b class="cl-ctt">${p.fresh ? '<i class="cl-dot" role="img" aria-label="New answers"></i>' : ''}<span>${esc(p.title)}</span></b><span class="cl-cdt">${esc(T.rangeText(p.dates))}</span><span class="cl-cwh">${stackHtml(ppl, { size: 20, max: 6 })}${esc(P.answeredText(p))}</span><span class="cl-cst${st.kind === 'booked' ? ' cl-cbk' : ''}">${esc(st.text)}</span></div></article>`;
}

export const pollLink = (p, origin = 'https://apps.aisafetyindia.org') => `${origin}/meet/answer?code=${encodeURIComponent(p.code)}`;
const subOf = (p) => `${T.rangeText(p.dates)}, ${T.spanWords(p.startMin, p.endMin)} ${T.cityOf(p.zone)} time, ${T.lenWords(p.lengthMin)}`;

export function pollResultsHtml(p, m) {
  const S = m.meet;
  const people = P.peopleOf(p, m.ownerBusy);
  const shown = people.filter((x) => !S.hidden.includes(x.id));
  const best = P.bestOf(p, m.ownerBusy);
  const pick = p.status === 'booked' && p.booked ? p.booked.start : S.open ?? best[0]?.start ?? null;
  const bar = meetBar(`<div class="cl-rtt"><h1 class="cl-title">${esc(p.title)}</h1><small>${esc(subOf(p))}</small></div>`, { go: 'meet', label: 'Find a time' }, `<button type="button" class="cl-btn" data-copylink="${esc(p.id)}">${ic('link')}<span>Copy link</span></button><button type="button" class="cl-ibtn" data-pmore="${esc(p.id)}" aria-label="More" aria-haspopup="menu">${ic('more')}</button>`);
  const bestList = best.length ? `<ul class="cl-bl2">${best.map((b) => bestRow(p, b, people, m)).join('')}</ul>` : '<p class="cl-q">No times yet. They show here when people answer.</p>';
  return `<div class="cl cl-v-poll">${bar}<div class="cl-meet"><div class="cl-res"><div class="cl-rl">
<section class="cl-rc"><h2 class="cl-rh">Best times</h2>${bestList}</section>
<section class="cl-rc" id="cl-who">${S.hover != null && S.tab === 'all' ? freeAtHtml(p, shown, S.hover) : whoHtml(p, people, shown, m)}</section></div>
<section class="cl-rg" aria-label="Times">${gridHtml(p, shown, pick, m)}</section></div></div></div>`;
}
function bestRow(p, b, people, m) {
  const on = m.meet.open === b.start;
  const booked = p.status === 'booked' && p.booked?.start === b.start;
  const w = on ? P.bestLines(people, b, 'owner') : null;
  return `<li class="cl-br${on ? ' cl-bopen' : ''}"><button type="button" class="cl-bh" data-best="${b.start}" aria-expanded="${on}"><span class="cl-bt">${esc(T.dayWords(p.zone, b.start))}, ${esc(T.timeWords(p.zone, b.start))}</span>${b.night.length ? `<span class="cl-moon" role="img" aria-label="Night for someone" title="Night for someone">${ic('moon')}</span>` : ''}<span class="cl-bn">${b.free.length} of ${people.length}</span>${ic(on ? 'down' : 'right')}</button>
${on ? `<div class="cl-bdl"><p>${esc(T.spanOf(p.zone, b.start, b.end))} ${esc(T.cityOf(p.zone))} time</p><p class="cl-bdi">${esc(w.times)}</p>${w.night ? `<p>${esc(w.night)}</p>` : ''}${w.notFree ? `<p>${esc(w.notFree)}</p>` : ''}${booked ? '<p class="cl-bkd">Booked</p>' : p.status === 'open' ? `<button type="button" class="cl-btn cl-main" data-make="${b.start}">Make event</button>` : ''}</div>` : ''}</li>`;
}
export function answeredWords(zone, ms, today) {
  const a = T.localParts(zone, ms);
  return a.date === today ? `today ${T.clock(a.min)}` : T.dayWords(zone, ms);
}
function whoHtml(p, people, shown, m) {
  const showing = shown.length < people.length ? `<p class="cl-q">Showing ${shown.length} of ${people.length}. <button type="button" class="cl-lnk" data-showall="1">Show everyone</button></p>` : '';
  const rows = people
    .map((x) => {
      const on = !m.meet.hidden.includes(x.id);
      const when = x.owner ? (p.me?.mode === 'manual' ? 'Manual' : 'Automatic') : `answered ${answeredWords(m.zone, x.at, m.today)}`;
      return `<li class="cl-wr${on ? '' : ' cl-off'}" data-who="${esc(x.id)}" data-ctx="answer">${faceHtml({ name: x.name, uid: x.uid }, { size: 24 })}<span class="cl-wnm"><b>${esc(x.name)}${x.owner ? ' (you)' : ''}</b><small>${esc(T.cityOf(x.zone))}, ${esc(when)}</small></span><button type="button" class="cl-tg" role="switch" aria-checked="${on}" data-hide="${esc(x.id)}" aria-label="Show ${esc(x.owner ? 'your' : `${x.name}'s`)} times"${on && shown.length === 1 ? ' disabled' : ''}></button></li>`;
    })
    .join('');
  return `<div class="cl-rhr"><h2 class="cl-rh">Who answered</h2><span class="cl-q">${people.length}</span></div>${showing}<ul class="cl-wl2">${rows}</ul>`;
}
export function freeAtHtml(p, shown, t) {
  const w = P.slotWho(p, shown, t);
  const rows = (list, free) => `<ul class="cl-wl2">${list.map((x) => `<li class="cl-wr${free ? '' : ' cl-nf'}">${faceHtml({ name: x.name }, { size: 24 })}<span class="cl-wnm"><b>${esc(x.name)}${x.owner ? ' (you)' : ''}</b><small>${esc(x.local)}</small></span></li>`).join('')}</ul>`;
  return `<div class="cl-rhr"><h2 class="cl-rh">Free at ${esc(w.title)}</h2><span class="cl-q">${w.free.length} of ${shown.length}</span></div>${w.free.length ? rows(w.free, true) : ''}${w.notFree.length ? `<p class="cl-q cl-nfh">Not free</p>${rows(w.notFree, false)}` : ''}`;
}
export const colOf = (p, date) => P.pollSlots(p).filter((t) => T.localParts(p.zone, t).date === date);
function gridHtml(p, shown, pick, m) {
  const S = m.meet;
  const slots = new Set(P.pollSlots(p));
  const counts = P.freeCounts(shown);
  const mine = P.mySlots(p, m.ownerBusy);
  const manual = p.me?.mode === 'manual';
  const rows = [];
  for (let x = p.startMin; x < p.endMin; x += p.stepMin) rows.push(x);
  const head = p.dates.map((d) => { const k = T.kp(d); return `<div class="cl-ph"><small>${T.WD[k.wd]}</small><b>${k.d}</b></div>`; }).join('');
  const pickEnd = pick == null ? null : pick + p.lengthMin * MIN;
  const cells = rows
    .map((x) => `<span class="cl-pt">${x % 60 ? '' : T.hourLabel(x)}</span>${p.dates
      .map((d) => {
        const t = T.localToUtc(p.zone, d, x);
        if (t === null || !slots.has(t)) return '<span></span>';
        const lab = `${T.dayKeyWords(d)}, ${T.clock(x)}`;
        if (S.tab === 'me') return `<button type="button" class="cl-cell cl-me${mine.has(t) ? ' cl-mine' : ''}" data-mcell="${t}" data-date="${d}" aria-pressed="${mine.has(t)}" aria-label="${esc(lab)}, ${mine.has(t) ? 'free' : 'busy'}"${manual ? '' : ' disabled'}></button>`;
        const n = counts.get(t) || 0;
        const inPick = pick != null && t >= pick && t < pickEnd;
        return `<span class="cl-cell cl-h${P.heatLevel(n, shown.length)}${inPick ? ' cl-pk' : ''}${S.hover === t ? ' cl-hv' : ''}" data-slot="${t}" role="img" aria-label="${esc(lab)}, ${n} of ${shown.length} free"></span>`;
      })
      .join('')}`)
    .join('');
  const changes = manual ? P.changeCount(P.pollSlots(p), P.autoOf(p, m.ownerBusy), [...mine], p.stepMin) : 0;
  const tabs = `<div class="cl-seg" role="group" aria-label="Whose times">${[['all', 'Everyone'], ['me', 'You']].map(([k, l]) => `<button type="button" data-rtab="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join('')}</div>`;
  const modes = S.tab === 'me' ? `<div class="cl-seg" role="group" aria-label="Your free times">${[['auto', 'Automatic'], ['manual', 'Manual']].map(([k, l]) => `<button type="button" data-mmode="${k}" aria-pressed="${(p.me?.mode || 'auto') === k}">${l}</button>`).join('')}</div>` : '';
  const note = S.tab === 'me'
    ? manual ? `Started from Automatic. ${changes ? `${changes} ${changes === 1 ? 'change' : 'changes'}. <button type="button" class="cl-lnk" data-mmode="auto">Reset</button>` : 'No changes. Drag down a day to paint.'}` : 'Every half hour with nothing in your calendar. Guests see free or busy, never titles.'
    : m.narrow ? 'Tap a time to see who is free.' : 'Point at a time to see who is free.';
  return `<div class="cl-gbar">${tabs}${modes}</div><p class="cl-q cl-gnote">${note}</p><div class="cl-paint${S.tab === 'me' && manual ? ' cl-painting' : ''}" style="grid-template-columns:56px repeat(${p.dates.length}, minmax(0, 1fr))"><span></span>${head}${cells}</div>`;
}

/** The New poll card (Focus Dial NewPoll). */
export function newPollHtml(st, m) {
  const grid = `${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span aria-hidden="true">${d}</span>`).join('')}${T.monthCells(st.month)
    .map((k) => `<button type="button" class="cl-nd${k.slice(0, 7) !== st.month ? ' cl-out' : ''}${k === m.today ? ' cl-ntd' : ''}" data-nday="${k}" aria-pressed="${st.dates.includes(k)}" aria-label="${esc(T.dayKeyWords(k))}"${k < m.today || st.made ? ' disabled' : ''}>${T.kp(k).d}</button>`)
    .join('')}`;
  const made = st.made ? `<div class="cl-nmade"><p class="cl-nok">${ic('check')}Poll made. Send this link.</p><div class="cl-nlink">${ic('link')}<span>${esc(pollLink(st.made, m.origin))}</span><button type="button" class="cl-btn cl-main" data-ncopy="1">Copy</button></div></div>` : '';
  return `<div class="cl-npb"><button type="button" class="cl-npl" data-pclose="1">Cancel</button><b id="cl-np-h">New poll</b><button type="button" class="cl-npl cl-npd" data-ndone="1">Done</button></div>
<input class="cl-ct" id="cl-ntitle" placeholder="Title" aria-label="Poll title" maxlength="${P.LIMITS.title}" autocomplete="off" value="${esc(st.title)}"${st.made ? ' readonly' : ''}>
<div class="cl-nmh"><b aria-live="polite">${esc(T.monthName(st.month))}</b><button type="button" class="cl-ibtn" data-nmon="-1" aria-label="Previous month">${ic('left')}</button><button type="button" class="cl-ibtn" data-nmon="1" aria-label="Next month">${ic('right')}</button></div>
<div class="cl-nmg" role="group" aria-label="Tap the dates that could work">${grid}</div><p class="cl-nz">${esc(T.pickedText(st.dates))}</p>
<div class="cl-nrow"><span>Hours</span><button type="button" class="cl-npill" data-nhr="startMin" aria-haspopup="menu">${esc(T.clock(st.startMin))}</button><span class="cl-q">to</span><button type="button" class="cl-npill" data-nhr="endMin" aria-haspopup="menu">${esc(T.clock(st.endMin))}</button></div>
<div class="cl-nrow"><span>Length</span><div class="cl-seg" role="group" aria-label="Length">${[[30, '30 min'], [60, '1 hour']].map(([v, l]) => `<button type="button" data-nlen="${v}" aria-pressed="${st.lengthMin === v}">${l}</button>`).join('')}</div></div>
<p class="cl-nz">${esc(T.zoneLine(m.zone, m.nowMs))}. Guests see their own time.</p><p class="cl-nz cl-nerr" role="alert">${esc(st.err || '')}</p>${made}`;
}

// ---------- the phone (PHONE-PLAN.md phase 2; mockups/m26-phone/screens-2.html "Calendar", screens-3.html "Move a class") ----------
// Under 760 px the page's own toolbar is not drawn: the month as the large title (a tap goes to today), a week strip
// (Monday to Sunday; swipe it for another week), then the day as a time line: each event at its start, the time now as
// a crimson line, the day's all-day things at the top. A plus low on the trailing side makes an event. A class opens
// its card as a sheet, and from there "Move this class": a day, a time, and who is free at once.
const LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "Tuesday 1 December" */
export const longDay = (key) => {
  const p = T.kp(key);
  return `${WEEKDAY[p.wd]} ${p.d} ${T.MONTH[p.m - 1]}`;
};
/** The large title: the month of the day in view, with the year only when it is not this year. */
export function phoneTitle(m) {
  const p = T.kp(m.anchor);
  return p.y === T.kp(m.today).y ? T.MONTH[p.m - 1] : `${T.MONTH[p.m - 1]} ${p.y}`;
}
/** The seven days of the strip: Monday to Sunday of the day in view. */
export const stripDays = (key) => Array.from({ length: 7 }, (_, i) => T.addDays(T.mondayOf(key), i));
const hasOn = (m, d) => m.events.some((e) => e.allDay && e.from <= d && (e.to || e.from) >= d) || piecesOn(m.events, m.zone, d).length > 0;
/** An all day chip on the phone says what it is and when: "Launch and fill, Tue to Sat", or "until 4 Dec" when it runs
 * past a week (declutter review 25 Nov 2026: the bare name said nothing on its own). */
export function padWords(e) {
  if (!e.to || e.to === e.from) return e.title;
  const a = T.kp(e.from);
  const b = T.kp(e.to);
  const wd = (p) => WEEKDAY[p.wd].slice(0, 3);
  return T.addDays(e.from, 6) >= e.to ? `${e.title}, ${wd(a)} to ${wd(b)}` : `${e.title}, until ${b.d} ${T.MONTH[b.m - 1].slice(0, 3)}`;
}

/** One line under the event's name on the time line. */
export function phoneSub(e, from, to) {
  const when = T.spanWords(from, Math.min(1440, to));
  if (e.kind === 'class') return [e.session ? `Class ${e.session}` : '', first(e.fac?.name), when].filter(Boolean).join(', ');
  if (e.kind === 'own') return [when, e.place || ''].filter(Boolean).join(', ');
  return when;
}
function phoneBlock({ e, from, to }, past) {
  const name = e.kind === 'adv' ? `Advising with ${e.who?.name || ''}` : e.title;
  const tone = e.kind === 'class' ? ` cl-tr-${trackOf(e.track)}` : '';
  const faces = e.kind === 'own' && (e.people || []).length ? `<span class="cl-pfs">${stackHtml(e.people, { size: 20, max: 4 })}</span>` : e.kind === 'adv' && e.who ? `<span class="cl-pfs">${faceHtml(e.who, { size: 20 })}</span>` : '';
  const sub = phoneSub(e, from, to);
  return `<div class="cl-pev${past ? ' cl-past' : ''}"><span class="cl-pat">${esc(T.clock(from))}</span><div class="cl-pblk cl-pk-${esc(e.kind)}${tone}" data-ev="${esc(e.id)}" data-ctx="ev" role="button" tabindex="0" aria-label="${esc(`${name}, ${sub}`)}"><b>${esc(name)}</b><span>${esc(sub)}</span>${faces}</div></div>`;
}

export function phoneHtml(m) {
  const d = m.anchor;
  const now = T.localParts(m.zone, m.nowMs);
  const strip = stripDays(d)
    .map((k) => {
      const p = T.kp(k);
      const on = k === d;
      const td = k === m.today;
      const any = hasOn(m, k);
      return `<button type="button" class="cl-wd${on ? ' on' : ''}${td ? ' cl-wtd' : ''}" data-pday="${k}" aria-pressed="${on}" aria-label="${esc(longDay(k))}${td ? ', today' : ''}${any ? '' : ', nothing on'}"><small>${LETTER[p.wd]}</small><b>${p.d}</b><i class="${any ? '' : 'no'}" aria-hidden="true"></i></button>`;
    })
    .join('');
  const allDay = m.events
    .filter((e) => e.allDay && e.from <= d && (e.to || e.from) >= d)
    .map((e) => `<button type="button" class="cl-pad${e.needs ? ' cl-needs' : ''}" data-ev="${esc(e.id)}" data-ctx="ev">${esc(padWords(e))}</button>`)
    .join('');
  const pieces = piecesOn(m.events, m.zone, d);
  const isToday = d === m.today;
  const dayPast = d < m.today;
  let rows = '';
  let nowDrawn = !isToday;
  const nowLine = () => `<div class="cl-pnow" role="img" aria-label="Now, ${esc(T.clock(now.min))}"><span>${esc(T.clock(now.min))}</span><i></i></div>`;
  for (const pc of pieces) {
    if (!nowDrawn && pc.from > now.min) {
      rows += nowLine();
      nowDrawn = true;
    }
    rows += phoneBlock(pc, dayPast || (isToday && pc.to <= now.min));
  }
  if (!nowDrawn) rows += nowLine();
  const last = pieces.length ? Math.max(...pieces.map((p) => Math.min(1440, p.to))) : 0;
  const end = pieces.length
    ? last < 1440
      ? `<div class="cl-pev cl-pend"><span class="cl-pat">Later</span><div class="cl-pfree">Nothing after ${esc(T.clock(last))}</div></div>`
      : ''
    : '<div class="cl-pev cl-pend"><span class="cl-pat"></span><div class="cl-pfree">Nothing on this day</div></div>';
  return `<div class="cl cl-v-phone">
<h1 class="cl-ptitle"><button type="button" class="cl-tbtn" data-today="1" aria-label="${esc(phoneTitle(m))}. Go to today">${esc(phoneTitle(m))}</button></h1>
<div class="cl-wk" role="group" aria-label="Days of the week. Swipe for another week">${strip}</div>
<div class="cl-pdh"><h2>${esc(isToday ? `Today, ${longDay(d)}` : longDay(d))}</h2>${allDay ? `<span class="cl-pads">${allDay}</span>` : ''}</div>
<div class="cl-ptl">${rows}${end}</div>
<button type="button" class="cl-fab" data-new="1" aria-label="New event">${ic('plus')}</button>
</div>`;
}

// ---------- the move sheet (a class, on the phone) ----------
/** The three times offered: an hour before, the class's own time, an hour after (inside the day). */
export const moveTimes = (min) => [min - 60, min, min + 60].filter((x) => x >= 0 && x <= 1440 - 30);
/** What the check line says, from source.moveCheck: { total, busy: [first names], fac } or null. */
export function moveCheckWords(c, date, min, same) {
  const p = T.kp(date);
  const when = `${WEEKDAY[p.wd]} ${p.d}, ${T.clock(min)}`;
  if (same) return { ok: false, text: same === 'past' ? 'That time has passed' : 'That is when it is now' };
  if (!c) return { ok: false, text: 'Who is free shows once the Calendar backend is built' };
  if (!c.busy.length) return { ok: true, text: `${when}: all ${c.total}${c.fac ? ` and ${c.fac}` : ''} are free` };
  return { ok: false, text: `${when}: ${T.andJ(c.busy)} ${c.busy.length === 1 ? 'is' : 'are'} busy` };
}
/** The body of the move sheet (the kit's sheet draws the handle, the title and Close). st: { date, min }. */
export function moveSheetHtml(e, m, st, check) {
  const p0 = T.localParts(m.zone, e.start);
  const days = stripDays(p0.date)
    .map((k) => {
      const p = T.kp(k);
      const gone = k < m.today;
      const on = k === st.date;
      const was = k === p0.date;
      return `<button type="button" class="cl-wd${on ? ' on' : ''}${was ? ' cl-was' : ''}" data-mvday="${k}" aria-pressed="${on}"${gone ? ' disabled' : ''} aria-label="${esc(longDay(k))}${was ? ', when it is now' : ''}"><small>${LETTER[p.wd]}</small><b>${p.d}</b></button>`;
    })
    .join('');
  const nowMin = T.localParts(m.zone, m.nowMs).min;
  const gone = (x) => st.date < m.today || (st.date === m.today && x <= nowMin); // a time that has passed cannot be picked
  const times = moveTimes(p0.min);
  const chips = times.map((x) => `<button type="button" class="cl-mvt${x === st.min ? ' on' : ''}" data-mvmin="${x}" aria-pressed="${x === st.min}"${gone(x) ? ' disabled' : ''}>${esc(T.clock(x))}</button>`).join('');
  const other = !times.includes(st.min);
  const same = (st.date === p0.date && st.min === p0.min) || gone(st.min);
  const w = moveCheckWords(check, st.date, st.min, gone(st.min) ? 'past' : same);
  const n = (Number(e.size) || 0) + (e.fac ? 1 : 0);
  return `<p class="cl-mvl">Day</p><div class="cl-wk cl-wk2" role="group" aria-label="Day">${days}</div>
<p class="cl-mvl">Time</p><div class="cl-mvts" role="group" aria-label="Time">${chips}<button type="button" class="cl-mvt${other ? ' on' : ''}" data-mvother="1" aria-haspopup="menu">${other ? esc(T.clock(st.min)) : 'Other'}</button></div>
<p class="cl-mvok${w.ok ? ' ok' : ''}" role="status">${w.ok ? ic('check') : ''}<span>${esc(w.text)}</span></p>
<div class="cl-mvsa"><button type="button" class="cl-mvgo" data-mvgo="1"${same || !check ? ' disabled' : ''}>Move and tell them</button></div>
${n ? `<p class="cl-mvtell">${esc(m.voiceName || 'We')} ${(m.voiceName || 'We') === 'We' ? 'email' : 'emails'} the ${n} of them.</p>` : ''}`;
}

// ---------- the page states ----------
export const renderLoading = () => '<div class="cl" aria-busy="true"><h1 class="vh">Calendar</h1><p class="cl-msg" role="status">Loading the calendar</p></div>';
export const renderMessage = (text) => `<div class="cl"><h1 class="vh">Calendar</h1><p class="cl-msg" role="alert">${esc(text)}</p></div>`;
