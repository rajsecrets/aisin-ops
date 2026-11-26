// The new Admin (v3), Follow alumni: the browser part. Mounts into <div id="alumni-v3"> (alumni.astro). The plan:
// docs/build/ADMIN-V3-ALUMNI-PLAN.md. The drawing is alumni.view.js; this file asks a source for the data and listens.
//
// The source is one small object (the shape is in the plan and at the top of alumni.view.js):
//   review mode (?mock=1 on a test host, K.reviewOf)   alumni.mock.js: the mockup's sample, reminders kept in memory
//   live                                               liveSource(): only what the app already reads
//       the cohort   the shell's own cohort records (window.aisinShell.cohorts: name and endDate, as Certificates reads them)
//       the people   People's callable (cohortPeopleList, tab participants), page by page
//       the answers  nothing stores them yet, so known is false, and Remind is not drawn
// Nothing is written anywhere from this page. Reminders (review mode only) change the sample's memory, nothing else.
//
// Review states: ?mock=1 the sample (the 6 month check went out, the 12 month check has not);
//   &state=loading|empty|error the three plain states.
//
// A person's own page is a state of this page: the address hash #person-<id>. The browser's Back button and Escape
// leave it. The toolbar (the frame's title and line, and the one main button) is drawn here after each draw.

import * as K from '../admin-v2/inbox.kit.js';
import * as V from './alumni.view.js';
import { upgradeFaces } from './parts/face.js';
import { bindLinkMenu } from '../ui/ctx.js';

const MAX_PAGES = 60; // 60 pages of 25 people: more than any cohort

/** The finished cohort to follow: the shell's chosen one when it has ended, else the one that ended last. */
export function pickCohort(cohorts, chosen, today, may = () => true) {
  const ended = (c) => c && V.okIso(c.endDate) && c.endDate < today && may(c.id);
  const list = (Array.isArray(cohorts) ? cohorts : []).filter(ended);
  if (chosen && ended(chosen) && list.some((c) => c.id === chosen.id)) return chosen;
  return list.sort((a, b) => (a.endDate < b.endDate ? 1 : a.endDate > b.endDate ? -1 : 0))[0] || null;
}

/** Does this person hold the People power for this cohort: an admin, an all-cohorts grant, or a grant for the cohort. */
export const mayViewCohort = (me, id) => !!me && (me.role === 'admin' || (me.powers?.['*'] || []).includes('peopleView') || (me.powers?.[id] || []).includes('peopleView'));

/** The live source: the shell's cohort and People's callable. known is false: the answers are not stored yet. */
export async function liveSource({ shell = () => window.aisinShell, today = () => K.istKey(new Date()), backend = null } = {}) {
  const api = backend || (await (await import('../admin-v2/people.client.js')).backendFor({ mock: false }));
  return {
    mock: false,
    canRemind: false,
    async load() {
      const sh = shell() || {};
      const now = today();
      const cohort = pickCohort(sh.cohorts, sh.cohort, now, (id) => mayViewCohort(sh.me, id));
      const base = { today: now, months: [6, 12], known: false };
      if (!cohort) return { ...base, cohort: null, people: [] };
      const people = [];
      let cursor = null;
      for (let i = 0; i < MAX_PAGES; i += 1) {
        const r = await api.listPeople({ cohortId: cohort.id, tab: 'participants', filter: null, trackId: null, view: 'checklist', q: '', cursor, limit: 25 });
        for (const p of r?.items || []) if (p?.uid) people.push({ id: String(p.uid), name: String(p.name || ''), answers: {} });
        cursor = r?.next || null;
        if (!cursor) break;
      }
      return { ...base, cohort: { id: cohort.id, name: String(cohort.name || ''), ended: cohort.endDate }, people };
    },
    async remind() {
      throw new Error('Sending a reminder needs a server that does not exist yet');
    },
    async unremind() {
      throw new Error('Sending a reminder needs a server that does not exist yet');
    },
  };
}

