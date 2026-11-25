// Admin > Decisions (task T12): the markup of the screen, as pure functions of the data the decisions callables return
// (firebase/functions/src/cohort/decisions.js). No imports, no DOM, no clock: node tests it, and the page inlines this
// file ahead of decisions.client.js in one module script (see INTEGRATION-T12.md), so the bytes and the CSP hash stay put.
//
// CALM PASS (owner approved: mockups/cohort-admin/apple-pass-2, DESIGN-LAWS.md and DECLUTTER.md "Decisions")
//   title "Decisions", the cohort in one line, then one inset group with a row per track: the track name, its counts
//   as one line (12 accepted, 5 waitlist, 6 not this time), and the one thing to do as the row's value (Check and
//   send, Undo) or one status word (Waiting, Sent, Off). A ready row opens the preview sheet; a blocked row says why.
//   The powers note shows only to someone who lacks them.
//   Sheet: the cohort and track as its label, "Send n decisions", the letters and the people (each one row that
//   opens), the confirm by date, the notes, seat confirm, "Type the track name to send", Send n, Cancel.
//   Toast (bottom): "Sending n decisions for Track in 10 s." Undo.
// PHONE (<= 760): the same rows; the sheet rises from the bottom.

// the shared escape (src/static/esc.js), copied exactly as test/esc.test.mjs expects of inline copies
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const OUTCOME_LABEL = Object.freeze({ accepted: 'Accepted', waitlisted: 'Waitlist', rejected: 'Not this time', interview: 'Interview' });
export const OUTCOME_ORDER = Object.freeze(['accepted', 'waitlisted', 'rejected', 'interview']);

// What each email does, in one line (the words themselves are the templates', task T22)
export const EMAIL_LINE = Object.freeze({
  'participant.accepted': 'Welcome, with the link to confirm and the deadline in their own time zone.',
  'participant.waitlisted': 'We will write if a place opens. Their place on the list is never shown.',
  'participant.rejected': 'Not this time, with a reading list and how to apply again.',
  'participant.interview': 'A link to book a short call. Their decision goes in a later batch.',
  'facilitator.accepted': 'An invitation to facilitate, with the link to accept.',
  'facilitator.waitlisted': 'We will write if a facilitator place opens.',
  'facilitator.rejected': 'Not this time, with thanks.',
  'facilitator.interview': 'A link to book a short call.',
});

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// One block or warning in plain words
export function noteText({ code, n = 1 }) {
  switch (code) {
    case 'v1': return 'This cohort still runs on the old system. Bring it in first, from Cohorts, Import.';
    case 'off': return 'Decision emails are Off for this track. Turn them on in Settings, Automations, to send.';
    case 'noZone': return "Set the cohort's home time zone in Settings first.";
    case 'unscored': return `${plural(n, 'application', 'applications')} still to score. Decisions wait until every one in the track is scored.`;
    case 'unknownStatus': return `${plural(n, 'application has', 'applications have')} a status this screen does not know. Ask an admin to look.`;
    case 'bothRoles': return `${plural(n, 'person is', 'people are')} accepted both to take part and to facilitate. Pick one for each.`;
    case 'noDeadline': return 'Set the confirm deadline in Settings first. Accepted people need it in their email.';
    case 'deadlinePassed': return 'The confirm deadline has passed. Move it in Settings first.';
    case 'noBookingLink': return 'Add the interview booking link in Settings first.';
    case 'held': return 'A batch for this track is about to send.';
    case 'empty': return 'Nothing to send yet. Mark decisions first.';
    case 'tooMany': return `This batch is too big for one send (${n}). Ask an admin to raise the limit.`;
    case 'overSeats': return `${plural(n, 'more person', 'more people')} accepted than the track has seats.`;
    case 'undecided': return `${n} scored but not decided. They stay out of this batch.`;
    case 'waitingInterview': return `${n} waiting for their interview. Their decision goes in a later batch.`;
    case 'testMode': return 'Test mode: every email goes to you only, marked TEST.';
    default: return 'Something needs a look before this can be sent.';
  }
}

