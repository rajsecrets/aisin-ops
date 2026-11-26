// The new Admin (v3), Library: the drawing. Pure: no DOM, no clock, no fetch. Every value goes through esc()
// (src/static/esc.js, passed in with useEscape). The plan: docs/build/LIBRARY-PLAN.md; the design: mockups/m21c-library
// (round 5, the Apple loop): one session as a guided chapter, one promise and one readiness ring, the readings as a shelf
// of covers that open a focused sheet, the questions one at a time, and the facilitator's Class view on the same page.
//
// The data the view reads (the source's load(), see library.client.js and library.mock.js):
//   { track: { id, name, credit, source, units: [{ n, title, promise, href, sections, ideas, readings, questions }] },
//     now: <session number>, when: 'words' | '', facilitator: { uid, name } | null,
//     group: { name, people: [{ uid, name }] } | null, me: uid | null, known: boolean,
//     progress: { <uid>: { read: [readingId], answered: [questionId], hard: [readingId] } } }
// known is false when nothing stores read marks and answers yet: then no one's readiness is drawn (never a zero), and
// the Class view says so in one plain line.
// Course colours come from the website (AGENT-GUIDE rule 12): Technical wine #5A1A2A, Governance teal #123B3D, by the
// Tonal rule (light tints of the one colour for covers, the colour itself for the ring and ticks). Never blue or violet.

import { faceHtml, stackHtml } from './parts/face.js';
import { richHtml } from '../ui/richtext.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/library.view.js: call useEscape(esc) first');
};

