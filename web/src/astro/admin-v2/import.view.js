// Admin v2 > Cohorts > Import (task T11): the markup of the import preview, from a plan as previewImport returns it
// (firebase/functions/src/cohort/import.js publicPlan). Pure: a state in, an HTML string out, no DOM and no clock, so
// node --test checks it (test/cohort-import-view.test.mjs).
//
// state = { plan, choices: { tracks, skip, waitlistOrder }, tracks: [{ id, name }], cohortName, zone, filter, page,
//           step: 'preview' | 'confirm' | 'running' | 'done' | 'error', result, error, mock }
// Every time goes through shared/time.js with the reader's zone and its name (BUILD-BRIEF: times).

import { formatDateTime } from '../../../../shared/time.js';
import { esc } from '../../static/esc.js';
import { selectHtml } from '../ui/select.js';

export const PAGE_SIZE = 50;
export const FILTERS = [
  ['all', 'All'],
  ['places', 'Places'],
  ['waitlist', 'Waitlist'],
  ['problems', 'With a note'],
  ['out', 'Not imported'],
];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const trackName = (tracks, id) => tracks.find((t) => t.id === id)?.name || '';

// what happens to one application, in plain words
export function actionLabel(r) {
  if (r.action === 'member') return r.role === 'facilitator' ? 'Facilitator place' : 'Participant place';
  if (r.action === 'waitlist') return `Waitlist, number ${r.rank}`;
  if (r.action === 'exists') return 'Already imported';
  if (r.action === 'skip') return 'Left out';
  if (r.sourceStatus === 'rejected') return 'Not offered a place';
  if (r.sourceStatus === 'withdrawn') return 'Withdrew';
  return 'Not imported';
}
const chipClass = (r) => (r.problems.some((c) => BLOCK.has(c)) ? 'imp-chip bad' : r.action === 'member' || r.action === 'waitlist' ? 'imp-chip ok' : 'imp-chip');
const BLOCK = new Set(['no-user', 'no-track', 'bad-choice', 'two-roles']);

export function filterRows(rows, filter) {
  switch (filter) {
    case 'places':
      return rows.filter((r) => r.action === 'member' || (r.action === 'exists' && r.sourceStatus === 'accepted'));
    case 'waitlist':
      return rows.filter((r) => r.sourceStatus === 'waitlist' && r.action !== 'none');
    case 'problems':
      return rows.filter((r) => r.problems.length);
    case 'out':
      return rows.filter((r) => r.action === 'none' || r.action === 'skip');
    default:
      return rows;
  }
}

// ---------- the calm pass (mockups/cohort-admin/apple-pass-2, DECLUTTER.md "Import") ----------
// Title, where it stands in one sentence, the one filled Import and the More menu (Check again, Use the suggested
// order). Then one inset group of disclosure rows: What will be written (a count; Totals, By track and Waitlist order
// as a segmented control), Needs you (the questions, each fix in the row, Leave out in its menu) and Every application
// (the filters as a segmented control). Import asks first in a sheet, because a write cannot be taken back here.