// The blocks that stop a send: all, except overSeats once the sender ticked the box (same rule as the server)
export const hardBlocks = (t, overSeatsConfirmed = false) => (t.blocks || []).filter((b) => !(b.code === 'overSeats' && overSeatsConfirmed));

// The typed name matches the track: spaces and case do not matter (same rule as the server's normName)
export const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const typedOk = (typed, track) => norm(typed) !== '' && norm(typed) === norm(track?.name);

// The state of one track card
export function cardState(t, now) {
  if (t.held && (t.held.runAt == null || now < t.held.runAt)) return 'held';
  if (t.held) return 'sending';
  if (t.mode === 'off') return 'off';
  if (hardBlocks(t, true).length) return t.lastSent && t.total === 0 ? 'sent' : 'blocked';
  return 'ready';
}

const CHIP = { ready: ['Ready to send', 'ok'], blocked: ['Waiting', 'warn'], held: ['Sending soon', 'info'], sending: ['Sending', 'info'], sent: ['Sent', 'ok'], off: ['Off', 'plain'] };

// Lucide chevron-right and x (ISC licence, https://lucide.dev)
const SVG = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const CHEV = `<span class="cm-chev">${SVG('<path d="m9 18 6-6-6-6"/>')}</span>`;
const CLOSE = SVG('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');

