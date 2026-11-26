// The new Admin (v3), the Suite home: the browser part (U3 Live and recent, docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md).
// Waits for the frame to say who the person is, reads the apps that person may see (apps.sources.js, once each), and
// draws the page (apps.view.js). Right-click on any tile or file: Open, Open in a new tab, Copy link, Keep at the top,
// Remove from recent. The last two are kept in this browser only (localStorage), with Undo.
// The one thing followed after drawing: the live deck's answer count (Slides' own watchLive, one room), when Slides has it.
import * as limits from '../../../../shared/schemas/cohort-limits.js';
import { bindLinkMenu } from '../ui/ctx.js';
import { showToast } from '../ui/toast.js';
import { upgradeFaces } from '../ui/face.js';
import { HOME_ZONE, localParts } from '../meet/time.js';
import { readAll, SOURCES } from './apps.sources.js';
import * as V from './apps.view.js';

const STORE = 'aisin:suite:home';

/** This browser's own choices: { pinned: [key], hidden: [key] }. Never throws: blocked storage keeps them for this page. */
export function makeChoices(store) {
  let mem = { pinned: [], hidden: [] };
  try {
    const v = JSON.parse(store?.getItem(STORE) || 'null');
    if (v && Array.isArray(v.pinned) && Array.isArray(v.hidden)) mem = { pinned: v.pinned.filter((k) => typeof k === 'string').slice(0, 50), hidden: v.hidden.filter((k) => typeof k === 'string').slice(0, 200) };
  } catch {
    /* blocked or broken: start empty */
  }
  const save = () => {
    try {
      store?.setItem(STORE, JSON.stringify(mem));
    } catch {
      /* blocked: kept for this page only */
    }
  };
  return {
    get: () => ({ pinned: [...mem.pinned], hidden: [...mem.hidden] }),
    pin(key) {
      const on = !mem.pinned.includes(key);
      mem.pinned = on ? [key, ...mem.pinned] : mem.pinned.filter((k) => k !== key);
      save();
      return on;
    },
    hide(key) {
      mem.hidden = [...mem.hidden.filter((k) => k !== key), key];
      mem.pinned = mem.pinned.filter((k) => k !== key);
      save();
    },
    unhide(key) {
      mem.hidden = mem.hidden.filter((k) => k !== key);
      save();
    },
  };
}

const waitShell = (doc, win, ms = 8000) =>
  win.aisinShell?.me
    ? Promise.resolve(win.aisinShell)
    : new Promise((done) => {
      const t = setTimeout(() => done(win.aisinShell || null), ms);
      doc.addEventListener('v2:ready', (e) => {
        clearTimeout(t);
        done(win.aisinShell || e.detail || null);
      }, { once: true });
    });

/** Every app's files as one list, from what readAll() returned. */
export function itemsOf(data, o) {
  return [
    ...V.fromDocs(data.docs, o),
    ...V.fromForms(data.forms, o),
    ...V.fromDecks(data.slides?.decks, o),
    ...V.fromThreads(data.email, o),
    ...V.fromPolls(data.calendar, o),
  ];
}

export async function boot({ esc, doc = document, win = window, sources = SOURCES, store = null } = {}) {
  const root = doc.getElementById('apps-v3');
  if (!root) return;
  V.useEscape(esc);
  root.innerHTML = V.renderLoading();
  const shell = await waitShell(doc, win);
  const review = shell?.review || {};
  const mock = !!shell?.mock;
  if (mock && review.state === 'loading') return;
  const me = shell?.me || null;
  const may = review.state === 'empty' ? {} : V.appsFor(me, shell?.cohort?.id, limits);
  const choices = makeChoices(store ?? (() => {
    try {
      return win.localStorage;
    } catch {
      return null;
    }
  })());
  let stopLive = null;
  let items = [];
  let failed = [];
  let now = Date.now();

  const zone = typeof shell?.zone === 'string' && shell.zone ? shell.zone : HOME_ZONE;
  const draw = () => {
    root.innerHTML = V.renderSuite(V.suiteVm({ items, failed, now, ...choices.get() }));
    upgradeFaces(root);
    follow();
  };

  let slidesApi = null;
  let lastLive = null;
  async function load() {
    now = Date.now();
    const ctx = { mock, as: review.as || 'owner', loc: win.location, me, now, today: localParts(zone, now).date, zone };
    const r = await readAll(may, ctx, { sources });
    slidesApi = r.data.slides?.api || null;
    items = itemsOf(r.data, { now, zone, mock, as: review.as || 'owner' });
    failed = r.failed;
    draw();
  }

  // the live deck's answers, one room, the aggregate only (Slides' own watchLive); stops when the page goes
  function follow() {
    stopLive?.();
    stopLive = null;
    const tile = root.querySelector('.sui-lt[data-app="slides"]');
    const id = tile?.getAttribute('data-key')?.slice('slides:'.length);
    if (!id || typeof slidesApi?.watchLive !== 'function') return;
    // a redraw (Keep at the top, Remove from recent) keeps the last count until the room speaks again
    const kept = tile.querySelector('[data-live-line]');
    if (kept && lastLive?.id === id) {
      kept.innerHTML = lastLive.html;
      kept.title = lastLive.title;
    }
    try {
      stopLive = slidesApi.watchLive({ id }, ({ sum, here }) => {
        const n = Number(sum?.n);
        const line = tile.querySelector('[data-live-line]');
        if (!line || !Number.isFinite(n)) return;
        const code = (line.textContent.match(/code [\d ]+$/) || [''])[0];
        const said = `${n}${Number(here) > 0 ? ` of ${Number(here)}` : ''} answered${code ? `, ${code}` : ''}`;
        line.innerHTML = `<strong>${esc(String(n))}</strong>${esc(said.slice(String(n).length))}`;
        line.title = said;
        lastLive = { id, html: line.innerHTML, title: said };
      }) || null;
    } catch {
      stopLive = null;
    }
  }
  win.addEventListener?.('pagehide', () => stopLive?.());

  if (typeof root.addEventListener === 'function') {
    bindLinkMenu(root, '[data-ctx]', {
      win,
      extra: (el) => (el.matches('.sui-item') ? V.fileMenu(el.getAttribute('data-pinned') === '1') : []),
      onExtra: (key, el) => {
        const k = el.getAttribute('data-key');
        if (!k) return;
        if (key === 'pin') {
          const on = choices.pin(k);
          draw();
          showToast(on ? 'Kept at the top' : 'No longer kept at the top', { doc });
        }
        if (key === 'hide') {
          choices.hide(k);
          draw();
          showToast('Removed from recent', { doc, undo: () => { choices.unhide(k); draw(); } });
        }
      },
    });
    root.addEventListener('click', (e) => {
      if (!e.target.closest?.('[data-retry]')) return;
      root.innerHTML = V.renderLoading();
      load();
    });
  }
  await load();
}
