// AISIN Docs in the browser: the entry the pages import. The code is in docs.list.client.js (the list),
// docs.doc.client.js (one doc), docs.panel.client.js (comments and History), docs.sheet.client.js (sheets),
// docs.join.client.js (the private link) and docs.client.common.js (what they share). Data: firestore-log.js, or
// docs.mock.js with ?mock=1 (never on the live host).

import { STATUS_WORDS } from './docs.model.js';

export { startList } from './docs.list.client.js';
export { startDoc } from './docs.doc.client.js';
export { startJoin } from './docs.join.client.js';
export { STATUS_WORDS };
