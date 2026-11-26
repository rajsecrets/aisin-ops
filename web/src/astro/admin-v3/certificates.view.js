// The new Admin (v3), Certificates, in the Apple look (owner approved 18 Nov 2026,
// mockups/admin-desk/apple-certificates.src.html, with the fixes in mockups/admin-desk/REVIEW-APPLE.md). Pure: the view
// model and the markup; every value goes through esc() (src/static/esc.js, passed in with useEscape), links through
// safeHref.
//
// Data is admin v2's (admin-v2/certificates.client.js mockApi and liveApi: the accepted applications, the certificates
// and the cohorts), plus who is on track now, from the cohort setup's preview (admin-v2/cohort-setup.data.js: the
// cohortSetup callable's read only "who the rules affect" count). admin-v3/certificates.client.js loads them.
//
// The page, as drawn (24 Nov 2026, approved mockups m3-person and the M8 Certificates part in m8-signature; no number
// tiles, rule R13):
//   beside the title: when the chosen cohort finishes
//   the lead: "14 of 21 have a certificate", then one quiet line (how many are ready, or the rule)
//   a running cohort: Cannot finish, One miss left, On track as small capsules that open People with that list
//   everyone as faces in groups (Ready to issue, Issued, Not yet) that filter the badges; a search field
//   the badges: face, name, programme, state. Right-click: Open certificate, Copy certificate link, Copy email
// Everyone is shown (no fold). Issuing stays review mode only (see certificates.client.js).

import { searchHtml as kitSearch } from '../ui/search.js';
import { cohortWeek, localDate, toInstant } from '../../../../shared/time.js';
import * as NS from './nextstep.js';
import { faceHtml } from './parts/face.js';
import { sampleSeed } from './sample.faces.js';

export { sampleSeed };

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
  NS.useEscape(fn);
}
const need = () => {
  if (!esc) throw new Error('admin-v3/certificates.view.js: call useEscape(esc) first');
};

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');
export const V2 = '/admin-v2/certificates';

