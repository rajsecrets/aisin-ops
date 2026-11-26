// AISIN Forms: Show it in the room, the pure markup (mockups/m28-phone-innovation/room.html, approved 25 Nov 2026;
// docs/build/PHONE-PLAN.md section 10). No DOM, no clock: node --test reads it (forms.room.test.mjs).
//
// WIREFRAME (a full screen cover, light; the tab bar and the Now strip hide)
//   Done (44 px, top left)
//   "Scan to sign up" (an event) or "Scan to answer", quiet
//   the form's name, the one large title (its face is set in ui/room.css)
//   one big code of the form's public answer link, on white with its own quiet zone
//   the address, quiet grey
//   the count, big: "42 signed up", and under it "3 in the last minute" from the counts this screen has read
//   Share the link, the one crimson pill, low on the screen
// In landscape the code sits left and the words right (ui/room.css). No value reaches the page without esc().

import { sameSiteLink } from '../ui/link.js';
import { stateWord } from './list.view.js';
import { esc, icon } from './ui.js';

/** how often the screen reads the count (one document read), and how long "the last minute" is */
export const ROOM_POLL_MS = 5000;
export const ROOM_RECENT_MS = 60000;

/** a code on screen is public to the room: only a live form open to anyone with the link */
export const canShowInRoom = (f, now) => !!f && stateWord(f, now) === 'Live' && f.who === 'open';

/**
 * The form's public answer link (the one Copy link gives), only when it is this site's own answer page with the form's
 * id and nothing else: '' for any other address. base: the page's address; origin: the page's origin.
 */
export function roomLink(id, base, origin) {
  if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(String(id))) return '';
  let href = '';
  try {
    href = new URL(`answer?f=${encodeURIComponent(id)}`, base).href;
  } catch {
    return '';
  }
  const ok = sameSiteLink(href, origin);
  if (!ok) return '';
  const u = new URL(ok);
  if (!/\/forms\/answer(\.html)?$/.test(u.pathname) || [...u.searchParams.keys()].join() !== 'f' || u.hash) return '';
  return ok;
}

/** the address as people read it: no https:// */
export const linkWords = (href) => String(href || '').replace(/^https?:\/\//, '');

export const kickerOf = (f) => (f?.kind === 'event' ? 'Scan to sign up' : 'Scan to answer');
export const countWords = (n, f) => (f?.kind === 'event' ? 'signed up' : n === 1 ? 'answer' : 'answers');

/**
 * "3 in the last minute" from the counts this screen has read: [{ t, n }] oldest first. The count a minute ago is the
 * last one read at or before then (the first one when the screen is newer than a minute). '' when nothing came in.
 */
export function recentLine(seen, now) {
  if (!seen?.length) return '';
  const cur = seen[seen.length - 1].n;
  let then = seen[0].n;
  for (const s of seen) if (s.t <= now - ROOM_RECENT_MS) then = s.n;
  const d = cur - then;
  return d > 0 ? `${d} in the last minute` : '';
}

/** keeps only what the last minute needs (one read before it, and those in it) */
export function keepRecent(seen, now) {
  const cut = now - ROOM_RECENT_MS;
  let i = 0;
  while (i + 1 < seen.length && seen[i + 1].t <= cut) i++;
  return seen.slice(i);
}

/** the screen. form: { title, kind }; link: from roomLink ('' draws no code); code: the SVG from ui/qr.js */
export function roomHtml({ form, link, code, count = 0, recent = '' }) {
  const n = Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
  const title = form?.title || 'Untitled form';
  const body = link
    ? `<div class="pt-room-code">${code}</div><p class="pt-room-link">${esc(linkWords(link))}</p>`
    : '<p class="pt-room-none">This form has no link on this site, so there is no code to show.</p>';
  return `<div class="pt-room" role="dialog" aria-modal="true" aria-labelledby="pt-room-t" data-room-root>
<div class="pt-room-bar"><button type="button" class="pt-room-done" data-room="close">Done</button></div>
<div class="pt-room-body">
<p class="pt-room-k">${esc(kickerOf(form))}</p>
<h1 class="pt-room-t" id="pt-room-t">${esc(title)}</h1>
${body}
<p class="pt-room-c"><b data-room-n>${n}</b> <span data-room-w>${esc(countWords(n, form))}</span><span class="pt-room-r" data-room-r>${esc(recent)}</span></p>
</div>
${link ? `<div class="pt-room-dock"><button type="button" class="pt-room-share" data-room="share">${icon('share')}Share the link</button></div>` : ''}
</div>`;
}
