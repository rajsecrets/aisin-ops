// Admin Feedback (G17, calm pass): the HTML of the screen from feedback.model.js's view model. Pure string building;
// every value goes through esc() (src/static/esc.js, passed in with useEscape, as today.view.js does). Styles: calm.css
// (the shared calm pieces) and feedback.css.
//
// Layout (owner approved calm pass: mockups/cohort-admin/apple-pass-2, DESIGN-LAWS.md, DECLUTTER.md "Feedback"):
//   Feedback        title, "Week 3 so far" line, the week stepper; Needs you (told the team privately, low response,
//                   summaries waiting for you; each row opens where it is dealt with); the groups of this session as
//                   rows with the score as the value; one row Sharing with facilitators (its mode as the value)
//   a group page    one tap away (#g-<groupId>): forms, both scores, the status, its summary (Preview, Approve, Skip),
//                   then the answers with names; each answer's More menu holds Hide from facilitator / Show again
//   Sharing         one tap away (#sharing): the summary settings (mode, how often, day, minimum, names) and every
//                   feedback summary to facilitators
//   sheets          the preview (what the facilitator gets) and the hide form (why hide it)
// The views are drawn together and the page shows one (renderFeedback(vm, ui, M) with ui.view; feedback.client.js).

import { selectHtml } from '../ui/select.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('feedback.view.js: call useEscape(esc) first');
};

// Lucide shapes (ISC licence, https://lucide.dev): chevron-right, chevron-left, x, ellipsis, lock
const svg = (d, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const CHEV = svg('<path d="m9 18 6-6-6-6"/>', 'cm-chev');
const LEFT = svg('<path d="m15 18-6-6 6-6"/>', 'fb-i');
const RIGHT = svg('<path d="m9 18 6-6-6-6"/>', 'fb-i');
const CLOSE = svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 'fb-i');
const MORE = svg('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>', 'fb-i');
const DOWN = svg('<path d="m6 9 6 6 6-6"/>', 'fb-i');
const LOCK = svg('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', 'fb-lock');

const TONE = { ok: 'ok', info: 'info', warn: 'warn', red: 'bad', bad: 'bad', muted: 'plain', plain: 'plain' };
const word = (tone, text) => (text ? `<span class="cm-word ${TONE[tone] || 'plain'}">${esc(text)}</span>` : '');
const row = ({ tag = 'a', attrs = '', title, detail = '', value = '', hint = '', chev = true }) =>
  `<${tag} class="cm-row" ${attrs}${hint ? ` title="${esc(hint)}"` : ''}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${title}</span>${detail ? `<span class="cm-ts">${detail}</span>` : ''}</span>${value}${chev ? CHEV : ''}</span></${tag}>`;
const info = (title, value, detail = '') =>
  `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span>${detail ? `<span class="cm-ts">${esc(detail)}</span>` : ''}</span>${value}</span></li>`;
export const viewId = (groupId) => `g-${groupId}`;
const back = () => `<div class="fb-bar"><a class="cm-btn plain fb-back" href="#" data-view="main">${LEFT}Feedback</a></div>`;
const shown = (ui, v) => ((ui.view || 'main') === v ? '' : ' hidden');

// ---------- the main view ----------

function header(vm) {
  const weeks = [
    vm.prevWeek != null ? `<button type="button" class="cm-mi" role="menuitem" data-key="weekPrev" data-week="${esc(vm.prevWeek)}">Week ${esc(vm.prevWeek)}</button>` : '',
    vm.nextWeek != null ? `<button type="button" class="cm-mi" role="menuitem" data-key="weekNext" data-week="${esc(vm.nextWeek)}">Week ${esc(vm.nextWeek)}</button>` : '',
  ].join('');
  const step =
    vm.week && weeks
      ? `<details class="cm-more fb-week"><summary class="cm-btn gray fb-wkb" aria-label="Week ${esc(vm.week)}, choose another week">Week ${esc(vm.week)}${DOWN}</summary><div class="cm-menu" role="menu" aria-label="Weeks">${weeks}</div></details>`
      : '';
  return `<header class="cm-head fb-head">
  <div><h1 tabindex="-1" id="fb-h1">Feedback</h1><p class="cm-lead" title="${esc(vm.subline)}">${esc(vm.subline)}</p></div>
  ${step}
</header>`;
}

