// The sites: ONE table of every web address this system answers on. Moving the site to another domain is a change to
// ROWS below and nothing else in code (docs/MOVE-DOMAIN.md has the steps outside the code: Firebase, Hostinger, the
// functions' .env file). Pure data and a few lookups, no imports, so the browser, the Node server and the Cloud
// Functions all read this same file:
//   the browser    firebase/firebase-config.js (which Firebase project a page talks to)
//   the server     server/config.js, server/hosts.js, server/csp.js (our host names, X-Forwarded-Host, live or test,
//                  noindex, review states, link rewriting, canonical addresses, the CSP's Firebase hosts)
//   the functions  firebase/functions/src/config.js (links in emails, uptime checks, own referrers), through the copy
//                  tools/bundle-shared.mjs writes to firebase/functions/shared/sites.js
//
// A row:
//   id         short name, used in logs and the uptime list ('live', 'test')
//   live       true for the one public site: HSTS, indexed by search engines, review states (?mock=1) off, no sample
//              certificate. false: a test site (noindex, review states on). Exactly one row is live.
//   canonical  https origin of the site, no path: every link, canonical tag, sitemap entry and email link uses it
//   hosts      every host name that serves this site (lower case, no port). The canonical host must be one of them.
//   redirects  host names (also in hosts) that answer with ONE 301 to the same path on canonical (www today)
//   project    the Firebase project id; firebase.projectId must be the same. The live project is never a test one.
//   firebase   the public web config (firebase apps:sdkconfig web). Not secret: security is in firestore.rules.
//   appOrigin  https origin of the team app for this site (admin, account, sign in; the app repo, Firebase Hosting).
//              Connect returns, admin and account links in emails use it, never canonical. Its host is the app's own:
//              in no row's hosts, and a test row's appOrigin is never the live one (security review F6, F15).
//
//   appAliases optional: more host names the team app of this row answers on or is planned on (apps.aisafetyindia.org).
//              They count as live hosts of a live row (isLiveHost: review states off) and get its project. Never a site host.
//
// A host that is in no row (localhost, a preview name) is served as a test site with links that point at itself, and
// its pages talk to NO real project (security round 5, R5-5): configFor gives them DEMO_CONFIG, the emulators' demo
// project, which can never reach production. A page there reaches the live project only with an explicit opt in
// (?live=1, firebase/firebase-config.js pickConfig), under a red LIVE DATA banner.
export const REGION = 'asia-south1';

// The origin the build writes into the pages and the email templates (src/astro/lib/share.ts SITE, src/data/facts.json,
// the Python generators, src/emails). The server rewrites it to the site's own canonical when they differ, and the
// functions do the same for emails, so a domain move needs no rebuild. Change it only together with those files.
export const BUILT_ORIGIN = 'https://aisafetyindia.org';

// The app on this computer (astro dev, or the Hosting emulator): links and Connect returns of a demo- project
// (the emulators) go here. Only these two; a page on any other host that is in no row is not the app.
export const LOCAL_APP_ORIGINS = Object.freeze(['http://localhost:4321', 'http://127.0.0.1:4321']);

// The public web config of a page on a host in no row (localhost, 127.0.0.1, a preview name): the emulators' demo
// project (firebase emulators:exec --project demo-aisin). A demo- project id has no real project behind it, so nothing
// from such a page can read or write production data. No live key is in it.
export const DEMO_PROJECT = 'demo-aisin';
export const DEMO_CONFIG = Object.freeze({
  apiKey: 'demo-key-not-a-real-project',
  authDomain: `${DEMO_PROJECT}.firebaseapp.com`,
  projectId: DEMO_PROJECT,
  storageBucket: `${DEMO_PROJECT}.appspot.com`,
  messagingSenderId: 'YOUR_SENDER_ID',
  appId: `1:000000000000:web:${DEMO_PROJECT}`,
});

