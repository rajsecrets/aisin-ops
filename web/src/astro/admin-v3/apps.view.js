// The new Admin (v3), the Suite home: U3 "Live and recent" (mockups/m25-declutter/u3.html, approved 25 Nov 2026; the
// plan is docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md, "U3 Suite home"). The question the page answers: "What was I just
// working on?" The old page listed the five apps again beside the sidebar that already lists them.
//
//   Live now   one slim row, only when something is live: the live deck, the form taking answers, the doc being written
//   Recent     up to 8 files from Docs, Forms, Slides, Email and Calendar, newest first, each drawn as itself
//
// Pure string building: no DOM, no clock (now is passed in). Every value goes through esc() (src/static/esc.js, passed in
// with useEscape), and the page's policy refuses style attributes, so every size and colour is a class in apps.css.
// The five reads are apps.sources.js; apps.client.js puts them together.
import { navFor, isTeam } from '../admin-v2/shell.js';
import { clock, dayKeyWords, localParts, HOME_ZONE, kp, addDays } from '../meet/time.js';
import { svg } from './shell.views.js';
import { faceHtml } from '../ui/face.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/apps.view.js: call useEscape(esc) first');
};

// ---------- the numbers ----------
export const RECENT_MAX = 8; // two rows of four at 1440
export const PER_APP = 2; // so one busy app never fills the page
export const WRITING_MS = 15 * 60000; // a doc edited this recently is "being written"
export const APP_KEYS = Object.freeze(['docs', 'forms', 'slides', 'email', 'calendar']);
const APP_NAME = Object.freeze({ docs: 'Docs', forms: 'Forms', slides: 'Slides', email: 'Email', calendar: 'Calendar' });
const ICON = Object.freeze({ docs: 'docs', forms: 'forms', slides: 'slides', email: 'email', calendar: 'sessions' });

// ---------- who sees which app (the sidebar's own rule, shell.views.js appsGroupHtml) ----------
/**
 * The apps whose files this person may see here: the same people the sidebar shows each app to. Docs follows the docs
 * power, Forms and Slides the forms power (Slides has no power of its own), Email is the mailbox (admins only, as the
 * Email page), Calendar is the team. Inside an app its own read returns only what the person may open.
 */
export function appsFor(me, cohortId, limits) {
  const nav = new Set(isTeam(me) ? navFor(me, cohortId || null, limits).map((n) => n.key) : []);
  return Object.freeze({ docs: nav.has('docs'), forms: nav.has('forms'), slides: nav.has('forms'), email: nav.has('inbox') && me?.role === 'admin', calendar: isTeam(me) });
}

// ---------- words ----------
const zoneOf = (z) => (typeof z === 'string' && z ? z : HOME_ZONE);
/** "today 9:38 pm", "yesterday 6:10 pm", then the day: "Tue 24 Nov". 0 or a bad time: '' */
export function whenWords(ms, now, zone) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const z = zoneOf(zone);
  let a;
  let b;
  try {
    a = localParts(z, ms);
    b = localParts(z, now);
  } catch {
    return '';
  }
  if (a.date === b.date) return `today ${clock(a.min)}`;
  if (a.date === addDays(b.date, -1)) return `yesterday ${clock(a.min)}`;
  return dayKeyWords(a.date);
}
/** "Fri 4 Dec" */
const dayOf = (ms, zone) => {
  try {
    return dayKeyWords(localParts(zoneOf(zone), ms).date);
  } catch {
    return '';
  }
};
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A deck's "used" words ("Tue 17 Nov") as an instant: the latest such day not after now, at noon in the zone. Slides
 * keeps no time for a deck yet (its database is not switched on), so the order of the wall comes from these words.
 */
export function usedAt(words, now, zone) {
  const m = /^(?:[A-Z][a-z]{2} )?(\d{1,2}) ([A-Z][a-z]{2})$/.exec(text(words, 20));
  if (!m) return 0;
  const mon = MON3.indexOf(m[2]);
  if (mon < 0) return 0;
  let y;
  try {
    y = kp(localParts(zoneOf(zone), now).date).y;
  } catch {
    return 0;
  }
  for (const yy of [y, y - 1]) {
    const t = Date.UTC(yy, mon, Number(m[1]), 6, 30); // noon in India, morning in Europe
    if (t <= now) return t;
  }
  return 0;
}

