// AISIN Forms, the results: pure markup (docs/build/ADMIN-V3-FORMS-PLAN.md, F7). The numbers come from formResults; the
// server already limited them to what the caller may see (a facilitator: their own groups).
//
// WIREFRAME
//   toolbar: the form name (title) | Questions and Answers (n) | Download CSV (the one filled button)
//   a 720 column: one big number (answers in), one quiet line (Live, closes Mon 23 Nov, 4 days left), then one grouped list per
//     question under a quiet label ("Question 1, one choice"): the question, then rows that are the bars (name left, percent
//     right, a grey fill behind, the top option in ink); written answers as plain rows, five shown, then Show all
// Every answer is escaped, and a link stays text (review F5). No style attribute: a bar's width is data-w (fx.frame.js applyWidths).

import { TYPES } from '../admin-v2/forms.view.js';
import { faceHtml } from '../ui/face.js';
import { pillHtml } from '../ui/pill.js';
// answers are grey pills: colour is kept for states, so a table of answers stays calm
const GREY = Object.freeze({ color: 'grey' });
import { toHtml } from '../ui/richtext.js';
import { DENSITIES, tableHtml } from '../ui/table.js';
import { LATER, daysLeft, esc, icon, plural, when } from './ui.js';

export const SHOWN = 5;

/** the toolbar's tools: the view switch and the one filled button */
export function resultsTools({ formId, summary, mockQ = '', exporting, rows = false }) {
  return `<nav class="fx-seg" aria-label="View"><a href="build?f=${encodeURIComponent(formId)}${esc(mockQ)}">Questions</a><a href="#" aria-current="page">Answers<b>${summary.total}</b></a><a href="automations?f=${encodeURIComponent(formId)}${esc(mockQ)}">Automations</a></nav>
<button type="button" class="fx-btn is-main${exporting ? ' is-loading' : ''}" data-act="csv"${summary.total ? '' : ' disabled'}>Download CSV</button>${rows ? `<button type="button" class="fx-ib" data-act="more" aria-label="More" aria-haspopup="menu">${icon('more')}</button>` : ''}`;
}

function choice(q) {
  const sum = q.options.reduce((a, o) => a + o.count, 0);
  const top = Math.max(0, ...q.options.map((o) => o.count));
  if (!sum) return '<p class="fx-row"><span class="fx-q">No answers to this one yet.</span></p>';
  return `${q.options.map((o) => {
    const pct = Math.round((o.count / sum) * 100);
    return `<div class="fx-row fx-barrow${o.count === top ? ' is-top' : ''}"><i class="fx-fill" data-w="${pct}"></i><span class="fx-rt">${esc(o.label)}</span><span class="fx-end"><b aria-label="${o.count} of ${sum}, ${pct} percent">${pct}%</b></span></div>`;
  }).join('')}${q.type === 'multi' ? `<p class="fx-row"><span class="fx-q">People could choose more than one. ${esc(plural(q.answered, 'person', 'people'))} answered.</span></p>` : ''}`;
}
function words(q) {
  if (!q.words.length) return '<p class="fx-row"><span class="fx-q">No answers to this one yet.</span></p>';
  const rows = q.words.map((w, i) => `<div class="fx-row"${i >= SHOWN ? ' hidden data-extra' : ''}><span class="fx-rt${q.type === 'long' ? ' fx-md' : ''}">${q.type === 'long' ? toHtml(String(w)) : esc(w)}</span></div>`).join('');
  const all = q.words.length > SHOWN ? `<button type="button" class="fx-row fx-showall" data-act="showall"><span class="fx-rt">Show all ${q.words.length}</span></button>` : '';
  return `${rows}${all}${q.more ? `<p class="fx-row"><span class="fx-q">And ${q.more} more in the CSV.</span></p>` : ''}`;
}

