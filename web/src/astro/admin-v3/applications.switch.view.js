// The new Admin (v3): the Applications switch, open or close applications for one cohort, in the Apple look. Drawn as
// the owner-approved Settings mockup draws it (mockups/admin-desk/apple-settings, the first group "Applications for
// Cohort 3": Take applications with its switch, Opens, Closes, and the line under them), with the review's fixes
// (REVIEW-APPLE.md, Settings: the dates are real controls at 28px, the switch is a button with role switch).
// The rules: cohorts.view.js (from applications-switch-plan.md); the state: shared/logic/applications.js, handed in.
// Pure string building; every value through esc() (useEscape). The taps: applications.switch.client.js.
//
//   Take applications   The website shows the Apply button        [switch]
//   Opens               [date]  9:00 am
//   Closes              [date]  11:59 pm
//   Course starts       [date]
//   All times are IST. 64 people have applied so far.  Open. Applications close Mon 7 Dec, 11:59 pm IST.
//
// What the switch does: off to on opens now (no open date, or today) or schedules (a later open date); on to off
// cancels a schedule or closes now; a closed cohort turns on again until the Closes date (Reopen), while it has not
// moved on to Reviewing. Changing a date of a scheduled cohort saves the new dates; changing Closes while open moves
// the close date. Every press asks first (confirmFor) and has Undo after (undoFor).

import { atLocalTime, zoneAbbr } from '../../../../shared/time.js';
import { dateHtml } from '../ui/datepick.js';
import { buttonsFor, clockWords, closeCheck, dayWords, draftFrom, draftWindow, leftWords, MOVED_ON, opensInWords, readyChecks } from './cohorts.view.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/applications.switch.view.js: call useEscape(esc) first');
};

const ON = ['scheduled', 'open', 'closing'];

/**
 * The switch's model.
 * @param {object} a
 * @param {object} a.cohort  the cohort record (status, openAt, closeAt, firstWeekStart, name, tracks, settingsVersion)
 * @param {string|null} a.zone the org's home zone
 * @param {number} a.now
 * @param {boolean} a.canAct owner or admin
 * @param {number|null} a.count applications so far
 * @param {object} a.draft the dates being edited (draftFrom), or null for the saved ones
 * @param {object[]} a.others the other cohorts (records), to say early that one already takes applications
 * @param {{ applicationsState: Function }} a.apps shared/logic/applications.js
 */
export function switchModel({ cohort, zone, now, canAct, count = null, draft = null, others = [], apps }) {
  const s = apps.applicationsState(cohort, now);
  const win = { openAt: s.openAt ?? null, closeAt: s.closeAt ?? null, startAt: s.startAt ?? null };
  const saved = draftFrom(win, zone);
  const d = draft || { ...saved };
  const movedOn = MOVED_ON.includes(cohort?.status);
  const editing = s.state === 'notset' || s.state === 'scheduled';
  const busyOthers = others
    .filter((x) => x && x.id !== cohort?.id)
    .map((x) => ({ x, st: apps.applicationsState(x, now) }))
    .filter(({ st }) => ON.includes(st.state))
    .map(({ x, st }) => ({ name: x.name || x.id, until: st.closeAt != null && zone ? dayWords(st.closeAt, zone) : 'its close date' }));
  const checks = editing ? readyChecks({ cohort, draft: d, zone, now, others: busyOthers }) : null;
  const buttons = buttonsFor({ state: s.state, draft: d, saved, win, zone, now, ready: checks ? checks.ready : true, movedOn });
  // the one press the switch makes, and whether it can now
  let act = null;
  let problem = '';
  if (s.state === 'notset') {
    act = buttons[0]?.act || null;
    problem = checks.message;
  } else if (s.state === 'scheduled' || s.state === 'open' || s.state === 'closing') {
    act = s.state === 'scheduled' ? 'cancel' : 'close';
  } else if (s.state === 'closed' && !movedOn) {
    act = 'reopen';
    problem = d.reopenDate ? closeCheck(d.reopenDate, win, zone, now) : 'Choose the new Closes date, then turn applications on.';
  }
  if (s.state === 'scheduled') problem = checks && !checks.ready ? checks.message : '';
  if ((s.state === 'open' || s.state === 'closing') && d.moveDate && d.moveDate !== saved.closeDate) problem = closeCheck(d.moveDate, win, zone, now);
  // Cancel and Close always work; Open, Schedule and Reopen wait until the dates pass the checks
  const canPress = canAct && !!act && !(problem && ['open', 'schedule', 'reopen'].includes(act));
  return { id: cohort?.id, name: cohort?.name || cohort?.id || 'This cohort', state: s.state, msLeft: s.msLeft ?? null, on: ON.includes(s.state), win, saved, draft: d, movedOn, editing, canAct, act, canPress, problem, count: Number.isFinite(count) ? count : null, zone, now, opensNow: zone ? draftWindow(d, zone, now).opensNow : true };
}

