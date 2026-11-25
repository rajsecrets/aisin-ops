# INTEGRATION T23: weekly feedback form

Files (T23 owns the first seven; the two tests are new files with T23 names):
- `firebase/functions/src/cohort/feedback.js`: `feedbackView`, `sendFeedback`, `callables`, `toHttpsError`,
  `FeedbackError`, `MESSAGES`, `windowOf`, `acceptTime`, `checkAnswers`, `formFor`, `DEFAULT_FORM`, `FEEDBACK`, `PATHS`
- `src/astro/member/feedback.astro` (component), `feedback.client.js`, `feedback.view.js`, `feedback.queue.js`,
  `feedback.css`, `feedback.mock.json`
- `firebase/functions/test/cohort-feedback.test.js` (15 tests, fakes only)
- `test/cohort-feedback-page.test.mjs` (11 tests: markup and offline queue)

## 1. Tests to register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-feedback.test.js` (offline, no emulator).
  `scripts.check`: add `node --check src/cohort/feedback.js`.
- Root `package.json` `test` list: add `test/cohort-feedback-page.test.mjs`.
- The functions test reads `shared/time.js` and `shared/settings.js` from the repo through the same resolve hook as
  T14's test, until `tools/bundle-shared.mjs` copies them into `firebase/functions/shared/`.

## 2. index.js wiring (functions)
```js
import { onCall, HttpsError } from 'firebase-functions/https';
import { callables as feedbackCallables, toHttpsError as feedbackError } from './src/cohort/feedback.js';
import { writeEvent } from './src/cohort/events.js'; // T02

const feedback = feedbackCallables({
  db, now: () => Date.now(), writeEvent, org: { homeZone: ORG_HOME_ZONE /* from the org record, never in code */ },
  notify: push, // optional, T29: { send({ uid, kind: 'feedbackThanks', cohortId, data }) }; skipped in test mode
  // paths: { ... } only if T24 or T26 store marks, windows or visits elsewhere (defaults in PATHS)
});
const wrapFb = (fn) => async (req) => { try { return await fn(req); } catch (e) { throw feedbackError(e, HttpsError); } };
export const feedbackView = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 10 }, wrapFb(feedback.feedbackView));
export const sendFeedback = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 20 }, wrapFb(feedback.sendFeedback));
```
`writeEvent` is called inside the transaction with `{ cohortId, type, actor, object, before, after, reason, key }`.
Types: `answer.receive`, `answer.edit`, `attendance.mark`. Objects: `answers/<id>`, `attendance/<id>`. Events never
hold answer text (the audit log is kept forever, LOGIC 5.6).

## 3. Page
Add `src/astro/pages/account/feedback.astro` (URL `/account/feedback?session=<instance id>`), a bare page with
`noindex, nofollow`, brand fonts, no site header (the zen screen has its own top line), and the component:
```astro
---
import Feedback from '../../member/feedback.astro';
---
<!-- inside the same bare private layout T14 uses for /account/confirm -->
<Feedback />
```
Register it in `tools/astro-pages.mjs` (`NEW_PAGES`, Astro only) and add `/account/feedback` to
`docs/migration/url-inventory.json` (private, noindex, not in the sitemap). The client loads
`/firebase/firebase-auth.js` (same as every account page). Links into the form (weekly email T22, doc block,
dashboards T27, end-of-session push T29) use `/account/feedback?session=<sessionId>`. Review states: `?mock=1&state=`
open, sent, edit, done, visitor, queued, notYet, closed, void, cancelled, facilitator, away, notExpected, signedOut,
error, loading; `&fail=offline|closed` makes the next Send fail that way.

## 4. Firestore
No rules change: every read and write goes through the two callables, and the final deny-all rule covers the new
server-only collections. Shapes (defaults in `PATHS`, overridable through `deps.paths`):
- `answers/{sessionId}_{uid}`: `{ cohortId, sessionId, groupId, trackId, number, uid, asVisitor, formVersion,
  values, hasPrivate, receivedAt, writtenAt, via: live|queued, edits, editedAt?, credit, void, clientId }`.
  T24 sets `void` (case 7); the digest (2.15) reads `values` without names.
- `feedbackPrivate/{answerId}`: `{ cohortId, sessionId, groupId, uid, text, at }`: team only, never a facilitator or
  a digest.
- `attendance/{cohortId}_{uid}_s{k}`: the mark: `{ cohortId, uid, number, value: Attended|AttendedElsewhere, final:
  false, source: 'form', sessionId, answerId, version, at }`. T24 judges misses and finality on the same record.
- Read, written by others: `feedbackWindows/{sessionId}` (T24: `{ state, opensAt, closesAt, extendedUntil }`; when
  absent the window is derived from the session and `feedback.windowHours`), `visits/{ownSessionId}_{uid}` (T26:
  `{ hostSessionId, state }`; a Booked one sends the member to the host form), `sessions/{id}.visitorUids` (booked
  visitors of the host instance), `users/{uid}.name` (first names on the form), optional
  `cohort.tracks[].weeks[k-1]` (session title) and `cohort.feedbackForms[trackId]` (the admin's question template).
- Suggested TTL: none (retention, LOGIC 5.6, is the deletion job's).

## 5. Behaviour notes
- G-A1 to G-A3 on the server; the browser clock is used only for a queued answer, corrected by the offset measured on
  the device's last server reply (at most 24 hours old) and only within `feedback.offlineGraceHours`.
- Edits until the window closes; the same `clientId` again is a no-op (retries and the offline queue never double count).
- One credit per session number (I18): a second answer is kept as feedback only and the page says so.
- `auto.feedbackOpen` and `auto.attendanceMark` are Locked to Automatic, so no mode check; test mode sends no push.
- Design decision taken from DECISIONS-v3 (newer than LOGIC 1.1 object 24): the two required questions use a 1 to 10
  scale, not 1 to 5.
- npm dependencies: none. Third party code: Lucide icon paths (ISC, https://lucide.dev): lock and check, inline in
  `feedback.view.js`.
