// Inbox (2.11, the old admin's form inboxes, Emails and Templates in the calm shell; 2.12 the Apple Mail list). Pure:
// the model and the markup. Borrowed from src/astro/admin/admin.body.html: the forms (FT), what each asks (FQ), the
// record shape (subFrom), the reply templates (REPLIES), the decision email groups (EGROUPS) and the templates
// (applications.view.js).
//
// WIREFRAME (law 1: "Answer what people sent"), 2.12
//   title Inbox / "12 new" ; More menu: Only new, Only in progress, Only done, Spam, Assigned to me, Oldest first,
//   Copy form link (one form picked), Export CSV (admins)
//   segmented: Messages | Emails | Templates
//   Messages: search (every form) ; a scrolling filter "All 12 | Career advising 6 | Volunteer 5 | ..." (new counts)
//   one list of every submission, new first, then newest first. A row: the person and the time (the viewer's zone) /
//   the form as a small gray label and one line of the message. Swipe left on a phone: Done (or Reopen).
//   A row opens the message: a sheet on a phone or a tablet, a right-side pane on a desktop (the list stays).
//   The message: title the person, one line (form, city, time, status), Reply (the one filled button), Mark done;
//   Handling (Assigned to, Notes), the answers, About, Emails, Consent. More (top right): Mark new, Mark in
//   progress, Assign to me, Copy email address, Copy link, Export CSV, Mark as spam, Delete.
//   Emails: one row per decision ("Accepted" / "12 not yet emailed") -> the sheet "Email 12 people" with a preview each
//   Templates: one row per template -> the sheet to edit it (subject, message, merge fields, preview)

import { DEFAULT_TPL, MERGE_FIELDS, ST, merge, mergeVals, richText } from './applications.view.js';
import { esc, group, head, moreMenu, plural, row, section, seg, sheet, word } from './inbox.kit.js';
import { selectHtml } from '../ui/select.js';
import { renderReport } from './report/inbox-report.view.js';
import { BOOKING_DEFAULT, cleanBooking } from '../admin-v3/settings.voice.js';

