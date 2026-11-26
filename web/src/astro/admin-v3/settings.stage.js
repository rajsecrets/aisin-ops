// The new Admin (v3), Settings: what each setting changes, drawn as the thing people get (owner approved 25 Nov 2026,
// mockups/m24-settings v1 "Seen as it arrives", with variation 2's connection map inside Services). Pure string
// building; every value goes through esc(). Colours are never written into style attributes (the CSP): an element
// carries a checked hex in data-c (painted by ui/colour.js paintColours) or data-tone (painted by paintTonal).
//
//   TILES                  the row of tiles on top: id, label, its small preview and its one-line state
//   tileHtml(t, D, on)     one tile
//   stageHtml(id, D)       the right side for the chosen tile: Maithili's email, the reminders, the pills, the times...
//   mapHtml(D)             the connection map (Services)
//
// D, the data every part reads (settings.tiles.client.js builds it; the tests build their own):
//   { vm, voice, sending, replies, seats, docsTheme, setup, cohortName, team, cohorts, sample, who, msg, now }
// vm is admin v2's view model (settings.logic.js buildSettings). sample holds the ?mock=1 people and counts and is
// null on the live site: the live preview then shows the merge fields ({first name}) instead of a made-up person.
import { esc } from '../../static/esc.js';
import { faceHtml, stackHtml } from '../ui/face.js';
import { parseHex, readableOf, tonalOf } from '../ui/colour.js';
import { CLOSING_DAYS } from '../admin-v2/settings-email.js';
import { voiceFrom, voiceName, voiceReply } from './settings.voice.js';

// line icons in the kit's manner (24 grid, round joins); drawn here because ui/icons.js holds only the sidebar's set
const P = {
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7.5 7.5 5.5 7.5-5.5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  hash: '<path d="M9.5 4 8 20M16 4l-1.5 16M4.5 9h16M3.5 15h16"/>',
  ticket: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  form: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6"/>',
  shield: '<path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
};
export const icon = (k, cls = '') => `<svg class="ax-ic st-i${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k] || ''}</svg>`;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const first = (full) => String(full || '').trim().split(/\s+/)[0] || '';
// a merge field, as Email fills it in: shown as a quiet tag on the live site, where no real person is previewed
const field = (name) => `<span class="st-field">${esc(`{${name}}`)}</span>`;

// ---------- time, in the home zone ----------

export const ZONE_CITY = (z) => (String(z || '').split('/').pop() || '').replace(/_/g, ' ');
const fmt = (opts, zone) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: zone || 'UTC' });
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' });
  }
};
/** 7:02 pm in a zone. */
export const clock = (ms, zone) =>
  fmt({ hour: 'numeric', minute: '2-digit', hour12: true }, zone)
    .format(ms)
    .replace(/\s?([ap])\.?m\.?/i, (_, x) => ` ${x.toLowerCase()}m`);
const dayParts = (ms, zone) => {
  const p = Object.fromEntries(fmt({ weekday: 'short', day: 'numeric', month: 'short' }, zone).formatToParts(ms).map((x) => [x.type, x.value]));
  return { wd: p.weekday, d: p.day, mon: p.month };
};
/** 10 pm, 7 am: the app's 12-hour form. */
export const hh = (h) => { const n = ((Number(h) % 24) + 24) % 24; return `${n % 12 || 12}:00 ${n < 12 ? 'am' : 'pm'}`; };
// the reference cities a guest may be in: a fixed set of zones, never people
export const GUEST_ZONES = Object.freeze([
  ['Europe/London', 'London'],
  ['Asia/Singapore', 'Singapore'],
  ['America/New_York', 'New York'],
  ['America/Los_Angeles', 'San Francisco'],
]);

// ---------- the bits every stage shares ----------

