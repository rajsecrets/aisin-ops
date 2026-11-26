// AISIN Docs views: one doc (the toolbar tools, the saved word, notices, the groups, the whole page states, the toast).
// Built as DOM nodes; user text goes in through textContent (h()). Redrawn in the Admin look (docs/build/ADMIN-V3-DOCS-STEP8-PLAN.md).
// formatBar is step 9's (docs.editor.css draws it). Every class of the new look starts with dd-.

import { longTime, STATUS_WORDS } from './docs.model.js';
import { h, icon } from './docs.view.shared.js';
import { fallbackDataUri } from '../../static/cohort/avatar.js';

// ---------- fixed artwork, drawn with createElementNS (no markup is ever parsed) ----------

const NS = 'http://www.w3.org/2000/svg';
const ART = {
  sessions: [['path', { d: 'M9 7h11M9 12h11M9 17h11' }], ['circle', { cx: 4.5, cy: 7, r: 0.9 }], ['circle', { cx: 4.5, cy: 12, r: 0.9 }], ['circle', { cx: 4.5, cy: 17, r: 0.9 }]],
  comment: [['path', { d: 'M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' }]],
  more: [['circle', { cx: 5, cy: 12, r: 1.6, fill: 'currentColor' }], ['circle', { cx: 12, cy: 12, r: 1.6, fill: 'currentColor' }], ['circle', { cx: 19, cy: 12, r: 1.6, fill: 'currentColor' }]],
  lock: [['rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }], ['path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }]],
  history: [['path', { d: 'M4 12a8 8 0 1 0 2.4-5.7L4 8.5' }], ['path', { d: 'M4 4v4.5h4.5M12 8v4l3 2' }]],
  trash: [['path', { d: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12' }]],
  paper: [['rect', { x: 6, y: 4, width: 12, height: 16, rx: 2 }], ['path', { d: 'M9 9h6M9 13h6' }]],
};
export function art(name, cls = 'ax-ic') {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ART[name] || []) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    s.append(n);
  }
  return s;
}

// ---------- the frame: the toolbar the Admin draws, and the title ----------

/** Resolves when the frame has decided who the person is (data-state is no longer loading). At once when there is no frame. */
export function docFrameReady() {
  const v2 = document.getElementById('v2');
  const done = () => !v2 || (v2.dataset.state && v2.dataset.state !== 'loading');
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const mo = new MutationObserver(() => {
      if (done()) {
        mo.disconnect();
        resolve();
      }
    });
    mo.observe(v2, { attributes: true, attributeFilter: ['data-state'] });
    setTimeout(() => {
      mo.disconnect();
      resolve();
    }, 9000);
  });
}

/** The toolbar's one title. A doc name is a person's text: textContent only. */
export function docSetTitle(text) {
  const t = document.querySelector('.ax-title');
  if (t) t.textContent = text;
}

/** Both back controls (the team's Back link and a guest's round button) go to the same place. label: on a phone the
 * team's Back names the parent (Apple: "Docs", not "Back"; declutter review 25 Nov 2026); the computer keeps "Back". */
export function docBackTo(href, label = '') {
  for (const a of document.querySelectorAll('.suite-back, .suite-teamback')) a.setAttribute('href', href);
  const words = document.querySelector('.suite-teamback span');
  if (words && label && globalThis.matchMedia?.('(max-width: 760px)').matches) words.textContent = label;
}

// ---------- the toolbar tools and the saved word ----------

/** The slot before the frame's own tools: Comments, Share, More. Placed by the client with tools.before(slot). */
export function topbar({ canShare, canComment, commentsOpen, menu }) {
  return h(
    'div',
    { class: 'dd-tools', id: 'dd-tools' },
    canComment ? h('button', { type: 'button', class: 'suite-btn dd-ib', id: 'dx-comments', 'aria-pressed': commentsOpen ? 'true' : 'false' }, art('comment', 'ax-ic dd-ib-ic'), h('span', { class: 'dd-ib-t' }, 'Comments')) : null,
    canShare ? h('button', { type: 'button', class: 'suite-btn is-main', id: 'dx-share' }, 'Share') : null,
    menu
      ? h('div', { class: 'dd-more' }, h('button', { type: 'button', class: 'p-toolbar-circle dd-more-btn', id: 'dx-more', 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'dx-menu' }, art('more')), menu)
      : null,
  );
}

