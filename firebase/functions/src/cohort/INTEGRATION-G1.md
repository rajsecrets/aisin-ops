# INTEGRATION G1: admin server pieces (cohortSetup, approvals, cohortNames, serverTime, orgSettings, cohortStats)

Gap filler for the finished screens T08 (Today), T09 (cohort setup) and the Needs you items that T04, T14, T15, T19, T21, T24 and T25 write. G1 edited no shared file.

## Files
- `firebase/functions/src/cohort/admin-api.js`: `createAdminApi(deps)` and `wireAdminApi({ onCall, HttpsError }, api)`; pure helpers exported for tests.
- `firebase/functions/test/cohort-admin-api.test.js`: 21 tests, offline (in-memory Firestore with transactions, fake writeEvent, fake T04 runner). `node --test firebase/functions/test/cohort-admin-api.test.js`. Like `cohort-waitlist.test.js`, it sends `firebase/functions/shared/` imports to the repo's `shared/`, so it runs before the bundle carries the 2.11 files.

## 1. Test registration
- `firebase/functions/package.json` `scripts.test`: add `test/cohort-admin-api.test.js`. `scripts.check`: add `node --check src/cohort/admin-api.js`.
- Rules tests (section 5): new file `firebase/test/cohort-admin-api.rules.test.mjs`, added to `npm run test:rules`.

## 2. Shared bundle
`admin-api.js` imports `shared/schemas/cohort-limits.js`, `shared/schemas/cohort.js`, `shared/settings.js`, `shared/time.js` (through `../../shared/`) and `./attendance.js` (T24: `finalMisses`, `MARK`), `./team.js` (T10: `defaultTwoStep`, `cohortOpen`, `ALL_COHORTS_EVENT`). `tools/bundle-shared.mjs` must copy `settings.js`, `time.js` and `schemas/cohort*.js` into `firebase/functions/shared/` (the same need as T04, T10, T15, T16, T21).

## 3. index.js
```js
import { createAdminApi, wireAdminApi } from './src/cohort/admin-api.js';
import { writeEvent } from './src/cohort/events.js';          // T02
const adminApi = createAdminApi({
  db: getFirestore(),
  writeEvent,                                                  // called as writeEvent(tx, input, { db })
  isAdmin: (auth) => isAdminCaller(auth),                      // src/reminders.js
  runner,                                                      // T04 defaultRunner(): approve() and schedule()
  handlers: {},                                                // see 4c
  logger,
  // stamp: (ms) => Timestamp.fromMillis(ms),                  // optional; default new Date(ms)
});
export const { cohortSetup, listApprovals, approveApproval, declineApproval, snoozeApproval, cohortNames, serverTime, orgSettings } =
  wireAdminApi({ onCall, HttpsError }, adminApi, { enforceAppCheck: ENFORCE_APP_CHECK });
// cohortStats every 15 minutes, once per period through T04's cron
export const cohortStatsEvery15 = await scheduleFunction(getRunner, 'cohortStats', { everyMinutes: 15 }, () => adminApi.writeAllCohortStats());
```
All callables are asia-south1 (the default in `wireAdminApi`). Errors come back as `HttpsError(code, message, { reason, details? })`; `reason` is a stable key (`MESSAGES` in the file).

## 4. What each piece does, and what other tasks should change to use it

### 4a. `cohortSetup` (T09), data `{ op, ... }`
| op | Who (LOGIC 4.3) | Does | Event |
|---|---|---|---|
| `create` `{ id, record }` | admin, or operator with `settings` on `'*'` and 2-step | refuses an existing id, any field outside name, number, format, status (Planning only), system (v2 only), tracks, sessionCount, sessionLengthMin, settings, duplicatedFrom, form; Locked, unknown, org level or bad values; record problems. Writes status Planning, system v2, createdBy, `settingsVersion: 1` | `cohort.create` |
| `save` `{ id, patch, reason?, version?, recomputePast? }` | `settings` for rules, tracks and names, `automations` for modes, in that cohort | patch fields are T09 `patchFor` (whole top level fields, `null` deletes); refuses closed cohorts, a track removed after Planning, a format change from Onboarding on, problems; `version` is `settingsVersion` (stale refused). While Running with a guarded rule it returns `affects { onTrack, atRisk, outOfReach, byTrack }`, and with `recomputePast` schedules T04 job `attendanceRecompute` on `cohorts/<id>` keyed by the new settingsVersion | `setting.change` (before and after of the patched fields, the reason) |
| `preview` `{ id, record }` | `settings` or `automations` | G-R1 counts with the draft's maxMissed per track, from members and final marks | none (reads only) |
| `homeZone` `{ homeZone, reason? }` | admin | sets `settings/org.homeZone` (a real IANA zone) | `org.homeZone`, cohortId `allCohorts` |

