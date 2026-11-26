// AISIN Forms, Automations: the pure markup (mockups/m10-forms, the one sentence version the owner chose, 24 Nov 2026).
// Never called Builder: the tab is Automations, each item is an automation, the add button is New automation.
//
// WIREFRAME
//   one 720 column. Per automation one card that reads as a sentence with tappable words:
//     "When [someone sends the form], email [the person] [Thank you]"   [switch]  [...]
//   tapping a word opens a small menu (the kit's menu); tapping the email's name opens it below the sentence: subject and
//   message, the {first name} style details shown as soft chips in a preview "As Meera sees it".
//   ... holds Test run (shows what would be sent, sends nothing) and History.
//   New automation offers the ready ones first. Sending settings is one quiet link to Settings.
// Nothing here sends: the server step that sends needs the owner's yes (backend plan step 10).

import { LATER, esc, icon } from './ui.js';
import { loadVoice, voiceFrom, voiceSign } from '../admin-v3/settings.voice.js';

export const WHEN = {
  submitted: 'someone sends the form',
  twoDaysBefore: 'two days before it closes',
  fieldAccepted: 'Status becomes Accepted',
  fieldDeclined: 'Status becomes Declined',
  weekly: 'every Monday morning',
};
export const TO = ['the person', 'people who started but did not send', 'the team'];
export const READY = [
  { when: 'submitted', to: 'the person', email: 'Thank you', subject: 'Thank you, {first name}', body: 'Thank you for your answers, {first name}.\n\n{signature}' },
  { when: 'twoDaysBefore', to: 'people who started but did not send', email: 'A gentle reminder', subject: 'Two days left, {first name}', body: 'The form closes on {close date}. Your answers so far are saved.\n\n{continue link}\n\n{signature}' },
  { when: 'weekly', to: 'the team', email: 'This week in answers', subject: 'This week: {count} new answers', body: 'Here are this week\'s answers.' },
];
export const FIELDS = ['first name', 'track', 'close date', 'decision date', 'continue link', 'count', 'signature'];

/** {first name} and friends as soft chips; everything else escaped */
export function withChips(text) {
  return esc(text).replace(/\{([a-z ]{2,20})\}/g, (m, k) => (FIELDS.includes(k) ? `<span class="fx-chip">${k}</span>` : m)).replace(/\n/g, '<br>');
}

/** the sample person the preview fills in: the sample form closes Fri 4 Dec (forms/api.js sample), after the sample day, Tue 1 Dec */
export const SAMPLE_PERSON = { 'first name': 'Meera', track: 'Technical', 'close date': 'Fri 4 Dec', 'decision date': 'Sat 12 Dec', 'continue link': 'aisafetyindia.org/apply?continue', count: '12', signature: voiceSign(loadVoice()) };
/** who the email comes from: Settings, Who signs messages (Maithili by default) */
export const senderLine = () => voiceFrom(loadVoice());
// own keys only (never {constructor} and friends); fill gives plain text, fillHtml escapes every piece and every value
export const fill = (text, p = SAMPLE_PERSON) => String(text).replace(/\{([a-z ]{2,20})\}/g, (m, k) => (Object.hasOwn(p, k) ? String(p[k]) : m));
export function fillHtml(text, p = SAMPLE_PERSON) {
  const t = String(text);
  const out = [];
  let last = 0;
  for (const m of t.matchAll(/\{([a-z ]{2,20})\}/g)) {
    out.push(esc(t.slice(last, m.index)), Object.hasOwn(p, m[1]) ? esc(p[m[1]]) : esc(m[0]));
    last = m.index + m[0].length;
  }
  out.push(esc(t.slice(last)));
  return out.join('').replace(/\n/g, '<br>');
}

const word = (kind, id, text) => `<button type="button" class="fx-word" data-word="${kind}" data-a="${esc(id)}" aria-haspopup="menu">${esc(text)}</button>`;