const NEEDS_YOU = new Set(['readOnly', 'tooLarge', 'error']);
/** The quiet word after the title. A small crimson dot only when the person has to do something. */
export function savedWord(status) {
  return h('span', { class: 'dd-saved', role: 'status', 'aria-live': 'polite', 'data-status': status }, NEEDS_YOU.has(status) ? h('i', { class: 'dd-dot', 'aria-hidden': 'true' }) : null, STATUS_WORDS[status] || '');
}

export function moreMenu(items) {
  return h(
    'div',
    { class: 'dd-menu', role: 'menu', id: 'dx-menu', hidden: true },
    items.map((it) => h('button', { type: 'button', role: 'menuitem', class: 'dd-menu-i', id: it.id }, art(it.art, 'ax-ic dd-menu-ic'), it.label)),
  );
}

// ---------- notices: one quiet line each ----------

export function banner(kind, text, act) {
  return h(
    'div',
    { class: 'dd-note', role: kind === 'warn' ? 'alert' : 'status', 'data-kind': kind },
    kind === 'warn' ? h('i', { class: 'dd-dot', 'aria-hidden': 'true' }) : null,
    h('span', { class: 'dd-note-t' }, text),
    act ? h('button', { type: 'button', class: 'dd-textbtn', id: act.id }, act.label) : null,
  );
}

// ---------- the groups of the page ----------

/** One quiet line at the top of the page: "Group B, Week 3, Wednesday 2 December, 8:00 pm", then the doc's title on the page
 *  in Libre Baskerville (M6, approved 24 Nov 2026). The title is a person's text: textContent only. */
export function docHead(doc, zone, cohortName = '') {
  const meta = doc.kind === 'template' ? ['Weekly template', cohortName] : [doc.groupName, doc.week ? `Week ${doc.week}` : ''];
  const words = meta.filter(Boolean).join(', ');
  const when = doc.sessionStartsAt ? longTime(doc.sessionStartsAt, zone) : '';
  return [h('p', { class: 'dd-meta' }, words, words && when ? ', ' : '', when ? h('span', { class: 'dd-time' }, when) : null), h('h1', { class: 'dd-title', tabindex: '-1' }, doc.title || 'Untitled')];
}

export function partSlot(kind, attrs = {}) {
  return h('div', { class: `part-slot ${kind}`, ...attrs });
}

/** Sheet 1: the shared top. Who is in it is shown at its right end by the client. */
export function mainCard(headNodes) {
  const slot = partSlot('main', { id: 'dx-main' });
  const card = h('section', { class: 'dd-card dd-main', 'data-part': 'main', 'aria-label': 'Shared notes' }, h('span', { class: 'dd-here', hidden: true }), headNodes, slot);
  return { card, slot };
}

/** A quiet label with a lock over its own white group. Members never get it. */
export function privateBlock(template = false) {
  return h(
    'section',
    { class: 'dd-group dd-priv', 'aria-label': 'Facilitator notes' },
    h('p', { class: 'dd-label' }, art('lock', 'ax-ic dd-label-ic'), template ? 'Only the course team sees this' : 'Only facilitators see this'),
    h('div', { class: 'dd-card' }, partSlot('private', { id: 'dx-private' })),
  );
}

/** The label "Notes" and the deadline line, once. */
export function notesHead(doc, { zone, member }) {
  const out = [h('p', { class: 'dd-label' }, 'Notes')];
  if (doc.membersEditUntil) {
    const open = Date.now() < doc.membersEditUntil;
    const until = longTime(doc.membersEditUntil, zone);
    out.push(h('p', { class: 'dd-quiet' }, open ? 'Members can write until ' : 'Members could write until ', h('span', { class: 'dd-time' }, until), open || !member ? '' : '. Your row is read only now. You can still read and comment.'));
  }
  return out;
}

/** The label, the deadline, then one white group with one row per person. */
export function notesGroup(doc, rowNodes, o) {
  return h('section', { class: 'dd-group dd-notes', 'aria-label': 'Notes' }, notesHead(doc, o), h('div', { class: 'dd-card dd-rows' }, rowNodes));
}

/** A face, never initials (owner rule): a plain head at once, the Notionists face from the user id after upgradeAvatars(). */
export function face(uid) {
  const a = { class: 'dd-face', src: fallbackDataUri({ size: 24 }), width: '24', height: '24', alt: '', decoding: 'async' };
  if (uid) a['data-avatar-seed'] = String(uid);
  return h('img', a);
}

