// AISIN Docs views: the list (/docs), in the Admin look (docs/build/ADMIN-V3-DOCS-STEP7-PLAN.md, plan D1 to D7).
// Built as DOM nodes; every piece of user text (titles, group names, previews, names) goes in through textContent (h()).
// No markup is ever written from a string here: the few icons are drawn with createElementNS from the table below.
// The page answers one question, "which doc do I open?". The first thing is the live card of your own doc this week.
// Classes: dl- is this page's; ax-group, ax-row, ax-gh, ax-end are the Admin's lists; suite- are the frame's shared parts.

import { ago, dayLabel, namesLine, shortTime } from './docs.model.js';
import { h, menuPick } from './docs.view.shared.js';

const NS = 'http://www.w3.org/2000/svg';
const ART = {
  chev: [['path', { d: 'M9 5l7 7-7 7', 'stroke-width': '2.4' }]],
  search: [['circle', { cx: '11', cy: '11', r: '8' }], ['path', { d: 'm21 21-4.3-4.3' }]],
};

/** One of the Admin's line icons, drawn node by node (class ax-ic, sized by the part it sits in). */
export function glyph(name) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'ax-ic');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ART[name] || []) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    s.append(el);
  }
  return s;
}

// ---------- words ----------

export const FOLD = 5; // "Earlier" shows this many rows, then Show all
const labelOf = (d) => (d.week ? `Week ${d.week}: ${d.title}` : d.title);
const quietOf = (d, zone) => [d.groupName, d.sessionStartsAt ? shortTime(d.sessionStartsAt, zone) : ''].filter(Boolean).join(', ');

/** The address of a doc. In review mode (?mock=1) the sample and the sample person (as=) travel with the link. */
export function docHref(id) {
  const q = new URLSearchParams(typeof location === 'object' ? location.search : '');
  let out = `/docs/doc?id=${encodeURIComponent(id)}`;
  if (q.get('mock') === '1') {
    out += '&mock=1';
    if (/^[a-z]{1,16}$/.test(q.get('as') || '')) out += `&as=${q.get('as')}`;
  }
  return out;
}

// ---------- the parts above the list ----------

/** The search field: one, above the groups (never in the toolbar). Filters as you type. */
export function searchField(query = '') {
  return h('label', { class: 'dl-search' }, glyph('search'), h('input', { type: 'search', id: 'dl-search', placeholder: 'Search', 'aria-label': 'Search docs', autocomplete: 'off', 'data-ring': 'parent', value: query }));
}

/** The one filled button of the page, in the toolbar (admins). */
export function newButton() {
  return h('button', { type: 'button', class: 'p-button p-button-primary dl-new pt-fab', 'data-dl-new': '1', 'aria-haspopup': 'dialog' }, 'New');
}

// ---------- one doc ----------

/** The live card of your own doc this week: a link, the doc name, one quiet line, the first lines of the shared top in
 *  the doc's own face (read only, kept live by the client through updatePrev), and who is here. */
function prevCard(doc, preview, { href, zone, here = [] }) {
  const card = h(
    'a',
    { class: 'dl-prev', href, 'data-doc': doc.id, 'data-ctx': 'row', 'aria-label': [labelOf(doc), doc.groupName].filter(Boolean).join(', ') },
    h('b', { class: 'dl-prev-title' }, labelOf(doc)),
    h('span', { class: 'dl-prev-meta' }, quietOf(doc, zone)),
    h('p', { class: 'dl-prev-text' }),
    h('span', { class: 'dl-prev-here' }, h('i'), h('span', { class: 'dl-prev-names' })),
  );
  updatePrev(card, { main: preview ? preview.main || '' : undefined, here });
  return card;
}

