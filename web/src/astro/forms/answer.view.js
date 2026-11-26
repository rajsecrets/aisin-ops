// AISIN Forms, answering: the markup, pure (docs/build/ADMIN-V3-FORMS-PLAN.md, F8 to F10). The form's name is the toolbar's
// title (set by the client), so no screen here draws it twice.
//
// WIREFRAME
//   DESKTOP: a 560 column on the grey ground: the purpose and the close time as two quiet lines, then one white group per
//     question (the question, its quiet help, the options as rows with a round or square mark, or one white field), the error
//     as one line under its group, the form's own line, then the quiet "stays on this device" line with Send, the one crimson
//     button.
//   PHONE (760 and under): one question per screen, a thin progress bar at the top, the question, and Back and Next (Send on
//     the last) docked at the foot with the safe area.
//   SENT: one calm group: a tick that draws once, "Thank you.", the form's thank you line, Done.
//   STATES: not yet open, closed, answered, sign in needed, members only, missing, error: a title, one quiet line, one button
//     where there is a next step.
// Every answer is text from a person: escaped on every render.

import { countMdWords, richHtml } from '../ui/richtext.js';
import { LINK_PLACEHOLDER } from '../ui/link.js';
import { selectHtml } from '../ui/select.js';
import { ERRORS, esc, when } from './ui.js';

const isChoice = (q) => q.type === 'single' || q.type === 'multi';
const TICK = '<svg class="fx-tick" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle class="fx-tick-ring" cx="32" cy="32" r="28"/><path class="fx-tick-mark" d="M20 33l8 8 16-17"/></svg>';

export function field(q, value, err) {
  const id = `a-${esc(q.id)}`;
  const describe = [q.help ? `${id}-h` : '', err ? `${id}-e` : ''].filter(Boolean).join(' ');
  const aria = `${describe ? ` aria-describedby="${describe}"` : ''}${err ? ' aria-invalid="true"' : ''}`;
  let control = '';
  if (isChoice(q)) {
    const multi = q.type === 'multi';
    const on = (o) => (multi ? Array.isArray(value) && value.includes(o) : value === o);
    control = `<div class="fx-choices" role="${multi ? 'group' : 'radiogroup'}" aria-labelledby="${id}-l"${aria}>${q.options.map((o, i) => `<button type="button" class="fx-row fx-choice" role="${multi ? 'checkbox' : 'radio'}" aria-checked="${on(o)}" data-q="${esc(q.id)}" data-o="${i}"${!multi ? ` tabindex="${on(o) || (!value && i === 0) ? 0 : -1}"` : ''}><span class="fx-mark${multi ? ' is-sq' : ''}${on(o) ? ' on' : ''}" aria-hidden="true"></span><span class="fx-rt">${esc(o)}</span></button>`).join('')}</div>`;
  } else if (q.type === 'checkbox') {
    control = `<div class="fx-choices"><button type="button" class="fx-row fx-choice" role="checkbox" aria-checked="${value === true}" aria-labelledby="${id}-l" data-q="${esc(q.id)}" data-tick="1"${aria}><span class="fx-mark is-sq${value === true ? ' on' : ''}" aria-hidden="true"></span><span class="fx-rt">Yes</span></button></div>`;
  } else if (q.type === 'select') {
    control = `<div class="fx-fieldbox">${selectHtml({ id: `a-${q.id}`, cls: 'fx-in fx-field fx-pick', labelledBy: `a-${q.id}-l`, describedBy: [q.help ? `a-${q.id}-h` : '', err ? `a-${q.id}-e` : ''].filter(Boolean).join(' '), invalid: !!err, required: !!q.required, value: typeof value === 'string' ? value : '', placeholder: 'Choose one', options: q.options.map((o) => [o, o]), data: { q: q.id } })}</div>`;
  } else if (q.type === 'long') {
    // owner rule 8 (24 Nov 2026): every long answer can be formatted (bullets, bold, links); kept as safe Markdown
    const words = countMdWords(value || '');
    control = `<div class="fx-fieldbox fx-rtbox" data-rtq="${esc(q.id)}">${richHtml({ id: `a-${q.id}`, name: q.id, label: q.label, labelledBy: `${id}-l`, value: typeof value === 'string' ? value : '', describedBy: describe, required: !!q.required, placeholder: 'Write as much or as little as you like.' })}${q.maxWords ? `<p class="fx-q fx-count" data-count="${esc(q.id)}" aria-live="polite">${words} of ${esc(q.maxWords)} words</p>` : ''}</div>`;
  } else {
    const t = q.type === 'email' ? 'email' : 'text'; // links are text: people type aisafetyindia.org without https://
    const max = q.maxChars || { short: 300, email: 254, link: 300 }[q.type];
    const auto = q.type === 'email' ? ' autocomplete="email"' : ' autocomplete="off"';
    control = `<div class="fx-fieldbox"><input class="fx-in fx-field" id="${id}" type="${t}" data-q="${esc(q.id)}" maxlength="${esc(Number.isInteger(max) ? max : 300)}"${q.type === 'link' ? ` placeholder="${esc(LINK_PLACEHOLDER)}" inputmode="url" autocapitalize="off" spellcheck="false"` : ''}${auto} value="${esc(value || '')}"${aria}></div>`;
  }
  const opt = q.required ? '' : '<span class="fx-opt">Optional</span>';
  const label = isChoice(q) || q.type === 'checkbox' || q.type === 'long' ? `<h2 id="${id}-l">${esc(q.label)}${opt}</h2>` : `<h2><label for="${id}" id="${id}-l">${esc(q.label)}</label>${opt}</h2>`;
  return `<div class="fx-group${err ? ' is-invalid' : ''}"><div class="fx-qhead">${label}${q.help ? `<p class="fx-q" id="${id}-h">${esc(q.help)}</p>` : ''}</div>${control}</div>${err ? `<p class="fx-err" id="${id}-e">${esc(ERRORS[err] || err)}</p>` : ''}`;
}

