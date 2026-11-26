// Participant Today, variation A "Ticket and week sheet" (mockups/m30-member-portal/today.html, approved 25 Nov 2026;
// docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md, M30 member Today A). Pure: no clock, no DOM, no Firebase.
//
//   todayVm(ctx, moment, list)   the Today part of the view model when the moment is the next class or a live one
//                                (cohort-participant.model.js passes its ctx, the moment and the coming instances)
//   todayHtml(t)                 its markup; every value goes through esc()
//   leftText(left, all, doneText) the countdown line ("53 minutes left"), shared with the client as she ticks
//   tickId(n, k), rowId(n)       the ids readingsDone keeps (V2_PATTERNS.READING_TICK: c3r1, c3row)
//
// The page: the date line and the big title ("Class 3 is tomorrow"), the class as a ticket in the track colour, the
// sheet of what to do before it with a tick each and the minutes left, feedback as a quiet future row, and one
// certificate row that links to Me. Every other moment (feedback open, missed, confirmed and the rest) keeps its card.

import { esc } from '../../static/esc.js';
import { avatarImg } from '../../static/cohort/avatar.js';
import { icon } from '../../static/vendor/lucide.js';
import { addDaysToDate, formatTime, isZone, localDate, sessionEnd, zonedParts } from '../../../../shared/time.js';
import { dateOnly, firstName, longDate, timeRange } from './cohort-participant.model.js';

const MIN = 60 * 1000;
// Join the call shows on the ticket from this many minutes before the start until the end (the calendar line before)
export const JOIN_EARLY_MIN = 10;
// her row in the class doc: one idea that was new, one she doubts, one question
export const ROW_MINUTES = 5;
// the feedback form, as the feedback page says it
const FEEDBACK_MINUTES = 2;
// Technical wine #5A1A2A, Governance teal #123B3D (website brand.css); any other track is drawn in ink
const TONE = { technical: 'wine', governance: 'teal' };
const DAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const SHORT = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const ATTENDED = ['Attended', 'AttendedElsewhere'];

export const tickId = (n, k) => `c${n}r${k}`;
export const rowId = (n) => `c${n}row`;
const clock = (t, zone) => formatTime(t, zone).replace(/ \S+$/, ''); // "8:00 pm": the zone is said once, on the ticket
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "53 minutes left", "1 minute left", "2 to do"; doneText once everything is ticked. */
export function leftText(left, all, doneText) {
  if (!all.count) return '';
  if (all.minutes > 0) return left.minutes > 0 ? `${plural(left.minutes, 'minute')} left` : left.count > 0 ? `${left.count} to do` : doneText;
  return left.count > 0 ? `${left.count} to do` : doneText;
}

/** How far the class is: today, tomorrow, within the week (its weekday) or later (its date). */
function dayWord(start, now, zone) {
  const d = localDate(start, zone);
  const today = localDate(now, zone);
  if (d === today) return { key: 'today', word: 'Today', title: 'today', see: 'later', before: `Before ${clock(start, zone)}` };
  const day = zonedParts(start, zone).weekday;
  if (d === addDaysToDate(today, 1)) return { key: 'tomorrow', word: 'Tomorrow', title: 'tomorrow', see: 'tomorrow', before: `Before ${DAYS[day]}` };
  if (d <= addDaysToDate(today, 6)) return { key: 'week', word: DAYS[day], title: `on ${DAYS[day]}`, see: `on ${DAYS[day]}`, before: `Before ${DAYS[day]}` };
  const date = dateOnly(start, zone);
  return { key: 'later', word: date, title: `on ${date}`, see: `on ${date}`, before: `Before ${date}` };
}

/**
 * The Today view model for the next class or the live one, or null for any other moment.
 * ctx: the model's context (now, zone, groupZone, group, cohort, trackId, curriculum, docs, counts, marks, status, set,
 * input); moment: the model's moment; list: the coming instances (own and booked visits) sorted by start.
 */
