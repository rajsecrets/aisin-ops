// The new Admin (v3), Inbox, in the Apple look (owner approved 18 Nov 2026, mockups/admin-desk/apple-inbox, with the
// fixes of REVIEW-APPLE.md). Two kinds of message in one Mail layout:
//   real email from the organisation's mailbox (the adminMail callable, inbox.mail.js; owners and admins only), and
//   the website form messages (admin v2's submissions: admin-v2/inbox.view.js FT, FQ, inboxRows, snippet, REPLIES).
// Pure string building, no DOM, no clock. Every value goes through esc() (src/static/esc.js, passed in with useEscape).
//
//   the toolbar (the frame's bar): ONE main action with its word (Reply; Put back in Archive and Trash; Forward in
//     Sent) and a "More" button whose menu holds the rest (Reply all, Forward, Mark done, Mark unread, Flag, Delete).
//     Search is the field at the top of the list. Nothing else is in the bar (MINIMALISM-GUIDE.md).
//   the list column: a mailbox picker (Email: Inbox, Sent, Archive, Trash; Website forms: All forms, each form, Done),
//     the search field, then the rows (split.view.js): the sender, the time, the subject, one line of the message
//   the reading pane (white): one letter, or a conversation as cards (oldest first, the newest open), the attachments,
//     a quiet note on where a form message came from; the composer is a sheet over the dimmed pane
//
// Safety, not style: a mail body is never HTML here. Only the plain `text` the server returns is shown, escaped, with
// http and https addresses made into links after a safe link check (target _blank, rel noopener noreferrer). The
// server's cleaned `html` is never put into the page and no remote picture or script from a mail is ever loaded.

import { searchHtml as kitSearch } from '../ui/search.js';
import { FQ, FT, inboxRows, REPLIES, repliesFor, roleName, snippet, SST } from '../admin-v2/inbox.view.js';
import { deviceLine, pageLink } from '../admin-v2/report/inbox-report.view.js';
import * as SX from './split.view.js';
import { plain } from './plain.js';
import { nameHtml } from './parts/copy.js';
import { assignFaces, faceHtml } from './parts/face.js';
import { savedFor, textToRich, cleanRich } from './inbox.format.js';
import { selectHtml } from '../ui/select.js';
import { VOICE_DEFAULT } from '../ui/voice.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
  SX.useEscape(fn);
}
const need = () => {
  if (!esc) throw new Error('admin-v3/inbox.view.js: call useEscape(esc) first');
};

export { REPLIES, repliesFor, SST };

// ---------- the mailboxes ----------

export const MAIL_FOLDERS = Object.freeze([
  ['inbox', 'Inbox'],
  ['sent', 'Sent'],
  ['archive', 'Archive'],
  ['trash', 'Trash'],
]);
const FOLDER_KEYS = MAIL_FOLDERS.map(([k]) => k);
// the forms the review named first, then any other form that has messages
const FORM_ORDER = ['contact', 'advising', 'volunteer', 'problem', 'project', 'org', 'hub-join', 'group-docs', 'uni-group'];
const SHORT = { advising: 'Advising' };

/** What a mailbox key is: { kind: 'mail', folder } or { kind: 'form', box: 'all' | type | 'done' | 'spam' }, or null. */
export function parseBox(key) {
  const m = /^m:([a-z]+)$/.exec(String(key || ''));
  if (m && FOLDER_KEYS.includes(m[1])) return { kind: 'mail', folder: m[1] };
  const f = /^f:([a-z-]+)$/.exec(String(key || ''));
  if (f && (f[1] === 'all' || f[1] === 'done' || f[1] === 'spam' || FT[f[1]])) return { kind: 'form', box: f[1] };
  return null;
}

/** The form mailboxes: All forms, each form with open messages, Done, and Spam when there is any. unread: new ones. */
export function formBoxes(subs) {
  const open = subs.filter((s) => s.status !== 'done' && s.status !== 'spam');
  const nNew = (l) => l.filter((s) => s.status === 'new').length;
  const out = [{ key: 'f:all', label: 'All forms', unread: nNew(open) }];
  for (const t of FORM_ORDER) {
    const l = open.filter((s) => s.type === t);
    if (l.length || ['contact', 'advising', 'volunteer', 'problem'].includes(t)) out.push({ key: `f:${t}`, label: SHORT[t] || FT[t].label, unread: nNew(l) });
  }
  out.push({ key: 'f:done', label: 'Done', unread: 0 });
  if (subs.some((s) => s.status === 'spam')) out.push({ key: 'f:spam', label: 'Spam', unread: 0 });
  return out;
}

/** The form messages of one mailbox, new first then newest; q searches every form (admin v2's inboxRows). */
export function formRows(subs, box, q = '', me = null) {
  const S = { type: '', status: '', q, mine: false, sort: 'new' };
  if (box === 'spam') return inboxRows(subs, { ...S, status: 'spam' }, me);
  const all = inboxRows(subs, S, me);
  if (box === 'done') return all.filter((s) => s.status === 'done');
  const open = all.filter((s) => s.status !== 'done');
  return box === 'all' || q ? open : open.filter((s) => s.type === box);
}

/** The mail conversations a search keeps (the subject, the names, the first line). */
export function mailRows(threads, q = '') {
  const words = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return threads;
  const hay = (t) => [t.subject, t.snippet, t.from?.name, t.from?.address, ...(t.people || [])].join(' ').toLowerCase();
  return threads.filter((t) => words.every((w) => hay(t).includes(w)));
}