// Lucide shapes (ISC licence, https://lucide.dev): chevron-right, ellipsis, chevron-up, chevron-down
const ICON = {
  chev: '<path d="m9 18 6-6-6-6"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};
const svg = (k, cls = '') =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

const tx = (title, detail = '', id = '') =>
  `<span class="cm-tx"><span class="cm-tt"${id ? ` id="${id}"` : ''}>${title}</span>${detail ? `<span class="cm-ts">${detail}</span>` : ''}</span>`;

// a disclosure row: the summary is a title, one line and a count; the list opens under it
const disclosure = (key, title, detail, value, body, id = '') =>
  `<li><details class="imp-d" data-k="${key}"><summary class="cm-row"><span class="cm-rb">${tx(title, detail, id)}${value === '' ? '' : `<span class="cm-val">${esc(value)}</span>`}${svg('chev', 'cm-chev imp-dchev')}</span></summary><div class="imp-dc">${body}</div></details></li>`;

const more = (label, items) =>
  items.length
    ? `<details class="cm-more imp-menu"><summary class="cm-circ" aria-label="${esc(label)}">${svg('more')}</summary><div class="cm-menu" role="menu">${items.join('')}</div></details>`
    : '';
const mi = (attrs, text) => `<button type="button" class="cm-mi" role="menuitem" ${attrs}>${esc(text)}</button>`;

const stat = (n, label) => `<div class="cm-row"><span class="cm-rb imp-stat"><b>${esc(n)}</b><span>${esc(label)}</span></span></div>`;

function written(plan, tracks, wview) {
  const c = plan.counts;
  const n = c.participants + c.facilitators + c.waitlist;
  const totals = `${stat(c.participants, 'participant places')}${stat(c.facilitators, 'facilitator places')}${stat(c.waitlist, 'on the waitlist')}${stat(c.already, 'already imported')}${stat(c.notImported + c.skipped, 'not imported')}`;
  const per = Object.entries(c.byTrack || {})
    .map(
      ([id, t]) =>
        `<div class="cm-row imp-trk"><span class="cm-rb">${tx(esc(t.name || trackName(tracks, id)), `${esc(plural(t.participants, 'participant', 'participants'))}, ${esc(plural(t.facilitators, 'facilitator', 'facilitators'))}, ${esc(t.waitlist)} on the waitlist`)}</span></div>`,
    )
    .join('');
  const wl = waitlists(plan, tracks);
  const segs = [
    ['totals', 'Totals', true],
    ['tracks', 'By track', !!per],
    ['waitlist', 'Waitlist order', !!wl],
  ].filter((x) => x[2]);
  const on = segs.some((x) => x[0] === wview) ? wview : 'totals';
  const seg =
    segs.length > 1
      ? `<div class="cm-seg imp-seg" role="tablist" aria-label="Show">${segs.map(([k, l]) => `<button type="button" role="tab" data-act="wview" data-view="${k}" aria-selected="${k === on}">${esc(l)}</button>`).join('')}</div>`
      : '';
  const pane = (k, html) => `<div class="imp-pane" data-pane="${k}"${k === on ? '' : ' hidden'}>${html}</div>`;
  const body = `${seg}${pane('totals', `<div class="imp-rows">${totals}</div>`)}${per ? pane('tracks', `<div class="imp-rows">${per}</div>`) : ''}${wl ? pane('waitlist', wl) : ''}<p class="cm-foot imp-note">The applications stay as they are. Nobody gets an email from this step.</p>`;
  return disclosure('write', 'What will be written', 'Places and the waitlist, by track', n, body);
}

// the fix for one problem, in its row: the track picker, and Leave out or the suggested order in the row's menu
function fixFor(p, row, tracks, choices) {
  const id = esc(p.appId || '');
  const who = row?.name || 'this person';
  const leave = more(`More for ${who}`, [mi(`data-act="skip" data-app="${id}"`, 'Leave out')]);
  if (p.code === 'no-track' || p.code === 'bad-choice') {
    const cur = choices.tracks?.[p.appId] || '';
    const opts = tracks.map((t) => [t.id, t.name]);
    return `<span class="imp-fix">${selectHtml({ cls: 'imp-select', label: `Track for ${who}`, value: cur, placeholder: 'Choose a track', options: opts, data: { pick: 'track', app: p.appId } })}</span>${leave}`;
  }
  if (p.code === 'no-user' || p.code === 'two-roles') return leave;
  if (p.code === 'order-bad') return more(`More for ${trackName(tracks, p.trackId) || 'this track'}`, [mi(`data-act="reset-order" data-track="${esc(p.trackId)}"`, 'Use the suggested order')]);
  return '';
}

function problemItem(p, plan, tracks, choices) {
  const row = p.appId ? plan.rows.find((r) => r.appId === p.appId) : null;
  const who = row
    ? `${esc(row.name || 'No name')} <span class="imp-muted">${esc(row.email)}${row.trackInterest ? ` · chose "${esc(row.trackInterest)}"` : ''}</span>`
    : esc(p.trackId ? trackName(tracks, p.trackId) : p.level === 'block' ? 'Question' : 'Note');
  return `<div class="cm-row imp-prob ${p.level === 'block' ? 'block' : 'warn'}"><span class="cm-rb">${tx(who, esc(p.text))}<span class="imp-prob-a">${fixFor(p, row, tracks, choices)}</span></span></div>`;
}

function problems(plan, tracks, choices) {
  const block = plan.problems.filter((p) => p.level === 'block');
  const warn = plan.problems.filter((p) => p.level !== 'block');
  if (!block.length && !warn.length) return '';
  const notes = `${plural(warn.length, 'note', 'notes')} to read, nothing to answer`;
  const warnRows = warn.map((p) => problemItem(p, plan, tracks, choices)).join('');
  // with no question open, the notes are the list itself; under questions they fold once more
  const warnList = !warn.length ? '' : !block.length ? `<div class="imp-rows">${warnRows}</div>` : `<details class="imp-more"><summary>${esc(notes)}</summary><div class="imp-rows">${warnRows}</div></details>`;
  const title = block.length ? `Needs you: ${plural(block.length, 'question', 'questions')}` : 'Notes';
  const detail = block.length ? block[0].text : notes;
  const body = `${block.length ? `<div class="imp-rows">${block.map((p) => problemItem(p, plan, tracks, choices)).join('')}</div>` : ''}${warnList}`;
  const word = block.length ? `<span class="cm-word bad">${esc(title)}</span>` : esc(title);
  return disclosure('problems', word, esc(detail), block.length ? '' : warn.length, body, 'imp-prob-h');
}

function waitlists(plan, tracks) {
  const lists = Object.entries(plan.waitlist || {}).filter(([, ids]) => ids.length);
  if (!lists.length) return '';
  const one = ([trackId, ids]) => {
    const items = ids
      .map((id, i) => {
        const r = plan.rows.find((x) => x.appId === id) || { name: id };
        const score = r.score == null ? 'Not scored' : `Score ${r.score}`;
        const up = i === 0 ? ' disabled' : '';
        const down = i === ids.length - 1 ? ' disabled' : '';
        return `<li class="cm-row imp-wl-i"><span class="cm-rb"><span class="imp-rank cm-num">${i + 1}</span>${tx(esc(r.name), esc(score))}<span class="imp-wl-b"><button type="button" class="imp-icon" data-act="up" data-track="${esc(trackId)}" data-app="${esc(id)}" aria-label="Move ${esc(r.name)} up"${up}>${svg('up')}</button><button type="button" class="imp-icon" data-act="down" data-track="${esc(trackId)}" data-app="${esc(id)}" aria-label="Move ${esc(r.name)} down"${down}>${svg('down')}</button></span></span></li>`;
      })
      .join('');
    return `<h3 class="imp-h3">${esc(trackName(tracks, trackId) || trackId)}</h3><ol class="imp-wl-l">${items}</ol>`;
  };
  return `<div class="imp-wls">${lists.map(one).join('')}</div><p class="cm-foot imp-note">Highest review score first, then who applied first. Number 1 gets the first place that frees in their track.</p>`;
}

function people(plan, tracks, filter, page) {
  const all = filterRows(plan.rows, filter);
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page || 1), pages);
  const rows = all.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  const tabs = FILTERS.map(
    ([k, l]) => `<button type="button" role="tab" class="imp-tab" data-act="filter" data-filter="${k}" aria-selected="${k === filter}">${esc(l)} <span class="cm-num">${esc(filterRows(plan.rows, k).length)}</span></button>`,
  ).join('');
  const tone = (r) => (chipClass(r).includes('bad') ? 'bad' : chipClass(r).includes('ok') ? 'ok' : 'plain');
  const body = rows.length
    ? rows
        .map(
          (r) =>
            `<li class="cm-row imp-app"><span class="cm-rb">${tx(`<span class="imp-name">${esc(r.name || 'No name')}</span>`, `${esc(r.email)} · ${r.role === 'facilitator' ? 'Facilitator' : 'Participant'} · ${esc(trackName(tracks, r.trackId) || r.trackInterest || 'No track')}`)}<span class="cm-word ${tone(r)}">${esc(actionLabel(r))}</span></span></li>`,
        )
        .join('')
    : `<li class="cm-row"><span class="cm-rb imp-empty">Nobody here.</span></li>`;
  const pager =
    pages > 1
      ? `<nav class="imp-pager" aria-label="Pages"><button type="button" class="cm-btn plain" data-act="page" data-page="${p - 1}"${p === 1 ? ' disabled' : ''}>Previous</button><span class="cm-small">Page ${p} of ${pages}</span><button type="button" class="cm-btn plain" data-act="page" data-page="${p + 1}"${p === pages ? ' disabled' : ''}>Next</button></nav>`
      : '';
  const inner = `<div class="cm-seg imp-tabs" role="tablist" aria-label="Show">${tabs}</div><ul class="imp-rows imp-apps">${body}</ul>${pager}`;
  return disclosure('people', 'Every application', 'Who gets a place, who waits, who is left out', plan.rows.length, inner);
}