// the line under the group: the zone, the count, then the state in words
export function stateWords(m) {
  const z = m.zone;
  const abbr = z ? zoneAbbr(m.now, z) : '';
  const t = (ms) => (ms == null || !z ? 'its close date' : `${dayWords(ms, z)}, ${clockWords(ms, z)}${abbr ? ` ${abbr}` : ''}`);
  if (m.state === 'notset') return 'Not taking applications yet.';
  if (m.state === 'scheduled') return `${opensInWords(m.win.openAt - m.now)}.`;
  if (m.state === 'open') return m.win.closeAt == null ? 'Open, with no close date yet.' : `Open. Applications close ${t(m.win.closeAt)}.`;
  if (m.state === 'closing') return `Closing soon, ${leftWords(m.msLeft).toLowerCase()}. Applications close ${t(m.win.closeAt)}.`;
  if (m.movedOn) return 'Closed. The cohort has moved on, so applications cannot open again.';
  return `Closed on ${t(m.win.closeAt)}.`;
}

function zoneLine(m) {
  if (!m.zone) return 'Set the home zone in Settings first.';
  const abbr = zoneAbbr(m.now, m.zone) || m.zone;
  const n = m.count == null ? '' : ` ${m.count} ${m.count === 1 ? 'person has' : 'people have'} applied so far.`;
  return `All times are ${abbr}.${n}`;
}

// a date that cannot be changed here is words ("Mon 7 Dec 2026", or "Not set" alone, with no time beside it), never an
// empty browser field
const dateCtl = (key, value, label, disabled, zone) =>
  disabled
    ? `<span class="axs-day">${esc(value && zone ? dayWords(atLocalTime(value, '12:00', zone), zone, true) : 'Not set')}</span>`
    : dateHtml({ cls: 'axs-date', data: { f: key }, value: value || '', label, placeholder: 'Not set' });

