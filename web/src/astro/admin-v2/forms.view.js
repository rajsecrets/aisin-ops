// Forms (2.11, the old admin's application form builder, admin-settings Cohort > Application form, plus a list of
// every form on the site). Pure: the model and the markup. Borrowed from src/astro/admin/admin-settings.body.html:
// the question types (TYPES), normForm, qMeta, the answer ids (CORE_IDS, q1 to q60, nextQ), the question sheet and
// the preview of a step; the site forms and what they ask come from inbox.view.js (FT, FQ).
//
// WIREFRAME (law 1: "See the forms, make new ones")
//   title Forms / "3 application forms · 8 site forms"
//   [New form] (the one filled button)
//   Application forms: one row per cohort form ("Cohort 2 application" / "Version 2 · 18 questions · 20 Oct", a Draft word)
//   Site forms: one row per form ("Career advising" / "8 questions · answers go to Inbox") -> a sheet of its questions
//   A cohort form opens its editor: Forms back, title, the state line; [Publish]; More: Preview, Discard changes
//     each step as a section, each question a row -> the question sheet (question, help, type, options, required,
//     most words or characters, fill in from, the answer id; Done) with Move up, Move down, Duplicate, Delete

import { FQ, FT, FTYPES } from './inbox.view.js';
import { dShort, esc, group, head, moreMenu, plural, row, section, sheet, word } from './inbox.kit.js';
import { selectHtml } from '../ui/select.js';

export const TYPES = { short: 'Short answer', long: 'Long answer', single: 'One choice', multi: 'Several choices', select: 'Dropdown', link: 'Link', email: 'Email', checkbox: 'Checkbox' };
export const HAS_OPTS = (t) => t === 'single' || t === 'multi' || t === 'select';
export const PREFILL = { '': 'Nothing', name: 'Their name, from the account', email: 'Their email, from the account', city: 'Their city, from the account' };
export const CORE_IDS = new Set(['applyingAs', 'trackInterest', 'name', 'email', 'role_affiliation', 'careerStage', 'linkedinUrl', 'location', 'backgroundMatch', 'priorWork', 'proudOf', 'whyNow', 'referralSource', 'nomineeName', 'nomineeEmail', 'partnerShareConsent', 'updatesConsent', 'ageConfirmed']);
export const ANSWER_ID = /^q([1-9]|[1-5][0-9]|60)$/;
const clampInt = (v) => (Number.isInteger(v) ? v : null);

/** the old admin's normForm: { version, publishedAt, sections: [{ id, title, description }], questions: [...] } */
export function normForm(raw) {
  const f = raw || {};
  let secs = Array.isArray(f.sections) ? f.sections : [];
  let qs = Array.isArray(f.questions) ? f.questions.slice() : [];
  secs = secs.map((s, i) => {
    const id = String(s.id || `section-${i + 1}`);
    if (Array.isArray(s.questions)) for (const q of s.questions) qs.push({ ...q, section: q.section || id });
    return { id, title: String(s.title || s.label || `Step ${i + 1}`), description: String(s.description || s.help || '') };
  });
  qs = qs.filter((q) => q?.id).map((q) => ({
    id: String(q.id), section: String(q.section || secs[0]?.id || 'main'), type: TYPES[q.type] ? q.type : 'short', label: String(q.label || q.id), help: String(q.help || ''),
    options: Array.isArray(q.options) ? q.options.map((o) => (typeof o === 'string' ? o : String(o.label || o.value || ''))) : [], required: q.required !== false,
    maxWords: clampInt(q.maxWords), maxChars: clampInt(q.maxChars), prefill: q.prefill || '',
  }));
  if (!secs.length) secs = [{ id: 'main', title: 'Application', description: '' }];
  for (const q of qs) if (!secs.some((s) => s.id === q.section)) q.section = secs[0].id;
  return { version: Number.isInteger(f.version) ? f.version : 0, publishedAt: f.publishedAt || null, sections: secs, questions: qs };
}
export const formCore = (f) => (f ? JSON.stringify({ s: f.sections, q: f.questions }) : '');
export const isDirty = (draft, pub) => !!draft && !!pub && formCore(draft) !== formCore(pub);
export const qMeta = (q) =>
  [TYPES[q.type], q.required ? 'Required' : 'Optional', q.maxWords ? `up to ${q.maxWords} words` : q.maxChars ? `up to ${q.maxChars} characters` : '', HAS_OPTS(q.type) ? plural(q.options.length, 'option') : '', q.prefill ? 'filled from the account' : ''].filter(Boolean).join(' · ');