function needs(vm) {
  const rows = [];
  for (const p of vm.privates || []) {
    const attrs = p.href ? `href="${esc(p.href)}" aria-label="Open ${esc(p.name)} to reply: told the team privately"` : '';
    rows.push(`<li>${row({ tag: p.href ? 'a' : 'div', attrs, title: esc(p.name), detail: `Told the team privately: ${esc(p.text)}`, hint: `${p.where}. ${p.text}`, chev: !!p.href })}</li>`);
  }
  for (const f of vm.flags) {
    const attrs = f.week === vm.week ? `href="${esc(f.href)}"` : `data-week="${esc(f.week)}" type="button"`;
    rows.push(`<li class="fb-flag">${row({ tag: f.week === vm.week ? 'a' : 'button', attrs, title: esc(f.text), detail: esc(f.detail), value: word('warn', 'Low') })}</li>`);
  }
  const waiting = vm.digests.show ? vm.digests.rows.filter((x) => x.state === 'ToApprove') : [];
  if (waiting.length > 2) {
    // many summaries at once merge into one row; Sharing with facilitators lists each one with its preview
    const groups = waiting.map((d) => d.title.split(' · ')[0].replace(/^Group /, '')).join(', ');
    rows.push(`<li>${row({ attrs: 'href="#sharing" data-view="sharing"', title: `Approve ${waiting.length} summaries`, detail: esc(`Groups ${groups}, waiting for you`) })}</li>`);
  } else {
    for (const d of waiting) {
      rows.push(`<li>${row({ tag: 'button', attrs: `type="button" data-preview="${esc(d.id)}" aria-haspopup="dialog" aria-label="Preview: ${esc(d.title)}"`, title: esc(d.title), detail: esc(d.text), value: word(d.tone, d.chip) })}</li>`);
    }
  }
  if (!rows.length) return '';
  return `<section class="cm-sec" aria-labelledby="fb-need-h">
  <h2 class="cm-label" id="fb-need-h">Needs you</h2>
  <ul class="cm-group fb-need">${rows.join('')}</ul>
</section>`;
}

function groupRow(r, vm) {
  if (r.none) {
    return `<li class="fb-sess none" id="fb-row-${esc(r.groupId)}">${row({ attrs: `href="#${esc(viewId(r.groupId))}" data-view="${esc(viewId(r.groupId))}"`, title: esc(`${r.group}, ${r.track}`), detail: esc(r.status.text) })}</li>`;
  }
  const value = vm.showScores && r.scores
    ? `<span class="cm-val fb-score" aria-label="Valuable ${esc(r.scores.value)} out of 10">${esc(r.scores.value)}</span>`
    : `<span class="cm-val">${esc(r.count)}</span>`;
  const detail = [vm.showScores ? r.count : '', r.low || r.status.text].filter(Boolean).join('. ');
  const hint = vm.showScores && r.scores ? `Valuable ${r.scores.value}, Facilitation ${r.scores.facilitation}, out of 10` : '';
  return `<li class="fb-sess${r.low ? ' low' : ''}" id="fb-row-${esc(r.groupId)}">${row({ attrs: `href="#${esc(viewId(r.groupId))}" data-view="${esc(viewId(r.groupId))}"`, title: esc(`${r.group}, ${r.track}`), detail: esc(detail), value, hint })}</li>`;
}