export async function boot({ esc, root = document.getElementById('alumni-v3'), loc = location } = {}) {
  if (!root) return;
  V.useEscape(esc);
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const R = K.reviewOf(loc.search, loc.hostname);
  const $ = (id) => doc.getElementById(id);

  // ---------- the frame's toolbar: the title, the line beside it, the one main button ----------
  const setBar = (vm, person = null) => {
    const title = doc.querySelector('.ax-bar .ax-title');
    if (title) title.textContent = V.titleOf(vm, person);
    const sub = $('ax-sub');
    if (sub) sub.textContent = person ? vm.cohortName : V.subOf(vm);
    const tools = $('v2-topr');
    if (!tools) return;
    let slot = $('al-bar');
    if (!slot) {
      slot = doc.createElement('div');
      slot.id = 'al-bar';
      slot.className = 'al-bar';
      tools.before(slot);
    }
    const html = person ? '' : V.barHtml(vm);
    if (slot.innerHTML !== html) slot.innerHTML = html;
    // the phone's one Back (declutter review 25 Nov 2026): on a person it names this list, Follow alumni, and leads to it
    const pb = doc.querySelector('.ax-bar .ax-pback');
    const words = pb?.querySelector('span');
    if (pb && words) {
      if (!('alHref' in pb.dataset)) {
        pb.dataset.alHref = pb.getAttribute('href') || '';
        pb.dataset.alWords = words.textContent;
      }
      if (person) {
        pb.setAttribute('href', V.selfHref(vm.mock));
        pb.setAttribute('data-al-list', '');
        words.textContent = 'Follow alumni';
      } else {
        pb.setAttribute('href', pb.dataset.alHref);
        pb.removeAttribute('data-al-list');
        words.textContent = pb.dataset.alWords;
      }
    }
  };

  // ---------- the small note with Undo (the mockup's: ink, white words, no timer; the next tap closes it) ----------
  let undo = null;
  const note = doc.createElement('div');
  note.className = 'al-toast';
  note.id = 'al-toast';
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  doc.body.append(note);
  let openedAt = NaN;
  const say = (text, onUndo = null) => {
    undo = text ? onUndo : null;
    if (text) openedAt = Date.now();
    if (text) note.innerHTML = V.noteHtml(text);
    note.classList.toggle('open', !!text);
  };

  root.innerHTML = V.renderLoading();
  setBar(null);
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['peopleView'])) {
    root.innerHTML = V.renderMessage('You need the People power for this. Ask an admin.', { mock: R.mock });
    return;
  }

  let source;
  try {
    source = R.mock ? (await import('./alumni.mock.js')).mockSource({ state: R.state }) : await liveSource();
  } catch {
    root.innerHTML = V.renderError(R.mock);
    return;
  }

  const S = { data: null, m: null, all: false, reminded: {}, id: null, last: null, busy: false };
  const vmNow = () => V.build(S.data, { m: S.m, all: S.all, reminded: S.reminded, mock: source.mock, canRemind: source.canRemind });

  // the ring glides to the check on screen
  function place() {
    const track = $('al-track');
    const halo = $('al-halo');
    const on = track?.querySelector('.al-stop[aria-pressed="true"] .al-node');
    if (!halo || !on) return;
    const t = track.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    halo.style.transform = `translate(${r.left - t.left - 6}px,${r.top - t.top - 6}px)`;
    halo.style.opacity = '1';
  }

  function drawList(focusId = null) {
    const vm = vmNow();
    S.id = null;
    root.innerHTML = V.renderPage(vm);
    upgradeFaces(root);
    setBar(vm);
    if (vm.state !== 'list') return;
    S.m = vm.m;
    win.requestAnimationFrame(() => {
      place();
      win.requestAnimationFrame(() => $('al-track')?.classList.add('ready'));
    });
    if (focusId) {
      // coming back from a person: their row, with the rest of the list open if they were folded away
      const inRest = !!root.querySelector(`#al-rest [data-id="${CSS.escape(focusId)}"]`);
      if (inRest && !S.all) {
        S.all = true;
        refresh(false);
      }
      root.querySelector(`.al-people [data-id="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
    }
  }

  // everything that depends on the check on screen, changed in place so the ring, the dots and the fold can move
  function refresh(fade) {
    const vm = vmNow();
    if (vm.state !== 'list' || !$('al-track')) return;
    S.m = vm.m;
    $('al-big').innerHTML = V.renderSummary(vm);
    const dots = $('al-dots');
    dots.hidden = !V.dotsShown(vm);
    dots.setAttribute('aria-label', V.dotsShown(vm) ? `${vm.answered} of ${vm.total} have answered` : 'Not sent yet');
    [...dots.children].forEach((d, i) => d.classList.toggle('on', V.dotsShown(vm) && i < vm.answered));
    root.querySelectorAll('.al-stop[data-m]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.m) === vm.m)));
    place();
    const head = vm.foldable ? vm.rows.slice(0, V.FOLD) : vm.rows;
    $('al-first').innerHTML = V.renderRows(head, V.remindRowHtml(vm));
    $('al-rest').innerHTML = vm.foldable ? V.renderRows(vm.rows.slice(V.FOLD)) : '';
    upgradeFaces(root);
    $('al-more').hidden = !vm.foldable;
    $('al-all').hidden = !vm.foldable;
    $('al-more').classList.toggle('open', vm.open);
    $('al-all').setAttribute('aria-expanded', String(vm.open));
    $('al-all').firstElementChild.textContent = V.allLabel(vm);
    if (fade) {
      const box = $('al-people');
      box.classList.remove('fresh');
      void box.offsetWidth;
      box.classList.add('fresh');
    }
    setBar(vm);
  }

  function drawPerson(id) {
    const vm = vmNow();
    S.id = id;
    S.last = id;
    root.innerHTML = V.renderPerson(vm, id);
    const p = vm.people?.find((x) => x.id === id);
    setBar(vm, p || null);
    if (!p) {
      const t = doc.querySelector('.ax-bar .ax-title');
      if (t) t.textContent = V.titleOf(vm);
    }
    root.querySelector('.al-back')?.focus({ preventScroll: true });
    win.scrollTo(0, 0);
  }

  // the address decides which page is shown
  function route() {
    if (!S.data) return;
    const id = V.parseHash(loc.hash);
    if (id) return drawPerson(id);
    const came = S.id ? S.last : null;
    drawList(came);
  }

  // ---------- touch ----------
  // right click (owner rule 9): Open, a new tab, Copy link
  bindLinkMenu(root, '[data-ctx]');
  root.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const stop = t.closest('.al-stop[data-m]');
    const all = t.closest('#al-all');
    const list = t.closest('[data-list]');
    if (stop) {
      S.m = Number(stop.dataset.m);
      say(null);
      refresh(true);
    } else if (all) {
      S.all = !S.all;
      $('al-more').classList.toggle('open', S.all);
      all.setAttribute('aria-expanded', String(S.all));
      all.firstElementChild.textContent = V.allLabel(vmNow());
    } else if (list) {
      e.preventDefault();
      if (loc.hash) win.history.pushState(null, '', loc.pathname + loc.search);
      route();
    }
  });

  // the toolbar lives in the frame, outside the page, so its taps are heard on the document
  doc.addEventListener('click', async (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('.ax-pback[data-al-list]')) {
      e.preventDefault();
      if (loc.hash) win.history.pushState(null, '', loc.pathname + loc.search);
      return route();
    }
    if (t?.closest('#al-go, [data-remind]') && !S.busy) {
      const vm = vmNow();
      if (vm.state !== 'list' || !vm.pending.length) return;
      const month = vm.m;
      const ids = vm.pending.slice();
      S.busy = true;
      try {
        await source.remind(month, ids);
      } catch {
        S.busy = false;
        return say('Reminders could not be sent. Try again.');
      }
      S.busy = false;
      const had = S.reminded[month] ? new Set(S.reminded[month]) : null;
      S.reminded[month] = new Set([...(S.reminded[month] || []), ...ids]);
      refresh(false);
      say(`Reminder sent to ${V.plural(ids.length, 'person', 'people')}`, async () => {
        try {
          await source.unremind(month, ids);
        } catch {
          return;
        }
        if (had) S.reminded[month] = had;
        else delete S.reminded[month];
        if (!S.id) refresh(false);
      });
    } else if (t?.closest('#al-toast [data-undo]')) {
      const u = undo;
      say(null);
      if (u) u();
    } else if (!t?.closest('#al-toast') && V.noteGraceOver(openedAt, Date.now())) say(null);
  });

  // Escape: close the note, else leave a person for the list, else leave the list for People. It leaves alone anything
  // the frame has open (its menu, its search, a sheet) and any field being typed in.
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const el = doc.activeElement;
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    if (doc.documentElement.classList.contains('ax-side-open') || doc.querySelector('dialog[open]')) return;
    const scrim = $('v2-scrim');
    if (scrim && !scrim.hidden) return;
    if (note.classList.contains('open')) return say(null);
    if (!S.data) return;
    if (S.id) {
      if (loc.hash) win.history.pushState(null, '', loc.pathname + loc.search);
      return route();
    }
    win.location.assign(V.peopleHref(source.mock)); // the list: Escape goes back to People, as the toolbar's arrow does
  });

  win.addEventListener('hashchange', route);
  win.addEventListener('popstate', route);
  win.addEventListener('resize', place);
  doc.fonts?.ready?.then(place);

  // the cohort the frame has chosen can change: the live page follows it
  doc.addEventListener('v2:cohort', async () => {
    if (source.mock || !S.data) return;
    try {
      const next = await source.load();
      if (next.cohort?.id !== S.data.cohort?.id) {
        S.data = next;
        S.m = null;
        S.reminded = {};
        route();
      }
    } catch {
      /* the page stays as it was */
    }
  });

  try {
    S.data = await source.load();
  } catch {
    root.innerHTML = V.renderError(source.mock);
    return;
  }
  route();
}
