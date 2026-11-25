// The new Admin (v3), Settings: the settings the new pages need (owner approved, 24 Nov 2026). Pure: the defaults,
// the checks, the store and the drawing. settings.prefs.client.js mounts the group into Settings and runs the sheets.
//
//   Seats per track   per cohort, Technical and Governance (Decisions shows "6 of 20 seats" and lets you change it)
//   Saved replies     the replies Email suggests as chips (no AI): a title and the text
//   Form emails       how Forms automations send: sender name, reply-to, quiet hours, a daily limit
//   Docs page         Cream (default) or White
//
// Where it is kept: seats and saved replies live on the server (backend steps 1 and 2, 24 Nov 2026: cohorts/{id}
// .tracks[i].seats, savedReplies/{id}; data/seats.js and data/replies.js). This browser keeps a copy (localStorage,
// PREF_KEYS) so loadPref() stays quick and synchronous: pullFromServer() refreshes the copy, pushSeats() and
// pushReplies() write changes through. Sample mode never reaches the server. Form emails and the Docs page colour are
// not in steps 1 and 2: they stay in this browser only for now. Every value is checked on the way in and on the way out.
import { seatsStore } from './data/seats.js';
import { selectHtml } from '../ui/select.js';
import { stepperHtml } from '../ui/stepper.js';
import { repliesStore } from './data/replies.js';
import { cleanVoice, voiceFrom, voiceName, voiceSign, voiceReply, VOICE_KEY, VOICE_DEFAULT, GENDERS } from './settings.voice.js';

export { voiceFrom, voiceSign, voiceReply };

export const PREF_KEYS = Object.freeze({
  seats: 'aisin.v3.seats',
  replies: 'aisin.v3.savedReplies',
  sending: 'aisin.v3.formSending',
  docsTheme: 'aisin.v3.docsTheme',
  voice: VOICE_KEY,
});

export const TRACKS = Object.freeze(['Technical', 'Governance']);
export const SEATS_DEFAULT = Object.freeze({ Technical: 20, Governance: 15 });
export const SEATS_MAX = 500;
export const REPLY_TITLE_MAX = 60;
export const REPLY_TEXT_MAX = 2000;
export const REPLIES_MAX = 30;
export const THEMES = Object.freeze(['cream', 'white']);

export const REPLIES_DEFAULT = Object.freeze([
  Object.freeze({ id: 'deadline', title: 'When it closes', text: 'Hello {first name}, applications close on {close date}. You can still apply here: {apply link}' }),
  Object.freeze({ id: 'link', title: 'The link to apply', text: 'Hello {first name}, here is the link to apply: {apply link}' }),
  Object.freeze({ id: 'cert', title: 'Certificate', text: 'Hello {first name}, certificates go out after the last class to everyone who came to five of six classes.' }),
]);

export const SENDING_DEFAULT = Object.freeze({ fromName: voiceFrom(VOICE_DEFAULT), replyTo: '', quietFrom: 22, quietTo: 7, dailyLimit: 200 });

const int = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : d;
};
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/i;

/** Seats: { [cohortId]: { Technical, Governance } }, each 1 to SEATS_MAX. */
export function cleanSeats(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [cid, v] of Object.entries(raw)) {
    if (!/^[\w-]{1,80}$/.test(cid) || !v || typeof v !== 'object') continue;
    out[cid] = Object.fromEntries(TRACKS.map((t) => [t, int(v[t], 1, SEATS_MAX, SEATS_DEFAULT[t])]));
  }
  return out;
}
export const seatsFor = (seats, cohortId) => ({ ...SEATS_DEFAULT, ...(cleanSeats(seats)[cohortId] || {}) });

