// The new Admin (v3), Decisions. Owner chose M8 variation C, Large title (24 Nov 2026, mockups/m8-variations view C):
//   the toolbar: the cohort as a pop up beside the title, a search field, Send n letters... (the letters go one track at
//     a time, as the server sends them) and a "more" menu with Preview the letters
//   the page: the chosen track is the large title (click it to switch track, or All tracks); one line under it: how many
//     to review, the seats (double click the number to change it, with Undo) and when applications close; capsules
//     filter the table (All, To review, Shortlisted, Accepted, Waitlist, Declined, each with its count); the table is the
//     shared compact table (parts/table.js); Next to read is the first row, tinted
//   a click on a row opens the application in the shared side peek (parts/peek.js): who, the facts, the answers, the
//     reads, and the four decisions pinned at the bottom (keys 1 to 4, then the next application, with Undo)
//   names are plain text; Copy email lives in the right-click menu only (owner, 24 Nov 2026)
// The letters part (the send alert, the letters, the held toast) is the same as before: decisionsOverview,
// previewDecisionBatch, sendDecisionBatch, undoDecisionBatch read through admin v2's rules.
// Pure string building; every value through esc() (useEscape). The taps: decisions.client.js.

import { cardState, EMAIL_LINE, hardBlocks, noteText, OUTCOME_LABEL, OUTCOME_ORDER, typedOk } from '../admin-v2/decisions.view.js';
import { avg4, CRIT, fmt1, mean, pathTo, RECS, TRACKS } from '../admin-v2/applications.view.js';
import { dayLong, safeHref, useEscape as useEscapeApps } from './applications.view.js';
import { faceHtml, stackHtml } from './parts/face.js';
import { tableHtml } from './parts/table.js';
import { toHtml } from '../ui/richtext.js';
import { needPower } from './plain.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
  useEscapeApps(fn);
}
const need = () => {
  if (!esc) throw new Error('admin-v3/decisions.view.js: call useEscape(esc) first');
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- the model ----------

const sumOf = (counts, o) => (counts?.participant?.[o] || 0) + (counts?.facilitator?.[o] || 0);
const codeN = (list, code) => (list || []).filter((b) => b.code === code).reduce((n, b) => n + (b.n || 1), 0);

/** A track can be sent now: ready, or only over its seats (the sender ticks to go on); and the person may send. */
export const sendable = (t, now) => {
  const st = cardState(t, now);
  const onlyOver = st === 'blocked' && (t.blocks || []).some((b) => b.code === 'overSeats') && hardBlocks(t, true).length === 0;
  return st === 'ready' || onlyOver;
};

/**
 * The page model. overview: decisionsOverview's answer { cohort, tracks, canSend }; people: { [trackId]: person[] }
 * from the previews (each { id, name, outcome, score, role }); now: the time.
 */
export function buildModel(overview, { now, people = {}, cohort = '' } = {}) {
  const tracks = overview?.tracks || [];
  const tiles = {
    accepted: tracks.reduce((n, t) => n + sumOf(t.counts, 'accepted'), 0),
    waitlisted: tracks.reduce((n, t) => n + sumOf(t.counts, 'waitlisted'), 0),
    rejected: tracks.reduce((n, t) => n + sumOf(t.counts, 'rejected'), 0),
  };
  // one count of decided people: exactly what the three tiles add up to (an interview is not a decision yet, and
  // a track's letters to send are a different number: they count one track and include the interview invitations)
  const decided = tiles.accepted + tiles.waitlisted + tiles.rejected;
  const interview = tracks.reduce((n, t) => n + sumOf(t.counts, 'interview'), 0);
  const missing = tracks.reduce((n, t) => n + codeN(t.blocks, 'unscored') + codeN(t.warnings, 'undecided'), 0);
  // each thing that stops a send or needs a look, by track (the decision count above covers unscored and undecided)
  const SKIP = ['unscored', 'undecided', 'held', 'empty', 'waitingInterview']; // the first, second and last are said once, in the decision count
  const notes = [];
  for (const t of tracks) {
    for (const b of t.blocks || []) if (!SKIP.includes(b.code)) notes.push({ track: t.track.name, text: noteText(b), stop: b.code !== 'overSeats' });
    for (const w of t.warnings || []) if (!SKIP.includes(w.code)) notes.push({ track: t.track.name, text: noteText(w), stop: false });
  }
  const canSend = overview?.canSend === true;
  const next = tracks.find((t) => sendable(t, now)) || null;
  const held = tracks.find((t) => cardState(t, now) === 'held') || null;
  const kinds = new Set();
  for (const t of tracks) for (const o of OUTCOME_ORDER) if (sumOf(t.counts, o)) kinds.add(o);
  const accepted = tracks
    .flatMap((t) => (people[t.track.id] || []).filter((p) => p.outcome === 'accepted').map((p) => ({ ...p, track: t.track.name })))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || String(a.name).localeCompare(String(b.name)));
  const undo = tracks.map((t) => t.undoSeconds).filter(Number.isFinite);
  return {
    // the cohort chosen in the sidebar, by its own name; the answer's own name only when none is given
    cohort: cohort || overview?.cohort?.name || '',
    tracks,
    tiles,
    decided,
    interview,
    missing,
    notes,
    canSend,
    next,
    held,
    letters: kinds.size,
    accepted,
    acceptedTotal: tiles.accepted,
    undoSeconds: undo.length ? Math.min(...undo) : null,
    lastSent: tracks.map((t) => t.lastSent).find(Boolean) || null,
  };
}

