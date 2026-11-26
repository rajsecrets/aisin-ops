// Participant Group, variation A "The round table", made cleaner (mockups/m30-member-portal/group.html, approved
// 25 Nov 2026; docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md, M30 member Group A). Pure: no clock, no DOM, no Firebase.
//
//   thisWeekClass(sessions, groupId, now)   the group's class of this week: the first that has not ended, else the last
//   docIdOf(href)                           the doc id inside one of our class doc links, else ''
//   firstLine(text)                         the first line of a row, trimmed and cut to ROW_LINE_MAX
//   tableVm(ctx, fac, people, me)           the Group part of the view model (cohort-participant.model.js passes its ctx)
//   tableHtml(t)                            its markup; every value goes through esc()
//   sampleClassRows(sessions, groupId, now) the sample rows for ?mock=1 (this week's number, five of eight written)
//
// The page: the group's time and its name, then the one picture: the facilitator and the members as faces around a
// plain table, a quiet tick in the track colour on each member who wrote this week's row, and one line under it
// ("5 of 8 wrote their row"). Then the three newest rows as quiet quotes with a face each, and one crimson Write your
// row while hers is empty. The facilitator's Message is a tap on their face: a small sheet (a native dialog).
// The rows come from input.classRows ({ number, rows: [{ uid, text, at }] | null }), read once by
// cohort-participant.data.js with docs/part-log.js readRows. A missing doc or row: the face shows, no quote, no tick.

import { ALL_HOSTS, isLiveHost, normHost } from '../../../../shared/sites.js';
import { esc } from '../../static/esc.js';
import { icon } from '../../static/vendor/lucide.js';
import { faceHtml } from '../ui/face.js';
import { firstName, ms } from './cohort-participant.model.js';

const MIN = 60 * 1000;
// Technical wine #5A1A2A, Governance teal #123B3D (website brand.css); any other track is drawn in ink
const TONE = { technical: 'wine', governance: 'teal' };
const SKIP = ['Cancelled', 'NotHeld'];
export const QUOTES_MAX = 3;
export const ROW_LINE_MAX = 160;
const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;
// our own hosts (a link to one of our docs): the one list in shared/sites.js, and this computer while building
const OUR_HOST = { test: (h) => isLiveHost(h) || ALL_HOSTS.includes(normHost(h)) || ['localhost', '127.0.0.1'].includes(normHost(h)) };

/** This week's class of the group: { number, start }, or null when it has no class with a number and a time. */
export function thisWeekClass(sessions, groupId, now) {
  const own = (sessions || [])
    .filter((s) => s && (!groupId || s.groupId === groupId) && !SKIP.includes(s.status) && Number.isInteger(s.number) && ms(s.startsAt) != null)
    .sort((a, b) => ms(a.startsAt) - ms(b.startsAt));
  if (!own.length) return null;
  const end = (s) => ms(s.startsAt) + (Number(s.durationMin) || 0) * MIN;
  const s = own.find((x) => end(x) > now) || own[own.length - 1];
  return { number: s.number, start: ms(s.startsAt) };
}