/** Saved replies: [{ id, title, text }], titles unique, at most REPLIES_MAX. */
export function cleanReplies(raw) {
  if (!Array.isArray(raw)) return REPLIES_DEFAULT.map((r) => ({ ...r }));
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    const title = text(r?.title, REPLY_TITLE_MAX);
    const body = text(r?.text, REPLY_TEXT_MAX);
    const id = /^[\w-]{1,40}$/.test(String(r?.id || '')) ? String(r.id) : '';
    if (!title || !body || !id || seen.has(id) || out.length >= REPLIES_MAX) continue;
    seen.add(id);
    out.push({ id, title, text: body });
  }
  return out;
}

/** Form emails: checked sender settings. replyTo may be empty (replies go to the sending address). */
export function cleanSending(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const replyTo = text(r.replyTo, 254);
  return {
    fromName: text(r.fromName, 80) || SENDING_DEFAULT.fromName,
    replyTo: EMAIL.test(replyTo) ? replyTo : '',
    quietFrom: int(r.quietFrom, 0, 23, SENDING_DEFAULT.quietFrom),
    quietTo: int(r.quietTo, 0, 23, SENDING_DEFAULT.quietTo),
    dailyLimit: int(r.dailyLimit, 1, 2000, SENDING_DEFAULT.dailyLimit),
  };
}
export const cleanTheme = (v) => (THEMES.includes(v) ? v : 'cream');

/** The problem with a reply draft, in plain words, or '' when it can be saved. */
export function replyProblem(d, list = []) {
  const title = text(d?.title, REPLY_TITLE_MAX + 1);
  const body = text(d?.text, REPLY_TEXT_MAX + 1);
  if (!title) return 'Give the reply a short title.';
  if (title.length > REPLY_TITLE_MAX) return `Keep the title under ${REPLY_TITLE_MAX} letters.`;
  if (!body) return 'Write the reply.';
  if (body.length > REPLY_TEXT_MAX) return `Keep the reply under ${REPLY_TEXT_MAX} letters.`;
  if (list.some((r) => r.id !== d.id && r.title.toLowerCase() === title.toLowerCase())) return 'A reply with this title is already saved.';
  if (!d.id && list.length >= REPLIES_MAX) return `${REPLIES_MAX} replies are saved. Remove one first.`;
  return '';
}
/** The problem with a sending draft, or ''. */
export function sendingProblem(d) {
  const reply = String(d?.replyTo ?? '').trim();
  if (!String(d?.fromName ?? '').trim()) return 'Give a sender name.';
  if (reply && !EMAIL.test(reply)) return 'The reply-to address does not look right.';
  const lim = Number(d?.dailyLimit);
  if (!Number.isInteger(lim) || lim < 1 || lim > 2000) return 'The daily limit is a whole number from 1 to 2000.';
  return '';
}

const CLEAN = { seats: cleanSeats, replies: cleanReplies, sending: cleanSending, docsTheme: cleanTheme, voice: cleanVoice };

/** Read one setting from a storage (localStorage, or a stand in for tests and sample mode). */
export function loadPref(name, store = globalThis.localStorage) {
  let raw;
  try {
    const s = store?.getItem(PREF_KEYS[name]);
    raw = s == null ? undefined : name === 'docsTheme' ? s : JSON.parse(s);
  } catch {
    raw = undefined;
  }
  return CLEAN[name](raw);
}
export function savePref(name, value, store = globalThis.localStorage) {
  const v = CLEAN[name](value);
  store?.setItem(PREF_KEYS[name], name === 'docsTheme' ? v : JSON.stringify(v));
  return v;
}

// ---------- the server (backend steps 1 and 2) ----------

/** The server track id for a page track name ('Technical' -> 'technical'), from the cohort's tracks list. */
export function trackIdFor(tracks, name) {
  const n = String(name || '').toLowerCase();
  const t = (Array.isArray(tracks) ? tracks : []).find((x) => x?.id === n || String(x?.name || '').toLowerCase().startsWith(n));
  return t?.id || null;
}