// ---------- the desk: tracks, filters, rows (pure) ----------

/** The filters (capsules), in order. needs: still waiting for its two reads. */
export const FILTERS = Object.freeze([
  ['all', 'All'],
  ['needs', 'To review'],
  ['shortlisted', 'Shortlisted'],
  ['accepted', 'Accepted'],
  ['waitlist', 'Waitlist'],
  ['rejected', 'Declined'],
]);
/** The four decisions in the peek, keys 1 to 4, in admin v2's status words. */
export const DECIDE = Object.freeze([
  ['shortlisted', 'Shortlist'],
  ['accepted', 'Accept'],
  ['waitlist', 'Waitlist'],
  ['rejected', 'Decline'],
]);
export const STATUS_WORD = Object.freeze({ received: 'New', review: 'In review', shortlisted: 'Shortlisted', interview: 'Interview', accepted: 'Accepted', waitlist: 'Waitlist', rejected: 'Declined', withdrawn: 'Withdrawn' });
export const DONE_WORD = Object.freeze({ shortlisted: 'shortlisted', accepted: 'accepted', waitlist: 'waitlisted', rejected: 'declined' });

/** The Verdict read (owner, 24 Nov 2026): four words, keys 1 to 4 in the peek; deciding moves to Shift with 1 to 4. */
export const VERDICTS = Object.freeze([
  ['strong_no', 'Strong no'],
  ['no', 'No'],
  ['yes', 'Yes'],
  ['strong_yes', 'Strong yes'],
]);
export const verdictWord = (v) => VERDICTS.find((x) => x[0] === v)?.[1] || '';
export const verdictRank = (v) => VERDICTS.findIndex((x) => x[0] === v);
/** The reviewers who gave a read: a verdict, or (older reads) all their marks. */
export const readersOf = (a) => Object.keys(a?.R || {}).filter((u) => verdictRank(a.R[u]?.verdict) >= 0 || avg4(a.R[u]?.scores) != null);
/** Two verdicts two or more steps apart: the application needs a third read. */
export const isSplit = (a) => {
  const r = readersOf(a).map((u) => verdictRank(a.R[u]?.verdict)).filter((x) => x >= 0);
  return r.length >= 2 && Math.max(...r) - Math.min(...r) >= 2;
};
/** Mean verdict rank (0 to 3) of the reads this person may see, for sorting; null with none. */
export const verdictScore = (a, me) => {
  const us = me?.role === 'admin' || hasRead(a, me) ? readersOf(a) : [];
  const r = us.map((u) => verdictRank(a.R[u]?.verdict)).filter((x) => x >= 0);
  return r.length ? r.reduce((x, y) => x + y, 0) / r.length : null;
};
/** Sample mode only: a verdict for each sample read from its marks, and the first two-read application made split. */
export function sampleVerdicts(list) {
  const word = (x) => (x >= 4.5 ? 'strong_yes' : x >= 3.5 ? 'yes' : x >= 2.5 ? 'no' : 'strong_no');
  const two = [];
  for (const a of list || []) {
    const us = Object.keys(a.R || {}).filter((u) => avg4(a.R[u]?.scores) != null);
    for (const u of us) a.R[u].verdict ||= word(avg4(a.R[u].scores));
    if (us.length >= 2) two.push([a, us]);
  }
  // one undecided application per track gets two reads far apart, so the split flag shows where it matters
  const seen = new Set();
  for (const [a, us] of [...two.filter(([a]) => !DECIDE.some(([k]) => k === a.status)), ...two]) {
    if (seen.has(a.track)) continue;
    seen.add(a.track);
    a.R[us[0]].verdict = 'strong_yes';
    a.R[us[1]].verdict = 'no';
  }
  return list;
}
/** True once this person gave their own read (then the other reads show, as the rules allow). */
export const hasRead = (a, me) => !!me?.uid && readersOf(a).includes(me.uid);
/** Still to review: new or in review, and fewer than two reads. */
export const needsRead = (a) => ['received', 'review'].includes(a?.status) && readersOf(a).length < 2;
export const inFilter = (a, f) => (!f || f === 'all' ? true : f === 'needs' ? needsRead(a) : a.status === f);

