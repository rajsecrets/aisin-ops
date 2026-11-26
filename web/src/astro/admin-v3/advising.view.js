// The new Admin (v3), Advising: the drawing and the pure logic (docs/build/ADVISING-PLAN.md; owner approved
// mockups/m20-advising on 24 Nov 2026: Caseload as the home, Follow-up desk as the daily page).
// Pure: no DOM, no fetch. advising.client.js mounts it; advising.mock.js holds the sample.
//
// A case is one person being advised:
//   { id, person: { uid, name, email, city, track, stage: career stage }, question, hope, source, requested (YYYY-MM-DD),
//     stage (STAGE keys), advisor: { uid, name } | null, last (YYYY-MM-DD) | '', next (YYYY-MM-DD) | '', consent: bool,
//     notes: { kind: 'doc' | 'gdoc', href } | null, steps: [{ id, text, done }],
//     meetings: [{ at, note }], checkins: [{ sent, reply, how }], milestones: [{ id, kind, at, note }] }

import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import { pillHtml } from '../ui/pill.js';
import { tableHtml, viewsHtml } from '../ui/table.js';
import { normaliseLink, LINK_HINT, LINK_PLACEHOLDER } from '../ui/link.js';
import { addDays, isIso, dayName } from '../ui/calendar.js';
import { voiceName, voiceSign } from './settings.voice.js';

export const STAGES = Object.freeze([
  { key: 'requested', label: 'Requested' },
  { key: 'matched', label: 'Matched' },
  { key: 'met', label: 'Met' },
  { key: 'following', label: 'Following up' },
  { key: 'progressing', label: 'Progressing' },
  { key: 'closed', label: 'Closed' },
]);
const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
export const stageLabel = (k) => STAGE_LABEL[k] || 'Requested';
export const MILESTONES = Object.freeze(['Applied', 'Got a role', 'Started a project', 'Joined a cohort', 'Published', 'Other']);
export const HOW = Object.freeze({ good: 'Going well', stuck: 'Stuck', changed: 'Changed plans' });
export const VIEWS = Object.freeze(['caseload', 'desk', 'outcomes']);
export const NOTES_TEMPLATE_HREF = '/docs';

// ---------- dates (YYYY-MM-DD, compared as text; the kit calendar's helpers) ----------
export { addDays, isIso, dayName };

// ---------- the course colours (AGENT-GUIDE rule 12: from the website, Tonal rule) ----------
export function trackOf(t) {
  const s = String(t || '').toLowerCase();
  if (/govern/.test(s) && /technical/.test(s)) return 'tag';
  if (/govern|policy/.test(s)) return 'gov';
  if (/technical|alignment|interp|evals/.test(s)) return 'tech';
  return '';
}
export const trackPill = (t) => (t ? `<span class="pt-tag adv-tr adv-tr-${trackOf(t) || 'none'}">${esc(t)}</span>` : '');