/** Refresh this browser's copy of seats (for this cohort) and saved replies from the server. Each part fails alone. */
export async function pullFromServer(cohort, store = globalThis.localStorage, { seats = seatsStore(), replies = repliesStore() } = {}) {
  const out = { seats: false, replies: false };
  if (cohort?.id) {
    try {
      const byId = await seats.loadSeats(cohort.id);
      const mine = {};
      for (const t of TRACKS) {
        const id = trackIdFor(cohort.tracks, t);
        mine[t] = id && Number.isInteger(byId[id]) ? byId[id] : SEATS_DEFAULT[t];
      }
      savePref('seats', { ...loadPref('seats', store), [cohort.id]: mine }, store);
      out.seats = true;
    } catch {
      /* keep the copy */
    }
  }
  try {
    const list = await replies.listReplies();
    savePref('replies', list.map(({ id, title, text: t }) => ({ id, title, text: t })), store);
    out.replies = true;
  } catch {
    /* keep the copy */
  }
  return out;
}

/** Saved replies for Email: the server list when it answers, otherwise this browser's copy. */
export async function loadRepliesLive(store = globalThis.localStorage, opts = {}) {
  await pullFromServer(null, store, opts).catch(() => {});
  return loadPref('replies', store);
}

/** Write the seats that changed (was and next: { Technical, Governance }). Admin only: the store refuses others. */
export async function pushSeats(cohort, was, next, { seats = seatsStore() } = {}) {
  if (!cohort?.id) throw new Error('Pick a cohort first.');
  for (const t of TRACKS) {
    if (was?.[t] === next?.[t]) continue;
    const id = trackIdFor(cohort.tracks, t);
    if (!id) throw new Error(`${t} is not a track of ${cohort.name || 'this cohort'}.`);
    await seats.saveSeats(cohort.id, id, next[t]);
  }
}

/** Write the difference between two reply lists: removed ones are deleted, new or changed ones saved. */
export async function pushReplies(was, next, { replies = repliesStore() } = {}) {
  const before = new Map((was || []).map((r) => [r.id, r]));
  const after = new Map((next || []).map((r) => [r.id, r]));
  for (const id of before.keys()) if (!after.has(id)) await replies.deleteReply(id);
  let order = 0;
  for (const r of next || []) {
    const old = before.get(r.id);
    const o = order++;
    if (!old || old.title !== r.title || old.text !== r.text) await replies.saveReply({ id: r.id, title: r.title, text: r.text, order: o });
  }
}

// ---------- drawing (esc is passed in: src/static/esc.js) ----------

const hour = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'am' : 'pm'}`; // one time format everywhere: 10:00 pm, never 22:00
const chev = '<span class="ax-st-chev"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" stroke-width="2.4"/></svg></span>';

/** The group of rows on the Settings list. P: { cohortName, seats, replies, sending, docsTheme } */
export function groupHtml(esc, P) {
  const row = (key, label, line, end) =>
    `<li class="ax-row plain"><button type="button" class="ax-rowlink pf-open" data-pf="${esc(key)}" aria-haspopup="dialog"><div><b>${esc(label)}</b>${line ? `<p>${esc(line)}</p>` : ''}</div><span class="ax-end"><span>${esc(end)}</span>${chev}</span></button></li>`;
  const s = P.seats;
  const seg = `<span class="pf-seg" role="radiogroup" aria-labelledby="pf-docs-l">${THEMES.map((t) => `<button type="button" role="radio" data-pf-theme="${t}" aria-checked="${P.docsTheme === t}">${t === 'cream' ? 'Cream' : 'White'}</button>`).join('')}</span>`;
  return `<h2 class="ax-gh" id="pf-gh">Pages</h2><ul class="ax-group pf-group" aria-labelledby="pf-gh">