const seatsIn = (t) => {
  const n = t?.seats ?? t?.overrides?.seats;
  return Number.isInteger(n) && n >= 0 ? n : null;
};
/** The cohort's tracks [{ id, name, seats }] (its active ones), or the two standard ones when the record has none. */
export function tracksOf(cohort) {
  const list = (cohort?.tracks || []).filter((t) => t && t.active !== false && t.name);
  if (list.length) return list.map((t) => ({ id: String(t.id || t.name), name: String(t.name), seats: seatsIn(t) }));
  return TRACKS.slice(0, 2).map((n) => ({ id: n.toLowerCase().replace(/[^a-z]+/g, '-'), name: n, seats: null }));
}
/** The tracks with seats changed by the page (seats: { [trackId]: n }). */
export const withSeats = (tracks, seats = {}) => tracks.map((t) => (Object.hasOwn(seats, t.id) && (seats[t.id] === null || Number.isInteger(seats[t.id])) ? { ...t, seats: seats[t.id] } : t));

/** The cohort's tracks with one track's seats set (n) or taken away (null); every other field and track kept as it is. */
export function tracksWithSeats(list, tid, n) {
  return (list || []).map((t) => {
    if (String(t?.id || t?.name) !== tid) return t;
    const { seats, ...rest } = t;
    return n == null ? rest : { ...rest, seats: n };
  });
}
export const inTrack = (a, track) => !track || a.track === track.name;

/** The search: name, email, city, role. */
export function matches(a, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return true;
  return `${a.name} ${a.email || ''} ${a.city || ''} ${a.loc || ''} ${a.role || ''}`.toLowerCase().includes(s);
}

/** Next to read: the one waiting longest for a read that is not yours yet. */
export function nextToRead(apps, me) {
  return [...apps].filter((a) => needsRead(a) && !readersOf(a).includes(me?.uid)).sort((x, y) => +x.at - +y.at)[0] || null;
}

/**
 * The page model. apps: the cohort's applications; tracks: tracksOf(); track: a track id or 'all'; f: a FILTERS key;
 * q: the search; me: the person.
 */
export function deskModel({ apps = [], tracks = [], track = 'all', f = 'all', q = '', me = null, closeAt = null, zone = null } = {}) {
  const t = tracks.find((x) => x.id === track) || null;
  const here = apps.filter((a) => inTrack(a, t));
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, here.filter((a) => inFilter(a, k)).length]));
  const rows = here.filter((a) => inFilter(a, f) && matches(a, q));
  const next = t && (f === 'all' || f === 'needs') && !String(q || '').trim() ? nextToRead(rows, me) : null;
  const accepted = (tr) => apps.filter((a) => inTrack(a, tr) && a.status === 'accepted').length;
  const seats = (t ? [t] : tracks).map((tr) => ({ id: tr.id, name: tr.name, seats: tr.seats, accepted: accepted(tr) }));
  return { track: t, tracks, f, q, counts, rows, next, seats, toReview: counts.needs, closeAt, zone, me };
}

