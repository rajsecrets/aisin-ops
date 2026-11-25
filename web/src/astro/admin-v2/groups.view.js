// Times and groups (admin v2, T18, calm pass): the Preact screen. Approved: mockups/cohort-admin/apple-pass-2
// (DESIGN-LAWS.md, DECLUTTER.md "Times and groups"). The rules live in groups.model.js; this file only draws and calls the API.
//
//   h1 Times and groups + one line                                                        [More: Show in, Suggest again]
//   [Everyone] [Technical] [Governance] [Facilitators]                                    [Groups] [Times]
//   Groups   Suggested groups . Track: one row per group (time, facilitators, people; one status word), the Not placed
//            row with its count; a row opens to show its people. Publish groups is the one filled button.
//   Times    Best times first (rows), then the heat map (7 days x 48 half hours, night shaded), the clock notes
//
// Every person and facilitator chip can be dragged to another group of the same track (drop on its row); a click on a
// chip opens a "Move to" menu, so nothing needs dragging (WCAG 2.2, 2.5.7). Clashes show on the chip and in the row.
// Publish opens a preview with the exceptions to confirm and the typed track name (LOGIC 2.6), then a 10 second Undo.

import { getSetting } from '../../../../shared/settings.js';
import { formatDateTime, zoneAbbr } from '../../../../shared/time.js';
import {
  REASON_WORDS,
  best,
  canEdit as mayEdit,
  canPublish as mayPublish,
  checkBoard,
  closestGroup,
  dstNotes,
  formatBlock,
  groupChanges,
  heat as heatOf,
  heatLevel,
  initials,
  isFacilitator,
  isNight,
  isParticipant,
  lengthWords,
  makeCtx,
  moveMember,
  normMode,
  notPlaced,
  numbersFor,
  publishPlan,
  removeFacilitator,
  sessionStarts,
  shortName,
  slotsCovered,
} from './groups.model.js';
import { iconProps } from '../../static/vendor/lucide.js';