export const ROWS = [
  {
    id: 'live',
    live: true,
    canonical: 'https://www.aisafetyindia.org',   // www is the main address (owner, 12 Nov 2026; website 2.14)
    hosts: ['aisafetyindia.org', 'www.aisafetyindia.org', 'aisafetyindia.com', 'www.aisafetyindia.com'],
    redirects: ['aisafetyindia.org'],
    // The production project since 11 Nov 2026 (docs/build/APP-LIVE-PLAN.md). authDomain stays on firebaseapp.com
    // until app.aisafetyindia.org is verified as a custom domain.
    project: 'aisafetyindia-nov2026',
    appOrigin: 'https://app.aisafetyindia.org',
    // the planned app host (docs/build/CALENDAR-PLAN.md, CLAUDE-CONNECT-PLAN.md) and the .com twin of the app host the
    // old page regexes counted as live: live hosts already, so review states stay off there (R5-6)
    appAliases: ['apps.aisafetyindia.org', 'app.aisafetyindia.com'],
    firebase: {
      apiKey: 'YOUR_FIREBASE_WEB_API_KEY',
      authDomain: 'aisafetyindia-nov2026.firebaseapp.com',
      projectId: 'aisafetyindia-nov2026',
      storageBucket: 'aisafetyindia-nov2026.firebasestorage.app',
      messagingSenderId: 'YOUR_SENDER_ID',
      appId: 'YOUR_APP_ID',
    },
  },
  {
    id: 'test',
    live: false,
    canonical: 'https://test.aisafetyindia.org',
    hosts: ['test.aisafetyindia.org'],
    redirects: [],
    // UNUSED for now: the app has no test site since 11 Nov 2026. Kept so the old project stays a known, non-live row.
    project: 'aisafetyindia-web',
    appOrigin: 'https://apps-test.aisafetyindia.org',
    firebase: {
      apiKey: 'YOUR_FIREBASE_WEB_API_KEY',
      authDomain: 'aisafetyindia-web.firebaseapp.com',
      projectId: 'aisafetyindia-web',
      storageBucket: 'aisafetyindia-web.firebasestorage.app',
      messagingSenderId: 'YOUR_SENDER_ID',
      appId: 'YOUR_APP_ID',
    },
  },
];

