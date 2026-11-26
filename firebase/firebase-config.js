// Web app configs (from: firebase apps:sdkconfig web). Not secret; security is in firestore.rules.
// The configs and the host names live in ONE table, shared/sites.js (served as /shared/sites.js). The page picks the
// project of the site it is served on: a test site's host gets that site's project; every live name gets the live one;
// every host in no row (localhost, 127.0.0.1, a preview name, and the server itself, where there is no location) gets
// DEMO_CONFIG, the emulators' demo project, which cannot reach production (security round 5, R5-5). pickConfig below
// is the whole rule; firebase-auth.js refuses to start on a demo config unless the emulators are on. web/test/
// live-host.test.mjs and app-origin.test.mjs check it.
import { DEMO_CONFIG, LIVE_SITE, TEST_SITES, configFor as siteConfigFor, isLiveHost } from '../shared/sites.js';

export const LIVE_CONFIG = LIVE_SITE.firebase;
export { DEMO_CONFIG, isLiveHost };
// the first test site (test.aisafetyindia.org today); kept for code and tests that name it
export const TEST_CONFIG = (TEST_SITES[0] || LIVE_SITE).firebase;
export const TEST_HOSTNAME = (TEST_SITES[0] || LIVE_SITE).host;
// the config for a host name (any case, one trailing dot): its own site's project, a live host's, else the demo one
export const configFor = (hostname, opts) => siteConfigFor(hostname, opts);

export const LOCAL_HOSTS = Object.freeze(['localhost', '127.0.0.1', '[::1]']);
// A tab's choice, read from the query and kept for the tab (sessionStorage), so following a link keeps it:
// ?<word>=1 turns it on, ?<word>=0 off. A blocked store keeps only what this address says.
const tabChoice = (search, store, word, key) => {
  const q = new URLSearchParams(search || '').get(word);
  try {
    if (q === '1') store.setItem(key, '1');
    if (q === '0') store.removeItem(key);
    return q === '1' || (q !== '0' && store.getItem(key) === '1');
  } catch {
    return q === '1';
  }
};
/**
 * Which project this tab talks to (R5-5). A live host: its row, and ?live and ?emulator mean nothing. localhost with
 * ?emulator=1: the demo project on the emulators. Any other host in no row (localhost included): the demo project,
 * unless the tab asked for ?live=1, then the live project under a red LIVE DATA banner (firebase-auth.js).
 *   returns { config, live, local, emulator, liveAsked, demo }
 */
export function pickConfig({ hostname = '', search = '', store = null } = {}) {
  const host = String(hostname || '').toLowerCase();
  const live = isLiveHost(host);
  const local = LOCAL_HOSTS.includes(host);
  const s = store || { getItem: () => null, setItem() {}, removeItem() {} };
  const emulator = !live && local && tabChoice(search, s, 'emulator', 'aisin-emulator');
  const liveAsked = !live && !emulator && tabChoice(search, s, 'live', 'aisin-live');
  const config = emulator ? DEMO_CONFIG : configFor(host, { live: liveAsked });
  return { config, live, local, emulator, liveAsked, demo: /^demo-/.test(config.projectId) };
}
const storeOf = () => {
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
};
export const PICK = pickConfig({ hostname: globalThis.location?.hostname, search: globalThis.location?.search, store: storeOf() });
export const firebaseConfig = PICK.config;
export const firestoreDatabaseId = '(default)';
// App Check (reCAPTCHA Enterprise site key; public, like the rest of this file). Key "AISIN app" on aisafetyindia-nov2026,
// domain app.aisafetyindia.org, made 15 Nov 2026 and registered in Firebase App Check (token time to live 12 hours). The
// console's enforcement stays off: only Forms and Report a problem require a token, in their own code (functions/index.js).
export const APP_CHECK_SITE_KEY = '6Lf2ACEuAAAAAApYt0BCgPkhJpOrUI1X5mJ0S4sF';
export const recaptchaEnterpriseSiteKey = APP_CHECK_SITE_KEY;   // the older name, kept for anything still importing it