T09 changes: (1) its `liveStore.load` reads the home zone from the first `orgs` doc; `orgs/{id}` is the partner organisations collection (public /orgs page), so it must read `settings/org` (or call `orgSettings`). (2) Route admin saves through the callable too (`liveStore.save` and `create` always call it), so every change has its event (T09 item 5). (3) Send `version: cohort.settingsVersion` with save. `settingsVersion` is separate from `version` on purpose: jobs keyed by the cohort's version must not go stale on a settings edit.

New job for T24 to register with the runner: `attendanceRecompute` (objectRef `cohorts/<id>`, version = settingsVersion): re-run E54b for every running participant with the new rules.

### 4b. The approvals service (`adminApi.approvals`), for other modules' deps
Pass `approvals: adminApi.approvals` in the deps of T14 onboarding, T19 notplaced, T25 checkin (they call `add(tx, ...)` and `resolve(tx, ...)`).
- `add(tx, { kind, cohortId, subject, payload?, preview?, powerNeeded?, contactUid?, href?, trackId?, actor? }, { existing? })` -> `{ id, created }`. Id `approvals/{kind}_{subject with / as _}` (I30: one per subject and kind). An open item (Waiting or NotNow) gets the new payload, version + 1, its state, askAgainAt and createdAt kept. Writes `approval.create` or `approval.update`.
- `peek(tx, kind, subject)`: read first, pass as `opts.existing`. Callers that write before they can read (checkin.js, onboarding.js today) may omit it: the item is then written whole as Waiting (a snoozed item would come back early). Recommend T25 and T14 call `peek` before their first write.
- `resolve(tx, { kind, subject, by?, reason?, state?: 'Done'|'Expired', cohortId? }, { existing? })`: closes it, writes `approval.resolve`. Pass `cohortId` (checkin.js does not yet): without it no event can be written (events need a cohortId) and a warning is logged.
- Item shape: `{ cohortId, kind, subject, subjectRef, powerNeeded, payload, preview?, contactUid?, href?, trackId?, state, askAgainAt, version, lockedBy, lockedAt, createdAt, updatedAt, decidedBy?, decidedAt?, outcome?, reason?, snoozedBy?, rev? }`.
- Kinds (`KINDS` in the file): every LOGIC 1.1 object 30 kind, plus `confirmNudges` (T14), `missedEmail` (T24), `waitlistOffer` and `waitlistClose` (T15), `slackTask` (T21). A kind not in the list must name its `powerNeeded`. Owner: confirm the five added kinds (LOGIC lists none of them).