export function countsRow(counts) {
  const p = counts?.participant || {};
  const f = counts?.facilitator || {};
  const facs = (f.accepted || 0) + (f.waitlisted || 0) + (f.rejected || 0) + (f.interview || 0);
  const cells = OUTCOME_ORDER.map((o) => [OUTCOME_LABEL[o], p[o] || 0]);
  if (facs) cells.push(['Facilitators', facs]);
  return `<dl class="dz-counts">${cells.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
}

// the counts of a track as one line: "12 accepted, 5 waitlist, 6 not this time, 2 interview, 1 facilitator"
export function countsLine(counts) {
  const p = counts?.participant || {};
  const f = counts?.facilitator || {};
  const facs = (f.accepted || 0) + (f.waitlisted || 0) + (f.rejected || 0) + (f.interview || 0);
  const parts = OUTCOME_ORDER.filter((o) => p[o]).map((o) => `${p[o]} ${OUTCOME_LABEL[o].toLowerCase()}`);
  if (facs) parts.push(plural(facs, 'facilitator', 'facilitators'));
  return parts.length ? parts.join(', ') : 'Nothing decided yet';
}

export function trackCard(t, { now, canSend }) {
  const st = cardState(t, now);
  const [label, tone] = CHIP[st];
  const notes = [...(t.blocks || []).filter((b) => b.code !== 'held'), ...(t.warnings || [])];
  const first = notes[0];
  const left = t.held?.runAt != null ? Math.max(0, Math.ceil((t.held.runAt - now) / 1000)) : null;
  const id = esc(t.track.id);
  const onlyOver = st === 'blocked' && (t.blocks || []).some((b) => b.code === 'overSeats') && hardBlocks(t, true).length === 0;
  const sent = t.lastSent
    ? `Last batch: ${plural(t.lastSent.total, 'decision', 'decisions')} sent by ${t.lastSent.by || 'the team'}${t.lastSent.skipped ? `, ${t.lastSent.skipped} held back because they changed` : ''}.`
    : '';
  // the one line of detail, and what the row does (the whole row is the control: no buttons inside rows)
  let detail = esc(countsLine(t.counts));
  let value = `<span class="cm-word ${tone}">${esc(label)}</span>`;
  let tag = 'div';
  let attrs = '';
  let foot = '';
  if ((st === 'ready' || onlyOver) && canSend) {
    tag = 'button';
    attrs = ` type="button" data-act="open" data-track="${id}" aria-haspopup="dialog"`;
    detail = `<span class="cm-vh">${esc(label)}. </span>${detail}`;
    value = `<span class="dz-go">Check and send</span>${CHEV}`;
  } else if (st === 'ready') {
    detail = `<span class="cm-vh">${esc(label)}. </span>${detail}`;
    value = '';
    foot = '<p class="cm-foot dz-why">Sending needs the Decide places and Approve powers.</p>';
  } else if (st === 'held') {
    tag = 'button';
    attrs = ` type="button" data-act="undo" data-batch="${esc(t.held.batchId)}"`;
    detail = esc(`Sending ${plural(t.total, 'decision', 'decisions')} in ${left} ${left === 1 ? 'second' : 'seconds'}.`);
    value = '<span class="dz-go">Undo</span>';
  } else if (st === 'sending') {
    detail = 'The emails are going now.';
  } else if (st === 'sent' && sent) {
    detail = esc(sent);
  } else if (first) {
    detail = esc(noteText(first));
  }
  if (sent && st !== 'sent') foot += `<p class="cm-foot dz-last">${esc(sent)}</p>`;
  const hint = first && st !== 'blocked' && st !== 'off' ? ` title="${esc(noteText(first))}"` : '';
  return `<li class="dz-card" data-state="${st}">
  <${tag} class="cm-row"${attrs}${hint}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="dz-t-${id}">${esc(t.track.name)}</span><span class="cm-ts">${detail}</span></span>${value}</span></${tag}>${foot}
</li>`;
}

export function page(overview, { now }) {
  const tracks = overview?.tracks || [];
  const rows = tracks.length
    ? `<ul class="cm-group dz-cards">${tracks.map((t) => trackCard(t, { now, canSend: overview.canSend === true })).join('\n')}</ul>`
    : '<p class="cm-empty dz-empty">This cohort has no tracks yet. Add them in Cohort setup.</p>';
  return `<header class="dz-head"><h1 id="dz-title" tabindex="-1">Decisions</h1>
  <p class="cm-lead dz-sub">${esc(overview?.cohort?.name || '')}. One track at a time. Nothing goes until you send.</p></header>
<section class="cm-sec" aria-label="Tracks">${rows}</section>`;
}

// ----- the preview sheet -----

const MAX_LISTED = 200;

function peopleList(people) {
  return OUTCOME_ORDER.map((o) => {
    const list = (people || []).filter((p) => p.outcome === o);
    if (!list.length) return '';
    const shown = list.slice(0, MAX_LISTED);
    const more = list.length - shown.length;
    const rows = shown.map((p) => `<li><span>${p.rank ? `<b class="dz-rank">${esc(p.rank)}</b>` : ''}${esc(p.name)}</span>${p.role === 'facilitator' ? '<small>Facilitator</small>' : ''}</li>`).join('');
    return `<details class="dz-people"><summary>${esc(OUTCOME_LABEL[o])} <span>${esc(list.length)}</span></summary><ol>${rows}</ol>${more > 0 ? `<p class="dz-more">and ${esc(more)} more</p>` : ''}</details>`;
  }).join('');
}

function emailLines(counts) {
  const out = [];
  for (const role of ['participant', 'facilitator']) {
    for (const o of OUTCOME_ORDER) {
      const n = counts?.[role]?.[o] || 0;
      if (!n) continue;
      const who = role === 'facilitator' ? `${OUTCOME_LABEL[o]}, facilitators` : OUTCOME_LABEL[o];
      out.push(`<li><b>${esc(who)} <span>${esc(n)}</span></b>${esc(EMAIL_LINE[`${role}.${o}`])}</li>`);
    }
  }
  return `<ul class="dz-emails">${out.join('')}</ul>`;
}

// ui: { typed, overSeatsConfirmed, busy, error }
export function sheet(p, ui = {}) {
  const over = (p.blocks || []).find((b) => b.code === 'overSeats');
  const hard = hardBlocks(p, ui.overSeatsConfirmed === true);
  const can = hard.length === 0 && typedOk(ui.typed, p.track) && !ui.busy;
  const notes = [...hard.filter((b) => b.code !== 'overSeats'), ...(p.warnings || [])];
  const deadline = p.deadline && (p.counts?.participant?.accepted || 0) > 0 ? `<p class="dz-dl">Accepted people confirm by <b>${esc(p.deadline.home)}</b>, shown in their own zone.</p>` : '';
  return `<div class="dz-scrim" data-act="close"></div>
<div class="dz-sheet cm-sheet" role="dialog" aria-modal="true" aria-labelledby="dz-sh-h">
  <div class="cm-grab" aria-hidden="true"></div>
  <div class="dz-sb">
    <div class="dz-top"><div class="dz-band"><span>${esc(p.cohort?.name)}</span><b>${esc(p.track.name)}</b></div><button class="cm-circ sm" type="button" data-act="close" aria-label="Close">${CLOSE}</button></div>
    <h2 id="dz-sh-h" tabindex="-1">Send ${esc(plural(p.total, 'decision', 'decisions'))}</h2>
    <ul class="dz-group">
      <li><details class="dz-fold"><summary><span class="dz-ft">The letters</span><span class="dz-fs">What each one says</span></summary>${emailLines(p.counts)}</details></li>
      <li><details class="dz-fold"><summary><span class="dz-ft">The people</span><span class="dz-fs">${esc(plural((p.people || []).length, 'person', 'people'))} by outcome</span></summary><div class="dz-plist">${peopleList(p.people)}</div></details></li>
      ${deadline ? `<li class="dz-li">${deadline}</li>` : ''}
    </ul>
    ${notes.length ? `<ul class="dz-notes">${notes.map((n) => `<li data-kind="${(p.blocks || []).includes(n) ? 'block' : 'warn'}">${esc(noteText(n))}</li>`).join('')}</ul>` : ''}
    ${over ? `<label class="dz-check"><input type="checkbox" id="dz-over" ${ui.overSeatsConfirmed ? 'checked' : ''}><span>${esc(noteText(over))} Send anyway.</span></label>` : ''}
    <label class="dz-type" for="dz-typed">Type the track name to send: <b>${esc(p.track.name)}</b></label>
    <input class="input" id="dz-typed" type="text" autocomplete="off" spellcheck="false" value="${esc(ui.typed || '')}" aria-describedby="dz-err">
    <p class="dz-err" id="dz-err" role="alert">${esc(ui.error || '')}</p>
  </div>
  <div class="dz-sf">
    <button class="cm-btn fill" type="button" data-act="send" ${can ? '' : 'disabled aria-disabled="true"'}>${ui.busy ? 'Sending' : esc(`Send ${p.total}`)}</button>
    <button class="cm-btn plain" type="button" data-act="close">Cancel</button>
  </div>
</div>`;
}

export function toast({ total, trackName, left, batchId }) {
  return `<div class="dz-toast" role="status"><span>Sending ${esc(plural(total, 'decision', 'decisions'))} for ${esc(trackName)} in ${esc(left)} s.</span><button class="dz-undo" type="button" data-act="undo" data-batch="${esc(batchId)}">Undo</button></div>`;
}

// What a callable error says to the person (the server's message is already plain words)
export function errorText(e) {
  const code = e?.details?.code;
  if (code === 'blocked') return 'This batch cannot be sent yet. Close this and check the track.';
  // only a plain sentence reaches the person; a code or an internal message gets the words below
  if (typeof e?.message === 'string' && /\s/.test(e.message) && /[.!?]$/.test(e.message.trim()) && !/^(internal|INTERNAL)$/.test(e.message)) return e.message;
  return 'Something went wrong. Nothing was sent. Try again in a minute.';
}
