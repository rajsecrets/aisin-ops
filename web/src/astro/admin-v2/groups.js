// Times and groups (admin v2, T18): the page entry. Picks the live API or the sample (?mock=1), reads the review
// states, loads the board and mounts the Preact screen in #groups-app.
//
// Review states (off on aisafetyindia.org, as every admin page):
//   ?mock=1                       sample data, nothing written anywhere
//   &state=published|empty|early|clashes
//   &tab=all|tech|gov|fac         the tab to open on
//   &seg=times                    open on the Times segment (best times and the heat map)
//   &open=<groupId>|np:<trackId>  a group row (or Not placed) opened
//   &zone=mine                    times in the viewer's zone (the sample viewer is in London)
//   &as=operator|viewer           an operator with Groups but not Approve; one with People only (read only)
//   &dialog=publish               open the publish preview
//   &w=phone                      the page framed at 375 wide
// Cohort: ?cohort=<id>, or the cohort switcher's choice on <html data-cohort> (the admin v2 shell, T05).

import { isLiveHost } from '../../../../shared/sites.js';
import { liveApi } from './groups.api.js';
import { App, bindUi } from './groups.view.js';

// served by our own server (T01 and T16); outside Astro's bundle on purpose
const VENDOR = '/vendor/preact-htm.js';
const UNDO = '/cohort/undo.js';

const root = document.getElementById('groups-app');
const Q = new URLSearchParams(location.search);
if (isLiveHost(location.hostname)) ['mock', 'state', 'tab', 'zone', 'as', 'dialog', 'w', 'seg', 'open'].forEach((k) => Q.delete(k));
const MOCK = Q.get('mock') === '1';
if (Q.get('w') === 'phone') document.documentElement.classList.add('ga-phone');

const say = (text) => {
  root.setAttribute('aria-busy', 'false');
  root.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'ga-empty';
  p.textContent = text;
  root.append(p);
};

// The shared 10 second undo toast (T16), when it is on the page; the screen has its own small one otherwise
async function undoToast() {
  try {
    const m = await import(/* @vite-ignore */ UNDO);
    return typeof m.showUndo === 'function' ? m.showUndo : null;
  } catch {
    return null;
  }
}

async function start() {
  // 2.12: the Preact bundle and the Undo toast load while the board is read, not after it (the board is the slow part).
  // The board itself is not painted from the tab cache: a group board is edited with versions (LOGIC 4.4), and an
  // old copy on screen would only invite a conflict.
  const uiP = import(/* @vite-ignore */ VENDOR);
  const undoP = undoToast();
  uiP.catch(() => {});
  const cohortId = Q.get('cohort') || document.documentElement.dataset.cohort || '';
  let api;
  let data;
  if (MOCK) {
    const { mockApi, mockData } = await import('./groups.mock.js');
    const d = mockData({ now: Date.now(), state: Q.get('state') || '' });
    const as = Q.get('as');
    if (as === 'operator') d.me = { ...d.me, admin: false, powers: ['groups'] };
    if (as === 'viewer') d.me = { ...d.me, admin: false, powers: ['people'] };
    api = mockApi(d);
    data = await api.load({ cohortId: d.cohort.id });
    data.me = d.me;
  } else {
    if (!cohortId) return say('Pick a cohort first.');
    try {
      ({ api } = await liveApi());
      data = await api.load({ cohortId });
    } catch (e) {
      if (e?.code === 'permission-denied' || e?.code === 'unauthenticated') return say('This page needs the Groups and times power in this cohort. Ask an admin.');
      return say('Could not load the groups. Check your connection and reload.');
    }
  }
  const ui = await uiP;
  bindUi(ui);
  const showUndo = await undoP;
  root.setAttribute('aria-busy', 'false');
  root.innerHTML = '';
  ui.render(
    ui.h(App, {
      api,
      initial: data,
      cohortId: cohortId || data.cohort.id,
      start: { tab: Q.get('tab'), zone: Q.get('zone'), dialog: Q.get('dialog'), seg: Q.get('seg'), open: Q.get('open') },
      showUndo,
    }),
    root,
  );
}

start();
