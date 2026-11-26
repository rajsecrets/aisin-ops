// The new Admin (v3), Organisations, in the Apple look (owner approved 18 Nov 2026, mockups/admin-desk/apple-orgs.src.html,
// with the shared fixes in mockups/admin-desk/REVIEW-APPLE.md: grey at .62, the window scrolls, glass toolbar buttons,
// crimson only for what is happening now and for what needs the owner). Pure string building; every value goes through
// esc() (src/static/esc.js, passed in with useEscape); links go through safeHref.
//
// The data and its rules are admin v2's (admin-v2/orgs.view.js: fromOrg, fromReq, openReqs, approvedAs, missing, check);
// the taps are admin-v3/orgs.client.js. As drawn:
//   the toolbar   Back to Settings, Organisations, "25 on the site, 3 hidden"; then Import the starter list (only while
//                 entries are missing, as in v2) and Add organisation, as glass buttons
//   Asked to be added   each open request: the name, "Kind, City. Sent from the website on 16 Nov", Review
//   In the directory    Name, City, Kind, and a quiet Hidden on a hidden row; right-click shows or hides at once
//   the foot            what hidden means, and that a name opens it for editing
// The parts not drawn here open on the admin v2 page (orgs.client.js reads these hashes): a name #org-<slug> (edit,
// delete), Review #req-<id> (approve, Open in Inbox), Add organisation #new, Import #import, Earlier requests #requests.

import { TYPE } from '../admin-v2/orgs.view.js';
import { siteUrl } from '../../static/site-links.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/orgs.view.js: call useEscape(esc) first');
};

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');

// the v2 page that holds the parts not drawn in the Apple look yet, and the way back
export const V2 = '/admin-v2/orgs';
export const SETTINGS = '/admin-v3/settings';
// the directory lives on the public website, not in this app (a bare /orgs was this app's 404)
export const SITE = '/orgs';
export const siteHref = () => siteUrl(SITE);

/** The query a link carries, so a review state survives the click (only ?mock=1: v2's own states would open sheets). */
export const carry = (mock) => (mock ? '?mock=1' : '');
/** Where each part not drawn here opens. Slugs and ids keep to their own characters, else the plain page. */
export function v2Href(part, id = '', mock = false) {
  const ok = /^[A-Za-z0-9_-]{1,120}$/.test(String(id));
  const hash = part === 'org' || part === 'req' ? (ok ? `#${part}-${id}` : '') : part ? `#${part}` : '';
  return `${V2}${carry(mock)}${hash}`;
}