function sheet(state) {
  const { plan } = state;
  return `<div class="imp-scrim" data-scrim></div><div class="imp-sheet cm-sheet" role="dialog" aria-modal="true" aria-labelledby="imp-cf-h">
  <div class="cm-grab" aria-hidden="true"></div>
  <h2 id="imp-cf-h">Write ${esc(plural(plan.counts.participants + plan.counts.facilitators, 'place', 'places'))} and ${esc(plural(plan.counts.waitlist, 'waitlist entry', 'waitlist entries'))}?</h2>
  <p class="cm-lead">No email is sent. Once written, the places and the waitlist cannot be taken back from this screen.</p>
  <div class="cm-stack"><button type="button" class="imp-btn" data-act="run">Import now</button><button type="button" class="cm-btn plain" data-act="cancel">Cancel</button></div>
</div>`;
}

// where it stands in one sentence, and the one filled button
function stand(state) {
  const { plan, step } = state;
  const n = plan.counts.participants + plan.counts.facilitators + plan.counts.waitlist;
  const off = `<button type="button" class="imp-btn" disabled>Import</button>`;
  if (step === 'running') return { line: `<p class="cm-lead imp-lede" role="status">Importing. Keep this page open.</p>`, button: off };
  if (plan.blocking) {
    return { line: `<p class="cm-lead imp-lede">Answer the ${esc(plural(plan.blocking, 'question', 'questions'))} below first.</p>`, button: off };
  }
  if (!n) return { line: `<p class="cm-lead imp-lede">Nothing new to write.</p>`, button: '' };
  return {
    line: `<p class="cm-lead imp-lede">${esc(plural(n, 'record', 'records'))} ready. No email is sent.</p>`,
    button: `<button type="button" class="imp-btn" data-act="confirm">Import</button>`,
  };
}

