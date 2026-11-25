// Review mode (?mock=1, as, state, the Docs and Forms samples) is allowed on this computer and on the test hosts of
// shared/sites.js, and nowhere else. The pure rule is reviewAllowed in suite.frame.js (it has no import, because the
// Admin frame writes it into the page as text); this file only adds the test hosts, read from shared/sites.js, so a
// moved or new test domain is a ROWS change there and nothing here.
import { TABLE } from '../../../../shared/sites.js';
import { reviewAllowed as rule } from './suite.frame.js';

/** every host name of every site that is not live: its hosts and its app host (today test.aisafetyindia.org and
 *  apps-test.aisafetyindia.org). The live row's hosts and app host are never in it. */
export const testHostsOf = (table) => table.TEST_SITES.flatMap((s) => [...s.hosts, s.appHost]);
export const TEST_HOSTS = Object.freeze(testHostsOf(TABLE));

/** may this host show review mode? false for the live site, the app host, *.web.app, *.firebaseapp.com and any unknown host */
export const reviewAllowed = (host, hosts = TEST_HOSTS) => rule(host, hosts);

/** every query word that only review mode reads; a page on a host that does not allow review never sees them */
export const REVIEW_WORDS = Object.freeze(['mock', 'as', 'state', 'w', 'rail', 'open', 'zone', 'now', 'grid', 'cohortstatus']);