/** the one quiet line: the state, the close time, the days left */
export function stateLine(form, now) {
  const left = form.state === 'open' ? daysLeft(form.closesAt, now) : null;
  if (form.state === 'open') return `Live, ${form.closesAt ? `closes ${when(form.closesAt, now)}` : 'no close time'}${left != null ? `, ${left === 1 ? '1 day' : `${left} days`} left` : ''}`;
  if (form.state === 'closed') return `Closed${form.closesAt ? ` ${when(form.closesAt, now)}` : ''}`;
  return form.state === 'notYet' ? 'Not open yet' : 'Not live';
}

export function renderResults(r, { now }) {
  const { form, summary } = r;
  const qs = summary.questions.map((q) => `<section aria-labelledby="rq-${esc(q.id)}"><p class="fx-label">Question ${q.n}, ${esc((TYPES[q.type] || q.type).toLowerCase())}</p><div class="fx-group"><div class="fx-row fx-rqh"><h2 id="rq-${esc(q.id)}">${esc(q.label)}</h2></div>${q.kind === 'choice' ? choice(q) : words(q)}</div></section>`).join('');
  const scope = r.role === 'resultsGroup' ? '<p class="fx-q">Answers from the groups you lead.</p>' : '';
  return `<main class="fx-main"><div class="fx-col">
<h1 class="vh">${esc(form.title)}</h1>
<header class="fx-rhead"><p class="fx-bignum">${summary.total}</p><p class="fx-biglbl">${summary.total === 1 ? 'answer in' : 'answers in'}</p><p class="fx-q fx-stateline">${esc(stateLine(form, now))}</p>${scope}<div data-csv-err></div></header>
${summary.total ? qs : '<div class="fx-empty"><h2 class="fx-emptyh">No answers yet</h2><p>Share the form and the answers appear here as they come in.</p></div>'}
</div></main>`;
}

// ---------- the Responses grid (mockups/m10-forms, approved): one compact row per answer, Airtable dense ----------
// columns come from the form's questions: choices as Tonal pills, short words as text, long answers only in the peek.
const SHORT_TYPES = new Set(['short', 'email', 'link']);
export function responseColumns(questions, { now } = {}) {
  const cols = [{ key: 'name', label: 'Name', icon: 'person', cell: (r) => `<span class="fx-who">${faceHtml(r, { size: 20 })}<span>${esc(r.name)}</span></span>` }];
  for (const q of questions || []) {
    if (q.type === 'long') continue;
    const label = q.label.length > 28 ? `${q.label.slice(0, 27).trimEnd()}...` : q.label;
    if (q.type === 'single' || q.type === 'select') cols.push({ key: q.id, label, icon: 'status', value: (r) => r.answers[q.id], cell: (r) => (r.answers[q.id] ? pillHtml(r.answers[q.id], GREY) : '') });
    else if (q.type === 'multi') cols.push({ key: q.id, label, icon: 'status', value: (r) => (r.answers[q.id] || []).join(', '), cell: (r) => (r.answers[q.id] || []).map((v) => pillHtml(v, GREY)).join(' ') });
    else if (q.type === 'checkbox') cols.push({ key: q.id, label, icon: 'status', value: (r) => (r.answers[q.id] ? 1 : 0), cell: (r) => (r.answers[q.id] ? 'Yes' : 'No') });
    else if (SHORT_TYPES.has(q.type)) cols.push({ key: q.id, label, icon: 'text', value: (r) => r.answers[q.id], cell: (r) => esc(r.answers[q.id] || '') });
  }
  cols.push({ key: 'sentAt', label: 'Sent', icon: 'date', type: 'date', value: (r) => r.sentAt, cell: (r) => esc(when(r.sentAt, now)) });
  return cols;
}

/** the view switch above the body: Responses or Summary. The row height lives in the More menu (declutter, 25 Nov) */
export function bodyTabs({ view }) {
  const tabs = `<nav class="fx-seg fx-vseg" aria-label="Show"><a href="#" data-show="rows"${view === 'rows' ? ' aria-current="page"' : ''}>Responses</a><a href="#" data-show="summary"${view === 'summary' ? ' aria-current="page"' : ''}>Summary</a></nav>`;
  return `<div class="fx-vbar">${tabs}</div>`;
}

