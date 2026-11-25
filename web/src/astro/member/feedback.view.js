// The weekly feedback form's markup (task T23). Pure: strings in, HTML out, every value through esc(). The approved
// design is mockups/cohort-admin/feedback-form.html (desktop two columns, phone one column with Send docked at the
// bottom, then the thank-you screen). feedback.client.js draws with these and wires the events.
//
//   page(v, ui)   the whole screen for the view v (feedbackView in firebase/functions/src/cohort/feedback.js) and the
//                 local ui state { values, private, privateOpen, errors, busy, result, queued, message, editing }
//   loading(), failed(message), signedOut(href)
//
// Every time is the one the server wrote in the person's zone (R14); nothing here formats a date.

import { esc } from '../../static/esc.js';

// Lucide icons (ISC licence, https://lucide.dev): lock, check
const svg = (paths, cls = 'fbk-ic') =>
  `<svg class="${cls}" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
const IC = {
  lock: svg('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>', 'fbk-tick-ic'),
};

export const TODAY_HREF = '/account';

// "{facilitator}" in a label becomes the first names, or "your facilitator"
export function labelOf(q, v, short = false) {
  const text = (short && q.short) || q.label;
  return text.replace('{facilitator}', v.facilitator || 'your facilitator');
}

const visitLine = (v) => (v.asVisitor ? ` · Visiting ${esc(v.group.name)}` : ` · ${esc(v.group.name)}`);

function privacyLine(v) {
  const d = v.digest || {};
  if (d.cadence === 'off') return 'Your facilitator never sees your name. The course team reads your answers.';
  const when = d.cadence === 'eachSession' ? 'after each class' : d.cadence === 'end' ? 'at the end of the course' : 'once a week';
  return `Your facilitator sees answers without names, ${when}, when ${esc(d.minAnswers || 4)} or more people have answered.`;
}

function presentLine(v) {
  return v.asVisitor
    ? `Sending this counts your visit to ${esc(v.group.name)} as Class ${esc(v.number)} for you.`
    : 'Sending this also marks you present.';
}

function top(v, until = true) {
  const track = v.track?.name ? ` · ${esc(v.track.name)}` : '';
  return `<header class="fbk-top">
  <a class="fbk-later" href="${TODAY_HREF}">Later</a>
  <span class="fbk-ctx">AI Safety India${track}</span>
  ${until ? `<span class="fbk-until">Open until ${esc(v.closesText)}</span>` : ''}
</header>`;
}

function scale(q, v, ui) {
  const val = ui.values[q.id];
  const err = ui.errors?.includes(q.id);
  const name = `q-${q.id}`;
  const dots = [];
  for (let i = 1; i <= 10; i++) {
    dots.push(
      `<label class="fbk-dot"><input type="radio" name="${name}" value="${i}"${val === i ? ' checked' : ''}${i === 1 && q.required ? ' required' : ''}><span>${i}</span></label>`,
    );
  }
  return `<fieldset class="fbk-blk${err ? ' is-error' : ''}" data-q="${esc(q.id)}"${err ? ` aria-describedby="${name}-err"` : ''}>
  <legend class="fbk-q"><span class="fbk-long">${esc(labelOf(q, v))}</span><span class="fbk-short">${esc(labelOf(q, v, true))}</span></legend>
  <div class="fbk-scale">${dots.join('')}</div>
  <div class="fbk-ends" aria-hidden="true"><span>${esc(q.low || '')}</span><span><span class="fbk-long">${esc(q.high || '')}</span><span class="fbk-short">${esc(q.highShort || q.high || '')}</span></span></div>
  ${err ? `<p class="fbk-err" id="${name}-err">Pick a number from 1 to 10.</p>` : ''}
</fieldset>`;
}

function choice(q, v, ui) {
  const val = ui.values[q.id];
  const opts = q.options
    .map((o, i) => `<label class="fbk-chip"><input type="radio" name="q-${esc(q.id)}" value="${esc(o)}" data-i="${i}"${val === o ? ' checked' : ''}><span>${esc(o)}</span></label>`)
    .join('');
  return `<fieldset class="fbk-blk" data-q="${esc(q.id)}">
  <legend class="fbk-q">${esc(labelOf(q, v))} <i>optional</i></legend>
  <div class="fbk-chips">${opts}</div>
</fieldset>`;
}

function text(q, v, ui) {
  const id = `q-${q.id}`;
  const help = q.help ? `<p class="fbk-help" id="${id}-help">${esc(q.help)}</p>` : '';
  return `<div class="fbk-blk" data-q="${esc(q.id)}">
  <label class="fbk-q" for="${id}"><span class="fbk-long">${esc(labelOf(q, v))}</span><span class="fbk-short">${esc(labelOf(q, v, true))}</span> <i>optional</i></label>
  ${help}
  <textarea class="fbk-ta" id="${id}" name="${id}" rows="3" maxlength="2000" placeholder="${esc(q.placeholder || 'Write here')}"${q.help ? ` aria-describedby="${id}-help"` : ''}>${esc(ui.values[q.id] || '')}</textarea>
