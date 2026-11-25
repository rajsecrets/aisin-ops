// AISIN Docs views: the sheets (Share, and New for admins). Built as DOM nodes; user text goes in through textContent (h()).
// Approved design: mockups/aisin-suite/v3/docs (share.html).

import { dayLabel } from './docs.model.js';
import { h, icon, menuPick, time } from './docs.view.shared.js';

// ---------- share sheet ----------

export function shareSheet({ doc, me, link, canChangeRoles, groupLabel }) {
  const seg = (label, roles, current, attrs) =>
    h('div', { class: 'segmented', role: 'group', 'aria-label': label, ...attrs }, roles.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': v === current ? 'true' : 'false', 'data-v': v, disabled: attrs?.disabled }, l)));
  const ROLES = [['view', 'View'], ['comment', 'Comment'], ['edit', 'Edit']];
  const word = { view: 'Can view', comment: 'Can comment', edit: 'Can edit' };
  const row = (av, name, sub, control) => h('div', { class: 'wrow' }, h('span', { class: `av ${av.cls || ''}` }, av.t), h('div', {}, h('b', {}, name), h('span', { class: 's' }, sub)), control);
  const rows = [];
  if (doc.groupId) {
    const n = Object.values(doc.people || {}).filter((p) => p.role === 'member').length;
    rows.push(row({ t: 'G', cls: '' }, groupLabel || 'The group', `Cohort group, ${n} ${n === 1 ? 'person' : 'people'}`, canChangeRoles ? seg('Group can', ROLES, doc.memberRole || 'comment', { 'data-group': '1' }) : h('span', { class: 's' }, word[doc.memberRole || 'comment'])));
  }
  for (const [uid, p] of Object.entries(doc.people || {})) if (p.role === 'facilitator') rows.push(row({ t: p.initials || '?', cls: uid === me.uid ? 'me' : 'fac' }, uid === me.uid ? 'You' : p.name, 'Facilitator', h('span', { class: 's' }, 'Can edit')));
  for (const [uid, a] of Object.entries(doc.access || {})) {
    if (doc.people?.[uid]) continue;
    rows.push(row({ t: '?', cls: '' }, a.name || (a.via === 'link' ? 'Joined by link' : 'Shared with a person'), a.via === 'link' && a.until ? `Until ${dayLabel(a.until)}` : 'Person', canChangeRoles ? seg('Can', ROLES, a.role, { 'data-uid': uid }) : h('span', { class: 's' }, word[a.role] || '')));
  }
  const linkRole = link?.role || 'off';
  return h(
    'div',
    { class: 'sheet glass center', id: 'dx-share-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dx-share-h' },
    h('div', { class: 'grabber' }),
    h('div', { class: 'sheet-h' }, h('h2', { id: 'dx-share-h' }, 'Share'), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', 'data-close': '1' }, icon('close'))),
    h('div', { class: 'who-list' }, rows),
    h(
      'div',
      { class: 'link-row' },
      h('div', {}, h('b', {}, 'Anyone with the link'), h('span', {}, link?.expiresAt ? ['Signed in to AI Safety India. Works until ', time(dayLabel(link.expiresAt))] : 'Signed in to AI Safety India')),
      seg('Link access', [['off', 'Off'], ['view', 'View'], ['comment', 'Comment']], linkRole, { id: 'dx-link-seg' }),
    ),
    h('div', { class: 'sheet-foot' }, h('button', { type: 'button', class: 'btn btn-quiet', id: 'dx-copy', disabled: linkRole === 'off' }, icon('copy'), 'Copy link'), h('button', { type: 'button', class: 'btn btn-primary', 'data-close': '1' }, 'Done')),
  );
}

// ---------- the New sheet (admins): the weekly docs for a cohort, or a new template ----------

export function newSheet({ cohorts, weekCount }) {
  return h(
    'form',
    { class: 'sheet glass center', id: 'dx-newsheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dx-new-h' },
    h('div', { class: 'grabber' }),
    h('div', { class: 'sheet-h' }, h('h2', { id: 'dx-new-h' }, 'Make weekly docs'), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', 'data-close': '1' }, icon('close'))),
    h('p', { class: 'ig-h' }, 'Cohort'),
    h('div', { class: 'ig' }, h('label', { class: 'ig-row' }, h('span', { class: 'lbl' }, 'Cohort'), menuPick({ id: 'dx-cohort', name: 'cohort', cls: 'popup', label: 'Cohort', options: cohorts.map((x) => [x.id, x.name]) }))),
    h('p', { class: 'ig-h' }, 'Weeks'),
    h('div', { class: 'weeks', role: 'group', 'aria-label': 'Weeks' }, Array.from({ length: weekCount }, (_, i) => h('button', { type: 'button', class: 'wk', 'aria-pressed': 'false', 'data-w': i + 1 }, `Week ${i + 1}`))),
    h('p', { class: 'ig-f' }, 'One doc for each group, from the active template. A doc that already exists is kept as it is.'),
    h('p', { class: 'ig-h' }, 'Members can open it'),
    h('div', { class: 'segmented', role: 'group', 'aria-label': 'Members can open it', id: 'dx-from' }, h('button', { type: 'button', 'aria-pressed': 'true', 'data-v': 'now' }, 'Now'), h('button', { type: 'button', 'aria-pressed': 'false', 'data-v': 'dayBefore' }, 'A day before')),
    h('div', { class: 'sheet-foot' }, h('button', { type: 'button', class: 'btn btn-quiet', id: 'dx-newtpl' }, 'New template'), h('button', { type: 'submit', class: 'btn btn-primary' }, 'Make docs')),
  );
}
