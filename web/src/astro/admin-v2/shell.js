// Admin shell v2 (release 2.11, task T05): the frame every cohort admin page sits in. Sidebar with the cohort
// switcher, the top bar (where the page is, the time zone switch, search), the phone app bar and tab bar, and the
// person's menu. The page itself fills <main> (src/astro/layouts/AdminV2.astro) and listens for the shell's events.
//
// Approved design: mockups/cohort-admin slides 34 (admin home), 72 (icons), 79 (the admin in your pocket), 81 (one
// system on three sizes). Sidebar order (law 17, 2.11): Today, People, Times and groups, Sessions, Feedback, Forms,
// then More: Applications, Inbox, Analytics, Certificates, Organisations, Cohorts, Docs, Growth, Settings. Today is the
// home across cohorts. Only People, Times and groups, Sessions and Feedback wait for a cohort (COHORT_KEYS).
//
// Calm pass (mockups/cohort-admin/apple-pass-2, DESIGN-LAWS.md): law 17, the sidebar shows 7 rows or fewer plus More
// (SIDEBAR_KEYS; the rest of NAV opens from More); the cohort switcher is one quiet row; icons are grey until their
// row is chosen, and the chosen row is a grey fill, never a crimson one. Law 7, nothing is lost: search (Ctrl K, the
// top bar pill, the phone search button) finds every page (PAGES, including the ones with no row), every action by
// its verb (ACTIONS, from DECLUTTER.md), every person the source can name, and the shell's own commands. The zone
// switch moved from the top bar into the Me menu and into search.
//
// WIREFRAME
//   desktop (> 1100)   | cream glass sidebar 248 (inset 8): logo, switcher row, 5 rows, More, me | top bar 60: search |
//                      |                                                                     | main (the page)      |
//   tablet (761-1100)  the sidebar is a 72 rail (icons, counts as dots)
//   phone (<= 760)     app bar 56: cohort button . search / main / floating tab bar: Today, Cohort, People, Me
//                      Cohort opens a sheet (switcher and this cohort's sections); Me opens a sheet (account, zone,
//                      sign out); search opens as a sheet
//
// Plain ES module with no imports, so the browser and node --test load the same file. What it needs comes in deps:
//   deps.esc        src/static/esc.js esc()
//   deps.time       shared/time.js (every time and week a person reads goes through it, in a named zone)
//   deps.settings   shared/settings.js (getSetting for the session count of each track)
//   deps.limits     shared/schemas/cohort-limits.js (OPERATOR: the powers and the all-cohorts scope)
//   deps.icon       an icon(name) -> svg string (T01's Lucide set; shell.icons.js until then)
//   deps.avatar     optional avatar(person) -> html (T01's Notionists helper); a plain head otherwise, never initials
//   deps.now        () -> milliseconds (Date.now), so tests and review states can fix the clock
//
// THE SOURCE (mountShell opts.source): the live one reads Firestore through a firebase/ module (not built yet, see
// INTEGRATION-T05.md); shell.mock.js is the sample. Both:
//   load()            -> Promise<{ org: { homeZone }, me: { uid, name, email, role, powers?, allCohorts?, tz?, facilitates? }, cohorts: [...] }>
//   badges(cohortId)  -> Promise<{ [navKey]: { n, urgent? } }>   counts only for waiting work
//   signOut()         -> Promise
//   people(cohortId)  -> Promise<[{ name, line }]>   optional: the names search can find (the sample has it)
//   setup()           -> Promise<{ homeZone, adminCount?, teamCount?, connectors?, formChecked?, demo? }>   optional:
//                        what the first-run guide reads (guide.js); without it the live shell calls orgSettings
//
// FIRST-RUN GUIDE (guide.js, loaded on Today for an admin): the Get started card under Today, the Show me around
// tour, and "Show the guide again" in the Me menu and in search.
//
// EVENTS on document (detail = the shell's state): v2:ready, v2:cohort (the cohort changed), v2:zone (the zone
// switch moved), v2:search (detail.query), v2:signout. window.aisinShell holds the same state plus can(power).
//
// REVIEW STATES (never on the live host, as the other admin pages): ?mock=1 the sample, &as=owner|operator|reviewer|
// outsider, &cohort=<id>, &w=phone|tablet (framed), &rail=1, &open=switcher|me|cohort|more|find,
// &state=loading|empty|gate|new-org (new-org: no cohort and nothing set up, for the guide), &zone=mine.

// ---------- the sections ----------

// powers: null = everyone on the team; otherwise any one of them (LOGIC 4.1). scope says where the power is read:
//   'all'     an org-wide section: an admin always, an operator through an all-cohorts ('*') grant
//   'org'     not tied to a cohort, though it may show one (Applications, Settings): an admin always, an operator
//             through a grant in the current cohort or '*'; it shows with no cohort yet (2.11 fix)
//   'cohort'  one cohort's section (People, Times and groups, Sessions, Feedback): with no cohort yet it still shows
//             for an admin (or an operator holding the power under '*') and opens a calm empty state instead
import { isLiveHost } from '../../../../shared/sites.js';
export const NAV = Object.freeze([
  { key: 'today', label: 'Today', icon: 'sun', group: 'top', scope: 'all', powers: null },
  { key: 'people', label: 'People', icon: 'users', group: 'cohort', scope: 'cohort', powers: ['peopleView'] }, // A1: See people, off by default
  { key: 'groups', label: 'Times and groups', icon: 'layout-grid', group: 'cohort', scope: 'cohort', powers: ['groups'] },
  { key: 'sessions', label: 'Sessions', icon: 'presentation', group: 'cohort', scope: 'cohort', powers: ['sessions', 'attendance'] },
  { key: 'feedback', label: 'Feedback', icon: 'message-square', group: 'cohort', scope: 'cohort', powers: ['feedback', 'reports', 'attendance'] },
  // 2.11 (the old admin brought in): the forms across the site, then the old admin's areas behind More (law 17).
  // Forms, Inbox, Analytics and Organisations were admin only in the old admin, so each has its own power, off for
  // every operator until an admin switches it on (OPERATOR.offByDefault). Reviewers keep Applications through review.
  { key: 'forms', label: 'Forms', icon: 'clipboard-list', group: 'org', scope: 'all', powers: ['forms'] },
  { key: 'applications', label: 'Applications', icon: 'inbox', group: 'org', scope: 'org', powers: ['review', 'decide'] },
  { key: 'inbox', label: 'Inbox', icon: 'mail', group: 'org', scope: 'all', powers: ['inbox'] },
  { key: 'analytics', label: 'Analytics', icon: 'chart-column', group: 'org', scope: 'all', powers: ['analytics'] },
  { key: 'certificates', label: 'Certificates', icon: 'award', group: 'org', scope: 'org', powers: ['certificates'] },
  { key: 'orgs', label: 'Organisations', icon: 'building', group: 'org', scope: 'all', powers: ['orgs'] },
  { key: 'cohorts', label: 'Cohorts', icon: 'layers', group: 'top', scope: 'all', powers: ['settings'] },
  { key: 'docs', label: 'Docs', icon: 'files', group: 'org', scope: 'org', powers: ['docs'] },
  { key: 'growth', label: 'Growth', icon: 'trending-up', group: 'org', scope: 'org', powers: ['growth'] },
  { key: 'settings', label: 'Settings', icon: 'sliders-horizontal', group: 'end', scope: 'org', powers: ['settings', 'automations', 'emails', 'inviteOperators'] },
]);
export const NAV_KEYS = Object.freeze(NAV.map((n) => n.key));
// the sections that wait for a cohort (everything else always shows for an admin)
export const COHORT_KEYS = Object.freeze(NAV.filter((n) => n.scope === 'cohort').map((n) => n.key));

// law 17: the rows the sidebar shows (7 or fewer); every other section opens from the More row
export const SIDEBAR_KEYS = Object.freeze(['today', 'people', 'groups', 'sessions', 'feedback', 'forms']);
export const MORE_KEYS = Object.freeze(NAV_KEYS.filter((k) => !SIDEBAR_KEYS.includes(k)));