/** The doc id in /docs/<id> or /docs/doc?id=<id> (relative, or on our own host); anything else is never read. */
export function docIdOf(href) {
  const s = String(href ?? '').trim();
  if (!s || s.length > 400) return '';
  let u;
  try {
    u = new URL(s, 'https://aisafetyindia.org');
  } catch {
    return '';
  }
  if (!/^https?:$/.test(u.protocol) || !OUR_HOST.test(u.hostname)) return '';
  if (!s.startsWith('/') && !/^https?:\/\//i.test(s)) return ''; // a bare word or another scheme is never a doc link
  const m = /^\/docs\/([^/]+)\/?$/.exec(u.pathname);
  const id = m && m[1] !== 'doc' ? m[1] : u.pathname === '/docs/doc' ? u.searchParams.get('id') || '' : '';
  return SAFE_ID.test(id) ? id : '';
}

/** The first line of a row's plain text: the line it starts with, spaces folded, cut at a word near ROW_LINE_MAX. */
export function firstLine(text) {
  const line = String(text ?? '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).find(Boolean) || '';
  if (line.length <= ROW_LINE_MAX) return line;
  const cut = line.slice(0, ROW_LINE_MAX);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > ROW_LINE_MAX * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:]+$/, '')}...`;
}

/** The Group part of the view model, or null when she has no group. fac: facilitatorVm (its Message link). */
export function tableVm(ctx, fac, people, me) {
  const g = ctx.group;
  if (!g) return null;
  const week = thisWeekClass(ctx.input?.sessions, g.id, ctx.now);
  const doc = week ? String(ctx.docs?.[week.number] || '') : '';
  const cr = ctx.input?.classRows;
  const rows = week && doc && cr && cr.number === week.number && Array.isArray(cr.rows) ? cr.rows : null;
  const byUid = new Map();
  for (const r of rows || []) if (r && typeof r.uid === 'string' && !byUid.has(r.uid)) byUid.set(r.uid, r);
  const lineOf = (uid) => firstLine(byUid.get(uid)?.text);
  const nameOf = (uid) => String(people?.[uid]?.name || '');

  const facs = (g.facilitatorUids || []).map((uid, i) => ({ uid, name: nameOf(uid), first: firstName(nameOf(uid)) || 'Facilitator', fac: true, head: i === 0 }));
  const members = (g.memberUids || []).map((uid) => {
    const mine = uid === me?.uid;
    return { uid, name: nameOf(uid), first: mine ? 'You' : firstName(nameOf(uid)), me: mine, wrote: !!(rows && lineOf(uid)) };
  });
  const wrote = members.filter((m) => m.wrote).length;
  const quotes = rows
    ? members
        .filter((m) => m.wrote)
        .map((m) => ({ uid: m.uid, name: m.name, first: m.first, text: lineOf(m.uid), at: ms(byUid.get(m.uid)?.at) ?? 0 }))
        .sort((a, b) => b.at - a.at)
        .slice(0, QUOTES_MAX)
        .map(({ at, ...q }) => q)
    : [];
  const mine = members.find((m) => m.me);
  const write = rows && mine && !mine.wrote ? { label: 'Write your row', href: doc } : null;

  // the sheet behind the facilitator's face: Message (the Me rule: Slack or email) and the group's Slack channel
  const slackName = String(g.calendar?.slackChannel || '');
  const slackHref = String(ctx.links?.slack || '');
  const slack = slackName && slackHref ? { label: slackName.startsWith('#') ? slackName : `#${slackName}`, href: slackHref } : null;
  const head = facs[0] || null;
  const message = head && fac?.uid === head.uid ? fac.message || null : null;
  const sheet = head && (message || slack) ? { uid: head.uid, name: head.name || head.first, role: facs.length > 1 ? 'One of your facilitators' : 'Your facilitator', message, slack } : null;

  return {
    tone: TONE[ctx.trackId] || 'ink',
    seats: [...facs, ...members],
    count: rows ? `${wrote} of ${members.length} wrote their row` : '',
    quotes,
    write,
    sheet,
  };
}

const SAID = (p) => [p.me ? 'You' : p.name || p.first, p.fac ? 'facilitator' : '', p.wrote ? 'wrote their row' : ''].filter(Boolean).join(', ');

function seatHtml(p, t) {
  const face = faceHtml({ uid: p.uid, name: p.name }, { size: 56 });
  const tick = p.wrote ? `<span class="gt-ok" aria-hidden="true">${icon('approve', { size: 16 })}</span>` : '';
  const inner = `<span class="gt-face">${face}${tick}</span><span class="gt-nm" aria-hidden="true">${esc(p.first)}</span>`;
  const cls = `gt-seat${p.fac ? ' fac' : ''}${p.me ? ' you' : ''}${p.wrote ? ' w' : ''}`;
  if (p.head && t.sheet) {
    return `<li class="${cls}"><button type="button" class="gt-tap" data-sheet="cp-fac-sheet" aria-haspopup="dialog" aria-label="${esc(`${SAID(p)}. Message`)}">${inner}</button></li>`;
  }
  return `<li class="${cls}"><span class="gt-tap">${inner}<span class="sr">${esc(SAID(p))}</span></span></li>`;
}