export function rowSection(row, { mine, editable }) {
  return h(
    'section',
    { class: `dd-row${mine ? ' mine' : ''}${editable ? '' : ' ro'}`, 'data-row': row.uid, 'aria-label': mine ? 'Your notes' : `${row.name}'s notes` },
    h('span', { class: 'dd-here', hidden: true }),
    h('div', { class: 'dd-name' }, face(row.uid), h('span', {}, mine ? 'You' : row.name, row.role === 'facilitator' ? h('span', { class: 'dd-role' }, ', facilitator') : null)),
    partSlot('row', { 'data-slot': row.uid }),
  );
}

/** The format control: a small flat popover beside the selection on desktop, the row above the keyboard on phones.
 *  The client queries .fmt-btns, .fmt-link, .sep.c and [data-cmd]; the dd-fmt names carry the look (docs.editor.css). */
export function formatBar(id, cls) {
  const b = (cmd, name, label) => h('button', { type: 'button', class: 'dd-fmt-b', 'data-cmd': cmd, 'aria-label': label, 'aria-pressed': 'false', title: label }, icon(name));
  return h(
    'div',
    { class: `${cls} dd-fmt`, id, role: 'toolbar', 'aria-label': 'Format' },
    h('div', { class: 'fmt-btns dd-fmt-btns' }, b('bold', 'bold', 'Bold'), b('italic', 'italic', 'Italic'), b('heading', 'head', 'Heading'), h('span', { class: 'sep dd-fmt-sep' }), b('bullet', 'list', 'Bulleted list'), b('ordered', 'numbered', 'Numbered list'), b('link', 'link', 'Link'), h('span', { class: 'sep c dd-fmt-sep' }), b('comment', 'comment', 'Comment')),
    h('form', { class: 'fmt-link dd-fmt-link', hidden: true }, h('input', { class: 'dd-fmt-in', type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'aisafetyindia.org or a full link', 'aria-label': 'Link address' }), h('button', { type: 'submit', class: 'dd-fmt-add' }, 'Add')),
  );
}

// ---------- loading: grey lines in the shape of the sheet, widths by class ----------

export function skeleton() {
  const line = (w) => h('div', { class: `dd-skel-line suite-w-${w}` });
  return h('div', { class: 'dd-skel', 'aria-hidden': 'true' }, h('div', { class: 'dd-card' }, line(2), [4, 4, 3].map(line)), h('div', { class: 'dd-card' }, [1, 3, 4, 2].map(line)));
}

// ---------- whole page states: a title, one quiet line, one button ----------

/** text is a string or a list of strings and nodes (the time inside it is a node). */
export function docState(title, text, action) {
  const t = h('h1', { tabindex: '-1' }, title);
  return h('div', { class: 'suite-empty dd-state' }, t, h('p', {}, text), action ? h('a', { class: 'suite-btn is-main', href: action.href }, action.label) : null);
}

/** Why a join link failed: 'many' (too many tries), 'dead' (not found, expired, turned off, not allowed) or 'network' (could not reach the server: the link may be fine). */
export function joinFailure(e) {
  const code = String((e && e.code) || '').replace(/^functions\//, '');
  if (code === 'resource-exhausted') return 'many';
  return ['not-found', 'permission-denied', 'failed-precondition', 'invalid-argument', 'unauthenticated', 'already-exists', 'out-of-range'].includes(code) ? 'dead' : 'network';
}

export function docSignedOut(href) {
  return docState('Sign in to open Docs', 'Your docs are kept for you. Sign in with the account you use for the cohort.', { href, label: 'Sign in' });
}

export const docTime = (text) => h('span', { class: 'dd-time' }, text);

// ---------- the toast: white on ink, no icon, no colour ----------
// A plain toast goes after 5 seconds. One with Undo stays until the person does something else (a press or a key).

let toastHost = null;
let toastOff = null;
export function docToast(msg, o = {}) {
  toastOff?.();
  if (!toastHost) {
    toastHost = h('div', { class: 'dd-toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const t = h('div', { class: 'suite-toast' }, h('span', {}, msg), o.action ? h('button', { type: 'button', class: 'suite-toast-act' }, o.action) : null);
  toastHost.replaceChildren(t);
  let timer = 0;
  const bye = () => {
    clearTimeout(timer);
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('keydown', away, true);
    t.remove();
    if (toastOff === bye) toastOff = null;
  };
  const away = (e) => {
    if (!t.contains(e.target)) bye();
  };
  toastOff = bye;
  if (o.action) {
    t.querySelector('button').addEventListener('click', () => {
      o.onAction?.();
      bye();
    });
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', away, true);
  } else timer = setTimeout(bye, o.ms || 5000);
  return t;
}
