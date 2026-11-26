// The new Admin (v3), the Setup assistant: the drawing (owner approved mockups/m17-setup round 2, 24 Nov 2026).
// One step per screen, one card, about a minute each: Welcome, Organisation (name and brand colour), Who signs
// (optional: a persona, your own name, or only the organisation), Programs (a colour each, live Tonal pills) and the
// time zone (detected, changeable), then Ready. Signing in, the calendar and the mail sender are already in the Admin
// (the frame signs you in; Settings, Email and services connects the rest), so the card points there instead of asking.
// Pure: every function returns markup. Every piece of text a person typed is escaped here; colours are checked hex
// codes in data-c and painted by the client (ui/colour.js paintColours), never a style attribute.
import { esc } from '../../static/esc.js';
import { fieldHtml } from '../ui/fields.js';
import { faceHtml } from '../ui/face.js';
import { cleanVoice, voiceFrom, voiceName, voiceReply, voiceSign } from './settings.voice.js';
import { CONNECT_LABEL } from '../admin-v2/guide.js'; // the same words as Today's Get started

export const STEPS = Object.freeze(['welcome', 'org', 'voice', 'programs', 'ready']);
const COUNTED = STEPS.length - 2; // the steps between Welcome and Ready
export const GENDERS = Object.freeze([['female', 'Female'], ['male', 'Male'], ['non-binary', 'Non-binary'], ['unsaid', 'Prefer not to say']]);
// the faces a persona can wear (Notionists seeds, ui/face.js); Maithili's is the default (AGENT-GUIDE rule 10)
export const AVATARS = Object.freeze(['maithili', 'meera', 'ananya', 'isha', 'zoya', 'dev', 'arjun', 'karan']);
export const SETTINGS_HREF = '/admin-v3/settings';
export const TODAY_HREF = '/admin-v3/today';
// the last step leads on to the first cohort (first-run test 25 Nov 2026: the assistant ended on Open Today)
export const NEW_COHORT_HREF = '/admin-v3/settings#cohort-new';

const TICK = '<svg class="su-tick" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="m5 10.5 3.2 3.2L15 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="7" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="10" cy="17" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

