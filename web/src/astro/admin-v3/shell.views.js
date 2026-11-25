// The new Admin (v3), the Apple look: the drawing of the frame. Owner approved 18 Nov 2026, mockups/admin-desk/e-apple.
// Plugged into admin-v2/shell.js mountShell({ views }): sign-in, the team check, powers, the cohort switch, search and
// the menus are the same code; only the HTML is new. The ids and data attributes that code wires to are kept:
//   v2-qb (search), v2-swb (cohort switch), v2-meb (Me menu), v2-pqb (search in the toolbar), v2-cob (phone cohort),
//   .v2-nv[data-key] with its .v2-n count (badges are patched in place).
// The Apps group (docs/build/ADMIN-V3-APPS-PLAN.md): a quiet header and one row per suite app that works today. Its
// rows carry data-app, never data-key: they are not sections of the Admin, so the shell patches no badge onto them.
// Pure: no DOM, no clock. Every value goes through deps.esc.
import { NAV, PAGES, navFor, hrefFor, roleLine, carryQuery, carryHref, V3_PREFIX, meSheetHtml as coreMeSheetHtml } from '../admin-v2/shell.js';
import { iconSvg } from '../ui/icons.js';

// Sections that exist only in the new Admin. The shell's NAV (shared with the old Admin, which must not change) does not
// list them, so the sidebar adds them here, with the same rule for who may see a row (powers and scope as in NAV).
const V3_NAV = Object.freeze([
  ...NAV,
  { key: 'impact', label: 'Impact', icon: 'chart-column', group: 'org', scope: 'all', powers: ['analytics'] },
  // the cohort's Library (docs/build/LIBRARY-PLAN.md): the readings and questions beside the classes, with the Classes power
  { key: 'library', label: 'Library', icon: 'files', group: 'cohort', scope: 'cohort', powers: ['sessions', 'attendance'] },
  // the Suite's Calendar with Meet inside it (docs/build/CALENDAR-PLAN.md), for the whole team
  { key: 'calendar', label: 'Calendar', icon: 'clock', group: 'org', scope: 'all', powers: null },
]);