export function renderRows(rows, questions, { now, sort = null, density = 'short', active = null }) {
  if (rows == null) return `<p class="fx-later fx-q">${esc(LATER.responses)}</p>`;
  const d = Object.hasOwn(DENSITIES, density) ? density : 'short';
  return `<div class="fx-gridbox" data-table>${tableHtml({ columns: responseColumns(questions, { now }), rows, rowKey: (r) => r.id, sort, density: d, frozen: true, label: 'Responses', active, summary: [{ key: 'name', kind: 'count' }], empty: 'No answers yet.' })}</div>`;
}

/** the side peek of one answer: every question and its answer, long answers in reading type */
export function peekHtml(r, questions, { now }) {
  if (!r) return '';
  const qa = (questions || []).map((q) => {
    const v = r.answers[q.id];
    const shown = v == null || v === '' || (Array.isArray(v) && !v.length)
      ? '<span class="fx-q">No answer</span>'
      : Array.isArray(v) ? v.map((x) => pillHtml(x, GREY)).join(' ')
      : q.type === 'checkbox' ? (v ? 'Yes' : 'No')
      : q.type === 'single' || q.type === 'select' ? pillHtml(v, GREY)
      : q.type === 'long' ? `<div class="fx-ans">${toHtml(String(v))}</div>`
      : `<span class="fx-ans">${esc(v)}</span>`;
    return `<div class="fx-pq"><p class="fx-pql">${esc(q.label)}</p><div class="fx-pqa">${shown}</div></div>`;
  }).join('');
  return `<div class="fx-peek"><header class="fx-phead">${faceHtml(r, { size: 40 })}<div><h2 class="fx-pname">${esc(r.name)}</h2><p class="fx-q">${esc([r.city, `sent ${when(r.sentAt, now)}`].filter(Boolean).join(', '))}</p></div></header>${qa}</div>`;
}

// ---------- the phone (under 760 px, mockups/m27-phone-declutter/forms.html, approved 25 Nov 2026) ----------
// The form name is the large title with its state as one quiet line, then one segmented control: Summary and People.
// Summary draws each question as bars with counts, the most common answer first; short words as one line; long answers
// as rows. People is a list: face, name, the answer as the quiet line, the time at the end; a tap opens that person's
// answers in a sheet. Download CSV, Automations and Close the form sit in More (the toolbar's one button on a phone).
// forms.results.css shows this only on a phone; the desktop drawing is untouched.

/** the toolbar's phone button: More (forms.results.css shows it only under 760 px) */
export const phoneMore = () => `<button type="button" class="fx-ib fx-pmore" data-act="pmore" aria-label="More" aria-haspopup="menu">${icon('more')}</button>`;

/** the end of a People row: "7:02 pm" today, "Sun 23 Nov" before */
export function shortWhen(ms, now, zone) {
  if (ms == null) return '';
  const o = zone ? { timeZone: zone } : {};
  const day = (t) => new Intl.DateTimeFormat('en-IN', { year: 'numeric', month: 'numeric', day: 'numeric', ...o }).format(new Date(t));
  if (day(ms) === day(now)) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, ...o }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return `${p.hour}:${p.minute} ${String(p.dayPeriod || '').toLowerCase()}`.trim();
  }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', ...o }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** the one answer a People row shows: the first choice question, else the first short answer */
export function rowAnswer(row, questions) {
  for (const types of [['single', 'select'], ['short']]) {
    for (const q of questions || []) {
      if (!types.includes(q.type)) continue;
      const v = row?.answers?.[q.id];
      if (v != null && v !== '') return String(v);
    }
  }
  return '';
}