/** The time zone in words: { z, city, long, off } for an IANA name, as the browser says it now. */
export function zoneBits(z, now = new Date()) {
  const part = (o) => {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: z, ...o }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value || '';
    } catch {
      return '';
    }
  };
  const off = part({ timeZoneName: 'shortOffset' }).replace('GMT', 'UTC') || 'UTC';
  return { z, city: String(z).split('/').pop().replace(/_/g, ' '), long: part({ timeZoneName: 'long' }), off };
}
// old names some browsers still give, to the names people know
const ALIAS = Object.freeze({ 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Rangoon': 'Asia/Yangon', 'Europe/Kiev': 'Europe/Kyiv' });
export const zoneName = (z) => ALIAS[z] || z || 'UTC';

/** The time zones that match a search (city, area, long name or offset), at most `max`. */
export function zoneHits(all, q, max = 40) {
  const t = String(q || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const list = t ? all.filter((z) => `${z.z} ${z.city} ${z.long} ${z.off}`.toLowerCase().includes(t)) : all;
  return list.slice(0, max);
}

const progress = (step) => {
  const n = Math.min(step, COUNTED);
  return `<div class="su-prog" role="progressbar" aria-label="Setup" aria-valuemin="1" aria-valuemax="${COUNTED}" aria-valuenow="${n}">${Array.from({ length: COUNTED }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div><p class="su-of">Step ${n} of ${COUNTED}</p>`;
};
// Back, and Continue as the form's submit button (the form checks itself, then moves on)
const nav = (next = 'Continue') =>
  `<div class="su-nav"><button type="button" class="p-button su-btn" data-go="back">Back</button><button type="submit" class="p-button p-button-primary su-btn" data-go="next">${esc(next)}</button></div>`;
const card = (inner, cls = '') => `<section class="su-card${cls ? ` ${cls}` : ''}" data-ctx="setup" aria-labelledby="su-h">${inner}</section>`;
const head = (title, lead) => `<h1 class="su-h" id="su-h" tabindex="-1">${esc(title)}</h1>${lead ? `<p class="su-lead">${esc(lead)}</p>` : ''}`;
const problemP = (p) => (p ? `<p class="su-problem" role="alert">${esc(p)}</p>` : '');

function welcome(S) {
  const who = S.me?.name ? `Signed in as ${S.me.name}, an owner` : 'Signed in as an owner';
  return card(`<span class="su-mark" data-c="${esc(S.brand)}">${MARK}</span>${head('Let’s set up your organisation', `${COUNTED} short steps. Everything here can be changed later in Settings.`)}
<ul class="su-check"><li>${TICK}<span>${esc(who)}</span></li><li>${TICK}<span>Your data is connected</span></li></ul>
<div class="su-nav"><button type="button" class="su-later" data-act="later">Not now</button><button type="button" class="p-button p-button-primary su-btn" data-go="next">Start</button></div>`, 'su-hello');
}

function org(S) {
  const f = (d) => fieldHtml(d);
  return card(`${progress(1)}${head('Your organisation', 'This name shows on every page and email.')}
<form class="su-form" id="su-orgf" novalidate>
${f({ id: 'su-oname', label: 'Organisation name', value: S.org.name })}
${f({ id: 'su-oshort', label: 'Short name', help: 'Used in small places, like the sidebar foot', optional: true, value: S.org.short })}
${f({ id: 'su-osite', label: 'Website', kind: 'url', optional: true, value: S.org.site })}
<p class="su-label" id="su-brand-l">Colour</p><p class="su-note">Your main buttons and accents. Pick one, or choose any colour and paste a hex code.</p>
<div id="su-brand" class="su-col"></div>
${problemP(S.problem)}
${nav('Continue')}
</form>`);
}

/** How a message will read, signed by the voice being chosen. */
export function voicePreview(v, orgName) {
  const c = cleanVoice({ ...v, org: orgName || v.org });
  const face = c.mode === 'persona' ? faceHtml({ uid: c.face }, { size: 40, cls: 'su-pface' }) : `<span class="su-pmark${c.mode === 'own' ? ' su-pme' : ''}" aria-hidden="true"></span>`;
  const sign = c.mode === 'org' ? esc(c.org) : `${esc(voiceName(c))}<br><span>${esc(c.org)}</span>`;
  return `<div class="su-prev" id="su-prev" aria-live="polite"><p class="su-prev-k">How it reads</p><div class="su-prev-line">${face}<span>${esc(voiceReply(c))}</span></div>
<div class="su-prev-mail"><p>Thank you for applying. We read every application and will write again soon.</p><p class="su-prev-sig">${sign}</p></div><p class="su-prev-from">From: ${esc(voiceFrom(c))}</p></div>`;
}

function voice(S) {
  const v = S.voice;
  const opt = (k, t, d) => `<button type="button" role="radio" class="su-vopt" aria-checked="${v.mode === k}" data-vmode="${k}"><b>${esc(t)}</b><small>${esc(d)}</small></button>`;
  const persona =
    v.mode !== 'persona'
      ? ''
      : `<div class="su-vbox">${fieldHtml({ id: 'su-pname', label: 'Persona name', help: 'Maithili is our suggestion. Any name works.', value: v.name })}
<p class="su-label" id="su-g-l">Gender</p><div class="su-seg" role="radiogroup" aria-labelledby="su-g-l">${GENDERS.map(([g, t]) => `<button type="button" role="radio" aria-checked="${v.gender === g}" data-gender="${g}">${esc(t)}</button>`).join('')}</div>
<p class="su-label" id="su-a-l">Face</p><div class="su-avs" role="radiogroup" aria-labelledby="su-a-l">${AVATARS.map((n, i) => `<button type="button" role="radio" aria-checked="${v.face === n}" data-av="${n}" aria-label="Face ${i + 1}">${faceHtml({ uid: n }, { size: 40 })}</button>`).join('')}</div></div>`;
  const own = v.mode !== 'own' ? '' : `<div class="su-vbox">${fieldHtml({ id: 'su-own', kind: 'name', label: 'Your name as people should see it', value: v.ownName })}</div>`;
  return card(`${progress(2)}${head('Who signs your messages?', 'Optional. Pick what feels right; you can change it any time.')}
<form class="su-form" id="su-voicef" novalidate>
<div class="su-vopts" role="radiogroup" aria-label="Who signs">${opt('persona', 'Use a persona', 'A warm, steady name for every message')}${opt('own', 'Use my own name', 'Messages come from you')}${opt('org', 'Just the organisation name', 'No person, only the organisation')}</div>
${persona}${own}${voicePreview(v, S.org.name)}
${problemP(S.problem)}
${nav('Continue')}
</form>`);
}

/** One program row: its live Tonal pill, the colour button, the remove button; the picker opens under it. */
export function programRow(p, i, open) {
  return `<li class="su-trow" data-ctx="program" data-prog="${i}"><div class="su-trh"><span class="pt-tag pt-tone su-pill" data-tone="${esc(p.colour)}">${esc(p.name)}</span><button type="button" class="su-colbtn" data-tcol="${i}" aria-expanded="${open}" aria-label="Colour for ${esc(p.name)}"><i data-c="${esc(p.colour)}"></i>Colour</button><button type="button" class="su-x" data-rm="${i}" aria-label="Remove ${esc(p.name)}"><svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>${open ? `<div class="su-tcp" id="su-tcp"></div>` : ''}</li>`;
}

function programs(S) {
  const z = zoneBits(S.zone);
  const detected = !S.zoneSet;
  const list = !S.tzOpen ? '' : `<div class="su-tz"><input id="su-tzq" class="pt-finput su-tzq" placeholder="Search a city or offset, like Berlin or UTC+1" aria-label="Search time zones" aria-controls="su-tzl" autocomplete="off" spellcheck="false"><div class="su-tzl" role="listbox" aria-label="Time zones" id="su-tzl"></div></div>`;
  return card(`${progress(3)}${head('Your tracks', 'What people apply to, like Technical or Governance. Give each a colour. Each new cohort starts with these tracks.')}
<ul class="su-trows" aria-label="Tracks">${S.programs.map((p, i) => programRow(p, i, S.tOpen === i)).join('')}</ul>
${S.programs.length ? '' : '<p class="su-note">No tracks yet. Add the first one.</p>'}
<form id="su-trackf" class="su-add" novalidate><input id="su-tin" class="pt-finput" placeholder="Add a track" aria-label="Add a track" maxlength="40" autocomplete="off"><button type="submit" class="p-button su-btn">Add</button></form>
${problemP(S.problem)}
<p class="su-label">Time zone</p><div class="su-zone"><div><b>${esc(z.z)}</b><small>${esc(z.long || z.city)}, ${esc(z.off)}${detected ? (S.zoneFrom === 'org' ? ', as saved' : ', detected') : ''}</small></div><button type="button" class="p-button su-btn" data-act="tz" aria-expanded="${S.tzOpen}" aria-controls="su-tzl">${S.tzOpen ? 'Close' : 'Change'}</button></div>${list}
<form id="su-progf" novalidate>${nav('Continue')}</form>`);
}

/** The time zone list for a search. */
export function zoneListHtml(hits, current) {
  if (!hits.length) return '<p class="su-note su-tzn">No time zone matches. Try a city name.</p>';
  return hits.map((z) => `<button type="button" role="option" aria-selected="${z.z === current}" data-zone="${esc(z.z)}"><b>${esc(z.city)}</b><small>${esc(z.z)}</small><span>${esc(z.off)}</span></button>`).join('');
}

function ready(S) {
  const v = cleanVoice({ ...S.voice, org: S.org.name });
  const rows = [
    ['Organisation', esc(S.org.name || 'Not set')],
    ['Colour', `<span class="su-sw" data-c="${esc(S.brand)}"></span>${esc(S.brand)}`],
    ['Signs as', esc(voiceSign(v))],
    ['Tracks', S.programs.length ? S.programs.map((p) => `<span class="pt-tag pt-tone" data-tone="${esc(p.colour)}">${esc(p.name)}</span>`).join('') : 'None yet'],
    ['Time zone', esc(S.zone)],
  ];
  return card(`<span class="su-mark" data-c="${esc(S.brand)}">${MARK}</span>${head('You are ready', `${S.org.name || 'Your organisation'} is set up. Here is what is on.`)}
<ul class="su-check su-sum">${rows.map(([k, h]) => `<li>${TICK}<span>${esc(k)}</span><b>${h}</b></li>`).join('')}</ul>
${S.saveNote ? `<p class="su-problem" role="alert">${esc(S.saveNote)}</p>` : ''}
<p class="su-note">${esc(CONNECT_LABEL)} in <a href="${SETTINGS_HREF}#s-services" class="su-a">Settings</a>, under Services.</p>
<p class="su-note">Next, create your first cohort: its name, tracks, seats and dates.</p>
<div class="su-nav"><button type="button" class="p-button su-btn" data-go="back">Back</button><a class="p-button su-btn" href="${TODAY_HREF}" data-act="today">Go to Today</a><a class="p-button p-button-primary su-btn" href="${NEW_COHORT_HREF}" data-act="open">Create your first cohort</a></div>`, 'su-hello');
}

/** The whole card for the step. S: { step, me, org, brand, voice, programs, tOpen, zone, zoneSet, zoneFrom, tzOpen, problem, saveNote }. */
export function screenHtml(S) {
  const s = STEPS[S.step] || 'welcome';
  if (s === 'org') return org(S);
  if (s === 'voice') return voice(S);
  if (s === 'programs') return programs(S);
  if (s === 'ready') return ready(S);
  return welcome(S);
}

export const pageHtml = (S) => `<div class="su" data-step="${esc(STEPS[S.step] || 'welcome')}">${screenHtml(S)}</div>`;
export const loadingHtml = () => '<div class="su" aria-busy="true"><h1 class="vh">Setup assistant</h1><p class="su-note">Loading</p></div>';
/** The review words kept on a link back to Today, without firstrun (so putting the assistant off never loops). */
export function withoutFirstRun(search) {
  const q = new URLSearchParams(search || '');
  q.delete('firstrun');
  const t = q.toString();
  return t ? `?${t}` : '';
}
export const ONLY_ADMIN = 'The setup assistant is for an admin. Ask an admin.';