// Preact comes in from the entry (T01's /vendor/preact-htm.js), so this file has no bare imports and Astro can bundle it
let html;
let useEffect;
let useMemo;
let useRef;
let useState;
export function bindUi(ui) {
  ({ html, useEffect, useMemo, useRef, useState } = ui);
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const pad = (n) => String(n).padStart(2, '0');

const ERRORS = {
  'other-track': 'Groups keep one track. Move people only between groups of their own track.',
  published: 'These groups are published. Changes now are switches and placements, on the People page.',
  full: 'That group is full.',
  'two-facilitators': 'A group has at most two facilitators.',
  'unknown-group': 'That group is gone. The page has the latest groups now.',
  'unknown-person': 'That person is no longer on the board.',
  'not-on-board': 'That person is not on the board.',
};

const REASONS = {
  'not-permitted': 'Publishing needs the Groups and times and Approve Ask me first powers. Ask an admin.',
  'before-deadline': 'Publishing opens after the confirm deadline.',
  facilitators: 'Each group needs one or two facilitators, with no two of their groups at the same time.',
  size: 'Confirm the group sizes below.',
  clashes: 'Confirm the clashes below.',
  preview: 'Check the preview.',
  'track-name': 'Type the track name to publish.',
};

function trackName(cohort, id) {
  return (cohort.tracks || []).find((t) => t.id === id)?.name || id;
}

// "Technical", "Governance": the track's short name if it has one, else its name without a leading "AI"
function trackShort(cohort, id) {
  const t = (cohort.tracks || []).find((x) => x.id === id);
  if (t?.short) return t.short;
  return trackName(cohort, id).replace(/^AI /, '').split(' ')[0];
}

const Ic = ({ name, size = 16, cls = '' }) => html`<svg ...${iconProps(name, { size, cls })}></svg>`;

// ---------- the heat map ----------

function Heat({ heat, picks, cohort, zone, now, label }) {
  const [hover, setHover] = useState(-1);
  const abbr = zoneAbbr(now, zone);
  const qs = getSetting(cohort, null, 'email.quietStart');
  const qe = getSetting(cohort, null, 'email.quietEnd');
  const cells = [];
  cells.push(html`<div></div>`);
  for (const d of DAYS) cells.push(html`<div class="gh-d">${d}</div>`);
  for (let r = 0; r < 48; r++) {
    cells.push(html`<div class="gh-h">${r % 4 === 0 ? `${pad(r / 2)}:00` : ''}</div>`);
    for (let d = 0; d < 7; d++) {
      const i = d * 48 + r;
      const cls = `gh-b l${heatLevel(heat.counts[i], heat.max)}${isNight(i, cohort) ? ' nt' : ''}${picks.has(i) ? ' pick' : ''}${hover === i ? ' on' : ''}`;
      cells.push(html`<div class=${cls} data-i=${i}></div>`);
    }
  }
  const sayId = `gh-say-${String(label).replace(/[^A-Za-z0-9]+/g, '-')}`;
  const [keys, setKeys] = useState(false); // the live region speaks for keyboard moves only, not every mouse move
  const over = (e) => {
    const i = Number(e.target?.dataset?.i);
    setKeys(false);
    setHover(Number.isInteger(i) ? i : -1);
  };
  // keyboard (A11Y F-06): the map is one stop; arrows move by a half hour (up, down) or a day (left, right)
  const key = (e) => {
    const at = hover >= 0 ? hover : 18 * 1; // Monday 09:00 to start
    const d = Math.floor(at / 48), r = at % 48;
    let n = -1;
    if (e.key === 'ArrowUp') n = d * 48 + Math.max(0, r - 1);
    else if (e.key === 'ArrowDown') n = d * 48 + Math.min(47, r + 1);
    else if (e.key === 'ArrowLeft') n = Math.max(0, d - 1) * 48 + r;
    else if (e.key === 'ArrowRight') n = Math.min(6, d + 1) * 48 + r;
    else if (e.key === 'Home') n = d * 48;
    else if (e.key === 'End') n = d * 48 + 47;
    else return;
    e.preventDefault();
    setKeys(true);
    setHover(n);
  };
  const focusIn = () => {
    setKeys(true);
    if (hover < 0) setHover(18);
  };
  const say =
    hover >= 0
      ? `${DAYS[Math.floor(hover / 48)]} ${pad(Math.floor((hover % 48) / 2))}:${(hover % 2) * 30 === 0 ? '00' : '30'} ${abbr}: ${heat.counts[hover]} of ${heat.total} free every week`
      : `${label}: ${heat.total} people. Point at a half hour to see how many are free.`;
  return html`<div class="gh-card">
    <div class="gh" tabIndex="0" role="group" aria-roledescription="heat map" aria-label=${`${label}: free people per half hour. Arrow keys move.`} aria-describedby=${sayId} onKeyDown=${key} onFocus=${focusIn} onMouseOver=${over} onMouseLeave=${() => setHover(-1)}><div class="gh-cells" aria-hidden="true" style="display: contents">${cells}</div></div>
    <div class="gh-scale" aria-hidden="true">Fewer free <i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> More <i class="nt"></i> Night, ${qs} to ${qe} ${abbr}</div>
    <p class="gh-say" aria-hidden="true">${say}</p>
    <p class="vh" id=${sayId} aria-live="polite">${keys && hover >= 0 ? say : ''}</p>
  </div>`;
}

function BestTimes({ list, minutes, zone }) {
  if (!list?.length) return html`<section class="cm-sec"><p class="cm-label">Best times</p><p class="cm-empty">No best times yet. They come with the suggestion.</p></section>`;
  return html`<section class="cm-sec">
    <p class="cm-label">Best times · a full ${lengthWords(minutes)} block free</p>
    <ol class="cm-group ga-best">
      ${list.map(
        (b, i) => html`<li class="cm-row">
          <span class="ga-rk" aria-hidden="true">${i + 1}</span>
          <span class="cm-rb"><span class="cm-tx">
            <span class="cm-tt">${formatBlock(b.startAt, minutes, zone)}</span>
            <span class="cm-ts">${i === 0 ? `${b.participants} of ${b.participantTotal} participants · ${b.facilitators} of ${b.facilitatorTotal} facilitators` : `${b.participants} of ${b.participantTotal} · ${b.facilitators} of ${b.facilitatorTotal}`}</span>
          </span><span class="ga-bar" aria-hidden="true"><i style=${`width:${Math.round((100 * b.participants) / Math.max(1, b.participantTotal))}%`}></i></span></span>
        </li>`,
      )}
    </ol>
    <p class="cm-foot">Ranked by how many can come, then by a facilitator being free. Start times on the half hour. Session length is in Settings.</p>
  </section>`;
}

// ---------- chips and the move menu ----------

function Chip({ p, kind, clash, editable, onOpen, zone, now, open }) {
  const tz = p.tz ? zoneAbbr(now, p.tz) : '';
  const title = `${p.name}${tz ? `, ${tz}` : ''}${clash ? `. Not free for session ${clash.missed.join(', ')}` : ''}`;
  const drag = (e) => {
    e.dataTransfer.setData('text/plain', p.uid);
    e.dataTransfer.effectAllowed = 'move';
  };
  const cls = `ga-chip ${kind}${clash ? ' clash' : ''}`;
  const body =
    kind === 'fac'
      ? html`<span class="av">${initials(p.name)}</span><span class="nm">${shortName(p.name)}</span>`
      : html`<span class="av">${initials(p.name)}</span>`;
  if (!editable) return html`<span class=${cls} title=${title}>${body}<span class="sr">${title}</span></span>`;
  return html`<button type="button" class=${cls} title=${title} aria-label=${`${title}. Move`} aria-expanded=${open ? 'true' : 'false'} draggable="true" onDragStart=${drag} onClick=${() => onOpen(p.uid)}>${body}${clash ? html`<span class="mk" aria-hidden="true">!</span>` : ''}</button>`;
}

function MoveMenu({ p, groups, here, isFac, onMove, onRemove, onClose, zone, ctx }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
  }, []);
  const key = (e) => {
    if (e.key === 'Escape') onClose();
  };
  const others = groups.filter((g) => g.trackId === p.trackId && g.status === 'Suggested' && g.id !== here);
  return html`<div class="ga-menu" role="group" aria-label=${`Move ${p.name}`} ref=${ref} onKeyDown=${key}>
    <p class="cm-small">${isFac ? `${p.name} can lead up to ${p.maxGroups || 1}` : `Move ${p.name} to`}</p>
    ${others.map((g) => {
      const num = numbersFor(ctx.cohort, g.trackId);
      const s = sessionStarts(g.schedule, ctx, g.trackId)[0];
      return html`<button type="button" class="cm-mi" onClick=${() => onMove(p.uid, g.id)}><span class="cm-tx"><span class="cm-tt">${isFac ? 'Also lead ' : ''}${g.name}</span><span class="cm-ts">${s ? formatBlock(s, num.sessionMinutes, zone) : ''} · ${g.memberUids.length}</span></span></button>`;
    })}
    ${isFac
      ? html`<button type="button" class="cm-mi" onClick=${() => onRemove(p.uid, here)}>Take off this group</button>`
      : here
        ? html`<button type="button" class="cm-mi" onClick=${() => onMove(p.uid, null)}>Not placed</button>`
        : ''}
    <button type="button" class="cm-mi ga-quiet" onClick=${onClose}>Cancel</button>
  </div>`;
}

