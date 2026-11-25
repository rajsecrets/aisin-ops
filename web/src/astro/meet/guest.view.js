// Meet, the guest pages: what someone outside the team sees from a link (docs/build/CALENDAR-PLAN.md section 4).
//   /meet/answer?code=<14 characters>   a Find a time poll: their own time zone, drag down a day to mark free, a name, Save
//   /meet/book?page=<name>              a booking page: days, free slots, a name and email, Book; the voice confirms
// Pure drawing, no DOM. Ported from Focus Dial meet-site (app.js, time.js), redrawn in our kit. Loads no Admin file.

import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import * as T from './time.js';
import * as P from './poll.js';

const ICON = {
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
};
const ic = (k) => `<svg class="mt-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;
export const ZONES = Object.freeze(['Asia/Kolkata', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore', 'America/New_York', 'America/Los_Angeles', 'Europe/Berlin', 'Australia/Sydney']);
export const zoneChip = (zone, at, act) => `<button type="button" class="mt-chip" data-${act}="1" aria-haspopup="menu">${ic('globe')}Times in ${esc(T.cityOf(zone))} (${esc(T.gmtLabel(T.offsetMin(zone, at)))})${ic('down')}</button>`;
export const message = (title, line) => `<div class="mt-pg mt-msg"><h1>${esc(title)}</h1><p class="mt-line">${esc(line)}</p></div>`;

// ---------- the poll ----------
/** g: { zone, view: 'paint' | 'results' | 'ro', sel: Set, name, mine, drag, open, narrow }. */
export function answerHtml(p, g, people) {
  const sub = g.view === 'paint'
    ? `From ${p.owner.name}${g.zone !== p.zone ? ` in ${T.cityOf(p.zone)}` : ''}. ${T.lenWords(p.lengthMin)}. ${g.narrow ? 'Tap a time, or hold and drag down a day,' : 'Drag down a day'} to mark when you are free.`
    : g.view === 'results' ? `Saved. ${people.length} people have answered.`
    : p.booked ? `Booked: ${T.dayWords(g.zone, p.booked.start)}, ${T.spanOf(g.zone, p.booked.start, p.booked.end)}.` : 'Closed. Answers can no longer change.';
  const best = g.view === 'results' ? P.rankTimes(P.pollSlots(p), p.stepMin, p.lengthMin, people, 3) : [];
  const bestCard = best.length ? `<section class="mt-card"><h2 class="mt-h2">Best times</h2><ul class="mt-best">${best.map((b, i) => bestRow(b, i, people, g)).join('')}</ul></section>` : '';
  const foot = g.view === 'paint'
    ? `<div class="mt-save"><label class="mt-name">${ic('person')}<input id="mt-gname" placeholder="Your name" aria-label="Your name" maxlength="${P.LIMITS.name}" autocomplete="name" value="${esc(g.name)}"></label><button type="button" class="mt-btn mt-main" data-gsave="1"${g.name.trim() ? '' : ' disabled'}>Save</button></div><p class="mt-err" role="alert">${esc(g.err || '')}</p>`
    : g.view === 'results' ? '<div><button type="button" class="mt-btn" data-gedit="1">Edit my times</button></div>' : '';
  return `<div class="mt-pg"><header class="mt-head"><h1>${esc(p.title)}</h1><p class="mt-line" id="mt-sub">${esc(sub)}</p>${zoneChip(g.zone, P.pollSlots(p)[0] || Date.now(), 'gzone')}</header>${bestCard}<div class="mt-wrap" id="mt-wrap">${gridHtml(p, g, people)}</div>${foot}</div>`;
}
function bestRow(b, i, people, g) {
  const on = g.open === i;
  const w = on ? P.bestLines(people, b, g.mine?.id) : null;
  return `<li><button type="button" class="mt-bh" data-gbest="${i}" aria-expanded="${on}"><span class="mt-bt">${esc(T.dayWords(g.zone, b.start))}, ${esc(T.timeWords(g.zone, b.start))}</span>${b.night.length ? `<span class="mt-moon" role="img" aria-label="Night for someone">${ic('moon')}</span>` : ''}<span class="mt-bn">${b.free.length} of ${people.length}</span>${ic(on ? 'down' : 'right')}</button>${on ? `<div class="mt-bd"><p>${esc(T.spanOf(g.zone, b.start, b.end))}, ${esc(T.cityOf(g.zone))} time</p><p class="mt-ink">${esc(w.times)}</p>${w.night ? `<p>${esc(w.night)}</p>` : ''}${w.notFree ? `<p>${esc(w.notFree)}</p>` : ''}</div>` : ''}</li>`;
}
/** The grid in the guest's own zone: open bands white, nights shaded, painted runs ink. Returns html; geometry in g.L. */
export function gridHtml(p, g, people) {
  const L = T.layout(P.pollSlots(p), p.stepMin, g.zone);
  let lo = 1440;
  let hi = 0;
  L.bands.forEach((b) => b.forEach(([a, c]) => { lo = Math.min(lo, a); hi = Math.max(hi, c); }));
  if (lo > hi) { lo = 0; hi = 1440; }
  lo = Math.max(0, Math.floor(lo / 60) * 60 - 60);
  hi = Math.min(1440, Math.ceil(hi / 60) * 60 + 60);
  const ppm = (g.narrow ? 28 : 24) / 30;
  Object.assign(g, { L, lo, ppm });
  const counts = g.view === 'results' ? P.freeCounts(people) : null;
  const best = g.view === 'results' ? P.rankTimes(P.pollSlots(p), p.stepMin, p.lengthMin, people, 3)[g.open >= 0 ? g.open : 0] : null;
  const y = (m) => Math.round((m - lo) * ppm);
  const chosen = g.view === 'paint' ? (g.drag ? g.drag.preview : g.sel) : g.view === 'ro' && g.mine ? g.mine.slots : null;
  const cols = L.cols.map((date, ci) => {
    let h = L.bands[ci].map(([a, b]) => `<i class="mt-band" style="top:${y(a)}px;height:${y(b) - y(a)}px"></i>`).join('');
    for (const [a, b] of [[0, T.DAY_START_MIN], [T.DAY_END_MIN, 1440]]) {
      const A = Math.max(a, lo);
      const B = Math.min(b, hi);
      if (B > A) h += `<i class="mt-night" style="top:${y(A)}px;height:${y(B) - y(A)}px"></i>`;
    }
    for (let m = Math.ceil(lo / 30) * 30 + 30; m < hi; m += 30) h += `<i class="mt-hl${m % 60 ? ' mt-hl2' : ''}" style="top:${y(m)}px"></i>`;
    if (counts) for (const s of L.segs.filter((x) => x.ci === ci)) h += `<i class="mt-gc mt-h${P.heatLevel(counts.get(s.slot) || 0, people.length)}" style="top:${y(s.from) + 1}px;height:${y(s.to) - y(s.from) - 2}px"></i>`;
    if (chosen) for (const [a, b] of T.runsIn(L.segs, ci, chosen)) h += `<div class="mt-blk${g.view === 'ro' ? ' mt-soft' : ''}" style="top:${y(a) + 2}px;height:${y(b) - y(a) - 4}px">Free<span>${esc(T.spanWords(a, b))}</span></div>`;
    if (best) for (const x of T.partsOf(g.zone, best.start, best.end).filter((q) => q.date === date)) h += `<i class="mt-sel" style="top:${y(x.from)}px;height:${y(x.to) - y(x.from)}px"></i>`;
    if (g.view === 'ro' && p.booked) for (const x of T.partsOf(g.zone, p.booked.start, p.booked.end).filter((q) => q.date === date)) h += `<div class="mt-blk" style="top:${y(x.from) + 2}px;height:${y(x.to) - y(x.from) - 4}px">${esc(p.title)}</div>`;
    return `<div class="mt-col" data-ci="${ci}">${h}</div>`;
  }).join('');
  let labels = '';
  for (let m = Math.ceil(lo / 60) * 60; m < hi; m += 60) if (m > lo) labels += `<span style="top:${y(m)}px">${T.hourLabel(m)}</span>`;
  const tpl = `grid-template-columns:repeat(${L.cols.length}, minmax(0, 1fr))`;
  const head = L.cols.map((d) => { const k = T.kp(d); return `<div class="mt-dh"><small>${T.WD[k.wd]}</small><b>${k.d}</b></div>`; }).join('');
  return `<div class="mt-grid"><div class="mt-ghd"><span></span><div class="mt-gdh" style="${tpl}">${head}</div></div><div class="mt-gbd" style="height:${y(hi)}px"><div class="mt-ghr" aria-hidden="true">${labels}</div><div class="mt-cols${g.view === 'paint' ? ' mt-paint' : ''}" style="${tpl}" role="application" aria-label="Times you are free, ${esc(T.cityOf(g.zone))} time">${cols}</div></div></div>`;
}

// ---------- the booking page ----------
/** b: { zone, day, slot, done, err, name, email }; page: { title, host: { name, uid }, lengthMin, line }; days, slots: from poll.js. */
export function bookHtml(page, b, days, slots, voice) {
  if (b.done) {
    return `<div class="mt-pg mt-book"><span class="mt-ok">${ic('check')}</span><h1>You are booked</h1><p class="mt-line">${esc(b.done.when)}, ${esc(T.cityOf(b.zone))} time</p>