const brandOf = (D) => readableOf(parseHex(D.setup?.brand) || '#9B1C2E') || '#9B1C2E';
const programs = (D) => (D.setup?.programs?.length ? D.setup.programs : [{ name: 'Technical', colour: '#5A1A2A' }, { name: 'Governance', colour: '#123B3D' }]);
/** A track pill in its course colour, the Tonal rule (light background, thin border, darker text of the same hue). */
export const trackPill = (name, colour) => `<span class="pt-tag pt-tone" data-tone="${esc(parseHex(colour) || '#5B5B5B')}">${esc(name)}</span>`;
const pillFor = (D, name) => {
  const p = programs(D).find((x) => x.name.toLowerCase() === String(name || '').toLowerCase()) || programs(D)[0];
  return trackPill(p.name, p.colour);
};
const host = (u) => {
  try {
    const x = new URL(u);
    return x.host + x.pathname.replace(/\/$/, '');
  } catch {
    return 'Not a link yet';
  }
};
/** Who signs: Maithili's face, the admin's own face, or the organisation's mark (never letters for a person). */
function signFace(D, size) {
  const v = D.voice || {};
  if (v.mode === 'persona') return faceHtml({ uid: v.face || 'maithili', name: v.name }, { size });
  if (v.mode === 'own') return faceHtml({ uid: D.me?.uid || 'me', name: v.ownName }, { size });
  return `<span class="st-org" data-c="${esc(brandOf(D))}" aria-hidden="true"></span>`;
}
const signer = (D) => voiceName(D.voice) || D.voice?.org || 'AI Safety India';
// the person the preview is for: a sample person in ?mock=1, else the merge fields
function recipient(D) {
  const ps = programs(D);
  const i = Math.max(0, Math.min(ps.length - 1, Number(D.who) || 0));
  const s = D.sample?.people?.find((p) => p.track.toLowerCase() === ps[i].name.toLowerCase()) || null;
  return { track: ps[i].name, full: s?.full || '', first: s ? first(s.full) : '', i };
}
const hello = (r) => (r.first ? esc(r.first) : field('first name'));
const cohortWords = (D) => D.cohortName || 'the cohort';

/** The people a preview can be for, as a segmented choice: one per track. */
function forSeg(D) {
  const r = recipient(D);
  const opts = programs(D).map((p, i) => {
    const s = D.sample?.people?.find((x) => x.track.toLowerCase() === p.name.toLowerCase());
    return `<button type="button" data-st-who="${i}" aria-pressed="${i === r.i}">${esc(s ? `${first(s.full)}, ${p.name}` : `A ${p.name} applicant`)}</button>`;
  });
  return `<div class="st-for"><span class="st-q" id="st-for-l">Preview for</span><span class="st-seg" role="group" aria-labelledby="st-for-l">${opts.join('')}</span></div>`;
}

// replace {first name}, {close date} and {apply link} in a saved reply: escaped first, then the fields drawn
function fillReply(text, D, r) {
  return esc(text).replace(/\{(first name|close date|apply link)\}/g, (m, k) => {
    if (k === 'first name') return r.first ? esc(r.first) : field(k);
    if (D.sample && k === 'apply link') return '<span class="st-url">aisafetyindia.org/apply</span>';
    if (D.sample?.closeDate && k === 'close date') return esc(D.sample.closeDate);
    return field(k);
  });
}

// ---------- the stages ----------

