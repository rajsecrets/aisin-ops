// The new Admin (v3), Classes: the sheets. Pure strings from what admin v2's callables return (sessionDetail,
// sessionsWeek with addInfo, skipWeek with preview); every value goes through esc(). Wired in sessions.client.js,
// drawn inside the shared sheet (sessions.kit.js, sessions.kit.css).
//
//   classSheet(d, zone, ui)   one class: its title, when, and one list of what can be done or read
//                               Move to another time . Mark held or not held . Who came . Remind . Copy the Meet link . History
//                             ui: { form: 'move'|'mark'|null, open: 'who'|'hist'|null, all, note, problem, values, busy }
//   addSheet(info)            Add a class: the group, then the date and start in the group's own time
//   skipSheet(info)           Skip a week, step 1: which week, which groups, why
//   skipPreview(p, zone, ui)  step 2: what moves, and the one question before anything changes
//   problemWords(err, fallback), remindWords(r), heldWords(...)   the words the client says
//
// "class", never "session": what the server words as a session is reworded here (classWords).

import { formatTime, localDate, zoneAbbr, zonedParts } from '../../../../shared/time.js';
import { eventTitle } from '../admin-v2/people.logic.js';
import { NOTE_MIN } from '../admin-v2/sessions.logic.js';
import { plain as plainSentence } from './plain.js';
import { classTitle, classWords, dayWords, e, hm, ic, statusOf, whenWords } from './sessions.view.js';
import { dateHtml, timeHtml } from '../ui/datepick.js';
import { selectHtml } from '../ui/select.js';
import { faceHtml } from './parts/face.js';

export const LIST = 7; // lines of an opened list before "Show all"

const h2 = (text) => `<h2 id="ax-sh-h" tabindex="-1">${e(text)}</h2>`;
const bad = (problem) => (problem ? `<p class="ax-sh-bad" role="alert">${e(problem)}</p>` : '');
const li = (inner) => `<li class="ax-row">${inner}</li>`;
const act = (attrs, title, line = '', end = '', chev = true) =>
  li(`<button type="button" class="ax-sh-row" ${attrs}><div><b>${e(title)}</b>${line ? `<p>${e(line)}</p>` : ''}</div><span class="ax-end">${end}${chev ? ic('chev') : ''}</span></button>`);
const plain = (title, line = '', end = '', cls = '') => li(`<div class="ax-sh-row${cls}"><div><b>${e(title)}</b>${line ? `<p>${e(line)}</p>` : ''}</div>${end ? `<span class="ax-end">${e(end)}</span>` : ''}</div>`);

const RESULT = { Held: 'Held', Moved: 'Held at another time', NotHeld: 'Not held' };
const COHOST = { added: 'co-host added', fallback: 'co-host not possible, fallback on', pending: 'co-host being added' };

// What the live callables answer when they refuse with a short code and no sentence
const CODES = {
  started: 'This class has started. Mark it held or not held instead.',
  stale: 'This class changed a moment ago. Close it and open it again.',
  'not-allowed': 'You do not have the power for this in this cohort.',
  'not-found': 'That class is gone. Close this and look at the list again.',
};
/** A refusal in plain words: the server's sentence (with "class" for "session"), or ours for a bare code. */
export function problemWords(err, fallback) {
  const m = String(err?.message || '').trim();
  if (!m) return fallback;
  if (!/\s/.test(m)) return CODES[m] || (m.startsWith('move-') ? 'That time does not work for this group. Choose another.' : fallback);
  return classWords(plainSentence(m, fallback));
}

/** What the feedback reminder did, in one line. */
export function remindWords(r, asked = null) {
  if (r?.state === 'nobody') return 'Everyone has sent the form. Nobody to remind.';
  if (r?.state === 'already') return 'They were already reminded for this class.';
  // the button said "Remind the 4": the line says the same number, "3 of the 4" when the server reached fewer, and no
  // number at all when the server's count does not fit the button (never two numbers that disagree)
  if (Number.isFinite(r?.sent) && Number.isFinite(asked)) {
    if (r.sent === asked) return `Reminder sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`;
    return r.sent < asked ? `Reminder sent to ${r.sent} of the ${asked}.` : 'Reminder sent.';
  }
  if (Number.isFinite(r?.sent)) return `Reminder sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`;
  return 'Reminder sent.';
}