export const FT = {
  advising: { label: 'Career advising', one: 'request', many: 'requests', col: ['Career stage', 'stage'], page: '/career-advising#apply' },
  volunteer: { label: 'Volunteer', one: 'offer', many: 'offers', col: ['Role', 'role'], page: '/hiring/open' },
  project: { label: 'Project proposals', one: 'proposal', many: 'proposals', col: ['Kind', 'kind'], page: '/projects-and-tools#propose' },
  org: { label: 'Organisations', one: 'organisation', many: 'organisations', col: ['Kind', 'kind'], page: '/add-organisation' },
  contact: { label: 'Contact', one: 'message', many: 'messages', col: ['Wants to', 'topic'], page: '/contact' },
  'hub-join': { label: 'Hub joins', one: 'request', many: 'requests', col: ['Hub', 'hub'], page: '/ai-safety-nit-agartala#join' },
  'group-docs': { label: 'Session docs', one: 'request', many: 'requests', col: ['Group', 'group'], page: '/run-a-group#get-docs' },
  'uni-group': { label: 'University groups', one: 'application', many: 'applications', col: ['University', 'university'], page: '/university-groups#apply' },
  // Report a problem (connector 4): written only by the reportProblem callable; the message is report/inbox-report.view.js
  problem: { label: 'Problem reports', one: 'report', many: 'reports', col: ['Page', 'page'], page: '/report' },
};
// the site forms (Forms lists these); a problem report is not a form, but the Inbox filter shows it too
export const FTYPES = Object.keys(FT).filter((t) => t !== 'problem');
export const SST = { new: 'New', in_progress: 'In progress', done: 'Done', spam: 'Spam' };
const STONE = { new: 'info', in_progress: 'plain', done: 'ok', spam: 'plain' };
// what each form asks: [label, answers key, how]; About rows first, then the long answers
export const FQ = {
  advising: { about: [['Career stage', 'stage'], ['Side of the field', 'side'], ['Based in', 'basedIn'], ['LinkedIn', 'linkedin', 'url'], ['Heard from', 'heardFrom']],
    ask: [['What have you done so far in AI safety?', 'done'], ['Where are you stuck?', 'stuck'], ['A plan or CV for us to read', 'planLink', 'url']] },
  volunteer: { about: [['Role', 'role', 'role'], ['Hours a week', 'hours'], ['City', 'city'], ['Link', 'link', 'url']],
    ask: [['Your background', 'background'], ['AI safety courses or projects', 'courses'], ['AI safety so far', 'aiSafety'], ['Something you led', 'led'],
      ['Areas', 'areas'], ['Work to look at', 'workLink', 'url'], ['Tools', 'tools'], ['Brand work', 'brandWork'], ['Formats', 'formats']] },
  project: { about: [['Kind', 'kind'], ['Affiliation', 'affiliation'], ['You are a', 'role'], ['Help needed', 'help'], ['Credit by name', 'credit', 'bool']],
    ask: [['Working title', 'title'], ['The question or problem', 'question'], ['What would done look like?', 'doneLooksLike'], ['A draft, doc or repository', 'link', 'url']] },
  org: { about: [['Kind', 'kind'], ['City', 'city'], ['Website', 'website', 'url'], ['Their role', 'role']], ask: [['What you do, in one line', 'oneLine'], ['Permission to list', 'listOk', 'bool']] },
  contact: { about: [['Role', 'role'], ['Link', 'link', 'url'], ['Wants to', 'topic']], ask: [['What brought you here?', 'message']] },
  'hub-join': { about: [['Hub', 'hub'], ['College or company', 'affiliation'], ['Current role', 'stage'], ['Link', 'link', 'url'], ['Looking for', 'looking']], ask: [['Why AI safety?', 'why'], ['Research or project ideas', 'ideas']] },
  'group-docs': { about: [['Group', 'group'], ['City', 'city'], ['Session docs', 'docs']], ask: [] },
  'uni-group': { about: [['University', 'university'], ['City and state', 'city'], ['WhatsApp', 'whatsapp'], ['Heard from', 'heardFrom']], ask: [['Why start a group, and the plan', 'plan'], ['Why you', 'whyYou']] },
};
export const roleName = (v) => (/^[a-z0-9-]+$/.test(String(v || '')) ? String(v).split('-').map((w, i) => (w === 'ai' ? 'AI' : i ? w : w[0].toUpperCase() + w.slice(1))).join(' ') : String(v || ''));
const toD = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null);

/** a submissions/{id} document as the screen uses it (the old admin's subFrom) */
export function subFrom(id, d, keep) {
  const s = keep || { id, notes: null, mails: null };
  const an = d.answers && typeof d.answers === 'object' && !Array.isArray(d.answers) ? d.answers : {};
  const person = String(d.name || '').trim() || (d.type === 'problem' ? 'Visitor' : 'No name given');
  Object.assign(s, {
    type: FT[d.type] ? d.type : 'advising', status: SST[d.status] ? d.status : 'new', person, email: String(d.email || ''), answers: an,
    name: d.type === 'org' && an.orgName ? String(an.orgName) : person, f: person.split(/\s+/)[0], ref: String(d.ref || ''), at: toD(d.createdAt) || new Date(0),
    assignee: typeof d.assignee === 'string' ? d.assignee : '', updates: !!(d.consents && d.consents.updates === true), agreedAt: toD(d.consents?.at) || toD(d.createdAt),
  });
  s.city = String(an.city || an.basedIn || '').split(',')[0].trim();
  return s;
}
/** the old admin's mock submissions (admin.mock.json subs) */
export function mockSubs(D, team) {
  return (D.subs || []).map((x) => {
    const at = new Date(`${x.at}:00+05:30`);
    const s = subFrom(x.id, { ...x, createdAt: at, consents: { privacy: true, updates: !!x.updates, at } });
    s.notes = x.note ? [{ id: 'n1', text: x.note, byName: team.find((t) => t.uid === x.assignee)?.name || 'Kavya Rao', at: new Date(+at + 20 * 36e5) }] : [];
    s.mails = { received: { state: 'SUCCESS', at: new Date(+at + 6e4) }, team: { state: 'SUCCESS', at: new Date(+at + 6e4) } };
    return s;
  });
}
export const colVal = (s) => {
  const k = FT[s.type].col[1];
  const v = s.answers[k];
  return k === 'role' ? roleName(v) : String(v || '');
};