/** The rows in the order they are drawn: Next to read first (when no column sort is on). */
export function ordered(m, sort = null) {
  if (!m.next || sort) return m.rows;
  return [m.next, ...m.rows.filter((a) => a !== m.next)];
}

/** May this person make this decision now (admin v2's status machine), on an open cohort. */
export const canDecide = (a, to, me, closed = false) => !!a && !closed && a.status !== to && !!pathTo(a.status, to, me);

// ---------- the desk: drawing ----------

const IC_CHEV = '<svg class="dk-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m7 10 5 5 5-5"/></svg>';
const IC_MORE = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></svg>';
const dateShort = (d, zone) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: zone || 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(d).replace(',', '') : '');
const toDate = (v) => {
  const d = v instanceof Date ? v : v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null;
  return d && Number.isFinite(+d) ? d : null;
};

/** The seats number: a button, double click (or Enter) to change it. */
/** The seats number: for an admin a button (double click or Enter to change it); for everyone else plain text. */
const seatBtn = (s, edit) => {
  const words = s.seats == null ? 'seats not set' : String(s.seats);
  if (!edit) return `<span class="dk-seatv">${esc(words)}</span>`;
  return `<button type="button" class="dk-seat" data-seat="${esc(s.id)}" title="Click to change" aria-label="${esc(`${s.name} seats: ${s.seats ?? 'not set'}. Click to change`)}">${esc(words)}</button>`;
};
/** Only an admin changes the seats (cohortSetup save; the server checks again). */
export const canEditSeats = (me) => me?.role === 'admin';
function seatsWords(m) {
  const edit = canEditSeats(m.me);
  const one = (s) => (s.seats == null ? `${esc(s.accepted)} accepted, ${seatBtn(s, edit)}` : `${esc(s.accepted)} of ${seatBtn(s, edit)} seats`);
  if (m.track) return one(m.seats[0]);
  return m.seats.map((s) => `${esc(s.name)} ${one(s)}`).join(', ');
}
/** The one line under the title. */
export function subLine(m, now = Date.now()) {
  need();
  const close = toDate(m.closeAt);
  const when = close ? `${+close < +now ? 'applications closed' : 'applications close'} ${esc(dateShort(close, m.zone))}` : '';
  return [`${esc(m.toReview)} to review`, seatsWords(m), when].filter(Boolean).join(', ');
}

/** The capsules. */
export function capsHtml(m) {
  need();
  return `<div class="dk-caps" role="group" aria-label="Show">${FILTERS.map(([k, l]) => `<button type="button" class="dk-cap" data-f="${esc(k)}" aria-pressed="${m.f === k}">${esc(l)}<span>${esc(m.counts[k] ?? 0)}</span></button>`).join('')}</div>`;
}

const pill = (st) => `<span class="dk-st dk-st-${esc(st)}">${esc(STATUS_WORD[st] || st)}</span>`;
/** The table's columns (the Track column only when every track is shown). */
export function columns(m, { zone, nextId = null, team = [] } = {}) {
  need();
  const nameOf = (u, a) => (team || []).find((t) => t.uid === u)?.name || a.R?.[u]?.name || 'A reviewer';
  const readers = (a) => (m.me?.role === 'admin' ? readersOf(a) : readersOf(a).filter((u) => u === m.me?.uid));
  const score = (a) => {
    const r = readers(a);
    return r.length ? mean(r.map((u) => avg4(a.R[u].scores))) : null;
  };
  const cols = [
    { key: 'name', label: 'Name', icon: 'person', value: (a) => a.name, cell: (a) => `${faceHtml({ uid: a.uid || a.id, photo: a.photo }, { size: 20 })}<span class="dk-nm">${esc(a.name)}</span>${a.id === nextId ? '<em class="dk-next">Next to read</em>' : ''}` },
    { key: 'track', label: 'Track', icon: 'text', value: (a) => a.track || '', cell: (a) => esc(a.track || 'Not sure yet') },
    { key: 'city', label: 'City', icon: 'text', value: (a) => a.city || '', cell: (a) => esc(a.city || '') },
    { key: 'status', label: 'Status', icon: 'status', value: (a) => Object.keys(STATUS_WORD).indexOf(a.status), cell: (a) => pill(a.status) },
    { key: 'applied', label: 'Applied', icon: 'date', type: 'date', value: (a) => toDate(a.at), cell: (a) => esc(dateShort(toDate(a.at), zone)) },
    {
      key: 'reads',
      label: 'Reads',
      icon: 'number',
      value: (a) => verdictScore(a, m.me) ?? -1,
      cell: (a) => {
        const open = m.me?.role === 'admin' || hasRead(a, m.me);
        const words = open ? readersOf(a).map((u) => verdictWord(a.R[u]?.verdict)).filter(Boolean) : [];
        const txt = words.length ? words.join(', ') : `${readersOf(a).length} of 2`;
        return `${esc(txt)}${open && isSplit(a) ? ' <em class="dk-split" title="Two reads far apart: it needs a third read">third read</em>' : ''}`;
      },
    },
    { key: 'score', label: 'Score', icon: 'number', type: 'number', align: 'end', value: score, cell: (a) => (score(a) == null ? '' : esc(fmt1(score(a)))) }, // no score yet is a blank cell
    { key: 'by', label: 'Read by', icon: 'person', value: (a) => readers(a).map((u) => nameOf(u, a)).join(' '), cell: (a) => (readers(a).length ? `${stackHtml(readers(a).map((u) => ({ uid: u })), { size: 20, max: 2 })}<span class="vh">${esc(readers(a).map((u) => nameOf(u, a)).join(', '))}</span>` : '') },
  ];
  return m.track ? cols.filter((c) => c.key !== 'track') : cols;
}

