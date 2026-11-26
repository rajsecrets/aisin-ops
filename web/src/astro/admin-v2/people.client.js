// Admin People and Attendance (task T30): the browser module. Mounts into <section id="people-v2"> (people.astro),
// inside the admin v2 shell (AdminV2.astro, T05). Approved design: slides 37, 38 and 39.
//
//   Calm pass: search, Participants | Facilitators | Waitlist (T15's screen), the Filter menu (Not placed, Not on Slack,
//   At risk, Out of reach, the track), the More menu (Choose people, Email selected, Add facilitator, Attendance grid);
//   search is this page's field and the shell's search box (v2:search).
//   Paged: 50 at a time, "Show more" asks the server for the next page (never the whole cohort).
//   A row (or #person-<uid> in the address, as Today links) opens the person sheet: sessions and how each counted,
//   emails and onboarding, the history from the event log, Correct a mark (with a reason), Move group, Next cohort.
//
// Data: LIVE through the callables named in BACKEND below (people.server.js and sessions.server.js wrapped by the
// coordinator, INTEGRATION-T30.md; corrections, check-ins, moves and reminders are other tasks' callables). Nothing is
// written from the browser. Review states (never on the live host): ?mock=1 &as=owner|operator|reviewer
// &state=loading|error|empty &view=attendance &tab=facilitators &filter=atRisk.
// The cohort: data-cohort on the root, else ?cohort=, else the shell's (window.aisinShell, v2:ready, v2:cohort).

import { isLiveHost } from '../../../../shared/sites.js';
import { announce, keepFocus, liveRegion } from './people.focus.js';
import { correctionProblem, emailProblem, facilitatorProblem, FILTERS, inviteWords, MAX_EMAIL, TABS } from './people.logic.js';
import { IC, renderCorrect, renderEmailForm, renderError, renderFacilitatorForm, renderHead, renderList, renderLoading, renderFailure, renderPerson } from './people.view.js';

const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js
export const PAGE_SIZE = 25;
export const CALLABLES = Object.freeze({
  listPeople: 'cohortPeopleList',
  personStory: 'cohortPersonStory',
  sessionsWeek: 'cohortSessionsWeek',
  sessionDetail: 'cohortSessionDetail',
  correctMark: 'attendanceCorrect', // T24 attendance.js { memberId, number, to, reason }
  teamCheckIn: 'submitCheckIn', // T25 checkin.js { sessionId, result, note } (the team may check in for a group)
  moveSession: 'moveSession', // T26 requests.js { sessionId, startAt, version, reason }
  // G21 admin-actions.js (INTEGRATION-G21.md section 2): the buttons T30 drew before the server had them
  remindFeedback: 'remindFeedback', // { cohortId, sessionId }
  emailSelected: 'cohortEmailSelected', // { cohortId, uids, subject, body, requestId }
  addFacilitator: 'cohortAddFacilitator', // { cohortId, email, name, trackId, confirmSpelling? }
  skipWeek: 'cohortSkipWeek', // { cohortId, weekOf, groupId?, trackId?, reason?, preview? }
  addSession: 'cohortAddSession', // { cohortId, groupId, number, startsAt, reason?, preview? }
  cancelUndo: 'cancelUndo', // T16 { holdId }: the Undo button of a held action
});

/** What each server callable takes, from what the screens send (the screens keep their own field names). */
export const ARGS = Object.freeze({
  correctMark: ({ cohortId, uid, number, to, reason }) => ({ memberId: `${cohortId}_${uid}`, number, to, reason }),
  teamCheckIn: ({ sessionId, result, note }) => ({ sessionId, result, ...(note ? { note } : {}) }),
  moveSession: ({ sessionId, startsAt, startAt, reason, version }) => ({ sessionId, startAt: startAt ?? startsAt, version, reason: reason || null }),
  remindFeedback: ({ cohortId, sessionId }) => ({ cohortId, sessionId }),
  emailSelected: ({ cohortId, uids, subject, body, requestId }) => ({ cohortId, uids, subject, body, requestId }),
  addFacilitator: ({ cohortId, email, name, trackId, confirmSpelling }) => ({ cohortId, email, name, trackId, ...(confirmSpelling ? { confirmSpelling: true } : {}) }),
  skipWeek: ({ cohortId, weekOf, groupId, trackId, reason, preview }) => ({ cohortId, weekOf, ...(groupId ? { groupId } : {}), ...(trackId ? { trackId } : {}), ...(reason ? { reason } : {}), ...(preview ? { preview: true } : {}) }),
  addSession: ({ cohortId, groupId, number, startsAt, reason, preview }) => ({ cohortId, groupId, number, startsAt, ...(reason ? { reason } : {}), ...(preview ? { preview: true } : {}) }),
  cancelUndo: ({ holdId }) => ({ holdId }),
});

