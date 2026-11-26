// AISIN Forms builder: the model and the markup, pure (mockups/aisin-suite/v3/mix/screens/forms-builder.html).
// Built on the admin's form code (admin-v2/forms.view.js): the eight types, answer ids q1 to q60 that are never handed
// out twice (nextQ), tidyQ and moveQ. The server checks the draft again on publish (functions/src/forms/logic.js).
//
// WIREFRAME (docs/build/ADMIN-V3-FORMS-PLAN.md, F2 to F6)
//   toolbar: the form name (title) | Questions and Answers (n) | Publish, or Copy link when nothing changed | More
//   a 720 column: the form title and its line as plain fields, one quiet line (Live or Draft, the close time; opens Settings),
//     per part a quiet label (editable), then one group per question: the question, "Type, Required", its answer rows
//     (options editable, round for one, square for many, a chevron for a pop-up list), Add option
//     [Add question] [Add part]
//   the settings of the selected question: a column of 300 beside the list when the main area is 1040 wide or more,
//     otherwise a sheet. Settings and the two confirms are dialogs.
// The server checks the draft again on publish (functions/src/forms/logic.js).

import { HAS_OPTS, TYPES, moveQ, nextQ, tidyQ } from '../admin-v2/forms.view.js';
import { LATER, esc, icon, when, whenWords } from './ui.js';
import { pillHtml } from '../ui/pill.js';
import { richHtml } from '../ui/richtext.js';
import { OPS, cleanRules } from './showwhen.js';

export { TYPES, HAS_OPTS };

// ---------- the model ----------
const tidy = (q) => ({ id: q.id, section: q.section, type: q.type, label: q.label, help: q.help || '', options: HAS_OPTS(q.type) ? [...(q.options || [])] : [], required: q.required !== false, maxWords: q.maxWords ?? null, maxChars: q.maxChars ?? null });
export function draftFrom(form, version) {
  if (version) return { title: form.title || '', purpose: form.purpose || '', sections: version.sections.map((s) => ({ id: s.id, title: s.title || '' })), questions: version.questions.map(tidy) };
  return { title: form.title || 'Untitled form', purpose: form.purpose || '', sections: [{ id: 's1', title: 'Questions' }], questions: [{ id: 'q1', section: 's1', type: 'short', label: 'Untitled question', help: '', options: [], required: true, maxWords: null, maxChars: null }] };
}
const core = (d) => JSON.stringify({ t: d.title, p: d.purpose, s: d.sections, q: d.questions.map(tidy) });
export const isDirty = (draft, pub) => !pub || core(draft) !== core(pub);
/** ids ever published, so a deleted question's id is never handed out again */
export const knownIds = (form) => ({ questions: Object.keys(form?.idTypes || {}).map((id) => ({ id })) });

export function addQuestion(d, form, afterId) {
  const id = nextQ(d, knownIds(form));
  if (!id) return null;
  const after = d.questions.findIndex((q) => q.id === afterId);
  const section = after >= 0 ? d.questions[after].section : d.sections[d.sections.length - 1].id;
  const q = { id, section, type: 'short', label: '', help: '', options: [], required: true, maxWords: null, maxChars: null };
  if (after >= 0) d.questions.splice(after + 1, 0, q);
  else d.questions.push(q);
  return id;
}
export function addSection(d, form) {
  if (d.sections.length >= 12) return null;
  let n = d.sections.length + 1;
  while (d.sections.some((s) => s.id === `s${n}`)) n++;
  d.sections.push({ id: `s${n}`, title: `Part ${d.sections.length + 1}` });
  return addQuestion(d, form);
}
export function setType(d, id, type) {
  const q = d.questions.find((x) => x.id === id);
  if (!q || !TYPES[type]) return;
  q.type = type;
  if (HAS_OPTS(type) && !q.options.length) q.options = ['Option 1', 'Option 2'];
  Object.assign(q, tidyQ(q), { label: q.label });
}
export function duplicate(d, form, id) {
  const src = d.questions.find((x) => x.id === id);
  const nid = nextQ(d, knownIds(form));
  if (!src || !nid) return null;
  d.questions.splice(d.questions.indexOf(src) + 1, 0, { ...src, options: [...src.options], id: nid });
  return nid;
}
export function remove(d, id) {
  const i = d.questions.findIndex((x) => x.id === id);
  if (i < 0 || d.questions.length === 1) return null;
  d.questions.splice(i, 1);
  // a part with no questions left goes too, unless it is the last one
  const used = new Set(d.questions.map((q) => q.section));
  d.sections = d.sections.filter((s) => used.has(s.id));
  return d.questions[Math.min(i, d.questions.length - 1)].id;
}
export const move = (d, id, dir) => moveQ(d, id, dir);