/** Sets what the live card shows. main: text ('' when written nothing, undefined when not read); here: first names. */
export function updatePrev(card, { main, here } = {}) {
  if (main !== undefined) {
    const p = card.querySelector('.dl-prev-text');
    const text = String(main || '').slice(0, 280);
    p.textContent = text || 'Nothing written yet';
    p.hidden = false;
    p.classList.toggle('is-none', !text);
  } else if (!card.querySelector('.dl-prev-text').textContent) card.querySelector('.dl-prev-text').hidden = true;
  if (here !== undefined) {
    const box = card.querySelector('.dl-prev-here');
    card.querySelector('.dl-prev-names').textContent = namesLine(here);
    box.hidden = !here.length;
    card.setAttribute('aria-label', [card.querySelector('.dl-prev-title').textContent, card.querySelector('.dl-prev-meta').textContent.split(',')[0], here.length ? namesLine(here) : ''].filter(Boolean).join(', '));
  }
}

/** One doc as a row (cls 'week' or 'earlier') or as the live card (cls 'feat'). */
export function docThumb(doc, preview, { cls = 'week', href, now = Date.now(), zone, here = [] } = {}) {
  if (cls === 'feat') return prevCard(doc, preview, { href, zone, here });
  const earlier = cls === 'earlier';
  const quiet = earlier ? [doc.groupName, dayLabel(doc.sessionStartsAt || doc.updatedAt || now, zone)].filter(Boolean).join(', ') : quietOf(doc, zone);
  let end = '';
  if (doc.notYet) end = `Opens ${shortTime(doc.membersFrom, zone)}`;
  else if (!earlier && doc.updatedAt) end = ago(doc.updatedAt, now, zone);
  return h(
    'li',
    { class: 'ax-row plain' },
    h('a', { class: 'ax-rowlink', href, 'data-ctx': 'row', 'aria-label': [labelOf(doc), doc.groupName, doc.notYet ? end : ''].filter(Boolean).join(', ') }, h('div', {}, h('b', {}, labelOf(doc)), h('p', {}, quiet)), h('span', { class: 'ax-end' }, end, glyph('chev'))),
  );
}

/** The weekly template, as one row in its own small group (admins). */
export function templateStack(tpl, { href, copies = [] } = {}) {
  const line = copies.length ? `Weekly template, ${copies.length} ${copies.length === 1 ? 'copy' : 'copies'} made` : 'Weekly template, no copies yet';
  return h('ul', { class: 'ax-group dl-tpl' }, h('li', { class: 'ax-row plain' }, h('a', { class: 'ax-rowlink', href, 'data-ctx': 'row', 'aria-label': `Weekly template: ${tpl.title}` }, h('div', {}, h('b', {}, tpl.title), h('p', {}, line)), h('span', { class: 'ax-end' }, glyph('chev')))));
}

// ---------- the home (M16 Paper desk, approved 24 Nov 2026): Cohorts, then General ----------

/** The page's own title on the paper, one serif line and one quiet line under it. */
export function homeHead(line) {
  // the title once, and no help line under it (owner review 25 Nov); a line is drawn only when one is given
  return h('header', { class: 'dl-head' }, h('h1', { class: 'dl-h1', tabindex: '-1' }, 'Docs'), line ? h('p', { class: 'dl-sub' }, line) : null);
}

const STATE_WORD = { done: 'Done', now: 'Now', next: 'Next' };

/** Six small dots, one per session: done soft, now ink, next an outline. Read out as words. */
export function sessionDots(tabs) {
  const now = tabs.find((t) => t.state === 'now');
  const label = `${tabs.filter((t) => t.state === 'done').length} of ${tabs.length} sessions done${now ? `, session ${now.week} now` : ''}`;
  return h('span', { class: 'dl-dots', role: 'img', 'aria-label': label }, tabs.map((t) => h('i', { class: `dl-dot is-${t.state}`, title: `Class ${t.week}: ${STATE_WORD[t.state]}` })));
}

/** One track doc as a sheet of paper: the track, this session's title, one quiet line, the first lines (kept live by the
 *  client through updatePrev), the six dots and who is here. It is a dl-prev, so updatePrev works on it. */