function groups(vm) {
  const started = vm.rows.filter((r) => !r.none);
  const later = vm.rows.filter((r) => r.none);
  // law 6: the groups whose session has not started are not needed now; one row opens them (#later)
  const fold = started.length && later.length > 1;
  const rows = fold
    ? `${started.map((r) => groupRow(r, vm)).join('')}<li>${row({ attrs: 'href="#later" data-view="later"', title: 'Not started yet', value: `<span class="cm-val">${esc(later.length)}</span>`, detail: esc(later.map((r) => r.group.replace(/^Group /, '')).join(', ').replace(/^/, 'Groups ')) })}</li>`
    : vm.rows.map((r) => groupRow(r, vm)).join('');
  // the week menu above already names the session (law 12), so the group list has no label of its own
  const label = vm.week ? `Session ${vm.week}, forms and scores` : 'Forms and scores';
  return `<section class="cm-sec" aria-label="${esc(label)}">
  <h2 class="cm-vh" id="fb-wk-h">${esc(label)}</h2>
  <ul class="cm-group fb-groups">${rows}</ul>
</section>`;
}

function laterView(vm, ui) {
  const later = vm.rows.filter((r) => r.none);
  if (!later.length || !vm.rows.some((r) => !r.none)) return '';
  return `<section class="fb-view" data-v="later" aria-labelledby="fb-later-h"${shown(ui, 'later')}>
  ${back()}
  <h2 class="cm-title" id="fb-later-h" tabindex="-1">Not started yet</h2>
  <p class="cm-lead">${esc(vm.week ? `Session ${vm.week}` : 'This session')} has not started for these groups.</p>
  <section class="cm-sec" aria-label="Groups"><ul class="cm-group fb-groups">${later.map((r) => groupRow(r, vm)).join('')}</ul></section>
</section>`;
}

function modeLabel(vm, M) {
  if (vm.digests.off) return 'Off';
  return M.MODES.find((m) => m.value === vm.settings.mode)?.label || '';
}

function sharingRow(vm, M) {
  if (!vm.settings.show && !vm.digests.show) return '';
  return `<section class="cm-sec" aria-label="Sharing with facilitators"><div class="cm-group">${row({ attrs: 'href="#sharing" data-view="sharing"', title: 'Sharing with facilitators', value: `<span class="cm-val">${esc(modeLabel(vm, M))}</span>` })}</div></section>`;
}

// ---------- a group page ----------

function digestRow(d) {
  return `<li data-digest="${esc(d.id)}">${row({ tag: 'button', attrs: `type="button" data-preview="${esc(d.id)}" aria-haspopup="dialog" aria-label="Preview: ${esc(d.title)}"`, title: esc(d.title), detail: esc(d.text), value: word(d.tone, d.chip) })}</li>`;
}

function digestActs(d) {
  const btns = [
    d.canSkip ? `<button type="button" class="cm-btn plain" data-skip="${esc(d.id)}" aria-label="Skip: ${esc(d.title)}">Skip</button>` : '',
    d.canApprove ? `<button type="button" class="cm-btn fill" data-approve="${esc(d.id)}" aria-label="Approve: ${esc(d.title)}">Approve</button>` : '',
  ].join('');
  return btns ? `<div class="cm-acts fb-dacts">${btns}</div>` : '';
}

export function hideForm(card, M) {
  const reasons = M.HIDE_REASONS.map((r, i) => `<label class="cm-row fb-radio"><span class="cm-rb"><input type="radio" name="fb-why-${esc(card.answerId)}" value="${esc(r)}"${i === 0 ? ' checked' : ''}><span class="cm-tt">${esc(r)}</span></span></label>`).join('');
  return `<dialog class="cm-sheet fb-hidesheet" data-hide-dialog="${esc(card.answerId)}" aria-labelledby="fb-hide-h">
<form class="fb-hide" data-hide-form="${esc(card.answerId)}">
  <div class="cm-grab" aria-hidden="true"></div>
  <div class="cm-sheet-bar"><button type="button" class="cm-circ sm" data-cancel-hide aria-label="Close">${CLOSE}</button></div>
  <h2 id="fb-hide-h" tabindex="-1">Hide from facilitator?</h2>
  <p class="cm-lead">The facilitator never sees it, and the summary leaves it out without saying so. You can show it again until the summary goes.</p>
  <fieldset class="fb-fs"><legend class="cm-vh">Why hide it?</legend><div class="cm-group">${reasons}</div></fieldset>
  <label class="cm-field fb-more"><span>A note for the team (optional)</span><input type="text" name="note" maxlength="300" autocomplete="off"></label>
  <div class="cm-stack"><button type="submit" class="cm-btn fill">Hide from facilitator</button><button type="button" class="cm-btn plain" data-cancel-hide>Cancel</button></div>
</form>
</dialog>`;
}