// ---------- words ----------

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "RM" from "Ritu Malhotra"; "?" when there is no name */
export function initials(name) {
  const w = String(name || '').trim().split(/\s+/).filter((x) => /^\p{L}/u.test(x));
  if (!w.length) return '?';
  return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}

/** "182 KB", "1.2 MB" */
export function sizeWord(b) {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1).replace(/\.0$/, '')} MB`;
}

const okD = (d) => d instanceof Date && !Number.isNaN(+d) && +d > 0;
export const toDate = (v) => (v instanceof Date ? v : typeof v === 'string' || typeof v === 'number' ? new Date(v) : v && typeof v.toDate === 'function' ? v.toDate() : null);
const fmt = (d, tz, o) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(d);
const dayKey = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const clock = (d, tz) => fmt(d, tz, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s+/g, ' ').toLowerCase();
const daysAgo = (d, now, tz) => Math.round((Date.parse(dayKey(now, tz)) - Date.parse(dayKey(d, tz))) / 864e5);

/** The list time, as Mail: "4:12 pm" today, "Yesterday", "Monday" this week, "12 Oct", "12 Oct 2025" */
export function whenList(d, now, tz) {
  d = toDate(d);
  if (!okD(d)) return '';
  const n = daysAgo(d, now, tz);
  if (n === 0) return clock(d, tz);
  if (n === 1) return 'Yesterday';
  if (n > 1 && n < 7) return fmt(d, tz, { weekday: 'long' });
  return fmt(d, tz, { day: 'numeric', month: 'short', ...(dayKey(d, tz).slice(0, 4) !== dayKey(now, tz).slice(0, 4) ? { year: 'numeric' } : {}) });
}
/** The letter's time: "Today at 4:12 pm", "Yesterday at 9:05 am", "Monday 16 November at 4:12 pm" */
export function whenFull(d, now, tz) {
  d = toDate(d);
  if (!okD(d)) return '';
  const n = daysAgo(d, now, tz);
  const day = n === 0 ? 'Today' : n === 1 ? 'Yesterday' : fmt(d, tz, { weekday: 'long', day: 'numeric', month: 'long', ...(dayKey(d, tz).slice(0, 4) !== dayKey(now, tz).slice(0, 4) ? { year: 'numeric' } : {}) }).replace(/,/g, '');
  return `${day} at ${clock(d, tz)}`;
}

// ---------- safe text and links ----------

/** A link from a mail or a form may be followed only when it is http or https with no login in it. Returns the href or null. */
export function safeLink(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 2048 || /[\u0000-\u001f\u007f\s<>"'`\\]/.test(s)) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !u.hostname) return null;
  return u.href;
}

const LINKS = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** One link that leaves the app: escaped, checked, a new tab, no referrer and no opener. */
export const outLink = (href, text) => `<a class="ib3-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}<span class="ib3-vh"> (opens in a new tab)</span></a>`;

/** Plain text as safe HTML: every character escaped, line breaks kept (CSS pre-wrap), http and https addresses as links. */
export function textHtml(text) {
  need();
  const s = String(text ?? '');
  let out = '';
  let at = 0;
  for (const m of s.matchAll(LINKS)) {
    let url = m[0];
    const trail = /[.,;:!?)\]}]+$/.exec(url);
    if (trail) url = url.slice(0, -trail[0].length);
    const href = safeLink(url);
    out += esc(s.slice(at, m.index));
    out += href ? outLink(href, url) : esc(url);
    at = m.index + url.length;
  }
  return out + esc(s.slice(at));
}

// ---------- errors and the mailbox's state, in plain words ----------

const SAY = {
  SIGN_IN: 'Sign in again to read the mail.',
  NOT_ALLOWED: 'Only owners and admins can open the mailbox.',
  BAD_REQUEST: 'Something in that request was not right. Reload the page and try again.',
  NOT_SET_UP: 'The mailbox is not set up yet. Save its address and password in Settings, under Email.',
  NOT_HOSTINGER: 'Reading mail works only with the Hostinger mailbox. The saved mail server is a different one.',
  NEEDS_PASSWORD: 'The mailbox password did not work. Save it again in Settings, under Email.',
  STALE: 'The mailbox changed. The list has been loaded again.',
  NO_HARD_DELETE: 'Mail in Trash stays there. It is never deleted for good from here.',
  GONE: 'That message is not in this mailbox any more. The list has been loaded again.',
  SLOW_DOWN: 'Too many steps at once. Wait a moment, then try again.',
  DAILY_LIMIT: 'Today’s sending limit is reached. Try again tomorrow.',
  TOO_LARGE: 'That is too large to handle here. Open it in Hostinger webmail.',
  MAIL_DOWN: 'The mail server did not answer. Try again.',
  ALREADY_SENT: 'This email was already sent. It is in Sent.',
  MAYBE_SENT: 'The connection dropped while sending, so the email may have gone out. Look in Sent first. Pressing Send again is safe: it never goes out twice.',
  NO_MOVE: 'This mail server cannot move mail safely, so Mark done, Delete and Put back are off. Use Hostinger webmail for those.',
  NOT_LIVE: 'Reading email here is not switched on yet.',
  ERROR: 'Something went wrong. Try again in a minute.',
};
/** The sentence for a mail error ({ reason, message, retryAfter }). The server's own sentence wins when it gives one. */
export function errorLine(e) {
  const r = e?.reason || 'ERROR';
  if (r === 'SLOW_DOWN' && Number.isFinite(e?.retryAfter)) return `Too many steps at once. Try again in ${plural(Math.max(1, Math.ceil(e.retryAfter)), 'second')}.`;
  const m = plain(e?.message, '');
  return m || SAY[r] || SAY.ERROR;
}