/** The table. All tracks: one table grouped by track (a heading row per track with its seats), never mixed. */
export function tablesHtml(m, { zone, sort = null, active = null, team = [] } = {}) {
  need();
  const nextId = sort ? null : m.next?.id;
  const cols = columns(m, { zone, nextId, team });
  const empty = m.q ? 'No one matches that search.' : m.f === 'needs' ? 'Every application here has its two reads.' : 'No one here yet.';
  const rowClass = (a) => (a.id === nextId ? 'dk-row-next' : '');
  const base = { columns: cols, rowKey: (a) => a.id, sort, density: 'compact', frozen: true, empty, active, rowClass };
  if (m.track) return tableHtml({ ...base, rows: ordered(m, sort), label: `Applications, ${m.track.name}` });
  const known = new Set(m.tracks.map((t) => t.name));
  const list = [...m.tracks, { id: '', name: 'Not sure yet' }].map((t) => {
    const s = m.seats.find((x) => x.id === t.id);
    const note = s ? (s.seats == null ? `${s.accepted} accepted, seats not set` : `${s.accepted} of ${s.seats} seats`) : '';
    return { key: t.id ? t.name : '', label: t.name, note, keep: !!t.id };
  });
  return tableHtml({ ...base, rows: m.rows, label: 'Applications, all tracks', groups: { by: (a) => (known.has(a.track) ? a.track : ''), list } });
}

/** The letters in one quiet line under the table (the letters model, buildModel): how many are decided, what Send does
 * next, the last batch. Nothing while the letters load. */
export function lettersNote(L) {
  need();
  if (!L) return '';
  const all = L.decided + L.interview + L.missing;
  const parts = [`Letters: ${L.decided} of ${all} decided.`];
  if (L.next) parts.push(`Send goes one track at a time: now ${L.next.track.name}, ${plural(L.next.total || 0, 'letter')}.`);
  else if (all && L.decided === all && L.lastSent) parts.push('Every letter is sent.');
  if (L.undoSeconds != null && L.next) parts.push(`You can undo for ${plural(L.undoSeconds, 'second')} after.`);
  if (L.lastSent) parts.push(`Last batch: ${plural(L.lastSent.total, 'letter')} sent by ${String(L.lastSent.by || 'the team').replace(/\.+$/, '')}.`);
  return `<p class="dk-foot">${esc(parts.join(' '))}</p>`;
}

/** The whole page (inside the frame). */
export function renderDesk(m, { zone, sort = null, active = null, team = [], now = Date.now(), note = '', letters = null } = {}) {
  need();
  const title = m.track ? m.track.name : 'All tracks';
  return `<div class="dk">
<header class="dk-head"><h1 class="dk-h1"><button type="button" class="dk-title" data-act="track" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(`Track: ${title}. Change`)}">${esc(title)}${IC_CHEV}</button></h1>
<p class="dk-sub">${subLine(m, now)}</p></header>
${capsHtml(m)}
${note ? `<p class="dk-note" role="alert">${esc(note)}</p>` : ''}
<div class="dk-tables">${tablesHtml(m, { zone, sort, active, team })}</div>
${lettersNote(letters)}
</div>`;
}

