// AISIN Docs views: the side panels (comments, history) and the Share dialog, in the Admin look
// (docs/build/ADMIN-V3-DOCS-STEP10-PLAN.md). Built as DOM nodes; user text goes in through textContent (h()), never markup.
// Every class of this look starts with dp-.

import { ago, dayLabel, longTime } from './docs.model.js';
import { h } from './docs.view.shared.js';
import { fallbackDataUri } from '../../static/cohort/avatar.js';

const dpTime = (text) => h('span', { class: 'dp-time' }, text);

/** The head every panel starts with: the heading and a quiet Close. */
function head(title, closeId, closeLabel) {
  return h('div', { class: 'dp-head' }, h('h2', { class: 'dp-title', tabindex: '-1', id: `${closeId}-h` }, title), h('button', { type: 'button', class: 'dp-textbtn', id: closeId, 'aria-label': closeLabel }, 'Close'));
}

// ---------- comments panel ----------

export function commentsPanel({ list, people, me, activeId, showResolved, canComment, zone, now = Date.now() }) {
  const name = (uid) => (uid === me.uid ? 'You' : people?.[uid]?.name || 'Someone');
  const open = list.filter((t) => !t.resolved);
  const resolved = list.filter((t) => t.resolved);
  const thread = (t) => {
    const active = t.id === activeId;
    return h(
      'section',
      { class: `dp-thread${active ? ' is-active' : ''}${t.resolved ? ' is-resolved' : ''}`, 'data-thread': t.id, 'aria-label': 'Comment thread' },
      t.quote ? h('p', { class: 'dp-quote' }, t.quote) : null,
      t.gone ? h('p', { class: 'dp-gone' }, 'The text this was about has changed.') : null,
      [t, ...t.replies].map((c) => h('div', { class: 'dp-cm' }, h('div', { class: 'dp-cm-h' }, h('b', {}, name(c.authorUid)), dpTime(ago(c.createdAt, now, zone))), h('p', { class: 'dp-cm-t' }, c.body))),
      canComment && !t.resolved
        ? h('form', { class: 'dp-reply', 'data-reply': t.id }, h('input', { class: 'dp-field', name: 'body', placeholder: 'Reply', 'aria-label': 'Reply', maxlength: 2000, autocomplete: 'off' }), h('button', { type: 'submit', class: 'suite-btn' }, 'Reply'))
        : null,
      canComment ? h('div', { class: 'dp-acts' }, h('button', { type: 'button', class: 'dp-textbtn', 'data-resolve': t.id, 'data-to': t.resolved ? '0' : '1' }, t.resolved ? 'Reopen' : 'Resolve')) : null,
    );
  };
  return [
    head('Comments', 'dx-comments-close', 'Close comments'),
    open.length ? open.map(thread) : h('p', { class: 'dp-none' }, canComment ? 'Select text in the doc to comment on it.' : 'No comments yet.'),
    resolved.length ? h('button', { type: 'button', class: 'dp-textbtn dp-fold', id: 'dx-show-resolved', 'aria-expanded': showResolved ? 'true' : 'false' }, showResolved ? 'Hide resolved' : `${resolved.length} resolved earlier`) : null,
    showResolved ? resolved.map(thread) : null,
  ];
}

export function newCommentForm(quote) {
  return h(
    'form',
    { class: 'dp-thread dp-new', id: 'dx-newcomment' },
    h('p', { class: 'dp-quote' }, quote),
    h('textarea', { class: 'dp-field dp-area', name: 'body', rows: 3, placeholder: 'Add a comment', 'aria-label': 'Comment', maxlength: 2000 }),
    h('div', { class: 'dp-acts' }, h('button', { type: 'submit', class: 'suite-btn is-main' }, 'Comment'), h('button', { type: 'button', class: 'dp-textbtn', id: 'dx-newcomment-cancel' }, 'Cancel')),
  );
}

// ---------- history panel ----------

/** preview: the plain text of the chosen version (a person's writing: textContent only), or null when none is chosen. */
export function historyPanel({ list, people, me, canRestore, selected, zone, preview = null }) {
  const name = (uid) => (uid === me.uid ? 'You' : people?.[uid]?.name || 'The course team');
  const WORDS = { created: 'Made', shared: 'Shared', linkOn: 'Link turned on', linkOff: 'Link turned off', linkJoined: 'Joined by link', rowAdded: 'Row added', trashed: 'Moved to Trash', restored: 'Restored', rebuilt: 'Tidied to make room' };
  const partName = (v) => (v.part === 'private' ? 'Facilitator notes' : v.part === 'row' ? (v.rowUid === me.uid ? 'Your notes' : `${name(v.rowUid)}'s notes`) : 'Shared top');
  const rowIn = (v, line) => [h('b', { class: 'dp-when' }, longTime(v.at, zone)), h('span', { class: 'dp-line' }, line)];
  return [
    head('History', 'dx-history-close', 'Close history'),
    list.length
      ? h(
          'div',
          { class: 'dp-group', role: 'list' },
          list.map((v) =>
            v.kind === 'version'
              ? h('button', { type: 'button', class: 'dp-ver', role: 'listitem', 'aria-pressed': v.id === selected ? 'true' : 'false', 'data-ver': v.id }, rowIn(v, [v.name, partName(v), name(v.by)].filter(Boolean).join(', ')))
              : h('div', { class: 'dp-ver is-event', role: 'listitem' }, rowIn(v, `${WORDS[v.kind] || 'Changed'}, ${name(v.by)}`)),
          ),
        )
      : h('p', { class: 'dp-none' }, 'Saved versions show here.'),
    preview != null
      ? h('section', { class: 'dp-preview', 'aria-label': 'This version' }, h('p', { class: 'dp-label' }, 'This version'), h('div', { class: preview ? 'dp-preview-t' : 'dp-preview-t is-none' }, preview || 'Nothing was written in it.'))
      : null,
    canRestore && selected ? h('button', { type: 'button', class: 'suite-btn is-main dp-block', id: 'dx-restore' }, 'Restore this version') : null,
  ];
}