/** the next free answer id, counting on from the highest in the draft or the published form (never one handed out before) */
export function nextQ(draft, pub) {
  const used = new Set([...draft.questions, ...(pub?.questions || [])].map((q) => q.id).filter((id) => ANSWER_ID.test(id)).map((id) => +id.slice(1)));
  const top = Math.max(0, ...used);
  if (top < 60) return `q${top + 1}`;
  for (let i = 1; i <= 60; i++) if (!used.has(i)) return `q${i}`;
  return null;
}
/** tidy a question from the sheet (the old admin's applyQ) */
export function tidyQ(q) {
  const o = { ...q, label: String(q.label || '').trim() || 'Untitled question' };
  o.options = HAS_OPTS(o.type) ? o.options.map((x) => String(x).trim()).filter(Boolean) : [];
  if (HAS_OPTS(o.type) && !o.options.length) o.options = ['Option 1'];
  if (o.type !== 'long') o.maxWords = null;
  if (!['short', 'link'].includes(o.type)) o.maxChars = null;
  if (!['short', 'email'].includes(o.type)) o.prefill = '';
  return o;
}
export function moveQ(form, id, d) {
  const qs = form.questions;
  const i = qs.findIndex((q) => q.id === id);
  const sec = qs[i].section;
  let j = i + d;
  while (j >= 0 && j < qs.length && qs[j].section !== sec) j += d;
  if (j < 0 || j >= qs.length) return false;
  [qs[i], qs[j]] = [qs[j], qs[i]];
  return true;
}
/** the published shape (the old liveApi.publishForm): empty values dropped */
export const publishShape = (f, version) => ({ version, sections: f.sections, questions: f.questions.map((q) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== null && v !== ''))) });

// ---------- the list ----------
export function renderList(vm) {
  const { forms, appsBy } = vm;
  const rows = forms.map((f) => {
    const pub = f.pub;
    const n = f.draft.questions.length;
    const line = pub.version ? `Version ${pub.version} · ${plural(n, 'question')}${pub.publishedAt ? ` · ${dShort(new Date(pub.publishedAt))}` : ''}` : `Not published · ${plural(n, 'question')}`;
    return row({ act: 'edit', id: f.id, title: `${f.name} application`, line, tag: f.dirty ? word('Draft', 'warn') : pub.version ? word('Live', 'ok') : word('Not live', 'plain') });
  });
  const site = FTYPES.map((t) => row({ act: 'site', id: t, title: FT[t].label, line: `${plural(FQ[t].about.length + FQ[t].ask.length, 'question')} · answers go to Inbox`, val: appsBy?.[t] ? `${appsBy[t]}` : '' }));
  return `<div class="cm-pg fm-pg">${head('fm-h', 'Forms', `${plural(forms.length, 'application form')} · ${plural(FTYPES.length, 'site form')}`)}
<div class="cm-acts"><button type="button" class="cm-btn fill" data-act="new">New form</button></div>
${section('Application forms', forms.length ? group(rows) : '<p class="cm-empty">No cohort yet. Make one in Cohorts, then its form here.</p>', 'Applicants see the published version. Changes stay a draft until you publish.')}
${section('Site forms', group(site), 'Built into the site pages. Their answers arrive in Inbox.')}</div>`;
}