// every admin page, for search (law 7): the sections, then the pages that have no row of their own. words are the
// other names a person might type for the page.
const PAGE_WORDS = {
  today: 'home inbox needs you this week ran by itself',
  cohorts: 'cohort setup tracks dates rules certificate timeline past',
  people: 'participants facilitators members person attendance at risk',
  groups: 'times free hours heat map best times not placed',
  sessions: 'calendar meet week held moved',
  feedback: 'scores answers summary summaries',
  docs: 'documents readings session docs',
  growth: 'numbers reach',
  settings: 'tracks onboarding google workspace attendance close access data automations emails',
  forms: 'application form builder questions sections publish site forms new form',
  applications: 'review queue reviewers scores second read decide select interview accept reject',
  inbox: 'submissions advising contact volunteer messages reply email templates',
  analytics: 'visitors page views funnel top pages sources campaigns luma status incidents uptime',
  certificates: 'issue certificate completed holder',
  orgs: 'organisations directory requests publish hide import starter list',
};
export const PAGES = Object.freeze([
  ...NAV.map((n) => ({ key: n.key, label: n.label, icon: n.icon, scope: n.scope, powers: n.powers, words: PAGE_WORDS[n.key] || '' })),
  { key: 'team', label: 'Team', icon: 'user', scope: 'all', powers: ['inviteOperators', 'auditRead', 'settings'], words: 'operators access powers audit log 2-step' },
  { key: 'import', label: 'Import', icon: 'file-text', scope: 'cohort', powers: ['people', 'decide'], words: 'applications sheet participants facilitators' },
  { key: 'decisions', label: 'Decisions', icon: 'check', scope: 'cohort', powers: ['decide', 'approve'], words: 'accept waitlist decline letters' },
  { key: 'waitlist', label: 'Waitlist', icon: 'clock', scope: 'cohort', powers: ['people', 'decide'], words: 'offers places ranked' },
  // the suite apps (Docs, Forms): a page of the new Admin only, so the old Admin never offers it (v3only)
  { key: 'apps', label: 'Apps', icon: 'layout-grid', scope: 'all', powers: null, words: 'suite docs forms meet slides tools', v3only: true },
  // the same gate as the page (hackathons.client.js: an admin, or the Analytics power for all cohorts), so the sidebar
  // never offers a page that only says "Ask an admin"
  { key: 'hackathons', label: 'Hackathons', icon: 'presentation', scope: 'all', powers: ['analytics'], words: 'hackathon sprint event apart luma', v3only: true },
  { key: 'projects', label: 'Projects', icon: 'layers', scope: 'all', powers: null, words: 'projects cohort hackathon submissions read promote showcase portfolio board', v3only: true },
  // the same gate as the page (advising.view.js canOpen): an admin, or the Inbox or Advising power for all cohorts (S7)
  { key: 'advising', label: 'Advising', icon: 'message-square', scope: 'all', powers: ['inbox', 'advising'], words: 'advising career advice caseload follow-up mentor', v3only: true },
  { key: 'impact', label: 'Impact', icon: 'chart-column', scope: 'all', powers: ['analytics'], words: 'impact numbers funders report export alumni outcomes', v3only: true },
  // reached from People (it has no menu row of its own): where the people of a finished cohort are, 6 and 12 months later
  { key: 'alumni', label: 'Follow alumni', icon: 'users', scope: 'org', powers: ['peopleView'], words: 'alumni follow where are they now six twelve months', v3only: true },
  // the cohort's Library (docs/build/LIBRARY-PLAN.md): readings and questions before class, who is ready
  // the Suite's Calendar with Meet inside it (docs/build/CALENDAR-PLAN.md): the programme week, Find a time
  { key: 'calendar', label: 'Calendar', icon: 'clock', scope: 'all', powers: null, words: 'calendar week schedule meet find a time poll booking advising classes', v3only: true },
  // the first-run Setup assistant (mockups/m17-setup): opens by itself once for an owner, then from Settings; no menu row
  { key: 'setup', label: 'Setup assistant', icon: 'sliders-horizontal', scope: 'org', powers: ['settings'], words: 'setup first run assistant brand colour voice persona maithili programs tracks time zone', v3only: true },
  { key: 'library', label: 'Library', icon: 'files', scope: 'cohort', powers: ['sessions', 'attendance'], words: 'library readings reading list questions answers ready bluedot course units', v3only: true },
]);

// every action a page holds, by its verb (DECLUTTER.md "Moves one tap away"); search opens the page that holds it
export const ACTIONS = Object.freeze(
  [
    ['See this week', 'today', 'live now chips'],
    ['See what ran by itself', 'today', 'emails invites forms log'],
    ['Snooze until tomorrow', 'today', 'not now'],
    ['New cohort', 'cohorts', 'create add', '#new'],
    ['Duplicate a cohort', 'cohorts', 'copy'],
    ['Turn on test mode', 'cohorts', 'dry run'],
    ['Show past cohorts', 'cohorts', 'show all closed'],
    ['Show the timeline', 'cohorts', '12 month'],
    ['Change tracks and dates', 'cohorts', 'edit cohort'],
    ['Change the rules', 'cohorts', 'defaults overrides track'],
    ['Set up the certificate', 'cohorts', 'completion'],
    ['Add operator', 'team', 'invite presets'],
    ['Change powers', 'team', 'access switch'],
    ['Remove access', 'team', 'operator'],
    ['Read the audit log', 'team', 'history'],
    ['Import now', 'import', 'write'],
    ['Check again', 'import', 'problems'],
    ['Leave out a row', 'import', 'skip'],
    ['Use the suggested order', 'import', 'waitlist order'],
    ['Check and send decisions', 'decisions', 'accept decline'],
    ['Preview the letters', 'decisions', 'emails'],
    ['Set the confirm by date', 'decisions', 'deadline'],
    ['Release places', 'waitlist', 'offer'],
    ['Reorder the waitlist', 'waitlist', 'edit rank drag'],
    ['Withdraw an offer', 'waitlist', 'cancel'],
    ['Put back on the waitlist', 'waitlist', 'return'],
    ['Pause the waitlist', 'waitlist', 'stop'],
    ['Close the list', 'waitlist', 'end waitlist'],
    ['Publish groups', 'groups', 'send'],
    ['Move a person to another group', 'groups', 'drag change'],
    ['See best times', 'groups', 'free hours'],
    ['See who is not placed', 'groups', 'unplaced'],
    ['Show the heat map', 'groups', 'times'],
    ['Remove from group', 'people', 'out of reach drop'],
    ['Correct a mark', 'people', 'attendance fix'],
    ['Move to another group', 'people', 'change group'],
    ['Export people', 'people', 'download csv'],
    ['Add facilitator', 'people', 'invite'],
    ['Message people', 'people', 'email send'],
    ['Find who is at risk', 'people', 'filter'],
    ['Find who is not onboarded', 'people', 'filter slack'],
    ['Pick a new date', 'sessions', 'reschedule not held'],
    ['Move a session', 'sessions', 'reschedule'],
    ['Mark a session held', 'sessions', 'check in'],
    ['Remind about feedback', 'sessions', 'form nudge'],
    ['Assign a substitute', 'sessions', 'cover facilitator'],
    ['Show the calendar', 'sessions', 'month week'],
    ['Open the Meet link', 'sessions', 'call video co hosts'],
    ['Hide an answer from the facilitator', 'feedback', 'private'],
    ['Preview the feedback summary', 'feedback', 'email'],
    ['Change summary settings', 'feedback', 'summaries ask me first'],
    ['Open session docs', 'docs', 'readings'],
    ['See growth', 'growth', 'numbers'],
    ['Change tracks', 'settings', 'track override'],
    ['Change onboarding', 'settings', 'slack welcome'],
    ['Change group rules', 'settings', 'size'],
    ['Connect Google Workspace', 'settings', 'calendar meet drive'],
    ['Change attendance rules', 'settings', 'sessions count'],
    ['Set the close date', 'settings', 'close'],
    ['Set when access ends', 'settings', 'access end'],
    ['Manage data', 'settings', 'delete export retention'],
    ['Change waitlist rules', 'settings', 'reply window'],
    ['Change the Undo time', 'settings', 'hold seconds'],
    ['Change automations', 'settings', 'emails reminders'],
    // Settings, "Seen as it arrives" (25 Nov 2026): each setting opens its tile (admin-v3/settings.tiles.client.js #s-)
    ['Change who signs emails', 'settings', 'maithili persona voice signature sender name', '#s-emails:voice.mode'],
    ['Change the booking link', 'settings', 'call calendly meet advising book', '#s-emails:voice.booking'],
    ['Change where replies go', 'settings', 'reply to address email', '#s-emails:sending.replyTo'],
    ['Set quiet hours for emails', 'settings', 'no email between night daily limit', '#s-emails:sending.quiet'],
    ['Turn confirmation emails on or off', 'settings', 'applicant email form arrives notices', '#s-emails:n:confirmations'],
    ['Edit saved replies', 'settings', 'email chips templates', '#s-emails'],
    ['Change the mail sender', 'settings', 'smtp hostinger mailbox password', '#mail'],
    ['Change reminders', 'settings', 'nudge closing days before signed up', '#s-reminders'],
    ['Change colours', 'settings', 'brand button track pill technical governance docs page cream white', '#s-colours'],
    ['Change the home time zone', 'settings', 'zone clock guests', '#s-time:zone'],
    ['See who is on the team', 'settings', 'roles powers admins', '#s-team'],
    ['Change seats per track', 'settings', 'cohort capacity places', '#s-cohorts'],
    ['See connected services', 'settings', 'slack google calendar luma map', '#s-services'],
    ['Change test addresses', 'settings', 'test mode emails sample data', '#s-data'],
    ['See what changed in settings', 'settings', 'history undo log who changed', '#s-history'],
    ['New form', 'forms', 'make create application form', '#new'],
    ['Edit the application form', 'forms', 'questions sections'],
    ['Add a question', 'forms', 'new question'],
    ['Publish the form', 'forms', 'version'],
    ['See the site forms', 'forms', 'advising contact volunteer'],
    ['Review an application', 'applications', 'score rubric second read'],
    ['Open my queue', 'applications', 'assigned to me'],
    ['Assign reviewers', 'applications', 'two reviews'],
    ['Select an applicant', 'applications', 'shortlist'],
    ['Accept an applicant', 'applications', 'place decide'],
    ['Reject an applicant', 'applications', 'decline decide'],
    ['Export applications', 'applications', 'download csv'],
    ['Reply to a message', 'inbox', 'answer submission'],
    ['Email people', 'inbox', 'decision emails send', '#emails'],
    ['Edit email templates', 'inbox', 'templates', '#templates'],
    ['Mark as spam', 'inbox', 'junk'],
    ['Export a form', 'inbox', 'download csv'],
    ['See visitors', 'analytics', 'numbers chart'],
    ['See the apply funnel', 'analytics', 'started submitted'],
    ['See top pages', 'analytics', 'page views'],
    ['See where visitors come from', 'analytics', 'sources campaigns devices'],
    ['See site status', 'analytics', 'right now uptime incidents'],
    ['Download analytics', 'analytics', 'csv'],
    ['Issue certificates', 'certificates', 'completed'],
    ['Mark who completed', 'certificates', 'finished'],
    ['Delete a certificate', 'certificates', 'remove'],
    ['Add organisation', 'orgs', 'new entry directory', '#new'],
    ['Approve a request', 'orgs', 'add organisation form'],
    ['Import the starter list', 'orgs', 'load'],
    ['Publish an organisation', 'orgs', 'hide directory'],
  ].map(([label, page, words, hash = '']) => Object.freeze({ label, page, words, hash })),
);

