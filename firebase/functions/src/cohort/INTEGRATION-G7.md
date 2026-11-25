# INTEGRATION-G7: Times and groups callables

G7 touched no shared registry and no other task's file.

## Files

| File | What |
|---|---|
| `firebase/functions/src/cohort/groups.js` | `createGroups(deps)`: the six callables, the `groups.publish` undo executor, three job specs |
| `firebase/functions/test/cohort-groups.test.js` | 15 offline tests (in-memory Firestore, the real T16 undo service, T02 `buildEvent` checks, fake runner, fake T19 and T20) |

## Tests to register

- `firebase/functions/package.json` `scripts.test`: add `test/cohort-groups.test.js`. `scripts.check`: add `node --check src/cohort/groups.js`.
- Like T19's test it points `../../shared/...` at the repo's `shared/` while the bundled copy is missing. `tools/bundle-shared.mjs` must copy `shared/logic/` (with `grouping.js`), `shared/settings.js`, `shared/time.js`, `shared/schemas/cohort.js` and `cohort-limits.js` into `firebase/functions/shared/` for production.

## index.js (region asia-south1)

```js
import { createGroups, GroupsError } from './src/cohort/groups.js';
let undo, runner; // built below with the executors and specs of this module
const groups = createGroups({
  db, writeEvent,                       // T02
  undo: () => undo,                     // T16 service (getter: it is built with groups.executors)
  jobs: () => runner,                   // T04 runner (getter: it registers groups.jobSpecs)
  notPlaced: np,                        // T19 createNotPlaced(...)
  calendar: calendarService,            // T20 createCalendarService(...)
  isAdmin: isAdminCaller,               // src/reminders.js
  profilesOf: async (uids) => {         // names, emails and zone for the board, calendar guests and emails
    const out = new Map();
    for (let i = 0; i < uids.length; i += 100) {
      const r = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
      for (const u of r.users) out.set(u.uid, { name: u.displayName || '', email: u.email || '' });
    }
    return out;
  },
  homeZoneOf,                           // the org home zone (same helper as T19, T24)
});
undo = createUndoService({ db, scheduler, writeEvent, getSetting, executors: { ...groups.executors /* , others */ } });
for (const [name, spec] of Object.entries(groups.jobSpecs)) runner.register(name, spec);
const wrap = (fn) => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e instanceof GroupsError) throw new HttpsError(e.code, e.message, { reason: e.reason, groups: e.groups }); throw e; }
};
for (const name of ['cohortGroupsBoard', 'cohortGroupsSave', 'cohortGroupsSuggest', 'cohortGroupsPublish', 'cohortGroupsUndo', 'cohortNotPlacedAction'])
  exports[name] = onCall({ region: 'asia-south1', enforceAppCheck: ENFORCE_APP_CHECK }, wrap(groups.callables[name]));
```

The HttpsError message is plain words (the screen shows `Could not publish: <message>`); `details.reason` is the short key. A stale version is `aborted`, as `groups.api.js` expects.

## How the publish works

1. `cohortGroupsPublish` checks `groups` + `approve`, then `planPublish` runs LOGIC 2.6 on the server's own records (`canMove(group, 'Suggested', 'Published')` with `previewShown: true`, `grouping.checkGroup` for sizes, clashes, facilitator overlaps and limits, people on the board, I41 capacity + 1). It writes `groupTracks/{cohortId}--{trackId}.publish = { seq, status: 'held', holdId }` and calls `undo.hold({ kind: 'groups.publish', automation: null })`. Returns `{ undoToken: holdId, seconds }`.
2. While held, the board shows those groups as `Published` with `publishing: true`; saves and Suggest again are refused (`publishing`).
3. `cohortGroupsUndo` checks the hold is this cohort's publish, calls `undo.cancel`, marks the track publish `cancelled`.
4. After `undo.seconds` the executor: each group `Published` (version + 1) with `sessions/{groupId}-s{n}` Scheduled (`checkInDeadlineAt` from `feedback.windowHours` + `checkin.deadlineHours`); participants `Placed` or `NotPlaced`, facilitators `Assigned` or `Pool` (shared tables, 100 per transaction); then schedules, per group, `groupsCalendar`, `slackPublish` (T21) and `groupsAnnounce`, and `groupsNotPlaced` per Not placed person. Idempotent: running again changes and logs nothing.

## Job specs (register on the T04 runner)

| Job | Object | What | Mode |
|---|---|---|---|
| `groupsCalendar` | `groups/{id}` | T20 `publishSeries`, then `group.calendar` (calendarId, eventId, meetLink, cohost) | Rule (E21; `auto.calendarSync` is Locked). Test mode and dry run passed in `ctx` |
| `groupsAnnounce` | `groups/{id}` | "Your group" outbox row per member, `dedupeKey('groupAnnounced', groupId, version, uid)`, `testMode` from `ctx.testMode` | Rule (E20a) |
| `groupsNotPlaced` | `members/{id}`, version 0 | T19 `np.start({ memberId, reason: 'publish' })` | T19 reads `auto.notPlacedChoice` itself |
| `slackPublish` | `groups/{id}` | T21's own spec | `auto.slack` (runner) |

## Records and schema changes needed (shared/schemas, not owned by G7)

- `groups/{id}.version` (LOGIC 4.4, used by the screen and by the runner's version check, I42). `groupDoc` is strict and has no `version`: add `version: int(0, MAX_SAFE_INTEGER)` to `GROUP.keys` and `groupDoc`. Members may also carry `maxGroups` and `unavailableDates` (facilitators, read by grouping); `memberDoc` has neither yet.
- New server only collection `groupTracks/{cohortId}--{trackId}` `{ cohortId, trackId, suggestRun, version, publish }`. The default deny covers it.
- Composite indexes: `sessions (groupId)` single field is enough; `groups (cohortId)`, `members (cohortId)` single field.

## Missing hooks in other tasks (not edited)

- **E25 session docs**: no task owns `docs.copy`. Pass `docsJob: '<name>'` to `createGroups` once one exists; it is scheduled per group like the calendar.
- **Session timers** (feedback windows, reminders, check-in, T24 and T25) are not armed by G7: those tasks need a hook on the `session.scheduled` events or a sweep over new Scheduled sessions.
- **Template name**: outbox rows use `groupAnnounced` (T19's name) with T22's `cohort-group` facts (`groupName, facilitators, firstStartAt, sessionMinutes, groupZone, groupPath, cohortName, trackName, firstName`). The mail sender must map `groupAnnounced` to `cohort-group`. T19's own `groupAnnounced` rows carry other fields (`group_name`, `when`), so T19 and T22 should agree on one set.
- **Facilitators** get no "your group" email: T22 has no facilitator template.
- **T19 `askMoreHours`** only answers a waiting Needs you item; when none waits G7 writes its own `moreHours` outbox row (once a day per person). `nextCohort` needs T19's `offerNextCohort` hook (T26) wired, else `not-wired`.
- **Automatic publish** (`auto.publishGroups` Automatic at `publishAt`): the shared group table allows Suggested to Published only for `team:groups+approve`, never `system`, so no timer was built. The owner should decide whether Automatic is allowed for this automation.
- **Calendar give up** (E72): `groupsCalendar` has no `onGiveUp`; wire T20's `classifyFailure` there to raise `calendarFailed` or `googleSignIn`.
- The `conflict` rule (LOGIC 4.2) refuses an operator who is in the groups; the admin override with a reason is not built.

## Third party

None. No npm dependencies.
