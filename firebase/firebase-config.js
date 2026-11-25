// Web app configs (from: firebase apps:sdkconfig web). Not secret; security is in firestore.rules.
// The configs and the host names live in ONE table, shared/sites.js (served as /shared/sites.js). The page picks the
// project of the site it is served on: a test site's host gets that site's project; every live name, and every host
// in no row (localhost, and the server itself, where there is no location), gets the live one. Localhost stays on the
// live config, so ?emulator=1 (firebase-auth.js) works exactly as before. test/test-project.test.mjs and
// test/sites.test.mjs check both directions.
import { LIVE_SITE, TEST_SITES, configFor as siteConfigFor } from '../shared/sites.js';

export const LIVE_CONFIG = LIVE_SITE.firebase;
// the first test site (test.aisafetyindia.org today); kept for code and tests that name it
export const TEST_CONFIG = (TEST_SITES[0] || LIVE_SITE).firebase;
export const TEST_HOSTNAME = (TEST_SITES[0] || LIVE_SITE).host;
// the config for a host name (any case, one trailing dot): its own site's project, else live
export const configFor = (hostname) => siteConfigFor(hostname);
export const firebaseConfig = configFor(globalThis.location?.hostname);
export const firestoreDatabaseId = '(default)';
// App Check (reCAPTCHA Enterprise site key; public, like the rest of this file). Key "AISIN app" on aisafetyindia-nov2026,
// domain app.aisafetyindia.org, made 15 Nov 2026 and registered in Firebase App Check (token time to live 12 hours). The
// console's enforcement stays off: only Forms and Report a problem require a token, in their own code (functions/index.js).
export const APP_CHECK_SITE_KEY = '6Lf2ACEuAAAAAApYt0BCgPkhJpOrUI1X5mJ0S4sF';
export const recaptchaEnterpriseSiteKey = APP_CHECK_SITE_KEY;   // the older name, kept for anything still importing it