export function trackCard(track, preview, { href, zone, here = [], faces = [] } = {}) {
  const d = track.current;
  const title = `Class ${track.week}: ${d.title || 'Untitled'}`;
  const card = h(
    'a',
    { class: 'dl-prev dl-track', href, 'data-doc': d.id, 'data-ctx': 'row', 'aria-label': [`${track.name} track`, title, track.groupName].filter(Boolean).join(', ') },
    h('span', { class: 'dl-track-k' }, `${track.name} track`),
    h('b', { class: 'dl-prev-title' }, title),
    h('span', { class: 'dl-prev-meta' }, quietOf(d, zone)),
    h('p', { class: 'dl-prev-text' }),
    h('span', { class: 'dl-track-foot' }, sessionDots(track.tabs), faces.length ? h('span', { class: 'dl-track-faces', 'aria-hidden': 'true' }, faces.slice(0, 6)) : null),
    h('span', { class: 'dl-prev-here' }, h('i'), h('span', { class: 'dl-prev-names' })),
  );
  updatePrev(card, { main: preview ? preview.main || '' : undefined, here });
  return card;
}

/** The Cohorts section: one sheet per track (Technical, then Governance). */
export function cohortsSection(cards) {
  if (!cards.length) return null;
  return h('section', { class: 'dl-sec', 'aria-labelledby': 'dl-cohorts-h' }, h('h2', { class: 'dl-sec-h', id: 'dl-cohorts-h' }, 'Cohorts'), h('div', { class: 'dl-shelf' }, cards));
}

/** The General section: meeting notes, briefs, anything that is not a weekly session. */
export function generalSection(docs, { now = Date.now(), zone } = {}) {
  if (!docs.length) return null;
  return h('section', { class: 'dl-sec', 'aria-labelledby': 'dl-general-h' }, h('h2', { class: 'dl-sec-h', id: 'dl-general-h' }, 'General'), group(docs.map((d) => docThumb(d, null, { cls: 'earlier', href: docHref(d.id), now, zone }))));
}

/** For the team: every group's session docs, folded under one quiet line (the old list, unchanged inside). */
export function everySession(nodes, count) {
  return h('details', { class: 'dl-every' }, h('summary', { class: 'dl-every-s' }, `Every group's class docs, ${count}`), h('div', { class: 'dl-every-in' }, nodes));
}

// ---------- states ----------

/** A whole-page state: one title (24), one quiet line, one button where there is a next step. */
export function emptyState({ title, text, action = null, focus = false, tag = 'h1' }) {
  const kids = [h(tag, { tabindex: focus ? '-1' : null }, title), h('p', {}, text)];
  if (action?.href) kids.push(h('a', { class: 'suite-btn is-main', href: action.href }, action.label));
  else if (action) kids.push(h('button', { type: 'button', class: 'suite-btn is-main', ...(action.attrs || {}) }, action.label));
  return h('div', { class: 'suite-empty dl-state', role: 'status' }, kids);
}

/** Loading: grey shapes of the list in the same place, a slow fade. */
export function listLoading() {
  return h('div', { class: 'suite-skel dl-skel', 'aria-busy': 'true' }, h('span', { class: 'vh' }, 'Opening Docs'), h('div', { class: 'dl-skel-card' }), ...[0, 1, 2, 3].map(() => h('div', { class: 'suite-skel-row' })));
}

// ---------- the page ----------

function group(rows) {
  return h('ul', { class: 'ax-group' }, rows);
}
const label = (text) => h('h2', { class: 'ax-gh' }, text);

/**
 * The results under the search field, as nodes: the live card, "Other groups", "Earlier" (folded behind Show all), and for
 * an admin the template. arranged is arrangeList(...); all is true once Show all was pressed (or while searching).
 */