function lastRunLine(lastRun, zone) {
  if (!lastRun || !lastRun.at) return '';
  const when = formatDateTime(lastRun.at, zone);
  const what = lastRun.state === 'Done' ? 'Last imported' : lastRun.state === 'Failed' ? 'An import stopped' : 'An import started';
  return `<p class="cm-small imp-last">${esc(what)} ${esc(when)}.</p>`;
}

function banner(state) {
  if (state.step === 'done' && state.result) {
    const w = state.result.written || { members: 0, waitlist: 0 };
    return `<div class="imp-banner ok" role="status" tabindex="-1"><b>Imported.</b> ${esc(plural(w.members, 'place', 'places'))} and ${esc(plural(w.waitlist, 'waitlist entry', 'waitlist entries'))} written${state.result.kept ? `, ${esc(state.result.kept)} already there kept as they were` : ''}. No email was sent.</div>`;
  }
  if (state.error === 'changed') return `<div class="imp-banner bad" role="alert" tabindex="-1"><b>Something changed since you looked.</b> Check this new preview.</div>`;
  if (state.error === 'busy') return `<div class="imp-banner bad" role="alert" tabindex="-1"><b>Another import of this cohort is running.</b> Try again in a few minutes.</div>`;
  if (state.error === 'problems') return `<div class="imp-banner bad" role="alert" tabindex="-1"><b>Some questions are still open.</b> Answer them, then import.</div>`;
  if (state.error) return `<div class="imp-banner bad" role="alert" tabindex="-1"><b>That did not work.</b> ${esc(state.errorText || 'Try again. If it keeps happening, tell the team.')}</div>`;
  return '';
}

/** The whole screen. */
export function render(state) {
  const { plan, tracks = [], cohortName = '', zone = 'UTC', filter = 'all', page = 1, choices = {}, wview = 'totals' } = state;
  const h1 = `<h1 class="imp-h1">Bring ${esc(cohortName || 'this cohort')} into the new system</h1>`;
  const mockLine = state.mock ? '<p class="cm-foot imp-mock">Sample data. Nothing is written.</p>' : '';
  if (!plan) {
    const msg = state.step === 'error' ? banner(state) || '' : `<p class="cm-lead imp-loading" role="status">Reading the applications.</p>`;
    return `<div class="cm-pg imp-pg"><header class="imp-head">${h1}${msg}</header>${mockLine}</div>`;
  }
  const { line, button } = stand(state);
  const menu = [];
  if (state.step !== 'running') menu.push(mi('data-act="refresh"', 'Check again'));
  for (const t of Object.keys(choices.waitlistOrder || {})) menu.push(mi(`data-act="reset-order" data-track="${esc(t)}"`, `Use the suggested order, ${trackName(tracks, t) || t}`));
  const acts = button || menu.length ? `<div class="cm-acts imp-acts">${button}${more('More', menu)}</div>` : '';
  // after an import the banner says where it stands, so the line under the title steps aside (law 12)
  const head = `<header class="imp-head">${h1}${state.step === 'done' && state.result ? '' : line}${lastRunLine(plan.lastRun, zone)}${acts}</header>`;
  const b = banner(state);
  const list = `<section class="cm-sec" aria-label="The preview"><ul class="cm-group imp-list">${written(plan, tracks, wview)}${problems(plan, tracks, choices)}${people(plan, tracks, filter, page)}</ul></section>`;
  return `<div class="cm-pg imp-pg">${head}${b ? `<div class="cm-sec tight">${b}</div>` : ''}${list}${mockLine}</div>${state.step === 'confirm' ? sheet(state) : ''}`;
}

// ---------- choices (pure helpers the client uses) ----------

export function moveInOrder(order, id, dir) {
  const a = [...order];
  const i = a.indexOf(id);
  const j = i + (dir === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= a.length) return a;
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}