// the mockup's own line drawings (mockups/admin-desk/e-apple.src.html), stroke icons on a 24 grid
const PATHS = {
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  inbox: '<path d="M4 13l2-8h12l2 8v5a1 1 0 01-1 1H5a1 1 0 01-1-1v-5zM4 13h5a3 3 0 006 0h5"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5M16 5.5a3 3 0 010 5.5M18 14c2 .6 3 2.3 3 5"/>',
  applications: '<path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5"/>',
  groups: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
  sessions: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  feedback: '<path d="M5 5h14v10H10l-5 4z"/>',
  certificates: '<circle cx="12" cy="10" r="5"/><path d="M9 14l-1 7 4-2 4 2-1-7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
  find: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  chev: '<path d="M7 10l5 5 5-5"/>',
  // the suite apps, as grey line drawings (in the Admin an app has no colour tile: MINIMALISM-GUIDE.md, part 4)
  docs: '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  forms: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="M12.5 9.5h4"/><circle cx="8.5" cy="14.5" r="1.4"/><path d="M12.5 14.5h4"/>',
  meet: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  slides: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 13v-2M12 13V8M16 13v-3M12 17v4M9 21h6"/>',
};
PATHS.email = PATHS.inbox;
PATHS.impact = '<path d="M4 19V9M10 19V5M16 19v-7M21 19H3"/>';
PATHS.hackathons = '<path d="M13 3L5 13h6l-1 8 8-10h-6z"/>';
PATHS.updown = '<path d="M8 10l4-4 4 4M8 14l4 4 4-4"/>';
// the marks of a cohort's steps: done, here now, not reached yet
PATHS.stepdone = '<path d="M6.5 12.5l3.5 3.5 7.5-8"/>';
PATHS.stepnow = '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>';
PATHS.steplater = '<circle cx="12" cy="12" r="3.5"/>';
export const svg = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[k] || ''}</svg>`;

// ---------- the apps of the suite (docs/build/ADMIN-V3-APPS-PLAN.md) ----------
// stage: 'live' the app works today (a menu row, and a link on the Apps page); 'coming' designed and approved, not
// built (the quiet word Coming on the Apps page, no menu row); 'candidate' not approved yet (shown nowhere).
// href is the app's own page on this site; only a live app has one. The one list both the menu and the page read.
export const APPS = Object.freeze(
  [
    { key: 'docs', name: 'Docs', line: 'Class docs your groups write together', stage: 'live', href: '/docs' },
    { key: 'forms', name: 'Forms', line: 'Make a form, share it, read the answers', stage: 'live', href: '/forms/' },
    // Email is a page of the Admin itself (the inbox page): it opens in the same tab, and its menu row is a section row
    { key: 'email', name: 'Email', line: 'Every letter, reminder and reply, in one inbox', stage: 'live', href: '/admin-v3/inbox', inside: true },
    { key: 'meet', name: 'Meet', line: 'Find a time that suits everyone', stage: 'coming' },
    { key: 'slides', name: 'Slides', line: 'Live polls and questions for a room', stage: 'live', href: '/slides/', power: 'forms' },
    { key: 'library', name: 'Library', line: 'Readings beside the class', stage: 'candidate' },
    { key: 'projects', name: 'Projects', line: 'From team to showcase', stage: 'candidate' },
    { key: 'advising', name: 'Advising', line: 'The advisor sees the journey', stage: 'candidate' },
    { key: 'people', name: 'People', line: 'Find someone, privately', stage: 'candidate' },
    { key: 'groupkit', name: 'Group kit', line: 'Our playbook, their cohort', stage: 'candidate' },
  ].map((a) => Object.freeze(a)),
);
// an app's address is always a page of this site: a path starting with one "/" (never "//", a scheme or javascript:)
const ownPath = (href) => /^\/(?![/\\])/.test(String(href || ''));
export const isLive = (app) => !!app && app.stage === 'live' && ownPath(app.href);
// where a live app opens: its own page, with the sample switch in review mode (each app has its own ?mock=1 sample
// and drops the switch on the live site by itself). An app that is not live has no address.
export const appHref = (app, mock) => (isLive(app) ? `${app.href}${mock ? '?mock=1' : ''}` : '');
// the Apps page of the Admin
export const appsHomeHref = (review, cohortId) => `${V3_PREFIX}apps${carryQuery(review || {}, cohortId)}`;
// The Suite cell of the sidebar opens the first live app (Docs), not the Apps page: that page listed Docs, Forms and
// Email again right beside the sidebar rows that list them (M7, approved 24 Nov 2026: the sidebar is the list).
export const suiteHref = (review, cohortId) => {
  const first = APPS.find((a) => isLive(a) && !a.inside);
  return first ? carryHref(first.href, review || {}, cohortId) : appsHomeHref(review, cohortId);
};

// Is this page the app's own? The row whose address is a prefix of the page's path (/docs, /docs/doc, /docs/<id>; /forms/,
// /forms/build ...). Trailing slashes and a trailing .html are ignored, and /docs never matches /docsx.
export function appHere(app, path) {
  if (!app || !app.href) return false;
  const base = String(app.href).replace(/[?#].*$/, '').replace(/\/+$/, '');
  const here = String(path || '').replace(/[?#].*$/, '').replace(/\.html$/, '').replace(/\/+$/, '');
  return !!base && (here === base || here.startsWith(`${base}/`));
}

// the Apps group: one row per live app. Docs and Forms are pages of the suite and open in the same tab, like Email; the
// row of the page the person is on is selected (suite plan, section A).
// allowed: the keys of the sections this person may open (navFor). An app that has a section of the same name in NAV
// (Docs, Forms) follows the same power rule as every other row; with no list given every live app is drawn.
export function appsGroupHtml(m, deps, allowed = null) {
  // power: an app with no section of its own (Slides) follows another app's power (the team that makes forms)
  const apps = APPS.filter((a) => isLive(a) && !a.inside && (!allowed || !NAV.some((n) => n.key === (a.power || a.key)) || allowed.has(a.power || a.key)));
  if (!apps.length) return '';
  const row = (a) => {
    const on = appHere(a, m.path);
    return `<a class="p-sidebar-row v2-nv${on ? ' p-selected' : ''}" href="${deps.esc(appHref(a, !!m.review?.mock))}" data-app="${deps.esc(a.key)}"${on ? ' aria-current="page"' : ''}><span class="ax-dot" aria-hidden="true"></span><span class="ax-l">${deps.esc(a.name)}</span></a>`;
  };
  return apps.map(row).join('');
}

// the sidebar, from the structure agreed on 20 Nov 2026 (docs/build/ADMIN-V3-MENU-PLAN.md): Today and People, the chosen
// cohort's five, the Suite (Docs, Forms, then Email, which is the inbox page), then Settings
export const TOP = Object.freeze(['today', 'people', 'impact']);
export const SUITE = Object.freeze(['inbox', 'calendar']);
export const COHORT = Object.freeze(['applications', 'groups', 'sessions', 'library', 'feedback', 'certificates']);
export const END = Object.freeze(['settings']);
export const LABEL = Object.freeze({ groups: 'Groups', sessions: 'Classes', inbox: 'Email' }); // one word for a class everywhere (review, 18 Nov) // shorter words where the mockup uses them

export function badgeHtml(b, esc) {
  if (!b || !b.urgent || !Number.isFinite(b.n) || b.n <= 0) return '';
  return `<span class="p-sidebar-detail v2-n"><span aria-hidden="true">${esc(b.n)}</span><span class="vh">, ${esc(`${b.n} waiting`)}</span></span>`;
}

// pages with no row of their own light up the row they are reached from (Organisations from Settings, and so on)
export const PARENT = Object.freeze({ orgs: 'settings', team: 'settings', analytics: 'settings', decisions: 'applications', alumni: 'people', setup: 'settings' });

// Where a cohort stands among its five pages, from its status word (shared/logic/cohort.js: Planning, Applications
// open, Reviewing, Onboarding, Running, Closing, Closed, Archived; 'open' and 'closed' are the old words). Pure: no
// clock. now: the step the cohort is in; done: the steps behind it. An unknown word marks nothing.
const STEP_NOW = Object.freeze({
  open: 'applications', 'Applications open': 'applications', Reviewing: 'applications', Onboarding: 'groups', Running: 'sessions', Closing: 'feedback',
});
const ALL_DONE = Object.freeze(['Closed', 'Archived', 'closed']);
export function stepsOf(status) {
  if (ALL_DONE.includes(status)) return { now: '', done: [...COHORT] };
  const now = STEP_NOW[status] || '';
  return { now, done: now ? COHORT.slice(0, COHORT.indexOf(now)) : [] };
}
/** The mark a cohort page wears in place of an icon, with its words for a screen reader. '' when nothing is known. */
function stepMark(key, steps) {
  if (!steps || (!steps.now && !steps.done.length) || !COHORT.includes(key)) return null;
  if (steps.done.includes(key)) return { cls: 'done', icon: 'stepdone', say: ', done' };
  if (steps.now === key) return { cls: 'now', icon: 'stepnow', say: ', the cohort is here' };
  return { cls: 'later', icon: 'steplater', say: '' };
}

function rowHtml(item, m, deps, steps = null) {
  const here = item.key === m.active;
  const on = here || PARENT[m.active] === item.key;
  const label = LABEL[item.key] || item.label;
  const mark = stepMark(item.key, steps);
  const icon = `<span class="ax-dot${mark ? ` ${mark.cls}` : ''}" aria-hidden="true"></span>`;
  return `<a class="p-sidebar-row v2-nv${on ? ' p-selected' : ''}" href="${deps.esc(hrefFor(item.key, m.review, m.cohort?.id))}" data-key="${deps.esc(item.key)}"${here ? ' aria-current="page"' : ''}>${icon}<span class="ax-l">${deps.esc(label)}</span>${mark?.say ? `<span class="vh">${mark.say}</span>` : ''}${badgeHtml(m.badges[item.key], deps.esc)}</a>`;
}

// the account button shows a face, never initials (owner rule): the Notionists face from deps.avatar, else empty
const whoFace = (me, deps) => {
  try {
    return (deps.avatar && me && deps.avatar(me)) || '';
  } catch {
    return '';
  }
};

// The two level sidebar (owner's pick, 20 Nov 2026; docs/build/ADMIN-V3-SIDEBAR-PLAN.md): pick a part, then see only
// that part's pages. A part is one line here: its pages are section keys the shell knows. `cohort` shows the chosen
// cohort's name and is the cohort switch while it is open; `apps` puts the suite's own apps (Docs, Forms) before its
// pages and opens the Suite page. Settings has no row: it is the first line of the person's menu (meSheetHtml below).
export const PARTS = Object.freeze([
  { id: 'home', name: 'Home', keys: TOP },
  { id: 'cohort', name: 'Cohort', keys: COHORT, cohort: true },
  // a part with one page of its own: the cell is the page, and no rows are drawn under it (nothing is said twice)
  { id: 'hackathons', name: 'Hackathons', keys: [], page: 'hackathons' },
  { id: 'advising', name: 'Advising', keys: [], page: 'advising' },
  { id: 'projects', name: 'Projects', keys: [], page: 'projects' },
  { id: 'suite', name: 'Suite', keys: SUITE, apps: true },
]);
/** The part a page belongs to; '' for Settings and the pages reached from it, where no part is open. */
export function partOf(active) {
  const key = PARENT[active] || active;
  if (key === 'apps') return 'suite';
  return PARTS.find((p) => p.page === key || p.keys.includes(key))?.id || '';
}
const sumOf = (keys, badges) => keys.reduce((n, k) => n + (badges?.[k]?.urgent && Number.isFinite(badges[k].n) && badges[k].n > 0 ? badges[k].n : 0), 0);

// The sidebar, 6c (owner, 24 Nov 2026; mockups/m11-round6): one floating panel, one column. The top row holds the fold
// button and the person's face (their menu has Settings, the account and Sign out); search is one quiet row (Ctrl K); the
// four spaces are the first level with modern line icons, the space the person is in an ink pill with its icon filled;
// that space's pages are the second level, and only the cohort's pages, a real flow, sit on a guide line with done, now
// and next dots. Counts sit on the rows, crimson only when they need someone. The foot carries the organisation's name.
const SPACE_ICON = Object.freeze({ home: 'home', cohort: 'cohort', hackathons: 'hackathons', projects: 'projects', advising: 'advising', suite: 'suite' });
export function sidebarHtml(m, deps) {
  const allowed = new Map(navFor(m.me, m.cohort?.id, deps.limits, V3_NAV).map((n) => [n.key, n]));
  // a space that is one page shows only to the people that page lets in (PAGES powers, as the page's own gate: S7)
  const pages = new Set(navFor(m.me, m.cohort?.id, deps.limits, PAGES).map((n) => n.key));
  const steps = stepsOf(m.cohort?.status);
  const rows = (keys) => keys.filter((k) => allowed.has(k)).map((k) => rowHtml(allowed.get(k), m, deps, steps)).join('');
  const open = partOf(m.active);
  const many = (m.cohorts || []).length > 1;
  const parts = PARTS.map((p) => {
    const own = rows(p.keys);
    const apps = p.apps ? appsGroupHtml(m, deps, allowed) : '';
    if (!own && !apps && !p.page) return null; // a space with nothing the person may open is not drawn
    if (p.page && !pages.has(p.page)) return null;
    const first = p.keys.find((k) => allowed.has(k));
    const href = p.page ? `${V3_PREFIX}${p.page}${carryQuery(m.review || {}, m.cohort?.id)}` : p.apps ? suiteHref(m.review, m.cohort?.id) : hrefFor(first, m.review, m.cohort?.id);
    const name = p.cohort ? m.cohort?.name || p.name : p.name;
    return { ...p, html: `${apps}${own}`, href, name, n: sumOf(p.keys, m.badges) };
  }).filter(Boolean);
  const head = (p) => {
    const on = p.id === open;
    const ic = iconSvg(SPACE_ICON[p.id], { filled: on, cls: 'ax-si' });
    const t = `<span class="ax-pt">${deps.esc(p.name)}</span>`;
    // a closed space shows the sum of what waits inside it (an empty slot the layout fills later); the open one has none
    const n = on ? '' : `<span class="ax-pn">${p.n ? `<span aria-hidden="true">${deps.esc(p.n)}</span><span class="vh">, ${deps.esc(`${p.n} waiting`)}</span>` : ''}</span>`;
    const chev = p.html ? iconSvg(on ? 'up' : 'down', { size: 16, cls: 'ax-chev' }) : '';
    if (on && p.cohort && many) return `<button type="button" class="ax-pc on" id="v2-swb" data-part="${p.id}" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-sw">${ic}${t}${n}${iconSvg('updown', { size: 16, cls: 'ax-chev' })}<span class="vh">, change cohort</span></button>`;
    return `<a class="ax-pc${on ? ' on' : ''}" href="${deps.esc(p.href)}" data-part="${p.id}"${on ? ` aria-current="${p.page ? 'page' : 'true'}"` : ''}>${ic}${t}${n}${chev}</a>`;
  };
  const spaces = parts.map((p) => `<div class="ax-sp" data-space="${p.id}">${head(p)}${p.html ? `<div class="ax-part${p.cohort ? ' ax-flow' : ''}" data-part="${p.id}"${p.id === open ? '' : ' hidden'}>${p.html}</div>` : ''}</div>`).join('');
  // on Settings and the pages reached from it no space is open: the person's face is the one thing marked
  const here = !open && !!m.active;
  const org = deps.esc(m.org?.name || 'AI Safety India');
  // the foot: our logo (the horizontal lockup, symbol and wordmark as one file); another organisation's name in text
  const logo = !m.org?.name || m.org.name === 'AI Safety India'
    ? '<img class="ax-flogo" src="/logo/horizontal.svg" alt="AI Safety India" width="120" height="24">'
    : `<span class="ax-fname">${org}</span>`;
  return `<div class="ax-stop"><button type="button" class="ax-stog" data-side="fold" aria-label="Hide the sidebar">${iconSvg('sidebar')}</button><button type="button" class="ax-who${here ? ' on' : ''}" id="v2-meb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-mesheet"><i aria-hidden="true">${whoFace(m.me, deps)}</i><span class="vh">${deps.esc(m.me?.name || '')}, ${deps.esc(roleLine(m.me))}, your account and settings</span></button></div>
<button type="button" class="ax-search" id="v2-qb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-find">${iconSvg('find', { size: 16 })}<span>Search</span><span class="ax-kbd" aria-hidden="true">Ctrl K</span><span class="vh">, pages, people and actions</span></button>
<nav class="ax-nav" aria-label="Admin sections">
${spaces}
</nav>
<div class="ax-foot">${logo}<span class="ax-frule" aria-hidden="true"></span><span class="ax-fsub">Operations</span></div>`;
}

