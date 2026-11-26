// The new Admin (v3), Groups, in the Apple look (owner approved 18 Nov 2026, mockups/admin-desk/apple-groups.src.html,
// with the fixes of mockups/admin-desk/REVIEW-APPLE.md). Today's "Times and groups" in admin v2.
// The rules are admin v2's (admin-v2/groups.model.js over shared/logic/grouping.js); this file only draws, as strings.
// Every value goes through esc() (src/static/esc.js, passed in with useEscape). The taps: admin-v3/groups.client.js.
//
//   the toolbar: "70 people placed, nobody waiting" beside the title, and Suggest again as a glass button
//   a card per group: its name and class time (start to end, in grey), one line with the facilitator, the track, how
//   many people and the status, then four people and "n more"; a person who is not free for a class is in crimson
//   each name opens the person (People, #person-<uid>); it moves by drag onto another card, or right-click Move to
//   the group's name opens its side peek; right-click on a card: Open, Open the class, Copy group name
//   the foot: how to move someone (only while names can move); the zone is in the line beside the title

import { zoneAbbr } from '../../../../shared/time.js';
import { getSetting } from '../../../../shared/settings.js';
import { canEdit, canPublish, checkBoard, formatBlock, initials, isFacilitator, makeCtx, normMode, notPlaced, publishPlan, shortName } from '../admin-v2/groups.model.js';
import * as NS from './nextstep.js';
import { faceHtml } from './parts/face.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
  NS.useEscape(fn);
}
const need = () => {
  if (!esc) throw new Error('admin-v3/groups.view.js: call useEscape(esc) first');
};

export const SHOWN = 4; // people on a closed card, as drawn

// ---------- drag a name onto another card: only a drag that started on this page counts ----------
/** The private type a name is dragged with; text dragged in from outside the page never carries it. */
export const DRAG_TYPE = 'application/x-aisin-uid';
/**
 * The uid a drop moves, or '' to ignore it: the drop must carry DRAG_TYPE and name the very person whose drag started on
 * this page (dragging). dt: the event's dataTransfer.
 */
export function dropUid(dt, dragging) {
  if (!dt || !dragging) return '';
  const types = [...(dt.types || [])];
  if (!types.includes(DRAG_TYPE)) return '';
  const uid = String(dt.getData(DRAG_TYPE) || '');
  return uid && uid === dragging ? uid : '';
}

const trackName = (cohort, id) => (cohort.tracks || []).find((t) => t.id === id)?.name || id || '';
// "Technical", "Governance": the track's short name if it has one, else its name without a leading "AI" (as admin v2)
export function trackShort(cohort, id) {
  const t = (cohort.tracks || []).find((x) => x.id === id);
  if (t?.short) return t.short;
  return trackName(cohort, id).replace(/^AI /, '').split(' ')[0];
}

/** "70 people placed, nobody waiting" */
export function subWords(placed, waiting) {
  return `${placed} ${placed === 1 ? 'person' : 'people'} placed, ${waiting ? `${waiting} waiting` : 'nobody waiting'}`;
}