// the reply templates, per form (the old admin's REPLIES); first: the sender's first name
export const REPLIES = [
  { id: 'adv-book', type: 'advising', name: 'Advising: book your call', subject: 'Your career advising call',
    // book: the booking link under the voice's name (Settings, Sending: admin-v3/settings.voice.js), cleaned again here
    body: (f, me, book = BOOKING_DEFAULT) => `Hi ${f},\n\nThank you for your request. We would be glad to talk it through.\n\nBook a 30-minute call here: ${cleanBooking(book) || BOOKING_DEFAULT}\n\n${me}, for the AI Safety India team` },
  { id: 'adv-course', type: 'advising', name: 'Advising: start with a course first', subject: 'Your career advising request',
    body: (f, me) => `Hi ${f},\n\nThank you for your request. Advice lands better with some context to attach it to, so we suggest a course first: the AI Safety Atlas (https://aisafetyatlas.com) or BlueDot's courses (https://bluedot.org). Then write back, and we will book a call.\n\n${me}, for the AI Safety India team` },
  { id: 'vol-test', type: 'volunteer', name: 'Volunteer: work test', subject: 'A short work test for your role',
    body: (f, me) => `Hi ${f},\n\nThank you for offering to volunteer. The next step is a short work test for the role, in your own time. We will send it in our next email; reply if you have any questions first.\n\n${me}, for the AI Safety India team` },
  { id: 'pro-call', type: 'project', name: 'Project: a short call', subject: 'Your project proposal',
    body: (f, me) => `Hi ${f},\n\nThank you for your proposal. We would like a short call to shape the brief. Reply with two times that suit you this week.\n\n${me}, for the AI Safety India team` },
  { id: 'org-listed', type: 'org', name: 'Organisation: now listed', subject: 'Your organisation is in the directory',
    body: (f, me) => `Hi ${f},\n\nThank you for sending your organisation. It is now listed in the India AI safety directory: https://aisafetyindia.org/orgs\n\n${me}, for the AI Safety India team` },
  { id: 'blank', type: '', name: 'Blank', subject: 'Your message to AI Safety India', body: (f) => `Hi ${f},\n\n` },
];
export const repliesFor = (type) => REPLIES.filter((x) => !x.type || x.type === type);

export const EGROUPS = ['accepted', 'waitlist', 'rejected', 'interview', 'shortlisted'];
export const toEmail = (apps, s) => apps.filter((a) => a.status === s && !a.emailedAt).sort((x, y) => x.name.localeCompare(y.name));
export const tplFor = (tpls, status) => tpls.find((t) => t.status === status) || tpls.find((t) => !t.status) || tpls[0];
export const defaultTemplates = () => DEFAULT_TPL.map((t) => ({ ...t }));