<p class="mt-sign">${voice.name ? `${faceHtml({ uid: 'voice', name: voice.name }, { size: 24 })}<span>${esc(voice.name)} sent the invite to ${esc(b.done.email)} and will remind you a day before.</span>` : `<span>The invite went to ${esc(b.done.email)}. We will remind you a day before.</span>`}</p>
<p class="mt-line mt-from">${esc(voice.sign)}</p><button type="button" class="mt-lnk" data-again="1">Book another time</button></div>`;
  }
  const dayBtns = days.map((d) => { const k = T.kp(d); return `<button type="button" class="mt-day" data-bday="${d}" aria-pressed="${b.day === d}" aria-label="${esc(T.dayKeyWords(d))}"><small>${T.WD[k.wd]}</small><b>${k.d}</b></button>`; }).join('');
  const slotBtns = slots.length ? slots.map((t) => `<button type="button" class="mt-slot" data-bslot="${t}" aria-pressed="${b.slot === t}">${esc(T.timeWords(b.zone, t))}</button>`).join('') : '<p class="mt-line">No free time this day.</p>';
  const form = b.slot != null ? `<form class="mt-form" id="mt-bform" novalidate><p class="mt-line">${esc(T.dayWords(b.zone, b.slot))}, ${esc(T.spanOf(b.zone, b.slot, b.slot + page.lengthMin * T.MIN))}</p>
<label class="mt-field"><span>Your name</span><input id="mt-bname" name="name" autocomplete="name" maxlength="${P.LIMITS.name}" value="${esc(b.name || '')}"></label>
<label class="mt-field"><span>Email</span><input id="mt-bemail" name="email" type="email" inputmode="email" autocomplete="email" maxlength="254" value="${esc(b.email || '')}"></label>
<p class="mt-err" role="alert">${esc(b.err || '')}</p><button type="submit" class="mt-btn mt-main mt-go">Book</button></form>` : '';
  return `<div class="mt-pg mt-book">${faceHtml(page.host, { size: 64 })}<h1>${esc(page.title)}</h1><p class="mt-line">${esc(page.line)}</p>${zoneChip(b.zone, slots[0] || Date.now(), 'bzone')}
<div class="mt-days" role="group" aria-label="Day">${dayBtns || '<p class="mt-line">No free days in the next three weeks.</p>'}</div>
<div class="mt-slots" role="group" aria-label="Time">${days.length ? slotBtns : ''}</div>${form}</div>`;
}
