// Admin Sessions (task T30): the browser module. Mounts into <section id="sessions-v2"> (sessions.astro), inside the
// admin v2 shell. Approved design: slides 42 (This week across every group) and 43 (one session).
//
//   The week (Monday to Sunday in the home zone) with < and >, "This week", a track switch, List | Calendar.
//   A row (or #session-<id> in the address, as Today links) opens the session sheet: the call, who sent feedback,
//   when attendance is final, the check-in and history, and Move, Change check-in, Remind the ones left.
//   The actions call other tasks' callables (T26 moveSession, T25 teamCheckIn, T24 remindFeedback); every change is
//   checked and logged on the server, and the sheet reloads from it.
//
// Data and review states as people.client.js: ?mock=1 &as=owner|operator|reviewer &state=loading|error|empty
// &week=<n> &layout=calendar &track=<id>.

import { atLocalTime, localDate } from '../../../../shared/time.js';
import { backendFor, closeMenus, closeMenusOutside, openSheet, paintRead, reviewOf, say, shellContext, showHeld } from './people.client.js';
import { keepFocus, liveRegion } from './people.focus.js';
import { IC, renderError, renderLoading } from './people.view.js';
import { NOTE_MIN } from './sessions.logic.js';
import { renderAddForm, renderCheckInForm, renderMoveForm, renderSession, renderSessionsBody, renderSessionsHead, renderSkipForm, renderSkipPreview, skipWeeks } from './sessions.view.js';

// a kit menu or date field posts through a hidden input named like the field: its button is what takes the focus
const fieldOf = (root, name) => {
  const el = root.querySelector(`[name=${name}]`);
  return el?.dataset?.selFor ? root.querySelector(`#${CSS.escape(el.dataset.selFor)}`) : el;
};

// the plain words for a refusal from G21 (the server's message first; these when it gave only a code)
const SKIP_DONE = { skipped: 'skipped', already: 'already skipped', changed: 'changed meanwhile, left as it is' };