function card(c, open, M) {
  const who = c.nameless ? '' : `<b class="fb-who">${esc(c.name)}</b>`;
  const parts = c.parts
    .map(
      (p) => `<div class="fb-part${p.teamOnly ? ' team' : ''}"><span class="cm-small">${esc(p.label)}${p.teamOnly ? ` · ${esc(p.note)}` : ''}</span><p${c.hidden && !p.teamOnly ? ' class="fb-struck"' : ''}>${esc(p.text)}</p></div>`,
    )
    .join('');
  let item = '';
  if (c.hidden && c.canHide) item = `<button type="button" class="cm-mi" data-show="${esc(c.answerId)}" data-version="${esc(c.version ?? '')}">Show again</button>`;
  else if (!c.hidden && c.canHide) item = `<button type="button" class="cm-mi" data-hide="${esc(c.answerId)}" aria-expanded="${open}" aria-haspopup="dialog">Hide from facilitator</button>`;
  const menu = item
    ? `<details class="cm-more fb-cmore"><summary class="cm-circ sm" aria-label="More for this answer">${MORE}</summary><div class="cm-menu" role="menu">${item}</div></details>`
    : c.lockedWhy
      ? `<span class="cm-small fb-locked">${esc(c.lockedWhy)}</span>`
      : '';
  const hiddenLine = c.hidden ? `<p class="cm-small fb-hid">${word('bad', 'Hidden from facilitator')}${c.hiddenReason ? ` ${esc(c.hiddenReason)}` : ''}</p>` : '';
  return `<li class="fb-cmt${c.hidden ? ' hidden' : ''}" data-answer="${esc(c.answerId)}" data-version="${esc(c.version ?? '')}">
  <div class="fb-cmth">${who}<span class="cm-small">${esc(c.where)}</span>${menu}</div>
  ${parts}${hiddenLine}${open ? hideForm(c, M) : ''}
</li>`;
}