// A host name as we compare it: the first entry of a list, lower case, without the port and without ONE trailing dot
// ('aisafetyindia.org.' is the same site as 'aisafetyindia.org' to a browser and to DNS).
export const normHost = (v) =>
  String(v ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
const freeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

// The table from rows, checked; throws on the first thing wrong, so a bad row stops the server, the tests and a deploy
// instead of sending a visitor to the wrong project. Tests build other tables with it (a made-up third domain).
export function makeSites(rows) {
  const bad = (m) => {
    throw new Error(`shared/sites.js: ${m}`);
  };
  if (!Array.isArray(rows) || !rows.length) bad('no sites');
  const seen = new Map();
  const sites = rows.map((r) => {
    if (!r || !/^[a-z0-9-]{1,20}$/.test(r.id)) bad(`a row needs an id like "live": ${JSON.stringify(r?.id)}`);
    const where = `site "${r.id}"`;
    if (typeof r.live !== 'boolean') bad(`${where}: live must be true or false`);
    let u;
    try {
      u = new URL(r.canonical);
    } catch {
      bad(`${where}: canonical is not an address`);
    }
    if (u.protocol !== 'https:' || u.origin !== r.canonical || u.port)
      bad(`${where}: canonical must be https://<host> with no path, port or slash`);
    const hosts = r.hosts,
      redirects = r.redirects || [];
    if (!Array.isArray(hosts) || !hosts.length) bad(`${where}: hosts is empty`);
    for (const h of [...hosts, ...redirects])
      if (typeof h !== 'string' || h !== normHost(h) || !HOST.test(h)) bad(`${where}: "${h}" is not a lower case host name`);
    if (!hosts.includes(u.hostname)) bad(`${where}: the canonical host ${u.hostname} must be in hosts`);
    for (const h of redirects) if (!hosts.includes(h)) bad(`${where}: redirect ${h} must be in hosts`);
    if (redirects.includes(u.hostname)) bad(`${where}: the canonical host cannot redirect to itself`);
    for (const h of hosts) {
      if (seen.has(h)) bad(`${h} is in two sites (${seen.get(h)} and ${r.id})`);
      seen.set(h, r.id);
    }
    if (!PROJECT.test(r.project || '')) bad(`${where}: project "${r.project}" is not a Firebase project id`);
    const f = r.firebase || {};
    for (const k of FIELDS) if (typeof f[k] !== 'string' || !f[k]) bad(`${where}: firebase.${k} is missing`);
    if (f.projectId !== r.project) bad(`${where}: firebase.projectId (${f.projectId}) is not project (${r.project})`);
    if (!HOST.test(f.authDomain)) bad(`${where}: firebase.authDomain is not a host name`);
    let a;
    try {
      a = new URL(r.appOrigin);
    } catch {
      bad(`${where}: appOrigin is not an address`);
    }
    if (a.protocol !== 'https:' || a.origin !== r.appOrigin || a.port) bad(`${where}: appOrigin must be https://<host> with no path, port or slash`);
    const appAliases = r.appAliases || [];
    if (!Array.isArray(appAliases)) bad(`${where}: appAliases must be a list`);
    for (const h of appAliases) if (typeof h !== 'string' || h !== normHost(h) || !HOST.test(h)) bad(`${where}: app alias "${h}" is not a lower case host name`);
    return {
      id: r.id,
      live: r.live,
      canonical: r.canonical,
      host: u.hostname,
      hosts: [...hosts],
      redirects: [...redirects],
      project: r.project,
      firebase: Object.fromEntries(FIELDS.map((k) => [k, f[k]])),
      indexing: r.live,
      reviewStates: !r.live,
      functionsOrigin: `https://${REGION}-${r.project}.cloudfunctions.net`,
      authOrigin: `https://${f.authDomain}`,
      appOrigin: r.appOrigin,
      appHost: a.hostname,
      appAliases: [...appAliases],
    };
  });
  const live = sites.filter((s) => s.live);
  if (live.length !== 1) bad(`exactly one site must be live, found ${live.length}`);
  const LIVE_SITE = live[0];
  for (const s of sites) if (!s.live && s.project === LIVE_SITE.project) bad(`test site "${s.id}" uses the live project ${s.project}`);
  const appSeen = new Map();
  for (const s of sites) {
    if (seen.has(s.appHost)) bad(`site "${s.id}": the app host ${s.appHost} is a site host (${seen.get(s.appHost)}); the app has its own host`);
    if (appSeen.has(s.appHost)) bad(`site "${s.id}": appOrigin ${s.appOrigin} is also the app of "${appSeen.get(s.appHost)}"`);
    appSeen.set(s.appHost, s.id);
  }
  for (const s of sites)
    for (const h of s.appAliases) {
      if (seen.has(h) || appSeen.has(h)) bad(`site "${s.id}": app alias ${h} is already a site or app host`);
      appSeen.set(h, s.id);
    }
  const SITES = freeze(sites);
  const byHost = new Map(SITES.flatMap((s) => s.hosts.map((h) => [h, s])));
  const byAppHost = new Map(SITES.map((s) => [s.appHost, s]));
  const siteForHost = (h) => byHost.get(normHost(h)) || byAppHost.get(normHost(h)) || null;
  // The hosts where the real system runs (R5-6, one list for every page): every host of the live row, its app host and
  // app aliases, and the live project's own Firebase Hosting names (<project>.web.app and <project>.firebaseapp.com,
  // which serve the same app). On these, review states (?mock=1) are off and ?live / ?emulator mean nothing. A test
  // row's hosts (test, apps-test) are not live: review states stay on there. Built from the rows, never a regex in a page.
  const LIVE_HOSTS = Object.freeze([
    ...new Set([
      ...LIVE_SITE.hosts,
      LIVE_SITE.appHost,
      ...LIVE_SITE.appAliases,
      `${LIVE_SITE.project}.web.app`,
      `${LIVE_SITE.project}.firebaseapp.com`,
    ]),
  ]);
  const liveSet = new Set(LIVE_HOSTS);
  const isLiveHost = (h) => liveSet.has(normHost(h));
  // the row of a host: its own row, else the live row for a live host (an alias, a Firebase Hosting name), else null
  const rowOfLiveHost = (h) => siteForHost(h) || (isLiveHost(h) ? LIVE_SITE : null);
  const siteForProject = (p) => SITES.find((s) => s.project === p) || null;
  // the site whose canonical is this origin (a trailing slash allowed), or null
  const siteForOrigin = (o) => {
    const v = String(o ?? '')
      .trim()
      .replace(/\/+$/, '');
    return SITES.find((s) => s.canonical === v) || null;
  };
  return freeze({
    SITES,
    LIVE_SITE,
    TEST_SITES: SITES.filter((s) => !s.live),
    ALL_HOSTS: [...byHost.keys()],
    siteForHost,
    siteForProject,
    siteForOrigin,
    APP_ORIGINS: SITES.map((s) => s.appOrigin),
    // the app origin of a Firebase project: its row's appOrigin; a demo- project (the emulators) is the local app;
    // any other project is in no row and gets null (never a guess)
    appOriginForProject: (p) => siteForProject(p)?.appOrigin || (/^demo-/.test(String(p ?? '')) ? LOCAL_APP_ORIGINS[0] : null),
    LIVE_HOSTS,
    isLiveHost,
    // the public web config for a page on this host (R5-5): its own site's project; a live host's alias or Firebase
    // Hosting name gets the live project; any other host (localhost, 127.0.0.1, a preview name, none) gets DEMO_CONFIG,
    // unless the caller passes { live: true } (an explicit ?live=1 opt in, firebase-config.js pickConfig)
    configFor: (h, { live = false } = {}) => (rowOfLiveHost(h) || (live === true ? LIVE_SITE : null))?.firebase || DEMO_CONFIG,
    // the origin links on this host point at: its site's canonical, or the host itself when it is in no row ('' for none)
    originFor: (h) => {
      const n = normHost(h);
      return siteForHost(n)?.canonical || (n ? `https://${n}` : '');
    },
  });
}

export const TABLE = makeSites(ROWS);
export const { SITES, LIVE_SITE, TEST_SITES, ALL_HOSTS, APP_ORIGINS, LIVE_HOSTS, isLiveHost, siteForHost, siteForProject, siteForOrigin, appOriginForProject, configFor, originFor } = TABLE;