function emailStage(D) {
  const v = D.voice || {};
  const r = recipient(D);
  const em = D.vm?.email;
  const reply = (D.replies || []).find((x) => x.id === D.msg) || null;
  const off = !reply && em && em.notif.confirmations === false;
  const zone = D.vm?.zone || 'UTC';
  const replyTo = D.sending?.replyTo || em?.mail?.replyTo || em?.mail?.user || '';
  const btn = brandOf(D);
  const book = v.booking
    ? `<p>If you would like to talk it through first, book a 30 minute call.</p><p class="st-acts"><span class="st-mbtn" data-c="${esc(btn)}" data-hl="booking">Book a call</span><span class="st-url" data-hl="booking">${esc(host(v.booking))}</span></p>`
    : '';
  const body = reply
    ? `<p>Hello ${hello(r)},</p><p>${fillReply(reply.text, D, r)}</p>`
    : `<p>Hello ${hello(r)},</p><p>Thank you for applying to the ${pillFor(D, r.track)} track of ${esc(cohortWords(D))}. ${esc(voiceReply(v))}.</p>${book}`;
  const sign = `<p class="st-sig" data-hl="voice">Warm wishes,<br><b>${esc(signer(D))}</b>${voiceName(v) ? `<br>${esc(v.org || '')}` : ''}</p>`;
  const to = r.full ? esc(r.full) : field('applicant');
  return `${forSeg(D)}${reply ? `<button type="button" class="st-link" data-st-msg="">Back to the confirmation email</button>` : ''}
<article class="st-mail${off ? ' st-off' : ''}" aria-label="The email people get" data-ctx="preview">
<header>${signFace(D, 36)}<span data-hl="voice"><b>${esc(voiceFrom(v))}</b><small>to ${to}</small></span><time>${esc(clock(D.now, zone))}</time></header>
<h3>${esc(reply ? reply.title : `Your application to ${cohortWords(D)} is in`)}</h3>
<div class="st-mb">${body}${sign}</div>
<footer data-hl="reply">Replies go to ${replyTo ? esc(replyTo) : 'the sending address'}</footer>
${off ? '<div class="st-offnote" role="note"><b>Not sent</b><span>Confirmation email is off. Applicants get nothing until a person writes.</span></div>' : ''}
</article>`; // the quiet hours and the daily limit are set on the left; the preview does not say them again
}

function remindStage(D) {
  const em = D.vm?.email;
  if (!em) return '';
  const rm = em.rem;
  const cs = rm.closingSoon;
  const na = rm.notApplied;
  const span = 14;
  const days = cs.enabled ? [...cs.daysBefore].filter((d) => CLOSING_DAYS.includes(d)).sort((a, b) => b - a) : [];
  const zone = D.vm?.zone || 'UTC';
  const at = `${hh(rm.window.startHour)} to ${hh(rm.window.endHour)}`;
  const pos = (d) => Math.round(((span - d) / span) * 100);
  const dots = days.map((d, i) => `<b class="st-dot${i % 2 ? ' st-up' : ''}" data-at="${pos(d)}"><em>${esc(d ? `${plural(d, 'day')} before` : 'Closing day')}<small>${esc(at)}</small></em></b>`).join('');
  const ticks = Array.from({ length: span + 1 }, (_, i) => `<i data-at="${Math.round((i / span) * 100)}"></i>`).join('');
  const next = days.length ? days[0] : null; // the first one people get
  const who = cs.started ? 'People who signed up or started and have not sent it' : 'People who signed up and have not applied';
  const count = days.length ? `${plural(days.length, 'reminder')} before closing, ${who.toLowerCase()}.` : 'No reminder before closing. People hear nothing then.';
  const after = na.enabled ? `<p class="st-q">Also one ${plural(na.afterDays, 'day')} after someone signs up, until ${plural(na.beforeCloseDays, 'day')} before closing.</p>` : '';
  const r = recipient(D);
  const v = D.voice || {};
  const mini =
    next != null
      ? `<article class="st-mail st-mini" aria-label="A reminder people get"><header>${signFace(D, 28)}<span><b>${esc(voiceFrom(v))}</b><small>to ${r.full ? esc(r.full) : field('applicant')}, between ${esc(at)} ${esc(ZONE_CITY(zone))} time</small></span></header>
<div class="st-mb"><p>Hello ${hello(r)}, applications for ${esc(cohortWords(D))} close ${esc(next ? `in ${plural(next, 'day')}` : 'today')}. Your answers are saved.</p><p class="st-acts"><span class="st-mbtn" data-c="${esc(brandOf(D))}">Finish my application</span></p><p class="st-sig">${esc(signer(D))}</p></div></article>`
      : '';
  return `<div class="st-card st-track"${rm.testMode ? ' data-test' : ''}>
<div class="st-tr-ends"><small class="st-q">Two weeks before closing</small><small class="st-q">Applications close</small></div>
<div class="st-tr-line">${ticks}${dots}</div>
<p class="st-q">${esc(count)}${rm.testMode ? ' Test mode: nothing is sent, the log says who would get one.' : ''}</p>${after}
</div>${mini}`;
}