// ---------- the Share dialog (opened with showModal by the client) ----------

const ROLES = [['view', 'View'], ['comment', 'Comment'], ['edit', 'Edit']];
const WORD = { view: 'Can view', comment: 'Can comment', edit: 'Can edit' };

/** The Share dialog, modelled on Google Docs' (M16, approved 24 Nov 2026) and made ours: "Share" and the doc's name, the
 *  people with access (a face, the name, a role button that opens our menu), then General access (Restricted, or anyone
 *  signed in with the link and what they can do), Copy link at the left of the foot and Done the one filled button.
 *  Messages go in the one quiet line (.dp-msg) inside it: the page's toast sits under a modal. */
export function shareDialog({ doc, me, link, canChangeRoles, groupLabel }) {
  const roleBtn = (label, role, attrs) => h('button', { type: 'button', class: 'dp-role', 'aria-haspopup': 'menu', 'aria-label': `${label}: ${WORD[role] || WORD.comment}`, 'data-role': role, ...attrs }, WORD[role] || WORD.comment);
  const row = (uid, title, line, end) => h('li', { class: 'dp-row', 'data-ctx': uid ? 'person' : null, 'data-person': uid || null }, faceOf(uid), h('div', { class: 'dp-row-t' }, h('b', {}, title), h('span', { class: 'dp-line' }, line)), end);
  const rows = [];
  if (doc.groupId) {
    const n = Object.values(doc.people || {}).filter((p) => p.role === 'member').length;
    const name = groupLabel || 'The group';
    rows.push(row(null, name, `Cohort group, ${n} ${n === 1 ? 'person' : 'people'}`, canChangeRoles ? roleBtn(`${name} can`, doc.memberRole || 'comment', { 'data-group': '1' }) : h('span', { class: 'dp-word' }, WORD[doc.memberRole || 'comment'])));
  }
  for (const [uid, p] of Object.entries(doc.people || {})) if (p.role === 'facilitator' && uid !== me.uid) rows.push(row(uid, p.name, 'Facilitator', h('span', { class: 'dp-word' }, 'Can edit')));
  for (const [uid, a] of Object.entries(doc.access || {})) {
    if (doc.people?.[uid]) continue;
    const name = a.name || (a.via === 'link' ? 'Joined by link' : 'Shared with a person');
    rows.push(row(uid, name, a.via === 'link' && a.until ? ['Until ', dpTime(dayLabel(a.until))] : 'Person', canChangeRoles ? roleBtn(`${name} can`, a.role, { 'data-uid': uid }) : h('span', { class: 'dp-word' }, WORD[a.role] || '')));
  }
  const linkRole = link?.role || 'off';
  const seg = h('div', { class: 'dp-seg', role: 'group', 'aria-label': 'Link access', id: 'dx-link-seg' }, [['off', 'Off'], ['view', 'View'], ['comment', 'Comment']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': v === linkRole ? 'true' : 'false', 'data-v': v }, l)));
  const title = String(doc.title || '').trim();
  return h(
    'dialog',
    { class: 'suite-dialog dp-share', id: 'dx-share-sheet', 'aria-labelledby': 'dx-share-h' },
    h('div', { class: 'dp-share-h' }, h('b', { id: 'dx-share-h' }, 'Share'), title ? h('span', { class: 'dp-share-doc' }, title) : null),
    h(
      'div',
      { class: 'suite-dialog-body' },
      h('p', { class: 'dp-msg', role: 'status', 'aria-live': 'polite', hidden: true }),
      rows.length ? h('p', { class: 'dp-sec' }, 'People with access') : null,
      rows.length ? h('ul', { class: 'dp-list' }, rows) : null,
      h('p', { class: 'dp-sec' }, 'General access'),
      h('ul', { class: 'dp-list' }, h('li', { class: 'dp-row dp-linkrow' }, h('span', { class: `dp-gen${linkRole === 'off' ? '' : ' is-open'}`, 'aria-hidden': 'true' }), h('div', { class: 'dp-row-t' }, h('b', {}, linkRole === 'off' ? 'Restricted' : 'Anyone with the link'), h('span', { class: 'dp-line' }, linkRole === 'off' ? 'Only the people above can open it' : link?.expiresAt ? ['Signed in to AI Safety India. Works until ', dpTime(dayLabel(link.expiresAt))] : 'Signed in to AI Safety India')), seg)),
    ),
    h('div', { class: 'dp-foot' }, h('button', { type: 'button', class: 'dp-textbtn', id: 'dx-copy', disabled: linkRole === 'off' }, 'Copy link'), h('button', { type: 'button', class: 'suite-btn is-main', 'data-dp-done': '1' }, 'Done')),
  );
}

/** The roles the role button offers, as items for the menu (ui/ctx.js). */
export const ROLE_ITEMS = ROLES.map(([v]) => ({ key: v, label: WORD[v] }));
export const roleWord = (role) => WORD[role] || WORD.comment;

/** A face for a person in the Share list (the group gets a quiet group mark instead). Never initials. */
function faceOf(uid) {
  if (!uid) return h('span', { class: 'dp-grp', 'aria-hidden': 'true' });
  return h('img', { class: 'dd-face dp-face', src: fallbackDataUri({ size: 28 }), width: '28', height: '28', alt: '', decoding: 'async', 'data-avatar-seed': String(uid) });
}
