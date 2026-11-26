// The new Admin (v3), Team. The screen answers one question: "who can do what?" (MINIMALISM-GUIDE.md, 19 Nov 2026).
//
//   FACES      the team as a row of faces, seven at most, then "All N". One face is picked at a time.
//   ONE FACE   the name (the one big thing), one quiet line with the role, then what they can do:
//              an operator: the six common powers as switches for the cohort in the switcher, then "All powers"
//              a reviewer:  Can shortlist, and Role
//              an admin:    Role
//              an invite:   Copy invite link (the one action), Role, and Cancel the invite
//              then one row "About <first name>" that folds the facts, and "Remove access" as the last quiet row.
//   ALL POWERS a page of its own: every power of the old Admin, one group open at a time, each with
//              "All cohorts | <Cohort> only"; then the preset and the future cohorts switch.
//   SHEETS     Invite someone, Change role, and the one question before access is removed (sheetHtml, a <dialog>).
//
// Pure string building, no DOM: every value goes through esc() (src/static/esc.js, passed in with useEscape).
// The rules of who may change whom are the old Admin's: team.logic.js canGrant and canRemove (the callables' checkPair)
// for operators; firebase/firebase-team.js and the TEAM block of firestore.rules for owners, admins and reviewers.
// The taps, data and saves are in team.client.js beside this file. Styles: team.css.

import { ALL, FUTURE, POWER_GROUPS, POWER_INFO, PRESETS, canGrant, canRemove, presetChoices, viewOf } from '../admin-v2/team.logic.js';
import { faceHtml as face } from './parts/face.js';
import { selectHtml } from '../ui/select.js';
import { maskEmail } from './team.invitelink.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/team.view.js: call useEscape(esc) first');
};

// ---------- words ----------

/** The six powers drawn as switches on a person, in plain words. */
export const COMMON = Object.freeze([
  { power: 'review', label: 'Read applications', help: 'Open and score them' },
  { power: 'decide', label: 'Decide and send letters', help: 'Accept, waitlist or decline' },
  { power: 'attendance', label: 'Mark attendance', help: 'Correct who came to a class' },
  { power: 'sessions', label: 'Move classes', help: 'Change a date or a group' },
  { power: 'emails', label: 'Send emails', help: 'Write to people in the cohort' },
  { power: 'groups', label: 'Change groups', help: 'Place and move people' },
]);

// "class", never "session" (the plan's words rule); the power itself is unchanged
const PLAIN = { sessions: { label: 'Classes and calendar', help: 'Move, add, skip, substitutes' } };
const GROUP_WORDS = { people: 'People and classes' };

/** Every power's words: the six above as drawn, the rest as the old Admin says them. */
export const WORDS = Object.freeze(
  Object.fromEntries(Object.keys(POWER_INFO).map((p) => [p, COMMON.find((c) => c.power === p) || PLAIN[p] || POWER_INFO[p]])),
);

export const ROLE_WORDS = { owner: 'Owner', admin: 'Admin', operator: 'Operator', reviewer: 'Reviewer' };
export const ROLE_HELP = {
  operator: 'Only the powers you switch on',
  reviewer: 'Reads and scores applications',
  admin: 'Everything, in every cohort',
};
const ROLE_ORDER = { owner: 0, admin: 1, operator: 2, reviewer: 3 };
const firstName = (s) => String(s || '').trim().split(/\s+/)[0] || '';
const nameOf = (f) => f.name || f.email || 'Someone';
const shortOf = (f) => firstName(f.name) || String(f.email || '').split('@')[0] || 'them';

/** How many faces show before "All N". */
export const FACE_LIMIT = 7;

// ---------- the faces ----------

/**
 * Everyone the viewer may see, as faces. me: listOperators' me {uid, admin}; who: firebase-team whoAmI() (source
 * 'owner' for the owner) or null; operators: listOperators' rows; members, invites: firebase-team listTeam() (an admin
 * only; operators in it are left out, they come from listOperators). The viewer is always one face, marked you.
 */