// ---------- the markup ----------
export const kindLine = (q) => [TYPES[q.type], q.required ? 'Required' : 'Optional', q.type === 'long' && q.maxWords ? `up to ${q.maxWords} words` : '', ['short', 'link'].includes(q.type) && q.maxChars ? `up to ${q.maxChars} characters` : ''].filter(Boolean).join(', ');

/** the one quiet line under the form's own fields: Live or Draft, and the close time. It opens Settings. */
export const closeLine = (form, now) => {
  const live = Number.isInteger(form.liveVersion);
  return `${live ? 'Live' : 'Draft'}, ${form.closesAt ? `closes ${when(form.closesAt, now)}` : 'no close time'}`;
};

/** the toolbar's tools: the view switch, the one filled button, More (its menu is drawn each time it opens: moreHtml) */
export function builderTools({ formId, form, dirty, mockQ = '', savedWord = '' }) {
  const count = form.answerCount || 0;
  const live = Number.isInteger(form.liveVersion);
  const main = dirty || !live ? '<button type="button" class="fx-btn is-main" data-act="publish">Publish</button>' : '<button type="button" class="fx-btn is-main" data-act="share">Copy link</button>';
  return `<span class="fx-saved fx-q" aria-live="polite">${esc(savedWord)}</span>
<nav class="fx-seg" aria-label="View"><a href="#" aria-current="page">Questions</a><a href="results?f=${encodeURIComponent(formId)}${esc(mockQ)}">Answers<b>${count}</b></a><a href="automations?f=${encodeURIComponent(formId)}${esc(mockQ)}">Automations</a></nav>
${main}
<div class="fx-more"><button type="button" class="fx-ib" data-act="more" aria-label="More" aria-expanded="false" aria-controls="more-menu">${icon('more')}</button><div class="fx-menu" id="more-menu" hidden></div></div>`;
}

/** the More menu: three items at most. Drawn again every time it opens, so Discard is there as soon as the draft changes. */
// on a phone the toolbar has no room for the Questions, Answers and Automations switch (U27, 25 Nov 2026): it is not
// drawn there and Answers and Automations are the first two items here (forms.build.css shows them only on a phone)
export function moreHtml({ formId, form, dirty, mockQ = '' }) {
  const live = Number.isInteger(form.liveVersion);
  const n = form.answerCount || 0;
  return `<a class="fx-mi fx-mi-ph" href="results?f=${encodeURIComponent(formId)}${esc(mockQ)}"><span>Answers, ${n}</span>${icon('chev')}</a>
<a class="fx-mi fx-mi-ph" href="automations?f=${encodeURIComponent(formId)}${esc(mockQ)}"><span>Automations</span>${icon('chev')}</a>
<button type="button" class="fx-mi" data-act="settings"><span>Settings</span>${icon('gear')}</button>
${live ? `<a class="fx-mi" href="answer?f=${encodeURIComponent(formId)}${esc(mockQ)}" target="_blank" rel="noopener"><span>Open the live form</span>${icon('eye')}</a>` : ''}
${live && dirty ? `<button type="button" class="fx-mi" data-act="discard"><span>Discard changes</span>${icon('close')}</button>` : ''}`;
}