// where each section lives; the coordinator owns the real routes (INTEGRATION-T05.md), so this is the one place to change
export const ROUTE_PREFIX = '/admin-v2/';
export const ME_URL = '/account';

// status order in the switcher: what needs work first, closed ones last (shared/logic/cohort.js states)
const OPEN_ORDER = ['Running', 'Onboarding', 'Reviewing', 'Applications open', 'Closing', 'Planning'];
const CLOSED = ['Closed', 'Archived'];
const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js
export const REVIEW_KEYS = Object.freeze(['mock', 'as', 'cohort', 'w', 'rail', 'open', 'state', 'zone', 'now']);
const STORE = { cohort: 'aisi:v2:cohort', zone: 'aisi:v2:zone', rail: 'aisi:v2:rail', find: 'aisi:v2:find' };

// ---------- review states ----------

// The review states from a query string; on the live host every one of them is dropped (v2.10 red team C1), and
// ?cohort= is kept there because it is a real choice, not a review state.
export function readReview(search, host) {
  const q = new URLSearchParams(search || '');
  const live = LIVE_HOST.test(host || '');
  const get = (k) => (live && k !== 'cohort' ? null : q.get(k));
  const pick = (k, allowed) => (allowed.includes(get(k)) ? get(k) : null);
  return {
    live,
    mock: get('mock') === '1',
    as: pick('as', ['owner', 'operator', 'reviewer', 'outsider']),
    // the sample's short names (cohort=c3) stand for its cohorts (mock-cohort-3), so the page and the URL agree
    cohort: /^[A-Za-z0-9_-]{1,100}$/.test(get('cohort') || '') ? (get('mock') === '1' && /^c\d{1,3}$/.test(get('cohort')) ? `mock-cohort-${get('cohort').slice(1)}` : get('cohort')) : null,
    w: pick('w', ['phone', 'tablet']),
    rail: get('rail') === '1',
    open: pick('open', ['switcher', 'me', 'cohort', 'more', 'find']),
    state: pick('state', ['loading', 'empty', 'gate', 'new-org']),
    zone: pick('zone', ['mine', 'home']),
  };
}

// the query a nav link carries, so a review state survives a click
export function carryQuery(review, cohortId) {
  const q = new URLSearchParams();
  if (review.mock) q.set('mock', '1');
  for (const k of ['as', 'w', 'state']) if (review[k]) q.set(k, review[k]);
  if (review.rail) q.set('rail', '1');
  if (cohortId) q.set('cohort', cohortId);
  const s = q.toString();
  return s ? `?${s}` : '';
}