function lookStage(D) {
  const ps = programs(D);
  const btn = brandOf(D);
  const s = D.sample?.people || [];
  const rows = (s.length ? s : ps.map((p) => ({ full: '', track: p.name })))
    .slice(0, 3)
    .map((p, i) => `<div class="st-tr">${p.full ? faceHtml({ uid: `s-${p.full}`, name: p.full }, { size: 24 }) : icon('person')}<span>${p.full ? esc(p.full) : field('applicant')}</span>${pillFor(D, p.track)}<small>${esc(['To review', 'Second read', 'Accepted'][i] || '')}</small></div>`)
    .join('');
  const cream = D.docsTheme !== 'white';
  return `<div class="st-places">
<figure class="st-place"><figcaption class="st-q">Applications table</figcaption><div class="st-card st-tbl">${rows}</div></figure>
<figure class="st-place"><figcaption class="st-q">Main button</figcaption><div class="st-card st-btns"><span class="st-mbtn" data-c="${esc(btn)}">Send decisions</span><span class="st-q">${ps.map((p) => trackPill(p.name, p.colour)).join(' ')}</span></div></figure>
<figure class="st-place st-wide"><figcaption class="st-q">Docs page</figcaption><div class="st-card st-paper${cream ? ' st-cream' : ''}"><b>${esc(cohortWords(D) === 'the cohort' ? 'A reading' : `${cohortWords(D)}, a reading`)}</b><p>Read before class. ${ps.map((p) => trackPill(p.name, p.colour)).join(' ')}</p><i></i><i></i><i class="st-short"></i></div></figure>
<figure class="st-place st-wide"><figcaption class="st-q">Sidebar foot</figcaption><div class="st-card st-sfoot"><span class="st-org" data-c="${esc(btn)}" aria-hidden="true"></span><span><b>${esc(D.voice?.org || 'AI Safety India')}</b><small>${esc(D.setup?.short || 'Operations')}</small></span></div></figure>
</div>`;
}

function timeStage(D) {
  const zone = D.vm?.zone;
  if (!zone) return `<div class="st-card st-empty"><p><b>No home zone yet</b></p><p class="st-q">Choose it on the left. Nothing that needs a date can be set until then.</p></div>`;
  const now = D.now;
  const d = dayParts(now, zone);
  const guests = GUEST_ZONES.filter(([z]) => z !== zone).map(([z, city]) => {
    const p = D.sample?.guests?.find((g) => g.zone === z);
    return `<div class="st-g">${p ? faceHtml({ uid: `s-${p.full}`, name: p.full }, { size: 32 }) : icon('clock')}<span><b>${esc(clock(now, z))}</b><small>${esc(city)}</small></span></div>`;
  });
  return `<div class="st-class"><small class="st-q">Now, in the home zone</small><b>${esc(clock(now, zone))}</b><span>${esc(ZONE_CITY(zone))} time</span></div>
<p class="st-q st-gl">The same moment where guests may be</p>
<div class="st-guests">${guests.join('')}</div>
<article class="st-card st-inv"><span class="st-inv-d"><small>${esc(d.wd)}</small><b>${esc(d.d)}</b></span><span><b>Class invites</b><small>Times are written in ${esc(ZONE_CITY(zone))} time, ${esc(D.vm.zoneText.split(',')[0])}. Google Calendar shows each guest their own.</small><small>From ${esc(voiceFrom(D.voice))}</small></span></article>`;
}

function teamStage(D) {
  if (!D.team) return `<div class="st-card st-empty"><p><b>Team and roles</b></p><p class="st-q">Who can open the Admin, and what each person may do, are set on the Team page.</p></div>`;
  if (!D.team.length) return '<div class="st-card st-empty"><p class="st-q">Nobody is on the team yet.</p></div>';
  const ROLE = { admin: 'Admin', reviewer: 'Reviewer', operator: 'Operator', facilitator: 'Facilitator' };
  return `<div class="st-people">${D.team
    .map(
      (t) =>
        `<div class="st-p" data-ctx="person" data-uid="${esc(t.uid || '')}" data-email="${esc(t.email || '')}">${faceHtml({ uid: t.uid || t.email, name: t.name, photo: t.photo }, { size: 40 })}<span><b>${esc(t.name || t.email || 'Someone')}${t.you ? ' <small>(you)</small>' : ''}</b><small class="st-pw">${esc(ROLE[t.role] || 'Team')}${t.invited ? ', invited' : ''}</small></span></div>`,
    )
    .join('')}</div>`;
}