const hp = '<div class="fx-hp" aria-hidden="true"><label>Leave this empty <input name="website" data-hp tabindex="-1" autocomplete="off"></label></div>';
// a quiet way out when answers were kept on this device (a shared phone or a library computer)
const forget = '<button type="button" class="fx-forget" data-act="forget">Remove my answers from this device</button>';
const banner = (b) => (b ? `<div class="fx-banner${b.bad ? ' is-bad' : ''}" role="${b.bad ? 'alert' : 'status'}"><span>${esc(b.text)}</span>${b.retry ? '<button type="button" class="fx-btn is-plain" data-act="send">Try again</button>' : ''}</div>` : '');

/** s: { form, version, answers, errors, step, phone, banner, sending, now } */
export function renderOpen(s) {
  const { form, version, answers, errors = {}, phone, sending, now } = s;
  const qs = version.questions;
  const ban = banner(s.banner);
  const title = `<h1 class="fx-atitle">${esc(form.title)}</h1>`; // visible (U64)
  if (phone) {
    const i = Math.min(s.step || 0, qs.length - 1);
    const q = qs[i];
    const last = i === qs.length - 1;
    return `<main class="fx-main fx-answer is-phone"><div class="fx-acol">${title}
<div class="fx-prog" role="progressbar" aria-valuemin="1" aria-valuemax="${qs.length}" aria-valuenow="${i + 1}" aria-label="Question ${i + 1} of ${qs.length}" data-w="${Math.round(((i + 1) / qs.length) * 100)}"><i></i></div>
${ban}
<form class="fx-qv" data-form="answer" novalidate aria-live="polite">${field(q, answers[q.id], errors[q.id])}${hp}</form>
${last && form.notice ? `<p class="fx-q fx-notice">${esc(form.notice)}</p>` : ''}
<div class="fx-dock"><button type="button" class="fx-btn${i === 0 ? ' is-hidden' : ''}" data-act="back"${i === 0 ? ' tabindex="-1" aria-hidden="true"' : ''}>Back</button><button type="button" class="fx-btn is-main${sending ? ' is-loading' : ''}" data-act="${last ? 'send' : 'next'}">${last ? 'Send' : 'Next'}</button></div>${s.kept ? forget : ''}
</div></main>`;
  }
  let lastSec = null;
  const body = qs.map((q) => {
    const sec = version.sections.length > 1 && q.section !== lastSec ? version.sections.find((x) => x.id === q.section) : null;
    lastSec = q.section;
    return `${sec ? `<p class="fx-label">${esc(sec.title)}</p>` : ''}<div class="fx-qv" data-qv="${esc(q.id)}">${field(q, answers[q.id], errors[q.id])}</div>`;
  }).join('');
  return `<main class="fx-main fx-answer"><div class="fx-acol">${title}
<header class="fx-ahead">${form.purpose ? `<p>${esc(form.purpose)}</p>` : ''}${form.closesAt ? `<p class="fx-q">Closes ${esc(when(form.closesAt, now))}</p>` : ''}</header>
<form data-form="answer" novalidate>${body}${hp}</form>
${form.notice ? `<p class="fx-q fx-notice">${esc(form.notice)}</p>` : ''}${ban}
<div class="fx-afoot"><span class="fx-q">Your answers stay on this device until they are sent.</span><button type="button" class="fx-btn is-main${sending ? ' is-loading' : ''}" data-act="send">Send</button></div>${s.kept ? forget : ''}
</div></main>`;
}