function groupView(vm, ui, M, gid) {
  const r = vm.rows.find((x) => x.groupId === gid);
  const cards = vm.showWords ? vm.cards.filter((c) => c.groupId === gid) : [];
  const ds = vm.digests.show ? vm.digests.rows.filter((d) => d.groupId === gid) : [];
  const name = r?.group || cards[0]?.where?.split(' · ')[0] || ds[0]?.title?.split(' · ')[0] || 'Group';
  const facts = [];
  if (r && !r.none) {
    facts.push(info('Forms', `<span class="cm-val">${esc(r.count)}</span>`));
    if (vm.showScores) {
      if (r.scores) {
        facts.push(info('Valuable', `<span class="cm-val">${esc(r.scores.value)}</span>`));
        facts.push(info('Facilitation', `<span class="cm-val">${esc(r.scores.facilitation)}</span>`));
      } else facts.push(info('Scores', '<span class="cm-val">No scores yet</span>'));
    }
    facts.push(info(r.low ? 'Low response' : 'Form', word(r.low ? 'warn' : r.status.tone, r.low || r.status.text)));
  } else if (r) facts.push(info('This session', word('plain', r.status.text)));
  const lead = r && !r.none ? [r.track, `Session ${r.number}, ${r.when}`, r.facilitators].filter(Boolean).join('. ') : r ? r.track : '';
  const list = cards.length
    ? `<ul class="fb-cmts">${cards.map((c) => card(c, ui.hiding === c.answerId, M)).join('')}</ul>`
    : `<p class="cm-empty">No comments for this session yet.</p>`;
  const v = viewId(gid);
  return `<section class="fb-view" data-v="${esc(v)}" aria-labelledby="fb-${esc(v)}-h"${shown(ui, v)}>
  ${back()}
  <h2 class="cm-title" id="fb-${esc(v)}-h" tabindex="-1">${esc(name)}</h2>
  ${lead ? `<p class="cm-lead">${esc(lead)}</p>` : ''}
  ${facts.length ? `<section class="cm-sec" aria-label="Forms and scores"><p class="cm-label">${esc(vm.week ? `Session ${vm.week}` : 'This session')}${vm.showScores ? ', scores out of 10' : ''}</p><ul class="cm-group">${facts.join('')}</ul></section>` : ''}
  ${ds.length ? `<section class="cm-sec" aria-label="Feedback summary"><p class="cm-label">Summary to the facilitator</p><ul class="cm-group fb-digs">${ds.map(digestRow).join('')}</ul>${ds.map(digestActs).join('')}</section>` : ''}
  ${vm.showWords ? `<section class="cm-sec" aria-label="Comments"><p class="cm-label">Comments</p>${vm.namelessNote ? `<p class="cm-foot fb-note">${esc(vm.namelessNote)}</p>` : ''}${list}${ds.length ? '<p class="cm-foot">Hide any before the feedback summary goes.</p>' : ''}</section>` : ''}
</section>`;
}

// ---------- Sharing with facilitators ----------

function seg(name, options, value, can, label) {
  return `<div class="cm-seg fb-seg" role="group" aria-label="${esc(label)}">${options
    .map((o) => `<button type="button" data-set="${esc(name)}" data-value="${esc(o.value)}" aria-pressed="${o.value === value}"${can ? '' : ' disabled'}>${esc(o.label)}</button>`)
    .join('')}</div>`;
}

function sharingView(vm, ui, M) {
  const s = vm.settings;
  const g = vm.digests;
  if (!s.show && !g.show) return '';
  let set = '';
  if (s.show) {
    const why = !s.canEdit || !s.canMode ? `<p class="cm-foot">${esc(!s.canEdit && !s.canMode ? 'Changing these needs the Settings or Automations power.' : !s.canMode ? 'The mode needs the Automations power.' : 'How often, the day and the minimum need the Settings power.')}</p>` : '';
    const days = Object.entries(M.DAYS).map(([v, l]) => [v, l]);
    set = `<section class="cm-sec" aria-labelledby="fb-set-h">
  <h3 class="cm-label" id="fb-set-h">Summary</h3>
  <ul class="cm-group fb-set">
    <li class="cm-row fb-stack"><span class="cm-rb"><span class="cm-tt" id="fb-mode-l">Mode</span>${seg('auto.digest', M.MODES, s.mode, s.canMode, 'Summary mode')}</span></li>
    <li class="cm-row fb-stack"><span class="cm-rb"><span class="cm-tt">How often</span>${seg('digest.cadence', M.CADENCES, s.cadence, s.canEdit, 'How often')}</span></li>
    <li class="cm-row"><span class="cm-rb"><span class="cm-tx"><label class="cm-tt" for="fb-day">Send on</label><span class="cm-ts">${esc(s.hourWords)}, their zone</span></span>${selectHtml({ id: 'fb-day', cls: 'fb-select', value: s.day, options: days, disabled: !s.canEdit, data: { set: 'digest.day' } })}</span></li>
    <li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="fb-min-l">Only with at least</span><span class="cm-ts">answers in a summary</span></span><span class="fb-step" role="group" aria-labelledby="fb-min-l">
      <button type="button" class="cm-circ sm" data-min="-1" aria-label="One fewer"${s.canEdit && s.minAnswers > 1 ? '' : ' disabled'}>&#8722;</button><output aria-live="polite">${esc(s.minAnswers)}</output><button type="button" class="cm-circ sm" data-min="1" aria-label="One more"${s.canEdit && s.minAnswers < 50 ? '' : ' disabled'}>+</button>
    </span></span></li>
    <li class="cm-row"><span class="cm-rb"><span class="cm-tt">Names</span><span class="cm-val fb-lockv">${LOCK}Always hidden</span></span></li>
  </ul>
  <p class="cm-foot">${esc(s.intro)}</p>${why}
</section>`;
  }
  let digs = '';
  if (g.show) {
    const off = g.off ? '<p class="cm-foot fb-note">Feedback summaries are off. Nothing goes to facilitators until you turn them on above.</p>' : '';
    const list = g.rows.length
      ? `<ul class="cm-group fb-digs">${g.rows.map(digestRow).join('')}</ul>`
      : '<p class="cm-empty">No feedback summary yet. The first one is made after the Session 1 forms close.</p>';
    digs = `<section class="cm-sec fb-dig" aria-labelledby="fb-dig-h">
  <h3 class="cm-label" id="fb-dig-h">Feedback summaries to facilitators${g.waiting ? `, ${esc(g.waiting)} waiting` : ''}</h3>
  ${list}${off}
</section>`;
  }
  return `<section class="fb-view" data-v="sharing" aria-labelledby="fb-sh-h"${shown(ui, 'sharing')}>
  ${back()}
  <h2 class="cm-title" id="fb-sh-h" tabindex="-1">Sharing with facilitators</h2>
  <p class="cm-lead">What facilitators get from the forms, and when. Names are never in it.</p>
  ${set}${digs}
  <p class="cm-foot fb-priv">Only the team reads what people tell the team privately. Reply to the person yourself; it never goes to the facilitator.</p>
</section>`;
}

