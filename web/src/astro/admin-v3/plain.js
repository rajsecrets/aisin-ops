// A server message is shown to people only when it is a plain sentence: more than one word, ends with a full stop,
// question mark or exclamation mark, and has no code words in it. Anything else (a code such as "internal" or
// "not-found", a stack word, a function name) gets the page's own words. One filter for every Admin v3 page that
// shows an error (the same rule people.client.js always had).
export const plain = (m, fallback = '') =>
  typeof m === 'string' && m.length <= 300 && /\s/.test(m) && /[.!?]$/.test(m.trim()) && !/\b(function|undefined|TypeError|firebase|functions\/|internal)\b/i.test(m) ? m.trim() : fallback;

// The one line every page shows to someone who does not hold the power it needs (the same words Certificates, Impact,
// Orgs and Alumni use). No "Try again": trying again cannot give a person a power.
export const needPower = (name) => `You need the ${name} power for this. Ask an admin.`;

const escText = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The page that stands in for one the person may not open: a hidden title (so the page still has its h1), then the
// plain line. For pages that have no message of their own.
export const gateHtml = (title, line) => `<div class="ax-inner"><h1 class="vh" tabindex="-1">${escText(title)}</h1><div class="ax-group ax-empty" role="alert"><p>${escText(line)}</p></div></div>`;

// Keeping Tab inside an open sheet: given the sheet's visible controls (in order), the control that has focus now
// (null or outside the sheet when focus is elsewhere) and whether Shift is down, the control that must take focus, or
// null when the browser's own step stays inside the sheet. One rule for every sheet that says aria-modal.
export function wrapTab(items, at, shift = false) {
  if (!items.length) return null;
  const i = items.indexOf(at);
  if (i < 0) return shift ? items[items.length - 1] : items[0];
  if (shift && i === 0) return items[items.length - 1];
  if (!shift && i === items.length - 1) return items[0];
  return null;
}
