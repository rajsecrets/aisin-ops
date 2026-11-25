// The one HTML escape (Phase 7, item 6). Text and attribute values both: & < > " ' become entities, null and undefined
// become ''. Plain ES module with no imports, so the server (Node) and the browser load the same file:
//   server/events-render.js, server/orgs.js and server/substack.js (through events-render.js) on the server;
//   certificate.js (the public certificate page and admin-certificates.html) in the browser.
// Inline page scripts that cannot import it keep a copy of this exact expression; test/esc.test.mjs checks every copy.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