// ---------- the mailbox not connected yet: a calm state, the form messages still listed ----------

/** The reasons the mailbox cannot be read yet (status.reason, or NOT_LIVE when the function is not deployed). */
export const OFF_REASONS = Object.freeze(['NOT_SET_UP', 'NOT_HOSTINGER', 'NEEDS_PASSWORD', 'NOT_LIVE']);
const OFF = {
  NOT_SET_UP: { title: 'Email is not connected yet', text: 'To read and answer the team mailbox here, save the Hostinger mailbox address and its password in Settings, under Email. The owner does this once.', settings: true },
  NOT_HOSTINGER: { title: 'Email is not connected yet', text: 'Reading mail works only with the Hostinger mailbox. In Settings, under Email, save the Hostinger mailbox with Hostinger’s own mail server.', settings: true },
  NEEDS_PASSWORD: { title: 'The mailbox password did not work', text: 'Save the mailbox password again in Settings, under Email. Nothing else needs to change.', settings: true },
  NOT_LIVE: { title: 'Email is not connected yet', text: 'Reading email here is not switched on for this app yet. Once it is, it uses the mailbox already saved in Settings, under Email. There is nothing else to set up.', settings: false },
};
/** { title, text, settings } for a reason, or null when the reason is not one of OFF_REASONS. */
export const offState = (reason) => OFF[reason] || null;

/** The calm state: in the reading pane, or small above the form messages. */
export function offHtml(reason, { small = false, settingsHref = '/admin-v3/settings' } = {}) {
  need();
  const o = OFF[reason] || OFF.NOT_SET_UP;
  const link = o.settings ? `<a class="ib3-tlink" href="${esc(settingsHref)}">Open Settings</a>` : '';
  if (small) return `<div class="ib3-off sm" role="note"><b>${esc(o.title)}</b><p>${esc(o.text)}</p>${link}</div>`;
  return `<div class="ib3-empty ib3-off"><h1 id="ib3-h" tabindex="-1">${esc(o.title)}</h1><p>${esc(o.text)}</p><p>The website form messages are still here: pick them under Website forms in the mailbox list.</p>${link}</div>`;
}

// ---------- the list column ----------

/** The mailbox picker. mail: null (no mail for this person), or { folders: [{ key, label, unread }], note } */
export function pickerHtml({ mail = null, forms = null, cur }) {
  need();
  // the kit menu: quiet group titles, the unread count as a grey number on the right (never "(2 unread)")
  const opt = (value, label, unread, group) => ({ value, label, group, ...(unread ? { count: unread } : {}) });
  const options = [...(mail ? mail.folders.map((f) => opt(`m:${f.key}`, f.label, f.unread, 'Email')) : []), ...(forms ? forms.map((b) => opt(b.key, b.label, b.unread, 'Website forms')) : [])];
  return `<div class="ib3-box">${selectHtml({ id: 'ib3-box', label: 'Mailbox', value: cur, options })}</div>`;
}

/** The round "New email" button beside the mailbox picker (apple-inbox-compose). */
export const newButtonHtml = (on = false) => {
  need();
  return `<button type="button" class="ib3-new pt-fab" data-act="new" title="New email" aria-label="New email"${on ? ' aria-pressed="true"' : ''}><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20l1-4L16 5l3 3L8 19l-4 1z"/></svg></button>`;
};

/** The search field at the top of the list, always there (the frame's own search circle searches the whole Admin). */
export const searchHtml = (q) => {
  need();
  return kitSearch({ id: 'ib3-q', value: q, placeholder: 'Search', label: 'Search this mailbox', cls: 'ib3-q', maxlength: 200 });
};

/** A form message as a list row (split.view.js): the person and the time, the form in ink, one line of the message. */
export const formRowInput = (s, { now, tz, sel }) => ({ id: `s:${s.id}`, title: s.name, when: whenList(s.at, now, tz), lines: [FT[s.type].label, snippet(s)], selected: sel === `s:${s.id}`, unread: s.status === 'new', face: rowFace({ address: s.email, name: s.name }) });

/** A mail conversation as a list row: the sender (in Sent, the other people), the time, the subject in ink, the first line. */
export function mailRowInput(t, { now, tz, sel, folder, address = '' }) {
  const who = folder === 'sent' ? (t.people || []).filter((p) => p && p !== t.from?.name).join(', ') || 'No recipient' : t.from?.name || t.from?.address || 'No sender';
  return {
    id: `t:${t.id}`,
    title: who,
    when: whenList(t.date, now, tz),
    lines: [t.subject || 'No subject', t.snippet || ''],
    selected: sel === `t:${t.id}`,
    unread: !!t.unread && folder !== 'sent',
    face: rowFace(folder === 'sent' ? { name: who } : t.from),
  };
}

/** The list column: the picker, the search, a note (an error or a state), the rows, and Load older. */
export function columnHtml({ picker, newBtn = '', search = '', note = '', rows, empty, label, more = false, loadingMore = false }) {
  need();
  const older = more ? `<button type="button" class="ib3-older" data-act="older"${loadingMore ? ' disabled aria-busy="true"' : ''}>${loadingMore ? 'Loading older mail' : 'Load older mail'}</button>` : '';
  const list = SX.listHtml(rows, { label, empty });
  return `<div class="ib3-col"><div class="ib3-head"><div class="ib3-pick">${picker}${newBtn}</div>${search}</div>${note}${older ? list.replace(/<\/nav>$/, `${older}</nav>`) : list}</div>`;
}
/** A quiet line above the rows: an error with Try again, or a state. */
export const noteHtml = (text, retry = false) => {
  need();
  return `<p class="ib3-note" role="status">${esc(text)}${retry ? ' <button type="button" class="ib3-tlink" data-act="retry">Try again</button>' : ''}</p>`;
};