function cohortStage(D) {
  const ps = programs(D);
  const list = (D.cohorts || []).slice(0, 4);
  const seats = D.seats || {};
  const card = (name, state, on, seatRow) => `<div class="st-card st-co${on ? ' st-co-on' : ''}"><span class="st-co-h"><b>${esc(name)}</b><small>${esc(state || '')}</small></span>${seatRow}</div>`;
  // the seats are said once, by the steppers on the left (declutter review 25 Nov 2026): the card names the tracks only
  const seatRows = ps
    .filter((p) => Number.isInteger(seats[p.name]))
    .map((p) => `<div class="st-seat"><span>${trackPill(p.name, p.colour)}</span></div>`)
    .join('');
  if (!list.length) return `<div class="st-cos">${card(D.cohortName || 'This cohort', 'Chosen in the sidebar', true, seatRows)}</div>`;
  return `<div class="st-cos">${list
    .map((c) => card(c.name, c.status, c.name === D.cohortName, c.name === D.cohortName ? seatRows : `<small class="st-q">${esc((c.tracks || []).filter((t) => t.active !== false).map((t) => t.name).join(', '))}</small>`))
    .join('')}</div>`;
}

function dataStage(D) {
  const vm = D.vm;
  const list = vm?.emails || [];
  const to = list.length ? list.map((e) => `<span class="st-chip">${esc(e)}</span>`).join('') : '<span class="st-q">Nobody. A cohort in test mode with no address sends nothing at all.</span>';
  return `<div class="st-data">
<article class="st-mail st-mini" aria-label="An email in test mode"><header>${signFace(D, 28)}<span><b>${esc(voiceFrom(D.voice))}</b><small>An email while a cohort is in test mode</small></span><span class="st-test">TEST</span></header>
<div class="st-mb"><p class="st-q">Goes only to</p><p class="st-chips">${to}</p></div></article>
</div>
<p class="st-rule">${esc(vm?.emailsHint || '')}</p>`;
}

// ---------- the connection map (variation 2, inside Services) ----------

/** The services, each with its true state. Sources flow in (left), outputs flow out (right). */
export function servicesOf(D) {
  const vm = D.vm || {};
  const c = (id) => (vm.connectors || []).find((x) => x.id === id) || null;
  const word = (x) => (!x ? null : x.status === 'connected' ? 'ok' : x.status === 'problem' || x.status === 'needed' ? 'warn' : 'off');
  const em = vm.email;
  const mailState = em ? (em.mail.state === 'connected' ? 'ok' : 'warn') : word(c('email'));
  const n = D.sample?.counts || null;
  const cal = c('calendar');
  const slack = c('slack');
  const push = c('push');
  return {
    left: [
      { k: 'ticket', name: 'Luma', line: n ? `${n.luma} events, ${n.lumaAgo}` : 'Event dates, times and places', state: 'info' },
      { k: 'form', name: 'Website forms', line: n ? `${n.forms} in, ${n.formsAgo}` : 'Applications and sign ups', state: 'info' },
      { k: 'calendar', name: 'Your calendar', line: 'Not connected', state: 'off', view: 'my-calendar' },
    ],
    right: [
      em && { k: 'mail', name: 'Mail sender', line: em ? (em.mail.state === 'connected' ? (n ? `${n.sent} sent this month` : em.mail.user || 'Connected') : em.mailValue.text) : cal ? 'Set by the owner' : '', state: mailState || 'off', view: em ? 'mail' : '' },
      cal && { k: 'calendar', name: 'Google Calendar', line: cal.status === 'connected' ? cal.account || 'Connected' : cal.status === 'problem' ? 'Sign-in needs a look' : 'Not connected', state: word(cal), view: 'c-calendar' },
      slack && { k: 'hash', name: 'Slack', line: slack.status === 'connected' ? slack.account || 'Connected' : 'Not connected', state: word(slack), view: 'c-slack' },
      push && { k: 'bell', name: 'Phone notices', line: push.status === 'connected' ? 'On' : 'Not set up yet', state: word(push) },
    ].filter(Boolean),
  };
}