// a dropped person: the row of a group (or Not placed) takes them, when the screen may edit
function dropZone(editable, over, setOver, take) {
  if (!editable) return {};
  return {
    onDragOver: (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!over) setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e) => {
      e.preventDefault();
      setOver(false);
      const uid = e.dataTransfer.getData('text/plain');
      if (uid) take(uid);
    },
  };
}

// ---------- one group: a row that opens to show its people ----------

function GroupRow({ g, issue, byUid, ctx, zone, editable, menu, setMenu, onMove, onRemove, groups, names, twice = [], open, onToggle }) {
  const [over, setOver] = useState(false);
  const num = issue.numbers;
  const start = issue.starts[0];
  const clashOf = new Map(issue.clashes.map((c) => [c.uid, c]));
  const facs = g.facilitatorUids.map((u) => byUid.get(u)).filter(Boolean);
  const members = g.memberUids.map((u) => byUid.get(u)).filter(Boolean);
  const notes = [];
  if (issue.size === 'small') notes.push(`${members.length} people: fewer than ${num.groupMin}`);
  if (issue.size === 'big') notes.push(`${members.length} people: more than ${num.groupMax}`);
  if (issue.facilitators === 'none') notes.push('No facilitator yet');
  if (issue.facilitators === 'many') notes.push(`More than ${num.facilitatorsPerGroup} facilitators`);
  for (const o of issue.overlaps) notes.push(`${shortName(byUid.get(o.uid)?.name)} also leads ${names.get(o.groupId)} at the same time`);
  for (const u of [...new Set(issue.overMax)]) notes.push(`${shortName(byUid.get(u)?.name)} is on more groups than they can take`);
  for (const c of issue.clashes) notes.push(`${shortName(byUid.get(c.uid)?.name)} is not free for session ${c.missed.join(', ')}`);
  // one status word (law 10): the first thing that needs a look, else none
  const word = issue.facilitators === 'none' ? 'No facilitator' : issue.size === 'small' ? 'Too small' : issue.size === 'big' ? 'Too big' : notes.length ? 'Clash' : g.status !== 'Suggested' ? 'Published' : '';
  const tone = word === 'Published' ? 'ok' : 'warn';
  const who = facs.map((p) => shortName(p.name)).join(' and ') || 'No facilitator';
  const detail = `${start ? formatBlock(start, num.sessionMinutes, zone) : 'No time yet'} · ${who} · ${members.length} people`;
  const menuP = menu && (g.memberUids.includes(menu) || g.facilitatorUids.includes(menu)) ? byUid.get(menu) : null;
  const bodyId = `ga-b-${g.id}`;
  return html`<li class=${`ga-grp${over ? ' over' : ''}${open ? ' open' : ''}${g.status !== 'Suggested' ? ' done' : ''}`} aria-label=${g.name} ...${dropZone(editable, over, setOver, (uid) => onMove(uid, g.id))}>
    <button type="button" class="cm-row" aria-expanded=${open ? 'true' : 'false'} aria-controls=${bodyId} onClick=${onToggle}>
      <span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${g.name}</span><span class="cm-ts">${detail}</span></span>${word ? html`<span class=${`cm-word ${tone}`}>${word}</span>` : ''}<${Ic} name="chevron-right" cls="cm-chev ga-chev" /></span>
    </button>
    <div class="ga-body" id=${bodyId} hidden=${!open}>
      <div class="ga-fac">
        ${facs.length
          ? facs.map((p) => html`<${Chip} p=${p} kind="fac" clash=${clashOf.get(p.uid)} editable=${editable} onOpen=${setMenu} open=${menu === p.uid} zone=${zone} now=${ctx.now} />`)
          : html`<span class="cm-word warn">No facilitator yet</span>`}
      </div>
      <div class="ga-mem">
        ${members.map((p) => html`<${Chip} p=${p} kind="mem" clash=${clashOf.get(p.uid)} editable=${editable} onOpen=${setMenu} open=${menu === p.uid} zone=${zone} now=${ctx.now} />`)}
      </div>
      ${menuP && editable ? html`<${MoveMenu} p=${menuP} groups=${groups} here=${g.id} isFac=${isFacilitator(menuP)} onMove=${onMove} onRemove=${onRemove} onClose=${() => setMenu(null)} zone=${zone} ctx=${ctx} />` : ''}
      ${notes.length ? html`<ul class="ga-notes">${notes.map((n) => html`<li>${n}</li>`)}</ul>` : ''}
      ${g.status === 'Suggested' && facs.some((p) => twice.includes(shortName(p.name))) ? html`<p class="cm-small ga-how">${facs.filter((p) => twice.includes(shortName(p.name))).map((p) => shortName(p.name)).join(' and ')} also ${facs.filter((p) => twice.includes(shortName(p.name))).length > 1 ? 'lead' : 'leads'} another group; the system keeps their times apart.</p>` : ''}
      ${editable ? html`<p class="cm-small ga-how">Drag a person onto another group, or tap them for a menu.</p>` : ''}
    </div>
  </li>`;
}