${row('seats', 'Seats per track', P.cohortName ? `For ${P.cohortName}. Decisions counts against these` : 'Decisions counts against these', `Technical ${s.Technical}, Governance ${s.Governance}`)}
${row('replies', 'Saved replies', 'Email suggests these as you reply', `${P.replies.length} saved`)}
${row('voice', 'Who signs messages', 'Every email, reply and thank-you line', voiceFrom(P.voice || VOICE_DEFAULT))}
${row('sending', 'Form emails', 'How automatic emails from Forms go out', P.sending.fromName)}
<li class="ax-row plain"><div><b id="pf-docs-l">Docs page</b><p>The colour of a doc's page</p></div><span class="ax-end">${seg}</span></li>
</ul><p class="pf-where">Seats and saved replies are kept for the whole team. Who signs messages, form emails and the Docs colour are kept in this browser for now.</p>`;
}

const field = (esc, id, label, value, attrs = '') => `<label class="ax-field"><span>${esc(label)}</span><input id="${esc(id)}" value="${esc(value)}" autocomplete="off"${attrs}></label>`;
const err = (esc, msg) => (msg ? `<p class="ax-st-err" role="alert">${esc(msg)}</p>` : '');
const bar = (esc, title, main = '', closeWord = 'Cancel') =>
  `<div class="ax-sheet-bar"><button type="button" class="p-button ax-st-btn" data-pf-act="close">${esc(closeWord)}</button>${main}</div><h2 class="st-ph" tabindex="-1">${esc(title)}</h2>`;

/** One sheet. which: 'seats' | 'replies' | 'reply' | 'sending' | 'voice'. D: the draft and any problem. */
export function sheetHtml(esc, which, P, D = {}) {
  if (which === 'voice') {
    const v = cleanVoice(D.voice || P.voice);
    const opt = (m, label, line) => `<li class="ax-row plain"><label class="pf-radio"><input type="radio" name="pf-v-mode" value="${m}"${v.mode === m ? ' checked' : ''}><span><b>${esc(label)}</b><p>${esc(line)}</p></span></label></li>`;
    const g = { female: 'Female', male: 'Male', 'non-binary': 'Non-binary', unsaid: 'Prefer not to say' };
    return `${bar(esc, 'Who signs messages', '<button type="button" class="p-button p-button-primary ax-st-btn" data-pf-act="save-voice">Save</button>')}
<p class="ax-sheet-lead">Every email, saved reply and thank-you line is signed this way.</p>
<ul class="ax-group ax-sheet-g">${opt('persona', 'A persona', 'One warm name for everyone, like Maithili')}${opt('own', 'My own name', 'Messages carry your name')}${opt('org', 'Only the organisation', 'No person, just the organisation')}</ul>
${field(esc, 'pf-v-name', 'Persona name', v.name, ' maxlength="40"')}
<div class="ax-field"><span id="pf-v-gender-l">Gender</span>${selectHtml({ id: 'pf-v-gender', labelledBy: 'pf-v-gender-l', value: v.gender, options: GENDERS.map((x) => [x, g[x]]) })}</div>
${field(esc, 'pf-v-book', 'Booking link', v.booking, ' type="url" inputmode="url" maxlength="500" spellcheck="false"')}
<p class="ax-sheet-note">Saved replies that offer a call send this link under ${esc(voiceName(v) || v.org)}'s name.</p>
${field(esc, 'pf-v-own', 'My name', v.ownName, ' maxlength="60"')}
${field(esc, 'pf-v-org', 'Organisation', v.org, ' maxlength="80"')}
<p class="ax-sheet-note">Reads as: ${esc(voiceSign(v))}. "${esc(voiceReply(v))}."</p>
${err(esc, D.problem)}`;
  }
  if (which === 'seats') {
    const v = D.seats || P.seats;
    const rows = TRACKS.map(
      (t) =>
        `<li class="ax-row plain"><div><b id="pf-s-${t}">${esc(t)}</b></div><span class="ax-end">${stepperHtml({ id: `pf-seat-${t}`, value: v[t], min: 1, max: SEATS_MAX, unit: 'seat', labelledBy: `pf-s-${t}`, data: { pfSeat: t } })}</span></li>`,
    ).join('');
    return `${bar(esc, 'Seats per track', '<button type="button" class="p-button p-button-primary ax-st-btn" data-pf-act="save-seats">Save</button>')}