// ---------- the toolbar ----------

const I = {
  back: '<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  reply: '<path d="M10 7l-5 5 5 5M5 12h9a5 5 0 015 5v1"/>',
  fwd: '<path d="M14 7l5 5-5 5M19 12h-9a5 5 0 00-5 5v1"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  clip: '<path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  chev: '<path d="M15 5l-7 7 7 7"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${I[k]}</svg>`;
const tbtn = ({ act, icon, label, off = false, why = '' }) =>
  `<button type="button" class="p-toolbar-btn p-toolbar-text-btn ib3-word" data-act="${esc(act)}" title="${esc(off && why ? why : label)}" aria-label="${esc(label)}"${off ? ' disabled' : ''}>${ic(icon)}<span>${esc(label)}</span></button>`;

/**
 * What the toolbar offers for an item: { main, more } or null (nothing to act on). item: { kind: 'mail', folder,
 * thread } or { kind: 'form', sub, admin }. One main action; every other step is a line of the More menu.
 */
export function toolsFor(item) {
  if (item?.kind === 'form') {
    const s = item.sub;
    const state = s.status === 'done' ? { act: 'reopen', label: 'Reopen' } : s.status === 'spam' ? { act: 'notspam', label: 'Not spam' } : { act: 'done', label: 'Mark done' };
    // one reply control: the box under the message (declutter review 25 Nov 2026); the toolbar's word is the state
    return { main: { ...state, icon: s.status === 'done' || s.status === 'spam' ? 'back' : 'check' }, more: item.admin ? [{ act: 'delete', label: 'Delete' }] : [] };
  }
  const t = item?.kind === 'mail' ? item.thread : null;
  if (!t) return null;
  const forward = { act: 'forward', icon: 'fwd', label: 'Forward' };
  const rest = [{ act: 'unread', label: 'Mark unread' }, { act: 'flag', label: t.flagged ? 'Remove flag' : 'Flag' }];
  const bin = { act: 'delete', label: 'Delete' };
  // mail you sent: there is no one to answer and it was never unread
  if (item.folder === 'sent') return { main: forward, more: [rest[1], bin] };
  // mail in Trash stays there (it is never deleted for good from here), so Trash has no Delete
  // Reply is the one box under the message, never a toolbar word as well (declutter review 25 Nov 2026)
  if (item.folder === 'archive' || item.folder === 'trash') return { main: { act: 'putback', icon: 'back', label: 'Put back' }, more: [{ act: 'replyAll', label: 'Reply all' }, forward, ...rest, ...(item.folder === 'archive' ? [bin] : [])] };
  return { main: { act: 'done', icon: 'check', label: 'Mark done' }, more: [{ act: 'replyAll', label: 'Reply all' }, forward, ...rest, bin] };
}

/**
 * The toolbar: the one main action with its word, then More (a menu the browser opens and closes: popover).
 * Search is the field at the top of the list; the frame's circle searches the whole Admin.
 */
export function toolsHtml(item, { busy = false } = {}) {
  need();
  const o = toolsFor(item);
  if (!o) return '<div class="ib3-tools" role="toolbar" aria-label="Message actions"></div>';
  const items = o.more.map((m) => `<button type="button" role="menuitem" data-act="${esc(m.act)}">${esc(m.label)}</button>`).join('');
  if (!o.more.length) return `<div class="ib3-tools" role="toolbar" aria-label="Message actions"><span class="p-toolbar-group">${tbtn({ ...o.main, off: busy || o.main.off })}</span></div>`; // nothing more: no empty More
  return `<div class="ib3-tools" role="toolbar" aria-label="Message actions"><span class="p-toolbar-group">${tbtn({ ...o.main, off: busy || o.main.off })}</span><span class="p-toolbar-group"><button type="button" class="p-toolbar-btn" id="ib3-moreb" popovertarget="ib3-more" aria-haspopup="menu" title="More" aria-label="More actions"${busy ? ' disabled' : ''}>${ic('more')}</button></span><div class="ib3-menu" id="ib3-more" popover role="menu" aria-label="More actions">${items}</div></div>`;
}

// ---------- the reading pane ----------

/** a person's face (their picture, or their drawn face; never letters); our own mail shows Maithili's one fixed face
 *  (the voice's face seed, AGENT-GUIDE rule 10), never an initials mark */
/** The small face at the start of a list row (M4 v2: a face for every person, never initials). */
function rowFace(person) {
  return faceHtml({ id: keyOfPerson(person), name: person?.name || person?.address || '' }, { size: 28, cls: 'ib3-face' });
}
const keyOfPerson = (p) => String(p?.address || p?.name || '').trim().toLowerCase() || 'someone';
const avatar = (person, us = false, faces = null) =>
  us ? faceHtml({ id: VOICE_DEFAULT.face, name: VOICE_DEFAULT.name }, { size: 36, cls: 'ib3-av ib3-face' }) : faceHtml({ id: keyOfPerson(person), name: person?.name || person?.address || '' }, { size: 36, faces, cls: 'ib3-av ib3-face' });
/** the name of who wrote it: in Email, a click copies their address (the one page where a name does that) */
const whoHtml = (p) => (p?.address ? nameHtml(p.name || p.address, p.address) : esc(p?.name || 'No sender'));

/**
 * Under a message: the quiet "Reply to Ritu..." box that opens the reply in place, and up to three saved replies as
 * chips (a click fills the reply; nothing is sent until Send). chips: [{ key, label }], attr: data-saved or data-tpl.
 */
export function replyBoxHtml({ name = '', chips = [], attr = 'data-saved' } = {}) {
  need();
  const list = chips.length
    ? `<div class="ib3-sugs" aria-label="Saved replies">${chips.map((c) => `<button type="button" class="ib3-sug" data-act="saved" ${attr}="${esc(c.key)}">${esc(c.label)}</button>`).join('')}<span class="ib3-sugn">From your saved replies</span></div>`
    : '';
  return `<div class="ib3-replyin">${list}<button type="button" class="ib3-rclosed" data-act="reply">${ic('reply')}<span>Reply to ${esc(name || 'them')}...</span></button></div>`;
}
const people = (list) => (list || []).map((p) => p?.name || p?.address || '').filter(Boolean).join(', ');

/** Nothing open, or a state of the mailbox (not set up, loading), with one link when there is something to do. */
export function emptyPaneHtml(text, link = null) {
  need();
  return `<div class="ib3-empty"><p>${esc(text)}</p>${link ? `<a class="ib3-tlink" href="${esc(link.href)}">${esc(link.label)}</a>` : ''}</div>`;
}

const attachHtml = (m) => {
  const list = (m.attachments || []).filter((a) => !a.inline);
  if (!list.length) return '';
  return `<ul class="ib3-files" aria-label="Attachments">${list.map((a) => `<li><button type="button" class="ib3-file" data-act="attachment"${m.sent ? ' data-folder="sent"' : ''} data-uid="${esc(m.uid)}" data-part="${esc(a.part)}" title="Save ${esc(a.name)}">${ic('clip')}<span>${esc(a.name || 'Attachment')}</span><small>${esc(sizeWord(a.size))}</small>${ic('down')}</button></li>`).join('')}</ul>`;
};
const bodyNote = (m) => {
  if (m.htmlTooLarge) return '<p class="ib3-small">This email’s layout is too large to show. This is its plain text.</p>';
  if (m.html) return '<p class="ib3-small">Shown as plain text, so nothing in the email can load or run. Pictures and layout are in Hostinger webmail.</p>';
  return '';
};

/** One message's body: the plain text (escaped, links checked), the attachments, and why it looks plain (note: false leaves that line out). */
export const messageBody = (m, note = true) => `<div class="ib3-text">${textHtml(m.text || '')}</div>${attachHtml(m)}${note ? bodyNote(m) : ''}`;

/** A whole conversation: one message as a letter; more as cards, oldest first, the newest open and the others one line. */
export function threadPaneHtml(thread, messages, { now, tz, address = '', open = null, note = '', reply = null, fold = false }) {
  need();
  // the team's own replies: read from Sent (m.sent, set by the screen), or sent from the team's address
  const ours = (m) => m.sent === true || (!!address && String(m.from?.address || '').toLowerCase() === String(address).toLowerCase());
  const noteP = note ? `<p class="ib3-small">${esc(note)}</p>` : '';
  const list = [...messages].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  // one face per person in this conversation, and never the same face for two people (parts/face.js assignFaces)
  const faces = assignFaces(list.filter((m) => !ours(m)).map((m) => ({ id: keyOfPerson(m.from), name: m.from?.name || '' })));
  const tail = reply ? replyBoxHtml(reply) : '';
  if (list.length === 1) {
    const m = list[0];
    return `<article class="ib3-letter" data-ctx="msg" data-uid="${esc(`${m.sent ? 's' : ''}${m.uid}`)}"><header class="ib3-from">${avatar(m.from, ours(m), faces)}<div><h1 id="ib3-h" tabindex="-1">${whoHtml(m.from)}</h1><p class="ib3-sj">${esc(m.subject || 'No subject')}</p><p class="ib3-to">To: ${esc(people(m.to) || 'No recipient')}${m.cc?.length ? `; Cc: ${esc(people(m.cc))}` : ''}</p>${m.from?.address ? `<p class="ib3-to">${esc(m.from.address)}</p>` : ''}</div><time datetime="${esc(m.date)}">${esc(whenFull(m.date, now, tz))}</time></header><div class="ib3-body">${messageBody(m)}</div>${noteP}</article>${tail}`;
  }
  const last = list.length - 1;
  const card = (m, i) => {
    // a reply read from Sent has its own uid numbers, so its key carries an s
    const key = `${m.sent ? 's' : ''}${m.uid}`;
    // as apple-inbox-thread: the newest and the team's own replies open, the rest one line each
    // on a phone (fold) every older message folds, ours too: the newest is open, a tap opens another
    const show = open == null ? i === last || (!fold && ours(m)) : String(open) === key || i === last;
    const who = show ? whoHtml(m.from) : esc(m.from?.name || m.from?.address || 'No sender'); // a folded card is one button, so its name is words only
    const head = `<div class="ib3-from sm">${avatar(m.from, ours(m), faces)}<div><b>${who}${ours(m) ? '<span class="ib3-tag">Sent</span>' : ''}</b>${show ? `<p class="ib3-to">To: ${esc(people(m.to) || 'No recipient')}</p>` : `<p class="ib3-one" title="${esc(String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 300))}">${esc(String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 160))}</p>`}</div><time datetime="${esc(m.date)}">${esc(whenList(m.date, now, tz))}</time></div>`;
    return show
      ? `<section class="ib3-card${ours(m) ? ' mine' : ''}" data-ctx="msg" data-uid="${esc(key)}">${head}<div class="ib3-body">${messageBody(m, i === last)}</div></section>`
      : `<section class="ib3-card${ours(m) ? ' mine' : ''}"><button type="button" class="ib3-fold" data-act="unfold" data-uid="${esc(key)}" aria-expanded="false">${head}</button></section>`;
  };
  const more = thread?.count > list.length ? `<p class="ib3-small">Showing the newest ${esc(list.length)} of ${esc(thread.count)}. The rest are in Hostinger webmail.</p>` : '';
  return `<article class="ib3-conv"><h1 id="ib3-h" tabindex="-1">${esc(thread?.subject || list[last].subject || 'No subject')}</h1><p class="ib3-n">${esc(plural(list.length, 'message'))}</p>${more}${noteP}${list.map(card).join('')}</article>${tail}`;
}