const hhmm = (ms, zone) => {
  const p = zonedParts(ms, zone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

function moveForm(d, ui) {
  const z = d.session.groupZone;
  const v = ui.values || {};
  return `<form class="ax-sh-f" data-form="move" novalidate>
<label for="ax-mv-d">New date</label>${dateHtml({ id: 'ax-mv-d', name: 'date', value: v.date ?? localDate(d.session.startsAt, z), required: true, autofocus: true, label: 'New date' })}
<label for="ax-mv-t">New start</label>${timeHtml({ id: 'ax-mv-t', name: 'time', step: 30, value: v.time ?? hhmm(d.session.startsAt, z), required: true })}
<label for="ax-mv-r">Reason</label><textarea id="ax-mv-r" name="reason" rows="2" maxlength="500">${e(v.reason || '')}</textarea>
<p class="ax-sh-note">${e(`In the group's own time (${zoneAbbr(d.session.startsAt, z)}). Members get one email.`)}</p>
${bad(ui.problem)}
<div class="ax-sh-b"><button type="button" class="p-button" data-act="back">Cancel</button><button type="submit" class="p-button p-button-primary"${ui.busy ? ' disabled aria-busy="true"' : ''}>${ui.busy ? 'Moving' : 'Move class'}</button></div>
</form>`;
}

function markForm(d, ui) {
  const v = ui.values || {};
  const cur = v.result ?? d.checkIn?.result ?? '';
  const opt = (k, first) => `<label class="ax-sh-pick"><input type="radio" name="result" value="${k}"${cur === k ? ' checked' : ''}${first ? ' data-autofocus' : ''}> ${e(RESULT[k])}</label>`;
  return `<form class="ax-sh-f" data-form="mark" novalidate>
<fieldset><legend>What happened</legend>${opt('Held', true)}${opt('Moved')}${opt('NotHeld')}</fieldset>
<label for="ax-mk-n">Note for the facilitator</label><textarea id="ax-mk-n" name="note" rows="2" minlength="${NOTE_MIN}" maxlength="500" required>${e(v.note || '')}</textarea>
<p class="ax-sh-note">${e(`At least ${NOTE_MIN} characters. Attendance is counted again.`)}</p>
${bad(ui.problem)}
<div class="ax-sh-b"><button type="button" class="p-button" data-act="back">Cancel</button><button type="submit" class="p-button p-button-primary"${ui.busy ? ' disabled aria-busy="true"' : ''}>${ui.busy ? 'Saving' : 'Save'}</button></div>
</form>`;
}

// an opened list: the first seven lines, then "Show all"
function folded(lines, ui) {
  const shown = ui.all ? lines : lines.slice(0, LIST);
  const rest = lines.length - shown.length;
  return shown.join('') + (rest > 0 ? li(`<button type="button" class="ax-sh-row quiet sub" data-act="all">${e(`Show all ${lines.length}`)}</button>`) : '');
}

const CLOUD_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7.5 18.5h9.8a3.7 3.7 0 0 0 1.2-7.2A5.5 5.5 0 0 0 8.6 8.4"/><path d="M5.7 10.4A4 4 0 0 0 7.5 18.5"/><path d="M4 4l16 16"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

export const LATE_MIN = 15; // a tap this many minutes after the start shows its time under the face (the mockup's rule)

/** Late: here, tapped 15 minutes or more after the start, and not set back to "came on time". No new field: the tap time. */
export function lateOf(m, startsAt) {
  return !!(m?.here && !m.onTime && Number.isFinite(m.at) && startsAt != null && m.at - startsAt >= LATE_MIN * 60000);
}

/** What a face says under its name: the late tap's time, or when they left early; '' otherwise. */
export function faceLine(m, startsAt, zone) {
  if (!m?.here) return '';
  if (Number.isFinite(m.left)) return `Left ${hm(m.left, zone)}`;
  return lateOf(m, startsAt) ? hm(m.at, zone) : '';
}

/**
 * The quiet line of Class now and of the Classes page: the honest state of what is kept on this phone.
 * s: { marks, checkin (the time Check in was pressed, or null), online, sending, error, sent, saved, page }
 */
export function queueWords({ marks = 0, checkin = null, online = true, sending = false, error = '', sent = false, saved = true, page = false } = {}) {
  if (!saved && (marks || checkin)) return 'This browser will not keep the marks. Keep this page open until they are sent.';
  if (error) return page ? 'A check-in is not sent yet, kept on this phone. Open the class to see why.' : `Not sent yet, kept on this phone. ${error}`;
  if (sending) return 'Sending';
  if ((marks || checkin) && !online) return 'Saved on this phone, sends when online';
  if (checkin) return 'Sending';
  if (marks) return page ? 'Marks saved on this phone. Check in sends them' : `${marks} ${marks === 1 ? 'mark' : 'marks'} saved on this phone. Check in sends them`;
  if (sent) return 'Sent';
  return '';
}

/** The long press menu of one face (the kit menu, a sheet on a phone). m: its mark, or none. undo: a change to take back. */
export function faceMenuItems(m, startsAt, { undo = false } = {}) {
  const items = [];
  if (m?.here) items.push({ key: 'away', label: 'Not here' });
  else items.push({ key: 'here', label: 'Here now' });
  if (!m?.here || lateOf(m, startsAt)) items.push({ key: 'ontime', label: 'Came on time' });
  if (m?.here && !Number.isFinite(m.left)) items.push({ key: 'left', label: 'Left early' });
  if (undo) items.push('-', { key: 'undo', label: 'Undo' });
  return items;
}

/**
 * Class now, on a phone (sessions.css shows it under 760 px only): the group's faces, each a toggle for "here" (tap when
 * they arrive), the count, the quiet line, and Check in, the one main button. Drawn while the class has started and
 * nobody has checked in, for someone who may see the names. '' otherwise.
 * ui: { marks: { uid: { here, at, onTime, left } }, line (queueWords), queued (the Check in time kept on this phone),
 *       busy, sample (the sample's switch: { off }), hold (false: no long press menu here, as in the Now strip's sheet) }
 */
export function classNowHtml(d, zone, ui = {}) {
  const r = d.session;
  if (!d.senders?.length || d.checkIn || r.startsAt == null || r.startsAt > d.now) return '';
  const marks = ui.marks || {};
  const here = d.senders.filter((p) => marks[p.uid]?.here).length;
  const faces = d.senders
    .map((p) => {
      const m = marks[p.uid];
      const on = !!m?.here;
      const line = faceLine(m, r.startsAt, zone);
      const late = lateOf(m, r.startsAt);
      return `<button type="button" class="ss-cn-p${on ? ' in' : ''}${late ? ' late' : ''}" data-act="cn-tap" data-uid="${e(p.uid)}" aria-pressed="${on}">${faceHtml({ uid: p.uid }, { size: 56 })}<i>${CHECK}</i><span>${e(p.name)}</span><small>${e(line)}</small></button>`;
    })
    .join('');
  const opens = r.endsAt != null ? r.endsAt - 15 * 60000 : null;
  const hint = d.can.checkIn || ui.queued ? '' : `<p class="ss-cn-q">${e(opens != null ? `Check in opens at ${hm(opens, zone)}.` : 'Check in opens near the end of the class.')}</p>`;
  const busy = ui.busy === 'cn';
  const kept = ui.queued != null;
  const label = busy ? 'Checking in' : kept ? `Checked in at ${hm(ui.queued, zone)}` : 'Check in';
  const sample = ui.sample ? `<button type="button" class="ss-cn-sig" data-act="cn-signal" aria-pressed="${!!ui.sample.off}">Sample: no signal</button>` : '';
  const icon = ui.lineKind === 'off' ? CLOUD_OFF : ui.lineKind === 'ok' ? CHECK : '';
  const st = ui.line ? `<span class="ss-cn-cap${ui.lineKind ? ` ${e(ui.lineKind)}` : ''}">${icon}<span>${e(ui.line)}</span></span>` : '';
  return `<section class="ss-cn" aria-label="Who is here"><p class="ss-cn-st" role="status">${st}</p>${sample}<p class="ss-cn-n"><b>${e(here)}</b> of ${e(d.senders.length)} here</p><div class="ss-cn-g">${faces}</div><p class="ss-cn-h">${ui.hold === false ? 'Tap a face when they arrive.' : 'Tap a face when they arrive. Press and hold for more.'}</p>${hint}<div class="ss-cn-do"><button type="button" class="p-button p-button-primary ss-cn-in" data-act="cn-in"${d.can.checkIn && !busy && !kept ? '' : ' disabled'}${busy ? ' aria-busy="true"' : ''}>${e(label)}</button></div></section>`;
}

const NOTE_MAX = 500; // the check-in form's own limit

/** The note Check in on a phone leaves (the facilitator reads it): who was here, who was not, who came late or left early. */
export function classNowNote(d, marks = {}, zone = d?.session?.groupZone) {
  const list = d.senders || [];
  const start = d.session?.startsAt;
  const here = list.filter((p) => marks[p.uid]?.here);
  const not = list.filter((p) => !marks[p.uid]?.here).map((p) => p.name);
  const late = here.filter((p) => lateOf(marks[p.uid], start)).map((p) => `${p.name} at ${hm(marks[p.uid].at, zone)}`);
  const left = here.filter((p) => Number.isFinite(marks[p.uid]?.left)).map((p) => `${p.name} at ${hm(marks[p.uid].left, zone)}`);
  const part = (label, names, room) => {
    if (!names.length) return '';
    let shown = names.length;
    const say = (n) => ` ${label}: ${names.slice(0, n).join(', ')}${n < names.length ? `, and ${names.length - n} more` : ''}.`;
    while (shown > 1 && say(shown).length > room) shown -= 1;
    return say(shown).replace(/\.\.$/, '.');
  };
  let out = `Checked in on a phone. Here: ${here.length} of ${list.length}.`;
  for (const [label, names] of [['Not here', not], ['Came late', late], ['Left early', left]]) out += part(label, names, Math.max(40, NOTE_MAX - out.length));
  return out.slice(0, NOTE_MAX);
}

/**
 * A check-in kept on this phone met another one already on the class (someone checked in first, with other words).
 * Nothing is overwritten on its own: the person chooses. clash: { by, at } of the one already there.
 */
export function clashHtml(clash, zone) {
  if (!clash) return '';
  const who = clash.by ? `${clash.by} checked in first` : 'Someone checked in first';
  const when = Number.isFinite(clash.at) ? ` at ${hm(clash.at, zone)}` : '';
  return `<div class="ss-clash"><p class="ax-sh-bad" role="alert">${e(`${who}${when}. Your check-in from this phone is kept here, not sent.`)}</p><div class="ax-sh-b"><button type="button" class="p-button" data-act="clash-keep">Keep theirs</button><button type="button" class="p-button" data-act="clash-send">Send mine</button></div></div>`;
}

/** One class. d: admin v2 sessionDetail. */
export function classSheet(d, zone, ui = {}) {
  const r = d.session;
  const s = statusOf(r, zone);
  const head = `${h2(classTitle(r))}<p class="ax-sh-sub">${e(`${whenWords(r.startsAt, r.endsAt, zone)}, ${r.trackName}`)}</p>${s.text && r.chip !== 'held' ? `<p class="${s.tone === 'plain' ? 'ax-sh-sub' : 'ax-sh-need'}">${e(s.text)}</p>` : ''}`; // a held class says Held once, on its check-in row below
  if (ui.form === 'move') return head + moveForm(d, ui);
  if (ui.form === 'mark') return head + markForm(d, ui);

  const rows = [];
  if (d.can.move) rows.push(act('data-act="move"', 'Move to another time'));
  const ci = d.checkIn;
  const ciLine = ci ? `${ci.by}, ${dayWords(ci.at, zone)}${ci.note ? `: ${ci.note}` : ''}` : '';
  if (d.can.checkIn) rows.push(act('data-act="mark"', 'Mark held or not held', ciLine, ci ? e(RESULT[ci.result] || ci.result) : ''));
  else if (ci) rows.push(plain('Check-in', ciLine, RESULT[ci.result] || ci.result));

  if (r.startsAt != null && r.startsAt <= d.now) {
    const count = `${d.counts.sent} of ${d.counts.expected}`;
    const open = r.line?.kind === 'open' ? `The form is open until ${hm(r.line.closesAt, zone)}` : '';
    if (d.senders) {
      const on = ui.open === 'who';
      // the feedback form, not who is here: Class now's count is the one count of who came (U70)
      rows.push(act(`data-act="who" aria-expanded="${on}"`, 'Feedback forms sent', open, e(count), false));
      if (on) rows.push(folded(d.senders.map((p) => plain(`${p.name}${p.visitor ? ', visiting' : ''}`, '', p.sentAt != null ? `Sent ${hm(p.sentAt, zone)}` : 'Not yet', ' sub')), ui));
    } else rows.push(plain('Feedback forms sent', 'Names need the Attendance power', count));
  }
  const left = Math.max(0, d.counts.expected - d.counts.sent);
  if (d.can.remind && left) rows.push(act(`data-act="remind"${ui.busy ? ' disabled' : ''}`, `Remind the ${left} who have not sent the form`, '', '', false));
  if (d.call?.meetLink) {
    const hosts = d.facilitators.map((f) => `${f.name}${f.role === 'co' ? ' (co)' : ''}`).join(' and ');
    rows.push(act(`data-copy="${e(d.call.meetLink)}"`, 'Copy the Meet link', [hosts, hosts && COHOST[d.call.cohost]].filter(Boolean).join(', '), '', false));
  }
  const items = d.timeline?.items || [];
  if (items.length) {
    const on = ui.open === 'hist';
    rows.push(act(`data-act="hist" aria-expanded="${on}"`, 'History', '', e(items.length), false));
    if (on) rows.push(folded(items.map((ev) => plain(classWords(eventTitle(ev.type)), `${dayWords(ev.at, zone)}, ${hm(ev.at, zone)}, ${ev.actorName || 'Automatic'}${ev.reason ? `: ${classWords(ev.reason)}` : ''}`, '', ' sub')), ui));
  }
  return `${head}${classNowHtml(d, zone, ui)}${clashHtml(ui.clash, zone)}<p class="ax-sh-note" role="status">${e(ui.note || '')}</p>${rows.length ? `<ul class="ax-group">${rows.join('')}</ul>` : ''}<div class="ax-sh-b"><button type="button" class="p-button" data-close data-autofocus>Done</button></div>`; // a quiet Done: crimson stays for the one action (Check in), never for closing
}

export function loadingSheet(title = 'Class') {
  return `${h2(title)}<p class="ax-sh-sub" role="status">Loading</p><div class="ax-sh-b"><button type="button" class="p-button" data-close>Close</button></div>`;
}

export function failedSheet(message) {
  return `${h2('Could not open')}<p class="ax-sh-sub" role="alert">${e(plainSentence(message, '') || 'Check your connection and try again.')}</p><div class="ax-sh-b"><button type="button" class="p-button p-button-primary" data-close data-autofocus>Close</button></div>`;
}

const trackShort = (name) => String(name || '').replace(/\bAI\b/g, '').replace(/\bSafety\b/g, '').replace(/\s+/g, ' ').trim() || String(name || '');

/** Add a class to one group. info: sessionsWeek addInfo ({ groups, next }), values: { groupId, date, time, reason } */
export function addSheet({ groups = [], next = null, values = {}, problem = '', busy = false } = {}) {
  const g = groups.find((x) => x.id === values.groupId) || null;
  const opts = groups.map((x) => [x.id, `${x.name}${x.trackName ? `, ${trackShort(x.trackName)}` : ''}`]);
  const zone = g ? zoneAbbr(next?.lastStartsAt ?? Date.now(), g.zone) : '';
  const which = g && next?.groupId === g.id ? `This is class ${next.number} of ${g.name}${next.lastStartsAt != null ? `. The last one is ${dayWords(next.lastStartsAt, g.zone)}, ${hm(next.lastStartsAt, g.zone)}` : ''}.` : '';
  return `${h2('Add a class')}<p class="ax-sh-sub">One more class for one group. The calendar event and the form follow.</p>
<form class="ax-sh-f" data-form="add" novalidate>
<label for="ax-ad-g">Group</label>${selectHtml({ id: 'ax-ad-g', name: 'groupId', value: values.groupId || '', options: opts, placeholder: 'Choose a group', required: true, autofocus: true })}
<p class="ax-sh-note" role="status">${e(which)}</p>
<label for="ax-ad-d">Date</label>${dateHtml({ id: 'ax-ad-d', name: 'date', value: values.date || '', required: true, label: 'Date' })}
<label for="ax-ad-t">${e(`Start${zone ? ` (${zone}, the group's time)` : ''}`)}</label>${timeHtml({ id: 'ax-ad-t', name: 'time', step: 30, value: values.time || g?.startLocal || '', required: true })}
<label for="ax-ad-r">Reason</label><textarea id="ax-ad-r" name="reason" rows="2" maxlength="500">${e(values.reason || '')}</textarea>
${bad(problem)}
<div class="ax-sh-b"><button type="button" class="p-button" data-close>Cancel</button><button type="submit" class="p-button p-button-primary"${busy ? ' disabled aria-busy="true"' : ''}>${busy ? 'Adding' : 'Add class'}</button></div>
</form>`;
}

/** Skip a week, step 1. weeks: admin v2 skipWeeks(); values: { weekOf, scope ('' | 't:<track>' | 'g:<group>'), reason } */
export function skipSheet({ weeks = [], tracks = [], groups = [], values = {}, problem = '', busy = false } = {}) {
  const wk = weeks.map((w) => [w.weekOf, `Week ${w.n}, ${w.words}`]);
  const sc = values.scope || '';
  const scope = [['', 'Every group'], ...(tracks.length > 1 ? tracks.map((t) => [`t:${t.id}`, `Every group in ${t.name}`]) : []), ...groups.map((g) => [`g:${g.id}`, `${g.name} only`])];
  return `${h2('Skip a week')}<p class="ax-sh-sub">Every class from that week on moves one week later. You see what moves before anything changes.</p>
<form class="ax-sh-f" data-form="skip" novalidate>
<label for="ax-sk-w">Week</label>${selectHtml({ id: 'ax-sk-w', name: 'weekOf', value: values.weekOf || '', options: wk, required: true, autofocus: true })}
<label for="ax-sk-g">Groups</label>${selectHtml({ id: 'ax-sk-g', name: 'scope', value: sc, options: scope })}
<label for="ax-sk-r">Reason, for the notice members get</label><textarea id="ax-sk-r" name="reason" rows="2" maxlength="500">${e(values.reason || '')}</textarea>
${bad(problem)}
<div class="ax-sh-b"><button type="button" class="p-button" data-close>Cancel</button><button type="submit" class="p-button p-button-primary"${busy ? ' disabled aria-busy="true"' : ''}>${busy ? 'Checking' : 'See what moves'}</button></div>
</form>`;
}

const IN_THE_WAY = {
  started: 'has already started this week',
  pastAccessEnd: 'would end after the cohort closes',
  clash: 'would clash with another class of the group',
  facilitatorClash: 'would clash with another group of the same facilitator',
};

/** Skip a week, step 2: the plan the server answered to preview: true. The skip is offered only when nothing is in the way. */
export function skipPreview(p, zone, ui = {}) {
  const groups = p.groups || [];
  const names = new Map(groups.map((g) => [g.groupId, g.name]));
  const line = (g) => {
    const [first, ...rest] = g.sessions || [];
    if (!first) return 'Nothing to move';
    return `Class ${first.number} moves to ${dayWords(first.to, zone)}, ${formatTime(first.to, zone)}${rest.length ? `, and ${rest.length} later ${rest.length === 1 ? 'class follows' : 'classes follow'}` : ''}`;
  };
  const shown = groups.slice(0, LIST);
  const rows = shown.map((g) => plain(g.name, line(g))).join('') + (groups.length > shown.length ? plain(`and ${groups.length - shown.length} more groups`, '', '', ' quiet') : '');
  const probs = (p.problems || []).map((x) => `${x.name || names.get(x.groupId) || 'A group'}${x.number ? `, class ${x.number}` : ''} ${IN_THE_WAY[x.reason] || 'cannot move'}`);
  const can = !probs.length && groups.length > 0;
  const left = [...(p.untouched || []).map((u) => u.name), ...(p.already || []).map((a) => `${a.name} (skipped already)`)];
  const sub = can ? 'This is what moves. Members get one short notice.' : groups.length || probs.length ? 'This week cannot be skipped yet.' : 'No group meets in that week.';
  return `${h2('Skip a week')}<p class="ax-sh-sub">${e(sub)}</p>
${rows ? `<ul class="ax-group">${rows}</ul>` : ''}
${probs.slice(0, 3).map((t) => bad(t)).join('')}${probs.length > 3 ? `<p class="ax-sh-note">${e(`and ${probs.length - 3} more in the way`)}</p>` : ''}
${left.length ? `<p class="ax-sh-note">${e(`Left as they are: ${left.join(', ')}.`)}</p>` : ''}
${bad(ui.problem)}
<div class="ax-sh-b"><button type="button" class="p-button" data-act="skip-back"${can ? '' : ' data-autofocus'}>Change</button>${can ? `<button type="button" class="p-button p-button-primary" data-act="skip-go" data-autofocus${ui.busy ? ' disabled aria-busy="true"' : ''}>${ui.busy ? 'Skipping' : 'Skip the week'}</button>` : ''}</div>`;
}

/** What the toast says after a skip. */
export function skippedWords(r) {
  const n = (r?.groups || []).filter((g) => g.state === 'skipped').length;
  return n ? `Week skipped for ${n} ${n === 1 ? 'group' : 'groups'}. Members get one short notice.` : 'Week skipped. Members get one short notice.';
}