function card(a, { open }) {
  const isOpen = open === a.id;
  const sentence = `When ${word('when', a.id, WHEN[a.when] || a.when)}<span class="fx-comma">,</span> email ${word('to', a.id, a.to)} <button type="button" class="fx-word fx-mail" data-open="${esc(a.id)}" aria-expanded="${isOpen}">${esc(a.email)}</button>`;
  const editor = isOpen
    ? `<div class="fx-aedit">
<label class="fx-afield"><span class="fx-lbl">Subject</span><input class="fx-in" data-edit="subject" data-a="${esc(a.id)}" value="${esc(a.subject)}" maxlength="140"></label>
<label class="fx-afield"><span class="fx-lbl">Message</span><textarea class="fx-in" data-edit="body" data-a="${esc(a.id)}" rows="6" maxlength="4000">${esc(a.body)}</textarea></label>
<p class="fx-q">Type a detail in braces: ${FIELDS.slice(0, 4).map((f) => `<span class="fx-chip">${f}</span>`).join(' ')}</p>
<div class="fx-apreview" aria-label="As Meera sees it"><p class="fx-q">As Meera sees it, from ${esc(senderLine())}</p><p class="fx-asub">${fillHtml(a.subject)}</p><p>${fillHtml(a.body)}</p></div>
</div>`
    : '';
  return `<article class="fx-acard${a.on ? '' : ' is-off'}" data-auto="${esc(a.id)}" data-ctx="automation">
<div class="fx-arow"><p class="fx-asent">${sentence}</p>
<label class="fx-switch" aria-label="${a.on ? 'On' : 'Off'}: ${esc(a.email)}"><input type="checkbox" aria-label="${esc(`Send ${a.email}`)}" data-toggle="${esc(a.id)}"${a.on ? ' checked' : ''}><i></i></label>
<button type="button" class="fx-ib is-plain" data-more="${esc(a.id)}" aria-label="More for ${esc(a.email)}" aria-haspopup="menu">${icon('more')}</button></div>
${editor}</article>`;
}

export function autoTools({ formId, mockQ = '', count = 0 }) {
  return `<nav class="fx-seg" aria-label="View"><a href="build?f=${encodeURIComponent(formId)}${esc(mockQ)}">Questions</a><a href="results?f=${encodeURIComponent(formId)}${esc(mockQ)}">Answers<b>${count}</b></a><a href="#" aria-current="page">Automations</a></nav>`;
}

export function renderAutomations(list, { open = null, settingsHref = '../admin-v3/settings' } = {}) {
  if (list == null) return `<main class="fx-main"><div class="fx-col"><h1 class="fx-autoh">Automations</h1><p class="fx-later fx-q">${esc(LATER.automations)}</p></div></main>`;
  const on = list.filter((a) => a.on).length;
  return `<main class="fx-main"><div class="fx-col">
<header class="fx-ahd"><div><h1 class="fx-autoh">Automations</h1><p class="fx-q">${on} of ${list.length} on. Nothing is sent yet.</p></div><button type="button" class="fx-btn" data-act="newauto" aria-haspopup="menu">${icon('plus')}<span class="fx-addw">New automation</span></button></header>
<div class="fx-alist">${list.map((a) => card(a, { open })).join('')}</div>

</div></main>`;
}

/** Test run: what would be sent, to whom; never sent */
export function testRunHtml(a) {
  return `<div class="fx-alert" role="alertdialog" aria-labelledby="tr-h"><h2 id="tr-h">Test run: nothing is sent</h2><p>To ${esc(a.to)}, for example Meera.</p>
<div class="fx-apreview"><p class="fx-asub">${fillHtml(a.subject)}</p><p>${fillHtml(a.body)}</p></div>
<div class="fx-dbar"><span></span><button type="button" class="fx-btn is-main" data-act="cancel">Done</button></div></div>`;
}

export function historyHtml(a) {
  const rows = a.runs?.length ? a.runs.map((r) => `<li class="fx-row"><span class="fx-rt">${esc(r.who)}</span><span class="fx-end fx-q">${esc(r.at)}, ${esc(r.result)}</span></li>`).join('') : '<li class="fx-row"><span class="fx-q">No runs yet.</span></li>';
  return `<div class="fx-alert" role="alertdialog" aria-labelledby="hi-h"><h2 id="hi-h">History</h2><ul class="fx-group">${rows}</ul>
<div class="fx-dbar"><span></span><button type="button" class="fx-btn is-main" data-act="cancel">Done</button></div></div>`;
}
