// AISIN Forms: small pure helpers every Forms screen shares. No DOM, no clock: the views and node --test use them.
//   esc(s)                       text for HTML, always (answers are free text from anyone; review F5)
//   icon(name)                   a 24 x 24 line icon (the suite kit's set)
//   when(ms, now)                "Fri 13 Nov, 9:00 pm" in the viewer's zone; the year only when it is not this year
//   localInput(ms) / fromInput   'YYYY-MM-DDTHH:MM' values for a local day and time
//   plural(n, word)

import { TABLE } from '../../../../shared/sites.js';
import { reviewAllowed, testHostsOf } from '../suite/review.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

const P = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M6 12v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  form: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  download: '<path d="M12 4v11M8 11l4 4 4-4"/><path d="M5 19h14"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
};
export const icon = (name, cls = '') => `<svg class="fx-ic${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;

const DAY = 86400000;
export function when(ms, now = Date.now(), zone) {
  if (ms == null) return '';
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  const opt = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, ...(sameYear ? {} : { year: 'numeric' }), ...(zone ? { timeZone: zone } : {}) };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-IN', opt).formatToParts(d).map((p) => [p.type, p.value]));
  const t = `${parts.hour}:${parts.minute} ${String(parts.dayPeriod || '').toLowerCase()}`.trim();
  return `${parts.weekday} ${parts.day} ${parts.month}${parts.year ? ` ${parts.year}` : ''}, ${t}`;
}
export const daysLeft = (ms, now) => (ms == null ? null : Math.max(0, Math.ceil((ms - now) / DAY)));
const pad = (n) => String(n).padStart(2, '0');
export function localInput(ms) {
  if (ms == null) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** "Mon 5 Jan 2027, 10:00 am" for a local "YYYY-MM-DDTHH:MM" value, or "No date" (the Settings date buttons) */
export function whenWords(local) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(String(local || ''));
  if (!m) return 'No date';
  const d = new Date(`${m[1]}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return 'No date';
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/,/g, '');
  const h = +m[2];
  return `${day}, ${h % 12 || 12}:${m[3]} ${h < 12 ? 'am' : 'pm'}`;
}
/** "10:00 am" (the calendar's time words) to "10:00"; '' when empty or unclear */
export function time24(words) {
  const m = /^(\d{1,2}):(\d{2}) (am|pm)$/.exec(String(words || ''));
  if (!m) return '';
  let h = +m[1] % 12;
  if (m[3] === 'pm') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}
export const fromInput = (v) => {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

/** 128 random bits, base64url: the answer's idempotency key (review F3) */
export function newClientId(cryptoObj = globalThis.crypto) {
  const b = new Uint8Array(16);
  cryptoObj.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** the one sentence for a failed call, chosen by its code: SDK, network and server text never reach the screen */
export function plainError(code, reason) {
  if (['unavailable', 'deadline-exceeded', 'offline'].includes(code)) return 'No connection. Try again in a moment.';
  if (code === 'unauthenticated') return 'Sign in first.';
  if (code === 'permission-denied') return 'You do not have access to this.';
  if (code === 'not-found') return 'This form does not exist.';
  if (code === 'resource-exhausted') return 'Too many tries from here just now. Wait a few minutes and try again.';
  if (code === 'invalid-argument') return 'Some answers need a look.';
  if (code === 'failed-precondition') return reason === 'closed' ? 'This form has closed. Your answers stay on this device.' : 'This cannot be done right now.';
  return 'Something went wrong. Try again.';
}

/** words for the server's answer codes (logic.js checkSubmission) */
export const ERRORS = {
  required: 'This one needs an answer.',
  option: 'Choose one of the options.',
  type: 'This answer could not be read.',
  tooLong: 'This is longer than the form allows.',
  tooManyWords: 'This is over the word limit.',
  email: 'Write an email address, like name@example.com.',
  link: 'Enter a link like aisafetyindia.org',
};

/** the Review states run on this computer and on the test hosts of shared/sites.js only (suite/review.js reviewAllowed); every other host, known or not, is live */
export const mockAllowed = (host, table = TABLE) => reviewAllowed(host, testHostsOf(table));

// What the server does not give yet, said plainly to the people who use the live pages (never review words).
export const LATER = Object.freeze({
  responses: 'Each answer as its own row is coming soon. The summary below is live.',
  rules: 'Showing a question only when an earlier answer matches is coming soon.',
  automations: 'Automations are coming soon. Nothing is sent from here.',
});