export function todayVm(ctx, moment, list) {
  if (!moment || (moment.kind !== 'next' && moment.kind !== 'live')) return null;
  const { now, zone } = ctx;
  const live = moment.kind === 'live';
  const i = live ? list.find((x) => now >= x.start && now < sessionEnd(x.start, x.durationMin || 0)) : list.find((x) => x.start > now);
  if (!i) return null;
  const input = ctx.input || {};
  const people = input.people || {};
  const me = input.me || {};
  const n = i.number;
  const end = sessionEnd(i.start, i.durationMin || 0);
  const c = ctx.curriculum.get(n);
  const count = ctx.set('sessionCount');
  const day = dayWord(i.start, now, zone);
  const tone = TONE[ctx.trackId] || 'ink';

  // the people: her group's faces and its facilitators (a visit: that group's facilitators by name only)
  const g = ctx.group;
  const facUids = i.visit ? [] : g?.facilitatorUids || [];
  const facFull = i.visit ? (i.facilitatorNames || []).filter(Boolean) : facUids.map((u) => people[u]?.name || '').filter(Boolean);
  const faces = i.visit ? [] : (g?.memberUids || []).map((u) => ({ uid: u, name: u === me.uid ? me.name || people[u]?.name || '' : people[u]?.name || '' }));
  const fac = facUids.map((u) => ({ uid: u, name: people[u]?.name || '' }));
  const groupName = i.visit ? i.groupName || 'Another group' : g?.name || '';
  const facFirst = facFull.map(firstName).filter(Boolean);
  const who = i.visit
    ? `Visiting ${groupName}`
    : [groupName, faces.length ? `${plural(faces.length, 'person', 'people')}${facFirst.length ? ` and ${facFirst.join(' and ')}` : ''}` : ''].filter(Boolean).join(', ');

  // the group's clock beside hers when the two read differently (G18)
  const gz = i.visit ? null : ctx.groupZone;
  const theirs = gz && gz !== zone && isZone(gz) && formatTime(i.start, gz) !== formatTime(i.start, zone) ? `${formatTime(i.start, gz)}, your group's time` : '';

  // Join the call: from JOIN_EARLY_MIN before the start until the end; before that the calendar line
  const meet = i.meetLink || (i.visit ? '' : g?.calendar?.meetLink || '');
  const near = now >= i.start - JOIN_EARLY_MIN * MIN && now < end;
  const join = near && meet ? { label: 'Join the call', href: meet } : null;
  const calendar = join ? '' : `${meet ? `Join opens here ${JOIN_EARLY_MIN} minutes before. ` : ''}The invite is in your Google Calendar.`;

  // the sheet: each reading, then her row in the class doc
  const done = input.member?.readingsDone && typeof input.member.readingsDone === 'object' ? input.member.readingsDone : {};
  const items = (c?.readings || []).map((r, k) => {
    const minutes = Number(r.minutes) > 0 ? Math.round(Number(r.minutes)) : 0;
    return { id: tickId(n, k + 1), title: r.title || `Reading ${k + 1}`, sub: minutes ? `Reading ${k + 1}, ${minutes} min` : `Reading ${k + 1}`, minutes, href: r.href && r.href !== '#' ? r.href : '', external: /^https:/i.test(r.href || '') };
  });
  const doc = ctx.docs?.[n] || '';
  if (doc) items.push({ id: rowId(n), title: 'Write your row in the class doc', sub: `One idea that was new, one you doubt, one question. About ${ROW_MINUTES} min`, minutes: ROW_MINUTES, href: doc && doc !== '#' ? doc : '', external: /^https:/i.test(doc) });
  for (const it of items) it.done = done[it.id] === true;
  const all = { count: items.length, minutes: items.reduce((a, x) => a + x.minutes, 0) };
  const left = { count: items.filter((x) => !x.done).length, minutes: items.filter((x) => !x.done).reduce((a, x) => a + x.minutes, 0) };
  const doneText = live ? 'All done. See you in class' : `All done. See you ${day.see}`;

  // feedback: a quiet future row before the class; while it is on, the open form (the live moment's)
  let feedback = null;
  if (live && moment.feedback) feedback = { title: moment.feedback.label, sub: moment.box ? `${moment.box.title.replace(/\.$/, '')}, about ${FEEDBACK_MINUTES} minutes. ${moment.box.text}` : `About ${FEEDBACK_MINUTES} minutes`, href: moment.feedback.href };
  else if (!live && !i.visit) {
    // the form opens with the class (feedbackWindow) and is the page's first thing once the class ends
    const wd = SHORT[zonedParts(end, zone).weekday];
    feedback = { title: 'Feedback after class', sub: `${wd} ${clock(end, zone)}, about ${FEEDBACK_MINUTES} minutes. It shows here then.` };
  }

  // the certificate row: classes she came to of the ones it needs, and the strip
  const { attended, needed } = ctx.counts;
  const risky = ctx.status === 'AtRisk';
  const cells = ctx.marks.map((m) => (ATTENDED.includes(m.value) ? 'd' : m.value === 'Missed' ? 'x' : m.number === n ? 'n' : ''));
  const cert = {
    title: risky ? 'Certificate at risk' : 'Certificate on track',
    sub: risky ? 'You cannot miss another class and keep it. See what is left in Me' : `${attended} of ${plural(needed, 'class', 'classes')}. See what is left in Me`,
    href: '#me',
    cells,
    risky,
  };

  const date = dateOnly(i.start, zone);
  return {
    tone,
    dateLine: longDate(now, zone),
    title: live ? `Class ${n} is on now` : `Class ${n} is ${day.title}`,
    ticket: {
      live,
      when: `${date}, ${timeRange(i.start, end, zone)}`,
      theirs,
      name: c?.title || `Class ${n}`,
      lead: [`Class ${n}${count ? ` of ${count}` : ''}`, facFull.length ? `with ${facFull.join(' and ')}` : ''].filter(Boolean).join(' '),
      faces,
      fac,
      who,
      big: live ? 'On now' : day.word,
      small: live ? `until ${clock(end, zone)}` : clock(i.start, zone),
      join,
      calendar,
      near,
    },
    sheet: items.length ? { title: live ? 'For this class' : day.before, items, all, left, leftText: leftText(left, all, doneText), doneText } : null,
    feedback,
    cert: ctx.marks.length ? cert : null,
    sentNote: moment.sentNote || '',
  };
}