// ---------- addresses: always a page of this site, the review words carried in the sample ----------
const tail = (o) => (o.mock ? `mock=1&as=${encodeURIComponent(/^[a-z]{1,16}$/.test(o.as || '') ? o.as : 'owner')}` : '');
const withQ = (path, o) => {
  const t = tail(o);
  return t ? `${path}${path.includes('?') ? '&' : '?'}${t}` : path;
};
const okHref = (h) => /^\/(?![/\\])[^\s"'<>]*$/.test(String(h || ''));

// ---------- each app's files as one shape ----------
// { app, id, title, quiet, at, href, pic }; pic is drawn by picHtml. A live tile also has line (strong, rest) and dot.

/** Docs: listDocs() rows. The doc edited in the last 15 minutes is being written now. */
export function fromDocs(list, o) {
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    if (!d || d.trashed || !SAFE_ID.test(String(d.id || ''))) continue;
    const at = num(d.updatedAt);
    if (at <= 0) continue; // never written: not a recent file
    const title = text(d.week ? `Week ${d.week}: ${d.title || 'Untitled doc'}` : d.title || 'Untitled doc');
    const group = text(d.groupName, 60);
    out.push({ app: 'docs', id: d.id, title, at, href: withQ(`/docs/doc?id=${encodeURIComponent(d.id)}`, o), quiet: [group, whenWords(at, o.now, o.zone)].filter(Boolean).join(', '), pic: { kind: 'doc', head: text(d.title || 'Untitled doc', 90), body: text(d.preview?.main, 240) }, writing: o.now - at >= 0 && o.now - at <= WRITING_MS, group });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Forms: listForms() rows. A form taking answers is Live and open now. */
export function fromForms(list, o) {
  const out = [];
  for (const f of Array.isArray(list) ? list : []) {
    if (!f || !SAFE_ID.test(String(f.id || ''))) continue;
    const draft = !Number.isInteger(f.liveVersion) || f.state === 'Draft';
    const closes = num(f.closesAt);
    const opens = num(f.opensAt);
    const open = !draft && f.state !== 'Closed' && (!closes || closes > o.now) && (!opens || opens <= o.now);
    const n = num(f.answerCount);
    const quiet = draft ? 'Draft' : open ? [plural(n, 'answer', 'answers'), closes ? `closes ${dayOf(closes, o.zone)}` : ''].filter(Boolean).join(', ') : `${plural(n, 'answer', 'answers')}, closed`;
    const at = num(f.updatedAt) || num(f.createdAt);
    const page = draft ? 'build' : 'results';
    out.push({ app: 'forms', id: f.id, title: text(f.title) || 'Untitled form', at, href: withQ(`/forms/${page}?f=${encodeURIComponent(f.id)}`, o), quiet, pic: { kind: 'form', n: draft ? 2 : 3, head: text(f.title, 90) || 'Untitled form', body: text(f.purpose, 160) }, open, closes, closesWords: closes ? dayOf(closes, o.zone) : '', answers: n });
  }
  return out.sort((a, b) => b.at - a.at);
}

const toneOf = (d) => {
  const t = d.track || ({ crimson: 'technical', teal: 'governance' })[d.theme] || '';
  if (t === 'technical') return 'tech';
  if (t === 'governance') return 'gov';
  return ['paper', 'saffron'].includes(d.theme) ? 'light' : 'dark'; // never blue or violet: indigo and forest draw as ink
};
const shapeOf = (kind) => (['poll', 'quiz', 'multi'].includes(kind) ? 'bars' : ['scale', 'spectrum', 'shift'].includes(kind) ? 'line' : kind === 'map' ? 'dots' : 'words');
const spacedCode = (c) => {
  const s = String(c || '').replace(/\D/g, '').slice(0, 9);
  return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
};

/** Slides: listDecks() rows. A deck is live when the room is open. */
export function fromDecks(list, o) {
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    if (!d || !SAFE_ID.test(String(d.id || ''))) continue;
    const at = d.live ? o.now : num(d.updatedAt) || num(d.usedAt) || usedAt(d.used, o.now, o.zone);
    const used = d.live ? 'live now' : num(d.updatedAt) || num(d.usedAt) ? whenWords(at, o.now, o.zone) : text(d.used, 40);
    const first = d.first && typeof d.first === 'object' ? d.first : null;
    const kind = first?.type || (Array.isArray(d.kinds) ? d.kinds[0] : '') || 'poll';
    out.push({
      app: 'slides', id: d.id, title: text(d.title) || 'Untitled deck', at,
      href: withQ(`/slides/deck?d=${encodeURIComponent(d.id)}${d.live ? '&v=present' : ''}`, o),
      quiet: [firstName(d.by?.name), used].filter(Boolean).join(', '),
      pic: { kind: 'deck', tone: toneOf(d), shape: shapeOf(kind), words: text(first?.title, 90) },
      live: !!d.live, code: spacedCode(d.code),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Email: the inbox's conversations (mail list, cache). */
export function fromThreads(list, o) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const at = Date.parse(t?.date);
    if (!t || !Number.isFinite(at) || !/^[A-Za-z0-9_:.-]{1,160}$/.test(String(t.id || ''))) continue;
    const who = text(t.from?.name || t.from?.address, 80);
    out.push({ app: 'email', id: t.id, title: text(t.subject) || 'No subject', at, href: withQ('/admin-v3/inbox?box=m%3Ainbox', o), quiet: [who ? `From ${who}` : '', whenWords(at, o.now, o.zone)].filter(Boolean).join(', '), pic: { kind: 'mail', who: { uid: text(t.from?.address, 120) || who, name: who }, head: text(t.subject, 90) || 'No subject', body: text(t.snippet, 200) } });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Calendar: the Find a time polls, drawn as a week with the time picked. */
export function fromPolls(list, o) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || !SAFE_ID.test(String(p.id || ''))) continue;
    const answers = Array.isArray(p.answers) ? p.answers : [];
    const at = Math.max(num(p.updatedAt), num(p.createdAt), ...answers.map((a) => num(a?.at)));
    if (at <= 0) continue;
    const booked = p.status === 'booked' && num(p.booked?.start) > 0 ? num(p.booked.start) : 0;
    let col = 0;
    let row = 1;
    try {
      const z = zoneOf(p.zone || o.zone);
      const day = booked ? localParts(z, booked).date : String((p.dates || [])[0] || '');
      col = (kp(day).wd + 6) % 7;
      const min = booked ? localParts(z, booked).min : num(p.startMin);
      row = Math.max(0, Math.min(3, Math.floor((min - 8 * 60) / 180)));
    } catch {
      /* a poll with no day: the week is drawn with no day picked */
    }
    const quiet = booked ? `Booked ${dayOf(booked, o.zone)}, ${clock(localParts(zoneOf(o.zone), booked).min)}` : `${answers.length} answered`;
    out.push({ app: 'calendar', id: p.id, title: `Find a time: ${text(p.title) || 'Untitled'}`, at, href: withQ('/admin-v3/calendar?go=meet', o), quiet, pic: { kind: 'cal', col: col > 4 ? 4 : col, row, head: text(p.title, 90) || 'Untitled' } });
  }
  return out.sort((a, b) => b.at - a.at);
}

// ---------- the page model ----------
const keyOf = (it) => `${it.app}:${it.id}`;

/**
 * What the page shows. items: every app's files (the from* shapes above); live: the live tiles, picked from those.
 * pinned and hidden: keys "app:id" this browser keeps at the top or left out ("Keep at the top", "Remove from recent").
 * Recent: each app's newest first (so all five show when they have files), then the next newest, at most PER_APP of one
 * app and RECENT_MAX in all; then newest first, with the kept ones at the top. Nothing in the live row is repeated.
 */
export function suiteVm({ items = [], pinned = [], hidden = [], failed = [], now = 0 } = {}) {
  const all = (items || []).filter((it) => it && APP_KEYS.includes(it.app) && okHref(it.href));
  const by = (app) => all.filter((it) => it.app === app);
  const live = [];
  const deck = by('slides').find((it) => it.live);
  if (deck) live.push({ ...deck, line: { strong: '', rest: deck.code ? `Live, code ${deck.code}` : 'Live now' }, dot: true });
  const form = by('forms').filter((it) => it.open).sort((a, b) => (a.closes || Infinity) - (b.closes || Infinity))[0];
  if (form) live.push({ ...form, line: { strong: String(form.answers), rest: `${form.answers === 1 ? 'answer' : 'answers'}${form.closesWords ? `, closes ${form.closesWords}` : ''}` } });
  const doc = by('docs').find((it) => it.writing);
  if (doc) live.push({ ...doc, line: { strong: '', rest: [doc.group, `edited ${agoWords(now - doc.at)}`].filter(Boolean).join(', ') } });
  const out = new Set(live.map(keyOf));
  const hide = new Set(hidden || []);
  const pool = all.filter((it) => !out.has(keyOf(it)) && !hide.has(keyOf(it)));
  const pins = (pinned || []).map((k) => pool.find((it) => keyOf(it) === k)).filter(Boolean);
  const chosen = new Map(pins.map((it) => [keyOf(it), it]));
  const count = (app) => [...chosen.values()].filter((it) => it.app === app).length;
  const newest = (a, b) => b.at - a.at;
  for (const app of APP_KEYS) {
    const top = pool.filter((it) => it.app === app && !chosen.has(keyOf(it))).sort(newest)[0];
    if (top && count(app) < PER_APP && chosen.size < RECENT_MAX) chosen.set(keyOf(top), top);
  }
  for (const it of [...pool].sort(newest)) {
    if (chosen.size >= RECENT_MAX) break;
    if (!chosen.has(keyOf(it)) && count(it.app) < PER_APP) chosen.set(keyOf(it), it);
  }
  const pinSet = new Set(pins.map(keyOf));
  const recent = [...pins, ...[...chosen.values()].filter((it) => !pinSet.has(keyOf(it))).sort(newest)].map((it) => ({ ...it, pinned: pinSet.has(keyOf(it)) }));
  return { live, recent, failed: (failed || []).filter((a) => APP_KEYS.includes(a)) };
}
const agoWords = (ms) => (ms < 60000 ? 'just now' : `${Math.floor(ms / 60000)} min ago`);

// ---------- drawing ----------
const lines = (n) => '<i></i>'.repeat(n);
/** A file drawn as itself: its own title and first lines (U48), never grey bars that look like loading. A live tile has its
 *  name beside the picture, so there the picture keeps its plain shape. Decoration only (aria-hidden): the name under it is read. */
export function picHtml(pic, { live = false } = {}) {
  const p = pic || {};
  if (p.kind === 'deck') {
    const tone = ['tech', 'gov', 'dark', 'light'].includes(p.tone) ? p.tone : 'dark';
    const shape = ['bars', 'line', 'dots', 'words'].includes(p.shape) ? p.shape : 'bars';
    const words = !live && p.words ? `<b>${esc(p.words)}</b>` : '';
    return `<span class="sui-pic sui-deck" data-tone="${tone}" aria-hidden="true">${words}<span class="sui-sh" data-shape="${shape}">${lines(shape === 'words' ? 3 : 4)}</span></span>`;
  }
  const head = !live && p.head ? `<b class="sui-h">${esc(p.head)}</b>` : '';
  const body = !live && p.body ? `<span class="sui-p">${esc(p.body)}</span>` : '';
  if (p.kind === 'form') return head ? `<span class="sui-pic sui-form sui-txt" aria-hidden="true">${head}${body}<i class="b"></i><i class="b"></i></span>` : `<span class="sui-pic sui-form" aria-hidden="true">${'<i class="q"></i><i class="b"></i>'.repeat(p.n === 2 ? 2 : 3)}</span>`;
  if (p.kind === 'mail') return `<span class="sui-pic sui-mail${head ? ' sui-txt' : ''}" aria-hidden="true">${faceHtml(p.who || {}, { size: 28 })}<span>${head ? head + body : lines(4)}</span></span>`;
  if (p.kind === 'cal') {
    const col = Number.isInteger(p.col) && p.col >= 0 && p.col <= 4 ? p.col : -1;
    const row = Number.isInteger(p.row) && p.row >= 0 && p.row <= 3 ? p.row : 1;
    const days = [0, 1, 2, 3, 4].map((c) => `<span>${lines(2)}${c === col ? `<i class="pk r${row}"></i>` : ''}</span>`).join('');
    if (!head) return `<span class="sui-pic sui-cal" aria-hidden="true">${days}</span>`;
    // with its name: the five weekdays by name and only the time picked, in ink
    const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, c) => `<span><small>${d}</small>${c === col ? `<i class="pk r${row}"></i>` : ''}</span>`).join('');
    return `<span class="sui-pic sui-cal sui-txt" aria-hidden="true">${head}<span class="sui-days">${week}</span></span>`;
  }
  if (head) return `<span class="sui-pic sui-doc sui-txt" aria-hidden="true">${head}${body}</span>`;
  return `<span class="sui-pic sui-doc${live ? ' sui-cur' : ''}" aria-hidden="true">${lines(6)}</span>`;
}