/** The group, with its heading and the line under it. */
export function switchHtml(m) {
  need();
  const d = m.draft;
  const act = m.canAct;
  // which date each control edits in this state
  const openKey = 'openDate';
  const closeKey = m.state === 'open' || m.state === 'closing' ? 'moveDate' : m.state === 'closed' ? 'reopenDate' : 'closeDate';
  const openVal = m.editing ? d.openDate : m.saved.openDate;
  const closeVal = closeKey === 'closeDate' ? d.closeDate : d[closeKey] || (closeKey === 'reopenDate' ? '' : m.saved.closeDate);
  const openOff = !act || !m.editing;
  const closeOff = !act || (m.state === 'closed' && m.movedOn);
  const sw = `<button type="button" class="axs-sw${m.on ? ' on' : ''}" role="switch" aria-checked="${m.on}" aria-labelledby="axs-take" data-sw="${esc(m.act || '')}"${m.canPress ? '' : ' disabled'}></button>`;
  // the time beside each date: the saved time while the date shown is the saved one (a cohort opened "now" opened at
  // that minute), else the time the form will save (9:00 am to open, 11:59 pm to close)
  const savedTime = (ms) => (ms != null && m.zone ? clockWords(ms, m.zone) : null);
  const openTime = m.editing && m.opensNow && m.state === 'notset' ? 'Now' : (!m.editing || openVal === m.saved.openDate) && savedTime(m.win.openAt) || '9:00 am';
  const closeTime = (closeVal && closeVal === m.saved.closeDate && savedTime(m.win.closeAt)) || '11:59 pm';
  // the course start: the check "starts after applications close" needs its field on the same page (first-run test:
  // the switch said so with no field to fix it). Editable while the dates are (not yet open, or scheduled)
  const startVal = m.editing ? d.startDate : m.saved.startDate;
  const startOff = !act || !m.editing;
  const foot = [zoneLine(m), stateWords(m)];
  if (m.editing && act && m.state === 'notset') foot.push('Leave Opens empty to open now.');
  if (!act) foot.push('Only the owner and admins can open or close applications.');
  return `<section class="axs" aria-labelledby="axs-h" data-cohort="${esc(m.id || '')}">
<h2 class="ax-gh" id="axs-h">Applications for ${esc(m.name)}</h2>
<div class="ax-group axs-group">
<div class="ax-row plain"><div><b id="axs-take">Take applications</b><p>The website shows the Apply button</p></div><span class="ax-end">${sw}</span></div>
<div class="ax-row plain"><b id="axs-open">Opens</b><span class="ax-end">${dateCtl(openKey, openVal, 'Opens, date', openOff, m.zone)}${openOff && !openVal ? '' : `<span class="axs-time">${esc(openTime)}</span>`}</span></div>
<div class="ax-row plain"><b id="axs-close">Closes</b><span class="ax-end">${dateCtl(closeKey, closeVal, m.state === 'closed' ? 'Reopen until, date' : 'Closes, date', closeOff, m.zone)}${closeOff && !closeVal ? '' : `<span class="axs-time">${esc(closeTime)}</span>`}</span></div>
<div class="ax-row plain"><div><b id="axs-start">Course starts</b><p>The first class week, after applications close</p></div><span class="ax-end">${dateCtl('startDate', startVal, 'Course starts, date', startOff, m.zone)}</span></div>
</div>
<p class="axs-foot">${foot.map((x) => esc(x)).join(' ')}</p>
${m.problem && act ? `<p class="axs-problem" role="status">${esc(m.problem)}</p>` : ''}
</section>`;
}

/** The alert before a press: the title, the bold line, the rest, the three dates (confirmFor's words). */
export function switchAlertHtml(conf, { busy = false, error = '' } = {}) {
  need();
  const rows = conf.rows.map(([k, v]) => `<div class="ap-kv"><span>${esc(k)}</span><p>${esc(v)}</p></div>`).join('');
  return `<form method="dialog" class="ap-alert-in"><h2 id="ap-alert-h">${esc(conf.title)}</h2><p><b>${esc(conf.bold)}</b> ${esc(conf.text)}</p><div class="ax-group ap-kvs">${rows}</div>${error ? `<p class="axs-problem" role="alert">${esc(error)}</p>` : ''}<div class="ap-alert-b"><button type="button" class="p-button" data-alert="cancel"${busy ? ' disabled' : ''}>${esc(conf.cancel)}</button><button type="button" class="p-button p-button-primary" data-alert="ok"${busy ? ' disabled aria-busy="true"' : ''}>${esc(conf.button)}</button></div></form>`;
}

/**
 * What the Applications page says above the switch while the cohort has no applications (first-run test: a table head
 * with no rows said "Every application here has two reviews"). One true sentence and the next step: turn the switch
 * on, then share the form. With no cohort at all, the step before: create the first cohort.
 * o: { cohortName, newCohortHref, formsHref, canAct }
 */
export function emptyIntroHtml(o = {}) {
  need();
  if (!o.cohortName) {
    return `<section class="axs-empty" aria-labelledby="axs-e-h"><h2 id="axs-e-h">No cohort yet</h2><p>Applications belong to a cohort. Create your first cohort, then open applications for it here.</p>${o.newCohortHref ? `<a class="p-button p-button-primary" href="${esc(o.newCohortHref)}">Create your first cohort</a>` : ''}</section>`;
  }
  const how = o.canAct
    ? 'Pick when applications close and when the course starts, then turn on Take applications. The website shows the Apply button and applications land here.'
    : 'An admin opens applications. They land here as people apply.';
  const share = o.formsHref ? `<p class="axs-e-more">Once it is open, share the form link from <a href="${esc(o.formsHref)}">Forms</a>.</p>` : '';
  return `<section class="axs-empty" aria-labelledby="axs-e-h"><h2 id="axs-e-h">No applications yet for ${esc(o.cohortName)}</h2><p>${esc(how)}</p>${share}</section>`;
}