// ---------- the editor ----------
export function renderEditor(f, vm) {
  const { draft, pub } = f;
  const dirty = isDirty(draft, pub);
  const lead = dirty ? `Draft: changes not published${pub.version ? `, live is version ${pub.version}` : ''}` : pub.version ? `Published, version ${pub.version}${pub.publishedAt ? ` · ${dShort(new Date(pub.publishedAt))}` : ''}` : 'Not published yet. Applicants see the built-in form.';
  const items = [{ act: 'preview', label: 'Preview the form' }, ...(dirty ? [{ act: 'discard', label: 'Discard changes' }] : [])];
  const secs = draft.sections
    .map((s, si) => {
      const qs = draft.questions.filter((q) => q.section === s.id);
      const isNew = (q) => pub.version && !pub.questions.some((p) => p.id === q.id);
      const rows = qs.map((q) => row({ act: 'q', id: q.id, title: q.label, line: qMeta(q), tag: isNew(q) ? word('New', 'info') : '' }));
      rows.push(row({ act: 'add', id: s.id, title: 'Add question', link: true }));
      return section(`Step ${si + 1}: ${s.title}`, group(rows), s.description);
    })
    .join('');
  const n = vm.apps || 0;
  return `<div class="cm-pg fm-pg"><button type="button" class="cm-btn plain kit-back" data-act="list">Forms</button>
${head('fm-h', `${f.name} application`, lead, moreMenu(items))}
<div class="cm-acts"><button type="button" class="cm-btn fill" data-act="publish"${dirty || !pub.version ? '' : ' disabled'}>Publish</button></div>
${n ? `<p class="cm-foot">${esc(plural(n, 'application'))} already in keep their answers under the old question ids.</p>` : ''}${secs}</div>`;
}

export function renderQuestion(q, vm) {
  const { isNew, published, sectionTitle } = vm;
  const lim = q.type === 'long' ? 'maxWords' : 'maxChars';
  const body = `<label class="cm-field" for="q-label"><span>Question</span><input id="q-label" data-qd="label" maxlength="300" value="${esc(q.label)}" data-autofocus></label>
<label class="cm-field" for="q-help"><span>Help text, optional</span><textarea id="q-help" data-qd="help" maxlength="400">${esc(q.help)}</textarea></label>
<label class="cm-field" for="q-type"><span>Type</span>${selectHtml({ id: 'q-type', value: q.type, options: Object.entries(TYPES), data: { qd: 'type' } })}</label>
${HAS_OPTS(q.type) ? `<label class="cm-field" for="q-opts"><span>Options, one a line</span><textarea id="q-opts" data-qd="options" maxlength="4000">${esc(q.options.join('\n'))}</textarea></label>` : ''}
<label class="kit-check"><input type="checkbox" id="q-req" data-qd="required"${q.required ? ' checked' : ''}> Required</label>
${['long', 'short', 'link'].includes(q.type) ? `<label class="cm-field" for="q-lim"><span>${q.type === 'long' ? 'Most words' : 'Most characters'}, optional</span><input id="q-lim" data-qd="${lim}" type="number" inputmode="numeric" min="1" max="${q.type === 'long' ? 2000 : 5000}" value="${q[lim] ?? ''}"></label>` : ''}
${['short', 'email'].includes(q.type) ? `<label class="cm-field" for="q-pre"><span>Fill in from</span>${selectHtml({ id: 'q-pre', value: q.prefill || '', options: Object.entries(PREFILL).filter(([k]) => q.type === 'short' || k === '' || k === 'email'), data: { qd: 'prefill' } })}</label>` : ''}
${group([row({ title: 'Answer id', line: `${q.id}. ${published ? 'Kept, so answers already given stay linked.' : 'Set for you; fixed once the form is published.'}` })])}
${isNew ? '' : section('', group([row({ act: 'up', title: 'Move up', chev: false }), row({ act: 'down', title: 'Move down', chev: false }), row({ act: 'dup', title: 'Duplicate', chev: false }), row({ act: 'del', title: 'Delete question', line: published ? 'It leaves the form when you publish' : 'Removed from the draft', chev: false })]))}`;
  return sheet({ title: isNew ? 'New question' : 'Edit question', lead: sectionTitle, body, primary: { act: 'done', label: 'Done' } });
}