<p class="ax-sheet-lead">${esc(P.cohortName ? `For ${P.cohortName}.` : 'For the chosen cohort.')} Decisions shows how many are filled.</p>
<ul class="ax-group ax-sheet-g">${rows}</ul>${err(esc, D.problem)}`;
  }
  if (which === 'replies') {
    const list = P.replies.length
      ? P.replies
          .map(
            (r) =>
              `<li class="ax-row plain"><button type="button" class="ax-rowlink" data-pf-edit="${esc(r.id)}"><div><b>${esc(r.title)}</b><p class="pf-clip">${esc(r.text)}</p></div><span class="ax-end">${chev}</span></button></li>`,
          )
          .join('')
      : '<li class="ax-row plain"><div><p>No saved replies yet.</p></div></li>';
    return `${bar(esc, 'Saved replies', '<button type="button" class="p-button p-button-primary ax-st-btn" data-pf-edit="">New reply</button>', 'Done')}
<p class="ax-sheet-lead">Email shows two or three of these as chips under a message. A click fills the reply; nothing is sent until you press Send.</p>
<ul class="ax-group ax-sheet-g">${list}</ul>`;
  }
  if (which === 'reply') {
    const d = D.reply || { id: '', title: '', text: '' };
    const main = '<button type="button" class="p-button p-button-primary ax-st-btn" data-pf-act="save-reply">Save</button>';
    return `${bar(esc, d.id ? 'Edit reply' : 'New reply', main)}
${field(esc, 'pf-r-title', 'Title', d.title, ` maxlength="${REPLY_TITLE_MAX}"`)}
<label class="ax-field"><span>Reply</span><textarea id="pf-r-text" rows="6" maxlength="${REPLY_TEXT_MAX}">${esc(d.text)}</textarea></label>
<p class="ax-sheet-note">Use {first name}, {close date} or {apply link}; Email fills them in.</p>
${err(esc, D.problem)}
${d.id ? '<div class="ax-sheet-acts"><button type="button" class="p-button ax-st-btn pf-quiet" data-pf-act="remove-reply">Remove this reply</button></div>' : ''}`;
  }
  if (which === 'sending') {
    const d = D.sending || P.sending;
    const hours = (id, sel, label) =>
      selectHtml({ id, label, value: String(sel), options: Array.from({ length: 24 }, (_, h) => [String(h), hour(h)]) });
    return `${bar(esc, 'Form emails', '<button type="button" class="p-button p-button-primary ax-st-btn" data-pf-act="save-sending">Save</button>')}
<p class="ax-sheet-lead">For every automation in Forms. The mail sender itself is set under Mail sender.</p>
${field(esc, 'pf-e-from', 'Sender name', d.fromName, ' maxlength="80"')}
${field(esc, 'pf-e-reply', 'Replies go to', d.replyTo, ' type="email" inputmode="email" spellcheck="false" maxlength="254" placeholder="Same as the sending address"')}
<div class="pf-pair"><span>Quiet from</span>${hours('pf-e-qf', d.quietFrom, 'Quiet from')}<span>until</span>${hours('pf-e-qt', d.quietTo, 'Quiet until')}</div>
<div class="pf-lim"><span id="pf-e-lim-l">At most, emails a day</span>${stepperHtml({ id: 'pf-e-lim', value: d.dailyLimit, min: 1, max: 2000, step: 50, unit: 'email', labelledBy: 'pf-e-lim-l' })}</div>
<p class="ax-sheet-note">Emails due in quiet hours wait until they end.</p>
${err(esc, D.problem)}`;
  }
  return '';
}