// ---------- Not placed: one row with its count, opening to the people and what to do ----------

function NotPlacedRow({ list, board, ctx, zone, minutes, editable, onMove, menu, setMenu, act, names, byUid, open, onToggle, trackId }) {
  const [sel, setSel] = useState(null);
  const [ask, setAsk] = useState(null);
  const [over, setOver] = useState(false);
  const chosen = list.find((p) => p.uid === sel) || list[0];
  const close = chosen ? closestGroup(chosen, board, ctx) : null;
  const ACTS = {
    closest: { label: 'Add to the closest group', sub: 'they confirm the time', confirm: (p) => `Add ${p.name} to ${names.get(close?.groupId) || 'the closest group'} and email them to confirm the time?` },
    moreHours: { label: 'Ask for more hours', confirm: (p) => `Email ${p.name} to mark more free hours?` },
    nextCohort: { label: 'Offer the next cohort', confirm: (p) => `Email ${p.name} an offer of a place in the next cohort?` },
  };
  const menuP = menu && list.some((p) => p.uid === menu) ? byUid.get(menu) : null;
  const bodyId = `ga-np-${trackId}`;
  return html`<li class=${`ga-grp ga-np${over ? ' over' : ''}${open ? ' open' : ''}`} aria-label="Not placed" ...${dropZone(editable, over, setOver, (uid) => onMove(uid, null))}>
    <button type="button" class="cm-row" aria-expanded=${open ? 'true' : 'false'} aria-controls=${bodyId} onClick=${onToggle} disabled=${!list.length}>
      <span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Not placed</span><span class="cm-ts">${list.length ? `No ${lengthWords(minutes)} block fits a group` : 'Everyone has a group'}</span></span><span class="cm-val">${list.length}</span>${list.length ? html`<${Ic} name="chevron-right" cls="cm-chev ga-chev" />` : ''}</span>
    </button>
    <div class="ga-body" id=${bodyId} hidden=${!open || !list.length}>
      <ul class="ga-pps">
        ${list.map((p) => {
          const c = closestGroup(p, board, ctx);
          return html`<li class="ga-pp">
            <button type="button" class="ga-ppb" aria-pressed=${chosen?.uid === p.uid ? 'true' : 'false'} onClick=${() => {
              setSel(p.uid);
              setAsk(null);
            }}>
              <span class="av" aria-hidden="true">${initials(p.name)}</span>
              <span class="cm-tx"><span class="cm-tt">${shortName(p.name)} <span class="tz">${zoneAbbr(ctx.now, p.tz)}</span></span><span class="cm-ts">${c.groupId ? `${c.fits ? 'Fits' : 'Closest'}: ${names.get(c.groupId)?.replace(/^Group /, '')}` : 'No group with a seat'}${REASON_WORDS[c.reason] ? `. ${REASON_WORDS[c.reason]}` : ''}</span></span>
            </button>
            ${editable ? html`<button type="button" class="cm-btn plain ga-mv" aria-label=${`Move ${p.name}`} draggable="true" onDragStart=${(e) => e.dataTransfer.setData('text/plain', p.uid)} onClick=${() => setMenu(p.uid)}>Move</button>` : ''}
          </li>`;
        })}
      </ul>
      ${menuP && editable ? html`<${MoveMenu} p=${menuP} groups=${board.groups} here=${null} isFac=${false} onMove=${onMove} onClose=${() => setMenu(null)} zone=${zone} ctx=${ctx} />` : ''}
      ${chosen && editable
        ? html`<div class="ga-npo" role="group" aria-label=${`For ${chosen.name}`}>
            <p class="cm-small">For ${shortName(chosen.name)}</p>
            ${Object.entries(ACTS).map(
              ([k, a]) => html`<button type="button" class=${`cm-mi${ask === k ? ' on' : ''}`} aria-pressed=${ask === k ? 'true' : 'false'} disabled=${k === 'closest' && !close?.groupId} onClick=${() => setAsk(k)}><span class="cm-tx"><span class="cm-tt">${a.label}</span>${a.sub ? html`<span class="cm-ts">${a.sub}</span>` : ''}</span></button>`,
            )}
            ${ask
              ? html`<div class="ga-ask" role="alert">
                  <p>${ACTS[ask].confirm(chosen)}</p>
                  <button type="button" class="cm-btn gray" onClick=${() => {
                    act(chosen.uid, ask, ask === 'closest' ? close?.groupId : undefined);
                    setAsk(null);
                  }}>Send</button>
                  <button type="button" class="cm-btn plain" onClick=${() => setAsk(null)}>Cancel</button>
                </div>`
              : ''}
          </div>`
        : ''}
    </div>
  </li>`;
}