// Links inside a page (a Today row to a person, Certificates to People, Settings to Team) were written without the
// review words, so in the sample they dropped ?mock=1 and landed on the sign-in wall (Phase B walk, 24 Nov 2026: 18
// links). One place now fixes every link of the app, whoever drew it: at the moment a link is followed, the words of
// carryQuery that the link does not say itself are added. The link's own words win (its cohort, its filter, its hash).
// Only this app's own pages: a path that starts with one "/" and is an Admin, Docs or Forms page.
const CARRY_PATH = /^\/(?:admin-v3|admin-v2|docs|forms)(?:[/?#.]|$)/;
export function carryHref(href, review, cohortId) {
  const h = String(href ?? '');
  if (!review || !CARRY_PATH.test(h)) return h;
  const add = new URLSearchParams(carryQuery(review, cohortId).slice(1));
  if (!review.mock && ![...add.keys()].length) return h;
  const hashAt = h.indexOf('#');
  const hash = hashAt >= 0 ? h.slice(hashAt) : '';
  const noHash = hashAt >= 0 ? h.slice(0, hashAt) : h;
  const qAt = noHash.indexOf('?');
  const path = qAt >= 0 ? noHash.slice(0, qAt) : noHash;
  const own = new URLSearchParams(qAt >= 0 ? noHash.slice(qAt + 1) : '');
  // Docs and Forms read mock, cohort and the Admin's role words (suite.frame.js frameSearch, sampleAs). In the Docs
  // sample no role means a guest (no sidebar), so a link from the Admin names the person: the same role, owner by default.
  const suite = /^\/(?:docs|forms)(?:[/?#.]|$)/.test(path);
  for (const [k, v] of add) if (!own.has(k) && (!suite || k === 'mock' || k === 'cohort' || k === 'as')) own.set(k, v);
  if (suite && review.mock && !own.has('as')) own.set('as', review.as || 'owner');
  const s = own.toString();
  return `${path}${s ? `?${s}` : ''}${hash}`;
}
/** Every click, middle click, keyboard follow and right click on a link of this app keeps the review words. */
export function keepReviewOnLinks(doc, review, cohortOf = () => null) {
  if (!review || review.live || !review.mock) return;
  const fix = (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    const was = a.getAttribute('href');
    const want = carryHref(was, review, cohortOf());
    if (want !== was) a.setAttribute('href', want);
  };
  for (const type of ['click', 'auxclick', 'contextmenu', 'focusin', 'pointerdown']) doc.addEventListener(type, fix, true);
}

// The new Admin (v3, owner approved 12 Nov 2026) is built page by page at /admin-v3/<key>. On a v3 page the shell links
// to the v3 version of a section and never into the old Admin (owner, 19 Nov 2026: keep the two apart). useV3Pages(keys)
// is called once by the v3 layout; the admin v2 pages never call it, so their links stay as they are.
export const V3_PREFIX = '/admin-v3/';
let v3Pages = new Set();
export function useV3Pages(keys) {
  v3Pages = new Set(Array.isArray(keys) ? keys.filter((k) => typeof k === 'string' && /^[a-z]+$/.test(k)) : []);
}
// may this page link to that section? On v2 pages always; on v3 pages only to sections that have a v3 page
export const linkable = (key) => (v3Pages.size ? v3Pages.has(key) : !PAGES.some((p) => p.key === key && p.v3only));
export const hrefFor = (key, review, cohortId) => `${v3Pages.has(key) ? V3_PREFIX : ROUTE_PREFIX}${key}${carryQuery(review, cohortId)}`;
// a new cohort: admin v2's Cohorts page; the new Admin has none, so there it is the New cohort sheet in Settings
export const newCohortHref = (review) => (v3Pages.size ? `${V3_PREFIX}settings${carryQuery(review, null)}#cohort-new` : `${ROUTE_PREFIX}cohorts${carryQuery(review, null)}#new`);

// ---------- who may see what ----------

export const isTeam = (me) => !!me && (me.role === 'admin' || me.role === 'operator');

// the powers a person holds in a cohort: an admin all of them (for their cohorts), an operator the grant's own
// cohort plus '*' (the same answer as powersIn() in shared/schemas/cohort.js, which the browser cannot load: Zod)
export function powersFor(me, cohortId, limits) {
  if (!me) return [];
  const all = limits.OPERATOR.powers;
  if (me.role === 'admin') return me.allCohorts || (me.cohortIds || []).includes(cohortId) ? [...all] : [];
  if (me.role !== limits.OPERATOR.role) return [];
  const p = me.powers || {};
  return [...new Set([...(cohortId ? p[cohortId] || [] : []), ...(p[limits.OPERATOR.allCohorts] || [])])].filter((x) => all.includes(x));
}

// the sidebar for a person in a cohort: only the sections they may open (list: NAV, or PAGES for search).
// With no cohort (cohortId null) an admin still sees every section and an operator what their '*' grant opens; the
// cohort sections then open the "Create your first cohort" empty state (noCohortHtml), they never vanish.
export function navFor(me, cohortId, limits, list = NAV) {
  if (!isTeam(me)) return [];
  const admin = me.role === 'admin';
  const held = powersFor(me, cohortId, limits);
  const everywhere = me.powers?.[limits.OPERATOR.allCohorts] || [];
  return list.filter((n) => {
    if (!n.powers) return true;
    if (n.scope === 'all') return admin || n.powers.some((p) => everywhere.includes(p));
    if (n.scope === 'org') return admin || n.powers.some((p) => held.includes(p));
    if (!cohortId) return admin || n.powers.some((p) => everywhere.includes(p));
    return n.powers.some((p) => held.includes(p));
  });
}

// true when the open page is one cohort's section and there is no cohort to show
export const waitsForCohort = (m) => !m.cohort && COHORT_KEYS.includes(m.active);

// ---------- search (law 7: every page, person and action, including all that sits behind More) ----------

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// what search can find for this person, in this cohort: the pages they may open, the actions those pages hold, the
// shell's own commands, and the people the source named (m.people: [{ name, line }])
export function searchIndex(m, deps) {
  const pages = navFor(m.me, m.cohort?.id, deps.limits, PAGES).filter((p) => linkable(p.key));
  const open = new Map(pages.map((p) => [p.key, p]));
  const href = (key) => hrefFor(key, m.review, m.cohort?.id);
  // the new Admin's phone names its pages as its tabs and Cohort list do: Classes, Groups (declutter review 25 Nov)
  const name = (p) => (m.size === 'phone' && v3Pages.size && V3_PHONE_NAME[p.key]) || p.label;
  const out = pages.map((p) => ({ kind: 'page', label: name(p), words: name(p) === p.label ? p.words : `${p.words || ''} ${p.label}`.trim(), icon: p.icon, href: href(p.key) }));
  for (const a of ACTIONS) {
    const p = open.get(a.page);
    if (p) out.push({ kind: 'action', label: a.label, words: `${a.words} ${p.label}`, icon: 'arrow-right', href: href(a.page) + a.hash, where: name(p) });
  }
  if (open.has('people')) for (const p of m.people || []) if (p?.name) out.push({ kind: 'person', label: p.name, words: p.line || '', icon: 'user', where: p.line || '', query: p.name });
  if ((m.cohorts || []).length > 1) out.push({ kind: 'command', label: 'Switch cohort', words: 'change cohort choose', icon: 'chevrons-up-down', cmd: 'switcher' });
  if (m.zoneInfo?.show)
    out.push(
      m.zoneInfo.mine
        ? { kind: 'command', label: `Show times in ${m.zoneInfo.homeLabel}`, words: 'zone time home', icon: 'clock', cmd: 'zone:home' }
        : { kind: 'command', label: 'Show times in my zone', words: 'zone time local', icon: 'clock', cmd: 'zone:mine' },
    );
  if (m.me?.role === 'admin') out.push({ kind: 'command', label: 'Show the guide again', words: 'get started setup tour show me around help', icon: 'check', cmd: 'guide' });
  if (m.size !== 'phone') out.push({ kind: 'command', label: m.rail ? 'Widen the sidebar' : 'Narrow the sidebar', words: 'rail sidebar', icon: 'panel-left', cmd: 'rail' });
  out.push({ kind: 'command', label: 'Your account', words: 'me profile', icon: 'user', href: ME_URL });
  out.push({ kind: 'command', label: 'Sign out', words: 'log out leave', icon: 'log-out', cmd: 'signout' });
  return out;
}

const V3_PHONE_NAME = { sessions: 'Classes', groups: 'Groups' };
const KIND_RANK = { page: 0, command: 0.2, action: 0.4, person: 0.6 };

// the matches for a query: every typed word starts a word of the entry; the label first, pages before actions.
// With a query and the People page open to this person, the last row searches People for the words as typed.
export function findIn(index, query, { limit = 12 } = {}) {
  const q = norm(query);
  if (!q) return index.filter((e) => e.kind === 'page').slice(0, limit);
  const toks = q.split(' ');
  const hits = [];
  for (const e of index) {
    const label = norm(e.label);
    const lw = label.split(' ');
    const all = `${label} ${norm(e.words)}`.split(' ');
    if (!toks.every((t) => all.some((w) => w.startsWith(t)))) continue;
    const s = label === q ? 0 : label.startsWith(q) ? 1 : toks.every((t) => lw.some((w) => w.startsWith(t))) ? 2 : 3;
    hits.push([s + KIND_RANK[e.kind], hits.length, e]);
  }
  const list = hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((h) => h[2]).slice(0, limit);
  if (index.some((e) => e.kind === 'page' && e.label === 'People')) {
    const typed = String(query).trim().slice(0, 80);
    list.push({ kind: 'find', label: `Find "${typed}" in People`, icon: 'search', query: typed });
  }
  return list;
}

const KIND_WORD = { page: 'Page', action: 'Action', person: 'Person' };

// ---------- cohorts ----------

export const isOpen = (c) => !CLOSED.includes(c?.status);

// open first (in OPEN_ORDER), newest number first inside a status, then the closed ones, newest first
export function sortCohorts(cohorts) {
  const rank = (c) => (isOpen(c) ? Math.max(0, OPEN_ORDER.indexOf(c.status)) : 100 + CLOSED.indexOf(c.status));
  return [...(cohorts || [])].sort((a, b) => rank(a) - rank(b) || (b.number || 0) - (a.number || 0) || String(a.name).localeCompare(String(b.name)));
}

// the cohort to show: the one asked for (URL, then the remembered one) if it exists, else the first open one
export function pickCohort(cohorts, ...wanted) {
  const list = sortCohorts(cohorts);
  for (const id of wanted) {
    const hit = id && list.find((c) => c.id === id);
    if (hit) return hit;
  }
  return list.find(isOpen) || list[0] || null;
}

// the cohorts a person holds powers on by name (not '*'), so someone who works on one cohort opens on it, not on another
// cohort where their sidebar would be empty (a reviewer of Cohort 3 opened on Cohort 2 with no Applications row)
export const ownCohorts = (me) => (me?.role === 'admin' ? [] : Object.keys(me?.powers || {}).filter((k) => k !== '*' && (me.powers[k] || []).length));

// the longest course of the cohort's active tracks (getSetting reads the track override, then the cohort)
export function totalWeeks(cohort, settings) {
  const tracks = (cohort.tracks || []).filter((t) => t.active !== false);
  const counts = (tracks.length ? tracks : [{ id: null }]).map((t) => settings.getSetting(cohort, t.id, 'sessionCount'));
  return Math.max(...counts);
}

// which cohort week holds now (1 based), in the home zone; 0 before week 1; null without a first week
export function weekNow(cohort, now, zone, time, settings) {
  if (cohort.firstWeekStart == null) return null;
  const first = time.toInstant(cohort.firstWeekStart);
  if (now < first) return 0;
  const last = totalWeeks(cohort, settings) + 6; // the course plus slack weeks; after that the week reads as the last
  for (let n = 1; n <= last; n++) {
    const w = time.cohortWeek(first, n, zone);
    if (now >= w.start && now < w.end) return n;
  }
  return last;
}

// the one line under a cohort's name: "Running · week 3 of 6", "Applications open · 64 in", "Closed"
export function cohortLine(cohort, { now, zone, time, settings }) {
  if (!cohort) return '';
  if (cohort.status === 'Running') {
    const n = weekNow(cohort, now, zone, time, settings);
    const total = totalWeeks(cohort, settings);
    if (n && n <= total) return `Running · week ${n} of ${total}`;
    return 'Running';
  }
  if (cohort.status === 'Applications open' && Number.isFinite(cohort.counts?.applications)) {
    return `Applications open · ${cohort.counts.applications} in`;
  }
  return cohort.status || '';
}

export const trackLine = (cohort) =>
  (cohort?.tracks || [])
    .filter((t) => t.active !== false)
    .map((t) => t.name)
    .join(' · ');

// the status dot: green while people are in it, blue while it fills, grey otherwise (always beside words)
export const dotFor = (c) => (['Running', 'Onboarding', 'Closing'].includes(c?.status) ? 'run' : ['Applications open', 'Reviewing'].includes(c?.status) ? 'fill' : 'idle');

// ---------- zones ----------

// The zone switch: the org's home zone or the person's own. Shown only when the two differ now.
export function zoneChoice({ homeZone, myZone, want, now, time }) {
  const home = time.isZone(homeZone) ? homeZone : null;
  const mine = time.isZone(myZone) ? myZone : home;
  if (!home) return { zone: mine, show: false, homeLabel: '', mine: false };
  const differs = !!mine && time.offsetMinutes(now, home) !== time.offsetMinutes(now, mine);
  const useMine = differs && want === 'mine';
  return { zone: useMine ? mine : home, show: differs, homeLabel: time.zoneAbbr(now, home), mine: useMine };
}

// ---------- markup (every value from data goes through esc) ----------

// Never initials (owner, 24 Nov 2026): without the face helper a person shows a plain head and shoulders on paper-2,
// the same drawing cohort/avatar.js uses when it has no name. No text, so nothing personal is drawn.
const HEAD = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="50" fill="#ede9e1"/><circle cx="50" cy="40" r="17" fill="#544F48"/><path d="M18 92c3-19 16-30 32-30s29 11 32 30z" fill="#544F48"/></svg>';

export function avatarHtml(person, deps, cls = 'v2-av') {
  if (deps.avatar) {
    try {
      const out = deps.avatar(person);
      if (out) return `<span class="${cls}" aria-hidden="true">${out}</span>`;
    } catch {
      /* the plain head below */
    }
  }
  return `<span class="${cls}" aria-hidden="true">${HEAD}</span>`;
}

const ROLE_WORD = { admin: 'Admin', operator: 'Operator' };
export const roleLine = (me) => (me?.role === 'admin' && me.allCohorts ? 'Owner' : ROLE_WORD[me?.role] || '');

// law 12: only waiting work carries a count beside its row (the pages show the other numbers)
function badgeHtml(b, esc) {
  if (!b || !b.urgent || !Number.isFinite(b.n) || b.n <= 0) return '';
  return `<span class="v2-n urgent"><span aria-hidden="true">${esc(b.n)}</span><span class="vh">, ${esc(`${b.n} waiting`)}</span></span>`;
}

// a phone tab's waiting dot (the tab bar shows a dot, the sidebar a number)
function tabDotHtml(b, esc) {
  return b?.urgent && Number.isFinite(b.n) && b.n > 0 ? `<span class="v2-tdot" aria-hidden="true"></span><span class="vh">, ${esc(b.n)} waiting</span>` : '';
}

function navItemHtml(item, m, deps) {
  if (!linkable(item.key)) return ''; // on a v3 page, a section with no v3 page is not offered (never the old Admin)
  const cur = item.key === m.active;
  const attrs = ` href="${deps.esc(hrefFor(item.key, m.review, m.cohort?.id))}"`;
  return `<li><a class="v2-nv${cur ? ' on' : ''}"${attrs}${cur ? ' aria-current="page"' : ''} data-key="${item.key}" title="${deps.esc(item.label)}">${deps.icon(item.icon)}<span class="l">${deps.esc(item.label)}</span>${badgeHtml(m.badges[item.key], deps.esc)}</a></li>`;
}

// the cohort switcher as one quiet row: the cohort's name and a chevron (its week and status live in the menu)
export function switcherButtonHtml(m, deps, id = 'v2-swb') {
  const c = m.cohort;
  const name = c ? c.name : 'No cohort yet';
  const sub = c ? cohortLine(c, m.ctx) : m.me?.role === 'admin' ? 'Create one in Cohorts' : 'Ask an admin to add you';
  return `<button type="button" class="v2-swb" id="${id}" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-sw"${m.cohorts.length ? '' : ' disabled'}>
<span class="t"><b>${deps.esc(name)}</b><span class="vh">, ${deps.esc(sub)}</span></span>${m.cohorts.length ? deps.icon('chevron-down', 'i chv') : ''}<span class="vh">, change cohort</span></button>`;
}

const moreItems = (m, deps) => navFor(m.me, m.cohort?.id, deps.limits).filter((n) => MORE_KEYS.includes(n.key));

export function sidebarHtml(m, deps) {
  const items = navFor(m.me, m.cohort?.id, deps.limits).filter((n) => SIDEBAR_KEYS.includes(n.key));
  const group = (g) => items.filter((n) => n.group === g).map((n) => navItemHtml(n, m, deps)).join('');
  const cohortItems = group('cohort');
  const label = m.cohort ? deps.esc(m.cohort.name) : 'This cohort';
  const more = moreItems(m, deps);
  const here = more.find((n) => n.key === m.active);
  const moreRow = more.length
    ? `<ul class="v2-end"><li><button type="button" class="v2-nv v2-moreb${here ? ' on' : ''}" id="v2-moreb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-more" title="More">${deps.icon('ellipsis')}<span class="l">More</span>${here ? `<span class="vh">, ${deps.esc(here.label)} is open</span>` : ''}${deps.icon('chevron-right', 'i chv')}</button></li></ul>`
    : '';
  const b = deps.esc(m.base);
  return `<div class="v2-brand"><img class="lt" src="${b}logo/horizontal.svg" width="121" height="24" alt="AI Safety India"><img class="dk" src="${b}logo/horizontal-reverse.svg" width="121" height="24" alt="AI Safety India"></div>
<div class="v2-sw-wrap">${switcherButtonHtml(m, deps)}</div>
<nav class="v2-nav" aria-label="Admin sections">
<ul>${group('top')}</ul>
${cohortItems ? `<h2 class="v2-h vh" id="v2-hc"><span class="vh">${label}: </span>This cohort</h2><ul aria-labelledby="v2-hc">${cohortItems}</ul>` : ''}
${group('org') ? `<ul>${group('org')}</ul>` : ''}
${moreRow}
</nav>
<div class="v2-foot">
<button type="button" class="v2-me" id="v2-meb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-mesheet">${avatarHtml(m.me, deps)}<span class="t"><b>${deps.esc(m.me?.name || '')}</b><span>${deps.esc(roleLine(m.me))}</span></span></button>
<button type="button" class="v2-ib v2-railb" id="v2-railb" aria-pressed="${m.rail ? 'true' : 'false'}" title="Narrow sidebar">${deps.icon('panel-left')}<span class="vh">Narrow sidebar</span></button>
</div>`;
}

// the More popover: every section the sidebar does not show, then search for the rest
export function moreHtml(m, deps) {
  const items = moreItems(m, deps);
  return `<div class="v2-pop v2-morepop" id="v2-more" role="dialog" aria-modal="false" aria-labelledby="v2-moret" hidden>
<h2 class="vh" id="v2-moret">More</h2>
<ul class="v2-menu">${items.map((n) => navItemHtml(n, m, deps)).join('')}
<li><button type="button" class="v2-mi" data-find>${deps.icon('search')}<span>Search everything</span><kbd aria-hidden="true">${m.mac ? 'Cmd' : 'Ctrl'} K</kbd></button></li></ul></div>`;
}

// the cohort list, used by the desktop popover and the phone sheet
export function cohortListHtml(m, deps) {
  const list = sortCohorts(m.cohorts);
  const row = (c) => {
    const on = c.id === m.cohort?.id;
    return `<li><button type="button" class="v2-co${on ? ' on' : ''}" data-cohort="${deps.esc(c.id)}" aria-pressed="${on}"><span class="v2-dot ${dotFor(c)}" aria-hidden="true"></span><span class="t"><b>${deps.esc(c.name)}</b><span>${deps.esc(cohortLine(c, m.ctx))}</span></span>${on ? deps.icon('check', 'i ok') : ''}</button></li>`;
  };
  const open = list.filter(isOpen);
  const closed = list.filter((c) => !isOpen(c));
  const admin = m.me?.role === 'admin' || navFor(m.me, null, deps.limits).some((n) => n.key === 'cohorts');
  return `${open.length ? `<h3 class="v2-h">Open</h3><ul class="v2-cos">${open.map(row).join('')}</ul>` : ''}
${closed.length ? `<h3 class="v2-h">Closed</h3><ul class="v2-cos">${closed.map(row).join('')}</ul>` : ''}
${admin && linkable('cohorts') ? `<div class="v2-sw-acts"><a class="v2-lk" href="${deps.esc(hrefFor('cohorts', m.review, m.cohort?.id))}">All cohorts</a><a class="v2-lk" href="${deps.esc(`${hrefFor('cohorts', m.review, m.cohort?.id)}#new`)}">${deps.icon('plus')}New cohort</a></div>` : ''}`;
}

export function switcherHtml(m, deps) {
  return `<div class="v2-pop" id="v2-sw" role="dialog" aria-modal="false" aria-labelledby="v2-swt" hidden>
<div class="v2-pop-h"><h2 id="v2-swt">Cohorts</h2><button type="button" class="v2-ib v2-x" data-close>${deps.icon('x')}<span class="vh">Close</span></button></div>
${cohortListHtml(m, deps)}</div>`;
}

// the zone switch, "Times in IST | My zone": shown only when the two zones differ now (in the Me menu)
export function zoneHtml(m, deps) {
  const z = m.zoneInfo || {};
  if (!z.show) return '';
  return `<div class="v2-zone" role="group" aria-label="Show times in"><span class="lbl" aria-hidden="true">Times in</span><button type="button" data-zone="home" aria-pressed="${!z.mine}">${deps.esc(z.homeLabel)}</button><button type="button" data-zone="mine" aria-pressed="${!!z.mine}">My zone</button></div>`;
}

export function meSheetHtml(m, deps) {
  const me = m.me || {};
  return `<div class="v2-pop v2-mepop" id="v2-mesheet" role="dialog" aria-modal="false" aria-labelledby="v2-met" hidden>
<div class="v2-pop-h">${avatarHtml(me, deps, 'v2-av lg')}<div class="t"><h2 id="v2-met">${deps.esc(me.name || '')}</h2><p>${deps.esc(me.email || '')}</p><p>${deps.esc(roleLine(me))}</p></div><button type="button" class="v2-ib v2-x" data-close>${deps.icon('x')}<span class="vh">Close</span></button></div>
${zoneHtml(m, deps)}
<ul class="v2-menu">
<li><a class="v2-mi" href="${deps.esc(ME_URL)}">${deps.icon('user')}<span>Your account</span></a></li>
${me.facilitates ? `<li><a class="v2-mi" href="${deps.esc(`${ME_URL}${m.review.mock ? '?mock=1' : ''}`)}#groups">${deps.icon('users')}<span>Your groups, as a facilitator</span></a></li>` : ''}
${me.role === 'admin' ? `<li><button type="button" class="v2-mi" id="v2-guideb">${deps.icon('check')}<span>Show the guide again</span></button></li>` : ''}
<li><a class="v2-mi" href="/report">${deps.icon('circle-help')}<span>Report a problem</span></a></li>
<li><button type="button" class="v2-mi" id="v2-signout">${deps.icon('log-out')}<span>Sign out</span></button></li>
</ul></div>`;
}

// the phone sheet behind the Cohort tab: the cohorts, then this cohort's sections
export function cohortSheetHtml(m, deps) {
  const items = navFor(m.me, m.cohort?.id, deps.limits).filter((n) => !['today', 'people'].includes(n.key));
  return `<div class="v2-pop v2-sheet" id="v2-cosheet" role="dialog" aria-modal="true" aria-labelledby="v2-cot" hidden>
<div class="v2-pop-h"><h2 id="v2-cot">${deps.esc(m.cohort?.name || 'Cohorts')}</h2><button type="button" class="v2-ib v2-x" data-close>${deps.icon('x')}<span class="vh">Close</span></button></div>
${items.length ? `<ul class="v2-menu">${items.map((n) => navItemHtml(n, m, deps)).join('')}</ul>` : ''}
${cohortListHtml(m, deps)}</div>`;
}

// the phone tab bar (law 17, 4 tabs): Today, Cohort, People, Me
export function tabbarHtml(m, deps) {
  const allowed = new Set(navFor(m.me, m.cohort?.id, deps.limits).map((n) => n.key));
  const inCohort = !['today', 'people'].includes(m.active);
  const tab = (key, label, ic, extra) => {
    const cur = key === m.active || (key === 'cohort' && inCohort);
    const inner = `${deps.icon(ic)}<span class="l">${label}</span>${tabDotHtml(m.badges[key], deps.esc)}`;
    if (extra) return `<li><button type="button" class="v2-tab${cur ? ' on' : ''}" ${extra} data-key="${key}">${inner}</button></li>`;
    return `<li><a class="v2-tab${cur ? ' on' : ''}" href="${deps.esc(hrefFor(key, m.review, m.cohort?.id))}"${cur ? ' aria-current="page"' : ''} data-key="${key}">${inner}</a></li>`;
  };
  return `<ul>${tab('today', 'Today', 'sun')}${tab('cohort', 'Cohort', 'layers', 'id="v2-tabco" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-cosheet"')}${allowed.has('people') ? tab('people', 'People', 'users') : ''}${tab('me', 'Me', 'user', 'id="v2-tabme" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-mesheet"')}</ul>`;
}

// the top bar's right side (desktop and tablet): one quiet search pill (it opens search; Ctrl or Cmd K too)
export function topbarHtml(m, deps) {
  return `<button type="button" class="v2-qb" id="v2-qb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-find"><span class="pill">${deps.icon('search')}<span>Search</span><kbd aria-hidden="true">${m.mac ? 'Cmd' : 'Ctrl'} K</kbd></span><span class="vh">, pages, people and actions</span></button>`;
}

// the phone app bar: the cohort button (one quiet row), and search
export function appbarHtml(m, deps) {
  return `<button type="button" class="v2-cob" id="v2-cob" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-cosheet"${m.cohorts.length ? '' : ' disabled'}><b>${deps.esc(m.cohort?.name || 'No cohort yet')}</b>${m.cohorts.length ? deps.icon('chevron-down', 'i chv') : ''}<span class="vh">, ${deps.esc(m.cohort ? cohortLine(m.cohort, m.ctx) : '')}, change cohort</span></button>
<button type="button" class="v2-circ" id="v2-pqb" aria-haspopup="dialog" aria-expanded="false" aria-controls="v2-find">${deps.icon('search')}<span class="vh">Search</span></button>`;
}

// search: one field and one list of results (a combobox); the results are drawn by resultsHtml
export function findHtml(m, deps) {
  return `<div class="v2-pop v2-find" id="v2-find" role="dialog" aria-modal="false" aria-labelledby="v2-findt" hidden>
<h2 class="vh" id="v2-findt">Search</h2>
<form class="v2-fform" id="v2-fform" role="search"><label class="vh" for="v2-q">Search pages, people and actions</label>${deps.icon('search')}<input id="v2-q" type="search" data-autofocus placeholder="Pages, people and actions" autocomplete="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-expanded="true" aria-controls="v2-fl" aria-autocomplete="list"><button type="button" class="v2-ib v2-x" data-close>${deps.icon('x')}<span class="vh">Close</span></button></form>
<ul class="v2-fl" id="v2-fl" role="listbox" aria-label="Results"></ul></div>`;
}

export function resultsHtml(list, deps, active = 0) {
  if (!list.length) return `<li class="v2-fnone" role="presentation">Nothing found. Try a page, a name or a verb.</li>`;
  return list
    .map((e, i) => {
      const on = i === active;
      const word = e.kind === 'page' || e.kind === 'action' || e.kind === 'person' ? `<span class="k${e.kind === 'page' ? ' k-page' : ''}">${KIND_WORD[e.kind]}</span>` : '';
      const where = e.where ? `<span>${deps.esc(e.where)}</span>` : '';
      return `<li role="presentation"><div class="v2-fo${on ? ' on' : ''}" role="option" id="v2-fo-${i}" aria-selected="${on}" data-i="${i}">${deps.icon(e.icon)}<span class="t"><b>${deps.esc(e.label)}</b>${where}</span>${word}</div></li>`;
    })
    .join('');
}

// "Today · all cohorts", "Cohort 2 · People"
export function crumbText(m) {
  const item = NAV.find((n) => n.key === m.active);
  if (!item) return m.cohort?.name || '';
  if (item.scope === 'all') return `${item.label} · all cohorts`;
  return m.cohort ? `${m.cohort.name} · ${item.label}` : item.label;
}

export function gateHtml(kind, m, deps) {
  const copy = {
    gate: ['You need team access', 'This page is for the people who run a cohort. Sign in with your team account, or ask an admin to add you.'],
    offline: ['This page is not live yet', 'Open the sample to see how it will work.'],
    error: ['Something went wrong', 'The page could not load. Try again in a minute.'],
  }[kind];
  const acts =
    kind === 'offline'
      ? `<a class="btn btn-primary" href="?mock=1">Open the sample</a>`
      : kind === 'gate'
        ? `<a class="btn btn-primary" href="${deps.esc(`/signin?next=${encodeURIComponent(m.path || ROUTE_PREFIX)}`)}">Sign in</a>`
        : `<button type="button" class="btn btn-primary" data-retry>Try again</button>`;
  return `<div class="v2-gate-in"><img src="${deps.esc(m.base)}logo/horizontal.svg" width="161" height="32" alt="AI Safety India"><h1 tabindex="-1">${copy[0]}</h1><p>${copy[1]}</p><div class="acts">${acts}</div></div>`;
}

// a cohort section with no cohort yet (law 15: one sentence and one action). Who may make a cohort gets the link to
// Cohorts; anyone else is told who can.
const NO_COHORT = {
  people: 'Participants and facilitators show here once you have a cohort.',
  groups: 'Times and groups open once you have a cohort.',
  sessions: 'Sessions show here once you have a cohort.',
  feedback: 'Feedback shows here once you have a cohort.',
};
export function noCohortHtml(m, deps) {
  const item = NAV.find((n) => n.key === m.active);
  if (!item) return '';
  const maker = navFor(m.me, null, deps.limits).some((n) => n.key === 'cohorts');
  const line = maker ? NO_COHORT[item.key] || 'This shows here once you have a cohort.' : 'An admin adds you to a cohort, then this fills in.';
  const act = maker && (linkable('cohorts') || v3Pages.has('settings')) ? `<a class="btn btn-primary" href="${deps.esc(newCohortHref(m.review))}">Create your first cohort</a>` : '';
  // the new Admin says Classes where admin v2 says Sessions (one name for each thing: first-run test 25 Nov 2026)
  const words = (t) => (v3Pages.size ? String(t).replace(/\bSessions\b/g, 'Classes').replace(/\bsessions\b/g, 'classes') : t);
  return `<section class="v2-none" id="v2-none" aria-labelledby="v2-none-t"><h1 id="v2-none-t" tabindex="-1">${deps.esc(words(item.label))}</h1><p>${deps.esc(words(line))}</p>${act}</section>`;
}

// ---------- storage (a per-viewer convenience: wrapped, never required) ----------

const store = {
  get(k) {
    try {
      return globalThis.localStorage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      globalThis.localStorage?.setItem(k, v);
    } catch {
      /* private window: the choice lasts this visit only */
    }
  },
};

/** The page of this site a referrer names: its path and query (no hash), or '' for another site, no referrer or junk. */
export function fromPath(referrer, origin) {
  try {
    const u = new URL(String(referrer || ''));
    return u.origin === origin && /^\/(?![/\\])/.test(u.pathname) ? u.pathname + u.search : '';
  } catch {
    return '';
  }
}

// ---------- mount (the browser) ----------

export function mountShell(doc, opts) {
  const deps = { now: () => Date.now(), ...opts.deps };
  // the drawing of the frame: admin v2's by default; the new Admin (v3) passes its own (admin-v3/shell.views.js).
  // Only the HTML changes: the ids and data attributes the logic below wires to stay the same.
  const V = { sidebarHtml, topbarHtml, appbarHtml, tabbarHtml, switcherHtml, moreHtml, meSheetHtml, cohortSheetHtml, findHtml, gateHtml, noCohortHtml, resultsHtml, crumbText, badgeHtml, tabDotHtml, ...(opts.views || {}) };
  const win = doc.defaultView;
  const $ = (id) => doc.getElementById(id);
  const root = $('v2');
  const review = opts.review;
  const m = {
    review,
    base: opts.base || '/',
    path: win.location.pathname,
    from: fromPath(doc.referrer, win.location.origin), // the page of this site the person came from (a phone Back)
    active: root.dataset.active,
    rail: review.rail || store.get(STORE.rail) === '1',
    mac: /Mac|iPhone|iPad/.test(win.navigator.platform || ''),
    me: null,
    org: null,
    cohorts: [],
    cohort: null,
    badges: {},
    zoneInfo: { show: false },
    ctx: null,
    people: [],
    size: null,
  };
  let openPanel = null;
  let returnFocus = null;
  let found = [];
  let act = 0;
  // the sample stays the sample on every link of the page, not only the sidebar's (carryHref above)
  keepReviewOnLinks(doc, review, () => m.cohort?.id || review.cohort || null);

  const state = () => ({
    me: m.me,
    org: m.org,
    cohorts: m.cohorts,
    cohort: m.cohort,
    zone: m.zoneInfo.zone,
    mock: review.mock,
    review,
    powers: powersFor(m.me, m.cohort?.id, deps.limits),
  });
  const emit = (type, extra) => doc.dispatchEvent(new win.CustomEvent(type, { detail: { ...state(), ...extra } }));
  const say = (text) => {
    const live = $('v2-live');
    if (live) live.textContent = text;
  };

  function setState(s) {
    root.dataset.state = s;
    $('v2-gate').hidden = !['gate', 'offline', 'error'].includes(s);
    $('v2-content').hidden = s !== 'ready' && s !== 'empty';
    root.setAttribute('aria-busy', s === 'loading' ? 'true' : 'false');
  }

  function renderAll() {
    const reopen = openPanel;
    if (openPanel) close(false);
    const now = deps.now();
    const myZone = m.me?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
    m.zoneInfo = zoneChoice({ homeZone: m.org?.homeZone, myZone, want: review.zone || store.get(STORE.zone), now, time: deps.time });
    m.ctx = { now, zone: m.org?.homeZone, time: deps.time, settings: deps.settings };
    $('v2-side').innerHTML = V.sidebarHtml(m, deps);
    $('v2-topr').innerHTML = V.topbarHtml(m, deps);
    $('v2-appbar').innerHTML = V.appbarHtml(m, deps);
    $('v2-tabs').innerHTML = V.tabbarHtml(m, deps);
    $('v2-layer').innerHTML = V.switcherHtml(m, deps) + V.moreHtml(m, deps) + V.meSheetHtml(m, deps) + V.cohortSheetHtml(m, deps) + V.findHtml(m, deps);
    $('v2-crumb').textContent = V.crumbText(m);
    doc.documentElement.classList.toggle('v2-rail', m.rail);
    paintNoCohort();
    wire();
    if (reopen) open(reopen);
  }

  // a cohort section with no cohort yet: the calm empty state stands in for the page (the page's own markup stays,
  // hidden, so it can take over the moment a cohort exists)
  function paintNoCohort() {
    const box = $('v2-content');
    const waits = waitsForCohort(m) && isTeam(m.me);
    let el = $('v2-none');
    if (!waits) {
      el?.remove();
      delete root.dataset.nocohort;
      return;
    }
    const html = V.noCohortHtml(m, deps);
    if (!el) box.insertAdjacentHTML('afterbegin', html);
    else el.outerHTML = html;
    root.dataset.nocohort = '1';
  }

  // ----- the first-run guide (guide.js): the Get started card on Today, the tour, and the Me menu's way back -----
  let guide = null;
  const GUIDE_AGAIN = 'aisi:v2:guide-again';
  function setupLoader() {
    if (typeof opts.source?.setup === 'function') return () => opts.source.setup();
    if (review.mock) return null;
    // the live org record (orgSettings: homeZone, adminCount, connectors), through the helper the pages use
    return () => import(/* @vite-ignore */ `${m.base}firebase/firebase-cohort-shell.js`).then((x) => x.call('orgSettings', {}));
  }
  async function loadGuide() {
    if (m.active !== 'today' || m.me?.role !== 'admin' || guide) return guide;
    try {
      const mod = opts.guide || (await import(/* @vite-ignore */ `${m.base}admin-v2/guide.js`));
      guide = mod.mountGuide(doc, {
        root,
        deps,
        review,
        host: win.location.hostname,
        me: m.me,
        cohorts: () => m.cohorts,
        size: () => root.dataset.size,
        href: (key, hash = '') => hrefFor(key, review, m.cohort?.id) + hash,
        setup: setupLoader(),
        say,
      });
    } catch (e) {
      console.warn('[SHELL] guide', e?.message || e);
      guide = null;
    }
    let again = null;
    try {
      again = win.sessionStorage?.getItem(GUIDE_AGAIN);
      win.sessionStorage?.removeItem(GUIDE_AGAIN);
    } catch {
      again = null;
    }
    if (again && guide) guide.reopen({ tour: true, from: $('v2-meb') });
    return guide;
  }
  // "Show the guide again" (the Me menu, search): the card comes back on Today and the tour starts
  async function reopenGuide() {
    close(false);
    if (m.active === 'today') {
      const g = await loadGuide();
      return g?.reopen({ tour: true, from: phone() ? $('v2-tabme') : $('v2-meb') });
    }
    try {
      win.sessionStorage?.setItem(GUIDE_AGAIN, '1');
    } catch {
      /* Today opens with the card, without the tour */
    }
    win.location.assign(hrefFor('today', review, m.cohort?.id));
  }

  // ----- search (Ctrl K): pages, people, actions and the shell's commands -----
  function paintFound() {
    const list = $('v2-fl');
    if (!list) return;
    list.innerHTML = V.resultsHtml(found, deps, act);
    const q = $('v2-q');
    if (found.length) q.setAttribute('aria-activedescendant', `v2-fo-${act}`);
    else q.removeAttribute('aria-activedescendant');
    doc.getElementById(`v2-fo-${act}`)?.scrollIntoView?.({ block: 'nearest' });
  }
  function refind() {
    m.size = root.dataset.size;
    // law 4: 12 items or fewer in the phone sheet (the field and Close count too)
    found = findIn(searchIndex(m, deps), $('v2-q')?.value || '', { limit: phone() ? 9 : 12 });
    act = 0;
    paintFound();
  }
  function openFind(from) {
    open('v2-find', from);
    $('v2-q').value = '';
    refind();
  }
  function setZone(z) {
    store.set(STORE.zone, z);
    review.zone = z;
    renderAll();
    doc.querySelector(`.v2-zone [data-zone="${z}"]`)?.focus();
    say(`Times shown in ${z === 'mine' ? 'your zone' : m.zoneInfo.homeLabel}`);
    publish();
    emit('v2:zone');
  }
  function toggleRail() {
    m.rail = !m.rail;
    store.set(STORE.rail, m.rail ? '1' : '0');
    doc.documentElement.classList.toggle('v2-rail', m.rail);
    $('v2-railb')?.setAttribute('aria-pressed', String(m.rail));
  }
  async function signOut() {
    close(false);
    emit('v2:signout');
    if (review.mock) return say('Sample: nobody was signed out');
    try {
      await opts.source.signOut?.();
    } finally {
      win.location.assign('/signin');
    }
  }
  // a person: the People page searches for them (here at once; from another page after it opens)
  function findPerson(query) {
    const q = String(query || '').trim().slice(0, 80);
    if (!q) return;
    if (m.active === 'people') {
      say(`Searching People for ${q}`);
      return emit('v2:search', { query: q });
    }
    try {
      win.sessionStorage?.setItem(STORE.find, q);
    } catch {
      /* the People page opens without the search */
    }
    win.location.assign(hrefFor('people', review, m.cohort?.id));
  }
  function pick(e, newTab) {
    if (!e) return;
    if (e.href && newTab) return win.open(e.href, '_blank', 'noopener');
    close(false);
    if (e.kind === 'find' || e.kind === 'person') return findPerson(e.query);
    if (e.cmd === 'switcher') return open(phone() ? 'v2-cosheet' : 'v2-sw', $('v2-swb'));
    if (e.cmd === 'zone:home' || e.cmd === 'zone:mine') return setZone(e.cmd.slice(5));
    if (e.cmd === 'rail') return toggleRail();
    if (e.cmd === 'signout') return signOut();
    if (e.cmd === 'guide') return reopenGuide();
    if (e.href) win.location.assign(e.href);
  }

  // ----- panels: the switcher popover, the Me menu, the phone Cohort sheet. Esc or a click outside closes. -----
  const phone = () => root.dataset.size === 'phone';
  function open(id, from) {
    close(false);
    const p = $(id);
    if (!p) return;
    p.hidden = false;
    // The new Admin's sidebar (6c) has the profile face at its TOP: the Me menu drops down from that face, anchored
    // under it and inside the sidebar, at every width (owner, 25 Nov 2026), never the old pop-up from the foot.
    const face = id === 'v2-mesheet' ? $('v2-meb') : null;
    // on a phone (the new Admin's phone shell) the sidebar is not drawn: the menu is a sheet from the face in the top bar
    const side = !phone() && face?.closest?.('.ax-side');
    p.classList.toggle('as-sheet', !side && (phone() || id === 'v2-cosheet'));
    p.classList.toggle('from-face', !!side);
    if (side) {
      const f = face.getBoundingClientRect();
      const s = side.getBoundingClientRect();
      const o = root.getBoundingClientRect();
      const inset = 8;
      p.style.top = `${Math.round(f.bottom - o.top + 4)}px`;
      p.style.left = `${Math.round(s.left - o.left + inset)}px`;
      p.style.width = `${Math.round(s.width - 2 * inset)}px`;
      p.style.bottom = 'auto';
    }
    $('v2-scrim').hidden = !p.classList.contains('as-sheet');
    returnFocus = from || doc.activeElement;
    for (const b of doc.querySelectorAll(`[aria-controls="${id}"]`)) b.setAttribute('aria-expanded', 'true');
    openPanel = id;
    // the More popover opens beside its row
    if (id === 'v2-more' && !phone()) {
      const r = $('v2-moreb')?.getBoundingClientRect?.();
      const o = root.getBoundingClientRect?.();
      if (r && o) p.style.top = `${Math.max(8, Math.round(r.top - o.top - 8))}px`;
    }
    (p.querySelector('[data-autofocus], .v2-co.on, .v2-co, a, button:not([data-close])') || p).focus();
  }
  function close(restore = true) {
    if (!openPanel) return;
    $(openPanel).hidden = true;
    for (const b of doc.querySelectorAll(`[aria-controls="${openPanel}"]`)) b.setAttribute('aria-expanded', 'false');
    $('v2-scrim').hidden = true;
    openPanel = null;
    if (restore && returnFocus?.isConnected) returnFocus.focus();
  }

  async function chooseCohort(id) {
    const next = m.cohorts.find((c) => c.id === id);
    if (!next || next.id === m.cohort?.id) return close();
    m.cohort = next;
    store.set(STORE.cohort, next.id);
    const u = new win.URL(win.location.href);
    u.searchParams.set('cohort', next.id);
    win.history.replaceState(null, '', u);
    review.cohort = next.id;
    m.badges = {};
    m.people = [];
    close(false);
    renderAll();
    loadExtras();
    $('v2-swb')?.focus();
    say(`${next.name} chosen`);
    publish();
    emit('v2:cohort');
  }

  // the badges and the search names for the current cohort, read together after the frame shows. A newer ask (the
  // cohort changed meanwhile) wins, so an old answer never lands on the new cohort.
  let extrasAsk = 0;
  async function loadExtras() {
    const ask = ++extrasAsk;
    const [badges, people] = await Promise.all([loadBadges(), loadPeople()]);
    if (ask !== extrasAsk) return;
    m.badges = badges;
    m.people = people;
    paintBadges();
  }

  // put the badges into the menu and the phone tabs without drawing them again (focus and open panels stay)
  function paintBadges() {
    for (const a of doc.querySelectorAll('#v2-side .v2-nv[data-key]')) {
      a.querySelector('.v2-n')?.remove();
      const h = V.badgeHtml(m.badges[a.dataset.key], deps.esc);
      if (h) a.insertAdjacentHTML('beforeend', h);
    }
    for (const t of doc.querySelectorAll('#v2-tabs .v2-tab[data-key]')) {
      for (const old of t.querySelectorAll('.v2-tdot, .v2-tdot + .vh')) old.remove();
      const h = V.tabDotHtml(m.badges[t.dataset.key], deps.esc);
      if (h) t.insertAdjacentHTML('beforeend', h);
    }
  }

  async function loadBadges() {
    if (!m.cohort || !opts.source.badges) return {};
    try {
      return (await opts.source.badges(m.cohort.id)) || {};
    } catch {
      return {};
    }
  }

  function wire() {
    const toggle = (id) => (e) => (openPanel === id ? close() : open(id, e.currentTarget));
    $('v2-swb')?.addEventListener('click', (e) => (phone() ? open('v2-cosheet', e.currentTarget) : toggle('v2-sw')(e)));
    $('v2-meb')?.addEventListener('click', toggle('v2-mesheet'));
    $('v2-cob')?.addEventListener('click', toggle('v2-cosheet'));
    $('v2-tabco')?.addEventListener('click', toggle('v2-cosheet'));
    $('v2-tabme')?.addEventListener('click', toggle('v2-mesheet'));
    $('v2-moreb')?.addEventListener('click', toggle('v2-more'));
    $('v2-railb')?.addEventListener('click', toggleRail);
    const findToggle = (e) => (openPanel === 'v2-find' ? close() : openFind(e.currentTarget));
    $('v2-qb')?.addEventListener('click', findToggle);
    $('v2-pqb')?.addEventListener('click', findToggle);
    for (const b of doc.querySelectorAll('#v2-layer [data-find]')) b.addEventListener('click', () => openFind($('v2-qb')));
    for (const b of doc.querySelectorAll('#v2-layer [data-cohort]')) b.addEventListener('click', () => chooseCohort(b.dataset.cohort));
    for (const b of doc.querySelectorAll('#v2-layer [data-close]')) b.addEventListener('click', () => close());
    for (const b of doc.querySelectorAll('.v2-zone [data-zone]')) b.addEventListener('click', () => setZone(b.dataset.zone));
    $('v2-q')?.addEventListener('input', refind);
    $('v2-q')?.addEventListener('keydown', (e) => {
      if (!found.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'Enter') return pick(found[act], e.ctrlKey || e.metaKey);
      act = (act + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
      paintFound();
    });
    $('v2-fform')?.addEventListener('submit', (e) => e.preventDefault());
    $('v2-fl')?.addEventListener('click', (e) => {
      const row = e.target.closest?.('[data-i]');
      if (row) pick(found[Number(row.dataset.i)], e.ctrlKey || e.metaKey);
    });
    $('v2-signout')?.addEventListener('click', signOut);
    $('v2-guideb')?.addEventListener('click', reopenGuide);
  }

  // arrow keys move inside the cohort lists; Esc closes; Ctrl or Cmd + K opens search
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openPanel) {
      e.preventDefault();
      return close();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && $('v2-find')) {
      e.preventDefault();
      return openPanel === 'v2-find' ? close() : openFind(doc.activeElement);
    }
    if (!openPanel || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const rows = [...$(openPanel).querySelectorAll('.v2-co, .v2-nv, .v2-mi')];
    const i = rows.indexOf(doc.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows[j].focus();
  });
  doc.addEventListener('click', (e) => {
    if (!openPanel) return;
    const p = $(openPanel);
    if (p.contains(e.target) || e.target.closest?.(`[aria-controls="${openPanel}"]`)) return;
    close(false);
  });
  // a Tab out of a sheet comes back to its first control (the sheet is modal on the phone)
  doc.addEventListener('focusin', (e) => {
    if (!openPanel || $(openPanel).contains(e.target)) return;
    // a sheet keeps focus inside; a popover (switcher, account menu) closes when focus leaves it, and its button
    // takes focus back unless focus went to something else on purpose (A11Y F-12)
    if ($(openPanel).classList.contains('as-sheet')) return $(openPanel).querySelector('[data-autofocus], button, a')?.focus();
    const btns = [...doc.querySelectorAll(`[aria-controls="${openPanel}"]`)];
    close(false);
    if (btns.includes(e.target)) return;
  });

  // ----- size: phone, tablet or desktop, from the frame's own width (so the framed review states work too) -----
  const frame = $('v2-frame');
  const size = () => {
    const w = frame.clientWidth;
    const s = w <= 760 ? 'phone' : w <= 1100 ? 'tablet' : 'desktop';
    if (root.dataset.size !== s) {
      root.dataset.size = s;
      if (openPanel) close(false);
    }
  };
  size();
  if (win.ResizeObserver) new win.ResizeObserver(size).observe(frame);
  else win.addEventListener('resize', size);

  function publish() {
    win.aisinShell = { ...state(), can: (p) => state().powers.includes(p) };
  }

  async function start() {
    setState('loading');
    let data;
    try {
      data = await opts.source.load();
    } catch {
      $('v2-gate').innerHTML = V.gateHtml('error', m, deps);
      setState('error');
      $('v2-gate').querySelector('[data-retry]')?.addEventListener('click', start);
      return;
    }
    m.me = data.me;
    m.org = data.org || {};
    if (!isTeam(m.me)) {
      $('v2-gate').innerHTML = V.gateHtml('gate', m, deps);
      setState('gate');
      $('v2-gate').querySelector('h1')?.focus();
      return;
    }
    m.cohorts = sortCohorts(data.cohorts);
    m.cohort = pickCohort(m.cohorts, review.cohort, store.get(STORE.cohort), ...ownCohorts(m.me));
    // 2.14 (opening): the frame shows as soon as the person and the cohorts are known. The badge counts and the names
    // for search are two more reads, so they arrive after the frame, both at once, and only patch the menu in place
    // (a badge sits at the end of its row or as a corner dot, so nothing else moves).
    m.badges = {};
    m.people = [];
    renderAll();
    setState(m.cohorts.length ? 'ready' : 'empty');
    publish();
    emit('v2:ready');
    loadExtras();
    if (review.open === 'switcher') open(phone() ? 'v2-cosheet' : 'v2-sw', $('v2-swb'));
    if (review.open === 'me') open('v2-mesheet', $('v2-meb'));
    if (review.open === 'cohort') open('v2-cosheet', $('v2-tabco'));
    if (review.open === 'more' && !phone()) open('v2-more', $('v2-moreb'));
    if (review.open === 'find') openFind($('v2-qb'));
    loadGuide();
    // a person picked in search on another page: the People page searches for them once it has mounted
    if (m.active === 'people') {
      let q = null;
      try {
        q = win.sessionStorage?.getItem(STORE.find);
        win.sessionStorage?.removeItem(STORE.find);
      } catch {
        q = null;
      }
      if (q) win.setTimeout(() => emit('v2:search', { query: String(q).slice(0, 80) }), 400);
    }
  }

  // the people search can name: the source's optional people(cohortId) -> [{ name, line }] (names only, no contact)
  async function loadPeople() {
    if (!m.cohort || typeof opts.source.people !== 'function') return [];
    try {
      const list = await opts.source.people(m.cohort.id);
      return Array.isArray(list) ? list.slice(0, 500) : [];
    } catch {
      return [];
    }
  }

  if (!opts.source) {
    $('v2-gate').innerHTML = V.gateHtml('offline', m, deps);
    setState('offline');
    return { state };
  }
  // a page made a cohort (T09 cohort setup fires admin:cohort-created): read the list again so the switcher has it
  win.addEventListener?.('admin:cohort-created', async () => {
    try {
      const data = await opts.source.load();
      if (!isTeam(data?.me)) return;
      m.cohorts = sortCohorts(data.cohorts);
      m.cohort = m.cohorts.find((c) => c.id === m.cohort?.id) || pickCohort(m.cohorts, review.cohort, store.get(STORE.cohort));
      renderAll();
      setState(m.cohorts.length ? 'ready' : 'empty');
      publish();
      guide?.refresh();
    } catch {
      /* the list stays as it was; a reload shows the new cohort */
    }
  });
  start();
  return { state, chooseCohort, open, close };
}