// ---------- logic ----------
/** A follow-up is overdue when its date is before today and the case is still open. */
export const isOverdue = (c, today) => !!c && isIso(c.next) && c.next < today && c.stage !== 'closed';
/** Follow-ups due within the next 7 days (overdue ones first). */
export function dueThisWeek(cases, today) {
  const end = addDays(today, 6);
  return (cases || [])
    .filter((c) => c.stage !== 'closed' && isIso(c.next) && c.next <= end)
    .sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : 0));
}
/** Requests waiting for a first decision. */
export const toTriage = (cases) => (cases || []).filter((c) => c.stage === 'requested');
/** Check-ins that came back and are not yet read by the advisor. */
export function checkinsBack(cases) {
  const out = [];
  for (const c of cases || []) for (const k of c.checkins || []) if (k.reply && !k.seen) out.push({ c, k });
  return out.sort((a, b) => (a.k.sent < b.k.sent ? 1 : -1));
}
/** Milestones in the last 30 days, newest first. */
export function recentMilestones(cases, today) {
  const from = addDays(today, -30);
  const out = [];
  for (const c of cases || []) for (const m of c.milestones || []) if (m.at >= from) out.push({ c, m });
  return out.sort((a, b) => (a.m.at < b.m.at ? 1 : -1));
}
/** Outcomes, counted only from people who said yes. */
export function outcomes(cases) {
  const yes = (cases || []).filter((c) => c.consent);
  const advised = yes.filter((c) => ['met', 'following', 'progressing', 'closed'].includes(c.stage)).length;
  let sent = 0;
  let back = 0;
  for (const c of yes) for (const k of c.checkins || []) {
    sent += 1;
    if (k.reply) back += 1;
  }
  const kinds = Object.fromEntries(MILESTONES.map((m) => [m, 0]));
  let total = 0;
  for (const c of yes) for (const m of c.milestones || []) {
    kinds[MILESTONES.includes(m.kind) ? m.kind : 'Other'] += 1;
    total += 1;
  }
  return { people: yes.length, advised, rate: sent ? Math.round((back / sent) * 100) : null, sent, back, milestones: total, kinds, notCounted: (cases || []).length - yes.length };
}
/** A notes address we will put on the page: a path on our own site, or an https link that passes ui/link.js. Else ''. */
export function safeNotesHref(h) {
  const s = String(h ?? '').trim();
  if (/^\/(?![/\\])[\w\-./?=&%]*$/.test(s)) return s;
  const v = normaliseLink(s);
  return v.ok && /^https:\/\//i.test(v.url) ? v.url : '';
}
/** Notes: our Docs template, or a Google Doc (or any) link typed by the advisor. */
export function notesFrom(raw) {
  const v = normaliseLink(raw);
  if (!v.ok || !safeNotesHref(v.url)) return { ok: false, error: LINK_HINT };
  const gdoc = /^https:\/\/docs\.google\.com\//i.test(v.url);
  return { ok: true, notes: { kind: gdoc ? 'gdoc' : 'link', href: v.url } };
}
/** The check-in email, signed by the voice (Maithili by default). */
export function checkinEmail(c, voice) {
  const first = String(c?.person?.name || '').split(/\s+/)[0] || 'there';
  return {
    subject: 'A quick check-in from AI Safety India',
    lines: [`Hello ${first},`, 'It has been a little while since we talked. Two quick questions:', 'How is it going?', 'Anything we can help with?', voiceSign(voice)],
  };
}
export const counts = (cases, today) => ({
  open: (cases || []).filter((c) => c.stage !== 'closed').length,
  triage: toTriage(cases).length,
  due: dueThisWeek(cases, today).length,
  overdue: (cases || []).filter((c) => isOverdue(c, today)).length,
});
/** Who may open Advising: an admin, or an operator whose Inbox power covers all cohorts. */
export function canOpen(me) {
  if (!me) return false;
  if (me.role === 'admin') return true;
  const all = me.powers && me.powers['*'];
  return Array.isArray(all) && (all.includes('inbox') || all.includes('advising'));
}

// ---------- drawing ----------
const who = (p, size = 24) => (p ? `<span class="adv-who">${faceHtml({ uid: p.uid, name: p.name, photo: p.photo }, { size })}<span>${esc(p.name)}</span></span>` : '<span class="adv-quiet">Not matched</span>');

export function renderLoading() {
  return '<div class="ax-inner adv"><p class="ax-group ax-empty" role="status">Loading Advising</p></div>';
}
export function renderMessage(text) {
  return `<div class="ax-inner adv"><p class="ax-group ax-empty" role="status">${esc(text)}</p></div>`;
}

/** The page frame: title, one quiet line, the three views, then the body of the chosen view. */
export function renderPage(m) {
  const n = counts(m.cases, m.today);
  const line = m.cases.length
    ? `${n.open} people advised now, ${n.triage} to triage, ${n.due} follow-ups this week${n.overdue ? `, <span class="adv-late">${n.overdue} overdue</span>` : ''}`
    : 'No one is being advised yet. Requests from the Career advice form appear here.';
  const views = viewsHtml([
    { key: 'caseload', label: 'Caseload', count: n.open },
    { key: 'desk', label: 'Follow-up desk', count: n.triage + n.due || null },
    { key: 'outcomes', label: 'Outcomes' },
  ], m.view);
  const body = m.view === 'desk' ? deskHtml(m) : m.view === 'outcomes' ? outcomesHtml(m) : caseloadHtml(m);
  return `<div class="ax-inner adv"><header class="adv-head"><h1 class="adv-title">Advising</h1><p class="adv-line">${line}</p></header><div class="adv-bar pt-fade-x">${views}</div><div class="adv-body" data-body>${body}</div></div>`;
}