/** "misses class 3", "misses classes 2 and 5" */
export function missWords(weeks) {
  const w = [...weeks];
  if (w.length === 1) return `misses class ${w[0]}`;
  return `misses classes ${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
}

// The tracks Suggest again may run for: the screen may edit, the track's suggestion is not Off, and its groups are not
// all published (admin v2 offers the same, in its More menu and its Suggest now button)
export function suggestTracks(data, board) {
  if (!canEdit(data.me)) return [];
  return (data.cohort.tracks || [])
    .map((t) => t.id)
    .filter((t) => normMode(getSetting(data.cohort, t, 'auto.suggestGroups')) !== 'off')
    .filter((t) => {
      const gs = board.groups.filter((g) => g.trackId === t);
      return !(gs.length && gs.every((g) => g.status !== 'Suggested'));
    });
}

/**
 * Publish groups: what the button and its confirm say, or null when there is nothing to publish or the person may not.
 * Per track with groups still Suggested: how many groups, how many people are told, and whether admin v2's publishPlan
 * allows it as it stands (the track name is the one the confirm stands for; no size or clash is confirmed on the way).
 * { tracks: [{ id, name, groups, told, ok, reason }], groups, told, ok, reason }
 */
export function publishVm(data, board) {
  if (!canPublish(data.me)) return null;
  const ctx = makeCtx(data);
  const tracks = [];
  for (const t of data.cohort.tracks || []) {
    const gs = board.groups.filter((g) => g.trackId === t.id && g.status === 'Suggested');
    if (!gs.length) continue;
    const name = trackName(data.cohort, t.id);
    const plan = publishPlan(board, t.id, data.people, ctx, { typed: name, previewShown: true, actor: data.me, trackName: name });
    tracks.push({ id: t.id, name, groups: gs.length, told: gs.reduce((n, g) => n + g.memberUids.length, 0), ok: plan.ok, reason: plan.ok ? null : plan.groups.find((r) => !r.ok)?.reason || 'facilitators' });
  }
  if (!tracks.length) return null;
  const bad = tracks.find((t) => !t.ok);
  return { tracks, groups: tracks.reduce((n, t) => n + t.groups, 0), told: tracks.reduce((n, t) => n + t.told, 0), ok: !bad, reason: bad ? bad.reason : null };
}

/**
 * Everything the page shows, from the board data (admin-v2/groups.api.js load) and the board being edited.
 * ui: { open: Set of group ids showing everyone, menu: uid whose Move to is open, msg }
 */
export function groupsVm(data, board, ui = {}) {
  const ctx = makeCtx(data);
  const issues = checkBoard(board, ctx);
  const byUid = new Map(data.people.map((p) => [p.uid, p]));
  const zone = data.homeZone;
  const abbr = zoneAbbr(ctx.now, zone);
  const strip = (s) => String(s).replace(new RegExp(`\\s${abbr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '');
  const order = (data.cohort.tracks || []).map((t) => t.id);
  const editable = canEdit(data.me);
  const groups = [...board.groups].sort((a, b) => (order.indexOf(a.trackId) - order.indexOf(b.trackId)) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const cards = groups.map((g, i) => {
    const issue = issues.get(g.id);
    const start = issue.starts[0];
    const facs = g.facilitatorUids.map((u) => byUid.get(u)).filter(Boolean);
    const clash = new Map(issue.clashes.map((c) => [c.uid, c.missed]));
    const members = g.memberUids
      .map((u) => byUid.get(u))
      .filter(Boolean)
      .map((p) => ({ uid: p.uid, name: p.name, short: shortName(p.name), initials: initials(p.name), missed: clash.get(p.uid) || null }));
    // a person who needs a look is never hidden behind "n more"
    members.sort((a, b) => (b.missed ? 1 : 0) - (a.missed ? 1 : 0));
    // a published group is the normal case and says nothing (declutter review 25 Nov 2026); only a suggestion is named
    const status = g.status === 'Suggested' ? (issue.size === 'small' ? 'too small' : issue.size === 'big' ? 'too big' : 'suggested') : '';
    const fac = facs.map((p) => shortName(p.name)).join(' and ') || 'No facilitator yet';
    const count = `${members.length} ${members.length === 1 ? 'person' : 'people'}`;
    return {
      id: g.id,
      key: `gc${i}`,
      name: g.name,
      trackId: g.trackId,
      time: start ? strip(formatBlock(start, issue.minutes, zone)) : 'No class time yet',
      lead: [fac, trackShort(data.cohort, g.trackId), count, status].filter(Boolean).join(', '),
      warn: !facs.length || status.startsWith('too'),
      members,
      open: !!ui.open?.has?.(g.id),
      movable: editable && g.status === 'Suggested',
      // the phone's line under the group's name (said once): the track, who facilitates, the status
      track: trackShort(data.cohort, g.trackId),
      fac: facs.length ? `${fac} ${facs.length === 1 ? 'facilitates' : 'facilitate'}` : fac,
      status,
      count,
    };
  });
  const placed = board.groups.reduce((n, g) => n + g.memberUids.length, 0);
  const waiting = notPlaced(board, data.people).length;
  const menuP = ui.menu ? byUid.get(ui.menu) : null;
  const menuFrom = menuP ? cards.find((c) => c.members.some((m) => m.uid === menuP.uid)) : null;
  const menu =
    menuP && menuFrom?.movable && !isFacilitator(menuP)
      ? { uid: menuP.uid, name: menuP.name, from: menuFrom.id, to: cards.filter((c) => c.trackId === menuFrom.trackId && c.id !== menuFrom.id && c.movable).map((c) => ({ id: c.id, name: c.name, time: c.time, n: c.members.length })) }
      : null;
  const tracks = suggestTracks(data, board);
  // the people no group holds yet, first on the phone (mockups/m27-phone-declutter/groups.html)
  const waitingList = notPlaced(board, data.people).map((p) => ({ uid: p.uid, name: p.name, short: shortName(p.name), trackId: p.trackId, track: trackShort(data.cohort, p.trackId) }));
  const count = (s) => board.groups.filter((g) => g.status === s).length;
  return {
    cards,
    publish: publishVm(data, board),
    next: NS.nextNote('groups', { status: ui.status || '', shell: ui.shell, groups: { suggested: count('Suggested'), published: count('Published') } }),
    pubBusy: !!ui.pubBusy,
    abbr,
    sub: `${subWords(placed, waiting)}, times in ${abbr}`,
    link: { cohortId: ui.cohortId || '', mock: !!ui.mock },
    editable,
    anyMovable: cards.some((c) => c.movable),
    menu,
    waiting: waitingList,
    msg: ui.msg || '',
    suggest: tracks.length ? { tracks, label: tracks.some((t) => board.groups.some((g) => g.trackId === t)) ? 'Suggest again' : 'Suggest now' } : null,
    busy: !!ui.busy,
  };
}

/**
 * A person's own page on People (#person-<uid>), keeping the cohort and the sample (audit 25 Nov: every name opens the person).
 * link: { cohortId, mock }
 */
export function personHref(uid, link = {}) {
  const q = new URLSearchParams();
  if (link.cohortId) q.set('cohort', String(link.cohortId));
  if (link.mock) q.set('mock', '1');
  const s = q.toString();
  return `/admin-v3/people${s ? `?${s}` : ''}#person-${encodeURIComponent(String(uid))}`;
}
/** Classes, keeping the sample: the right-click "Open the class" of a group. */
export function classesHref(link = {}) {
  return `/admin-v3/sessions${link.mock ? '?mock=1' : ''}`;
}

// a name: a link to the person (click opens them; right-click Open, Copy link, and Move when the group takes changes)
function person(m, c, vm) {
  const words = `${m.short}${m.missed ? `, ${missWords(m.missed)}` : ''}`;
  // a face, never initials (owner, 24 Nov 2026)
  const body = `${faceHtml({ uid: m.uid }, { size: 24 })}<span>${esc(words)}</span>`;
  const cls = `ax-m${m.missed ? ' flag' : ''}`;
  const href = esc(personHref(m.uid, vm.link));
  const label = esc(`${m.name}${m.missed ? `, ${missWords(m.missed)}` : ''}`);
  if (!c.movable) return `<li><a class="${cls}" href="${href}" data-person="${esc(m.uid)}" data-ctx="member" aria-label="${label}">${body}</a></li>`;
  const on = vm.menu?.uid === m.uid;
  return `<li><a class="${cls}" href="${href}" data-person="${esc(m.uid)}" data-uid="${esc(m.uid)}" data-ctx="member" draggable="true" aria-expanded="${on}" aria-label="${label}">${body}</a></li>`;
}

function menuHtml(vm) {
  const m = vm.menu;
  const items = m.to.length
    ? m.to.map((g) => `<button type="button" class="ax-mv" data-to="${esc(g.id)}"><b>${esc(g.name)}</b><span>${esc(`${g.time}, ${g.n} people`)}</span></button>`).join('')
    : '<p class="ax-mv-none">No other group of this track takes changes.</p>';
  return `<div class="ax-gc-menu" role="group" aria-label="${esc(`Move ${m.name} to`)}"><p>${esc(`Move ${shortName(m.name)} to`)}</p>${items}<button type="button" class="ax-mv quiet" data-menu-close>Cancel</button></div>`;
}

function card(c, vm) {
  const shown = c.members; // everyone is shown (owner, 24 Nov): no "n more" fold
  const more = '';
  const menu = vm.menu && vm.menu.from === c.id ? menuHtml(vm) : '';
  // the group's name opens its side peek (the button covers the whole header); right-click on the card has its actions
  return `<section class="ax-group ax-gcard${c.movable ? ' drop' : ''}" data-group="${esc(c.id)}" data-ctx="group" aria-labelledby="${esc(c.key)}"><header><h2 id="${esc(c.key)}"><button type="button" class="ax-gc-open" data-row="${esc(c.id)}" data-ctx="group" aria-haspopup="dialog">${esc(c.name)}</button></h2><span>${esc(c.time)}</span></header><p class="ax-gc-lead${c.warn ? ' warn' : ''}">${esc(c.lead)}</p><ul class="ax-gc-m">${shown.map((m) => person(m, c, vm)).join('')}${more}</ul>${menu}</section>`;
}

/** The side peek of one group: its name, class time, the one line, then everyone (each opens the person). */
export function peekHtml(vm, id) {
  need();
  const c = vm.cards.find((x) => x.id === id);
  if (!c) return '<div class="ax-gpk"><p class="ax-gpk-q">This group is gone.</p></div>';
  const rows = c.members
    .map((m) => `<li><a class="ax-m${m.missed ? ' flag' : ''}" href="${esc(personHref(m.uid, vm.link))}" data-person="${esc(m.uid)}" data-ctx="member">${faceHtml({ uid: m.uid }, { size: 24 })}<span>${esc(`${m.name}${m.missed ? `, ${missWords(m.missed)}` : ''}`)}</span></a></li>`)
    .join('');
  return `<div class="ax-gpk"><h2 id="ax-gpk-h" tabindex="-1">${esc(c.name)}</h2><p class="ax-gpk-q">${esc(`${c.time}, ${vm.abbr}`)}</p><p class="ax-gpk-q${c.warn ? ' warn' : ''}">${esc(c.lead)}</p><h4>People</h4><ul class="ax-gc-m">${rows}</ul><a class="p-button ax-gpk-go" href="${esc(classesHref(vm.link))}">Open the class</a></div>`;
}

/** The whole page (inside the frame's main area). */
export function renderGroups(vm) {
  need();
  const h1 = `<h1 class="vh" id="ax-gp-h" tabindex="-1">Groups</h1>${NS.nextHtml(vm.next)}`;
  const say = `<p class="ax-gp-say" role="status">${esc(vm.msg)}</p>`;
  if (!vm.cards.length) return `<div class="ax-gp">${h1}<p class="ax-group ax-empty">No groups yet. They are suggested after the confirm deadline.</p>${say}</div>`;
  // the one help line, only while names can move; the zone is said once, in the line beside the title (audit 25 Nov)
  // a phone has no drag and no right click: there a long press on the name opens the same menu (groups.css shows one line)
  const how = vm.anyMovable ? `<p class="ax-gp-foot"><span class="ax-gp-desk">Drag a person to another group, or right-click their name and choose Move to.</span><span class="ax-gp-phone">Press and hold a name, then choose Move to.</span></p>` : '';
  return `<div class="ax-gp">${h1}${phoneHtml(vm)}<div class="ax-cards">${vm.cards.map((c) => card(c, vm)).join('')}</div>${say}${how}</div>`;
}

// ---------- the phone (under 760 px, mockups/m27-phone-declutter/groups.html, approved 25 Nov 2026) ----------
// Groups as faces: the large title and the line beside it, the people waiting first (crimson, Place at the end), then a
// wall of faces per group, four to a row, 56 px faces in 44 px or larger targets. The group's line says the time, the
// track and who facilitates once. A tap on a face opens the Move to sheet (phoneSheetHtml). groups.css shows this only
// on a phone; the cards stay the desktop's. No data-uid or data-group here: those are the desktop's hooks.
const TRACK_TINT = { Technical: 'w', Governance: 't' };
export function phoneHtml(vm) {
  need();
  const wait = vm.waiting?.length
    ? `<p class="ax-gp-psh ax-gp-pwait"><span>Waiting<b>${vm.waiting.length}</b></span></p><ul class="ax-gp-pls">${vm.waiting.map((w) => `<li><button type="button" class="ax-gp-pr" data-pface="${esc(w.uid)}">${faceHtml({ uid: w.uid }, { size: 40 })}<span class="ax-gp-ptx"><b>${esc(w.name)}</b><span>${esc(`${w.track}, not in a group yet`)}</span></span><span class="ax-gp-pe">Place</span></button></li>`).join('')}</ul>`
    : '';
  const walls = vm.cards
    .map((c) => {
      const line = [c.time, c.track, c.fac, c.status].filter(Boolean).join(', ');
      const faces = c.members.map((m) => `<button type="button" class="ax-gp-pf${m.missed ? ' flag' : ''}" data-pface="${esc(m.uid)}" aria-label="${esc(`${m.name}${m.missed ? `, ${missWords(m.missed)}` : ''}`)}">${faceHtml({ uid: m.uid }, { size: 56 })}<span aria-hidden="true">${esc(m.short)}</span></button>`).join('');
      return `<section class="ax-gp-pg" aria-label="${esc(c.name)}"><p class="ax-gp-psh"><span><i class="ax-gp-td ${TRACK_TINT[c.track] || ''}" aria-hidden="true"></i>${esc(c.name)}</span><span>${esc(c.count)}</span></p><p class="ax-gp-pq${c.warn ? ' warn' : ''}">${esc(line)}</p>${faces ? `<div class="ax-gp-fw">${faces}</div>` : '<p class="ax-gp-pq">Nobody in this group yet.</p>'}</section>`;
    })
    .join('');
  return `<div class="ax-gp-ph"><h1 class="ax-gp-plt">Groups</h1><p class="ax-gp-sub">${esc(vm.sub)}</p>${wait}${walls}</div>`;
}

/**
 * The Move to sheet for one person on the phone: who and where they are, the groups of their track that take changes
 * (each with its time and size), and their page. A published group says where changes are made instead.
 * { title, html } or null when the person is not on the page.
 */
export function phoneSheetHtml(vm, uid) {
  need();
  const from = vm.cards.find((c) => c.members.some((m) => m.uid === uid));
  const m = from ? from.members.find((x) => x.uid === uid) : vm.waiting?.find((w) => w.uid === uid);
  if (!m) return null;
  const trackId = from ? from.trackId : m.trackId;
  const to = vm.cards.filter((c) => c.trackId === trackId && c !== from && c.movable && (!from || from.movable));
  const where = from ? `Now in ${from.name}${m.missed ? `, ${missWords(m.missed)}` : ''}` : 'Not in a group yet';
  const rows = to.length
    ? `<ul class="ax-gp-sls">${to.map((c) => `<li><button type="button" class="ax-gp-sr" data-pto="${esc(c.id)}" data-pwho="${esc(uid)}"><b>${esc(c.name)}</b><span>${esc(`${c.time}, ${c.count}`)}</span></button></li>`).join('')}</ul>`
    : `<p class="ax-gp-snote">${esc(from && !from.movable ? 'These groups are published. Changes now are switches and placements, on the People page.' : 'No other group of this track takes changes.')}</p>`;
  const page = `<ul class="ax-gp-sls"><li><a class="ax-gp-sr ax-gp-sgo" href="${esc(personHref(uid, vm.link))}"><b>${esc(`Open ${m.short}'s page`)}</b></a></li></ul>`;
  return {
    title: `${from ? 'Move' : 'Place'} ${m.short}`,
    html: `<div class="ax-gp-who">${faceHtml({ uid }, { size: 48 })}<div><b>${esc(m.name)}</b><span>${esc(where)}</span></div></div>${to.length ? '<p class="ax-gp-ssh">Move to</p>' : ''}${rows}${page}`,
  };
}

/** The toolbar's button: Suggest again (or Suggest now), as a glass capsule. */
export function barHtml(vm) {
  need();
  const suggest = vm.suggest ? `<div class="p-toolbar-group ax-gp-tools"><button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-suggest${vm.busy || vm.pubBusy ? ' disabled' : ''}>${esc(vm.busy ? 'Suggesting' : vm.suggest.label)}</button></div>` : '';
  // the one crimson button: only while some groups are still Suggested and the person may publish
  const publish = vm.publish ? `<button type="button" class="p-button p-button-primary nx-main" data-publish aria-haspopup="dialog"${vm.pubBusy || vm.busy ? ' disabled' : ''}>${esc(vm.pubBusy ? 'Publishing' : 'Publish groups')}</button>` : '';
  return suggest + publish;
}

/**
 * The confirm for Publish groups (inside the shared sheet): how many people are told, then Tell. When a guard blocks the
 * publish it says why in plain words and has no Tell button.
 */
export function publishSheetHtml(p) {
  need();
  if (!p) return '';
  const w = NS.publishWords({ groups: p.groups, told: p.told });
  if (!p.ok) return `<h2 id="ax-sh-h" tabindex="-1">${esc(w.title)}</h2><p class="ax-sh-sub">${esc(NS.publishWhy(p.reason))}</p><div class="ax-sh-b"><button type="button" class="p-button p-button-primary" data-close data-autofocus>Close</button></div>`;
  return `<h2 id="ax-sh-h" tabindex="-1">${esc(w.title)}</h2><p class="ax-sh-sub">${esc(w.body)}</p><p class="ax-sh-note">${esc(w.quiet)}</p><div class="ax-sh-b"><button type="button" class="p-button" data-close data-autofocus>Cancel</button><button type="button" class="p-button p-button-primary" data-publish-go>${esc(w.ok)}</button></div>`;
}

/** After each draw: the line beside the title (the frame's #ax-sub) and the button, before the frame's search. */
export function afterDraw(vm, root) {
  const doc = root?.ownerDocument;
  const sub = doc?.getElementById('ax-sub');
  if (sub) {
    sub.textContent = vm.sub;
    sub.title = vm.sub; // the whole line when a narrow window cuts it
  }
  const tools = doc?.getElementById('v2-topr');
  if (!tools) return;
  let slot = doc.getElementById('ax-gp-bar');
  if (!slot) {
    slot = doc.createElement('div');
    slot.id = 'ax-gp-bar';
    slot.className = 'ax-gp-bar';
    tools.before(slot);
  }
  const had = slot.contains(doc.activeElement);
  slot.innerHTML = barHtml(vm);
  if (had) slot.querySelector('button')?.focus();
}

export function renderLoading() {
  return '<div class="ax-gp" aria-busy="true"><h1 class="vh">Groups</h1><p class="ax-group ax-empty" role="status">Loading the groups</p></div>';
}

export function renderMessage(text, retry = true) {
  need();
  return `<div class="ax-gp"><h1 class="vh" tabindex="-1">Groups</h1><div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p>${retry ? '<button type="button" class="p-button ax-gp-btn" data-retry>Try again</button>' : ''}</div></div>`;
}
