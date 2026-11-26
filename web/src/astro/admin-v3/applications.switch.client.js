// The new Admin (v3): the Applications switch in the browser. mountSwitch(el, opts) draws the group into el and runs
// its presses: each one asks first (an alert with the three dates), calls cohortSetup op 'applications' (the server
// checks everything again and is the only writer of status, openAt, closeAt and firstWeekStart), then shows a toast
// with Undo. Drawn by applications.switch.view.js; the rules are cohorts.view.js; the state is shared/logic.
//
// opts: { cohort, zone, canAct, count, others, now(), api, esc, onChange(record) }
//   api.applications(input) -> { state, openAt, closeAt, startAt, version }   liveSwitchApi() or mockSwitchApi()

import { applicationsState } from '../../../../shared/logic/applications.js';
import { atLocalTime } from '../../../../shared/time.js';
import { addDays, confirmFor, draftFrom, errorWords, inputFor, reopenDefault, toastFor, undoFor, closeCheck } from './cohorts.view.js';
import { switchAlertHtml, switchHtml, switchModel, useEscape } from './applications.switch.view.js';
import { liveCall, openAlert, showToast } from './applications.ui.js';
import { toastHtml, useEscape as useEscapeApps } from './applications.view.js';

const apps = { applicationsState };

export const liveSwitchApi = () => ({ applications: (input) => liveCall('cohortSetup', input) });

/** The review state's stand in for the server: the same writes on a copy of the record, nothing saved anywhere. */
export function mockSwitchApi(record, zone, nowFn) {
  const r = { ...record };
  let undo = null;
  return {
    async applications(d) {
      await new Promise((x) => setTimeout(x, 300));
      const t = nowFn();
      const at = (date, hhmm) => (date ? atLocalTime(date, hhmm, zone) : null);
      const before = applicationsState(r, t);
      if (d.action === 'open' || d.action === 'schedule') {
        if (before.state === 'notset') undo = { status: r.status ?? null, openAt: r.openAt ?? null, closeAt: r.closeAt ?? null };
        r.status = 'Applications open';
        r.openAt = d.action === 'open' ? t : at(d.openDate, '09:00');
        r.closeAt = at(d.closeDate, '23:59');
        if (d.startDate) r.firstWeekStart = at(d.startDate, '00:00');
      } else if (d.action === 'close') r.closeAt = t;
      else if (d.action === 'reopen') r.closeAt = at(d.closeDate, '23:59');
      else if (d.action === 'cancel') {
        r.status = 'Planning';
        r.openAt = undo?.openAt ?? null;
        r.closeAt = undo?.closeAt ?? null;
      }
      r.settingsVersion = (r.settingsVersion ?? 0) + 1;
      const s = applicationsState(r, t);
      return { ok: true, action: d.action, version: r.settingsVersion, state: s.state, openAt: s.openAt, closeAt: s.closeAt, startAt: s.startAt };
    },
  };
}