export function renderThanks(s, { home }) {
  const { form } = s;
  return `<main class="fx-main fx-answer"><div class="fx-acol is-center"><div class="fx-empty is-center fx-thanks">${TICK}<h1 tabindex="-1" data-focus>Thank you.</h1><p>${esc(form.thanks || 'Your answers are in.')}</p><a class="fx-btn is-main" href="${esc(home)}">Done</a></div></div></main>`;
}

const STATES = {
  notYet: (f, now) => ['Not open yet', f.opensAt ? `This form opens ${when(f.opensAt, now)}.` : 'This form is not open yet.'],
  closed: (f, now) => ['This form has closed', f.closesAt ? `It closed ${when(f.closesAt, now)}. Thank you for coming by.` : 'It is not taking answers now.'],
  answered: () => ['You have answered', 'This form takes one answer each, and yours is in.'],
  signIn: () => ['Sign in to answer', 'This form is for people with an AI Safety India account.'],
  verify: () => ['Confirm your email', 'Open the email we sent you, then come back to this link.'],
  notMember: () => ['For one cohort only', 'This form is for the members of one cohort. If that is you, sign in with the email you applied with.'],
  missing: () => ['This form does not exist', 'Check the link with the person who sent it.'],
  error: () => ['Something went wrong', 'Check your connection and try again.'],
};
export function renderState(kind, form = {}, { now, signInHref, kept, home } = {}) {
  const [title, line] = (STATES[kind] || STATES.error)(form, now);
  const site = `<a class="fx-btn is-main" href="${esc(home || '/')}">Go to the site</a>`;
  const act = kind === 'signIn' || kind === 'notMember' ? `<a class="fx-btn is-main" href="${esc(signInHref)}">Sign in</a>` : kind === 'error' ? '<button type="button" class="fx-btn is-main" data-act="reload">Try again</button>' : kind === 'closed' || kind === 'missing' ? site : '';
  return `<main class="fx-main fx-answer"><div class="fx-acol is-center"><div class="fx-empty is-center"><h1 tabindex="-1" data-focus>${esc(title)}</h1><p>${esc(line)}${kept ? ' Your answers are still on this device.' : ''}</p>${act}${kept ? forget : ''}</div></div></main>`;
}
export const renderLoading = () => '<main class="fx-main fx-answer"><div class="fx-acol"><div class="fx-skel" aria-busy="true"><i></i><i></i><i></i></div></div></main>';