// ---------- logic: "Show this question when ..." (mockups/m10-forms, Airtable's way). Full width rows, never cut. ----------
// the fixed operators and the cleaning live in showwhen.js, shared with the answer page
export { OPS, cleanRules };
/** rules: { [questionId]: { join: 'all' | 'any', rules: [{ q, op, value }] } }, or null when the server has none yet */
export function logicHtml(q, rules, questions) {
  if (rules === undefined) return '';
  if (rules === null) return `<p class="fx-label">Show when</p><p class="fx-note">${esc(LATER.rules)}</p>`;
  const set = rules[q.id] || { join: 'all', rules: [] };
  const earlier = questions.slice(0, questions.findIndex((x) => x.id === q.id)).filter((x) => x.type !== 'long');
  const seg = `<div class="fx-seg fx-jseg" role="radiogroup" aria-label="Show this question">${[['always', 'Always'], ['all', 'All match'], ['any', 'Any match']].map(([k, l]) => `<a href="#" role="radio" data-act="rjoin" data-join="${k}" aria-checked="${(set.rules.length ? set.join : 'always') === k}"${(set.rules.length ? set.join : 'always') === k ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</div>`;
  const rows = set.rules.map((r, i) => {
    const src = questions.find((x) => x.id === r.q);
    const val = src && HAS_OPTS(src.type)
      ? `<button type="button" class="fx-menubtn fx-valbtn" data-act="rval" data-r="${i}" aria-haspopup="menu" aria-label="Answer">${r.value ? pillHtml(r.value) : '<span class="fx-q">Pick an answer</span>'}${icon('down')}</button>`
      : `<input class="fx-in fx-rin" data-rval="${i}" value="${esc(r.value || '')}" maxlength="200" aria-label="Answer" placeholder="An answer">`;
    return `<div class="fx-rule"><div class="fx-rtop"><span class="fx-q">When</span><button type="button" class="fx-ib is-plain" data-act="rdel" data-r="${i}" aria-label="Remove this rule">${icon('close')}</button></div>
<button type="button" class="fx-menubtn fx-qbtn" data-act="rq" data-r="${i}" aria-haspopup="menu"><span>${esc(src ? src.label : 'Pick a question')}</span>${icon('down')}</button>
<div class="fx-rbot"><button type="button" class="fx-menubtn fx-opbtn" data-act="rop" data-r="${i}" aria-haspopup="menu"><span>${esc(OPS[r.op] || 'is')}</span>${icon('down')}</button>${val}</div></div>`;
  }).join('');
  const add = earlier.length ? `<button type="button" class="fx-row fx-addrule" data-act="radd">${icon('plus')}<span class="fx-rt">Rule</span></button>` : '<p class="fx-note">Rules can use the questions above this one.</p>';
  return `<p class="fx-label">Show when</p><div class="fx-group fx-logic"><div class="fx-row">${seg}</div>${rows}${add}</div>`;
}

const MARK = { single: '', multi: ' is-sq', select: ' is-chev' };
function preview(q) {
  if (HAS_OPTS(q.type)) {
    const rows = q.options.map((o, i) => `<div class="fx-row"><span class="fx-mark${MARK[q.type] || ''}" aria-hidden="true"></span><input class="fx-in" data-q="${esc(q.id)}" data-opt="${i}" value="${esc(o)}" maxlength="200" aria-label="Option ${i + 1}"><button type="button" class="fx-ib is-plain" data-act="delopt" data-q="${esc(q.id)}" data-opt="${i}" aria-label="Remove option ${i + 1}">${icon('close')}</button></div>`).join('');
    return `${rows}<button type="button" class="fx-row fx-addopt" data-act="addopt" data-q="${esc(q.id)}">${icon('plus')}<span class="fx-rt">Add option</span></button>`;
  }
  if (q.type === 'long') return `<div class="fx-row fx-rtpreview" inert>${richHtml({ id: `pv-${q.id}`, label: q.label || 'Long answer', placeholder: 'Answers are written here, with bullets, bold and links if people like.' })}</div>`;
  if (q.type === 'checkbox') return '<div class="fx-row"><span class="fx-mark is-sq" aria-hidden="true"></span><span class="fx-q">Ticked or not</span></div>';
  const hint = { short: 'A short answer', email: 'name@example.com', link: 'aisafetyindia.org or a full link' }[q.type];
  return `<div class="fx-row"><span class="fx-q">${esc(hint)}</span></div>`;
}

function card(q, sel, n, logic = false) {
  return `<article class="fx-group fx-qgroup${sel ? ' is-sel' : ''}" data-card="${esc(q.id)}" data-ctx="question" aria-label="Question ${n}"><div class="fx-row fx-qrow"><div class="fx-rt">
<textarea class="fx-in fx-qlabel" rows="1" data-f="label" data-q="${esc(q.id)}" maxlength="300" aria-label="Question ${n}" placeholder="Write the question">${esc(q.label)}</textarea>
<span class="fx-q fx-kind">${esc(kindLine(q))}${logic ? '<span class="fx-logicmark">, shown when a rule matches</span>' : ''}</span></div></div>${preview(q)}</article>`;
}

/** the settings of the selected question. A dialog (a column when the main area is wide enough), so only the inside is drawn. */
export function inspectorInner(q, { published, n, rules = undefined, questions = [] }) {
  if (!q) return '';
  const lim = q.type === 'long' ? 'maxWords' : ['short', 'link'].includes(q.type) ? 'maxChars' : '';
  const limRow = lim ? `<label class="fx-row"><span class="fx-lbl">${lim === 'maxWords' ? 'Most words' : 'Most characters'}</span><input class="fx-in fx-num" type="number" inputmode="numeric" min="1" max="${lim === 'maxWords' ? 2000 : q.type === 'long' ? 5000 : 300}" data-i="${lim}" value="${esc(q[lim] ?? '')}" placeholder="No limit"></label>` : '';
  return `<div class="fx-dbar fx-ibar"><b id="ih">Question ${n}</b><button type="button" class="fx-ib fx-iclose" data-act="closeinsp" aria-label="Close">${icon('close')}</button></div>
<div class="fx-dbody">
<div class="fx-group">
<div class="fx-row"><span class="fx-lbl" id="type-l">Type</span><button type="button" class="fx-menubtn" data-act="typemenu" aria-haspopup="menu" aria-labelledby="type-l type-v"><span id="type-v">${esc(TYPES[q.type] || q.type)}</span>${icon('down')}</button></div>
<div class="fx-row"><span class="fx-lbl" id="req-l">Required</span><label class="fx-switch"><input type="checkbox" data-i="required" aria-labelledby="req-l"${q.required ? ' checked' : ''}><i></i></label></div>
${limRow}
</div>
<p class="fx-label">Help under the question</p>
<div class="fx-group"><div class="fx-row"><textarea class="fx-in fx-help" data-i="help" maxlength="400" aria-label="Help under the question" placeholder="Optional">${esc(q.help)}</textarea></div></div>
${logicHtml(q, rules, questions)}
${published ? '<p class="fx-note">A deleted question leaves the form when you publish. Answers already given keep it.</p>' : ''}
</div>`;
}

/** the page body. The settings dialog (id insp) is drawn here with its inside; the client refills it with inspectorInner. */
export function renderBuilder(s) {
  const { form, draft, selected, problems = [], now, rules } = s;
  let n = 0;
  const parts = draft.sections.map((sec) => {
    const qs = draft.questions.filter((q) => q.section === sec.id);
    return `<div class="fx-sec"><input class="fx-in" data-sec="${esc(sec.id)}" value="${esc(sec.title)}" maxlength="120" aria-label="Part title"></div>${qs.map((q) => card(q, q.id === selected, ++n, !!rules?.[q.id]?.rules?.length)).join('')}`;
  }).join('');
  const selQ = draft.questions.find((q) => q.id === selected);
  const selN = draft.questions.indexOf(selQ) + 1;
  return `<main class="fx-main fx-build">
<section class="fx-form" aria-label="The form">
<h1 class="vh" tabindex="-1">${esc(`Edit ${draft.title || 'the form'}`)}</h1>
${problems.length ? `<div class="fx-problems" role="alert"><p class="fx-err">Fix these first, then publish:</p><ul class="fx-group">${problems.map((p) => `<li class="fx-row">${esc(p)}</li>`).join('')}</ul></div>` : ''}
<header class="fx-fhead">
<input class="fx-in fx-ttl" data-f="title" value="${esc(draft.title)}" maxlength="120" aria-label="Form title">
<textarea class="fx-in fx-purpose" data-f="purpose" rows="1" maxlength="600" aria-label="The line under the title" placeholder="One line on what this form is for">${esc(draft.purpose)}</textarea>
<button type="button" class="fx-closes fx-q" data-act="settings">${esc(closeLine(form, now))}</button>
</header>
${parts}
<div class="fx-add"><button type="button" class="fx-btn" data-act="addq">${icon('plus')}Add question</button><button type="button" class="fx-btn" data-act="addsec">Add part</button></div>
${draft.questions.length >= 50 ? `<p class="fx-note">${draft.questions.length} of 60 questions.</p>` : ''}
</section>
<dialog class="fx-dialog fx-insp" id="insp" aria-labelledby="ih">${inspectorInner(selQ, { published: !!(form.idTypes && selQ && form.idTypes[selQ.id]), n: selN, rules, questions: draft.questions })}</dialog>
</main>`;
}

// a date and time in Settings: the kit calendar (ui/calendar.js) opens from this button; the hidden input keeps the same
// "YYYY-MM-DDTHH:MM" value the browser field used, so saving is unchanged
const whenRow = (name, label, v) => `<div class="fx-row"><span class="fx-lbl" id="${name}-l">${label}</span><button type="button" class="fx-in fx-when fx-whenbtn" data-act="pickwhen" data-name="${name}" aria-labelledby="${name}-l ${name}-v" aria-haspopup="dialog"><span id="${name}-v">${esc(whenWords(v))}</span></button><input type="hidden" name="${name}" value="${esc(v)}"></div>`;
const WHO_WORDS = { cohort: 'Cohort members', signedIn: 'Anyone signed in', open: 'Anyone with the link' };
export function renderSettings(form, { localInput }) {
  const locked = (form.answerCount || 0) > 0;
  const who = form.who || 'signedIn';
  const whoRows = Object.entries(WHO_WORDS).filter(([k]) => k !== 'cohort' || form.cohortId).map(([k, l]) => `<label class="fx-row"><input type="radio" name="who" value="${k}" class="vh"${who === k ? ' checked' : ''}${locked ? ' disabled' : ''}><span class="fx-mark${who === k ? ' on' : ''}" aria-hidden="true"></span><span class="fx-rt">${esc(l)}</span></label>`).join('');
  return `<form class="fx-sform" method="dialog" data-form="settings" aria-labelledby="st-h">
<div class="fx-dbar"><button type="button" class="fx-btn is-plain" data-act="cancel">Cancel</button><b id="st-h">Settings</b><button type="submit" class="fx-btn is-main" data-act="savesettings">Save</button></div>
<div class="fx-dbody">
<p class="fx-label">Who can answer</p>
<fieldset class="fx-group fx-who"><legend class="vh">Who can answer</legend>${whoRows}</fieldset>
${locked ? '<p class="fx-note">Fixed now that answers are in.</p>' : ''}
<div class="fx-group fx-gap"><div class="fx-row"><span class="fx-lbl" id="one-l">One answer each<small>${who === 'open' ? 'Needs people to sign in, so it is off for an open form.' : 'By account.'}</small></span><label class="fx-switch"><input type="checkbox" name="oneEach" aria-labelledby="one-l"${form.oneEach ? ' checked' : ''}${locked || who === 'open' ? ' disabled' : ''}><i></i></label></div></div>
<p class="fx-label">Times</p>
<div class="fx-group">
${whenRow('opensAt', 'Opens', localInput(form.opensAt))}
${whenRow('closesAt', 'Closes', localInput(form.closesAt))}
</div>
<p class="fx-label">Words</p>
<div class="fx-group">
<label class="fx-row fx-col2"><span class="fx-q">Line above Send</span><textarea class="fx-in" name="notice" rows="2" maxlength="300">${esc(form.notice || '')}</textarea></label>
<label class="fx-row fx-col2"><span class="fx-q">Thank you line</span><textarea class="fx-in" name="thanks" rows="2" maxlength="600">${esc(form.thanks || '')}</textarea></label>
</div>
<p class="fx-err" data-err role="alert" hidden></p>
</div></form>`;
}

/** an alert: the title is the situation, Cancel at the left, one verb at the right. main: the verb is the filled button. */
export function renderConfirm(title, lead, ok, main = true) {
  return `<div class="fx-alert" role="alertdialog" aria-labelledby="al-h"><h2 id="al-h">${esc(title)}</h2><p>${esc(lead)}</p>
<div class="fx-dbar"><button type="button" class="fx-btn is-plain" data-act="cancel">Cancel</button><button type="button" class="fx-btn${main ? ' is-main' : ''}" data-act="confirm">${esc(ok)}</button></div></div>`;
}