export function mountSwitch(el, opts) {
  useEscape(opts.esc);
  useEscapeApps(opts.esc);
  const now = opts.now || (() => Date.now());
  const rec = { ...opts.cohort };
  const zone = opts.zone || null;
  const fresh = () => {
    const s = applicationsState(rec, now());
    const win = { openAt: s.openAt, closeAt: s.closeAt, startAt: s.startAt };
    return { ...draftFrom(win, zone), reopenDate: s.state === 'closed' && zone ? reopenDefault(win, zone, now()) : '' };
  };
  let draft = fresh();
  const model = () => switchModel({ cohort: rec, zone, now: now(), canAct: !!opts.canAct, count: opts.count ?? null, draft, others: opts.others || [], apps });
  const draw = () => {
    el.innerHTML = switchHtml(model());
  };

  // one press: ask, call, then the toast with Undo
  const press = (act, { revert = null } = {}) => {
    const m = model();
    const t = now();
    const conf = confirmFor({ act, state: m.state, name: m.name, draft, saved: { ...m.saved, openAt: m.win.openAt }, win: m.win, zone, now: t, count: m.count });
    if (!conf) return;
    const input = inputFor({ id: rec.id, act, state: m.state, draft, saved: m.saved, zone, now: t, version: rec.settingsVersion ?? 0 });
    const before = { state: m.state, ...m.saved };
    let done = false;
    const al = openAlert(switchAlertHtml(conf), async (answer, _b, self) => {
      if (answer === 'cancel') {
        if (!done && revert) {
          revert();
          draw();
        }
        return;
      }
      if (answer !== 'ok') return;
      self.set(switchAlertHtml(conf, { busy: true }));
      try {
        const res = await opts.api.applications(input);
        done = true;
        apply(res, act);
        self.close();
        draft = fresh();
        draw();
        const u = undoFor(act, before);
        showToast(toastHtml(toastFor(act, before.state), !!u), u ? () => undoPress(u) : null);
      } catch (e) {
        self.set(switchAlertHtml(conf, { error: errorWords(e) }));
      }
    });
    return al;
  };
  const apply = (res, act) => {
    if (!res) return;
    if (res.state === 'notset') rec.status = 'Planning';
    else if (act === 'open' || act === 'schedule') rec.status = 'Applications open';
    rec.openAt = res.openAt ?? null;
    rec.closeAt = res.closeAt ?? null;
    if (res.startAt != null) rec.firstWeekStart = res.startAt;
    if (Number.isInteger(res.version)) rec.settingsVersion = res.version;
    opts.onChange?.({ ...rec });
  };
  const undoPress = async (u) => {
    try {
      const res = await opts.api.applications({ op: 'applications', id: rec.id, ...u, version: rec.settingsVersion ?? 0 });
      apply(res, u.action);
      draft = fresh();
      draw();
      showToast(toastHtml('Back as it was.'));
    } catch (e) {
      showToast(toastHtml(errorWords(e)));
    }
  };

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sw]');
    if (!b || b.disabled || !b.dataset.sw) return;
    press(b.dataset.sw);
  });
  el.addEventListener('change', (e) => {
    const f = e.target.closest('[data-f]');
    if (!f) return;
    const key = f.dataset.f;
    const was = draft[key];
    draft[key] = f.value;
    // a close date picked before the course start: the course starts a week later, changeable (first-run test)
    const wasStart = draft.startDate;
    if (key === 'closeDate' && f.value && (!draft.startDate || draft.startDate <= f.value) && model().editing) draft.startDate = addDays(f.value, 7);
    const m = model();
    const revert = () => {
      draft[key] = was;
      draft.startDate = key === 'startDate' ? was : wasStart;
    };
    // a scheduled cohort: new dates are saved at once (asked first); open: a new close date moves it (asked first)
    if (m.state === 'scheduled' && (key === 'openDate' || key === 'closeDate') && !m.problem && !m.opensNow) return press('schedule', { revert });
    if ((m.state === 'open' || m.state === 'closing') && key === 'moveDate' && f.value && !closeCheck(f.value, m.win, zone, now())) return press('reopen', { revert });
    draw();
  });
  draw();
  return { draw, record: () => ({ ...rec }) };
}

/**
 * The switch for the cohort chosen in the sidebar, from the frame's state (window.aisinShell): its record, the org's
 * home zone, the other cohorts and who is signed in. Only the owner and admins get its buttons (the server checks
 * again). Returns null when no cohort is chosen. Used by Settings, at the top of the page as the mockup draws it.
 */
export function mountForShell(host, shell, { esc, mock = false, now = () => Date.now() }) {
  const c = shell?.cohort;
  if (!c?.id) return null;
  const zone = shell?.org?.homeZone || null;
  return mountSwitch(host, {
    cohort: c,
    zone,
    canAct: shell?.me?.role === 'admin',
    count: Number.isFinite(c.counts?.applications) ? c.counts.applications : null,
    others: shell?.cohorts || [],
    now,
    esc,
    api: mock ? mockSwitchApi(c, zone || 'Asia/Kolkata', now) : liveSwitchApi(),
  });
}