// ---------- publish ----------

function PublishDialog({ trackId, board, people, ctx, actor, zone, byUid, names, mode, testMode, onClose, onPublish }) {
  const ref = useRef(null);
  const [typed, setTyped] = useState('');
  const [sizes, setSizes] = useState(false);
  const [clashes, setClashes] = useState(false);
  const [busy, setBusy] = useState(false);
  const tname = trackName(ctx.cohort, trackId);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal?.();
    return () => d?.open && d.close();
  }, []);
  const plan = publishPlan(board, trackId, people, ctx, { typed, sizesConfirmed: sizes, clashesConfirmed: clashes, previewShown: true, actor, trackName: tname });
  const issues = checkBoard(board, ctx);
  const groups = board.groups.filter((g) => g.trackId === trackId && g.status === 'Suggested');
  const firstBad = plan.groups.find((r) => !r.ok);
  const choice = normMode(getSetting(ctx.cohort, trackId, 'auto.notPlacedChoice')) !== 'off';
  const go = async () => {
    setBusy(true);
    try {
      await onPublish({ trackId, typedTrackName: typed.trim(), sizesConfirmed: sizes, clashesConfirmed: clashes });
    } finally {
      setBusy(false);
    }
  };
  return html`<dialog class="cm-sheet ga-dlg" ref=${ref} aria-labelledby="ga-dlg-h" onCancel=${(e) => {
    e.preventDefault();
    onClose();
  }}>
    <div class="cm-grab" aria-hidden="true"></div>
    <div class="cm-sheet-bar"><button type="button" class="cm-circ sm" aria-label="Close" onClick=${onClose}><${Ic} name="x" /></button></div>
    <h2 id="ga-dlg-h">Publish ${tname} groups</h2>
    <p class="cm-lead">${groups.length} groups. Times in ${zoneAbbr(ctx.now, zone)}; each person sees their own zone.</p>
    <ul class="cm-group ga-prev">
      ${groups.map((g) => {
        const i = issues.get(g.id);
        return html`<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${g.name}</span><span class="cm-ts">${i.starts[0] ? formatBlock(i.starts[0], i.minutes, zone) : 'No time'} · ${g.facilitatorUids.map((u) => shortName(byUid.get(u)?.name)).join(' with ') || 'No facilitator'} · ${g.memberUids.length} people</span></span></span></li>`;
      })}
    </ul>
    <p class="cm-small ga-what">On publish, Google Calendar sends every invite with its Meet link, facilitators are added as co-hosts, and the Slack channels and session docs are made.${plan.notPlaced.length ? (choice ? ` ${plan.notPlaced.length} not placed get an email to choose a group of their own track.` : ` ${plan.notPlaced.length} not placed stay on this page (the choice email is Off).`) : ''}</p>
    ${plan.facilitatorIssues.length ? html`<p class="ga-err">${REASONS.facilitators} Check ${plan.facilitatorIssues.map((id) => names.get(id)).join(', ')}.</p>` : ''}
    ${plan.sizeExceptions.length
      ? html`<label class="ga-tick"><input type="checkbox" checked=${sizes} onChange=${(e) => setSizes(e.currentTarget.checked)} /> Publish ${plan.sizeExceptions.map((id) => `${names.get(id)} with ${board.groups.find((g) => g.id === id).memberUids.length}`).join(', ')} people anyway</label>`
      : ''}
    ${plan.clashGroups.length
      ? html`<label class="ga-tick"><input type="checkbox" checked=${clashes} onChange=${(e) => setClashes(e.currentTarget.checked)} /> Publish with ${plan.clashGroups.reduce((n, id) => n + issues.get(id).clashes.length, 0)} people not free for every session (${plan.clashGroups.map((id) => names.get(id)).join(', ')})</label>`
      : ''}
    <label class="cm-field ga-type"><span>Type <b>${tname}</b> to publish</span><input type="text" autocomplete="off" spellcheck="false" value=${typed} onInput=${(e) => setTyped(e.currentTarget.value)} /></label>
    <p class="cm-small ga-mode">${mode === 'automatic' ? 'Automatic' : mode === 'off' ? 'Off' : 'Ask me first'}: ${mode === 'automatic' && ctx.publishAt ? `these would publish by themselves on ${formatDateTime(ctx.publishAt, zone)}.` : 'nothing goes out until you publish.'}${testMode ? ' Test mode: emails go to the team only.' : ''}</p>
    ${firstBad && !plan.facilitatorIssues.length ? html`<p class="cm-small ga-hint" aria-live="polite">${REASONS[firstBad.reason]}</p>` : ''}
    <div class="cm-stack">
      <button type="button" class="cm-btn fill" disabled=${!plan.ok || busy} onClick=${go}>${busy ? 'Publishing' : 'Publish groups'}</button>
      <button type="button" class="cm-btn plain" onClick=${onClose}>Cancel</button>
    </div>
  </dialog>`;
}