const icon = (app) => `<i class="sui-ic">${svg(ICON[app] || 'docs')}</i>`;

function tileHtml(t) {
  const strong = t.line?.strong ? `<strong>${esc(t.line.strong)}</strong> ` : '';
  const said = `${t.line?.strong ? `${t.line.strong} ` : ''}${t.line?.rest || ''}`;
  const dot = t.dot ? '<i class="sui-dot" aria-hidden="true"></i>' : '';
  return `<a class="sui-lt" href="${esc(t.href)}" data-ctx="live" data-key="${esc(keyOf(t))}" data-app="${esc(t.app)}">${picHtml(t.pic, { live: true })}<span class="sui-t"><b title="${esc(t.title)}">${esc(t.title)}</b><small>${dot}<span title="${esc(said)}" data-live-line>${strong}${esc(t.line?.rest || '')}</span></small></span><span class="vh">, ${esc(APP_NAME[t.app])}</span></a>`;
}

function itemHtml(it) {
  return `<li><a class="sui-item" href="${esc(it.href)}" data-ctx="file" data-key="${esc(keyOf(it))}" data-app="${esc(it.app)}"${it.pinned ? ' data-pinned="1"' : ''}><span class="sui-frame">${picHtml(it.pic)}</span><span class="sui-t"><b title="${esc(it.title)}">${esc(it.title)}</b><small>${icon(it.app)}<span class="vh">${esc(APP_NAME[it.app])}, </span><span title="${esc(it.quiet)}">${esc(it.quiet)}</span></small></span></a></li>`;
}