</div>`;
}

function privateBlock(ui) {
  if (!ui.privateOpen) {
    return `<p class="fbk-private">${IC.lock}<span>Something serious? <button type="button" class="fbk-link" data-act="private" aria-expanded="false" aria-controls="q-private">Tell the team privately</button>. Only the team reads it.</span></p>`;
  }
  return `<div class="fbk-blk fbk-private-open">
  <label class="fbk-q" for="q-private">${IC.lock} Tell the team privately <i>optional</i></label>
  <p class="fbk-help" id="q-private-help">Only the course team reads this. Never your facilitator, never the weekly summary.</p>
  <textarea class="fbk-ta" id="q-private" name="q-private" rows="4" maxlength="4000" aria-describedby="q-private-help">${esc(ui.private || '')}</textarea>
</div>`;
}

const sendLabel = (ui) => (ui.busy ? 'Sending' : ui.editing ? 'Save changes' : 'Send');

// Is the session's start on the same date as the server's now, in the person's zone? (the server sends both texts)
// The two scales are the page ("two taps are enough"); the optional boxes fold behind "Say more" (declutter review),
// and stay open once opened or when one already holds an answer.
export const moreOpen = (texts, ui) => !texts.length || !!ui.more || texts.some((q) => String(ui.values?.[q.id] || '').trim() !== '');
const sayMore = (texts) => `<p class="fbk-more-row"><button type="button" class="fbk-more" data-act="more" aria-expanded="false">Say more</button><span>${esc(texts.length)} optional ${texts.length === 1 ? 'question' : 'questions'}</span></p>`;

const sameDay = (v) => typeof v.todayText === 'string' && v.startsText?.startsWith(`${v.todayText},`);

export function form(v, ui) {
  const qs = v.form.questions;
  const colA = qs.filter((q) => q.kind !== 'text');
  const colB = qs.filter((q) => q.kind === 'text');
  const draw = (q) => (q.kind === 'scale' ? scale(q, v, ui) : q.kind === 'choice' ? choice(q, v, ui) : text(q, v, ui));
  const title = v.title ? `${esc(v.title)}, ` : '';
  const with_ = v.facilitator ? `, with ${esc(v.facilitator)}` : '';
  const heading = v.headline || (sameDay(v) || v.todayText === undefined ? "How was today's class?" : 'How was the class?');
  const msg = ui.message ? `<p class="fbk-msg" role="alert">${esc(ui.message)}</p>` : '';
  return `${top(v)}
<form class="fbk-page" novalidate>
  <div class="fbk-col">
    <div class="fbk-intro">
      <p class="fbk-k">Class ${esc(v.number)} feedback${visitLine(v)}</p>
      <h1 class="fbk-h">${esc(heading)}</h1>
      <p class="fbk-note">${title}${esc(v.startsText)}${with_}. <span class="fbk-long">Two taps are enough; the rest is optional.</span><span class="fbk-short">Two taps are enough. Your facilitator never sees your name.</span></p>
      <p class="fbk-note fbk-note-2 fbk-wide">${privacyLine(v)} ${presentLine(v)}</p>
    </div>
    ${colA.map(draw).join('\n')}
  </div>
  <div class="fbk-col">
    ${moreOpen(colB, ui) ? colB.map(draw).join('\n') : sayMore(colB)}
    ${privateBlock(ui)}
    <div class="fbk-foot">
      ${msg}
      <button type="submit" class="fbk-send"${ui.busy ? ' disabled aria-busy="true"' : ''}>${sendLabel(ui)}</button>
      <p class="fbk-count"><span class="fbk-long">Takes under 2 minutes. You can edit it until ${esc(v.closesText)}.</span><span class="fbk-short">${v.asVisitor ? `Sending counts your visit as Class ${esc(v.number)}` : `Sending marks you present for Class ${esc(v.number)}`}</span></p>
    </div>
  </div>
</form>`;
}

export function done(v, ui) {
  const r = ui.result || {};
  const name = v.firstName ? `Thank you, ${esc(v.firstName)}` : 'Thank you';
  let line;
  if (r.markedPresent) {
    line = v.asVisitor || r.asVisitor
      ? `Your visit to ${esc(v.group.name)} counts as Class ${esc(v.number)} for you.`
      : `You are marked present for Class ${esc(v.number)}.`;
  } else {
    // I18: this session number already counted elsewhere; the words still reach the team
    line = `Your answers are saved. Class ${esc(v.number)} already counts for you from another group, so nothing else changes.`;
  }
  const edit = v.canEdit !== false ? ` You can change your answers until ${esc(r.closesText || v.closesText)}.` : '';
  return `${top(v, false)}