/** The whole screen. ui: { view: 'main' | 'sharing' | 'g-<groupId>', hiding: answerId | null }. M: the model module */
export function renderFeedback(vm, ui = {}, M) {
  need();
  if (vm.empty) {
    return `<div class="cm-pg fb-pg"><section class="fb-view" data-v="main">${header(vm)}<p class="cm-empty cm-sec">${esc(vm.cohortName || 'This cohort')} has no groups yet. Feedback shows here once groups are published and the first session has been held.</p></section></div>`;
  }
  const ids = [...new Set([...vm.rows.map((r) => r.groupId), ...vm.cards.map((c) => c.groupId), ...(vm.digests.show ? vm.digests.rows.map((d) => d.groupId) : [])])].filter(Boolean);
  return `<div class="cm-pg fb-pg">
<section class="fb-view" data-v="main" aria-labelledby="fb-h1"${shown(ui, 'main')}>
${header(vm)}
${needs(vm)}
${groups(vm)}
${sharingRow(vm, M)}
</section>
${ids.map((id) => groupView(vm, ui, M, id)).join('\n')}
${laterView(vm, ui)}
${sharingView(vm, ui, M)}
</div>`;
}

const list = (title, xs) => (xs?.length ? `<p class="cm-label fb-ql">${esc(title)}</p><ul class="cm-group fb-q">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');

/** The preview sheet: what the facilitator will read (digestPreview, G12). mode: 'preview' | 'skip' */
export function renderPreview(p, { mode = 'preview', canApprove = false, canSkip = false, title = '' } = {}) {
  need();
  const d = p.digest;
  const who = (p.recipients || []).map((r) => `<li class="cm-row"><span class="cm-rb"><span class="cm-tt">${esc(r.name || 'Facilitator')}</span><span class="cm-val">${esc(r.sent ? `Sent ${r.sent}` : r.due ? `Goes ${r.due}` : '')}</span></span></li>`).join('');
  const sc = (label, v) => (v == null ? '' : `<li class="cm-row"><span class="cm-rb"><span class="cm-tt">${esc(label)}</span><span class="cm-val">${esc(v)}</span></span></li>`);
  const body = d.enough
    ? `<p class="cm-lead">${esc(`${d.answerCount} answers`)}${d.prepLine ? ` · ${esc(d.prepLine)}` : ''}</p>
${d.scores ? `<ul class="cm-group fb-pscores" aria-label="Scores out of 10">${sc('Valuable', d.scores.value?.toFixed?.(1) ?? d.scores.value)}${sc('Facilitation', d.scores.facilitation?.toFixed?.(1) ?? d.scores.facilitation)}</ul>` : ''}
${list('What worked well', d.worked)}${list('One thing to do better', d.better)}${list('Anything else', d.other)}
${d.hiddenLeftOut ? `<p class="cm-small fb-pnote">${esc(d.hiddenLeftOut === 1 ? '1 comment hidden by the team is left out.' : `${d.hiddenLeftOut} comments hidden by the team are left out.`)} The facilitator is not told.</p>` : ''}`
    : `<p class="cm-lead">${esc(`${d.answerCount} of the ${d.minAnswers} answers needed. Nothing goes until there are enough; these answers roll into the next summary.`)}</p>`;
  const skip = mode === 'skip'
    ? `<form class="fb-skip" data-skip-form="${esc(d.id || '')}"><label class="cm-field"><span id="fb-skip-l">Why skip it? Only the team sees this.</span><textarea id="fb-skip-why" name="reason" rows="2" maxlength="500" required aria-labelledby="fb-skip-l"></textarea></label>
<p class="cm-small fb-pnote">Skipping cannot be undone: nothing goes to the facilitator for these sessions.</p>
<div class="cm-stack"><button type="submit" class="cm-btn fill">Skip this summary</button><button type="button" class="cm-btn plain" data-close>Cancel</button></div></form>`
    : `<div class="cm-stack">${canApprove ? `<button type="button" class="cm-btn fill" data-approve="${esc(d.id || '')}">Approve</button>` : ''}${canSkip ? `<button type="button" class="cm-btn plain" data-skip="${esc(d.id || '')}">Skip</button>` : ''}${canApprove ? '' : `<button type="button" class="cm-btn ${canSkip ? 'gray' : 'plain'}" data-close>Close</button>`}</div>`;
  return `<div class="fb-sheet cm-sheet" role="dialog" aria-modal="true" aria-labelledby="fb-pv-h">
  <div class="cm-grab" aria-hidden="true"></div>
  <div class="cm-sheet-bar"><button type="button" class="cm-circ sm" data-close aria-label="Close">${CLOSE}</button></div>
  <p class="cm-label fb-pk">What the facilitator gets</p>
  <h2 id="fb-pv-h">${esc(title || d.label)}</h2>
  <div class="fb-digest">${body}<p class="cm-small fb-pnote">No names, ever. The order people answered in is not kept.</p></div>
  ${who ? `<p class="cm-label fb-ql">Goes to</p><ul class="cm-group fb-pwho">${who}</ul>` : ''}
  ${p.settings?.testMode ? '<p class="cm-small fb-pnote">Test mode: the email goes to the team only.</p>' : ''}
  ${skip}
</div>`;
}

export function renderLoading() {
  return `<div class="cm-pg fb-pg" aria-busy="true"><section class="fb-view"><header class="cm-head fb-head"><div><h1>Feedback</h1><p class="cm-lead">Loading this week's answers</p></div></header><div class="cm-sec"><div class="cm-group fb-skel"></div></div></section></div>`;
}

export function renderError(message) {
  need();
  return `<div class="cm-pg fb-pg"><section class="fb-view"><header class="cm-head fb-head"><div><h1>Feedback</h1></div></header><div class="cm-empty cm-sec" role="alert"><p class="fb-err"><b>Feedback could not load.</b> ${esc(message || 'Check your connection and try again.')}</p><button type="button" class="cm-btn fill" data-retry>Try again</button></div></section></div>`;
}