const names = (keys) => {
  const n = keys.map((k) => APP_NAME[k]);
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};

export function renderSuite(vm) {
  need();
  const live = vm?.live || [];
  const recent = vm?.recent || [];
  const failed = vm?.failed || [];
  const liveHtml = live.length ? `<section class="sui-sect" aria-labelledby="sui-lh"><h2 class="sui-sec" id="sui-lh">Live now</h2><div class="sui-live">${live.map(tileHtml).join('')}</div></section>` : '';
  const recentHtml = recent.length
    ? `<section class="sui-sect" aria-labelledby="sui-rh"><h2 class="sui-sec" id="sui-rh">Recent</h2><ul class="sui-wall">${recent.map(itemHtml).join('')}</ul></section>`
    : live.length ? '' : '<p class="sui-empty">Nothing yet. What you open in Docs, Forms, Slides, Email and Calendar shows here.</p>';
  const fail = failed.length ? `<p class="sui-fail">${esc(names(failed))} could not load. <button type="button" class="sui-retry" data-retry>Try again</button></p>` : '';
  return `<div class="ax-inner sui"><h1 class="sui-title" id="sui-t">Suite</h1>${liveHtml}${recentHtml}${fail}</div>`;
}

/** Before the reads come back: the title and four quiet empty frames, so nothing jumps when the files arrive. */
export function renderLoading() {
  need();
  return `<div class="ax-inner sui" aria-busy="true"><h1 class="sui-title" id="sui-t">Suite</h1><section class="sui-sect" aria-label="Loading"><ul class="sui-wall sui-wait" aria-hidden="true">${'<li><span class="sui-frame"><span class="sui-pic"></span></span></li>'.repeat(4)}</ul></section></div>`;
}

/** The items of the right-click menu after Open, Open in a new tab and Copy link. */
export const fileMenu = (pinned) => [{ key: 'pin', label: pinned ? 'Stop keeping at the top' : 'Keep at the top' }, { key: 'hide', label: 'Remove from recent' }];