// the mockup's line drawings (24 grid, stroke)
const P = {
  tray: '<path d="M4 13l2-8h12l2 8v5a1 1 0 01-1 1H5a1 1 0 01-1-1v-5zM4 13h5a3 3 0 006 0h5"/>',
  chev: '<path d="M9 5l7 7-7 7" stroke-width="2.4"/>',
  back: '<path d="M15 5l-7 7 7 7" stroke-width="2.4"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k]}</svg>`;

const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
/** "Mon 16 Nov", in India time */
export const dayShort = (d) => {
  if (!(d instanceof Date) || Number.isNaN(+d)) return '';
  const p = Object.fromEntries(DAY.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}`;
};
const byName = (x, y) => x.name.localeCompare(y.name, 'en', { sensitivity: 'base' });

/**
 * The page's model. data: { orgs: Map(slug, fromOrg), reqs: Map(id, fromReq) }; starter: the starter list;
 * opts: { mock, busy: Set(slug), msg }. The open requests and their order follow v2 (openReqs, newest first).
 */
export function orgsVm(data, starter = [], opts = {}) {
  const orgs = data?.orgs || new Map();
  const reqs = data?.reqs || new Map();
  const all = [...orgs.values()].sort(byName);
  const shown = all.filter((o) => o.status === 'published').length;
  const approved = (r) => all.some((o) => o.submissionId === r.id);
  const open = [...reqs.values()].filter((r) => (r.status === 'new' || r.status === 'in_progress') && !approved(r)).sort((x, y) => (y.at || 0) - (x.at || 0));
  const missing = starter.filter((o) => !orgs.has(o.slug)).length;
  const mock = !!opts.mock;
  return {
    mock,
    sub: `${shown} on the site, ${all.length - shown} hidden`,
    requests: open.map((r) => ({
      id: r.id,
      name: r.orgName || r.name,
      line: [[r.kind, r.city].filter(Boolean).join(', '), r.at ? `Sent from the website on ${dayShort(r.at)}` : 'Sent from the website'].filter(Boolean).join('. '),
      href: v2Href('req', r.id, mock),
      // the phone's one quiet line: the city and the day (declutter review 25 Nov 2026)
      short: [r.city, r.at ? dayShort(r.at) : ''].filter(Boolean).join(', '),
    })),
    earlier: reqs.size - open.length,
    rows: all.map((o) => ({ slug: o.slug, name: o.name, city: o.city, kind: TYPE[o.type] || '', on: o.status === 'published', busy: !!opts.busy?.has(o.slug), href: v2Href('org', o.slug, mock) })),
    // v2 offers the import only while the directory is smaller than the starter list and some of it is missing
    canImport: !!opts.ready && orgs.size < starter.length && missing > 0,
    msg: opts.msg || '',
  };
}

// ---------- the page ----------

function requestRow(r) {
  // no right-click menu here (U91): Copy name was its only item, and a request is reviewed in the Inbox, not on this row
  return `<li class="ax-row"><div class="ax-og-req"><i aria-hidden="true">${ic('tray')}</i><div><b>${esc(r.name)}</b><p><span class="ax-og-long">${esc(r.line)}</span>${r.short ? `<span class="ax-og-short" aria-hidden="true">${esc(r.short)}</span>` : ''}</p></div></div></li>`;
}

function requests(vm) {
  const rows = vm.requests.map(requestRow);
  if (vm.earlier) rows.push(`<li class="ax-row plain"><div><b>Earlier requests</b><p>Approved, done or spam</p></div><span class="ax-end">${esc(vm.earlier)}</span></li>`);
  const body = rows.length ? rows.join('') : '<li class="ax-empty">Nobody is waiting. Requests arrive from the add-organisation form on the website.</li>';
  return `<h2 class="ax-gh ax-og-first" id="ax-og-req">Asked to be added</h2><ul class="ax-group" aria-labelledby="ax-og-req">${body}</ul>`;
}

/** The last cell of a row: blank when the organisation is on the site (normal says nothing), a quiet "Hidden" when it
 *  is not, "Saving" while a change goes to the server. Showing and hiding is in the row's right-click menu (declutter
 *  review 25 Nov 2026: 24 black switches were the heaviest thing on the page). */
export function stateHtml(r) {
  if (r.busy) return '<span class="ax-og-hid" aria-busy="true">Saving</span>';
  return r.on ? '' : '<span class="ax-og-hid">Hidden</span>';
}

function directory(vm) {
  const head = '<li class="ax-og-tr ax-og-h" aria-hidden="true"><span>Name</span><span>City</span><span>Kind</span><span></span></li>';
  const rows = vm.rows.map(
    (r) =>
      `<li class="ax-og-tr${r.on ? '' : ' off'}" data-ctx="org" data-slug="${esc(r.slug)}" data-on="${r.on ? 1 : 0}" tabindex="0" aria-label="${esc(`${r.name}, ${r.on ? 'on the site' : 'hidden from the site'}. Right-click or Shift F10 to show or hide`)}"><span class="ax-og-name">${esc(r.name)}</span><span>${esc(r.city)}</span><span>${esc(r.kind)}</span><span>${stateHtml(r)}</span></li>`,
  );
  const body = rows.length ? head + rows.join('') : '<li class="ax-empty">The directory is empty.</li>';
  return `<h2 class="ax-gh" id="ax-og-dir">In the directory<span>${esc(vm.rows.length)}</span></h2><ul class="ax-group ax-og-table" aria-labelledby="ax-og-dir">${body}</ul>`;
}

/** The page inside the frame's main area. */
export function renderOrgs(vm) {
  need();
  const say = `<p class="ax-og-say${vm.msg ? '' : ' vh'}" role="status">${esc(vm.msg)}</p>`;
  const foot = `<p class="ax-og-foot">A hidden organisation stays here but does not show on the website. <a href="${esc(siteHref())}" target="_blank" rel="noopener">See the directory on the website</a></p>`;
  return `<div class="ax-inner ax-og"><h1 class="vh" id="ax-og-h" tabindex="-1">Organisations</h1>${requests(vm)}${directory(vm)}${say}${foot}</div>`;
}

/** The toolbar's buttons: Import the starter list (while missing) as a glass capsule, then Add organisation, the one main button. */
export function barHtml(vm) {
  need();
  // Add, edit and Import are not in the new Admin yet, and it never opens the old one (owner, 19 Nov 2026)
  return '';
}

/** Back to Settings, before the title, as drawn. */
export function backHtml(mock) {
  need();
  return `<a class="ax-og-back" href="${esc(safeHref(`${SETTINGS}${carry(mock)}`))}">${ic('back')}<span>Settings</span></a>`;
}

/** After each draw: Back before the title, the line beside it (the frame's #ax-sub), the buttons before search. */
export function afterDraw(vm, root) {
  const doc = root?.ownerDocument;
  if (!doc) return;
  const title = doc.querySelector('.ax-bar .ax-title');
  // the frame draws one Back arrow on every depth 2 page (#ax-back); this own Back stays only where it does not
  if (title && !doc.getElementById('ax-og-back') && !doc.getElementById('ax-back')) {
    const b = doc.createElement('span');
    b.id = 'ax-og-back';
    b.innerHTML = backHtml(vm?.mock);
    title.before(b);
  }
  const sub = doc.getElementById('ax-sub');
  if (sub) sub.textContent = vm?.sub || '';
  const tools = doc.getElementById('v2-topr');
  if (!tools) return;
  let slot = doc.getElementById('ax-og-bar');
  if (!slot) {
    slot = doc.createElement('div');
    slot.id = 'ax-og-bar';
    slot.className = 'ax-og-bar';
    tools.before(slot);
  }
  slot.innerHTML = vm ? barHtml(vm) : '';
}

export function renderLoading() {
  return '<div class="ax-inner ax-og" aria-busy="true"><h1 class="vh">Organisations</h1><p class="ax-group ax-empty" role="status">Loading the directory</p></div>';
}

/** A gate or an error, with the way to the v2 page. */
export function renderMessage(text, mock = false) {
  need();
  return `<div class="ax-inner ax-og"><h1 class="vh" id="ax-og-h" tabindex="-1">Organisations</h1><div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p></div></div>`;
}