// ---------- the peek: one function, easy to swap for the owner's pick (24 Nov 2026) ----------

const extLink = (u) => (/^https:\/\/[^\s"<>]+$/i.test(String(u || '')) ? String(u) : '');
const plainLink = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
const fact = (k, v) => `<div><dt>${esc(k)}</dt><dd>${v ? esc(v) : '<i class="dk-nil">Not given</i>'}</dd></div>`;
const recWord = (k) => RECS.find((r) => r[0] === k)?.[1] || '';

/**
 * The inside of the side peek for one application: a scrolling body and the four decisions pinned at the bottom.
 * o: { me, team, zone, closed }
 */
export function peekHtml(a, { me, team = [], zone, closed = false } = {}) {
  need();
  if (!a) return '<div class="dk-pk"><div class="dk-pk-in"><p class="dk-nil">This application is not in the list any more.</p></div></div>';
  const A = a.answers || {};
  const qa = [
    ['Why does this program matter to you right now?', A.wn],
    ['What have you already done in AI safety?', A.pw],
    ['One thing you have built, written or organised that you are proud of', A.po],
    ...Object.entries(a.formAnswers || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]),
  ];
  const nameOf = (u) => (team || []).find((t) => t.uid === u)?.name || a.R?.[u]?.name || 'A reviewer';
  const seen = me?.role === 'admin' || hasRead(a, me) ? readersOf(a) : [];
  const mine = a.R?.[me?.uid] || null;
  const n = readersOf(a).length;
  const need2 = n >= 2 ? '2 of 2 reads.' : n === 1 ? '1 of 2 reads. It needs a second read.' : 'No reads yet.';
  const reads = seen
    .map((u) => {
      const r = a.R[u];
      const marks = CRIT.map(([k, l]) => (Number.isInteger(r.scores?.[k]) ? `${l} ${r.scores[k]}` : '')).filter(Boolean).join(', ');
      const said = verdictWord(r.verdict) || (avg4(r.scores) != null ? `${fmt1(avg4(r.scores))} of 5` : '');
      return `<div class="dk-read">${faceHtml({ uid: u }, { size: 28 })}<div><p class="dk-rw"><b>${esc(nameOf(u))}</b><span>${esc(said)}${r.rec ? esc(`, ${recWord(r.rec)}`) : ''}</span></p>${r.notes ? `<p class="dk-rn">${esc(r.notes)}</p>` : ''}<p class="dk-rc">${esc(marks)}</p></div></div>`;
    })
    .join('');
  const link = extLink(a.link);
  const decide = DECIDE.map(([to, l], i) => {
    const ok = canDecide(a, to, me, closed);
    return `<button type="button" class="dk-dec${a.status === to ? ' dk-now' : ''}" data-dec="${esc(to)}" aria-pressed="${a.status === to}"${ok ? '' : ' disabled'} aria-keyshortcuts="Shift+${i + 1}">${esc(l)}<kbd>⇧${i + 1}</kbd></button>`;
  }).join('');
  return `<div class="dk-pk" data-id="${esc(a.id)}">
<div class="dk-pk-in">
<div class="dk-who">${faceHtml({ uid: a.uid || a.id, photo: a.photo }, { size: 44 })}<div><h2 class="dk-pkh" id="dk-pkh">${esc(a.name)}</h2><p>${esc([a.track || 'Not sure yet', a.loc || a.city].filter(Boolean).join(', '))}</p></div>${pill(a.status)}</div>
<dl class="dk-facts">${fact('Works as', a.role)}${fact('Career stage', a.stage)}${fact('Studied', a.bg)}${fact('Applied', dayLong(toDate(a.at), zone))}${fact('Applying as', a.as)}${fact('Heard about us', a.ref)}</dl>
${link ? `<p class="dk-links"><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(plainLink(link))}</a></p>` : ''}
${qa.map(([q, v]) => `<section class="dk-qa"><h3>${esc(q)}</h3>${v ? toHtml(v) : '<p><i class="dk-nil">Not answered</i></p>'}</section>`).join('')}
<section class="dk-reads"><h3>Reads</h3><p class="dk-need">${esc(need2)}${n > seen.length ? ' Other reads stay hidden until you give yours.' : ''}${seen.length && isSplit(a) ? ' The reads are far apart, so it needs a third read.' : ''}</p>${reads}</section>
</div>
<div class="dk-pk-ft">${me?.role === 'admin' || me?.role === 'reviewer' ? readRowHtml(mine) : ''}<div class="dk-pk-dec" role="group" aria-label="Decide">${decide}</div></div>
</div>`;
}