function Toast({ toast, onUndo, onDone }) {
  const [left, setLeft] = useState(toast.seconds);
  useEffect(() => {
    if (left <= 0) {
      onDone();
      return undefined;
    }
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return html`<div class="cm-undo ga-toast" role="status"><span>${toast.message}</span><button type="button" class="cm-btn plain" onClick=${onUndo}>Undo <span class="n">${left}</span></button></div>`;
}

// ---------- the page ----------

export function App({ api, initial, cohortId, start = {}, showUndo }) {
  const [data, setData] = useState(initial);
  const [board, setBoard] = useState({ groups: initial.groups });
  const tracks = initial.cohort.tracks || [];
  const [tab, setTab] = useState(start.tab && (['all', 'fac'].includes(start.tab) || tracks.some((t) => t.id === start.tab)) ? start.tab : tracks[0]?.id || 'all');
  const [zoneKey, setZoneKey] = useState(start.zone === 'mine' ? 'mine' : 'home');
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(start.dialog === 'publish' ? tracks[0]?.id : null);
  const [msg, setMsg] = useState('');
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [seg, setSeg] = useState(start.seg === 'times' ? 'times' : 'groups');
  const [openRow, setOpenRow] = useState(start.open || null);
  const toggle = (id) => setOpenRow((o) => (o === id ? null : id));

  const ctx = useMemo(() => makeCtx(data), [data]);
  const people = data.people;
  const byUid = useMemo(() => new Map(people.map((p) => [p.uid, p])), [people]);
  const names = useMemo(() => new Map(board.groups.map((g) => [g.id, g.name])), [board]);
  const actor = data.me;
  const editable = mayEdit(actor);
  const publishable = mayPublish(actor);
  const myZone = data.me?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || data.homeZone;
  const zone = zoneKey === 'mine' ? myZone : data.homeZone;
  const homeAbbr = zoneAbbr(ctx.now, data.homeZone);
  const isTrack = tab !== 'all' && tab !== 'fac';

  const num = numbersFor(data.cohort, isTrack ? tab : null);
  const heat = useMemo(() => heatOf(ctx, tab, zone), [ctx, tab, zone]);
  const issues = useMemo(() => checkBoard(board, ctx), [board, ctx]);
  const shownTracks = isTrack ? [tab] : tracks.map((t) => t.id);
  const picks = useMemo(() => {
    const s = new Set();
    for (const g of board.groups) {
      if (!shownTracks.includes(g.trackId)) continue;
      const i = issues.get(g.id);
      if (i.starts[0]) for (const x of slotsCovered(i.starts[0], i.minutes, zone)) s.add(x);
    }
    return s;
  }, [board, issues, zone, tab]);
  const notes = useMemo(() => dstNotes(ctx), [ctx]);

  const seated = people.filter(isParticipant).length;
  const facCount = people.filter(isFacilitator).length;
  const total = data.counts?.accepted ?? seated;
  const label = tab === 'all' ? 'Everyone' : tab === 'fac' ? 'Facilitators' : trackName(data.cohort, tab);

  const say = (t) => setMsg(t);

  const reload = async () => {
    const fresh = await api.load({ cohortId });
    setData(fresh);
    setBoard({ groups: fresh.groups });
  };

  const onMove = async (uid, toGroupId) => {
    setMenu(null);
    const res = moveMember(board, uid, toGroupId, people);
    if (res.error) return say(ERRORS[res.error] || 'That move is not possible.');
    const changes = groupChanges(board, res.board);
    if (!changes.length) return;
    const before = board;
    setBoard(res.board);
    const p = byUid.get(uid);
    say(`${p?.name} moved to ${toGroupId ? names.get(toGroupId) : 'Not placed'}.`);
    try {
      const r = await api.saveGroups({ cohortId, changes });
      setBoard((b) => ({ ...b, groups: b.groups.map((g) => (r?.versions?.[g.id] != null ? { ...g, version: r.versions[g.id] } : g)) }));
    } catch (e) {
      setBoard(before);
      say(e?.code === 'aborted' ? 'Someone else changed these groups just now. The page shows the latest.' : 'Could not save that move. Try again.');
      if (e?.code === 'aborted') reload().catch(() => {});
    }
  };

  const onRemove = async (uid, groupId) => {
    setMenu(null);
    const res = removeFacilitator(board, uid, groupId);
    if (res.error) return say(ERRORS[res.error] || 'That change is not possible.');
    const before = board;
    setBoard(res.board);
    try {
      const r = await api.saveGroups({ cohortId, changes: groupChanges(before, res.board) });
      setBoard((b) => ({ ...b, groups: b.groups.map((g) => (r?.versions?.[g.id] != null ? { ...g, version: r.versions[g.id] } : g)) }));
      say(`${byUid.get(uid)?.name} is off ${names.get(groupId)}.`);
    } catch {
      setBoard(before);
      say('Could not save that change. Try again.');
    }
  };

  const suggestAgain = async (trackId) => {
    setBusy(true);
    try {
      const fresh = await api.suggestAgain({ cohortId, trackId });
      setData(fresh);
      setBoard({ groups: fresh.groups });
      say(`New suggestion for ${trackName(data.cohort, trackId)}.`);
    } catch {
      say('Could not suggest again. Try again in a minute.');
    } finally {
      setBusy(false);
    }
  };

  const act = async (uid, action, groupId) => {
    try {
      await api.notPlaced({ cohortId, uid, action, groupId });
      const n = byUid.get(uid)?.name;
      say(action === 'closest' ? `${n} is in ${names.get(groupId)}; they get an email to confirm the time.` : action === 'moreHours' ? `${n} gets an email to mark more hours.` : `${n} gets an offer for the next cohort.`);
      await reload();
    } catch {
      say('Could not send that. Try again.');
    }
  };

  const publish = async (args) => {
    try {
      const r = await api.publish({ cohortId, ...args });
      setDialog(null);
      await reload();
      const seconds = r?.seconds ?? getSetting(data.cohort, args.trackId, 'undo.seconds');
      const message = `${trackName(data.cohort, args.trackId)} groups published.`;
      const cancel = (undoToken) => api.undo({ cohortId, undoToken });
      const undone = async () => {
        await reload();
        say('Publish undone. Nothing was sent.');
      };
      if (showUndo) {
        // the shared toast (T16): it calls cancel, counts down from the server's seconds and settles once
        const t = showUndo({ holdId: r.undoToken, seconds, message, cancel });
        t?.settled?.then((how) => how === 'undone' && undone());
      } else
        setToast({
          message,
          seconds,
          undo: async () => {
            setToast(null);
            await cancel(r.undoToken);
            await undone();
          },
        });
    } catch (e) {
      say(REASONS[e?.message] || ERRORS[e?.message] || 'Could not publish. Nothing was sent. Try again, or ask an admin if it happens again.');
    }
  };

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') setMenu(null);
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, []);

  const bestList = useMemo(() => (isTrack ? best(ctx, tab) : null), [ctx, tab]);
  const mode = (t) => normMode(getSetting(data.cohort, t, 'auto.publishGroups'));

  const more = useRef(null);
  const closeMore = () => more.current?.removeAttribute?.('open');
  const zoneBtn = (key, text) =>
    html`<button type="button" class="cm-mi" role="menuitemradio" aria-checked=${zoneKey === key ? 'true' : 'false'} aria-pressed=${zoneKey === key ? 'true' : 'false'} onClick=${() => {
      setZoneKey(key);
      closeMore();
    }}>${zoneKey === key ? html`<${Ic} name="check" cls="cm-ic" />` : html`<span class="cm-ic"></span>`}${text}</button>`;
  const suggestItems = editable
    ? shownTracks
        .filter((t) => normMode(getSetting(data.cohort, t, 'auto.suggestGroups')) !== 'off')
        .filter((t) => board.groups.some((g) => g.trackId === t && g.status === 'Suggested'))
        .map(
          (t) => html`<button type="button" class="cm-mi" role="menuitem" disabled=${busy} onClick=${() => {
            closeMore();
            suggestAgain(t);
          }}><${Ic} name="refresh-cw" cls="cm-ic" />Suggest again${shownTracks.length > 1 ? `, ${trackShort(data.cohort, t)}` : ''}</button>`,
        )
    : [];
  const single = shownTracks.length === 1;
  const picker = useRef(null);
  const pickBtn = (key, text) =>
    html`<button type="button" class="cm-mi" aria-pressed=${tab === key ? 'true' : 'false'} onClick=${() => {
      setTab(key);
      picker.current?.removeAttribute?.('open');
    }}>${tab === key ? html`<${Ic} name="check" cls="cm-ic" />` : html`<span class="cm-ic"></span>`}${text}</button>`;

  return html`<div class="ga cm-pg wide">
    <div class="cm-head ga-head">
      <div><h1 class="cm-title">Times and groups</h1></div>
      <details class="cm-more" ref=${more}>
        <summary class="cm-circ" aria-label="More"><${Ic} name="ellipsis" size=${20} /></summary>
        <div class="cm-menu" role="menu">
          <p class="cm-small ga-mh">Show in</p>
          ${zoneBtn('home', homeAbbr)}
          ${zoneBtn('mine', `My zone${myZone !== data.homeZone ? ` (${zoneAbbr(ctx.now, myZone)})` : ''}`)}
          ${suggestItems.length ? html`<hr />${suggestItems}` : ''}
        </div>
      </details>
    </div>

    <div class="ga-ctl">
      <details class="cm-more ga-pick" ref=${picker}>
        <summary class="cm-btn gray ga-pickb" aria-label=${`Whose hours: ${label}`}>${label}<${Ic} name="chevron-down" cls="ga-pickc" /></summary>
        <div class="cm-menu" role="group" aria-label="Whose hours">
          ${pickBtn('all', 'Everyone')}
          ${tracks.map((t) => pickBtn(t.id, trackShort(data.cohort, t.id)))}
          ${pickBtn('fac', 'Facilitators')}
        </div>
      </details>
      <div class="cm-seg ga-view" role="group" aria-label="Show">
        <button type="button" aria-pressed=${seg === 'groups' ? 'true' : 'false'} onClick=${() => setSeg('groups')}>Groups</button>
        <button type="button" aria-pressed=${seg === 'times' ? 'true' : 'false'} onClick=${() => setSeg('times')}>Times</button>
      </div>
    </div>

    <p class="ga-live cm-small" role="status" aria-live="polite">${msg}</p>
    ${!editable ? html`<p class="cm-small ga-hint">You can look at the groups. Changing them needs the Groups and times power.</p>` : ''}

    <div class="ga-times" hidden=${seg !== 'times'}>
      ${isTrack ? html`<${BestTimes} list=${bestList} minutes=${num.sessionMinutes} zone=${zone} />` : html`<section class="cm-sec"><p class="cm-label">Best times</p><p class="cm-empty">Pick a track to see its best times and groups.</p></section>`}
      <section class="cm-sec">
        <p class="cm-label">Free hours · ${label}</p>
        <${Heat} heat=${heat} picks=${picks} cohort=${data.cohort} zone=${zone} now=${ctx.now} label=${label} />
        ${notes.length ? html`<ul class="ga-dst">${notes.map((n) => html`<li>${n.text}</li>`)}</ul>` : ''}
        <p class="cm-foot">${label} · ${heat.total} people${isTrack ? `, groups of ${num.groupTarget}` : ''} · ${seated} of ${total} confirmed · ${facCount} facilitators. Each person picked hours in their own zone; ${lengthWords(num.sessionMinutes)} sessions, times in ${zoneAbbr(ctx.now, zone)}.</p>
      </section>
    </div>

    <div class="ga-groups" hidden=${seg !== 'groups'}>
    ${shownTracks.map((t) => {
      const gs = board.groups.filter((g) => g.trackId === t);
      const suggested = gs.filter((g) => g.status === 'Suggested');
      const published = gs.length > 0 && suggested.length === 0;
      const tn = numbersFor(data.cohort, t);
      const fac = gs.flatMap((g) => g.facilitatorUids);
      const twice = [...new Set(fac.filter((u, i) => fac.indexOf(u) !== i))].map((u) => shortName(byUid.get(u)?.name));
      const plan = publishPlan(board, t, people, ctx, { actor });
      const np = notPlaced(board, people, t);
      const suggestOff = normMode(getSetting(data.cohort, t, 'auto.suggestGroups')) === 'off';
      let line = published ? 'Published. Changes from now on are switches, moves and placements.' : `Times in ${zoneAbbr(ctx.now, zone)}.`;
      if (suggested.length && plan.beforeDeadline) line += ` Publishing opens after the confirm deadline${ctx.confirmDeadlineAt ? `, ${formatDateTime(ctx.confirmDeadlineAt, zone)}` : ''}.`;
      else if (!published && editable) line += ' Open a group to move people.';
      const npKey = `np:${t}`;
      return html`<section class="cm-sec ga-track" aria-label=${trackName(data.cohort, t)}>
        <h2 class="cm-label">${published ? 'Groups' : 'Suggested groups'} · ${trackName(data.cohort, t)}</h2>
        ${gs.length || np.length
          ? html`<ul class="cm-group ga-board">
              ${gs.map((g) => html`<${GroupRow} g=${g} issue=${issues.get(g.id)} byUid=${byUid} ctx=${ctx} zone=${zone} editable=${editable && g.status === 'Suggested'} menu=${menu} setMenu=${setMenu} onMove=${onMove} onRemove=${onRemove} groups=${board.groups} names=${names} twice=${twice} open=${openRow === g.id} onToggle=${() => toggle(g.id)} />`)}
              <${NotPlacedRow} list=${np} board=${board} ctx=${ctx} zone=${zone} minutes=${tn.sessionMinutes} editable=${editable} onMove=${onMove} menu=${menu} setMenu=${setMenu} act=${act} names=${names} byUid=${byUid} open=${openRow === npKey} onToggle=${() => toggle(npKey)} trackId=${t} />
            </ul>`
          : ''}
        <p class=${gs.length ? 'cm-foot' : 'cm-empty'}>${gs.length ? line : `No suggestion yet. Groups are suggested after the confirm deadline${ctx.confirmDeadlineAt ? `, ${formatDateTime(ctx.confirmDeadlineAt, zone)}` : ''}.`}</p>
        ${suggested.length && mode(t) === 'automatic' && ctx.publishAt ? html`<p class="cm-foot">Automatic: these publish by themselves on ${formatDateTime(ctx.publishAt, zone)}.</p>` : ''}
        ${!published
          ? html`<div class="cm-acts ga-acts">
              ${suggested.length && !(plan.beforeDeadline && publishable)
                ? html`<button type="button" class=${`cm-btn ${single ? 'fill' : 'gray'}`} disabled=${!publishable || plan.beforeDeadline} title=${!publishable ? REASONS['not-permitted'] : plan.beforeDeadline ? REASONS['before-deadline'] : ''} onClick=${() => setDialog(t)}>Publish groups</button>`
                : ''}
              ${editable && !suggestOff && !suggested.length ? html`<button type="button" class="cm-btn fill" disabled=${busy} onClick=${() => suggestAgain(t)}>${gs.length ? 'Suggest again' : 'Suggest now'}</button>` : ''}
            </div>`
          : ''}
      </section>`;
    })}
    </div>

    ${dialog ? html`<${PublishDialog} trackId=${dialog} board=${board} people=${people} ctx=${ctx} actor=${actor} zone=${zone} byUid=${byUid} names=${names} mode=${mode(dialog)} testMode=${data.testMode} onClose=${() => setDialog(null)} onPublish=${publish} />` : ''}
    ${toast ? html`<${Toast} toast=${toast} onUndo=${toast.undo} onDone=${() => setToast(null)} />` : ''}
  </div>`;
}