export function pvQuestion(q) {
  const lab = `<span class="fm-pl">${esc(q.label)}${q.required ? '' : ' <span class="cm-small">Optional</span>'}</span>${q.help ? `<span class="cm-small">${esc(q.help)}</span>` : ''}`;
  if (q.type === 'checkbox') return `<div class="fm-pq"><label class="kit-check"><input type="checkbox" tabindex="-1" disabled> ${esc(q.label)}</label></div>`;
  if (q.type === 'single' || q.type === 'multi') return `<div class="fm-pq">${lab}${(q.options.length ? q.options : ['Option']).map((o) => `<label class="kit-check"><input type="${q.type === 'multi' ? 'checkbox' : 'radio'}" tabindex="-1" disabled> ${esc(o)}</label>`).join('')}</div>`;
  if (q.type === 'select') return `<div class="fm-pq">${lab}${selectHtml({ value: '', placeholder: 'Choose one', options: q.options.map((o) => [o, o]), disabled: true, label: q.label })}</div>`;
  if (q.type === 'long') return `<div class="fm-pq">${lab}<textarea tabindex="-1" disabled></textarea>${q.maxWords ? `<span class="cm-small">0 of ${q.maxWords} words</span>` : ''}</div>`;
  return `<div class="fm-pq">${lab}<input tabindex="-1" disabled type="${q.type === 'email' ? 'email' : 'text'}"></div>`;
}
export function renderPreview(f, step) {
  const s = f.draft.sections[step];
  const qs = f.draft.questions.filter((q) => q.section === s.id);
  const n = f.draft.sections.length;
  const body = `<div class="kit-step"><span class="cm-small" aria-live="polite">Step ${step + 1} of ${n}: ${esc(s.title)}</span><span><button type="button" class="cm-circ sm" data-act="pv-prev" aria-label="Previous step"${step === 0 ? ' disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><button type="button" class="cm-circ sm" data-act="pv-next" aria-label="Next step"${step >= n - 1 ? ' disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></span></div>
<div class="fm-pv" inert>${s.description ? `<p class="cm-small">${esc(s.description)}</p>` : ''}${qs.map(pvQuestion).join('') || '<p class="cm-small">No questions in this step yet.</p>'}</div>`;
  return sheet({ title: 'Preview', lead: 'How the step reads in the Apply form, from this draft.', body });
}
export function renderSite(type) {
  const T = FT[type];
  const Q = FQ[type];
  return sheet({
    title: T.label,
    lead: 'A form built into the site. Its questions change with the site, and its answers arrive in Inbox.',
    body: `${group([...Q.about, ...Q.ask].map(([l]) => row({ title: l })))}`,
    primary: { act: 'inbox', label: 'Open in Inbox' },
    secondary: { act: 'page', label: 'Open the form' },
  });
}
export function renderNew(vm) {
  const { cohorts, forms } = vm;
  const free = cohorts.filter((c) => !forms.some((f) => f.id === c.id && f.pub.version));
  if (!free.length) return sheet({ title: 'New form', lead: 'Every cohort has a published application form. Make a new cohort in Cohorts first, then its form here.', primary: { act: 'cohorts', label: 'Open Cohorts' } });
  const body = `<label class="cm-field" for="nf-co"><span>For</span>${selectHtml({ id: 'nf-co', value: free[0]?.id || '', options: free.map((c) => [c.id, `${c.name} application`]) })}</label>
<label class="cm-field" for="nf-from"><span>Start from</span>${selectHtml({ id: 'nf-from', value: '', options: [['', 'The built-in application form'], ...forms.filter((f) => f.pub.version).map((f) => [f.id, `A copy of ${f.name}`])] })}</label>`;
  return sheet({ title: 'New form', lead: 'An application form for a cohort. It stays a draft until you publish it.', body, primary: { act: 'make', label: 'Make the form' } });
}
export function renderPublish(f, n) {
  const next = (f.pub.version || 0) + 1;
  return sheet({ title: `Publish version ${next}?`, lead: `New applicants get this version at once.${n ? ` The ${plural(n, 'application')} already in keep their answers under the old question ids.` : ''} Each publish is kept in the log.`, primary: { act: 'confirm-publish', label: 'Publish' }, secondary: { act: 'cancel', label: 'Cancel' } });
}
export function renderConfirm(title, lead, ok) {
  return sheet({ title, lead, primary: { act: 'confirm', label: ok }, secondary: { act: 'cancel', label: 'Cancel' } });
}