export function mapHtml(D) {
  const S = servicesOf(D);
  const all = [...S.left, ...S.right].filter((s) => s.state !== 'info');
  const fine = all.filter((s) => s.state === 'ok').length;
  const node = (s, side) => {
    const tag = s.view ? 'a' : 'div';
    const href = s.view ? ` href="#${esc(s.view)}" data-view="${esc(s.view)}" aria-haspopup="dialog"` : '';
    const st = s.state === 'warn' ? '<i class="st-need" aria-hidden="true"></i>' : '';
    return `<${tag} class="st-node st-${side}" data-ctx="service" data-svc="${esc(s.name)}"${href}>${icon(s.k)}<span><b>${esc(s.name)}</b><small>${st}${esc(s.line || '')}${s.state === 'warn' ? '<span class="vh">, needs you</span>' : ''}</small></span></${tag}>`;
  };
  // the lines: one per node, from its edge to the centre; a dashed line for a service that is not connected
  const rows = Math.max(S.left.length, S.right.length);
  const H = rows * 64 - 8;
  const y = (i, n) => Math.round(((i + 0.5) * H) / n);
  const path = (side, i, n, state) => {
    const y1 = y(i, n);
    const c = H / 2;
    const d = side === 'l' ? `M0 ${y1} C 40 ${y1}, 40 ${c}, 80 ${c}` : `M0 ${c} C 40 ${c}, 40 ${y1}, 80 ${y1}`;
    return `<path d="${d}"${state === 'ok' || state === 'info' ? '' : ' class="st-dash"'}/>`;
  };
  const svg = (side, list) =>
    `<svg class="st-wires st-w${side}" viewBox="0 0 80 ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${list.map((s, i) => path(side, i, list.length, s.state)).join('')}</svg>`;
  return `<div class="st-map" role="group" aria-label="Services the Admin talks to">
<div class="st-col">${S.left.map((s) => node(s, 'l')).join('')}</div>
${svg('l', S.left)}
<div class="st-hub"><span class="st-org" data-c="${esc(brandOf(D))}" aria-hidden="true"></span><span><b>The Admin</b><small>${esc(`${fine} of ${all.length} fine`)}</small></span></div>
${svg('r', S.right)}
<div class="st-col">${S.right.map((s) => node(s, 'r')).join('')}</div>
</div>`;
}

const STAGES = { emails: emailStage, reminders: remindStage, colours: lookStage, time: timeStage, team: teamStage, cohorts: cohortStage, services: mapHtml, data: dataStage };
/** The right side for one tile. */
export const stageHtml = (id, D) => (STAGES[id] || emailStage)(D);

// ---------- the tiles ----------

function remState(em) {
  const r = em.rem;
  if (!r.notApplied.enabled && !r.closingSoon.enabled) return 'Off';
  const n = r.closingSoon.enabled ? r.closingSoon.daysBefore.length : 0;
  const what = n ? `${n} before closing` : `After ${plural(r.notApplied.afterDays, 'day')}`;
  return what;
}
const servicesState = (D) => {
  const S = servicesOf(D);
  const all = [...S.left, ...S.right].filter((s) => s.state !== 'info');
  const need = all.filter((s) => s.state === 'warn').length;
  return need ? `${need} ${need === 1 ? 'needs' : 'need'} you` : `${all.filter((s) => s.state === 'ok').length} connected`;
};