export function caseloadHtml(m) {
  const columns = [
    { key: 'person', label: 'Person', value: (c) => c.person.name, cell: (c) => who(c.person) },
    { key: 'track', label: 'Interest', value: (c) => c.person.track || '', cell: (c) => trackPill(c.person.track) },
    { key: 'stage', label: 'Stage', value: (c) => STAGES.findIndex((s) => s.key === c.stage), cell: (c) => pillHtml(stageLabel(c.stage), { color: 'grey' }) },
    { key: 'advisor', label: 'Advisor', value: (c) => c.advisor?.name || '', cell: (c) => who(c.advisor, 20) },
    { key: 'last', label: 'Last contact', value: (c) => c.last || '', cell: (c) => esc(c.last ? dayName(c.last) : 'Not yet') },
    { key: 'next', label: 'Next follow-up', value: (c) => c.next || '9999', cell: (c) => (c.next ? `<span class="${isOverdue(c, m.today) ? 'adv-late' : ''}">${esc(dayName(c.next))}${isOverdue(c, m.today) ? '<span class="vh">, overdue</span>' : ''}</span>` : '<span class="adv-quiet adv-none">None</span>') },
  ];
  const rows = m.cases.filter((c) => m.showClosed || c.stage !== 'closed');
  return tableHtml({ columns, rows, sort: m.sort, label: 'People being advised', empty: 'No one here yet.', active: m.open, frozen: true });
}

const deskRow = (c, side, attrs = '') => `<li class="adv-dr" data-row="${esc(c.id)}" data-ctx="row" tabindex="0"${attrs}>${who(c.person)}<span class="adv-dr-side">${side}</span></li>`;

export function deskHtml(m) {
  const tri = toTriage(m.cases);
  const due = dueThisWeek(m.cases, m.today);
  const back = checkinsBack(m.cases);
  const wins = recentMilestones(m.cases, m.today);
  const sec = (title, list, empty) => `<section class="adv-sec"><h2 class="adv-h2">${esc(title)}</h2>${list || `<p class="adv-quiet">${esc(empty)}</p>`}</section>`;
  const triage = tri.length
    ? `<ul class="adv-list">${tri.map((c) => `<li class="adv-tri" data-row="${esc(c.id)}" data-ctx="row" tabindex="0"><div class="adv-tri-top">${who(c.person)}<span class="adv-quiet">${esc(c.person.city || '')}${c.requested ? `, ${esc(dayName(c.requested))}` : ''}</span></div><p class="adv-q">${esc(c.question)}</p><div class="adv-tri-acts"><button type="button" class="adv-btn adv-pri" data-act="accept" data-id="${esc(c.id)}">Accept</button><button type="button" class="adv-btn" data-act="refer" data-id="${esc(c.id)}">Refer</button><button type="button" class="adv-btn" data-act="decline" data-id="${esc(c.id)}">Decline kindly</button></div></li>`).join('')}</ul>`
    : '';
  const dueList = due.length ? `<ul class="adv-list">${due.map((c) => deskRow(c, `<span class="${isOverdue(c, m.today) ? 'adv-late' : ''}">${esc(dayName(c.next))}</span>`)).join('')}</ul>` : '';
  const backList = back.length ? `<ul class="adv-list">${back.map(({ c, k }) => deskRow(c, `<span>${esc(HOW[k.how] || 'Replied')}</span><span class="adv-quiet">${esc(dayName(k.sent))}</span>`)).join('')}</ul>` : '';
  const winList = wins.length ? `<ul class="adv-list">${wins.map(({ c, m: w }) => deskRow(c, `${pillHtml(w.kind, { color: 'olive' })}<span class="adv-quiet">${esc(dayName(w.at))}</span>`)).join('')}</ul>` : '';
  return `<div class="adv-desk">${sec('To triage', triage, 'No new requests.')}${sec('Follow-ups this week', dueList, 'Nothing due this week.')}${sec('Check-ins back', backList, 'No replies waiting.')}${sec('Milestones', winList, 'No milestones in the last 30 days.')}</div>`;
}

export function outcomesHtml(m) {
  const o = outcomes(m.cases);
  const rate = o.rate == null ? 'no check-ins sent yet' : `${o.rate} percent of check-ins answered`;
  const rows = MILESTONES.filter((k) => o.kinds[k]).map((k) => `<tr><th scope="row">${esc(k)}</th><td class="pt-end">${esc(o.kinds[k])}</td></tr>`).join('');
  return `<section class="adv-out"><p class="adv-sum">${esc(o.advised)} people advised, ${esc(rate)}, ${esc(o.milestones)} milestones reached.</p><p class="adv-quiet">Counted only for the ${esc(o.people)} people who said yes to being counted. ${esc(o.notCounted)} are not counted.</p>${rows ? `<table class="pt-table pt-d-compact adv-otab" aria-label="Milestones by kind"><tbody>${rows}</tbody></table>` : ''}</section>`;
}

