// AISIN Docs list in the browser (/docs): the search, the live card of this week's doc, the groups, New (admins).
// The page sits inside the Suite frame (layouts/AdminApple.astro, who = 'either'): it waits until the frame has decided who
// the person is, then draws. The markup is in docs.view.list.js (DOM nodes, textContent); the New sheet is in
// docs.sheet.client.js. Nothing here writes markup.

import * as Y from 'yjs';
import { arrangeList, filterDocs, generalDocs, livePresence, powers, trackDocs } from './docs.model.js';
import { upgradeAvatars } from '../../static/cohort/avatar.js';
import * as V from './docs.view.js';
import { browserNetwork, YLogProvider } from './yprovider.js';
import { fragText, getApi, MOCK, withMock, ZONE } from './docs.client.common.js';
import { openNew } from './docs.sheet.client.js';
import { bindLinkMenu } from '../ui/ctx.js';

/** Resolves when the frame has decided (its data-state is no longer loading); at once when there is no frame. */
export function frameReady(doc = document) {
  const v2 = doc.getElementById('v2');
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
    }, 8000);
  });
}

/** The toolbar's part: one filled New for an admin, in a slot before the frame's own tools. */
function toolbar(onNew) {
  let slot = document.getElementById('dl-bar');
  if (!onNew) {
    slot?.remove();
    return;
  }
  if (!slot) {
    slot = V.h('div', { class: 'dl-bar', id: 'dl-bar' });
    const tools = document.getElementById('v2-topr');
    if (tools) tools.before(slot);
    else document.querySelector('.ax-bar')?.append(slot);
  }
  const b = V.newButton();
  b.addEventListener('click', () => onNew(b));
  slot.replaceChildren(b);
}