/** A request id made once per compose, so a double tap or a retry never sends twice (8 to 64 of A-Za-z0-9_-). */
export function requestId(rand = globalThis.crypto) {
  if (rand?.randomUUID) return rand.randomUUID().replace(/-/g, '');
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** A held action (T16: { state: 'held', holdId, seconds }) shows the shared Undo toast. Returns true when it was held. */
export async function showHeld(api, r, message, load = () => import(/* @vite-ignore */ '/cohort/undo.js')) {
  if (r?.state !== 'held' || typeof r.holdId !== 'string') return false;
  try {
    const { showUndo } = await load();
    showUndo({ holdId: r.holdId, seconds: Number.isFinite(r.secondsLeft) ? r.secondsLeft : r.seconds, message, cancel: (holdId) => api.cancelUndo({ holdId }) });
  } catch {
    say(null, `${message}. It starts in ${r.seconds ?? 10} seconds.`);
  }
  return true;
}

/** A list filter from the address (?filter=, as the Certificates tiles link): only a known name, else null. */
export const pickFilter = (v) => (typeof v === 'string' && Object.hasOwn(FILTERS, v) ? v : null);

export function reviewOf(loc = location) {
  const q = new URLSearchParams(loc.search);
  const on = !LIVE_HOST.test(loc.hostname) && q.get('mock') === '1';
  // the filter is read live too (the review states above stay sample only)
  return { mock: on, q: on ? q : new URLSearchParams(), cohort: q.get('cohort'), filter: pickFilter(q.get('filter')) };
}

/** The data source: the sample (?mock=1, never on the live host) or the callables. */
export async function backendFor(review) {
  if (review.mock) {
    const { mockBackend } = await import('./people.mock.js');
    return mockBackend({ as: review.q.get('as') || 'owner', state: review.q.get('state') });
  }
  let call;
  // 2.12: the Firebase glue and the functions SDK start loading now, so the first callable does not wait for them
  const booting = import(/* @vite-ignore */ '/firebase/firebase-auth.js').then(async (fb) => ({ fb, F: await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`) }));
  booting.catch(() => {});
  const fn = async (name, data) => {
    if (!call) {
      const { fb, F } = await booting;
      const f = F.getFunctions(fb.app, 'asia-south1');
      call = (n, d) => F.httpsCallable(f, n, { timeout: 40000 })(d).then((r) => r.data);
    }
    try {
      return await call(name, data);
    } catch (e) {
      throw Object.assign(new Error(e?.message || 'Something went wrong. Try again.'), { code: e?.code, details: e?.details });
    }
  };
  return Object.fromEntries(Object.entries(CALLABLES).map(([k, name]) => [k, (data) => fn(name, ARGS[k] ? ARGS[k](data) : data)]));
}

// 2.12: this tab's last known answer (cohort/cache.js: one person per tab, wiped on sign-out). paintRead() shows the
// kept answer through show(data) at once, then resolves to the fresh one (kept for next time). Not in review states
// and not on a failed sign-in: then it is just fetcher().
let tabP = null;
function tabCache(review) {
  if (review?.mock) return Promise.resolve(null);
  return (tabP ||= Promise.all([import(/* @vite-ignore */ '/cohort/cache.js'), import(/* @vite-ignore */ '/firebase/firebase-auth.js')])
    .then(async ([C, A]) => {
      const uid = (await A.AUTH.ready())?.uid;
      return uid ? { C, uid } : null;
    })
    .catch(() => null));
}
export async function paintRead(review, key, fetcher, show) {
  const t = await tabCache(review);
  if (!t) return fetcher();
  return t.C.paint(key, t.uid, fetcher, (d, o) => o.stale && show(d));
}

/** The shell's cohort and zone, or what the page and address say. */
export function shellContext(root, review) {
  const s = window.aisinShell || {};
  return { cohortId: root.dataset.cohort || review.cohort || s.cohort?.id || null, zone: s.zone || null };
}

const trackShort = (name) => String(name || '').replace(/\bAI\b/g, '').replace(/\bSafety\b/g, '').replace(/\s+/g, ' ').trim() || name;

/** A dialog on the right (a full screen sheet on phones): focus moves in, Escape and the close button leave. It goes
 *  on <body>: the page root is a size container, which would otherwise hold position: fixed inside it. */
export function openSheet(root, cls, html, onClose) {
  const back = document.activeElement;
  document.querySelector('body > .pp-scrim')?.remove();
  document.querySelector('body > .pp-sheet')?.remove();
  const scrim = document.createElement('div');
  scrim.className = 'pp-scrim';
  const sheet = document.createElement('div');
  sheet.className = `pp-sheet cm-sheet ${cls}`;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'pp-sheet-title');
  sheet.tabIndex = -1;
  sheet.innerHTML = html;
  document.body.append(scrim, sheet);
  const close = () => {
    scrim.remove();
    sheet.remove();
    document.removeEventListener('keydown', key);
    onClose?.();
    if (back && document.contains(back)) back.focus();
  };
  const key = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
    if (e.key === 'Tab') {
      const f = [...sheet.querySelectorAll('a[href],button,select,textarea,input,summary,[tabindex="0"]')].filter((x) => !x.disabled && x.getClientRects().length);
      if (!f.length) return;
      if (!sheet.contains(document.activeElement) || document.activeElement === sheet) {
        e.preventDefault();
        (e.shiftKey ? f[f.length - 1] : f[0]).focus();
      } else if (e.shiftKey && document.activeElement === f[0]) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
        e.preventDefault();
        f[0].focus();
      }
    }
  };
  document.addEventListener('keydown', key);
  scrim.addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
  });
  (sheet.querySelector('[data-close]') || sheet).focus();
  // a redraw inside the sheet keeps the place, else the title (the close button when there is none)
  const set = (h) => keepFocus(sheet, () => (sheet.innerHTML = h), ['#pp-sheet-title', '[data-close]']);
  return { sheet, close, set };
}

/** Close every open More or Filter menu in a scope (details.cm-more). */
export function closeMenus(scope = document) {
  for (const d of scope.querySelectorAll('details.cm-more[open]')) d.open = false;
}
/** A tap outside an open menu, or Escape, closes it (the menu's own button toggles it). */
export function closeMenusOutside(scope) {
  document.addEventListener('click', (e) => {
    for (const d of scope.querySelectorAll('details.cm-more[open]')) if (!d.contains(e.target)) d.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = scope.querySelector('details.cm-more[open]');
    if (open) {
      open.open = false;
      open.querySelector('summary')?.focus();
    }
  });
}

/** Say a line in the page's polite status region (made at mount, before any message). */
export function say(_root, text, cls = 'pp-say') {
  announce(cls, text);
}

/**
 * views: the drawing of the page. Admin v2 by default; the new Admin (v3, admin-v3/people.view.js) passes its own:
 *   renderList, renderLoading, renderFailure       the list, as in v2
 *   renderPage(vm, bodyHtml)                       the page around the list (it keeps a [data-body] box)
 *   afterDraw(vm, root)                            after each list draw (v3 puts the tabs in the toolbar)
 *   controls(root)                                 elements outside root whose taps count as the page's (the toolbar)
 *   renderPersonPage(story, zone), renderPersonLoading(), renderPersonFailure(e), afterPerson(story | null, root)
 *                                                  one person as a page in place of the list (#person-<uid>), not a sheet
 */
export function mountPeople(root, { api, review, views = null }) {
  const V = { renderHead, renderList, renderLoading, renderFailure, ...(views || {}) };
  const inPage = typeof V.renderPersonPage === 'function';
  const q0 = review.q;
  const st = {
    cohortId: null,
    zone: null,
    tab: Object.hasOwn(TABS, q0.get('tab')) ? q0.get('tab') : 'participants',
    filter: pickFilter(q0.get('filter')) || pickFilter(review.filter),
    view: q0.get('view') === 'attendance' ? 'attendance' : 'checklist',
    trackId: null,
    q: '',
    page: null,
    counts: null,
    sheet: null,
    picked: new Map(), // uid -> name, for Email selected (kept across pages, cleared when the cohort changes)
    selecting: false, // the boxes beside each name show only while choosing people (More, Choose people)
  };
  liveRegion('pp-say');
  const trackFromHash = /^#track-([a-z][a-z0-9-]{0,39})$/.exec(location.hash);
  if (trackFromHash) st.trackId = trackFromHash[1];
  let seq = 0;
  // the page lives in its own box, so a redraw never takes an open sheet with it
  const page = document.createElement('div');
  root.replaceChildren(page);
  // the new Admin: one person is a page of its own, drawn in this box while the list waits hidden
  const personBox = inPage ? document.createElement('div') : null;
  if (personBox) {
    personBox.hidden = true;
    root.append(personBox);
  }
  let personUid = null; // the person whose page is open (new Admin only)
  let personSeq = 0;
  let fromList = false; // the person was opened from this list, so Back can go back in the browser history
  const controls = () => [page, ...(V.controls?.(root) || [])].filter(Boolean);
  const inside = (el) => controls().some((c) => c.contains(el));

  const zoneOf = (r) => st.zone || r?.homeZone;
  const vm = () => {
    const p = st.page || { items: [], tracks: [], columns: 0 };
    const total = st.counts ? (st.filter ? st.counts[st.filter] : st.counts[st.tab]) : null;
    return {
      ...p,
      tab: st.tab,
      filter: st.filter,
      view: st.view,
      trackId: st.trackId,
      q: st.q,
      counts: st.counts,
      total,
      pageSize: PAGE_SIZE,
      // while a page loads the track switch stays (the last page's tracks), so the focused track button survives
      tracks: (p.tracks?.length ? p.tracks : st.tracks || []).map((t) => ({ ...t, short: trackShort(t.name) })),
      waitlistHref: st.cohortId ? `/admin-v2/waitlist?cohort=${encodeURIComponent(st.cohortId)}` : null,
      picked: st.picked,
      selecting: st.selecting,
    };
  };
  // every redraw keeps the focused control (a tab, a chip, the search field), else the page title
  const draw = () => {
    keepFocus(page, () => {
      const body = st.page ? V.renderList(vm()) : V.renderLoading();
      page.innerHTML = V.renderPage ? V.renderPage(vm(), body) : `<div class="cm-pg wide pp-pg">${V.renderHead(vm())}<div class="pp-body" data-body>${body}</div></div>`;
    }, ['h1']);
    if (!personUid) V.afterDraw?.(vm(), root);
  };

  let lastKey = null;
  async function load(more = false) {
    if (!st.cohortId) {
      keepFocus(page, () => {
        page.innerHTML = V.renderPage
          ? V.renderPage(vm(), V.renderLoading('Choose a cohort in the menu'))
          : `<div class="cm-pg wide pp-pg"><header class="cm-head pp-head"><div><h1 tabindex="-1">People</h1></div></header>${renderLoading('Choose a cohort in the menu')}</div>`;
      }, ['h1']);
      return;
    }
    const before = more ? st.page?.items.length || 0 : 0;
    const mine = ++seq;
    if (!more) {
      st.page = null;
      draw();
    }
    try {
      const ask = () => api.listPeople({ cohortId: st.cohortId, tab: st.tab, filter: st.filter, trackId: st.trackId, view: st.view, q: st.q, cursor: more ? st.page?.next : null, limit: PAGE_SIZE });
      let r;
      if (more || st.q) r = await ask();
      else {
        // the first page of a list: what this tab showed last time at once, then the fresh page
        const key = `people:${st.cohortId}:${st.tab}:${st.filter}:${st.trackId}:${st.view}`;
        const again = key === lastKey; // a reload after a change: the kept copy is older than the change, never shown
        lastKey = key;
        r = await paintRead(review, key, ask, (d) => {
          if (again || mine !== seq || st.page) return;
          if (d.counts) st.counts = d.counts;
          st.page = d;
          st.tracks = d.tracks || st.tracks;
          draw();
        });
      }
      if (mine !== seq) return;
      if (r.counts) st.counts = r.counts;
      st.page = more ? { ...r, items: [...st.page.items, ...r.items] } : r;
      st.tracks = r.tracks || st.tracks;
      draw();
      // Show more: the first new row, so the keyboard carries on where the list grew
      if (more) (root.querySelectorAll('[data-body] .pp-li, [data-body] tbody tr')[before]?.querySelector('a') || root.querySelector('[data-more]'))?.focus();
      openFromHash();
    } catch (e) {
      if (mine !== seq) return;
      const body = root.querySelector('[data-body]');
      if (body) keepFocus(page, () => (body.innerHTML = V.renderFailure(e)), ['[data-retry]', 'h1']);
    }
  }

  // ---------- Email selected (G21 cohortEmailSelected) ----------

  function openEmail() {
    if (!st.picked.size) {
      st.selecting = true;
      draw();
      say(root, 'Choose people first: tick the box beside each name.');
      root.querySelector('[data-pick-all], [data-pick]')?.focus();
      return;
    }
    if (st.picked.size > MAX_EMAIL) {
      say(root, `Choose at most ${MAX_EMAIL} people at a time. ${st.picked.size} are chosen.`);
      return;
    }
    const people = [...st.picked].map(([uid, name]) => ({ uid, name }));
    const rid = requestId();
    const sh = openSheet(root, 'pp-mail', renderEmailForm(people), () => (st.sheet = null));
    st.sheet = sh;
    sh.sheet.querySelector('input')?.focus();
    sh.sheet.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-email-form]');
      if (!form) return;
      e.preventDefault();
      const values = { subject: form.subject.value.trim(), body: form.body.value.trim() };
      const fail = (msg, field = 'subject') => {
        sh.set(renderEmailForm(people, msg, values, field));
        sh.sheet.querySelector(`[name=${field}]`)?.focus();
      };
      const problem = emailProblem(values);
      if (problem) return fail(problem.text, problem.field);
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Sending';
      try {
        const r = await api.emailSelected({ cohortId: st.cohortId, uids: people.map((p) => p.uid), subject: values.subject, body: values.body, requestId: rid });
        sh.close();
        const n = people.length;
        if (!(await showHeld(api, r, `Sending to ${n} ${n === 1 ? 'person' : 'people'}`))) {
          const skipped = r?.skipped ? ` ${r.skipped} skipped: they opted out or their address bounced.` : '';
          say(root, r?.state === 'already' ? 'That email was already sent. Nothing went twice.' : `Sent to ${r?.sent ?? n}.${skipped}`);
        }
        st.picked.clear();
        st.tracks = null;
        st.selecting = false;
        draw();
      } catch (err) {
        const n = Array.isArray(err?.details?.problems) ? err.details.problems.length : 0;
        fail(`${err?.message || 'Could not send. Try again.'}${n ? ` (${n})` : ''}`, 'body');
      }
    });
  }

  // ---------- Add facilitator (G21 cohortAddFacilitator) ----------

  function openAddFacilitator() {
    const tracks = (st.page?.tracks || st.tracks || []).map((t) => ({ id: t.id, name: t.name }));
    const sh = openSheet(root, 'pp-addfac', renderFacilitatorForm({ tracks, values: { trackId: st.trackId || tracks[0]?.id || '' } }), () => (st.sheet = null));
    st.sheet = sh;
    sh.sheet.querySelector('input')?.focus();
    let values = null;
    const send = async (confirmSpelling = false) => {
      const btn = sh.sheet.querySelector('[type=submit]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Adding';
      }
      try {
        const r = await api.addFacilitator({ cohortId: st.cohortId, ...values, confirmSpelling });
        if (r?.state === 'checkSpelling') {
          sh.set(renderFacilitatorForm({ tracks, values, suggestion: r.suggestion }));
          sh.sheet.querySelector('[data-act=useSuggestion]')?.focus();
          say(root, `Did you mean ${r.suggestion}?`);
          return;
        }
        sh.close();
        if (!(await showHeld(api, r, `Adding ${values.name} as a facilitator`))) {
          say(root, r?.state === 'already' ? `${values.name} already has a facilitator place in this cohort.` : `Added ${values.name} as a facilitator. ${inviteWords(r?.invite)}`);
        }
        st.counts = null;
        load();
      } catch (err) {
        sh.set(renderFacilitatorForm({ tracks, values, problem: err?.message || 'Could not add them. Try again.', field: 'email' }));
        sh.sheet.querySelector('[name=email]')?.focus();
      }
    };
    sh.sheet.addEventListener('submit', (e) => {
      const form = e.target.closest('[data-fac-form]');
      if (!form) return;
      e.preventDefault();
      values = { name: form.elements.name.value.trim(), email: form.elements.email.value.trim(), trackId: form.elements.trackId.value };
      const problem = facilitatorProblem(values, tracks);
      if (problem) {
        sh.set(renderFacilitatorForm({ tracks, values, problem: problem.text, field: problem.field }));
        sh.sheet.querySelector(`[name=${problem.field}]`)?.focus();
        return;
      }
      send(false);
    });
    sh.sheet.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (!t || !values) return;
      if (t.dataset.act === 'useSuggestion') {
        values = { ...values, email: t.dataset.email };
        send(false);
      } else if (t.dataset.act === 'keepSpelling') send(true);
    });
  }

  // ---------- one person as a page (new Admin): read only, as drawn ----------

  async function openPersonPage(uid) {
    const mine = ++personSeq;
    personUid = uid;
    page.hidden = true;
    personBox.hidden = false;
    personBox.innerHTML = V.renderPersonLoading();
    V.afterPerson?.(null, root);
    try {
      const story = await api.personStory({ cohortId: st.cohortId, uid });
      if (mine !== personSeq) return;
      personBox.innerHTML = V.renderPersonPage(story, zoneOf(story));
      V.afterPerson?.(story, root);
    } catch (e) {
      if (mine !== personSeq) return;
      personBox.innerHTML = V.renderPersonFailure(e);
    }
    personBox.querySelector('h1')?.focus();
  }

  function closePersonPage() {
    if (!personUid) return;
    const uid = personUid;
    personSeq += 1;
    personUid = null;
    personBox.hidden = true;
    personBox.innerHTML = '';
    page.hidden = false;
    V.afterDraw?.(vm(), root);
    const esc = globalThis.CSS?.escape ? CSS.escape(uid) : uid.replace(/["\\]/g, '\\$&');
    (page.querySelector(`[data-person="${esc}"]`) || page.querySelector('h1'))?.focus();
  }

  async function openPerson(uid) {
    if (inPage) return openPersonPage(uid);
    let story;
    const sh = openSheet(root, 'pp-person', `<div class="pp-sheet-head"><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div><div class="pp-sheet-body"><h2 id="pp-sheet-title">Loading</h2><p class="cm-small" role="status">Loading the person</p></div>`, () => {
      st.sheet = null;
      if (location.hash.startsWith('#person-')) history.replaceState(null, '', location.pathname + location.search);
    });
    st.sheet = sh;
    const show = async (cursor = null) => {
      const r = await api.personStory({ cohortId: st.cohortId, uid, cursor });
      if (cursor && story) r.timeline.items = [...story.timeline.items, ...r.timeline.items];
      story = r;
      sh.set(renderPerson(story, zoneOf(story)));
    };
    try {
      await show();
      sh.sheet.querySelector('[data-close]')?.focus();
    } catch (e) {
      sh.set(`<div class="pp-sheet-head"><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div><div class="pp-sheet-body"><h2 id="pp-sheet-title">Could not open</h2>${renderFailure(e)}</div>`);
      return;
    }
    sh.sheet.addEventListener('click', async (e) => {
      if (e.target.closest('[data-older]')) {
        e.target.closest('[data-older]').disabled = true;
        await show(story.timeline.next).catch(() => say(root, 'Could not load older entries. Try again.'));
      }
      if (e.target.closest('[data-correct]')) {
        const slot = sh.sheet.querySelector('[data-correct-slot]');
        slot.innerHTML = renderCorrect(story, zoneOf(story));
        slot.querySelector('select,textarea')?.focus();
      }
      if (e.target.closest('[data-cancel]')) {
        sh.sheet.querySelector('[data-correct-slot]').innerHTML = '';
        sh.sheet.querySelector('[data-correct]')?.focus();
      }
    });
    sh.sheet.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-correct-form]');
      if (!form) return;
      e.preventDefault();
      const number = Number(form.number.value);
      const to = form.to.value;
      const reason = form.reason.value.trim();
      const slot = sh.sheet.querySelector('[data-correct-slot]');
      const problem = correctionProblem({ to, reason, number, sessionCount: story.sessions.length });
      const fail = (msg) => {
        slot.innerHTML = renderCorrect(story, zoneOf(story), msg, { number, to });
        const f = slot.querySelector('form');
        f.reason.value = reason;
        f.reason.focus();
      };
      if (problem) return fail(problem);
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Saving';
      try {
        const version = story.sessions[number - 1]?.mark?.version ?? null;
        await api.correctMark({ cohortId: st.cohortId, uid, number, to, reason, version });
        await show();
        say(root, `Session ${number} corrected. It is in the log, and ${story.person.name} gets one short email.`);
        load();
      } catch (err) {
        fail(err?.message || 'Could not save the correction. Try again.');
      }
    });
  }

  function openFromHash() {
    const m = /^#person-([A-Za-z0-9_-]{1,128})$/.exec(location.hash);
    if (inPage) {
      if (!m) closePersonPage();
      else if (personUid !== m[1]) openPersonPage(m[1]);
      return;
    }
    if (m && !st.sheet) openPerson(decodeURIComponent(m[1]));
  }

  closeMenusOutside(page);
  const onClick = (e) => {
    // the new Admin's person page: Back to the list, and Try again
    if (inPage) {
      const back = e.target.closest('[data-back]');
      if (back && inside(back)) {
        e.preventDefault();
        if (fromList && history.length > 1) history.back();
        else {
          history.pushState(null, '', location.pathname + location.search);
          closePersonPage();
        }
        fromList = false;
        return;
      }
      const again = e.target.closest('[data-retry]');
      if (again && personBox.contains(again) && personUid) return openPersonPage(personUid);
    }
    // a choice in a menu closes the menu
    if (e.target.closest('.cm-menu button')) closeMenus(page);
    const act = e.target.closest('[data-act]');
    if (act && inside(act)) {
      if (act.dataset.act === 'email') return openEmail();
      if (act.dataset.act === 'addFacilitator') return openAddFacilitator();
      if (act.dataset.act === 'select' || act.dataset.act === 'selectDone') {
        st.selecting = act.dataset.act === 'select' ? !st.selecting : false;
        draw();
        if (st.selecting) root.querySelector('[data-pick-all]')?.focus();
        return;
      }
    }
    if (e.target.closest('[data-filter-clear]') && inside(e.target)) {
      st.filter = null;
      return load();
    }
    const t = e.target.closest('[data-tab],[data-filter],[data-track],[data-view],[data-more],[data-retry],[data-person]');
    if (!t || !inside(t)) return;
    if (t.dataset.person) {
      // the new Admin: the link's own #person-<uid> opens the page (hashchange), so the browser's Back returns here
      if (inPage) {
        fromList = true;
        return;
      }
      e.preventDefault();
      history.replaceState(null, '', `#person-${encodeURIComponent(t.dataset.person)}`);
      openPerson(t.dataset.person);
      return;
    }
    if (t.dataset.tab) {
      st.tab = t.dataset.tab;
      st.filter = null;
    } else if (t.dataset.filter) st.filter = st.filter === t.dataset.filter ? null : t.dataset.filter;
    else if (t.dataset.track !== undefined) st.trackId = t.dataset.track || null;
    else if (t.dataset.view) {
      st.view = t.dataset.view;
      if (st.view === 'attendance') st.tab = 'participants';
    } else if (t.hasAttribute('data-more')) {
      t.disabled = true;
      t.textContent = 'Loading';
      return load(true);
    }
    if (t.dataset.track !== undefined || t.dataset.tab) st.counts = null;
    load();
  };
  root.addEventListener('click', onClick);
  // controls outside the page box (the new Admin's toolbar); made once, so the listener stays when their insides redraw
  for (const c of controls()) if (c !== page && !root.contains(c)) c.addEventListener('click', onClick);
  root.addEventListener('change', (e) => {
    const box = e.target.closest('[data-pick],[data-pick-all]');
    if (!box || !page.contains(box)) return;
    const rows = st.page?.items || [];
    const pick = (p, on) => (on ? st.picked.set(p.uid, p.name) : st.picked.delete(p.uid));
    if (box.hasAttribute('data-pick-all')) for (const p of rows) pick(p, box.checked);
    else {
      const p = rows.find((x) => x.uid === box.dataset.pick);
      if (p) pick(p, box.checked);
    }
    draw();
    say(root, `${st.picked.size} chosen for Email selected.`);
  });
  // typing narrows the list after a short pause (the form still answers Enter at once)
  let typing = null;
  root.addEventListener('input', (e) => {
    if (!e.target.matches('[data-search] input')) return;
    clearTimeout(typing);
    typing = setTimeout(() => {
      const q = e.target.value.trim().slice(0, 80);
      if (q === st.q) return;
      st.q = q;
      load();
    }, 250);
  });
  root.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-search]')) return;
    e.preventDefault();
    st.q = e.target.q.value.trim();
    load();
  });

  // the new Admin: a new cohort or a search goes back to the list (the person's page belongs to the old one)
  const toList = () => {
    if (!inPage || !personUid) return;
    history.replaceState(null, '', location.pathname + location.search);
    fromList = false;
    closePersonPage();
  };
  const fromShell = (e) => {
    const d = e?.detail || {};
    const id = root.dataset.cohort || d.cohort?.id || st.cohortId;
    const zone = d.zone || st.zone;
    if (id !== st.cohortId) {
      if (st.cohortId) toList();
      st.cohortId = id;
      st.counts = null;
      st.picked.clear();
      st.tracks = null;
      st.zone = zone;
      load();
    } else if (zone !== st.zone) {
      st.zone = zone;
      draw();
    }
  };
  document.addEventListener('v2:ready', fromShell);
  document.addEventListener('v2:cohort', fromShell);
  document.addEventListener('v2:zone', fromShell);
  document.addEventListener('v2:search', (e) => {
    toList();
    st.q = String(e.detail?.query || '').slice(0, 80);
    load();
  });
  window.addEventListener('hashchange', openFromHash);

  const ctx = shellContext(root, review);
  st.cohortId = ctx.cohortId;
  st.zone = ctx.zone;
  load();
  return { state: st, reload: load };
}

/** views: the new Admin's drawing (see mountPeople); admin v2 passes nothing. */
export async function mountFromPage(id = 'people-v2', { views = null } = {}) {
  const root = document.getElementById(id);
  if (!root) return;
  const review = reviewOf();
  try {
    const api = await backendFor(review);
    mountPeople(root, { api, review, views });
  } catch (e) {
    root.innerHTML = views?.renderPage ? views.renderPage(null, views.renderFailure(e)) : `<div class="cm-pg wide pp-pg">${renderFailure(e)}</div>`;
  }
}
