// AISIN Docs: the session tabs of a track doc (M16, approved 24 Nov 2026). One doc per track: the six weekly session docs
// of one group read as tabs of one doc, hidden until wanted. Point at the left edge of the page, or press Sessions in the
// toolbar, and a slim list of Session 1 to 6 opens with each date and Done, Now or Next. Esc or a press outside closes it.
// Built from fields every session doc has (docs.model.js sessionTabs), so it works on live data. Text goes in through
// textContent (h()); links are docHref. Right click a tab: Open, a new tab, Copy link (ui/ctx.js, owner rule 9).

import { dayLabel, sessionTabs, trackNameOf } from './docs.model.js';
import { art, docHref, h } from './docs.view.js';
import { bindLinkMenu } from '../ui/ctx.js';

const WORD = { done: 'Done', now: 'Now' };

/** The tabs' markup as nodes (pure enough to test with a fake document): the list, the current one marked. */
export function sessionsPanel({ tabs, doc, zone }) {
  const head = [trackNameOf(doc) ? `${trackNameOf(doc)} track` : 'Sessions', doc.groupName].filter(Boolean).join(', ');
  const items = tabs.map((t) => {
    const here = t.doc && t.doc.id === doc.id;
    const end = t.state === 'next' ? (t.doc?.sessionStartsAt ? dayLabel(t.doc.sessionStartsAt, zone) : '') : WORD[t.state];
    const body = [h('span', { class: `dd-st-dot is-${t.state}`, 'aria-hidden': 'true' }), h('span', { class: 'dd-st-t' }, h('b', {}, `Session ${t.week}`), h('span', {}, t.doc ? t.doc.title || 'Untitled' : 'Not made yet')), h('span', { class: 'dd-st-end' }, end)];
    if (!t.doc) return h('li', {}, h('span', { class: 'dd-st-row is-none', 'aria-disabled': 'true' }, body));
    return h('li', {}, h('a', { class: `dd-st-row${here ? ' is-here' : ''}`, href: docHref(t.doc.id), 'data-ctx': 'row', 'aria-current': here ? 'page' : null }, body));
  });
  return h('nav', { class: 'dd-st', id: 'dd-sessions', 'aria-label': 'Sessions', hidden: true }, h('p', { class: 'dd-st-h' }, head), h('ul', { class: 'dd-st-list' }, items));
}

/**
 * Adds the tabs to a session doc's page. bar is the toolbar part the doc page made; returns { close } or null when the doc
 * is not a session of a track. The list of docs is read once, quietly; a failure just leaves the page as it was.
 */
export async function mountSessions({ root, bar, api, doc, zone, now = Date.now() }) {
  if (!doc || doc.kind !== 'session' || !doc.groupId || typeof api.listDocs !== 'function') return null;
  let docs;
  try {
    docs = await api.listDocs();
  } catch {
    return null;
  }
  const tabs = sessionTabs(docs, { cohortId: doc.cohortId, trackId: doc.trackId, groupId: doc.groupId }, now);
  if (tabs.filter((t) => t.doc).length < 1) return null;

  const panel = sessionsPanel({ tabs, doc, zone });
  const edge = h('div', { class: 'dd-st-edge', 'aria-hidden': 'true' });
  const btn = h('button', { type: 'button', class: 'dd-st-btn dd-ib', id: 'dd-st-btn', 'aria-expanded': 'false', 'aria-controls': 'dd-sessions' }, art('sessions', 'ax-ic dd-ib-ic'), h('span', { class: 'dd-ib-t' }, 'Sessions'));
  root.append(edge, panel);
  bar.prepend(btn);
  bindLinkMenu(panel, '[data-ctx="row"]');

  let pinned = false;
  let timer = null;
  const place = () => {
    const area = document.getElementById('v2-content') || root;
    const r = area.getBoundingClientRect();
    const left = Math.max(0, Math.round(r.left));
    edge.style.left = `${left}px`;
    panel.style.left = `${left + 16}px`;
  };
  // the list never covers the page: when the sheet's left margin is too narrow for it, the page makes room on its left
  // (the sheet re-centres in what is left, calmly), and gives it back when the list closes
  const makeRoom = (on) => {
    if (!on) {
      root.classList.remove('st-room');
      return;
    }
    const area = (document.getElementById('v2-content') || root).getBoundingClientRect();
    const sheet = root.querySelector('.dd-doc');
    const need = 16 + (panel.offsetWidth || 264) + 16; // the list's footprint from the area's left edge
    const room = sheet ? sheet.getBoundingClientRect().left - area.left : 0;
    if (root.classList.contains('st-room') || room >= need) return;
    root.style.setProperty('--dd-st-room', `${need}px`);
    root.classList.add('st-room');
  };
  const open = (pin) => {
    clearTimeout(timer);
    pinned = pinned || !!pin;
    place();
    panel.hidden = false;
    makeRoom(true);
    panel.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
  };
  const close = (back = false) => {
    clearTimeout(timer);
    pinned = false;
    panel.classList.remove('is-open');
    panel.hidden = true;
    makeRoom(false);
    btn.setAttribute('aria-expanded', 'false');
    if (back) btn.focus({ preventScroll: true });
  };
  const later = () => {
    if (pinned) return;
    clearTimeout(timer);
    timer = setTimeout(() => close(), 300);
  };
  edge.addEventListener('mouseenter', () => open(false));
  edge.addEventListener('mouseleave', later);
  panel.addEventListener('mouseenter', () => clearTimeout(timer));
  panel.addEventListener('mouseleave', later);
  btn.addEventListener('click', () => {
    if (!panel.hidden && pinned) return close();
    open(true);
    (panel.querySelector('[aria-current="page"]') || panel.querySelector('a'))?.focus({ preventScroll: true });
  });
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    }
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && pinned && !e.target.closest('#dd-sessions, #dd-st-btn')) close();
  });
  window.addEventListener('resize', () => {
    if (panel.hidden) return;
    place();
    makeRoom(false);
    makeRoom(true);
  });
  return { close, open };
}
