// The next step under every "Ask an admin" line (basics lesson 10, owner 25 Nov 2026: "Ask an admin" with no name, no
// link and no way back is a dead end). Every Admin page says a missing power in one plain line (plain.js needPower and
// the pages' own refusals); this part finds that line once it is drawn and adds, under it:
//   Ask Kavya Rao or Rohit Verma.        the admins, each a Write to them link (mailto), when the page knows them
//   Back to Today                        always, so the person is never stuck
// Who the admins are: the frame's window.aisinShell.admins ([{ name, email }]) when the server gives it; in the sample
// the sample team's admins (team.mock.js). The live server does not list admins to people who are not admins yet
// (firestore.rules staff/{uid}), so on the live site only Back to Today shows until it does.
// Every page loads it with watchGates(document) in its own script (admin-v3/*.astro).
import { esc } from '../../static/esc.js';
import { reviewAllowed } from '../suite/review.js';
import TEAM from './team.mock.js';

export const TODAY_HREF = '/admin-v3/today';
const ASK = /\bAsk an admin\b[^.]*\./;
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

/** The admins a page can name: the frame's list, else the sample's in review mode, else none. Bad entries are dropped. */
export function adminsFor({ shell = globalThis.aisinShell, loc = globalThis.location } = {}) {
  const fromShell = Array.isArray(shell?.admins) ? shell.admins : null;
  let mock = false;
  try {
    mock = !!loc && reviewAllowed(loc.hostname) && new URLSearchParams(loc.search).get('mock') === '1';
  } catch {
    mock = false;
  }
  const list = fromShell || (mock ? TEAM.members.filter((m) => m.role === 'admin') : []);
  return list.filter((a) => a && String(a.name || '').trim() && EMAIL.test(String(a.email || ''))).slice(0, 3);
}

/** "Kavya Rao", "Kavya Rao or Rohit Verma", "A, B or C", each a mailto link. */
function namesHtml(admins) {
  const links = admins.map((a) => `<a class="ax-gate-who" href="mailto:${esc(encodeURIComponent(a.email).replace(/%40/g, '@'))}">${esc(a.name)}</a>`);
  return links.length < 2 ? links.join('') : `${links.slice(0, -1).join(', ')} or ${links[links.length - 1]}`;
}

/** The next step under a gate line: who to ask (when known), and Back to Today. carry: the review words to keep. */
export function gateNextHtml({ admins = [], carry = '' } = {}) {
  const ask = admins.length ? `<span>Ask ${namesHtml(admins)}.</span>` : '';
  return `<p class="ax-gate-next">${ask}<a class="ax-gate-back" href="${esc(TODAY_HREF + carry)}">Back to Today</a></p>`;
}

/** Adds the next step under every drawn "Ask an admin" line in root that does not have one yet. Returns how many. */
export function enhanceGates(root, { admins = adminsFor(), carry = '' } = {}) {
  if (!root?.querySelectorAll) return 0;
  let n = 0;
  for (const p of root.querySelectorAll('p, [role="alert"], [role="status"]')) {
    if (p.closest('.ax-gate-next') || p.dataset.gateNext === '1' || p.querySelector('p')) continue;
    if (!ASK.test(p.textContent || '')) continue;
    p.dataset.gateNext = '1';
    // the names say who to ask, so the bare "Ask an admin." goes; the rest of the line stays as the page wrote it
    if (admins.length && p.childElementCount === 0) p.textContent = (p.textContent || '').replace(ASK, '').trim();
    p.insertAdjacentHTML('afterend', gateNextHtml({ admins, carry }));
    n++;
  }
  return n;
}

/** Watches the page's main area and adds the next step whenever a gate line is drawn. Safe to call twice. */
export function watchGates(doc = globalThis.document) {
  if (!doc?.body || doc.__axGates) return;
  doc.__axGates = true;
  const win = doc.defaultView || globalThis;
  if (win.location?.pathname?.startsWith(TODAY_HREF)) return; // Today is where Back to Today goes
  const carry = () => {
    try {
      const q = new URLSearchParams(win.location.search);
      return reviewAllowed(win.location.hostname) && q.get('mock') === '1' ? `?mock=1${q.get('as') ? `&as=${encodeURIComponent(q.get('as'))}` : ''}` : '';
    } catch {
      return '';
    }
  };
  let queued = false;
  const run = () => {
    queued = false;
    enhanceGates(doc.querySelector('.ax-content') || doc.body, { admins: adminsFor({ shell: win.aisinShell, loc: win.location }), carry: carry() });
  };
  const later = () => {
    if (queued) return;
    queued = true;
    (win.requestAnimationFrame || setTimeout)(run);
  };
  new win.MutationObserver(later).observe(doc.body, { childList: true, subtree: true });
  later();
}