/** The floating person panel: who, their question, the notes, next steps, the timeline, milestones. */
export function panelHtml(c, m) {
  if (!c) return '';
  const href = c.notes ? safeNotesHref(c.notes.href) : '';
  const notes = href
    ? `<a class="adv-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${c.notes.kind === 'doc' ? 'Open the notes doc' : c.notes.kind === 'gdoc' ? 'Open the Google Doc' : 'Open the notes'}</a>`
    : `<div class="adv-notes"><button type="button" class="adv-btn" data-act="notes-doc" data-id="${esc(c.id)}">Start notes from our template</button><label class="adv-nl"><span class="vh">Or paste a Google Doc link</span><input type="text" class="adv-in" data-notes-link="${esc(c.id)}" inputmode="url" autocomplete="off" spellcheck="false" placeholder="Or paste a Google Doc link" aria-describedby="adv-nh-${esc(c.id)}"><span class="vh" id="adv-nh-${esc(c.id)}">${esc(LINK_HINT)}</span></label><p class="adv-err" data-notes-err hidden></p></div>`;
  const steps = (c.steps || []).map((s) => `<li><label class="adv-step"><input type="checkbox" data-step="${esc(s.id)}" data-id="${esc(c.id)}"${s.done ? ' checked' : ''}><span>${esc(s.text)}</span></label></li>`).join('');
  const events = [
    ...(c.requested ? [{ at: c.requested, text: 'Asked for advice' }] : []),
    ...(c.meetings || []).map((x) => ({ at: x.at, text: x.note ? `Met: ${x.note}` : 'Met' })),
    ...(c.checkins || []).map((k) => ({ at: k.sent, text: k.reply ? `Check-in: ${HOW[k.how] || 'replied'}` : 'Check-in sent' })),
    ...(c.milestones || []).map((x) => ({ at: x.at, text: x.kind + (x.note ? `: ${x.note}` : '') })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));
  const tl = events.map((e) => `<li><span class="adv-tl-d">${esc(dayName(e.at))}</span><span>${esc(e.text)}</span></li>`).join('');
  const preview = m.preview === c.id ? previewHtml(c, m) : '';
  return `<div class="adv-pk"><header class="adv-pk-head">${faceHtml({ uid: c.person.uid, name: c.person.name }, { size: 48 })}<div><h2 class="adv-pk-name">${esc(c.person.name)}</h2><p class="adv-quiet">${esc([c.person.stage, c.person.city].filter(Boolean).join(', '))}</p>${trackPill(c.person.track)}</div>${pillHtml(stageLabel(c.stage), { color: 'grey' })}</header>
<p class="adv-q">${esc(c.question)}</p>
<div class="adv-pk-acts"><button type="button" class="adv-btn adv-pri" data-act="followup" data-id="${esc(c.id)}">Schedule a follow-up</button><button type="button" class="adv-btn" data-act="milestone" data-id="${esc(c.id)}">Add a milestone</button></div>
${preview}
<section class="adv-pk-sec"><h3 class="adv-h3">Notes</h3>${notes}</section>
<section class="adv-pk-sec"><h3 class="adv-h3">Next steps</h3>${steps ? `<ul class="adv-steps">${steps}</ul>` : '<p class="adv-quiet">None yet.</p>'}</section>
<section class="adv-pk-sec"><h3 class="adv-h3">Timeline</h3><ol class="adv-tl">${tl}</ol></section>
<p class="adv-quiet adv-foot">Advisor: ${c.advisor ? esc(c.advisor.name) : 'not matched yet'}. ${c.consent ? 'Counted in outcomes.' : 'Not counted in outcomes.'}</p></div>`;
}

/** What the check-in email will say, signed by the voice. */
export function previewHtml(c, m) {
  const e = checkinEmail(c, m.voice);
  return `<section class="adv-prev" aria-label="Check-in email"><p class="adv-quiet">${esc(voiceName(m.voice))} sends this on ${esc(dayName(c.next))}</p><p class="adv-prev-s">${esc(e.subject)}</p>${e.lines.map((l) => `<p>${esc(l)}</p>`).join('')}</section>`;
}

export { LINK_PLACEHOLDER };