// views (optional): the new Admin (v3) draws the page itself and passes { page(vm), loading(text), error(message),
// afterDraw?(vm, root) }; without it the page is drawn as before (admin v2).
export function mountSessions(root, { api, review, views = null }) {
  const q0 = review.q;
  const st = {
    cohortId: null,
    zone: null,
    week: /^\d{1,2}$/.test(q0.get('week') || '') ? Number(q0.get('week')) : null,
    trackId: /^[a-z][a-z0-9-]{0,39}$/.test(q0.get('track') || '') ? q0.get('track') : null,
    layout: q0.get('layout') === 'calendar' ? 'calendar' : 'list',
    data: null,
    sheet: null,
  };
  const page = document.createElement('div');
  root.replaceChildren(page);
  liveRegion('pp-say');
  let seq = 0;
  const zoneOf = (r) => st.zone || r?.homeZone;
  const vm = () => ({ ...st.data, zone: zoneOf(st.data), trackId: st.trackId, layout: st.layout, tracks: st.data?.tracks || [] });
  const H1 = '<header class="cm-head pp-head"><div><h1 tabindex="-1">Sessions</h1></div></header>';
  const loadingHtml = (text) => (views ? views.loading(text) : `<div class="cm-pg wide pp-pg">${H1}${renderLoading(text)}</div>`);
  const errorHtml = (message) => (views ? views.error(message) : `<div class="cm-pg wide pp-pg">${H1}${renderError(message)}</div>`);

  // every redraw keeps the focused control; a week arrow that became disabled hands over to the other arrow, then
  // the week title (which is also the polite live region that says the new week)
  const draw = () =>
    keepFocus(page, () => {
      if (views) page.innerHTML = st.data ? views.page(vm()) : loadingHtml('Loading this week');
      else
        page.innerHTML = st.data
          ? `<div class="cm-pg wide pp-pg">${renderSessionsHead(vm())}<div class="pp-body">${renderSessionsBody(vm())}</div></div>`
          : loadingHtml('Loading this week');
      if (st.data) views?.afterDraw?.(vm(), root);
    }, ['[data-key=prev]', '[data-key=next]', '#ss-wt', 'h1']);

  async function load() {
    if (!st.cohortId) {
      keepFocus(page, () => (page.innerHTML = loadingHtml('Choose a cohort in the menu')), ['h1']);
      return;
    }
    const mine = ++seq;
    if (!st.data) draw();
    try {
      // 2.12: what this tab showed last time for this week at once, then the fresh week
      const r = await paintRead(review, `sessions:${st.cohortId}:${st.week}:${st.trackId}`, () => api.sessionsWeek({ cohortId: st.cohortId, week: st.week, trackId: st.trackId }), (d) => {
        if (mine !== seq || st.data) return;
        st.data = d;
        if (d.week) st.week = d.week.n;
        draw();
      });
      if (mine !== seq) return;
      st.data = r;
      if (r.week) st.week = r.week.n;
      draw();
      openFromHash();
    } catch (e) {
      if (mine !== seq) return;
      keepFocus(page, () => (page.innerHTML = errorHtml(e?.message)), ['[data-retry]', 'h1']);
    }
  }

  // ---------- Skip a week for all (G21 cohortSkipWeek: preview first, then the change) ----------

  const scopeOf = (v) => (v?.startsWith('t:') ? { trackId: v.slice(2) } : v?.startsWith('g:') ? { groupId: v.slice(2) } : {});
  const groupsInfo = async (groupId = null) => api.sessionsWeek({ cohortId: st.cohortId, addInfo: true, ...(groupId ? { groupId } : {}) });

  async function openSkip() {
    const zone = zoneOf(st.data);
    const weeks = skipWeeks(st.data?.week, st.data?.homeZone || zone);
    if (!weeks.length) return say(root, 'This cohort has no weeks to skip yet.');
    const tracks = st.data?.tracks || [];
    const sh = openSheet(root, 'ss-sheet ss-skip', renderSkipForm({ weeks, tracks, values: { weekOf: weeks[0].weekOf, scope: st.trackId ? `t:${st.trackId}` : '' } }), () => (st.sheet = null));
    st.sheet = sh;
    let values = null;
    let groups = [];
    const form = (extra = {}) => renderSkipForm({ weeks, tracks, groups, values, ...extra });
    // the one-group choices arrive a moment later; the form is redrawn with what was already chosen
    groupsInfo()
      .then((r) => {
        groups = r.groups || [];
        const f = sh.sheet.isConnected && sh.sheet.querySelector('[data-skip-form]');
        if (f) sh.set(renderSkipForm({ weeks, tracks, groups, values: { weekOf: f.weekOf.value, scope: f.scope.value, reason: f.reason.value } }));
      })
      .catch(() => {});
    sh.sheet.querySelector('select')?.focus();
    const ask = async (preview) => {
      const btn = sh.sheet.querySelector(preview ? '[type=submit]' : '[data-act=skipConfirm]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = preview ? 'Checking' : 'Skipping';
      }
      try {
        const r = await api.skipWeek({ cohortId: st.cohortId, weekOf: values.weekOf, ...scopeOf(values.scope), reason: values.reason, preview });
        if (preview) {
          sh.set(renderSkipPreview(r, zone));
          sh.sheet.querySelector('#ss-p-h')?.focus();
          return;
        }
        sh.close();
        if (!(await showHeld(api, r, 'Skipping the week'))) {
          const words = (r?.groups || []).map((g) => `${g.name} ${SKIP_DONE[g.state] || g.state}`).join(', ');
          say(root, `Week skipped${words ? `: ${words}` : ''}. The calendar and the forms follow, and members get one short notice.`);
        }
        load();
      } catch (err) {
        sh.set(form({ problem: err?.message || 'Could not skip the week. Try again.', field: 'weekOf' }));
        fieldOf(sh.sheet, 'weekOf')?.focus();
      }
    };
    sh.sheet.addEventListener('submit', (e) => {
      const f = e.target.closest('[data-skip-form]');
      if (!f) return;
      e.preventDefault();
      values = { weekOf: f.weekOf.value, scope: f.scope.value, reason: f.reason.value.trim() };
      ask(true);
    });
    sh.sheet.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      if (t.dataset.act === 'skipBack') {
        sh.set(form());
        sh.sheet.querySelector('select')?.focus();
      } else if (t.dataset.act === 'skipConfirm') ask(false);
    });
  }

  // ---------- Add session (G21 cohortAddSession: session k + 1 of one group) ----------

  async function openAdd() {
    let info = { groups: [], next: null };
    let values = {};
    const sh = openSheet(root, 'ss-sheet ss-add', renderAddForm(info), () => (st.sheet = null));
    st.sheet = sh;
    const redraw = (extra = {}) => sh.set(renderAddForm({ ...info, values, ...extra }));
    const read = () => {
      const f = sh.sheet.querySelector('[data-add-form]');
      if (f) values = { groupId: f.groupId.value, date: f.date.value, time: f.time.value, reason: f.reason.value.trim() };
    };
    sh.sheet.querySelector('select')?.focus();
    try {
      info = { ...info, ...(await groupsInfo()) };
      read();
      redraw();
    } catch (err) {
      redraw({ problem: err?.message || 'Could not load the groups. Try again.' });
    }
    sh.sheet.addEventListener('change', async (e) => {
      if (e.target.id !== 'ss-a-g') return;
      read();
      if (!values.groupId) return redraw();
      try {
        const r = await groupsInfo(values.groupId);
        info = { ...info, next: r.next };
        const g = info.groups.find((x) => x.id === values.groupId);
        // a week after the last one, at the group's usual start, as a starting point
        if (r.next?.lastStartsAt != null && g) values = { ...values, date: localDate(r.next.lastStartsAt + 7 * 86400000, g.zone), time: values.time || g.startLocal || '' };
        redraw();
      } catch (err) {
        redraw({ problem: err?.message || 'Could not read that group. Try again.', field: 'groupId' });
      }
    });
    sh.sheet.addEventListener('submit', async (e) => {
      const f = e.target.closest('[data-add-form]');
      if (!f) return;
      e.preventDefault();
      read();
      const g = info.groups.find((x) => x.id === values.groupId);
      const stop = (problem, field) => {
        redraw({ problem, field });
        fieldOf(sh.sheet, field)?.focus();
      };
      if (!g || info.next?.groupId !== g.id) return stop('Choose a group.', 'groupId');
      let startsAt = null;
      try {
        startsAt = values.date && values.time ? atLocalTime(values.date, values.time, g.zone) : null;
      } catch {
        startsAt = null;
      }
      if (startsAt == null) return stop('Choose a date and a start time.', values.date ? 'time' : 'date');
      const btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Adding';
      try {
        const r = await api.addSession({ cohortId: st.cohortId, groupId: g.id, number: info.next.number, startsAt, reason: values.reason });
        sh.close();
        if (!(await showHeld(api, r, `Adding session ${info.next.number} to ${g.name}`))) {
          say(root, r?.state === 'already' ? `Session ${info.next.number} of ${g.name} is already there.` : `Session ${info.next.number} added to ${g.name}. The calendar and the form follow.`);
        }
        load();
      } catch (err) {
        stop(err?.message || 'Could not add the session. Try again.', 'date');
      }
    });
  }

  async function openSession(sessionId) {
    let d;
    const sh = openSheet(root, 'ss-sheet', `<div class="pp-sheet-head"><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div><div class="pp-sheet-body"><h2 id="pp-sheet-title">Loading</h2><p class="cm-small" role="status">Loading the session</p></div>`, () => {
      st.sheet = null;
      if (location.hash.startsWith('#session-')) history.replaceState(null, '', location.pathname + location.search);
    });
    st.sheet = sh;
    const show = async () => {
      d = await api.sessionDetail({ cohortId: st.cohortId, sessionId });
      sh.set(renderSession(d, zoneOf(d)));
    };
    try {
      await show();
      sh.sheet.querySelector('[data-close]')?.focus();
    } catch (e) {
      sh.set(`<div class="pp-sheet-head"><button type="button" class="cm-circ sm pp-x" data-close aria-label="Close">${IC.x}</button></div><div class="pp-sheet-body"><h2 id="pp-sheet-title">Could not open</h2>${renderError(e?.message)}</div>`);
      return;
    }
    const slot = () => sh.sheet.querySelector('[data-form-slot]');
    let opener = null;
    const showForm = (html) => {
      slot().innerHTML = html;
      slot().querySelector('[aria-invalid=true], input:checked, input, textarea')?.focus();
    };
    const done = async (msg) => {
      await show();
      say(root, msg);
      load();
    };
    sh.sheet.addEventListener('click', async (e) => {
      if (e.target.closest('.cm-menu button')) for (const m of sh.sheet.querySelectorAll('details.cm-more[open]')) m.open = false;
      const t = e.target.closest('[data-copy],[data-move],[data-checkin],[data-remind],[data-cancel]');
      if (!t) return;
      if (t.dataset.copy) {
        try {
          await navigator.clipboard.writeText(t.dataset.copy);
          say(root, 'Meet link copied.');
        } catch {
          say(root, 'Could not copy. Select the link and copy it by hand.');
        }
      } else if (t.hasAttribute('data-move')) {
        opener = t;
        slot().innerHTML = renderMoveForm(d);
        slot().querySelector('input')?.focus();
      } else if (t.hasAttribute('data-checkin')) {
        opener = t;
        slot().innerHTML = renderCheckInForm(d);
        slot().querySelector('input')?.focus();
      } else if (t.hasAttribute('data-cancel')) {
        slot().innerHTML = '';
        (opener?.isConnected && opener.getClientRects().length ? opener : sh.sheet.querySelector('.cm-more summary, [data-close]'))?.focus();
      } else if (t.hasAttribute('data-remind')) {
        t.disabled = true;
        try {
          const r = await api.remindFeedback({ cohortId: st.cohortId, sessionId });
          if (await showHeld(api, r, 'Sending the feedback reminder')) return void (await show());
          await done(r?.state === 'nobody' ? 'Everyone has sent the form. Nobody to remind.' : r?.state === 'already' ? 'They were already reminded for this session.' : Number.isFinite(r?.sent) ? `Reminder sent to ${r.sent} ${r.sent === 1 ? 'person who has' : 'people who have'} not sent the form yet.` : 'Reminder sent to everyone who has not sent the form yet.');
        } catch (err) {
          t.disabled = false;
          say(root, err?.message || 'Could not send the reminder. Try again.');
        }
      }
    });
    sh.sheet.addEventListener('submit', async (e) => {
      const form = e.target;
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      if (form.matches('[data-move-form]')) {
        let startsAt = null;
        try {
          startsAt = atLocalTime(form.date.value, form.time.value, d.session.groupZone);
        } catch {
          startsAt = null;
        }
        if (startsAt == null) {
          showForm(renderMoveForm(d, 'Choose a date and a start time.'));
          return;
        }
        btn.disabled = true;
        try {
          await api.moveSession({ cohortId: st.cohortId, sessionId, startsAt, reason: form.reason.value.trim(), version: d.session.version });
          await done('Session moved. The calendar, the doc and the form follow, and members get one email.');
        } catch (err) {
          showForm(renderMoveForm(d, err?.message || 'Could not move the session. Try again.'));
        }
      } else if (form.matches('[data-checkin-form]')) {
        const result = form.result.value;
        const note = form.note.value.trim();
        if (!result || note.length < NOTE_MIN) {
          showForm(renderCheckInForm(d, !result ? 'Choose what happened.' : `Write a note of at least ${NOTE_MIN} characters.`));
          return;
        }
        btn.disabled = true;
        try {
          await api.teamCheckIn({ cohortId: st.cohortId, sessionId, result, note, version: d.session.version });
          await done('Check-in saved. Attendance is counted again, and the facilitator is told.');
        } catch (err) {
          showForm(renderCheckInForm(d, err?.message || 'Could not save the check-in. Try again.'));
        }
      }
    });
  }

  function openFromHash() {
    const m = /^#session-([A-Za-z0-9_-]{1,200})$/.exec(location.hash);
    if (m && !st.sheet) openSession(decodeURIComponent(m[1]));
  }

  closeMenusOutside(page);
  page.addEventListener('click', (e) => {
    if (e.target.closest('.cm-menu button')) closeMenus(page);
    const act = e.target.closest('[data-act]');
    if (act?.dataset.act === 'skipWeek') return openSkip();
    if (act?.dataset.act === 'addSession') return openAdd();
    const t = e.target.closest('[data-week],[data-track],[data-layout],[data-session],[data-retry]');
    if (!t) return;
    if (t.dataset.session) {
      e.preventDefault();
      history.replaceState(null, '', `#session-${encodeURIComponent(t.dataset.session)}`);
      openSession(t.dataset.session);
      return;
    }
    if (t.dataset.week) st.week = t.dataset.week === 'now' ? null : Number(t.dataset.week);
    else if (t.dataset.track !== undefined) st.trackId = t.dataset.track || null;
    else if (t.dataset.layout) {
      st.layout = t.dataset.layout;
      draw();
      return;
    }
    load();
  });

  const fromShell = (e) => {
    const dd = e?.detail || {};
    const id = root.dataset.cohort || dd.cohort?.id || st.cohortId;
    const zone = dd.zone || st.zone;
    if (id !== st.cohortId) {
      st.cohortId = id;
      st.zone = zone;
      st.week = null;
      st.data = null;
      load();
    } else if (zone !== st.zone) {
      st.zone = zone;
      draw();
    }
  };
  document.addEventListener('v2:ready', fromShell);
  document.addEventListener('v2:cohort', fromShell);
  document.addEventListener('v2:zone', fromShell);
  window.addEventListener('hashchange', openFromHash);

  const ctx = shellContext(root, review);
  st.cohortId = ctx.cohortId;
  st.zone = ctx.zone;
  load();
  return { state: st, reload: load };
}

export async function mountFromPage(id = 'sessions-v2') {
  const root = document.getElementById(id);
  if (!root) return;
  const review = reviewOf();
  try {
    mountSessions(root, { api: await backendFor(review), review });
  } catch (e) {
    root.innerHTML = `<div class="cm-pg wide pp-pg">${renderError(e?.message)}</div>`;
  }
}