// ---------- the markup ----------

const face = (p, size, cls = '') => avatarImg(p.uid, { name: p.name, size, cls });

function ticketHtml(t, tone) {
  const k = t.ticket;
  const faces = k.faces.length || k.fac.length
    ? `<div class="ct-faces"><span class="ct-stack">${k.faces.map((p) => face(p, 30)).join('')}</span>${k.fac.length ? `<span class="ct-fac">${k.fac.map((p) => face(p, 30)).join('')}</span>` : ''}<span class="ct-who">${esc(k.who)}</span></div>`
    : `<p class="ct-who solo">${esc(k.who)}</p>`;
  const act = k.join
    ? `<a class="ct-join" href="${esc(k.join.href)}" target="_blank" rel="noopener">${icon('join', { size: 20 })}<span>${esc(k.join.label)}</span></a>`
    : `<p class="ct-cal">${esc(k.calendar)}</p>`;
  return `<article class="ct-ticket t-${esc(tone)}${k.live ? ' is-live' : ''}" aria-labelledby="ct-name">
  <div class="ct-main">
    <p class="ct-when">${esc(k.when)}</p>
    <h2 class="ct-name" id="ct-name">${esc(k.name)}</h2>
    <p class="ct-lead">${esc(k.lead)}</p>
    ${k.theirs ? `<p class="ct-theirs">${esc(k.theirs)}</p>` : ''}
    ${faces}
  </div>
  <div class="ct-stub${k.join ? ' has-join' : ''}">
    <p class="ct-big">${esc(k.big)}</p>
    <p class="ct-small">${esc(k.small)}</p>
    ${act}
  </div>
</article>`;
}

function sheetHtml(s) {
  const items = s.items
    .map((it) => {
      const text = `<b>${esc(it.title)}</b><span>${esc(it.sub)}</span>`;
      const body = it.href ? `<a class="ct-tx" href="${esc(it.href)}"${it.external ? ' target="_blank" rel="noopener"' : ''}>${text}</a>` : `<span class="ct-tx">${text}</span>`;
      return `<li class="ct-item${it.done ? ' done' : ''}" data-tick="${esc(it.id)}" data-min="${esc(it.minutes)}"><button type="button" class="ct-tick" aria-pressed="${it.done ? 'true' : 'false'}"><span class="sr">Done: ${esc(it.title)}</span>${icon('approve', { size: 16 })}</button>${body}</li>`;
    })
    .join('');
  return `<section class="ct-sheet" aria-labelledby="ct-sheet-h">
  <div class="ct-sh"><h2 id="ct-sheet-h">${esc(s.title)}</h2><span class="ct-left" data-left data-all="${esc(s.all.count)}" data-all-min="${esc(s.all.minutes)}" data-done-text="${esc(s.doneText)}" role="status">${esc(s.leftText)}</span></div>
  <ul class="ct-items">${items}</ul>
</section>`;
}

/** The whole Today panel body for the next or live class. */
export function todayHtml(t) {
  if (!t) return '';
  const fb = t.feedback
    ? t.feedback.href
      ? `<a class="ct-row ct-fb" href="${esc(t.feedback.href)}">${icon('feedback', { size: 20 })}<span class="ct-rt"><b>${esc(t.feedback.title)}</b><span>${esc(t.feedback.sub)}</span></span><span class="ct-chev" aria-hidden="true">${icon('chevronRight', { size: 16 })}</span></a>`
      : `<div class="ct-row ct-fb later">${icon('hours', { size: 20 })}<span class="ct-rt"><b>${esc(t.feedback.title)}</b><span>${esc(t.feedback.sub)}</span></span></div>`
    : '';
  const cert = t.cert
    ? `<a class="ct-row ct-cert" href="${esc(t.cert.href)}"><span class="ct-mini t-${esc(t.tone)}" aria-hidden="true">${t.cert.cells.map((k) => `<i${k ? ` class="m-${k}"` : ''}></i>`).join('')}</span><span class="ct-rt"><b>${esc(t.cert.title)}</b><span>${esc(t.cert.sub)}</span></span><span class="ct-chev" aria-hidden="true">${icon('chevronRight', { size: 16 })}</span></a>`
    : '';
  return `<div class="ct" data-today>
  <p class="cp-label ct-date">${esc(t.dateLine)}</p>
  <h1 class="cp-title ct-title" id="cp-h-today" tabindex="-1">${esc(t.title)}</h1>
  ${ticketHtml(t, t.tone)}
  ${t.sheet || fb ? `<div class="ct-card">${t.sheet ? sheetHtml(t.sheet) : ''}${fb}</div>` : ''}
  ${cert ? `<div class="ct-card ct-certcard">${cert}</div>` : ''}
  ${t.sentNote ? `<p class="ct-note">${icon('attended', { size: 16 })}<span>${esc(t.sentNote)}</span></p>` : ''}
</div>`;
}