/** The person's menu: the shell's own, with Settings as its first line for people who may open it. */
export function meSheetHtml(m, deps) {
  const html = coreMeSheetHtml(m, deps);
  const can = navFor(m.me, m.cohort?.id, deps.limits).some((n) => n.key === 'settings');
  if (!can) return html;
  const on = !partOf(m.active) && !!m.active;
  const item = `<li><a class="v2-mi" href="${deps.esc(hrefFor('settings', m.review, m.cohort?.id))}" data-key="settings"${on ? ' aria-current="page"' : ''}>${deps.icon('sliders-horizontal')}<span>Settings</span></a></li>`;
  return html.replace('<ul class="v2-menu">', `<ul class="v2-menu">${item}`);
}

// the toolbar's right side: search in a glass circle. No link into the old Admin (owner, 19 Nov 2026: keep the two
// apart). The mockup's day arrows and "+" wait for the owner.
export function topbarHtml() {
  return `<button type="button" class="p-toolbar-circle" id="v2-pqb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-find" aria-label="Search">${svg('find')}</button>`;
}

// No phone layout yet (owner: phone comes later). A narrow window keeps the desktop page and the sidebar slides over
// it from the toggle (AdminApple.astro), so the v2 phone cohort button and tab bar are never drawn in v3.
export function appbarHtml() {
  return '';
}
export function tabbarHtml() {
  return '';
}

export const VIEWS = Object.freeze({ sidebarHtml, topbarHtml, appbarHtml, tabbarHtml, badgeHtml, meSheetHtml });