// ---------- times, in the viewer's own zone (tz undefined), as Mail shows them ----------
const fmtL = (d, tz, o) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(d);
const dayKey = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const okD = (d) => d instanceof Date && !Number.isNaN(+d) && +d > 0;
/** the list time: "11:19" today, "Yesterday", "Saturday" this week, "12 Oct", "12 Oct 2025" */
export function when(d, now, tz) {
  if (!okD(d)) return '';
  const a = dayKey(d, tz);
  const b = dayKey(now || new Date(), tz);
  const diff = Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  if (diff === 0) return fmtL(d, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return fmtL(d, tz, { weekday: 'long' });
  return fmtL(d, tz, { day: 'numeric', month: 'short', ...(a.slice(0, 4) !== b.slice(0, 4) ? { year: 'numeric' } : {}) });
}
/** the sheet's time: "Tue 20 Oct, 11:19" (the year too when it is not this year's) */
export const whenFull = (d, tz, now = new Date()) =>
  okD(d) ? `${fmtL(d, tz, { weekday: 'short', day: 'numeric', month: 'short', ...(dayKey(d, tz).slice(0, 4) !== dayKey(now, tz).slice(0, 4) ? { year: 'numeric' } : {}) })}, ${fmtL(d, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : '';
const dayOnly = (d, tz) => (okD(d) ? fmtL(d, tz, { day: 'numeric', month: 'short' }) : '');

// ---------- the one list ----------
// the answer each form's row shows as its one line of message
const SNIP = { advising: ['stuck', 'done'], volunteer: ['background', 'aiSafety', 'led'], project: ['question', 'title'], org: ['oneLine'], contact: ['message'],
  'hub-join': ['why', 'ideas'], 'group-docs': ['docs', 'group'], 'uni-group': ['plan', 'whyYou'], problem: ['text'] };
export function snippet(s) {
  for (const k of SNIP[s.type] || []) {
    const v = s.answers[k];
    const t = Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : '';
    if (t.trim()) return t.replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  return colVal(s) || 'No message';
}
const hay = (s) => [s.name, s.person, s.email, s.ref, s.city, FT[s.type].label, ...Object.values(s.answers).map((v) => (Array.isArray(v) ? v.join(' ') : String(v ?? '')))].join(' ').toLowerCase();
export const S0 = () => ({ type: '', status: '', q: '', mine: false, sort: 'new' });
/** every submission the list shows. S { type, status, q, mine, sort }: a search looks in every form */
export function inboxRows(subs, S, me) {
  const q = String(S.q || '').trim().toLowerCase();
  const type = q ? '' : S.type || '';
  const newest = (x, y) => y.at - x.at;
  const by = { old: (x, y) => x.at - y.at, name: (x, y) => x.name.localeCompare(y.name), new: (x, y) => (y.status === 'new') - (x.status === 'new') || newest(x, y) };
  return subs
    .filter((s) => !type || s.type === type)
    .filter((s) => (S.status === 'spam' ? s.status === 'spam' : s.status !== 'spam') && (!S.status || S.status === 'spam' || s.status === S.status))
    .filter((s) => (!q || q.split(/\s+/).every((w) => hay(s).includes(w))) && (!S.mine || s.assignee === me?.uid))
    .sort(by[S.sort] || by.new);
}
/** one form's rows (2.11 callers and the CSV of a picked form) */
export const formRows = (subs, type, S, me) => inboxRows(subs, { ...S, type }, me).filter((s) => s.type === type);
/** the filter: All, then each form with messages (and the picked one), with its count of new */
export function filterOpts(subs, cur) {
  const live = subs.filter((s) => s.status !== 'spam');
  const nNew = (l) => l.filter((s) => s.status === 'new').length;
  return [['', 'All', 0], ...Object.keys(FT).filter((t) => t === cur || live.some((s) => s.type === t)).map((t) => [t, FT[t].label, nNew(live.filter((s) => s.type === t))])];
}
const filterBar = (opts, cur) =>
  `<div class="cm-seg ib-filter" role="group" aria-label="Show a form">${opts.map(([v, l, n]) => `<button type="button" data-seg="type" data-v="${esc(v)}" aria-pressed="${v === cur}">${esc(l)}${n ? ` <span class="ib-n">${n}<span class="cm-vh"> new</span></span>` : ''}</button>`).join('')}</div>`;

const ROWST = { in_progress: 'In progress', done: 'Done', spam: 'Spam' };
/** a row: the person and the time / the form, small and gray, and one line of the message. Swipe left: Done or Reopen */
export function renderRow(s, { now, tz, cur } = {}) {
  const isNew = s.status === 'new';
  const sw = s.status === 'spam' ? '' : `<div class="ib-swipe" aria-hidden="true"><button type="button" class="ib-sw" data-act="swipe" data-id="${esc(s.id)}" tabindex="-1">${s.status === 'done' ? 'Reopen' : 'Done'}</button></div>`;
  return `<li class="ib-li${isNew ? ' is-new' : ''}">${sw}<button type="button" class="cm-row ib-row" data-act="sub" data-id="${esc(s.id)}"${cur === s.id ? ' aria-current="true"' : ''}><span class="cm-rb"><span class="cm-tx">`
    + `<span class="ib-l1">${isNew ? '<span class="ib-dot" aria-hidden="true"></span><span class="cm-vh">New: </span>' : ''}<span class="cm-tt">${esc(s.name)}</span>${ROWST[s.status] ? `<span class="ib-st">${ROWST[s.status]}</span>` : ''}<span class="ib-t">${esc(when(s.at, now, tz))}</span></span>`
    + `<span class="cm-ts ib-l2"><span class="ib-form">${esc(FT[s.type].label)}</span> ${esc(snippet(s))}</span></span></span></button></li>`;
}

// ---------- the screen ----------
export const TABS = [['forms', 'Messages'], ['emails', 'Emails'], ['templates', 'Templates']];
export const STATUS_F = [['new', 'Only new'], ['in_progress', 'Only in progress'], ['done', 'Only done'], ['spam', 'Spam']];
const ONLY = { new: 'New only', in_progress: 'In progress only', done: 'Done only', spam: 'Spam' };

/** the page menu of the list (law: rare things in one More menu) */
export function listMenu(subs, S, admin) {
  const anySpam = subs.some((s) => s.status === 'spam');
  const items = [...(S.status ? [{ act: 'status', id: '', label: 'Show everything' }] : []),
    ...STATUS_F.filter(([v]) => v !== S.status && (v !== 'spam' || anySpam)).map(([v, l]) => ({ act: 'status', id: v, label: l })),
    { act: 'mine', label: S.mine ? 'Show everyone’s' : 'Assigned to me' }, { act: 'sort', label: S.sort === 'old' ? 'Newest first' : 'Oldest first' }];
  if (S.type && !S.q) items.push({ act: 'link', label: 'Copy form link' });
  if (admin) items.push({ act: 'csv', label: 'Export CSV' });
  return items;
}

export function renderHome(vm) {
  const { subs, tab } = vm;
  const S = { ...S0(), ...(vm.S || {}) };
  if (tab === 'forms' || !tab) {
    const open = subs.filter((s) => s.status === 'new').length;
    const bits = [open ? `${open} new` : 'Nothing new', S.status ? ONLY[S.status] : '', S.mine ? 'assigned to you' : ''].filter(Boolean);
    const top = `${head('ib-h', 'Inbox', bits.join(' · '), subs.length ? moreMenu(listMenu(subs, S, vm.admin)) : '')}<div class="kit-bar">${seg('tab', TABS, 'forms', 'Show')}</div>`;
    if (!subs.length) return `<div class="cm-pg ib-pg">${top}<section class="cm-sec tight"><p class="cm-empty">No messages yet. They appear here as soon as someone sends a form on the site.</p></section></div>`;
    const list = inboxRows(subs, S, vm.me);
    const q = String(S.q || '').trim();
    const search = `<label class="cm-search kit-q"><span class="cm-vh">Search every form</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input type="search" id="ib-q" value="${esc(S.q || '')}" placeholder="Search every form" autocomplete="off"></label>`;
    const filter = q ? `<p class="cm-small ib-fnote" aria-live="polite">${plural(list.length, 'result')} from every form</p>` : `<div class="kit-bar ib-fbar">${filterBar(filterOpts(subs, S.type), S.type || '')}</div>`;
    const rows = list.map((s) => renderRow(s, { now: vm.now, tz: vm.tz, cur: vm.cur }));
    const body = rows.length ? `<ul class="cm-group ib-list">${rows.join('')}</ul>` : `<p class="cm-empty">Nothing matches.<br><button type="button" class="cm-btn gray" data-act="clear">Show everything</button></p>`;
    return `<div class="cm-pg ib-pg">${top}${search}${filter}<section class="cm-sec tight">${body}</section></div>`;
  }
  const top = `${head('ib-h', 'Inbox', tab === 'emails' ? 'Decision emails to applicants' : 'Saved emails for each decision')}<div class="kit-bar">${seg('tab', TABS, tab, 'Show')}</div>`;
  let body = '';
  if (tab === 'emails') {
    const rows = EGROUPS.map((g) => {
      const k = toEmail(vm.apps, g).length;
      const done = vm.apps.filter((a) => a.status === g && a.emailedAt).length;
      return row({ act: 'egroup', id: g, title: ST[g], line: k ? `${k} not yet emailed · ${done} already emailed` : `All ${done} emailed`, tag: k ? word(`${k} to email`, 'info') : word('Done', 'ok') });
    });
    body = section('', group(rows), vm.testMode ? 'Test mode: no email is sent. Previews show what each person would get.' : 'Each person gets their own copy, with their details filled in.');
  } else {
    body = section('', group(vm.tpls.map((t) => row({ act: 'tpl', id: t.id, title: t.name, line: t.subject }))), vm.admin ? 'Merge fields fill in for each person.' : 'Only admins can change templates.');
  }
  return `<div class="cm-pg ib-pg">${top}${body}</div>`;
}
/** the desktop pane with nothing open (law 15: one sentence) */
export const renderNone = () => '<p class="ib-none">Pick a message to read it here.</p>';

const safeUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
const MAILST = (m) => (!m ? ['Not queued', 'plain'] : m.error ? ['Visible to admins', 'plain'] : m.state === 'SUCCESS' ? ['Delivered', 'ok'] : m.state === 'ERROR' ? ['Not sent', 'bad'] : ['Sending', 'plain']);
// the one other button of the message: Mark done, or the way back
const NEXT = { new: 'done', in_progress: 'done', done: 'in_progress', spam: 'new' };
const NEXTL = { new: 'Mark done', in_progress: 'Mark done', done: 'Reopen', spam: 'Not spam' };
const XICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const QLABEL = { org: 'Listing', project: 'Proposal', volunteer: 'Offer', contact: 'Message' };

/** the message's More menu */
export function subMenu(s, me, admin) {
  const items = [];
  if (s.status !== 'new' && s.status !== 'spam') items.push({ act: 'set', id: 'new', label: 'Mark as new' });
  if (s.status !== 'in_progress' && s.status !== 'spam') items.push({ act: 'set', id: 'in_progress', label: 'Mark in progress' });
  items.push({ act: 'mine', label: s.assignee === me?.uid ? 'Unassign me' : 'Assign to me' }, { act: 'copy', label: 'Copy email address' }, { act: 'copy-link', label: 'Copy link' });
  if (admin) items.push({ act: 'export-one', label: 'Export CSV' });
  if (s.status !== 'spam') items.push({ act: 'spam', label: 'Mark as spam' });
  if (admin) items.push({ act: 'delete', label: 'Delete' });
  return items;
}

export function renderSub(s, vm) {
  if (s.type === 'problem') return renderReport(s, { ...vm, whenFull });
  const { team, me, admin, noting, tz } = vm;
  const Qs = FQ[s.type];
  const a = s.answers;
  const nameOf = (uid) => (!uid ? '' : uid === me?.uid ? `${me.name || 'You'} (you)` : team.find((t) => t.uid === uid)?.name || 'A team member');
  const val = ([, k, how]) => {
    const v = a[k];
    if (how === 'bool') return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : 'Not given';
    if (v == null || v === '') return 'Not given';
    return how === 'role' ? roleName(v) : String(v);
  };
  const about = [row({ title: 'Email', line: s.email || 'Not given' }), ...(s.type === 'org' ? [row({ title: 'Contact', line: s.person })] : []), ...Qs.about.map((q) => (q[2] === 'url' && safeUrl(a[q[1]]) ? `<li><a class="cm-row" href="${esc(safeUrl(a[q[1]]))}" target="_blank" rel="noopener noreferrer"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(q[0])}</span><span class="cm-ts">${esc(String(a[q[1]]).replace(/^https?:\/\//, ''))}</span></span></span><span class="cm-vh"> (opens in a new tab)</span></a></li>` : row({ title: q[0], line: val(q) })))];
  const asked = Qs.ask.filter((q) => s.type !== 'volunteer' || (a[q[1]] != null && a[q[1]] !== '') || ['background', 'courses'].includes(q[1]));
  const qa = asked.map((q) => `<div class="kit-qa"><p class="kit-ql">${esc(q[0])}</p>${q[2] ? `<p>${esc(val(q))}</p>` : richText(a[q[1]])}</div>`).join('');
  const notes = s.notes == null ? '<p class="cm-small kit-pad">Loading notes</p>' : s.notes.map((n) => `<div class="kit-qa"><p class="kit-ql">${esc(n.byName || 'A team member')}${n.at ? ` · ${esc(whenFull(toD(n.at), tz, vm.now))}` : ''}</p>${richText(n.text)}</div>`).join('');
  const nNotes = Array.isArray(s.notes) ? s.notes.length : 0;
  const m1 = MAILST(s.mails?.received);
  const m2 = MAILST(s.mails?.team);
  const handling = section('Handling', `${group([row({ act: 'assign', title: 'Assigned to', line: s.assignee ? nameOf(s.assignee) : 'No one yet' }), row({ act: 'note', title: 'Notes', line: nNotes ? `${plural(nNotes, 'note')} · add one, seen by staff only` : 'Add a note, seen by staff only', chev: false })])}${noting ? `<label class="cm-field" for="ib-note"><span>Note</span><textarea id="ib-note" maxlength="2000" data-autofocus></textarea></label><div class="cm-acts"><button type="button" class="cm-btn gray" data-act="save-note">Save note</button></div>` : ''}${notes ? `<div class="cm-group kit-pad kit-gap">${notes}</div>` : ''}`);
  const body = `${handling}
${qa ? section(QLABEL[s.type] || 'Request', `<div class="cm-group kit-pad">${qa}</div>`) : ''}
${section('About', group(about))}
${section('Emails', group(s.mails === 'hidden' ? [row({ title: 'Instant emails', line: 'Visible to admins' })] : [row({ title: 'Confirmation', tag: word(m1[0], m1[1]) }), row({ title: 'Team notice', tag: word(m2[0], m2[1]) })]))}
${section('Consent', group([row({ title: 'Privacy notice', line: `Agreed${s.agreedAt ? `, ${dayOnly(s.agreedAt, tz)}` : ''}` }), row({ title: 'News by email', line: s.updates ? 'Yes' : 'No' }), row({ title: 'Kept until', line: 'An admin deletes it' }), ...(s.ref ? [row({ title: 'Reference', line: s.ref })] : [])]))}`;
  const lead = [FT[s.type].label, s.city, whenFull(s.at, tz, vm.now), SST[s.status]].filter(Boolean).join(' · ');
  return `<div class="cm-grab" aria-hidden="true"></div><div class="cm-sheet-bar ib-bar">${moreMenu(subMenu(s, me, admin), 'More actions')}<button type="button" class="cm-circ sm" data-close aria-label="Close">${XICON}</button></div>
<h2 id="kit-sh-t" tabindex="-1">${esc(s.name)}</h2><p class="cm-lead">${esc(lead)}</p>
<div class="cm-acts ib-acts"><button type="button" class="cm-btn fill" data-act="reply">Reply</button><button type="button" class="cm-btn gray" data-act="set" data-id="${NEXT[s.status]}">${NEXTL[s.status]}</button></div>
${body}`;
}
/** what the swipe on a row does: Done, or Reopen a done one */
export const swipeTo = (status) => (status === 'done' ? 'in_progress' : status === 'spam' ? null : 'done');
export const nextStatus = (s) => NEXT[s];

export function renderAssign(s, team, me) {
  const opts = [...team.map((t) => [t.uid, t.uid === me?.uid ? `${t.name} (you)` : t.name]), ['', 'No one']];
  return sheet({ title: 'Assign', lead: s.name, body: group(opts.map(([v, l]) => row({ act: 'pick', id: v, title: l, chev: false, tag: (s.assignee || '') === v ? word('Now', 'plain') : '' }))) });
}
export function renderReply(s, vm) {
  const opts = repliesFor(s.type);
  const first = opts[0];
  const note = !vm.admin ? 'Reviewers reply from the team mailbox: this opens your email app.' : vm.testMode ? 'Test mode: no email is sent. This opens your email app; mark the status once you have replied.' : 'Sent from contact@aisafetyindia.org. The reply comes back to the team inbox.';
  const body = `<label class="cm-field" for="rp-tpl"><span>Template</span>${selectHtml({ id: 'rp-tpl', value: first?.id || '', options: opts.map((x) => [x.id, x.name]) })}</label>
${group([row({ title: 'To', line: `${s.person}, ${s.email}` })])}
<label class="cm-field" for="rp-s"><span>Subject</span><input id="rp-s" maxlength="200" value="${esc(first.subject)}"></label>
<label class="cm-field" for="rp-b"><span>Message</span><textarea id="rp-b" maxlength="20000" rows="9">${esc(first.body(s.f, vm.meFirst))}</textarea></label>
<label class="kit-check"><input type="checkbox" id="rp-prog"${s.status === 'new' ? ' checked' : ''}> Mark In progress when sent</label>`;
  return sheet({ title: `Reply to ${s.f}`, lead: note, body, primary: { act: 'send', label: vm.admin && !vm.testMode ? 'Send reply' : 'Open email app' } });
}
export function renderDelete(s) {
  return sheet({ title: `Delete ${s.name}?`, lead: `The ${FT[s.type].one} and its notes are removed for good. This cannot be undone.`, primary: { act: 'confirm-delete', label: 'Delete for good' }, secondary: { act: 'cancel', label: 'Cancel' } });
}

/** Email N people: the template, and a preview for each person */
export function renderBulk(vm) {
  const { list, tpls, tplId, cur, cohorts, me, group: g, testMode } = vm;
  const t = tpls.find((x) => x.id === tplId) || tplFor(tpls, g);
  const a = list[cur];
  const n = list.length;
  if (!n) return sheet({ title: `${ST[g]}, everyone emailed`, lead: `${ST[g]} applicants appear here until they get an email.` });
  const v = mergeVals(a, cohorts, me);
  const body = `<label class="cm-field" for="b-tpl"><span>Template</span>${selectHtml({ id: 'b-tpl', value: t.id, options: tpls.map((x) => [x.id, x.name]) })}</label>
<div class="kit-step"><span class="cm-small" aria-live="polite">Preview ${cur + 1} of ${n}: ${esc(a.name)}</span><span><button type="button" class="cm-circ sm" data-act="prev" aria-label="Previous person"${cur === 0 ? ' disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><button type="button" class="cm-circ sm" data-act="next" aria-label="Next person"${cur >= n - 1 ? ' disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></span></div>
<div class="kit-prev"><b>${esc(merge(t.subject, v))}</b>\nTo ${esc(a.email)}\n\n${esc(merge(t.body, v))}</div>`;
  return sheet({ title: `Email ${plural(n, 'person', 'people')}`, lead: testMode ? 'Test mode: no email is sent. Previews show what each person would get.' : 'Each person gets their own copy, with their details filled in. Statuses stay as they are.', body, primary: { act: 'send', label: `Send to ${plural(n, 'person', 'people')}` }, secondary: { act: 'schedule', label: 'Schedule' } });
}
export const SCHED = ['Tomorrow, 09:00', 'Thursday, 09:00', 'Monday, 09:00'];
export const renderSchedule = () => sheet({ title: 'Schedule', lead: 'India time.', body: group(SCHED.map((x) => row({ act: 'when', id: x, title: x, chev: false }))) });

export function renderTemplate(t, vm) {
  const ro = vm.admin ? '' : ' readonly';
  const sample = vm.sample;
  const body = `<label class="cm-field" for="t-sub"><span>Subject</span><input id="t-sub" maxlength="200" value="${esc(t.subject)}"${ro}></label>
<label class="cm-field" for="t-body"><span>Message</span><textarea id="t-body" maxlength="20000" rows="10"${ro}>${esc(t.body)}</textarea></label>
${vm.admin ? `<div class="kit-bar"><div class="cm-seg" role="group" aria-label="Insert a merge field">${MERGE_FIELDS.map((f) => `<button type="button" data-act="field" data-v="${esc(f)}">${esc(f.replace('_', ' '))}</button>`).join('')}</div></div>` : ''}
<p class="cm-small">Preview for ${esc(sample.name)}</p><div class="kit-prev" id="t-prev"></div>`;
  return sheet({ title: t.name, lead: t.status ? `Offered for the ${ST[t.status]} group in Emails.` : 'Sent by hand from Emails.', body, primary: vm.admin ? { act: 'save-tpl', label: 'Save template' } : null, secondary: vm.admin ? { act: 'dup-tpl', label: 'Duplicate' } : null });
}
export const previewText = (t, vals) => `<b>${esc(merge(t.subject, vals))}</b>\n\n${esc(merge(t.body, vals))}`;
export const subCsv = (list, nameOf) => {
  const keys = [...new Set(list.flatMap((s) => Object.keys(s.answers)))].sort();
  return [['Reference', 'Received', 'Status', 'Name', 'Email', 'Assigned', ...keys], ...list.map((s) => [s.ref, s.at.toISOString(), SST[s.status], s.person, s.email, nameOf(s.assignee), ...keys.map((k) => s.answers[k])])];
};