/** Your read: four verdict words (keys 1 to 4) and an optional one-line note. */
export function readRowHtml(mine) {
  const v = mine?.verdict || '';
  const off = !!v || mine?.conflict === true;
  const btns = VERDICTS.map(([k, l], i) => `<button type="button" class="dk-vd" data-verdict="${esc(k)}" aria-pressed="${v === k}" aria-keyshortcuts="${i + 1}"${off ? ' disabled' : ''}>${esc(l)}<kbd>${i + 1}</kbd></button>`).join('');
  const hint = mine?.conflict === true ? ' You declared a conflict, so you give no read.' : v ? ' Given, and it stays as given.' : ' Pick one. It stays once given, and the others show after you do.';
  return `<div class="dk-yr"><p class="dk-yrh">Your read<span>${esc(hint)}</span></p><div class="dk-vds" role="group" aria-label="Your read">${btns}</div><input class="dk-vnote" id="dk-vnote" type="text" maxlength="300" autocomplete="off" placeholder="One line for the next reader (optional)" aria-label="A note for the next reader" value="${esc(mine?.notes || '')}"></div>`;
}

// ---------- the toolbar ----------

/** The cohort pop up beside the title (the frame's #ax-sub). */
export const cohortBtnHtml = (name) => {
  need();
  return `<button type="button" class="dk-coh" data-act="cohort" aria-haspopup="menu" aria-expanded="false">${esc(name || 'Choose a cohort')}${IC_CHEV}</button>`;
};

/** The search, Send n letters..., and the "more" button (Preview the letters). m: buildModel's letters model. */
export function actsHtml(m, { q = '' } = {}) {
  need();
  const n = m?.next?.total || 0;
  const ok = !!m && m.canSend && !!m.next && !m.held;
  const label = m?.next ? `Send ${plural(n, 'letter')}…` : 'Send letters…';
  const why = !m ? 'The letters are loading.' : !m.canSend ? 'Sending needs the Decide places and Approve powers.' : m.held ? 'A batch is about to send.' : !m.next ? 'No track is ready to send yet.' : `Sends the letters for ${m.next.track.name}.`;
  return `<div class="ap-acts dk-acts" role="group" aria-label="Decisions"><label class="dk-find"><span class="vh">Search applications</span><input type="search" id="dk-q" placeholder="Search" autocomplete="off" spellcheck="false" value="${esc(q)}"></label><button type="button" class="p-button p-button-primary ap-main" data-act="send-open"${m && !m.next ? ' hidden' : ''} aria-haspopup="dialog" title="${esc(why)}"${ok ? ` data-track="${esc(m.next.track.id)}"` : ' disabled aria-disabled="true"'}>${esc(label)}</button><button type="button" class="p-toolbar-btn p-toolbar-circle ap-more" data-act="more" aria-haspopup="menu" aria-expanded="false" aria-label="More" title="More">${IC_MORE}</button></div>`;
}
export const barHtml = (m, o) => actsHtml(m, o);


// ---------- the alerts ----------

function letterRows(counts) {
  const out = [];
  for (const role of ['participant', 'facilitator']) {
    for (const o of OUTCOME_ORDER) {
      const n = counts?.[role]?.[o] || 0;
      if (!n) continue;
      const who = role === 'facilitator' ? `${OUTCOME_LABEL[o]}, facilitators` : OUTCOME_LABEL[o];
      out.push(`<div class="ap-kv"><span>${esc(`${who}, ${n}`)}</span><p>${esc(EMAIL_LINE[`${role}.${o}`] || '')}</p></div>`);
    }
  }
  return out.join('');
}

