# INTEGRATION-T12: decisions in batches by track

What the coordinator registers. Nothing below was edited by T12.

## Files (T12 owns them)

| File | What |
|---|---|
| `firebase/functions/src/cohort/decisions.js` | `createDecisions(deps)` -> `{ preview, send, undo, run, syncApproval }`; `handlers(service)` -> the four callables; pure `summarise()` |
| `src/astro/admin-v2/decisions.view.js` | Screen markup, pure (no imports, no DOM) |
| `src/astro/admin-v2/decisions.client.js` | Screen controller (live callables, or `?mock=1`) |
| `src/astro/admin-v2/decisions.body.html` | Body with `__DATA__` and `__SCRIPT__` |
| `src/astro/admin-v2/decisions.css` | Styles, brand tokens only, every class `dz-` |
| `src/astro/admin-v2/decisions.mock.json` | Fictional sample for review states |
| `src/astro/admin-v2/decisions.functions.test.mjs` | 28 tests of the functions, offline fakes |
| `src/astro/admin-v2/decisions.view.test.mjs` | 18 tests of the screen |

The tests sit beside the screen because T12 owns no test folder. Move them if you like (`decisions.functions.test.mjs` to `firebase/functions/test/cohort-decisions.test.js`, fix its two relative paths).

## Tests to register

- Root `package.json` `test`: add `src/astro/admin-v2/decisions.view.test.mjs` and `src/astro/admin-v2/decisions.functions.test.mjs`. The functions test imports `firebase-functions` from `firebase/functions/node_modules`, so it needs `npm ci --prefix firebase/functions` first (already there in this checkout). If you would rather keep the root suite free of functions code, put the second one in `firebase/functions/package.json` `test` instead.
- The functions test has a resolve hook: it reads `shared/logic`, `shared/settings.js` and `shared/time.js` from the repo until `node tools/bundle-shared.mjs` has copied them into `firebase/functions/shared/`. Run the bundle: decisions.js imports `../../shared/logic/index.js`, `../../shared/settings.js`, `../../shared/time.js`, `../../shared/schemas/cohort.js`.
- `firebase/functions/package.json` `check`: add `node --check src/cohort/decisions.js`.

## firebase/functions/index.js

```js
import { onCall } from 'firebase-functions/https';
import { getFirestore } from 'firebase-admin/firestore';
import { createDecisions, handlers as decisionHandlers } from './src/cohort/decisions.js';
import { writeEvent } from './src/cohort/events.js';          // T02
import { schedule, cancel } from './src/cohort/jobs.js';       // T04 (or T16's undo service: same two calls)

const decisions = createDecisions({ db: getFirestore(), writeEvent, schedule, cancel });
const dh = decisionHandlers(decisions);
const opts = { region: 'asia-south1', memory: '256MiB', maxInstances: 2, timeoutSeconds: 120 };
export const decisionsOverview = onCall(opts, dh.decisionsOverview);
export const previewDecisionBatch = onCall(opts, dh.previewDecisionBatch);
export const sendDecisionBatch = onCall(opts, dh.sendDecisionBatch);
export const undoDecisionBatch = onCall(opts, dh.undoDecisionBatch);
// the job: T04 calls decisions.run({ batchId }) for task 'decisions.run' at runAt (key 'decisions.run:<batchId>');
// timeoutSeconds 540 for it, so a 5,000 person track (125 transactions of 40) finishes in one go. A retry is safe.
// Needs you: on every applications write in a v2 cohort, call decisions.syncApproval({ cohortId, trackId }).
```

