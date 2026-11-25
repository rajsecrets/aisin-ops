# INTEGRATION G8: push callables, the push sender, and the /app install page

## Files (G8 owns)
- `firebase/functions/src/cohort/push.js`: `pushCallables(deps)` (registerPushDevice, unregisterPushDevice,
  getPushPrefs, setPushPrefs), `createPushSender(deps).send(msg)`, `pushJob(deps)` and `registerPushJobs(runner, deps)`
  (T04 job `pushSend`, automation `auto.push`, provider `push`), `channelsFor(prefs, kind)`, `firebaseMessaging()`,
  `toHttpsError`.
- `firebase/functions/test/cohort-push.test.js`: 17 tests, offline (fake Firestore, fake FCM, the real T04 runner).
- `src/astro/member/app-install.astro` (component), `app-install.view.js` (markup, pure), `app-install.client.js`,
  `app-install.css`, `app-install.test.mjs` (8 tests).

## 1. Register
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-push.test.js`; `scripts.check`: add
  `node --check src/cohort/push.js`.
- `package.json` `scripts.test`: add `src/astro/member/app-install.test.mjs` (or move it to `test/` and change its
  three `./app-install.*` paths to `../src/astro/member/app-install.*`).
- `tools/bundle-shared.mjs` must have copied `shared/time.js` and `shared/settings.js` into `firebase/functions/shared/`
  (push.js imports them; the test reads the repo copy until then).
- npm dependencies: none. `firebase-admin/messaging` (`sendEach`, firebase-admin 11.7+) is already installed.

## 2. `firebase/functions/index.js`
```js
import { pushCallables, registerPushJobs, createPushSender, firebaseMessaging, toHttpsError as pushError } from './src/cohort/push.js';
import { writeEvent } from './src/cohort/events.js';
const pushDeps = { db: getFirestore(), now: () => Date.now(), writeEvent: (tx, i) => writeEvent(tx, i, { db: getFirestore() }), org: { homeZone } };
const pc = pushCallables(pushDeps);
const call = (fn) => onCall({ region: 'asia-south1', memory: '256MiB', maxInstances: 2, enforceAppCheck: ENFORCE_APP_CHECK },
  async (req) => { try { return await fn(req); } catch (e) { throw pushError(e, HttpsError); } });
export const registerPushDevice = call(pc.registerPushDevice);
export const unregisterPushDevice = call(pc.unregisterPushDevice);
export const getPushPrefs = call(pc.getPushPrefs);
export const setPushPrefs = call(pc.setPushPrefs);
// in registerCohortJobs(r) (T04 notes):
registerPushJobs(r, { ...pushDeps, messaging: await firebaseMessaging() });
// the sender every other job gets as deps.push:
const push = createPushSender({ ...pushDeps, runner: r });
```
- Test mode sends only to `cohort.testRecipientUids` (team uids, next to T04's `testRecipients` emails), title
  marked `TEST: `; none set means nothing is sent. Please add `testRecipientUids: string[]` to `cohortConfig` in
  `shared/schemas/cohort.js`. Or pass `teamUids(cohort)` in the deps.
- `send()` needs `cohortId` and `kind`. **T25 `checkin.js` `tell()`** passes neither today: add
  `cohortId: session.cohortId, kind: 'checkin'` to its `deps.push.send(...)` (one line, T25's file).
- Kinds: `sessionReminder, feedback, timeChanged, missed, offer, checkin, needsYou, general`. The first four are urgent
  (never wait for the morning, LOGIC 3.3 rule 2). Quiet hours: the person's own `quiet`, else `email.quietStart`,
  `email.quietEnd` and `email.quietSendAt` through `getSetting`, in their zone (`members.tz`, `users.tz`,
  `cohort.homeZone`, `org.homeZone`), checked when queued and again when the job fires.
- T22 mailer: call `channelsFor(await pushPrefs(uid), kind).email` to skip the email when a person chose push only.
- `/app/push.js` (T29) already calls `registerPushDevice` and `unregisterPushDevice` with this shape.

## 3. Firestore rules (`firebase/firestore.rules`, before the final `match /{document=**}`)
```
    // [G8] push devices, choices and send records: written and read only by the functions (Admin SDK)
    match /pushDevices/{id} { allow read, write: if false; }
    match /pushPrefs/{uid}  { allow read, write: if false; }
    match /pushSends/{id}   { allow read, write: if false; }
```
Rules tests (add to the rules suite in `firebase/test/`, emulator):
```js
test('G8: no browser reads or writes push devices, choices or sends', async () => {
  const me = env.authenticatedContext('u1').firestore();
  const admin = env.authenticatedContext('a1', { admin: true }).firestore();
  for (const db of [me, admin]) {
    await assertFails(getDoc(doc(db, 'pushDevices/abc')));
    await assertFails(setDoc(doc(db, 'pushDevices/abc'), { uid: 'u1', token: 'x' }));
    await assertFails(getDoc(doc(db, 'pushPrefs/u1')));
    await assertFails(setDoc(doc(db, 'pushPrefs/u1'), { enabled: true }));
    await assertFails(getDocs(query(collection(db, 'pushDevices'), where('uid', '==', 'u1'))));
    await assertFails(setDoc(doc(db, 'pushSends/x'), { uid: 'u1' }));
  }
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'pushPrefs/u1')));
});
```
- Index: single field `pushDevices.uid` (automatic). Optional TTL: `pushSends.at` after 30 days.
- Events (T02, keyed): `push.sent` (once per job), and `push.deviceAdded`, `push.deviceRemoved`, `push.prefsChanged`
  when the page sends a `cohortId` the person is a member of (events are read by cohort). Tokens never go in events
  or replies.

## 4. The /app page
- New page `src/astro/pages/app.astro` (URL `/app`; `/app/*` stays T29's static files), a bare layout like
  `/account/feedback`:
  ```astro
  ---
  import AppInstall from '../member/app-install.astro';
  ---
  <!-- bare layout: title "Install the app · AI Safety India", a 150 to 160 character description, self canonical,
       <link rel="manifest" href="/app/manifest.webmanifest">, <meta name="theme-color" content="#F5F3EE">,
       apple-touch-icon, fonts Libre Baskerville, Baskervville and Satoshi -->
  <AppInstall />
  ```
- `tools/astro-pages.mjs`: add `app` to `NEW_PAGES` (Astro only). `docs/migration/url-inventory.json`: add `/app`
  (indexable; or noindex if the owner wants it out of search). `src/static/app/app.json` `precache`: add `/app`.
- `docs/migration/CHANGES.md`: a new visible page; owner review with `?mock=1&state=` prompt, ios, installed,
  installed-off, desktop, unsupported, denied, signed-out, no-key, busy, error.
- Firebase loads only on Turn on or Turn off. CSP hosts for FCM are in INTEGRATION-T29 item 3.
- Owner task (T29): the Web Push key `vapidKey` in `firebase/firebase-config.js`; until then the page says
  "Not switched on yet".

## Third party
None. Icons are the deck's Lucide shapes (ISC), as in T29.

## Not checked yet
Real phones and real FCM. Checked in headless Chromium at 390 and 1280 px: no side scroll, the mock taps work.