const P = {
  seal: '<circle cx="12" cy="10" r="5"/><path d="M9 14l-1 7 4-2 4 2-1-7"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/>',
  chev: '<path d="M9 5l7 7-7 7" stroke-width="2.4"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k]}</svg>`;

// ---------- dates, in India time, written out (never the browser's month words) ----------
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const okIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(+new Date(`${s}T00:00:00Z`));
/** a moment as "Sat 19 Sep", in India time */
export function shortDay(d) {
  const t = d instanceof Date ? +d : d ? +new Date(d) : NaN;
  if (!Number.isFinite(t)) return '';
  const x = new Date(t + 5.5 * 36e5);
  return `${DAY[x.getUTCDay()]} ${x.getUTCDate()} ${MON[x.getUTCMonth()]}`;
}
/** a calendar day "2026-12-27" as "Sun 27 December" */
export function longDay(iso) {
  if (!okIso(iso)) return '';
  const x = new Date(`${iso}T12:00:00Z`);
  return `${DAY[x.getUTCDay()]} ${x.getUTCDate()} ${MONTH[x.getUTCMonth()]}`;
}

// ---------- the view model ----------

/** The cohort to show: the shell's choice by id, else by name, else the one that ends last. cohorts: Map id -> record */
export function pickCohort(cohorts, { id = '', name = '' } = {}) {
  if (id && cohorts.has(id)) return { id, ...cohorts.get(id) };
  for (const [k, c] of cohorts) if (name && c.name === name) return { id: k, ...c };
  let best = null;
  for (const [k, c] of cohorts) if (!best || String(c.endDate || '') > String(best.endDate || '')) best = { id: k, ...c };
  return best;
}

/**
 * The cohort as it is now, from the frame's cohort (its status and its weeks), with the certificate sample's or the
 * database's record only for a cohort that is not running: { id, name, endDate, running }. A running cohort finishes at
 * the end of its last week; the record's old end date never says it finished.
 */
export function cohortNow(shellCohort, record, zone = 'Asia/Kolkata') {
  // ids: every id the chosen cohort goes by (the frame's, and the record's when it was found by name: the sample's
  // Cohort 1 is mock-cohort-1 in the frame and cohort-1 on its applications)
  const base = { id: shellCohort?.id || record?.id || '', name: shellCohort?.name || record?.name || '', ids: [...new Set([shellCohort?.id, record?.id].filter(Boolean))] };
  if (shellCohort?.status !== 'Running') return { ...base, endDate: record?.endDate || '', running: false };
  const n = Number(shellCohort.sessionCount);
  if (shellCohort.firstWeekStart == null || !Number.isInteger(n) || n < 1) return { ...base, endDate: '', running: true };
  try {
    return { ...base, endDate: localDate(cohortWeek(toInstant(shellCohort.firstWeekStart), n, zone).end - 1, zone), running: true };
  } catch {
    return { ...base, endDate: '', running: true };
  }
}

/** The rule for a certificate, when every active track has the same numbers: { sessions, need } or null. */
export function ruleOf(record, valueOf) {
  if (!record || typeof valueOf !== 'function') return null;
  const tracks = (record.tracks || []).filter((t) => t && t.active !== false);
  if (!tracks.length) return null;
  const rules = tracks.map((t) => {
    const sessions = Number(valueOf(record, t.id, 'sessionCount'));
    const missed = Number(valueOf(record, t.id, 'maxMissed'));
    return Number.isFinite(sessions) && Number.isFinite(missed) && sessions > 0 ? { sessions, need: Math.max(0, sessions - missed) } : null;
  });
  if (rules.some((r) => !r)) return null;
  return rules.every((r) => r.sessions === rules[0].sessions && r.need === rules[0].need) ? rules[0] : null;
}


/**
 * Who gets a certificate and who does not, for a finished cohort (admin v2's rule: accepted, marked completed, no
 * certificate yet). apps: Map id -> fromApp. all: count every application (the review sample has one cohort of its own).
 * { gets: [{ id, name, programme }], not: [{ id, name, why }], issued }
 */
export function whoOf(apps, certs, { cohortId = '', cohortIds = null, all = false } = {}) {
  const mine = new Set(cohortIds || [cohortId]);
  const gets = [];
  const not = [];
  let issued = 0;
  for (const a of apps.values()) {
    if (!a.accepted || (!all && !mine.has(a.cohortId))) continue;
    if (a.certificateId && certs.has(a.certificateId)) {
      issued += 1;
      continue;
    }
    const name = a.name || 'No name given';
    if (a.completed) gets.push({ id: a.id, name, programme: a.track || '' });
    else not.push({ id: a.id, name, why: 'Not marked as completed' });
  }
  const by = (x, y) => x.name.localeCompare(y.name);
  return { gets: gets.sort(by), not: not.sort(by), issued };
}

const STATE_ORDER = { ready: 0, issued: 1, notYet: 2 };
export const STATES = Object.freeze([
  ['ready', 'Ready to issue'],
  ['issued', 'Issued'],
  ['notYet', 'Not yet'],
]);

/**
 * Everyone accepted in the cohort and where they are: issued (has a certificate), ready (completed, no certificate yet)
 * or notYet (not marked as completed). apps: Map id -> fromApp. [{ id, name, programme, state, certId, when, email, why }]
 */
export function peopleOf(apps, certs, { cohortId = '', cohortIds = null, all = false } = {}) {
  const mine = new Set(cohortIds || [cohortId]);
  const out = [];
  for (const a of apps.values()) {
    if (!a.accepted || (!all && !mine.has(a.cohortId))) continue;
    const c = a.certificateId && certs.has(a.certificateId) ? certs.get(a.certificateId) : null;
    const base = { id: a.id, name: a.name || 'No name given', programme: c?.programme || a.track || '', email: a.email || '' };
    if (c) out.push({ ...base, state: 'issued', certId: c.id, when: shortDay(c.issuedAt), at: c.issuedAt ? +c.issuedAt : 0 });
    else if (a.completed) out.push({ ...base, state: 'ready' });
    else out.push({ ...base, state: 'notYet', why: 'Not marked as completed' });
  }
  return out;
}

/**
 * input: { certs: Map id -> fromCert, cohort: { id, name, endDate } | null, today: 'YYYY-MM-DD',
 *          standing: { onTrack, atRisk, outOfReach } | null, rule: { sessions, need } | null, mock: the sample,
 *          status: the cohort's status, apps: Map id -> fromApp | null, sigsOk: the certificate has its signatory }
 * who: the two groups, only for a finished cohort (Closing or later). issue: the Issue certificates button and its
 * confirm, only in review mode (the sample): issuing is a browser write with no email, no hold and no Undo.
 */
export function buildCertificates({ certs = new Map(), cohort = null, today = '', standing = null, rule = null, mock = false, status = '', apps = null, sigsOk = true } = {}) {
  const all = [...certs.values()];
  // the latest cohort with certificates: the one whose newest certificate is newest
  const byCohort = new Map();
  for (const c of all) {
    const k = c.cohort || 'No cohort';
    const g = byCohort.get(k) || { name: k, list: [], last: 0 };
    g.list.push(c);
    g.last = Math.max(g.last, c.issuedAt ? +c.issuedAt : 0);
    byCohort.set(k, g);
  }
  const latest = [...byCohort.values()].sort((a, b) => b.last - a.last || a.name.localeCompare(b.name))[0] || null;
  const rows = latest ? [...latest.list].sort((a, b) => (+b.issuedAt || 0) - (+a.issuedAt || 0) || a.holderName.localeCompare(b.holderName)).slice(0, 3) : [];
  let finish = '';
  if (cohort?.name && okIso(cohort.endDate)) finish = `${cohort.name} ${!cohort.running && cohort.endDate < today ? 'finished' : 'finishes'} on ${longDay(cohort.endDate)}`;
  const n = (x) => (Number.isFinite(Number(x)) ? Math.max(0, Math.round(Number(x))) : 0);
  // only the people of the cohort chosen in the frame, in the sample too (Cohort 2 never lists Cohort 1's people)
  const ids = cohort?.ids?.length ? cohort.ids : [cohort?.id || ''];
  const who = apps && NS.isFinished(status) ? whoOf(apps, certs, { cohortIds: ids }) : null;
  const everyone = apps
    ? peopleOf(apps, certs, { cohortIds: ids })
    : latest
      ? latest.list.map((c) => ({ id: `c:${c.id}`, name: c.holderName || 'No name given', programme: c.programme, state: 'issued', certId: c.id, when: shortDay(c.issuedAt), email: '' }))
      : [];
  return {
    cohortId: cohort?.id || '',
    who,
    issue: mock && who && who.gets.length ? { gets: who.gets.length, not: who.not.length, ok: !!sigsOk } : null,
    finish,
    standing: standing ? { onTrack: n(standing.onTrack), atRisk: n(standing.atRisk), outOfReach: n(standing.outOfReach) } : null,
    rule,
    issued: latest ? { cohort: latest.name, rows: rows.map((c) => ({ id: c.id, name: c.holderName || 'No name given', programme: c.programme, when: shortDay(c.issuedAt) })) } : null,
    total: all.length,
    people: everyone.sort((x, y) => STATE_ORDER[x.state] - STATE_ORDER[y.state] || x.name.localeCompare(y.name)),
    mock,
  };
}

// ---------- the markup ----------

const ruleWords = (r) => (r ? `Certificates go to people who come to ${r.need} of ${r.sessions} classes. You issue them after week ${r.sessions}.` : '');

/** The lead: one quiet line (who is ready now, or the rule); the faces strip under it carries the counts. */
function lead(vm) {
  const list = vm.people || [];
  const r = ruleWords(vm.rule);
  if (!list.length) return r ? `<p class="ce-sub">${esc(r)}</p>` : '';
  const n = (k) => list.filter((p) => p.state === k).length;
  const ready = n('ready');
  const line = ready ? `${ready} ${ready === 1 ? 'is' : 'are'} ready to issue now.` : n('notYet') && r ? r : 'Everyone who qualifies has one.';
  // the counts are said once, by the faces strip under this line (declutter review 25 Nov 2026)
  return `<div class="ce-lead"><p class="ce-sub">${esc(line)}</p></div>`;
}

/** Everyone as faces, one group per state; a group filters the badges. ui: { cf, q } */
export function facesHtml(vm, ui = {}) {
  need();
  const list = vm.people || [];
  if (!list.length) return '';
  const groups = STATES.map(([k, label]) => ({ k, label, p: list.filter((x) => x.state === k) })).filter((g) => g.p.length);
  const btn = (g) =>
    `<button type="button" class="ce-grp${ui.cf === g.k ? ' on' : ''}" data-cf="${g.k}" aria-pressed="${ui.cf === g.k}"><span class="ce-faces" aria-hidden="true">${g.p.map((p) => faceHtml({ id: p.id }, { size: 24 })).join('')}</span><span class="ce-gl">${esc(g.label)} <i>${esc(g.p.length)}</i></span></button>`;
  return `<div class="ce-line" role="group" aria-label="Everyone by certificate state">${groups.map(btn).join('')}</div>`;
}

/** The search field, drawn once, so typing never loses focus. */
export function searchHtml(q = '') {
  need();
  return kitSearch({ value: q, placeholder: 'Search a name or programme', label: 'Search a name or programme', cls: 'ce-search', attrs: 'data-ce-q', maxlength: 80 });
}

/** The whole phrase, or the start of every word, finds a person (never a lone letter inside a word). */
export function matches(p, q) {
  const t = String(q || '').trim().toLowerCase();
  if (!t) return true;
  const h = `${p.name || ''} ${p.programme || ''}`.toLowerCase();
  if (t.length > 1 && h.includes(t)) return true;
  const words = h.split(/[^a-z0-9]+/).filter(Boolean);
  return t.split(/\s+/).every((w) => words.some((x) => x.startsWith(w)));
}

const STATE_WORD = { issued: 'Issued', ready: 'Ready to issue', notYet: 'Not yet' };

/** The badges: everyone shown, filtered by the chosen group and the search. */
export function badgesHtml(vm, ui = {}) {
  need();
  const all = vm.people || [];
  if (!all.length) return '<p class="ax-group ax-empty">No certificates issued yet.</p>';
  const list = all.filter((p) => (!ui.cf || p.state === ui.cf) && matches(p, ui.q));
  const label = ui.cf ? STATE_WORD[ui.cf] : 'Everyone';
  if (!list.length) return `<p class="ce-count">${esc(`${label}, 0`)}</p><p class="ax-group ax-empty">${esc(ui.q ? `Nobody matches "${ui.q}".` : 'Nobody in this group.')}</p>`;
  const badge = (p) => {
    const link = p.state === 'issued' && p.certId && !vm.mock ? safeHref(`/certificate/${encodeURIComponent(p.certId)}`) : '';
    const st = p.state === 'issued' ? (p.when ? `Issued ${p.when}` : 'Issued') : p.state === 'ready' ? 'Ready to issue' : p.why || 'Not yet';
    const inner = `${faceHtml({ id: p.id }, { size: 40 })}<span class="ce-bt"><b>${esc(p.name)}</b>${p.programme ? `<span>${esc(p.programme)}</span>` : ''}</span><span class="ce-st ce-${esc(p.state)}">${esc(st)}</span>`;
    // a Ready to issue badge carries its id, so its right-click menu has the row's own Issue and Hold (U91)
    const ready = p.state === 'ready' && readyMenu(vm).length ? ` data-ce-id="${esc(p.id)}"` : '';
    const data = `data-ctx-ce${ready}${p.email ? ` data-email="${esc(p.email)}"` : ''}${link ? ` data-cert="${esc(link)}"` : ''}`;
    return link ? `<a class="ce-bd" href="${esc(link)}" data-ctx="badge" ${data}>${inner}</a>` : `<div class="ce-bd" tabindex="0" data-ctx="badge" ${data}>${inner}</div>`;
  };
  return `<p class="ce-count">${esc(`${label}, ${list.length}`)}</p><div class="ce-badges">${list.map(badge).join('')}</div>`;
}

export function renderCertificates(vm, ui = {}) {
  need();
  return `<div class="ax-inner ax-ce"><h1 class="vh" id="ax-ce-h" tabindex="-1">Certificates</h1>
${lead(vm)}
${facesHtml(vm, ui)}
${(vm.people || []).length ? searchHtml(ui.q) : ''}
<div data-badges>${badgesHtml(vm, ui)}</div>
${phoneHtml(vm, ui)}
</div>`;
}

// ---------- the phone (owner approved 25 Nov 2026: mockups/m27-phone-declutter/certificates.html) ----------
// Under 760 px (certificates.css hides the desktop parts there, and this block above it): one big number, what is left
// to do ("2 ready to issue"), with one quiet line; one crimson Issue pill under it (review mode only, as the toolbar's
// button); then Ready, Not yet (each with its reason in one quiet line) and the issued as one row of faces that pushes
// the full list, with its search at the top. A ready row swipes for Hold and Issue (review mode only).
// ui: { held: Set of ids held back (review mode), view: '' | 'issued', pq: the issued list's search words }

// Sample faces that fit the names: sample.faces.js (ui/face.js uses a seed only in the sample).
const phFace = (vm, p, size) => faceHtml(vm.mock && sampleSeed(p.name) ? { id: p.id, seed: sampleSeed(p.name) } : { id: p.id }, { size });

/** The phone's groups: ready (not held), not yet (held first, each with its reason) and issued. */
export function phoneGroups(vm, ui = {}) {
  const held = ui.held instanceof Set ? ui.held : new Set();
  const list = vm.people || [];
  const ready = list.filter((p) => p.state === 'ready' && !held.has(p.id));
  const heldBack = list.filter((p) => p.state === 'ready' && held.has(p.id)).map((p) => ({ ...p, why: 'Held back' }));
  const notYet = [...heldBack, ...list.filter((p) => p.state === 'notYet')];
  const issued = list.filter((p) => p.state === 'issued');
  return { ready, notYet, issued };
}

const PCHEV = '<svg class="ax-ic ce-pch" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9.5 6 6 6-6 6"/></svg>';
const PBACK = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7"/></svg>';

/** The quiet line under the number: the rest, said once ("30 issued, 3 not yet"). */
export function phoneQuiet(g) {
  const parts = [];
  if (g.issued.length) parts.push(`${g.issued.length} issued`);
  if (g.notYet.length) parts.push(`${g.notYet.length} not yet`);
  return parts.join(', ');
}

/** One person row of the phone list: a face, the name, one quiet line. */
function phoneRow(vm, p, quiet, { ready = false } = {}) {
  const link = p.state === 'issued' && p.certId && !vm.mock ? safeHref(`/certificate/${encodeURIComponent(p.certId)}`) : '';
  const inner = `${phFace(vm, p, 40)}<span class="ce-prt"><b>${esc(p.name)}</b>${quiet ? `<span>${esc(quiet)}</span>` : ''}</span>`;
  const data = ready ? ` data-ce-ready="${esc(p.id)}"` : p.state === 'issued' ? ` data-ctx-ce${p.email ? ` data-email="${esc(p.email)}"` : ''}${link ? ` data-cert="${esc(link)}"` : ''}` : '';
  return link ? `<li><a class="ce-prow" href="${esc(link)}"${data}>${inner}</a></li>` : `<li><div class="ce-prow"${ready && vm.mock ? ' tabindex="0"' : ''}${data}>${inner}</div></li>`;
}

/** The phone block: the main screen, or the issued list pushed over it (ui.view === 'issued'). */
export function phoneHtml(vm, ui = {}) {
  need();
  const g = phoneGroups(vm, ui);
  if (ui.view === 'issued') return `<div class="ce-ph" data-ce-ph>${phoneIssuedHtml(vm, ui)}</div>`;
  const head = '<h1 class="ce-plt" tabindex="-1">Certificates</h1>';
  if (!(vm.people || []).length) return `<div class="ce-ph" data-ce-ph>${head}<p class="ce-pempty">No certificates issued yet.</p></div>`;
  const quiet = phoneQuiet(g);
  const issue = vm.issue && g.ready.length ? `<div class="ce-pact"><button type="button" class="ce-pill" data-issue aria-haspopup="dialog"${vm.issue.ok && !vm.busy ? '' : ' disabled'}>${esc(vm.busy ? 'Issuing' : `Issue ${g.ready.length}`)}</button></div>` : '';
  const hero = `<div class="ce-hero"><span class="ce-pnum">${esc(g.ready.length)}</span><span class="ce-hx"><b>ready to issue</b>${quiet ? `<span>${esc(quiet)}</span>` : ''}</span></div>${issue}`;
  const group = (label, rows) => (rows.length ? `<h2 class="ce-psh">${esc(label)}</h2><ul class="ce-pls">${rows.join('')}</ul>` : '');
  const ready = g.ready.map((p) => phoneRow(vm, p, p.programme, { ready: true }));
  const notYet = g.notYet.map((p) => phoneRow(vm, p, p.why || 'Not yet'));
  let issued = '';
  if (g.issued.length) {
    const last = [...g.issued].sort((x, y) => (y.at || 0) - (x.at || 0)).map((p) => p.when).find(Boolean) || ''; // the newest issue
    const stack = `<span class="ce-pstack" aria-hidden="true">${g.issued.slice(0, 5).map((p) => phFace(vm, p, 28)).join('')}</span>`;
    const n = g.issued.length;
    issued = group('Issued', [`<li><button type="button" class="ce-prow ce-pmore" data-ce-push="issued">${stack}<span class="ce-prt"><b>${esc(`${n} ${n === 1 ? 'person' : 'people'}`)}</b>${last ? `<span>${esc(last)}</span>` : ''}</span>${PCHEV}</button></li>`]);
  }
  return `<div class="ce-ph" data-ce-ph>${head}${hero}${group('Ready', ready)}${group('Not yet', notYet)}${issued}</div>`;
}

/** The issued list, pushed: Back to Certificates, the title, the search at the top, everyone issued. */
export function phoneIssuedHtml(vm, ui = {}) {
  need();
  return `<div class="ce-phead"><button type="button" class="ce-pback" data-ce-back>${PBACK}<span>Certificates</span></button></div><h1 class="ce-plt" tabindex="-1">Issued</h1>
${kitSearch({ value: ui.pq || '', placeholder: 'Search', label: 'Search a name or programme', cls: 'ce-search ce-psearch', attrs: 'data-ce-pq', maxlength: 80 })}
<div data-ce-prows>${phoneIssuedRowsHtml(vm, ui)}</div>`;
}

/** The issued rows, filtered by the search (drawn alone while typing, so the field keeps its focus). The date is said
 * once, on the Issued row that opens this list, so each row's quiet line is the programme only. */
export function phoneIssuedRowsHtml(vm, ui = {}) {
  need();
  const all = phoneGroups(vm, ui).issued;
  const list = all.filter((p) => matches(p, ui.pq));
  if (!list.length) return `<p class="ce-pempty">${esc(ui.pq ? `Nobody matches "${ui.pq}".` : 'No certificates issued yet.')}</p>`;
  return `<ul class="ce-pls">${list.map((p) => phoneRow(vm, p, p.programme)).join('')}</ul>`;
}

/** A ready row's actions (swipe left, long press, right click): Hold and Issue, in review mode only. */
export function readyMenu(vm) {
  if (!vm?.issue || !vm.issue.ok || vm.busy) return [];
  return [
    { key: 'hold', label: 'Hold' },
    { key: 'issue', label: 'Issue' },
  ];
}

/** The right-click menu of a badge: only what the viewer can already see on it. */
export function badgeMenu(el) {
  const items = [];
  // a Ready to issue badge (review mode, signatures in place): the same Issue and Hold as its phone row (U91)
  if (el?.getAttribute?.('data-ce-id')) items.push({ key: 'issue', label: 'Issue certificate' }, { key: 'hold', label: 'Hold back' }, '-');
  if (el?.getAttribute?.('data-cert')) items.push({ key: 'open', label: 'Open certificate' }, { key: 'link', label: 'Copy certificate link' });
  if (el?.getAttribute?.('data-email')) items.push({ key: 'email', label: 'Copy email' });
  return items;
}

/** The toolbar's one crimson button, in review mode only: Issue certificates. */
export function barHtml(vm) {
  need();
  if (!vm.issue) return '';
  return `<button type="button" class="p-button p-button-primary nx-main" data-issue aria-haspopup="dialog"${vm.issue.ok && !vm.busy ? '' : ' disabled'}>${esc(vm.busy ? 'Issuing' : 'Issue certificates')}</button>`;
}

/** The confirm for Issue certificates (inside the shared sheet): who gets one, who does not, then Issue. */
export function issueSheetHtml(issue) {
  need();
  if (!issue) return '';
  const w = NS.issueWords({ gets: issue.gets, not: issue.not });
  if (!issue.ok) return `<h2 id="ax-sh-h" tabindex="-1">${esc(w.title)}</h2><p class="ax-sh-sub">Add the signatory name before issuing. Ask the site owner.</p><div class="ax-sh-b"><button type="button" class="p-button p-button-primary" data-close data-autofocus>Close</button></div>`;
  return `<h2 id="ax-sh-h" tabindex="-1">${esc(w.title)}</h2><p class="ax-sh-sub">${esc(w.body)}</p><p class="ax-sh-note">${esc(w.quiet)}</p><div class="ax-sh-b"><button type="button" class="p-button" data-close data-autofocus>Cancel</button><button type="button" class="p-button p-button-primary" data-issue-go>${esc(w.ok)}</button></div>`;
}

/** After each draw: when the cohort finishes, beside the toolbar title (the frame's #ax-sub), and the button before the frame's search. */
export function afterDraw(vm, root) {
  const doc = root?.ownerDocument;
  const sub = doc?.getElementById('ax-sub');
  if (sub) sub.textContent = vm.finish || '';
  const tools = doc?.getElementById('v2-topr');
  if (!tools) return;
  let slot = doc.getElementById('ax-ce-bar');
  if (!slot) {
    slot = doc.createElement('div');
    slot.id = 'ax-ce-bar';
    slot.className = 'ax-ce-bar';
    tools.before(slot);
  }
  const had = slot.contains(doc.activeElement);
  slot.innerHTML = barHtml(vm);
  if (had) slot.querySelector('button')?.focus();
}

export function renderLoading() {
  return '<div class="ax-inner ax-ce" aria-busy="true"><h1 class="vh">Certificates</h1><p class="ax-ce-lead" role="status">Loading the certificates</p></div>';
}

/** A gate or an error: one plain sentence, with Try again when it may help. */
export function renderMessage(text, retry = false) {
  need();
  return `<div class="ax-inner ax-ce"><h1 class="vh">Certificates</h1><div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p>${retry ? '<button type="button" class="p-button ax-ce-btn" data-retry>Try again</button>' : ''}</div></div>`;
}