<section class="fbk-done" aria-labelledby="fbk-done-h">
  <div class="fbk-tick">${IC.check}</div>
  <h1 class="fbk-h" id="fbk-done-h" tabindex="-1">${name}</h1>
  <p>${line}${edit}</p>
  <div class="fbk-row2">
    ${v.canEdit !== false ? '<button type="button" class="fbk-btn2" data-act="edit">Edit my answers</button>' : ''}
    <a class="fbk-btn2" href="${TODAY_HREF}">Back to Today</a>
  </div>
</section>`;
}

// Case 26: written offline, not confirmed by the server yet
export function queued(v) {
  return `${top(v)}
<section class="fbk-done" aria-labelledby="fbk-done-h">
  <div class="fbk-tick fbk-tick-wait" aria-hidden="true">${IC.lock}</div>
  <h1 class="fbk-h" id="fbk-done-h" tabindex="-1">Not sent yet</h1>
  <p>You are offline. Your answers are saved on this device and send by themselves when you are back online. They count if you wrote them before ${esc(v.closesText)}.</p>
  <div class="fbk-row2">
    <button type="button" class="fbk-btn2" data-act="retry">Try again now</button>
    <a class="fbk-btn2" href="${TODAY_HREF}">Back to Today</a>
  </div>
</section>`;
}

// Every state where the form can not be sent, in plain words
export function notice(v) {
  const g = esc(v.group?.name || 'this group');
  const n = esc(v.number);
  const answered = v.answer ? ' Your answers were sent.' : '';
  const map = {
    notYet: ['Not open yet', `The form for Class ${n} opens when the class starts, ${esc(v.opensText)}.`],
    closed: ['This form has closed', `The form for Class ${n} closed at ${esc(v.closesFull)}.${answered} If something went wrong, write to us.`],
    void: ['This class was not held', `Class ${n} of ${g} was marked as not held, so this form is closed and nothing counts against you.${answered}`],
    cancelled: ['This class was cancelled', `Class ${n} of ${g} was cancelled, so there is no form to send.`],
    facilitator: ['Facilitators check in instead', `You facilitate ${g}. Check in for Class ${n} instead of sending this form.`],
    away: ['You are visiting another group', `This week you are visiting another group for Class ${n}. Send the form for that class; it counts for you.`],
    notExpected: ['This form is not for you', `This form is for the members of ${g}. If you think that is a mistake, write to us.`],
  };
  const [h, p] = map[v.state] || ['Something went wrong', 'Reload the page and try again.'];
  let action = `<a class="fbk-btn2" href="${TODAY_HREF}">Back to Today</a>`;
  if (v.state === 'away' && v.hostSessionId) action = `<a class="fbk-send fbk-send-link" href="?session=${encodeURIComponent(v.hostSessionId)}">Open that form</a>${action}`;
  if (v.state === 'facilitator') action = `<a class="fbk-send fbk-send-link" href="/account/checkin?session=${encodeURIComponent(v.sessionId)}">Check in</a>${action}`;
  return `${top(v, false)}
<section class="fbk-done" aria-labelledby="fbk-done-h">
  <h1 class="fbk-h" id="fbk-done-h" tabindex="-1">${esc(h)}</h1>
  <p>${p}</p>
  <div class="fbk-row2">${action}</div>
</section>`;
}

export function page(v, ui) {
  if (ui.queued) return queued(v);
  if (ui.result && !ui.editing) return done(v, ui);
  if (v.state === 'open' || (v.state === 'sent' && ui.editing)) return form(v, ui);
  if (v.state === 'sent') return done(v, { ...ui, result: { markedPresent: v.answer?.credit === true } });
  return notice(v);
}

const plain = (h, p, extra = '') => `<section class="fbk-done fbk-bare" aria-labelledby="fbk-done-h"><h1 class="fbk-h" id="fbk-done-h" tabindex="-1">${h}</h1><p>${p}</p>${extra}</section>`;
export const loading = () => `<p class="fbk-loading" role="status">Loading the form</p>`;
export const failed = (message) => plain('Something went wrong', esc(message || 'Reload the page and try again.'), `<div class="fbk-row2"><a class="fbk-btn2" href="${TODAY_HREF}">Back to Today</a></div>`);
export const signedOut = (href) => plain('Sign in to send your feedback', 'Your group and class are filled in for you once you sign in.', `<div class="fbk-row2"><a class="fbk-send fbk-send-link" href="${esc(href)}">Sign in</a></div>`);
export const missingLink = () => plain('Open the form from your class', 'Use the link in your weekly email, the class doc or the app.', `<div class="fbk-row2"><a class="fbk-btn2" href="${TODAY_HREF}">Back to Today</a></div>`);