function sheetHtml(s) {
  if (!s) return '';
  const ext = (l) => (l.external ? ' target="_blank" rel="noopener"' : '');
  const rows = [
    s.message ? `<a class="cp-row" href="${esc(s.message.href)}"${ext(s.message)}>${icon('feedback', { size: 20 })}<span class="cp-rt"><b>${esc(s.message.label)}</b></span></a>` : '',
    s.slack ? `<a class="cp-row" href="${esc(s.slack.href)}" target="_blank" rel="noopener">${icon('people', { size: 20 })}<span class="cp-rt"><b>Group channel</b><span>${esc(s.slack.label)}</span></span></a>` : '',
  ].join('');
  return `<dialog class="cp-sheet gt-sheet" id="cp-fac-sheet" aria-labelledby="cp-fac-h"><div class="cp-sheet-bar"><button type="button" class="cp-x" data-close aria-label="Close">${icon('close', { size: 16 })}</button></div>
  <div class="gt-sh">${faceHtml({ uid: s.uid, name: s.name }, { size: 64 })}<div class="cp-rt"><h2 id="cp-fac-h">${esc(s.name)}</h2><span>${esc(s.role)}</span></div></div>
  <div class="cp-group cp-list">${rows}</div></dialog>`;
}

/** The Group body under the head: the table, the line, the quotes and Write your row, and the facilitator's sheet. */
export function tableHtml(t) {
  if (!t) return '';
  const n = Math.min(Math.max(t.seats.length, 1), 16);
  const quotes = t.quotes.length
    ? `<ul class="gt-qs" aria-label="Newest rows this week">${t.quotes.map((q) => `<li class="gt-q">${faceHtml({ uid: q.uid, name: q.name }, { size: 32 })}<p><span class="gt-qn">${esc(q.first)}</span>${esc(q.text)}</p></li>`).join('')}</ul>`
    : '';
  const write = t.write ? `<a class="btn cp-fill gt-write" href="${esc(t.write.href)}">${icon('doc', { size: 20 })}<span>${esc(t.write.label)}</span></a>` : '';
  const side = quotes || write ? `<div class="gt-side">${quotes}${write}</div>` : '';
  return `<div class="gt t-${esc(t.tone)}${side ? '' : ' solo'}">
  <div class="gt-main"><ul class="gt-ring n${n}" aria-label="Your group">${t.seats.slice(0, 16).map((p) => seatHtml(p, t)).join('')}</ul>${t.count ? `<p class="gt-count">${esc(t.count)}</p>` : ''}</div>
  ${side}
</div>${sheetHtml(t.sheet)}`;
}

// ---------- the sample (?mock=1) ----------

// the five rows the sample group wrote this week, newest first (the mockup's people; Pooja, Om and Yash have not)
const SAMPLE = [
  ['u-dev', 'New to me: a probe can find an idea the model never says out loud.\nI doubt: that probes scale.'],
  ['u-nikhil', 'I doubt we can tell when a model hides what it can do.'],
  ['u-tara', 'I doubt red teaming keeps up once models beat the testers.'],
  ['u-harsh', 'Question: who checks the people who write the evals?'],
  ['u-lina', 'New to me: models can do worse on purpose in a test.'],
];

/** The sample rows for this week's class of the sample group (every row an hour older than the one before). */
export function sampleClassRows(sessions, groupId, now) {
  const week = thisWeekClass(sessions, groupId, now);
  if (!week) return null;
  return { number: week.number, rows: [...SAMPLE.map(([uid, text], i) => ({ uid, text, at: now - (i + 1) * 60 * MIN })), { uid: 'u-om', text: '', at: null }] };
}