function phoneQuestion(q) {
  const head = (n) => `<p class="fx-psh"><span>${esc(q.label)}</span>${n ? `<span>${esc(plural(n, 'answer'))}</span>` : ''}</p>`;
  if (q.kind === 'choice') {
    const sum = q.options.reduce((a, o) => a + o.count, 0);
    if (!sum) return `${head(0)}<p class="fx-pnone">No answers to this one yet.</p>`;
    // a bar is the share of the people who answered (for more than one choice, of the people, not of the ticks)
    const of = q.type === 'multi' ? Math.max(q.answered || 0, ...q.options.map((o) => o.count)) : sum;
    const bars = [...q.options].sort((a, b) => b.count - a.count).map((o) => `<div class="fx-pbar"><span>${esc(o.label)}</span><b aria-label="${o.count} of ${of}">${o.count}</b><i aria-hidden="true"><i class="fx-pfill" data-w="${Math.round((o.count / of) * 100)}"></i></i></div>`).join('');
    return `${head(q.type === 'multi' ? q.answered : sum)}<div class="fx-pbars">${bars}</div>`;
  }
  if (!q.words.length) return `${head(0)}<p class="fx-pnone">No answers to this one yet.</p>`;
  if (q.type !== 'long') return `${head(q.answered)}<p class="fx-pwords">${esc(q.words.join(', '))}${q.more ? `<span>, and ${q.more} more in the CSV</span>` : ''}</p>`;
  const rows = q.words.map((w, i) => `<li${i >= SHOWN ? ' hidden data-extra' : ''}><div class="fx-md">${toHtml(String(w))}</div></li>`).join('');
  const all = q.words.length > SHOWN ? `<li><button type="button" class="fx-pall" data-act="showall">Show all ${q.words.length}</button></li>` : '';
  return `${head(q.answered)}<ul class="fx-pls fx-plong" data-showall-box>${rows}${all}</ul>${q.more ? `<p class="fx-pnone">And ${q.more} more in the CSV.</p>` : ''}`;
}

function phonePeople(rows, questions, now) {
  if (rows == null) return `<p class="fx-pnone">${esc(LATER.responses)}</p>`;
  if (!rows.length) return '<p class="fx-pnone">No answers yet.</p>';
  return `<ul class="fx-pls fx-ppeople">${rows.map((r) => `<li><button type="button" class="fx-pr" data-person="${esc(r.id)}">${faceHtml(r, { size: 40 })}<span class="fx-ptx"><b>${esc(r.name)}</b>${rowAnswer(r, questions) ? `<span>${esc(rowAnswer(r, questions))}</span>` : ''}</span><span class="fx-pe">${esc(shortWhen(r.sentAt, now))}</span></button></li>`).join('')}</ul>`;
}

/** the phone's quiet line: "Live, closes Fri 4 Dec" (the day only; the desktop line keeps the time and the days left) */
export function phoneState(form, now) {
  if (form.state !== 'open' || !form.closesAt) return stateLine(form, now);
  return `Live, closes ${when(form.closesAt, now).replace(/, [^,]*$/, '')}`;
}

/** the whole phone page. view: 'summary' or 'people' */
export function phoneResults(r, rows, { now, view = 'summary' }) {
  const { form, summary } = r;
  const n = rows ? rows.length : summary.total;
  const seg = `<div class="fx-pseg" role="group" aria-label="Show"><button type="button" data-pv="summary" aria-pressed="${view !== 'people'}">Summary</button><button type="button" data-pv="people" aria-pressed="${view === 'people'}">People<span>${n}</span></button></div>`;
  const scope = r.role === 'resultsGroup' ? '<p class="fx-pq">Answers from the groups you lead.</p>' : '';
  const body = !summary.total
    ? '<p class="fx-pnone">No answers yet. Share the form and the answers appear here as they come in.</p>'
    : view === 'people' ? phonePeople(rows, summary.questions, now) : summary.questions.map(phoneQuestion).join('');
  return `<div class="fx-ph fx-rph"><h1 class="fx-plt">${esc(form.title || 'Answers')}</h1><p class="fx-pq">${esc(phoneState(form, now))}</p>${scope}${summary.total ? seg : ''}<div data-csv-err></div>${body}</div>`;
}

/** the More sheet's items (ui/ctx.js openMenu is a sheet on a phone) */
export function phoneMoreItems(r) {
  const items = [{ key: 'csv', label: 'Download CSV', disabled: !r.summary.total }, { key: 'auto', label: 'Automations' }];
  if (r.role === 'edit' && r.form.state === 'open') items.push('-', { key: 'close', label: 'Close the form' });
  return items;
}