/** The tiles, in order. show(D) leaves out a tile with nothing for this person (an operator has no email part). */
export const TILES = Object.freeze([
  {
    id: 'emails',
    label: 'Emails',
    find: 'email who signs maithili persona voice signature booking link call reply to replies quiet hours daily limit confirmation form notices saved replies mail sender',
    state: (D) => `From ${signer(D)}`,
    mini: (D) => `<span class="st-m-mail">${signFace(D, 18)}<i></i><i></i></span>`,
  },
  {
    id: 'reminders',
    label: 'Reminders',
    find: 'reminders nudge closing days before signed up started send between window test mode',
    show: (D) => !!D.vm?.email,
    state: (D) => remState(D.vm.email),
    mini: (D) => `<span class="st-m-track${D.vm.email.rem.testMode ? ' st-m-test' : ''}"><i></i>${(D.vm.email.rem.closingSoon.enabled ? D.vm.email.rem.closingSoon.daysBefore : []).map(() => '<b></b>').join('')}</span>`,
  },
  {
    id: 'colours',
    label: 'Colours',
    find: 'colours colors brand button track pills technical governance docs page cream white short name',
    state: (D) => `Brand and ${programs(D).length} tracks`,
    mini: (D) => `<span class="st-m-pills">${programs(D).slice(0, 3).map((p) => `<i data-tone="${esc(p.colour)}"></i>`).join('')}<b data-c="${esc(brandOf(D))}"></b></span>`,
  },
  {
    id: 'time',
    label: 'Time',
    find: 'time zone home zone clock guests invites calendar',
    state: (D) => (D.vm?.zone ? `${ZONE_CITY(D.vm.zone)}, ${D.vm.zoneText.split(',')[0]}` : 'Not set yet'),
    warn: (D) => !D.vm?.zone,
    mini: (D) => `<span class="st-m-time">${esc(D.vm?.zone ? clock(D.now, D.vm.zone) : '--:--')}</span>`,
  },
  {
    id: 'team',
    label: 'Team',
    find: 'team roles powers people admins operators reviewers invite organisations',
    state: (D) => (D.team ? plural(D.team.length, 'person', 'people') : 'Roles and powers'),
    mini: (D) => (D.team?.length ? stackHtml(D.team.map((t) => ({ uid: t.uid || t.email, name: t.name })), { size: 20, max: 4 }) : icon('person', 'st-m-ic')),
  },
  {
    id: 'cohorts',
    label: 'Cohorts',
    find: 'cohorts seats per track new cohort applications open close take applications',
    state: (D) => {
      const c = (D.cohorts || []).find((x) => x.name === D.cohortName);
      return c ? `${c.name}, ${String(c.status || '').toLowerCase()}` : D.cohortName || 'Every cohort';
    },
    mini: (D) => `<span class="st-m-bars">${programs(D).slice(0, 2).map((p) => `<i data-tone="${esc(p.colour)}"></i>`).join('')}</span>`,
  },
  {
    id: 'services',
    label: 'Services',
    find: 'services connected mail sender slack google calendar meet luma website forms phone notices app credentials map',
    state: servicesState,
    warn: (D) => servicesOf(D).right.some((s) => s.state === 'warn'),
    mini: () => `<span class="st-m-dots">${['ticket', 'mail', 'calendar'].map((k) => icon(k)).join('')}</span>`,
  },
  {
    id: 'data',
    label: 'Data',
    find: 'data test addresses test mode sample data analytics website visits setup assistant export',
    state: (D) => (D.vm?.emails?.length ? plural(D.vm.emails.length, 'test address', 'test addresses') : 'No test address'),
    mini: () => icon('shield', 'st-m-ic'),
  },
]);
export const TILE_IDS = Object.freeze(TILES.map((t) => t.id));
export const tilesFor = (D) => TILES.filter((t) => !t.show || t.show(D));

/** One tile: a button with its small real preview and a one-line state. */
export function tileHtml(t, D, on) {
  const st = t.state(D);
  const warn = t.warn?.(D);
  return `<button type="button" class="st-tile" role="tab" id="st-tile-${esc(t.id)}" data-tile="${esc(t.id)}" data-ctx="tile" aria-selected="${on ? 'true' : 'false'}" aria-controls="st-work" tabindex="${on ? '0' : '-1'}"><span class="st-th" aria-hidden="true">${t.mini(D)}</span><span class="st-tl"><b>${esc(t.label)}</b><small>${warn ? '<i class="st-need" aria-hidden="true"></i>' : ''}${esc(st)}</small></span></button>`;
}

export { tonalOf };