export async function startList(root) {
  bindLinkMenu(root, '[data-ctx="row"]'); // right click a doc (owner rule 9): Open, a new tab, Copy link
  const focusTitle = () => root.querySelector('[tabindex="-1"]')?.focus({ preventScroll: true });
  root.replaceChildren(V.h('h1', { class: 'vh' }, 'Docs'), V.listLoading());
  await frameReady();
  // the sample is reviewed from the Admin: its Back returns to the Suite there, never to / (the member home, missing in a
  // local build). Live, a guest's Back still goes home and the team has the sidebar.
  if (MOCK) V.docBackTo('/admin-v3/apps?mock=1');
  const couldNotLoad = () => {
    root.replaceChildren(V.emptyState({ title: 'Docs could not load', text: 'Check your connection and try again.', action: { href: withMock('/docs'), label: 'Try again' }, focus: true }));
    focusTitle();
  };
  let api;
  try {
    api = await getApi();
  } catch {
    couldNotLoad();
    return;
  }
  if (api.signedOut) {
    root.replaceChildren(V.emptyState({ title: 'Sign in to open Docs', text: 'Sign in with the account you use for the cohort.', action: { href: `/signin?next=${encodeURIComponent(location.pathname + location.search)}`, label: 'Sign in' }, focus: true }));
    focusTitle();
    return;
  }
  const me = api.me;
  const now = Date.now();
  let docs;
  try {
    docs = await api.listDocs();
  } catch {
    couldNotLoad();
    return;
  }
  for (const d of docs) {
    d.meUid = me.uid;
    d.notYet = powers(d, me, now).notYet;
  }

  const say = V.makeToast(document.body); // outside the page, so a redraw never removes it
  const sheetFrom = (opener) => openNew({ root, api, toast: say, opener });
  const newInEmpty = { label: 'New', attrs: { 'data-dl-new': '1', 'aria-haspopup': 'dialog' } };
  if (!docs.length) {
    toolbar(null);
    root.replaceChildren(V.emptyState({ title: 'No docs yet', text: "Your group's session doc shows here before each session.", action: me.admin ? newInEmpty : null, focus: true }));
    root.querySelector('[data-dl-new]')?.addEventListener('click', (e) => sheetFrom(e.currentTarget));
    focusTitle();
    return;
  }
  toolbar(me.admin ? sheetFrom : null);

  // the live card shows this week's doc of my own group: read only the shared top of that one doc
  const first = arrangeList(docs, me, now).featured;
  const tracks = trackDocs(docs.filter((d) => !d.notYet), me, now);
  const previews = {};
  if (first && !first.notYet) previews[first.id] = await api.preview(first, { rows: false }).catch(() => null);
  // the Cohorts section shows each track's current session: read the shared top of those docs too
  await Promise.all(tracks.map(async (t) => {
    if (!previews[t.current.id]) previews[t.current.id] = await api.preview(t.current, { rows: false }).catch(() => null);
  }));
  let query = '';
  let showAll = false;
  let here = {};

  const results = V.h('div', { class: 'dl-results', id: 'dl-results' });
  const search = V.searchField();
  const general = generalDocs(docs);
  const sessionsOnly = docs.filter((d) => d.kind === 'session' || d.kind === 'template');
  const team = me.admin || (me.docsPower || []).length > 0 || (me.leads || []).length > 0;
  root.replaceChildren(V.homeHead(''), search, results);

  const draw = () => {
    if (query) {
      const arranged = arrangeList(filterDocs(docs, query), me, now);
      results.replaceChildren(...V.listPage({ arranged, previews, canCreate: me.admin, now, zone: ZONE, here, query, all: true }));
      return arranged;
    }
    const arranged = arrangeList(sessionsOnly, me, now);
    const cards = tracks.map((t) => V.trackCard(t, previews[t.current.id], { href: V.docHref(t.current.id), zone: ZONE, here: here[t.current.id] || [], faces: Object.keys(t.current.people || {}).map((uid) => V.face(uid)) }));
    const every = team && sessionsOnly.length ? V.everySession(V.listPage({ arranged, previews, canCreate: me.admin, now, zone: ZONE, here, query, all: showAll }), sessionsOnly.filter((d) => d.kind === 'session').length) : null;
    const loose = !tracks.length && !team ? V.listPage({ arranged, previews, canCreate: me.admin, now, zone: ZONE, here, query, all: showAll }) : [];
    results.replaceChildren(...[V.cohortsSection(cards), ...loose, V.generalSection(general, { now, zone: ZONE }), every].filter(Boolean));
    upgradeAvatars(results);
    results.querySelector('[data-dl-all]')?.addEventListener('click', () => {
      showAll = true;
      draw();
      results.querySelectorAll('[data-dl-earlier] .ax-rowlink')[V.FOLD]?.focus();
    });
    return arranged;
  };
  search.querySelector('#dl-search').addEventListener('input', (e) => {
    query = e.target.value;
    draw();
  });
  const arranged = draw();

  // the featured doc is live: its shared top is read through the same update log as the editor, and who is here
  const f = arranged.featured;
  if (f && !f.notYet) {
    const cardOf = () => [...results.querySelectorAll('.dl-prev')].find((c) => c.dataset.doc === f.id);
    const log = api.part(f.id, 'main');
    const ydoc = new Y.Doc();
    const prov = new YLogProvider({ ydoc, log, network: log.network || browserNetwork(), canWrite: false });
    const paint = () => {
      const main = fragText(ydoc);
      previews[f.id] = { ...(previews[f.id] || {}), main };
      const c = cardOf();
      if (c) V.updatePrev(c, { main });
    };
    await prov.start().catch(() => {});
    prov.on('remote', paint);
    paint();
    api.startTypist?.(f.id);
    api.watchPresence(f.id, (list) => {
      here = { [f.id]: livePresence(list, f, me).map((x) => x.name.split(' ')[0]) };
      const c = cardOf();
      if (c) V.updatePrev(c, { here: here[f.id] });
    });
  }
}