export function facesOf({ me = {}, who = null, operators = [], members = [], invites = [] } = {}) {
  const out = [];
  const meUid = me.uid || who?.uid || '';
  for (const m of members) {
    if (!['owner', 'admin', 'reviewer'].includes(m.role)) continue;
    const mine = m.uid === meUid;
    const role = mine && who?.source === 'owner' ? 'owner' : m.role;
    out.push({ key: `st:${m.uid}`, kind: 'staff', uid: m.uid, role, you: mine, name: m.name || '', email: m.email || '', canShortlist: m.canShortlist === true, addedBy: m.addedBy || '', at: m.at || null });
  }
  for (const o of operators) {
    if (out.some((f) => f.uid === o.uid)) continue;
    out.push({ key: `op:${o.uid}`, kind: 'operator', uid: o.uid, role: 'operator', you: o.uid === meUid, name: o.name || '', email: o.email || '', addedBy: o.addedBy || '', at: o.at || null, twoStep: o.twoStep, lastActiveAt: o.lastActiveAt ?? null, powers: o.powers || {}, grants: o.grants || {} });
  }
  if (meUid && !out.some((f) => f.uid === meUid)) {
    const role = who?.source === 'owner' ? 'owner' : me.admin ? 'admin' : 'operator';
    out.push({ key: 'me', kind: 'you', uid: meUid, role, you: true, name: who?.name || me.name || '', email: who?.email || '' });
  }
  out.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || (b.you === true) - (a.you === true) || nameOf(a).localeCompare(nameOf(b)));
  for (const i of invites) {
    out.push({ key: `inv:${i.email}`, kind: 'invite', uid: '', role: i.role, email: i.email, name: i.name || '', canShortlist: i.canShortlist === true, addedBy: i.invitedBy || '', at: i.at || null });
  }
  return out;
}

/** firebase-team's adminCount: staff documents with role admin (and owner documents when owners live in staff). */
export const adminCount = (members = [], ownerFromStaff = false) => members.filter((m) => m.role === 'admin' || (ownerFromStaff && m.role === 'owner')).length;

/**
 * What the viewer may do to one owner, admin or reviewer: exactly what firestore.rules (staff, invites) and
 * firebase-team.js let through, so the screen never offers what the server refuses. viewerAdmin: listOperators' me.admin.
 */
export function staffCan(viewerAdmin, face, members = [], ownerFromStaff = false) {
  const none = { shortlist: false, makeAdmin: false, makeReviewer: false, remove: false, withdraw: false, why: '' };
  if (!viewerAdmin) return { ...none, why: 'Only an admin changes admins and reviewers.' };
  if (face.kind === 'invite') return { ...none, withdraw: true };
  if (face.you) return { ...none, why: 'You can not change yourself. Someone else on the team must do it.' };
  if (face.role === 'owner') return { ...none, why: 'Only the owner script changes an owner.' };
  const lastAdmin = face.role === 'admin' && adminCount(members, ownerFromStaff) <= 1;
  return {
    shortlist: face.role === 'reviewer',
    makeAdmin: face.role === 'reviewer',
    makeReviewer: face.role === 'admin' && !lastAdmin,
    remove: !lastAdmin,
    withdraw: false,
    why: lastAdmin ? 'The team needs one admin. Make someone else an admin first.' : '',
  };
}

/**
 * Why a power's switch is locked for this viewer, or '' (the old Admin's lockReason, the same checks).
 * person: {powers, grants}; choice: the draft's choice for the power.
 */
export function lockReason({ me = {}, person = {}, power, choice = 'off', cohort = {}, cohorts = [] }) {
  const was = viewOf(person.powers || {}, cohort.id, cohorts).choices[power];
  if (!cohort.open) return "This cohort's team access has ended.";
  if (was !== 'off' && !me.admin && !canRemove(me, person, power, was === 'all' ? FUTURE : cohort.id)) return 'Granted by someone else. Ask an admin.';
  if (choice === 'off' && !canGrant(me, power, cohort.id)) return 'You do not hold this power.';
  return '';
}