// ---------- the phone (PHONE-PLAN.md phase 2; the m26 phone mockups, screens 2, "Settings"; APPLE-MOBILE-GUIDE.md) ----------
// Under 760 px the tiles become a phone settings list: your card on top, then three short groups of rows (an icon, the
// setting's name, its state at the end, a chevron). A row opens that tile's controls as a pushed screen, Back to Settings,
// with the live preview below the controls. What changed is the last row. Above 760 px none of this is drawn.
const PI = {
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.1-1.6-1.1-2.7 0-.9.7-1.6 1.7-1.6h2.1a4 4 0 0 0 4-4C20.5 6.6 16.7 3.5 12 3.5z"/><circle cx="7.8" cy="11" r="1.1"/><circle cx="10.5" cy="7.4" r="1.1"/><circle cx="15" cy="7.6" r="1.1"/>',
  stack: '<path d="m12 4 8.5 4.5L12 13 3.5 8.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v3.8h3.8M12 8v4l3 2"/>',
  chev: '<path d="m9.5 6 6 6-6 6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
};
const picon = (k) => (PI[k] ? `<svg class="ax-ic st-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PI[k]}</svg>` : icon(k));
/** The phone's groups: which tiles sit together, with the icon each row shows. */
export const PHONE_GROUPS = Object.freeze([
  ['How it works', [['emails', 'mail'], ['reminders', 'bell'], ['time', 'clock'], ['colours', 'palette']]],
  ['People and connections', [['cohorts', 'stack'], ['team', 'person'], ['services', 'link']]],
  ['Records', [['data', 'shield']]],
]);
/** The phone settings list: your card, then the groups, then What changed. The rows carry data-st-push. */
export function phoneListHtml(D) {
  const shown = new Map(tilesFor(D).map((t) => [t.id, t]));
  const me = D.me || {};
  // the role as the account names it everywhere else (Team, the Me menu): the owner is Owner, not Admin (U21)
  const owner = D.vm?.email?.owner === true || D.vm?.connect?.owner === true || me.role === 'owner';
  const role = owner ? 'Owner' : me.role === 'admin' ? 'Admin' : me.role === 'operator' ? 'Operator' : me.role ? String(me.role) : '';
  const card = `<a class="st-pcard" href="/account">${faceHtml({ uid: me.uid || 'me', name: me.name || '' }, { size: 56 })}<span class="st-pt"><b>${esc(me.name || 'You')}</b>${role ? `<small>${esc(`${role}, AI Safety India`)}</small>` : ''}</span>${picon('chev')}</a>`;
  const row = (t, ic) => {
    const warn = t.warn?.(D);
    return `<li><button type="button" class="st-prow" data-st-push="${esc(t.id)}"><span class="st-pic">${picon(ic)}</span><span class="st-pl">${esc(t.label)}</span><span class="st-pe">${warn ? '<i class="st-need" aria-hidden="true"></i>' : ''}${esc(t.state(D))}</span>${picon('chev')}</button></li>`;
  };
  const groups = PHONE_GROUPS.map(([name, list], gi) => {
    const rows = list.filter(([id]) => shown.has(id)).map(([id, ic]) => row(shown.get(id), ic));
    if (gi === PHONE_GROUPS.length - 1) rows.push(`<li><button type="button" class="st-prow" data-st-hist="1" aria-haspopup="dialog"><span class="st-pic">${picon('history')}</span><span class="st-pl">What changed</span><span class="st-pe">${D.changesToday ? esc(`${D.changesToday} today`) : ''}</span>${picon('chev')}</button></li>`);
    return rows.length ? `<h2 class="st-psh">${esc(name)}</h2><ul class="st-pls">${rows.join('')}</ul>` : '';
  }).join('');
  return `<nav class="st-plist" aria-label="Settings">${card}${groups}</nav>`;
}
/** Back to the list, and the pushed screen's title (the tile's name). */
export function phoneHeadHtml(D, tile) {
  const t = tilesFor(D).find((x) => x.id === tile);
  return `<div class="st-phead"><button type="button" class="st-pback" data-st-back="1">${picon('back')}<span>Settings</span></button><h1 class="st-ptitle" tabindex="-1">${esc(t?.label || 'Settings')}</h1></div>`;
}