// what each form's message is called in the pane, and its long answers
const valOf = (a, [, k, how]) => {
  const v = a[k];
  if (how === 'bool') return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : 'Not given';
  if (v == null || v === '') return 'Not given';
  if (Array.isArray(v)) return v.join(', ');
  return how === 'role' ? roleName(v) : String(v);
};
const kv = (label, inner) => `<div class="ib3-kv"><span>${esc(label)}</span><p>${inner}</p></div>`;

/** A website form message, as a letter: who sent it, the form as its subject, the answers, the details, where it came from. */
export function formPaneHtml(s, { now, tz, team = [], me = null, reply = null, advising = '' }) {
  need();
  const a = s.answers || {};
  const head = `<header class="ib3-from">${avatar({ name: s.name, address: s.email })}<div><h1 id="ib3-h" tabindex="-1">${s.email ? nameHtml(s.name, s.email) : esc(s.name)}</h1><p class="ib3-sj">${esc(FT[s.type].label)}</p><p class="ib3-to">${esc(s.email || 'No email given')}</p></div><time>${esc(whenFull(s.at, now, tz))}</time></header>`;
  let body = '';
  let rows = [];
  if (s.type === 'problem') {
    body = `<div class="ib3-text">${textHtml(a.text || '')}</div>`;
    const link = pageLink(a.page || '');
    rows = [
      kv('Page', link ? outLink(link.href, link.text) : esc(String(a.page || '') || 'Not sent')),
      kv('Device', esc(deviceLine(a) || 'Not sent')),
      kv('Person', esc(s.person === 'Visitor' ? 'Visitor, not signed in' : 'Signed in')),
    ];
  } else {
    const Q = FQ[s.type] || { about: [], ask: [] };
    const asked = Q.ask.filter((q) => a[q[1]] != null && a[q[1]] !== '');
    body = asked.map((q) => `<div class="ib3-qa"><p class="ib3-ql">${esc(q[0])}</p><div class="ib3-text">${q[2] === 'url' && safeLink(a[q[1]]) ? outLink(safeLink(a[q[1]]), String(a[q[1]])) : textHtml(valOf(a, q))}</div></div>`).join('');
    rows = Q.about.map((q) => kv(q[0], q[2] === 'url' && safeLink(a[q[1]]) ? outLink(safeLink(a[q[1]]), String(a[q[1]]).replace(/^https?:\/\//, '')) : esc(valOf(a, q))));
    if (s.type === 'org') rows.unshift(kv('Contact', esc(s.person)));
  }
  if (s.ref) rows.push(kv('Reference', esc(s.ref)));
  const who = !s.assignee ? '' : s.assignee === me?.uid ? 'Assigned to you.' : `Assigned to ${team.find((t) => t.uid === s.assignee)?.name || 'a team member'}.`;
  const known = `Sent from the website’s ${FT[s.type].label} form${s.city ? `, ${s.city}` : ''}. ${SST[s.status] ? `Status: ${SST[s.status]}.` : ''}${who ? ` ${who}` : ''}`;
  // advising: the Advising page's address when this request already waits there (advising.request.js advisingHref)
  const adv = advising && /^\/admin-v3\/advising(\?[\w=&-]*)?$/.test(advising) ? ` <a class="ib3-link" href="${esc(advising)}">Open in Advising</a>` : '';
  return `<article class="ib3-letter">${head}<div class="ib3-body">${body || '<p class="ib3-small">No message was written.</p>'}</div>${rows.length ? `<h2 class="ax-gh">Details</h2><div class="ib3-kvs">${rows.join('')}</div>` : ''}<p class="ib3-known">${ic('person')}<span>${esc(known.trim())}${adv}</span></p></article>${reply ? replyBoxHtml({ ...reply, attr: 'data-tpl' }) : ''}`;
}

/** the saved replies a mail conversation offers under its newest message (keys and labels only) */
export const mailChips = (text) => savedFor(text).map((r) => ({ key: r.id, label: r.label }));

// ---------- the composer (a sheet over the dimmed reading pane, as drawn in apple-inbox-compose) ----------

/** "Re: Career advising", added once (the server makes the real one; this is what the person sees). */
export const subjectFor = (mode, subject) => {
  const s = String(subject || '').trim() || 'No subject';
  if (mode === 'forward') return /^fwd?:/i.test(s) ? s : `Fwd: ${s}`;
  return /^re:/i.test(s) ? s : `Re: ${s}`;
};
export const TITLES = Object.freeze({ reply: 'Reply', replyAll: 'Reply all', forward: 'Forward', form: 'Reply', new: 'New email' });

/**
 * Who else a Reply all goes to, as the server works it out (ADMIN-MAIL-PLAN.md 3.8): the original To and Cc, without
 * our own address and without the person the reply itself goes to (Reply-To, or From). Lower case, each once.
 * The composer shows them in Cc, so what the person sees is what is sent.
 */
export function replyAllCc(m, self = '') {
  const low = (p) => String(p?.address || '').trim().toLowerCase();
  const me = String(self || '').trim().toLowerCase();
  const to = (m?.replyTo?.length ? m.replyTo : [m?.from]).map(low);
  const all = [...(m?.to || []), ...(m?.cc || [])].map(low).filter((a) => a && a !== me && !to.includes(a));
  return parseAddresses(all.join(' ')).list;
}

/** Addresses typed into To or Cc: split on commas, semicolons and spaces, each checked. { list, bad } */
export function parseAddresses(raw) {
  const parts = String(raw || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  const ok = (x) => x.length <= 254 && /^[^\s@<>()"',;:\\[\]]+@[^\s@<>()"',;:\\[\]]+\.[A-Za-z]{2,}$/.test(x);
  return { list: [...new Set(parts.filter(ok).map((x) => x.toLowerCase()))], bad: parts.filter((x) => !ok(x)) };
}

/**
 * The composer. c: { mode: 'reply' | 'replyAll' | 'forward' | 'new' | 'form', to: [names shown], toRaw, ccRaw, subject, from, text,
 * files, withFiles, tpls, tplId, note, error, busy }. reply and replyAll: To is the sender (shown), and for replyAll Cc
 * comes filled with everyone else on the original (replyAllCc); forward and new: To is typed;
 * new and form: the Subject is typed. Every value is escaped; what is written goes out as plain text.
 */
/** The formatting row's buttons: [key, label, keys, icon path]. One slim grey row under the text (mockup M4 v2). */
export const FORMAT = Object.freeze([
  ['bold', 'Bold', 'Ctrl B', '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>'],
  ['italic', 'Italic', 'Ctrl I', '<path d="M14 5h-4M14 19h-4M13.5 5l-3 14"/>'],
  ['underline', 'Underline', 'Ctrl U', '<path d="M7 5v6a5 5 0 0 0 10 0V5M6 20h12"/>'],
  ['ul', 'Bullet list', '', '<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="5" cy="7" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="5" cy="17" r="1"/>'],
  ['ol', 'Numbered list', '', '<path d="M10 7h10M10 12h10M10 17h10M4 6h1.5v3M4 11.5h2l-2 2.5h2M4 16h2v4H4M4 18h2"/>'],
  ['link', 'Link', 'Ctrl K', '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'],
  ['quote', 'Quote', '', '<path d="M6 8h4v4H7v1a3 3 0 0 0 3 3M14 8h4v4h-3v1a3 3 0 0 0 3 3"/>'],
  ['clear', 'Remove formatting', '', '<path d="M5 6h10M10 6l-3 13M15 15l5 5M20 15l-5 5"/>'],
]);
const fmtIc = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>`;

/**
 * The composer, in place under the conversation (the owner, 24 Nov 2026: never a sheet over the page).
 * c: { mode: 'reply' | 'replyAll' | 'forward' | 'new' | 'form', to: [names shown], toRaw, ccRaw, subject, from, text,
 * rich, files, withFiles, tpls, tplId, note, error, busy, saved }. reply and replyAll: To is the sender (shown), and for
 * replyAll Cc comes filled with everyone else on the original (replyAllCc); forward and new: To is typed;
 * new and form: the Subject is typed. The writing box keeps light formatting (cleaned by inbox.format.js cleanRich);
 * what goes out today is its plain text (richToText). Every value is escaped.
 */
export function composerHtml(c) {
  need();
  const chips = (list) => list.map((x) => `<i class="ib3-chip">${esc(x)}</i>`).join(' ');
  const input = (id, label, value, hint) => `<label class="ib3-fld" for="${id}"><span>${esc(label)}</span><input id="${id}" type="text" inputmode="email" autocomplete="off" spellcheck="false" maxlength="2000" value="${esc(value || '')}" placeholder="${esc(hint)}"></label>`;
  const rows = [];
  if (c.mode === 'form' && c.tpls?.length) rows.push(`<div class="ib3-fld"><span id="ib3-tpl-l">Template</span>${selectHtml({ id: 'ib3-tpl', labelledBy: 'ib3-tpl-l', value: c.tplId, options: c.tpls.map((t) => [t.id, t.name]) })}</div>`);
  const typed = c.mode === 'forward' || c.mode === 'new';
  rows.push(typed ? input('ib3-to', 'To', c.toRaw, 'name@example.org') : `<div class="ib3-fld"><span>To</span><div>${chips(c.to || [])}</div></div>`);
  if (c.mode !== 'form') rows.push(input('ib3-cc', 'Cc', c.ccRaw, 'Optional'));
  rows.push(c.mode === 'form' || c.mode === 'new'
    ? `<label class="ib3-fld" for="ib3-subj"><span>Subject</span><input id="ib3-subj" type="text" maxlength="200" autocomplete="off" value="${esc(c.subject || '')}"></label>`
    : `<div class="ib3-fld"><span>Subject</span><div>${esc(c.subject || '')}</div></div>`);
  if (c.from) rows.push(`<div class="ib3-fld"><span>From</span><div>${esc(c.from)}</div></div>`);
  const files = c.mode === 'forward' && c.files ? `<label class="ib3-check"><input type="checkbox" id="ib3-files"${c.withFiles !== false ? ' checked' : ''}> Include the ${esc(plural(c.files, 'attachment'))}</label>` : '';
  const err = c.error ? `<p class="ib3-err" role="alert">${esc(c.error)}</p>` : '';
  const lead = c.mode === 'forward' ? 'The original email goes below your note. ' : c.mode === 'new' ? '' : 'The original email is quoted below your reply. ';
  const quoted = c.mode === 'form' ? '' : `<p class="ib3-small">${lead}It goes out from the team mailbox as plain text, and a copy is saved to Sent.</p>`;
  // Reply, Reply all and Forward are one switch on a mail reply; a new email and a form reply have a title instead
  const kinds = ['reply', 'replyAll', 'forward'].includes(c.mode)
    ? `<span class="ib3-kind" role="group" aria-label="Kind">${['reply', 'replyAll', 'forward'].map((k) => `<button type="button" data-act="kind" data-kind="${k}" aria-pressed="${k === c.mode}">${esc(TITLES[k])}</button>`).join('')}</span>`
    : '';
  const rich = cleanRich(c.rich != null ? c.rich : textToRich(c.text || ''));
  const ph = c.mode === 'forward' ? 'Add a note to go with it' : 'Write your message';
  const fmt = `<div class="ib3-fmt" role="toolbar" aria-label="Formatting">${FORMAT.map(([k, label, keys, d]) => `<button type="button" class="ib3-fb" data-fmt="${k}" title="${esc(keys ? `${label}, ${keys}` : label)}" aria-label="${esc(label)}">${fmtIc(d)}</button>`).join('')}<span class="ib3-lnk" hidden><input id="ib3-lnkin" type="text" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" maxlength="2000" placeholder="aisafetyindia.org or a full link" aria-label="Link address"><button type="button" class="ib3-pill" data-fmt="linkdo">Add</button></span></div>`;
  return `<form class="ib3-sheet ib3-inline" id="ib3-compose" aria-labelledby="ib3-ct"${c.quick ? ' data-quick' : ''} novalidate>
<header>${kinds ? `<span class="ib3-vh"><b id="ib3-ct">${esc(TITLES[c.mode] || 'Reply')}</b></span>${kinds}` : `<b id="ib3-ct">${esc(TITLES[c.mode] || 'Reply')}</b>`}<span class="ib3-saved" id="ib3-saved" aria-live="polite">${c.saved ? 'Draft saved' : ''}</span><span><button type="button" class="ib3-pill" data-act="cancel">Cancel</button></span></header>
${rows.join('')}
<div id="ib3-text" class="ib3-write" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message" spellcheck="true" data-ph="${esc(ph)}">${rich}</div>
${fmt}${files}${err}<div class="ib3-cfoot">${quoted}${c.note ? `<p class="ib3-small">${esc(c.note)}</p>` : ''}<span class="ib3-send"><span class="ib3-kb">Ctrl Enter</span><button type="submit" class="ib3-pill go"${c.busy ? ' disabled aria-busy="true"' : ''}>${c.busy ? 'Sending' : esc(c.sendLabel || 'Send')}</button></span></div>
</form>`;
}

// ---------- the phone (PHONE-PLAN.md phase 2; the m26 phone mockups, screens 2, "Email thread") ----------

/** The one reply field at the foot of a conversation on a phone, signed by the voice (Maithili by default). text: what is
 *  typed so far (kept over a redraw). Send wakes when there are words. */
export function dockHtml({ voice = 'Maithili', text = '', busy = false } = {}) {
  need();
  const label = `Reply as ${voice}`;
  return `<form class="ib3-dock" data-dock novalidate><label class="ib3-dfld"><span class="ib3-vh">${esc(label)}</span><input id="ib3-dock" type="text" maxlength="5000" autocomplete="off" placeholder="${esc(label)}" value="${esc(text)}"${busy ? ' disabled' : ''}></label><button type="submit" class="ib3-dsnd" aria-label="Send"${busy || !text.trim() ? ' disabled' : ''}>${ic('send')}</button></form>`;
}
/** Back to the list, at the start of the conversation's bar on a phone. */
export const phoneBackHtml = (label = 'Inbox') => `<button type="button" class="ib3-pback" data-act="phoneback">${ic('chev')}<span>${esc(label)}</span></button>`;

// ---------- a question before a step that cannot be undone, and the toast ----------

export function askHtml({ title, text, ok, cancel = 'Cancel' }) {
  need();
  return `<h2 id="ib3-ask-h">${esc(title)}</h2><p>${esc(text)}</p><div class="ib3-ask-b"><button type="button" class="ib3-pill" data-ask="cancel">${esc(cancel)}</button><button type="button" class="ib3-pill go" data-ask="ok">${esc(ok)}</button></div>`;
}
export const toastHtml = (text, undo = false) => {
  need();
  return `<span>${esc(text)}</span>${undo ? '<button type="button" class="ib3-tlink" data-undo>Undo</button>' : ''}`;
};

/** The whole page (split.view.js): the list column and the reading pane. */
export function renderPage({ column, pane }) {
  need();
  return SX.splitHtml({ list: column, pane, paneLabel: 'Message' });
}
export const renderLoading = () => '<p class="ib3-state" aria-busy="true">Loading the inbox</p>';
export const renderGate = (line) => {
  need();
  return `<p class="ib3-state">${esc(line)}</p>`;
};