export function listPage({ arranged, previews = {}, canCreate = false, now = Date.now(), zone, here = {}, query = '', all = false }) {
  const { featured, template, thisWeek, earlier } = arranged;
  if (!featured && !template && !thisWeek.length && !earlier.length) {
    return [emptyState({ title: 'No doc matches that.', text: 'Try another word.', tag: 'h2' })];
  }
  const out = [];
  const card = featured && !featured.notYet ? featured : null;
  const weekRows = [...(featured && featured.notYet ? [featured] : []), ...thisWeek];
  if (card) {
    out.push(label('This week'), docThumb(card, previews[card.id], { cls: 'feat', href: docHref(card.id), now, zone, here: here[card.id] || [] }));
    if (weekRows.length) out.push(label('Other groups'), group(weekRows.map((d) => docThumb(d, previews[d.id], { cls: 'week', href: docHref(d.id), now, zone }))));
  } else if (weekRows.length) out.push(label('This week'), group(weekRows.map((d) => docThumb(d, previews[d.id], { cls: 'week', href: docHref(d.id), now, zone }))));
  if (earlier.length) {
    const fold = !all && !query && earlier.length > FOLD;
    const rows = (fold ? earlier.slice(0, FOLD) : earlier).map((d) => docThumb(d, previews[d.id], { cls: 'earlier', href: docHref(d.id), now, zone }));
    if (fold) rows.push(h('li', { class: 'ax-row plain' }, h('button', { type: 'button', class: 'ax-rowlink dl-all', 'data-dl-all': '1' }, `Show all ${earlier.length}`)));
    out.push(label('Earlier'), h('ul', { class: 'ax-group', 'data-dl-earlier': '1' }, rows));
  }
  if (template && canCreate) {
    const copies = [...new Set([featured, ...thisWeek, ...earlier].filter((d) => d && d.templateId === template.id).map((d) => d.groupShort || d.groupName))].filter(Boolean);
    out.push(h('div', { class: 'dl-gap' }), templateStack(template, { href: docHref(template.id), copies }));
  }
  return out;
}

// ---------- the New sheet (admins): the weekly docs for a cohort ----------

/** A dialog (opened with showModal by the client): Cancel at the left, one verb at the right, one grouped list inside,
 *  and "New template" as a plain text button at the foot. Nothing is made on its own (owner decision 4). */
export function newDialog({ cohorts, weekCount }) {
  const seg = (labelText, items, current, id) =>
    h('div', { class: 'dl-seg', role: 'group', 'aria-label': labelText, id }, items.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': v === current ? 'true' : 'false', 'data-v': v }, l)));
  const form = h(
    'form',
    { class: 'dl-newform', id: 'dl-newform', novalidate: true },
    h('div', { class: 'suite-dialog-bar' }, h('button', { type: 'button', class: 'suite-btn', 'data-dl-cancel': '1' }, 'Cancel'), h('b', { id: 'dl-new-h' }, 'Make weekly docs'), h('button', { type: 'submit', class: 'suite-btn is-main' }, 'Make docs')),
    h(
      'div',
      { class: 'suite-dialog-body' },
      h(
        'ul',
        { class: 'ax-group' },
        h('li', { class: 'ax-row plain dl-line' }, h('label', { class: 'dl-line-in' }, h('b', {}, 'Cohort'), menuPick({ id: 'dl-cohort', name: 'cohort', cls: 'dl-popup', label: 'Cohort', options: cohorts.map((x) => [x.id, x.name]) }))),
        h('li', { class: 'ax-row plain dl-stack' }, h('b', { id: 'dl-weeks-h' }, 'Weeks'), h('div', { class: 'dl-weeks', role: 'group', 'aria-labelledby': 'dl-weeks-h' }, Array.from({ length: weekCount }, (_, i) => h('button', { type: 'button', class: 'dl-wk', 'aria-pressed': 'false', 'aria-label': `Week ${i + 1}`, 'data-w': i + 1 }, String(i + 1))))),
        h('li', { class: 'ax-row plain dl-line' }, h('div', { class: 'dl-line-in' }, h('b', {}, 'Members can open it'), seg('Members can open it', [['now', 'Now'], ['dayBefore', 'A day before']], 'now', 'dl-from'))),
      ),
      h('div', { class: 'dl-foot' }, h('button', { type: 'button', class: 'dl-textbtn', id: 'dl-newtpl' }, 'New template')),
    ),
  );
  return h('dialog', { class: 'suite-dialog dl-new', id: 'dl-newsheet', 'aria-labelledby': 'dl-new-h' }, form);
}

// ---------- the note at the bottom ----------

/** One status line at the bottom centre (the frame's toast look). Returns say(message), gone by itself after 5 seconds. */
export function makeToast(root) {
  const el = h('div', { class: 'suite-toast', role: 'status', 'aria-live': 'polite', hidden: true });
  root.append(el);
  let timer = null;
  return (msg) => {
    el.textContent = String(msg);
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      el.hidden = true;
    }, 5000);
  };
}