/** May the viewer pick "All cohorts" for this power (the old Admin's allOk)? */
export const allOk = (me, power, future, cohorts = []) => canGrant(me, power, future ? FUTURE : ALL) && cohorts.some((c) => c.open);

/** How many powers are on in the draft. */
export const countOn = (choices = {}) => Object.values(choices).filter((c) => c && c !== 'off').length;

/**
 * Where a new operator can start, for the Invite sheet: each preset of the old Admin, cut down to what the viewer may
 * hand out (a preset only switches on what you hold). When no preset leaves anything, the powers the viewer holds in
 * this cohort. [{ id, label, help, choices }], choices as presetChoices gives them.
 */
export function inviteStarts(me = {}, cohortId = '') {
  const cut = (want) => Object.fromEntries(Object.entries(want).map(([p, c]) => [p, c !== 'off' && canGrant(me, p, c === 'all' ? ALL : cohortId) ? c : 'off']));
  const out = PRESETS.map((p) => ({ id: p.id, label: p.label, help: p.help, choices: cut(presetChoices(p.id)) })).filter((p) => countOn(p.choices) > 0);
  if (out.length) return out;
  const mine = cut(Object.fromEntries(Object.keys(presetChoices('')).map((p) => [p, 'cohort'])));
  return countOn(mine) ? [{ id: 'mine', label: 'The powers you hold', help: 'In this cohort', choices: mine }] : [];
}

// ---------- small parts ----------