/** Preview the letters: what each letter says, track by track. */
export function lettersHtml(m) {
  need();
  const blocks = m.tracks
    .filter((t) => (t.total || 0) > 0)
    .map((t) => `<h3 class="dc-h3">${esc(t.track.name)}</h3><div class="ax-group ap-kvs">${letterRows(t.counts)}</div>`)
    .join('');
  return `<form method="dialog" class="ap-alert-in"><h2 id="ap-alert-h">The letters</h2><p>What each letter says. The words are the templates' own.</p>${blocks || '<p>Nothing to send yet. Mark decisions first.</p>'}<div class="ap-alert-b"><button type="button" class="p-button p-button-primary" data-alert="cancel" data-autofocus>Done</button></div></form>`;
}

/** The send alert for one track (previewDecisionBatch's answer p). ui: { typed, overSeatsConfirmed, busy, error } */
export function sendHtml(p, ui = {}) {
  const cohortName = ui.cohort || p.cohort?.name || '';
  need();
  const over = (p.blocks || []).find((b) => b.code === 'overSeats');
  const hard = hardBlocks(p, ui.overSeatsConfirmed === true);
  const can = hard.length === 0 && typedOk(ui.typed, p.track) && !ui.busy;
  const notes = [...hard.filter((b) => b.code !== 'overSeats'), ...(p.warnings || [])];
  const accepted = p.counts?.participant?.accepted || 0;
  const deadline = p.deadline && accepted > 0 ? `<p class="dc-line">Accepted people confirm by ${esc(p.deadline.home)}, shown in their own time zone.</p>` : '';
  return `<form method="dialog" class="ap-alert-in dc-send"><h2 id="ap-alert-h">Send ${esc(plural(p.total, 'letter'))} for ${esc(p.track.name)}?</h2>
<p>${esc(cohortName)}. Real people get these letters when the undo time is over.</p>${deadline}
<div class="ax-group ap-kvs">${letterRows(p.counts)}</div>
${notes.map((n) => `<p class="axs-problem">${esc(noteText(n))}</p>`).join('')}
${over ? `<label class="dc-check"><input type="checkbox" id="dc-over"${ui.overSeatsConfirmed ? ' checked' : ''}><span>${esc(noteText(over))} Send anyway.</span></label>` : ''}
<label class="dc-type" for="dc-typed">Type the track name to send: <b>${esc(p.track.name)}</b></label>
<input type="text" id="dc-typed" autocomplete="off" spellcheck="false" value="${esc(ui.typed || '')}" aria-describedby="dc-err" data-autofocus>
<p class="dc-err" id="dc-err" role="alert">${esc(ui.error || '')}</p>
<div class="ap-alert-b"><button type="button" class="p-button" data-alert="cancel"${ui.busy ? ' disabled' : ''}>Cancel</button><button type="button" class="p-button p-button-primary" data-alert="send"${can ? '' : ' disabled aria-disabled="true"'}${ui.busy ? ' aria-busy="true"' : ''}>${ui.busy ? 'Sending' : esc(`Send ${p.total}`)}</button></div></form>`;
}

/** The toast while a batch is held: the count down and Undo. */
export function heldText({ total, trackName, left }) {
  return `Sending ${plural(total, 'letter')} for ${trackName} in ${plural(left, 'second')}.`;
}

export function renderLoading() {
  return '<div class="ap-state" aria-busy="true"><h1 class="vh">Decisions</h1><p>Loading the decisions</p></div>';
}

export const GATE = Object.freeze({
  'signed-out': ['Sign in to see decisions', 'Use your team account.'],
  'no-access': ['Decisions', needPower('Decide places')],
  'no-cohort': ['Pick a cohort first', 'Use the cohort switch in the sidebar.'],
  error: ['This page did not load', 'Check your connection and reload. Nothing was sent.'],
});
/** The toolbar under a gate: nothing. Someone who cannot see the page gets the one plain message, not a tab strip and two
 * disabled buttons (the walk: Decisions without the Decide places power). */
export const gateBarHtml = () => '';

export function renderGate(kind) {
  need();
  const [h, line] = GATE[kind] || GATE.error;
  return `<div class="ap-state" role="alert"><h1 tabindex="-1">${esc(h)}</h1><p>${esc(line)}</p></div>`;
}