### 4c. Deciding an item (T08 and the screens)
- `listApprovals { cohortId, states? }` -> `{ items: [{ id, kind, state, subjectRef, powerNeeded, version, askAgainAt, due, createdAt, preview, payload, contactUid, href, act, handling }] }`, only what the caller may decide (admin; operator with `approve` and the item's power; `goLive`, `ambassadorBadge`, `googleSignIn` admins only).
- `snoozeApproval { approvalId, version }` -> `{ ok, askAgainAt, days, version }` or `{ stale: true, reason }` (T08 shape). Removal 7 days (R7), else `needsYou.snoozeDays`. Event `approval.snooze`.
- `approveApproval { approvalId, version, reason? }`: by the item: `act 'ack'` (noCheckin, bounce, belowMin = keep, concern, inboxReply, googleSignIn, slackTask) marks Done (`approval.done`); an item with a `job` field (T04 Ask me first) goes to `runner.approve(id, actor)` after `approval.approve` (the runner marks it Done); a kind with a registered `handlers[kind].approve(ctx)` runs it between `approval.approve` and `approval.done` (a throw unlocks the item); every other kind refuses with `ownScreen` and the item's `href` (decisionBatch T12, waitlistOffer T15, notPlaced T19, removal T24 ...).
- `declineApproval { approvalId, version, reason? }`: Declined, `approval.decline`, then `handlers[kind].decline(ctx)` if registered.
- All three refuse: not the team, no 2-step, no power, the person's own item (LOGIC 4.2 conflict; an admin may override with a reason, logged), a lock held by someone else for under 5 minutes (4.4), a stale version.
- Version token: for an item a job holds, `version` is the job's version and is never changed (T04 needs it); the token is `rev` there. T08 should send `a.rev ?? a.version` (an untouched job item accepts `version`). Every result returns the new token as `version`.
- Handlers to register later (each owner): `removal` (T24 + T16 hold), `notPlaced` (T19), `waitlistOffer` / `waitlistClose` / `lowConfirmRate` (T15), `decisionBatch` (T12) if their screens should also decide from Needs you.

### 4d. `cohortNames { uids }` -> `{ people: { uid: { name, phone? } } }`
Team only. Names are "Priya S." from `users/{uid}.name` (or `deps.profileOf`). An operator sees people with a member record in a cohort they hold any power in (all with a `'*'` grant), and team members. Phone only with `people` or `sessions` in one of the person's cohorts. At most 200 uids. `users/{uid}` has no phone field today, so phones stay absent until the profile (or `profileOf`) carries one.

### 4e. `serverTime {}` -> `{ now }`: any signed in person.

### 4f. `orgSettings {}` -> `{ homeZone, adminCount, connectors, settings? }`: the team. Reads `settings/org`.

### 4g. `cohortStats/{cohortId}` (`writeCohortStats(id)`, `writeAllCohortStats()`)
`{ cohortId, at, day (home zone), counts: { applications, participants, facilitators, waiting, notNow }, tracks: { <trackId>: { participants, onTrack, atRisk, outOfReach, notPlaced, attended, missed, attendance 0..1 | null, answers, feedback 1..5 | null } }, autopilot: { since, until, emails, calendar, forms, held, moved, passOn, digests } | null }`. `writeAllCohortStats` covers v2 cohorts not Closed or Archived and keeps `settings/org.adminCount` current. No event (a projection, like T07).
- Attendance = final Attended and AttendedElsewhere over those plus final Missed, from `marks` (T24's path). T23 writes its marks under `attendance/{memberId}_s{k}`: the coordinator must line the two up (one collection); change `marksOf` if T23's path wins.
- Feedback = mean of `answers/{sessionId}_{uid}.answers.value` (T23 scale 1 to 10) shown on 1 to 5 (`deps.feedbackField`, `deps.feedbackScaleMax` to change). Owner: confirm which question is "the feedback score".
- T08: read `stats.counts.applications` when `cohort.counts.applications` is absent, and `stats.autopilot` for operators without `auditRead` (T08 open point).

## 5. Rules (add to `firebase/firestore.rules`, COHORT SYSTEM v2 section)
```
    // ---------- approvals/{id}: Needs you items (LOGIC 1.1 object 30). Server writes only (admin-api.js and the
    // modules that raise them). Read one: admins; operators with approve AND the item's power in its cohort; three
    // kinds admins only. List: admins only (rules are not filters: a list can not check each item's power), so
    // operators list through the listApprovals callable.
    function approvalAdminOnly(kind) { return kind in ['goLive', 'ambassadorBadge', 'googleSignIn']; }
    match /approvals/{approvalId} {
      allow get: if isAdmin()
        || (isOperator()
            && !approvalAdminOnly(resource.data.kind)
            && hasPower(resource.data.cohortId, 'approve')
            && (resource.data.get('powerNeeded', null) == null || hasPower(resource.data.cohortId, resource.data.powerNeeded)));
      allow list: if isAdmin();
      allow write: if false;
    }

    // ---------- cohortStats/{cohortId}: counts for Today (server written) ----------
    match /cohortStats/{cohortId} {
      allow get: if hasAnyPower(cohortId, ['people', 'groups', 'reports', 'attendance']);
      allow list, write: if false;
    }
```
Change the existing `match /settings/{doc}` block so the team reads `settings/org` and nobody writes it from a browser (the home zone goes through `cohortSetup` with its event):
```
    match /settings/{doc} {
      allow read: if remindersAdmin() || (doc == 'org' && isOperator());
      allow write: if remindersAdmin() && !(doc in ['mailStatus', 'org']);
    }
```
T08 change that follows: its `firestoreStore.approvals` query works for admins; for operators call `listApprovals` instead (or the query is refused and Needs you shows only the flags Today makes itself).

### Rules tests (`firebase/test/cohort-admin-api.rules.test.mjs`, same harness as `cohort-v2.rules.test.mjs`)
Seed with `withSecurityRulesDisabled`: `cohorts/cohort-2 {accessEndsAt: now + 90 days}`, `cohorts/cohort-1 {accessEndsAt: now - 1 day}`, `staff/admin1 {role 'admin'}`, `staff/opA {role 'operator', powers: {'cohort-2': ['approve', 'sessions']}}`, `staff/opB {role 'operator', powers: {'cohort-2': ['sessions']}}`, `staff/opC {role 'operator', powers: {'cohort-1': ['approve', 'sessions']}}`, `approvals/a1 {cohortId 'cohort-2', kind 'noCheckin', powerNeeded 'sessions', state 'Waiting'}`, `approvals/a2 {cohortId 'cohort-2', kind 'removal', powerNeeded 'people', state 'Waiting'}`, `approvals/a3 {cohortId 'cohort-2', kind 'goLive', powerNeeded null, state 'Waiting'}`, `cohortStats/cohort-2 {tracks: {}}`, `settings/org {homeZone 'Asia/Kolkata'}`, `members/cohort-2_p1 {cohortId 'cohort-2', uid 'p1', role 'participant', status 'OnTrack'}`. All users verified.
```js
describe('approvals', () => {
  test('admin gets and lists', async () => { await ok(getDoc(doc(as('admin1'), 'approvals/a1'))); await ok(getDocs(query(collection(as('admin1'), 'approvals'), where('cohortId', '==', 'cohort-2')))); });
  test('operator with approve and the item power gets it', () => ok(getDoc(doc(as('opA'), 'approvals/a1'))));
  test('operator without the item power is refused', () => no(getDoc(doc(as('opA'), 'approvals/a2'))));
  test('operator without approve is refused', () => no(getDoc(doc(as('opB'), 'approvals/a1'))));
  test('admin only kinds are refused to operators', () => no(getDoc(doc(as('opA'), 'approvals/a3'))));
  test('access ended: operator of an old cohort is refused', () => no(getDoc(doc(as('opC'), 'approvals/a1'))));
  test('operators can not list', () => no(getDocs(query(collection(as('opA'), 'approvals'), where('cohortId', '==', 'cohort-2')))));
  test('a participant is refused', () => no(getDoc(doc(as('p1'), 'approvals/a1'))));
  test('nobody writes, admins included', async () => { await no(setDoc(doc(as('admin1'), 'approvals/x'), { cohortId: 'cohort-2', kind: 'bounce', state: 'Waiting' })); await no(updateDoc(doc(as('admin1'), 'approvals/a1'), { state: 'Done' })); await no(deleteDoc(doc(as('admin1'), 'approvals/a1'))); });
});
describe('cohortStats', () => {
  test('admin gets', () => ok(getDoc(doc(as('admin1'), 'cohortStats/cohort-2'))));
  test('operator with no matching power is refused', () => no(getDoc(doc(as('opA'), 'cohortStats/cohort-2'))));
  test('participant is refused, list refused, writes refused', async () => { await no(getDoc(doc(as('p1'), 'cohortStats/cohort-2'))); await no(getDocs(collection(as('admin1'), 'cohortStats'))); await no(setDoc(doc(as('admin1'), 'cohortStats/cohort-2'), { tracks: {} })); });
});
describe('settings/org', () => {
  test('admin and operator read', async () => { await ok(getDoc(doc(as('admin1'), 'settings/org'))); await ok(getDoc(doc(as('opB'), 'settings/org'))); });
  test('participant and anonymous are refused', async () => { await no(getDoc(doc(as('p1'), 'settings/org'))); await no(getDoc(doc(anon(), 'settings/org'))); });
  test('operators can not read other settings docs', () => no(getDoc(doc(as('opB'), 'settings/reminders'))));
  test('nobody writes org from a browser, admins included; other settings docs still writable by admins', async () => { await no(setDoc(doc(as('admin1'), 'settings/org'), { homeZone: 'UTC' })); await no(setDoc(doc(as('opB'), 'settings/org'), { homeZone: 'UTC' })); await ok(setDoc(doc(as('admin1'), 'settings/reminders'), { mode: 'off' })); });
});
```
(`as(uid)` = `env.authenticatedContext(uid, { email_verified: true, email: uid + '@example.org' }).firestore()`; check `settings/reminders` against the reminders shape the existing suite uses before adding the last line.)

## 6. Indexes (`firebase/firestore.indexes.json`)
```json
{ "collectionGroup": "approvals", "queryScope": "COLLECTION", "fields": [ { "fieldPath": "cohortId", "order": "ASCENDING" }, { "fieldPath": "state", "order": "ASCENDING" } ] }
```
Already there and used: `events (cohortId asc, at desc)` (the stats autopilot query orders by `at` desc). Single field only (no index entry): `members.cohortId`, `members.uid in`, `marks.cohortId`, `sessions.cohortId`, `answers.sessionId in`, `applications.cohortId` (count), `staff.role`.

## 7. Events written
`cohort.create`, `setting.change`, `org.homeZone` (cohortId `allCohorts`), `approval.create`, `approval.update`, `approval.resolve`, `approval.approve`, `approval.done`, `approval.decline`, `approval.snooze`. Operators' actions carry `{ uid, role: 'operator', power }` (`settings`, `automations` or `approve`).

## Decisions to confirm with the owner
- The five added Approval kinds (4b) and which kinds Approve may simply mark Done (`ack` in `KINDS`).
- 2-step: the same rule as the Team screen (T10 `defaultTwoStep`: a Google sign-in counts). T12 decisions.js accepts only a second factor; one rule should win for all.
- Feedback score: which question, and the 1 to 10 to 1 to 5 scaling.

## npm deps
None. Third party: none.