export const TONES = Object.freeze({
  tech: { ink: '#5A1A2A', tints: ['#F5E8EB', '#EFE7E2', '#F2E3E7', '#ECE6E1', '#F5EEEE'], inks: ['#5A1A2A', '#5B4234', '#6B2435', '#4E4038', '#5A1A2A'] },
  gov: { ink: '#123B3D', tints: ['#E4EFEF', '#E9ECE8', '#E0ECEC', '#E8EBE6', '#EEF3F2'], inks: ['#123B3D', '#3A4A40', '#1C4A4C', '#41483F', '#123B3D'] },
});
export const toneOf = (trackId) => TONES[trackId === 'gov' ? 'gov' : 'tech'];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const okUrl = (u) => (/^https:\/\/[\w.-]+(?:\/[\w\-./%?=&#]*)?$/i.test(String(u || '')) ? String(u) : '');
const short = (t, n = 64) => (String(t).length > n ? `${String(t).slice(0, n - 1).trimEnd()}...` : String(t));
// a cover shows the main title only: the part before a subtitle (after ": " or "? "), so it ends on a whole word
const coverTitle = (t) => { const m = String(t).match(/^(.{12,}?[?:])\s/); return m ? m[1].replace(/:$/, '') : String(t); };

/** The view model: what the page shows for the chosen unit and view. st: { view, unit, q, read, answers, hard, sent }. */
export function build(data, st = {}) {
  if (!data || !data.track || !Array.isArray(data.track.units) || !data.track.units.length) return { state: 'empty' };
  const units = data.track.units;
  const now = units.some((u) => u.n === data.now) ? data.now : units[0].n;
  const n = units.some((u) => u.n === st.unit) ? st.unit : now;
  const unit = units.find((u) => u.n === n);
  const readings = (unit.readings || []).map((r) => ({ ...r, href: okUrl(r.href), done: !!st.read?.has(r.id), hard: !!st.hard?.has(r.id) }));
  const required = readings.filter((r) => !r.optional);
  const questions = unit.questions || [];
  const answered = (q) => {
    const a = st.answers?.[q.id];
    return q.kind === 'check' ? Number.isInteger(a) : typeof a === 'string' && a.trim().length > 0;
  };
  const total = required.length + questions.length;
  const done = required.filter((r) => r.done).length + questions.filter(answered).length;
  const mins = required.filter((r) => !r.done).reduce((s, r) => s + (Number(r.minutes) || 0), 0);
  const known = !!data.known;
  const people = data.group?.people || [];
  const others = people.filter((p) => p.uid !== data.me);
  const ready = (uid) => {
    const p = data.progress?.[uid] || {};
    return required.every((r) => (p.read || []).includes(r.id)) && questions.every((q) => (p.answered || []).includes(q.id));
  };
  const rows = people.map((p) => {
    const pr = data.progress?.[p.uid] || {};
    const mine = p.uid === data.me;
    return {
      uid: p.uid,
      name: p.name,
      me: mine,
      read: required.map((r) => (mine ? r.done : (pr.read || []).includes(r.id))),
      answered: questions.length > 0 && questions.every((q) => (mine ? answered(q) : (pr.answered || []).includes(q.id))),
    };
  });
  const hardCount = (r) => people.filter((p) => (p.uid === data.me ? r.hard : (data.progress?.[p.uid]?.hard || []).includes(r.id))).length;
  const hardest = known && readings.length ? readings.map((r) => ({ r, c: hardCount(r) })).sort((a, b) => b.c - a.c)[0] : null;
  const q = Math.min(Math.max(0, Number(st.q) || 0), Math.max(0, questions.length - 1));
  return {
    state: 'page',
    view: st.view === 'class' ? 'class' : 'me',
    track: { id: data.track.id, name: data.track.name, credit: data.track.credit || '', source: okUrl(data.track.source) },
    tone: toneOf(data.track.id),
    units: units.map((u) => ({ n: u.n, title: u.title })),
    count: units.length,
    now,
    unit: { n: unit.n, title: unit.title, promise: unit.promise || '', href: okUrl(unit.href), sections: unit.sections || [], ideas: unit.ideas || {} },
    isNow: n === now,
    when: n === now ? String(data.when || '') : '',
    facilitator: data.facilitator || null,
    readings,
    required,
    questions,
    q,
    answers: st.answers || {},
    answeredIds: questions.filter(answered).map((x) => x.id),
    ring: { done, total, mins },
    known,
    mock: !!data.mock,
    group: data.group ? { name: data.group.name, people } : null,
    readyOthers: known ? others.filter((p) => ready(p.uid)) : [],
    others,
    rows: known ? rows : [],
    hardest: hardest && hardest.c > 0 ? { id: hardest.r.id, title: hardest.r.title, count: hardest.c, of: people.length } : null,
    sent: !!st.sent,
  };
}

// ---------- the parts ----------

/** The readiness ring: steps done out of all, drawn in the track's colour. */
export function ringHtml(done, total, ink) {
  need();
  const R = 30;
  const C = 2 * Math.PI * R;
  const f = total ? Math.min(1, done / total) : 0;
  return `<svg class="lb-ring" viewBox="0 0 72 72" aria-hidden="true" focusable="false"><circle cx="36" cy="36" r="${R}" class="lb-ring-bg"/><circle cx="36" cy="36" r="${R}" class="lb-ring-on" stroke="${esc(ink)}" stroke-dasharray="${(f * C).toFixed(2)} ${C.toFixed(2)}" transform="rotate(-90 36 36)"/></svg>`;
}

const tick = (on, ink) =>
  on
    ? `<svg class="lb-tk" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3.5 8.5l3 3 6-7" stroke="${esc(ink)}"/></svg>`
    : '<svg class="lb-tk lb-tk-no" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="2.5"/></svg>';

function coverHtml(r, i, vm) {
  const tint = vm.tone.tints[i % vm.tone.tints.length];
  const ink = vm.tone.inks[i % vm.tone.inks.length];
  const state = r.done ? ', read' : '';
  return `<li class="lb-it"><button type="button" class="lb-cv${r.done ? ' lb-done' : ''}" data-open="${esc(r.id)}" data-ctx="reading" style="--t:${esc(tint)};--i:${esc(ink)}" aria-label="${esc(`${r.title}, ${r.author}, ${r.minutes} min${r.optional ? ', extra' : ''}${state}`)}"><span class="lb-ct" title="${esc(r.title)}">${esc(short(coverTitle(r.title)))}</span><span class="lb-ca" title="${esc(r.author)}">${esc(r.author)}</span>${r.done ? `<span class="lb-check" aria-hidden="true">${tick(true, '#fff')}</span>` : ''}</button><span class="lb-min">${esc(`${r.minutes} min${r.optional ? ', extra' : ''}`)}</span></li>`;
}

/** The readiness block beside the title: the ring, the time left, and the group's faces. */
export function readyHtml(vm) {
  need();
  const { done, total, mins } = vm.ring;
  if (!total) return '';
  const left = done >= total ? 'Ready for class' : mins ? `${mins} min to go` : 'Answers to go';
  const group = vm.known && vm.group && vm.others.length ? `<span class="lb-grp">${stackHtml(vm.readyOthers, { size: 20, max: 5 })}<span>${esc(`${vm.readyOthers.length} of ${vm.others.length} in your group ready`)}</span></span>` : '';
  return `<div class="lb-ready">${ringHtml(done, total, vm.tone.ink)}<div><b>${esc(left)}</b><span>${esc(`${done} of ${total} done`)}</span>${group}</div></div>`;
}

/** The one question on screen: a rich text answer, or a short check with instant feedback. */
export function questionHtml(vm) {
  need();
  const qs = vm.questions;
  if (!qs.length) return '';
  const q = qs[vm.q];
  const r = vm.readings.find((x) => x.id === q.builds);
  const a = vm.answers[q.id];
  let body;
  if (q.kind === 'check') {
    const picked = Number.isInteger(a) ? a : -1;
    const opts = (q.options || []).map((o, i) => `<label class="lb-opt${picked === i ? (i === q.right ? ' lb-right' : ' lb-wrong') : ''}"><input type="radio" name="lb-${esc(q.id)}" value="${i}" data-check="${esc(q.id)}"${picked === i ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('');
    const say = picked < 0 ? '' : picked === q.right ? 'Right. A test shows what a model can do, not what it will choose.' : 'Not quite. Read the case again: can is not the same as will.';
    body = `<fieldset class="lb-opts"><legend class="vh">${esc(q.text)}</legend>${opts}</fieldset><p class="lb-say" role="status">${esc(say)}</p>`;
  } else {
    body = richHtml({ id: `lb-a-${q.id}`, name: q.id, labelledBy: 'lb-qt', value: typeof a === 'string' ? a : '', placeholder: q.kind === 'bring' ? 'Your question for the group' : 'Write your answer' });
  }
  const dots = qs.map((x, i) => `<button type="button" class="lb-dot${i === vm.q ? ' on' : ''}${vm.answeredIds.includes(x.id) ? ' done' : ''}" data-qi="${i}" aria-label="${esc(`Question ${i + 1}${vm.answeredIds.includes(x.id) ? ', answered' : ''}`)}"${i === vm.q ? ' aria-current="step"' : ''}></button>`).join('');
  const last = vm.q === qs.length - 1;
  return `<div class="lb-qcard" data-ctx="question"${r ? ` data-builds="${esc(r.id)}"` : ''}><p class="lb-qk"><span>${esc(`Question ${vm.q + 1} of ${qs.length}`)}</span>${r ? `<span>Builds on <button type="button" class="lb-ref" data-open="${esc(r.id)}" data-ctx="reading">${esc(short(r.title, 48))}</button></span>` : ''}</p><p class="lb-qt" id="lb-qt">${esc(q.text)}</p>${body}<div class="lb-qnav"><span class="lb-dots">${dots}</span><button type="button" class="lb-btn lb-main lb-next" data-qnext>${last ? 'Done' : 'Next'}</button></div></div>`;
}

function creditHtml(vm) {
  if (!vm.track.credit) return '';
  const link = vm.track.source ? ` <a href="${esc(vm.track.source)}" target="_blank" rel="noopener noreferrer">BlueDot Impact</a>` : '';
  return `<p class="lb-credit">${esc(vm.track.credit)}${link}</p>`;
}

function mineHtml(vm) {
  const u = vm.unit;
  const kick = `Class ${u.n} of ${vm.count}, ${vm.track.name} track`;
  const when = [vm.when, vm.facilitator ? `with ${vm.facilitator.name}` : ''].filter(Boolean).join(', ');
  const shelf = vm.readings.length
    ? `<ul class="lb-shelf pt-fade-x">${vm.readings.map((r, i) => coverHtml(r, i, vm)).join('')}</ul>`
    : `<p class="lb-none">${esc(`The reading list for this session: ${u.sections.join('; ')}.`)}${u.href ? ` <a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">Open it on BlueDot</a>` : ''}</p>`;
  const before = vm.questions.length ? `<h2 class="lb-h2">${esc(vm.isNow && vm.when ? 'Before class' : 'Questions')}</h2>${questionHtml(vm)}` : '';
  const note = vm.known ? '' : '<p class="lb-note">Read marks and answers stay on this page for now. Nothing is saved yet.</p>';
  return `<header class="lb-hero"><div class="lb-lead"><p class="lb-kick">${esc(kick)}</p><h1 class="lb-h1" tabindex="-1">${esc(u.title)}</h1>${u.promise ? `<p class="lb-promise">${esc(u.promise)}</p>` : ''}${when ? `<p class="lb-when">${esc(when)}</p>` : ''}</div>${readyHtml(vm)}</header>
<h2 class="lb-h2">Read</h2>${shelf}${before}${note}${creditHtml(vm)}`;
}

function classHtml(vm) {
  const u = vm.unit;
  const kick = `Class ${u.n}${vm.group ? `, ${vm.group.name}` : ''}`;
  if (!vm.known || !vm.rows.length) {
    return `<header class="lb-hero"><div class="lb-lead"><p class="lb-kick">${esc(kick)}</p><h1 class="lb-h1" tabindex="-1">Who is ready</h1></div></header><p class="lb-none">Who has read and answered shows here once read marks and answers are stored. Nothing is stored yet.</p>`;
  }
  const heads = vm.required.map((r, i) => `<th scope="col" title="${esc(r.title)}">${esc(`Reading ${i + 1}`)}</th>`).join('');
  const rows = vm.rows
    .map((p) => `<tr data-person="${esc(p.uid)}" data-ctx="person" tabindex="0"><th scope="row"><span class="lb-who">${faceHtml({ uid: p.uid, name: p.name }, { size: 24 })}<span>${esc(p.name)}</span></span><span class="lb-pq" aria-hidden="true">${esc(`Read ${p.read.filter(Boolean).length} of ${p.read.length}${p.answered ? ', answered' : ', not answered yet'}`)}</span></th>${p.read.map((on, i) => `<td>${tick(on, vm.tone.ink)}<span class="vh">${esc(on ? `read ${vm.required[i].title}` : 'not yet')}</span></td>`).join('')}<td>${tick(p.answered, vm.tone.ink)}<span class="vh">${p.answered ? 'answered' : 'not yet'}</span></td></tr>`)
    .join('');
  const hard = vm.hardest ? `<p class="lb-hard">${esc(`Found hard by ${vm.hardest.count} of ${vm.hardest.of}:`)} <button type="button" class="lb-ref" data-open="${esc(vm.hardest.id)}" data-ctx="reading">${esc(vm.hardest.title)}<span class="lb-stop">.</span></button> Start the class there.</p>` : '';
  const send = vm.questions.length ? `<button type="button" class="lb-btn lb-main lb-send" id="lb-send"${vm.sent ? ' disabled' : ''}>${vm.sent ? 'Sent to the class doc' : 'Send answers to the class doc'}</button>` : '';
  return `<header class="lb-hero lb-hero-class"><div class="lb-lead"><p class="lb-kick">${esc(kick)}</p><h1 class="lb-h1" tabindex="-1">Who is ready</h1></div>${send}</header>
<div class="lb-tw"><table class="lb-table"><thead><tr><th scope="col">Person</th>${heads}<th scope="col">Answered</th></tr></thead><tbody>${rows}</tbody></table></div>${hard}`;
}

/** The whole page for the chosen view. */
export function renderPage(vm) {
  need();
  if (!vm || vm.state !== 'page') return renderMessage('No Library for this cohort yet.');
  return `<div class="ax-inner lb" data-view="${vm.view}" style="--lb-ink:${esc(vm.tone.ink)}">${vm.view === 'class' ? classHtml(vm) : mineHtml(vm)}</div>`;
}

/** The focused sheet for one reading: why it matters, the idea it feeds, the original, and the read mark. */
export function sheetHtml(vm, id) {
  need();
  const r = vm?.readings?.find((x) => x.id === id);
  if (!r) return '';
  const idea = vm.unit.ideas?.[r.idea];
  const open = r.href ? `<a class="lb-btn lb-ghost" href="${esc(r.href)}" target="_blank" rel="noopener noreferrer">Open reading</a>` : '';
  return `<div class="lb-sh" role="dialog" aria-modal="true" aria-labelledby="lb-sh-t"><button type="button" class="lb-x" data-close aria-label="Close">${'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>'}</button><p class="lb-kick">${esc(`${r.author}, ${r.minutes} min${r.optional ? ', extra' : ''}`)}</p><h2 id="lb-sh-t">${esc(r.title)}</h2><p class="lb-sk">Why read this</p><p class="lb-why">${esc(r.why || '')}</p>${idea ? `<p class="lb-idea">${esc(`It feeds the idea: ${idea}`)}</p>` : ''}<div class="lb-sa">${open}<button type="button" class="lb-btn lb-main" data-tick="${esc(r.id)}">${r.done ? 'Mark as not read' : 'Mark as read'}</button></div></div>`;
}

/** One person's answers for this session, in a sheet (the facilitator's view). answers: { questionId: text or choice }. */
export function answersSheetHtml(vm, person, answers = {}) {
  need();
  if (!person) return '';
  const rows = vm.questions
    .map((q) => {
      const a = answers?.[q.id];
      const text = q.kind === 'check' ? (Number.isInteger(a) ? q.options?.[a] || '' : '') : typeof a === 'string' ? a : '';
      return `<li><p class="lb-sk">${esc(q.text)}</p><p class="lb-why">${esc(text || (vm.rows.find((r) => r.uid === person.uid)?.answered ? 'Answered. The text is kept in the class doc.' : 'Not answered yet'))}</p></li>`;
    })
    .join('');
  return `<div class="lb-sh" role="dialog" aria-modal="true" aria-labelledby="lb-sh-t"><button type="button" class="lb-x" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg></button><p class="lb-kick">${esc(`Class ${vm.unit.n}, ${vm.unit.title}`)}</p><h2 id="lb-sh-t" class="lb-sh-who">${faceHtml({ uid: person.uid, name: person.name }, { size: 32 })}<span>${esc(person.name)}</span></h2><ul class="lb-ans">${rows}</ul></div>`;
}

/** The toolbar: the two views, and the session picker. */
export function barHtml(vm) {
  need();
  if (!vm || vm.state !== 'page') return '';
  const seg = ['me', 'class'].map((v) => `<button type="button" class="lb-sg${vm.view === v ? ' on' : ''}" data-view="${v}" role="tab" aria-selected="${vm.view === v}">${v === 'me' ? 'Participant' : 'Facilitator'}</button>`).join('');
  return `<span class="lb-seg" role="tablist" aria-label="Whose view">${seg}</span><button type="button" class="lb-pick" id="lb-pick" data-menu="unit" aria-haspopup="menu" aria-label="${esc(`Class ${vm.unit.n} of ${vm.count}, choose a class`)}"><span class="lb-sw">Class </span>${esc(vm.unit.n)}<span>${esc(` of ${vm.count}`)}</span><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 10l5 5 5-5"/></svg></button>`;
}

/** The session picker's rows (a ui/ctx.js menu). */
export const unitItems = (vm) => vm.units.map((u) => ({ key: String(u.n), label: `${u.n}. ${u.title}${u.n === vm.now ? ', this week' : ''}` }));

/** Right click on a reading. */
export function readingItems(vm, id) {
  const r = vm?.readings?.find((x) => x.id === id);
  if (!r) return [];
  return [{ key: 'open', label: 'Why read this' }, ...(r.href ? [{ key: 'orig', label: 'Open reading' }] : []), '-', { key: 'tick', label: r.done ? 'Mark as not read' : 'Mark as read' }, { key: 'hard', label: r.hard ? 'Not hard after all' : 'This was hard' }];
}

/** Right click on the question card: copy it, open the reading it builds on, go to the next one. */
export function questionItems(vm) {
  const q = vm?.questions?.[vm.q];
  if (!q) return [];
  const builds = vm.readings.some((x) => x.id === q.builds);
  const last = vm.q === vm.questions.length - 1;
  return [{ key: 'qcopy', label: 'Copy the question' }, ...(builds ? [{ key: 'qread', label: 'Why read the reading it builds on' }] : []), ...(last ? [] : ['-', { key: 'qnext', label: 'Next question' }])];
}

/** Right click on a person in the Class view. */
export function personItems(vm, uid) {
  const p = vm?.rows?.find((x) => x.uid === uid);
  if (!p) return [];
  const ready = p.read.every(Boolean) && p.answered;
  return ready ? [{ key: 'answers', label: 'See their answers' }] : [{ key: 'answers', label: 'See their answers' }, { key: 'remind', label: 'Ask Maithili to send a reminder' }];
}

export function renderMessage(text, { busy = false } = {}) {
  need();
  return `<div class="ax-inner lb"${busy ? ' aria-busy="true"' : ''}><h1 class="vh" tabindex="-1">Library</h1><p class="ax-group ax-empty" role="status">${esc(text)}</p></div>`;
}
export const renderLoading = () => renderMessage('Loading', { busy: true });
export const renderError = () => renderMessage('The Library could not load. Try again in a minute.');
export { plural };