const P = {
  chev: '<path d="M9 5l7 7-7 7" stroke-width="2.4"/>',
  down: '<path d="M5 9l7 7 7-7" stroke-width="2.4"/>',
  back: '<path d="M15 5l-7 7 7 7" stroke-width="2.4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" stroke-width="2"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" stroke-width="2"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[k]}</svg>`;

const sw = (attrs, on, labelId, dis) =>
  `<button type="button" role="switch" class="tm-sw" ${attrs} aria-checked="${on ? 'true' : 'false'}" aria-labelledby="${esc(labelId)}"${dis ? ' disabled' : ''}><span></span></button>`;

const idOf = (s) => String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_');

/** What a person can do, in a few words, for the "Can do" column: an operator's powers in this cohort are counted. */
export function canDoWords(f, ctx = {}) {
  if (f.kind === 'invite') return 'Joins when they sign in';
  if (f.role === 'operator') {
    if (!ctx.cohort?.id) return ROLE_HELP.operator;
    const n = countOn(viewOf(f.powers || {}, ctx.cohort.id, ctx.cohorts || []).choices);
    return n ? `${n} ${n === 1 ? 'power' : 'powers'} in ${ctx.cohort.name || 'this cohort'}` : `No powers in ${ctx.cohort.name || 'this cohort'}`;
  }
  if (f.role === 'reviewer') return f.canShortlist ? 'Reads, scores and shortlists' : ROLE_HELP.reviewer;
  return ROLE_HELP[f.role] || ROLE_HELP.admin;
}

/** One person, one 36 px row of the team table: their face (never initials), name, role, what they can do. A click picks
 *  them (their powers open under the table); the right-click menu holds the rest (team.client.js). */
function faceHtml(f, sel, ctx) {
  const on = f.key === sel;
  const role = f.kind === 'invite' ? `Invited, ${String(ROLE_WORDS[f.role] || f.role).toLowerCase()}` : f.you ? `${ROLE_WORDS[f.role]}, you` : ROLE_WORDS[f.role];
  const can = canDoWords(f, ctx);
  return `<li><button type="button" class="tm-tr${on ? ' on' : ''}${f.kind === 'invite' ? ' wait' : ''}" data-face="${esc(f.key)}" data-ctx="person"${f.email ? ` data-email="${esc(f.email)}"` : ''} data-kind="${esc(f.kind)}"${f.you ? ' data-you="1"' : ''} aria-pressed="${on}" aria-label="${esc(`${nameOf(f)}, ${role}. ${can}`)}"><span class="tm-nm"><i aria-hidden="true">${face({ uid: f.uid || f.key, photo: f.photo }, { size: 24, cls: 'tm-face-img' })}</i><b>${esc(nameOf(f))}</b></span><span class="tm-rl">${esc(role)}</span><span class="tm-cd">${esc(can)}</span></button></li>`;
}

/** The team as one compact table: everyone, never "n more" (owner rule, 24 Nov 2026). `all` is kept for old callers;
 *  ctx ({ cohort, cohorts }) lets the table count an operator's powers. */
export function facesHtml(faces, sel, all = false, ctx = {}) {
  need();
  void all;
  return `<div class="tm-tbl" role="group" aria-label="The team"><div class="tm-th" aria-hidden="true"><span>Name</span><span>Role</span><span>Can do</span></div><ul class="tm-faces">${faces.map((f) => faceHtml(f, sel, ctx)).join('')}</ul></div>`;
}

const status = (vm) => (vm.error ? `<p class="tm-err" role="alert">${esc(vm.error)}</p>` : '');
/** After a save: one quiet line, what changed and when. */
const logHtml = (vm) => (vm.log ? `<p class="tm-done" role="status">${esc(`${vm.log.line}. ${vm.log.when}.`)}${vm.log.revoked ? ' Their sign-ins ended at once.' : ''}</p>` : '');

/** A row that is one button: a label, an optional quiet line, one thing on the right, a chevron. */
function actRow({ act, label, help = '', end = '', attrs = '', icon = 'chev', quiet = false }) {
  return `<li class="ax-row plain tm-actrow"><button type="button" class="tm-act${quiet ? ' tm-quiet' : ''}" data-act="${esc(act)}"${attrs}><span><b>${esc(label)}</b>${help ? `<p>${esc(help)}</p>` : ''}</span>${end ? `<span class="ax-end">${esc(end)}</span>` : ''}${icon ? ic(icon) : ''}</button></li>`;
}

/** A row with a switch. */
function switchRow({ id, label, help, on, attrs, lock, sub = false }) {
  return `<li class="ax-row plain tm-pw${lock ? ' locked' : ''}${sub ? ' tm-sub' : ''}"><div><b id="${esc(id)}">${esc(label)}</b><p>${lock ? `${ic('lock')}${esc(lock)}` : esc(help)}</p></div>${sw(attrs, on, id, Boolean(lock))}</li>`;
}

/** "About Neha": one row that folds the facts. rows: [[label, value]]; empty values are left out. */
function aboutRows(vm, rows) {
  const open = vm.about === true;
  const head = actRow({ act: 'about', label: `About ${shortOf(vm.face)}`, attrs: ` aria-expanded="${open}"`, icon: open ? 'down' : 'chev' });
  const facts = open
    ? rows.filter(([, v]) => v).map(([k, v]) => `<li class="ax-row plain tm-fact"><span>${esc(k)}</span><span class="ax-end">${esc(v)}</span></li>`).join('')
    : '';
  return head + facts;
}

// ---------- one operator ----------

function commonSwitches(vm) {
  return COMMON.map((c) => {
    const choice = vm.draft.choices[c.power] || 'off';
    return switchRow({
      id: `tm-c-${c.power}`,
      label: c.label,
      help: choice === 'all' ? 'On in all cohorts' : c.help,
      on: choice !== 'off',
      attrs: `data-act="toggle" data-power="${esc(c.power)}"`,
      lock: lockReason({ me: vm.me, person: vm.face, power: c.power, choice, cohort: vm.cohort, cohorts: vm.cohorts }),
    });
  }).join('');
}

function operatorBody(vm) {
  const f = vm.face;
  const n = countOn(vm.draft.choices);
  const last = vm.removable ? actRow({ act: 'ask-remove', label: 'Remove access', icon: '', quiet: true }) : '';
  return `<h2 class="ax-gh" id="tm-can">${esc(`Can do in ${vm.cohort.name}`)}</h2>
    <ul class="ax-group" aria-labelledby="tm-can">${commonSwitches(vm)}${actRow({ act: 'powers', label: 'All powers', end: n ? `${n} on` : '' })}</ul>
    <ul class="ax-group tm-gap">${aboutRows(vm, [['Email', f.email], ['Added by', vm.addedBy], ['2-step sign-in', f.twoStep === 'secondFactor' ? 'On' : 'Not set up'], ['Last active', vm.lastActive]])}${last}</ul>`;
}

// ---------- one owner, admin or reviewer ----------

function staffBody(vm) {
  const f = vm.face;
  const can = vm.can;
  const rows = [];
  if (f.role === 'reviewer' && can.shortlist) rows.push(switchRow({ id: 'tm-shortlist', label: 'Can shortlist', help: 'Move an application to the shortlist', on: vm.draft.canShortlist === true, attrs: 'data-act="shortlist"' }));
  if (can.makeAdmin || can.makeReviewer) rows.push(actRow({ act: 'ask-role', label: 'Role', end: ROLE_WORDS[f.role] }));
  else if (can.why && !f.you && vm.me.admin) rows.push(`<li class="ax-row plain"><div><b>Role</b><p>${esc(can.why)}</p></div><span class="ax-end">${esc(ROLE_WORDS[f.role])}</span></li>`);
  const last = can.remove ? actRow({ act: 'ask-remove', label: 'Remove access', icon: '', quiet: true }) : '';
  return `${rows.length ? `<ul class="ax-group tm-top">${rows.join('')}</ul>` : ''}
    <ul class="ax-group ${rows.length ? 'tm-gap' : 'tm-top'}">${aboutRows(vm, [['Email', f.email], ['Added by', vm.addedBy], ['Added', vm.since], ['Can shortlist', f.role === 'reviewer' && !can.shortlist ? (f.canShortlist ? 'Yes' : 'No') : '']])}${last}</ul>`;
}

function inviteBody(vm) {
  const f = vm.face;
  const can = vm.can;
  // the one action: a one-time link the admin sends themselves (the server makes it; Copy invite link, 25 Nov 2026)
  const link = can.withdraw
    ? `<ul class="ax-group tm-top">${actRow({ act: 'copy-link', label: vm.linkBusy ? 'Making the link' : 'Copy invite link', help: `Send it yourself. It works once, for ${maskEmail(f.email)}, for 7 days.`, icon: 'link', attrs: vm.linkBusy ? ' aria-busy="true"' : '' })}</ul>`
    : '';
  const role = can.withdraw ? `<ul class="ax-group ${link ? 'tm-gap' : 'tm-top'}">${actRow({ act: 'ask-role', label: 'Role', end: ROLE_WORDS[f.role] || f.role })}</ul>` : '';
  const last = can.withdraw ? actRow({ act: 'ask-remove', label: 'Cancel the invite', icon: '', quiet: true }) : '';
  return `${link}${role}<ul class="ax-group ${role || link ? 'tm-gap' : 'tm-top'}">${aboutRows(vm, [['Email', f.email], ['Invited by', vm.addedBy], ['Invited', vm.since], ['Can shortlist', f.role === 'reviewer' ? (f.canShortlist ? 'Yes' : 'No') : '']])}${last}</ul>`;
}

// ---------- the person, under the faces ----------

/** The one quiet line under the name: the role, and since when. */
export function whoLine(vm) {
  const f = vm.face;
  const role = ROLE_WORDS[f.role] || 'On the team';
  if (f.kind === 'invite') return `Invited as ${role.toLowerCase()}${vm.since ? ` on ${vm.since}` : ''}. Send them their invite link, or they join when they sign in with this email.`;
  if (f.you) return `${role}. This is you, so someone else changes your access.`;
  return `${role}${vm.since ? `, since ${vm.since}` : ''}`;
}

export function personHtml(vm) {
  need();
  const f = vm.face;
  let body = '';
  if (f.kind === 'operator' && !f.you) body = operatorBody(vm);
  else if (f.kind === 'invite') body = inviteBody(vm);
  else body = staffBody(vm);
  return `<div class="tm-whois"><h1 id="tm-h" tabindex="-1">${esc(nameOf(f))}</h1><p>${esc(whoLine(vm))}</p>${logHtml(vm)}</div>${status(vm)}${body}`;
}

// ---------- all powers ----------

function powerRow(vm, power) {
  const w = WORDS[power];
  const choice = vm.draft.choices[power] || 'off';
  const on = choice !== 'off';
  const lock = lockReason({ me: vm.me, person: vm.face, power, choice, cohort: vm.cohort, cohorts: vm.cohorts });
  const id = `tm-p-${idOf(power)}`;
  // where a switched on power reaches: the kit menu (ui/select.js), "Cohort 2 only" or "All cohorts" (owner, 25 Nov 2026)
  const seg = on
    ? selectHtml({ cls: 'tm-input tm-where', label: `${w.label}: where`, value: choice, disabled: Boolean(lock), data: { in: 'scope', power }, options: [{ value: 'cohort', label: `${vm.cohort.name} only` }, { value: 'all', label: 'All cohorts', disabled: !allOk(vm.me, power, vm.draft.future, vm.cohorts) && choice !== 'all' }] })
    : '';
  return `<li class="ax-row plain tm-pw tm-prow tm-sub${lock ? ' locked' : ''}"><div><b id="${id}">${esc(w.label)}</b><p>${lock ? `${ic('lock')}${esc(lock)}` : esc(w.help)}</p></div>${seg}${sw(`data-act="toggle" data-power="${esc(power)}"`, on, id, Boolean(lock))}</li>`;
}

/** The group that is open on All powers: the one asked for, else the first. */
export const openGroup = (vm) => (POWER_GROUPS.some((g) => g.id === vm.group) ? vm.group : vm.group === '' ? '' : POWER_GROUPS[0].id);

export function powersHtml(vm) {
  need();
  const f = vm.face;
  const open = openGroup(vm);
  const groups = POWER_GROUPS.map((g) => {
    const n = g.powers.filter((p) => (vm.draft.choices[p] || 'off') !== 'off').length;
    const isOpen = g.id === open;
    const head = actRow({ act: 'group', label: GROUP_WORDS[g.id] || g.label, end: n ? `${n} on` : '', attrs: ` data-group="${esc(g.id)}" aria-expanded="${isOpen}"`, icon: isOpen ? 'down' : 'chev' });
    return head + (isOpen ? g.powers.map((p) => powerRow(vm, p)).join('') : '');
  }).join('');
  const presets = [['', 'None'], ...PRESETS.map((p) => [p.id, p.label])];
  const futureOk = canGrant(vm.me, 'inviteOperators', FUTURE);
  const start = `<ul class="ax-group tm-gap">
    <li class="ax-row plain tm-field"><label class="tm-k" for="tm-preset">Start from a preset</label>${selectHtml({ id: 'tm-preset', cls: 'tm-input tm-select', data: { in: 'preset' }, value: vm.draft.preset || '', options: presets })}</li>
    ${switchRow({ id: 'tm-future', label: 'Future cohorts too', help: 'All cohorts then covers cohorts not made yet', on: vm.draft.future === true, attrs: 'data-act="future"', lock: futureOk ? '' : 'Only an admin, or an operator with Invite operators for all cohorts.' })}
  </ul>`;
  return `<div class="tm-whois"><h1 id="tm-h" tabindex="-1">All powers</h1><p>${esc(`What ${shortOf(f)} can do in ${vm.cohort.name}`)}</p>${logHtml(vm)}</div>${status(vm)}
    <ul class="ax-group tm-top">${groups}</ul>${start}${vm.note ? `<p class="tm-note">${esc(vm.note)}</p>` : ''}`;
}

// ---------- the sheets ----------

const sheetErr = (s) => (s.error ? `<p class="tm-err" role="alert">${esc(s.error)}</p>` : '');
const sheetButtons = (s, act, label) =>
  `<div class="tm-sheet-b"><button type="button" class="p-button tm-btn" data-act="sheet-close">Cancel</button><button type="button" class="p-button p-button-primary tm-btn" data-act="${esc(act)}"${s.busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${esc(s.busy ? 'Working' : label)}</button></div>`;

/** Role as a short list of choices: one word and one quiet line each. roles: [{ id, off }]. */
function rolePicks(roles, cur) {
  return `<fieldset class="tm-picks"><legend class="vh">Role</legend>${roles
    .map((r) => `<label class="tm-pick"><input type="radio" name="tm-role" value="${esc(r.id)}" data-in="role"${r.id === cur ? ' checked' : ''}${r.off ? ' disabled' : ''}><span><b>${esc(ROLE_WORDS[r.id])}</b><small>${esc(ROLE_HELP[r.id])}</small></span></label>`)
    .join('')}</fieldset>`;
}

function inviteSheet(vm) {
  const s = vm.sheet;
  const staff = s.role === 'admin' || s.role === 'reviewer';
  const starts = vm.starts || [];
  const start = s.role === 'operator' && starts.length
    ? `<label class="tm-lab" for="tm-start">Start with</label>${selectHtml({ id: 'tm-start', cls: 'tm-input', data: { in: 'start' }, value: s.start || '', options: starts.map((p) => [p.id, `${p.label}: ${p.help.toLowerCase()}`]) })}`
    : '';
  // one wording for every role, and it says how the person gets in (first-run test 25 Nov 2026: "No email is sent"
  // left the founder with nothing to tell them). After an admin or reviewer invite, the invite's own page offers Copy
  // invite link (owner yes 25 Nov 2026); an invite email is still an open question in docs/build/FIRST-RUN-TEST.md
  const line = 'Nothing is emailed from here. Tell them to sign in to this Admin with this email address; they are in as soon as they do. You can change their role or powers after.';
  return `<h2 id="tm-sheet-h" tabindex="-1">Invite someone</h2>
    <label class="tm-lab" for="tm-email">Email</label><input class="tm-input" id="tm-email" type="email" autocomplete="off" spellcheck="false" value="${esc(s.email || '')}" data-in="email" data-autofocus>
    ${staff ? `<label class="tm-lab" for="tm-name">Name</label><input class="tm-input" id="tm-name" type="text" maxlength="100" autocomplete="off" value="${esc(s.name || '')}" data-in="name">` : ''}
    ${rolePicks((vm.roles || ['operator']).map((id) => ({ id })), s.role)}
    ${s.role === 'reviewer' ? `<div class="tm-sheet-row"><span id="tm-new-shortlist">Can shortlist</span>${sw('data-act="sheet-shortlist"', s.canShortlist === true, 'tm-new-shortlist', false)}</div>` : ''}
    ${start}<p class="tm-sheet-note">${esc(line)}</p>${sheetErr(s)}
    ${sheetButtons(s, 'invite-go', 'Invite')}`;
}

function roleSheet(vm) {
  const s = vm.sheet;
  const f = vm.face;
  const invite = f.kind === 'invite';
  const roles = ['admin', 'reviewer'].map((id) => ({ id, off: !invite && id !== f.role && !(id === 'admin' ? vm.can.makeAdmin : vm.can.makeReviewer) }));
  return `<h2 id="tm-sheet-h" tabindex="-1">${esc(`Role for ${shortOf(f)}`)}</h2>${rolePicks(roles, s.role)}
    ${invite && s.role === 'reviewer' ? `<div class="tm-sheet-row"><span id="tm-new-shortlist">Can shortlist</span>${sw('data-act="sheet-shortlist"', s.canShortlist === true, 'tm-new-shortlist', false)}</div>` : ''}
    ${sheetErr(s)}${sheetButtons(s, 'role-go', 'Change role')}`;
}

function removeSheet(vm) {
  const s = vm.sheet;
  const f = vm.face;
  let title = `Remove ${nameOf(f)}?`;
  let line = 'Their access ends at once. Their past actions stay in the log.';
  let button = 'Remove access';
  let reason = '';
  if (f.kind === 'invite') {
    title = `Cancel the invite for ${f.email}?`;
    line = 'The invite stops working. You can invite them again later.';
    button = 'Cancel the invite';
  } else if (f.kind === 'operator') {
    line = vm.me.admin ? 'Every power goes and their sign-ins end at once. Their past actions stay in the log.' : 'The powers you gave go and their sign-ins end at once. Powers given by others stay.';
    reason = `<label class="tm-lab" for="tm-reason">Reason, kept in the log</label><input class="tm-input" id="tm-reason" type="text" maxlength="1000" autocomplete="off" value="${esc(s.reason || '')}" data-in="reason">`;
  }
  return `<h2 id="tm-sheet-h" tabindex="-1">${esc(title)}</h2><p>${esc(line)}</p>${reason}${sheetErr(s)}
    <div class="tm-sheet-b"><button type="button" class="p-button tm-btn" data-act="sheet-close" data-autofocus>${f.kind === 'invite' ? 'Keep it' : 'Cancel'}</button><button type="button" class="p-button p-button-primary tm-btn" data-act="remove-go"${s.busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${esc(s.busy ? 'Working' : button)}</button></div>`;
}

/** What goes inside the one <dialog>: '' when no sheet is open. vm.sheet: { kind: 'invite' | 'role' | 'remove', ... }. */
export function sheetHtml(vm) {
  need();
  const s = vm.sheet;
  if (!s) return '';
  if (s.kind === 'invite') return inviteSheet(vm);
  if (!vm.face) return '';
  if (s.kind === 'role') return roleSheet(vm);
  if (s.kind === 'remove') return removeSheet(vm);
  return '';
}

// ---------- the page ----------

/** The whole page inside the frame's main area. vm.view: 'loading' | 'message' | 'person' | 'powers'. */
export function renderPage(vm) {
  need();
  if (vm.view === 'loading') return '<div class="ax-inner tm" aria-busy="true"><h1 class="vh">Team</h1><p class="ax-group ax-empty" role="status">Loading the team</p></div>';
  if (vm.view === 'message') {
    return `<div class="ax-inner tm"><h1 class="vh" id="tm-h" tabindex="-1">Team</h1><div class="ax-group ax-empty" role="alert"><p>${esc(vm.error || 'Something went wrong. Try again.')}</p><button type="button" class="p-button tm-btn" data-act="retry">Try again</button></div></div>`;
  }
  if (vm.view === 'powers' && vm.face) return `<div class="ax-inner tm">${powersHtml(vm)}</div>`;
  // the person opens in a side panel beside the table (declutter review 25 Nov 2026), never under it pushing the page
  // the phone's large title at rest (PHONE-REVIEW-ROUND-2 item 7); on a computer the toolbar says Team and this is for screen readers
  const list = `<h1 class="tm-plt">Team</h1>${facesHtml(vm.faces, vm.face?.key || '', vm.allFaces === true, { cohort: vm.cohort, cohorts: vm.cohorts })}`;
  if (!vm.face) return `<div class="ax-inner tm">${list}${status(vm)}</div>`;
  return `<div class="ax-inner tm tm-split"><div class="tm-list">${list}</div><aside class="tm-side" aria-labelledby="tm-h"><button type="button" class="tm-pback" data-act="list">${ic('back')}<span>Team</span></button>${personHtml(vm)}</aside></div>`;
}

/** The toolbar: one main button. Invite someone; or, while a change waits, Cancel and Save changes. */
export function barHtml(vm) {
  need();
  if (!['person', 'powers'].includes(vm.view)) return '';
  if (vm.dirty) {
    return `<button type="button" class="p-toolbar-btn p-toolbar-text-btn tm-cancel" data-act="cancel">Cancel</button>
    <button type="button" class="p-button p-button-primary tm-btn tm-main" data-act="save"${vm.busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${esc(vm.busy ? 'Saving' : 'Save changes')}</button>`;
  }
  // on a phone Invite someone is the shared round plus low on the right (ui/phone.css pt-fab), as on Calendar and Projects
  return vm.canInvite ? '<button type="button" class="p-button p-button-primary tm-btn tm-main pt-fab" data-act="invite">Invite someone</button>' : '';
}

/** Beside the title: Back to the person while All powers is open; nothing else (the faces are the team). */
export function subHtml(vm) {
  need();
  if (vm.view === 'powers' && vm.face) return `<button type="button" class="tm-back" data-act="back">${ic('back')}<span>${esc(shortOf(vm.face))}</span></button>`;
  return '';
}