Interfaces T12 expects (written against them, tested with fakes):
- T02 `writeEvent(tx, { cohortId, type, actor: { uid, role, power? }, object: 'collection/id', before, after, reason? })`. T12 passes `cohortId` as an extra field because the event doc needs it. Types used: `decision.batchHeld`, `decision.batchUndone`, `decision.batchSending`, `decision.batchStopped`, `decision.send` (E7's audit row), `application.decisionSent`, `application.interviewInvited`, `offer.sent`, `waitlist.entryCreated`, `facilitator.invited`, `cohort.status`, `approval.created`, `approval.updated`, `approval.done`.
- T04 / T16 `schedule({ key, runAt, task, payload })` runs `task` once per `key` at `runAt` (ms); `cancel(key)` best effort. `run()` checks the batch state itself, so a late or double run does nothing wrong.
- T22 templates (data in snake case, every time already in the recipient's zone with its zone name): `cohort-decision-accepted` (first_name, cohort, track, deadline, action_url = confirm link), `cohort-decision-waitlisted`, `cohort-decision-rejected`, `cohort-decision-interview` (action_url = booking link), `cohort-decision-facilitator-accepted` (action_url = account), and the facilitator `-waitlisted`, `-rejected`, `-interview`. Test mode adds `test: true` and `test_for` (the real address); the template should say TEST in the subject. Register them in `src/emails/bundle-templates.mjs`.
- T14 `/account/confirm?offer=<offerId>` reads `offers/{cohortId}__{appId}__decision`. T15 reads `waitlists/{cohortId}_{trackId}/entries/{appId}` (rank from 1, after any entries already there).

## firestore.rules (block with tests to add)

All four collections are written only by the server. Reads:

```
match /decisionBatches/{id} { allow read: if hasPower(resource.data.cohortId, 'decide'); allow write: if false; }
match /decisionLocks/{id}   { allow read: if hasPower(resource.data.cohortId, 'decide'); allow write: if false; }
match /approvals/{id}       { allow read: if isAdmin() || (isOperator() && hasPower(resource.data.cohortId, 'approve')); allow write: if false; }
match /offers/{id}          { allow read: if signedIn() && (resource.data.personId == request.auth.uid || hasPower(resource.data.cohortId, 'people') || hasPower(resource.data.cohortId, 'decide')); allow write: if false; }
match /waitlists/{list}/entries/{id} { allow read: if hasPower(resource.data.cohortId, 'people') || hasPower(resource.data.cohortId, 'decide'); allow write: if false; }
match /facilitators/{id}    { allow read: if signedIn() && (resource.data.personId == request.auth.uid || hasPower(resource.data.cohortId, 'people')); allow write: if false; }
```

Tests: no client writes any of them (admins included); an operator without `decide` reads no batch; a person reads only their own offer, never another's; nobody but the team reads a waitlist entry (the rank is never shown to the person). If T15 or T14 already add `offers`, `waitlists` or `facilitators`, keep theirs and drop these lines. The applications fields T12 writes (`decision`, `decisionSentAt`, `batchId`, `interviewInviteSentAt`, `interviewBatchId`, `version`) are server writes; `appShapeOk` must not need them from a browser.

Firestore index: `applications` by `cohortId` (single field, automatic). No composite index.

## Page (tools/astro-pages.mjs, a page in src/astro/pages/)

Suggested `src/astro/pages/admin-v2-decisions.astro` (URL `/admin-v2-decisions`, or whatever T05 names the admin v2 routes; add it to `docs/migration/url-inventory.json` and `NEW_PAGES`):

```astro
---
import bodyRaw from '../admin-v2/decisions.body.html?raw';
import viewRaw from '../admin-v2/decisions.view.js?raw';
import clientRaw from '../admin-v2/decisions.client.js?raw';
import cssRaw from '../admin-v2/decisions.css?raw';
import mockRaw from '../admin-v2/decisions.mock.json?raw';
import { body, compact } from '../admin/data';
import AdminV2 from '../layouts/AdminV2.astro';   // T05
const script = `${viewRaw}\n${clientRaw}`.replace(/<\//g, '<\\/');
const html = body('admin-v2-decisions.html', bodyRaw.replace('__SCRIPT__', () => script), `{"mock":${compact(mockRaw)}}`.replace(/<\//g, '<\\/'));
---
<AdminV2 page="admin-v2-decisions.html" title="Decisions · AI Safety India Admin" active="cohorts"><Fragment slot="head" set:html={`<style>${cssRaw}</style>`} /><Fragment set:html={html} /></AdminV2>
```

The body is the content area only (a `section`, no `main`): it expects the AdminV2 shell around it. The view and the client are one inline module (the CSP hash covers it). The client loads `./firebase/firebase-auth.js` and the Firebase functions SDK, as the other admin pages do.

Review states (localhost and the test host only): `?mock=1` with `&state=ready|blocked|held|sent|off|over`, `&sheet=preview`, `&typed=1`, `&gate=signed-out|no-access|no-cohort|error`. Cohort for live data: `?cohort=<id>`.

`test/esc.test.mjs` scans browser code for escape copies: `decisions.view.js` holds the exact shared expression, so it passes as it is.

## npm dependencies

None. No third party code.

## Choices marked proposed (owner can change)

- Mode Off: the batch can not be sent at all (nothing goes silently); the screen says how to turn it on.
- Interview: the batch sends the booking email and the application stays Interview (with `interviewInviteSentAt`), so its final decision goes in a later batch. LOGIC 2.1 lists Interview to DecisionSent, which would leave no way to send the final email.
- Typed track name: case and extra spaces do not matter.
- Seats: `track.seats` or `track.overrides.seats`; with neither, no seat check. Over the seats blocks until the sender ticks "Send anyway" (logged as the reason).
- Interview booking link: `track.interviewBookingUrl`, `track.overrides.interviewBookingUrl` or `cohort.interviewBookingUrl` (https only); missing blocks a batch that has interviews. Home zone: `cohort.homeZone`; test mode: `cohort.testMode`. If T09 names these fields differently, change the three readers at the top of decisions.js.
- Night rule (3.3 rule 2): a decision email that would land at night carries `notBefore` (09:00 the person's zone). The mailer does not read `notBefore` yet; until it does the email goes at once.
- Facilitator applications marked Waitlisted get the waitlist email but no waitlist entry (the waitlist is for participant seats).
