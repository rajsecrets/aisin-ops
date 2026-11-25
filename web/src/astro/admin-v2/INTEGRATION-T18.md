# INTEGRATION-T18: Times and groups admin screen

Owned files, all in `src/astro/admin-v2/`:

| File | What |
| --- | --- |
| `groups.astro` | The screen component for the AdminV2 shell (imports `groups.css`, bundles `groups.js`) |
| `groups.js` | Entry: live or `?mock=1`, review states, loads Preact from `/vendor/preact-htm.js` (T01) and the undo toast from `/cohort/undo.js` (T16) at run time |
| `groups.view.js` | Preact screen (htm): heat map, best times, group cards with drag and a Move menu, Not placed, publish preview, undo |
| `groups.model.js` | Rules glue over `shared/logic/grouping.js` (T17), `shared/logic` (group table, `actorMatches`), `shared/settings.js`, `shared/time.js` |
| `groups.api.js` | Live API: Firebase callables (below) |
| `groups.mock.js` | Sample data and an in memory API with the same interface (uses `grouping.suggestGroups`) |
| `groups.css` | Styles, brand tokens only |
| `groups.test.mjs` | `node --test src/astro/admin-v2/groups.test.mjs` (17 tests) |

## 1. Page to add (`tools/astro-pages.mjs`, URL inventory)

`src/astro/pages/admin-v2/groups.astro`:

```astro
---
import AdminV2 from '../../layouts/AdminV2.astro';
import Groups from '../../admin-v2/groups.astro';
---
<AdminV2 title="Times and groups · AI Safety India Admin" page="admin-v2/groups.html" active="groups" base="../"><Groups /></AdminV2>
```

Match the AdminV2 props to T05's final layout. The page is `noindex` like every admin page. Add it to `NEW_PAGES` (or `SINGLE_SOURCE`) and to the URL inventory.

## 2. Test to register (`package.json` test list)

`src/astro/admin-v2/groups.test.mjs`. It imports `src/static/vendor/htm.js` (T01) and `shared/logic/grouping.js` (T17).

## 3. Callables needed (`firebase/functions/index.js`), region asia-south1

No task owns these server functions; they sit on top of T17 (grouping), T02 (events), T04 (jobs), T16 (undo), T19 (Not placed flow), T20 (calendar), T21 (Slack). Each checks the caller's powers for the cohort (LOGIC 4.3), writes an event per state change, and honours the automation mode and test mode.

| Callable | Input | Output | Checks |
| --- | --- | --- | --- |
| `cohortGroupsBoard` | `{ cohortId }` | board data (shape in `groups.api.js` header): cohort, homeZone, anchors resolved to ms (firstWeekStart, confirmDeadlineAt, publishAt), now (server clock), me `{ uid, name, zone, admin, powers }` (powers for this cohort), testMode, counts.accepted, people `{ uid, name, role, trackId, status, tz, availability, maxGroups, unavailableDates }`, groups `{ id, trackId, name, status, facilitatorUids, memberUids, capacity, schedule, version }` | `groups` or `people` power |
| `cohortGroupsSave` | `{ cohortId, changes: [{ groupId, memberUids, facilitatorUids, version }] }` | `{ versions: { groupId: n } }` | `groups`; every group Suggested and of one track; versions match or `aborted`; `grouping.checkGroup` re-run; event `group.edit` |
| `cohortGroupsSuggest` | `{ cohortId, trackId }` | board data | `groups`; `auto.suggestGroups` not Off; replaces the track's Suggested groups with `grouping.suggestGroups` (E19) |
| `cohortGroupsPublish` | `{ cohortId, trackId, typedTrackName, sizesConfirmed, clashesConfirmed }` | `{ undoToken, seconds }` (seconds left, `undo.seconds`) | `groups` + `approve`; `canMove(group, 'Suggested', 'Published', ...)` per group with `previewShown: true`; holds E20 behind the T16 undo (delayed task), then E21, E25, E70, E23 and "Your group" emails |
| `cohortGroupsUndo` | `{ cohortId, undoToken }` | `{ ok: true }` or `{ ok: false, reason: 'too-late' }` (T16 contract) | the T16 cancel |
| `cohortNotPlacedAction` | `{ cohortId, uid, action: 'closest' \| 'moreHours' \| 'nextCohort', groupId? }` | `{ ok: true }` | `groups`; `closest` adds them to that group and emails them to confirm the time (E24a); `moreHours` asks for more free hours; `nextCohort` starts the next cohort offer (`auto.moveNextCohort`) |

Schedule convention: `weekday` 0 = Monday ... 6 = Sunday (as `grouping.js` and `shared/time.js` WEEKDAYS).

## 4. Served at run time (no bundle)

- `/vendor/preact-htm.js` (T01): `h`, `render`, `html` and the hooks.
- `/cohort/undo.js` (T16): `showUndo({ holdId, seconds, message, cancel })`. If the shared toast is served under another path (its header says `/static/cohort/undo.js`), change `UNDO` in `groups.js`. Without it the screen uses its own small undo bar.
- `/firebase/firebase-auth.js` (live only): `app`, `SDK`, `EMULATOR`.

Astro bundles `groups.js` with its relative imports, including `shared/time.js`, `shared/settings.js`, `shared/schemas/cohort-limits.js` and `shared/logic/`.

## 5. Not done here

- No npm dependencies. No third party code.
- Not checked in a browser: no build or server was run (brief). The render is covered in Node by `groups.test.mjs` with a stand-in for Preact. Compare it with slide 41 at 360, 768 and 1440 once the page is registered (`?mock=1`, `&state=clashes`, `&dialog=publish`, `&w=phone`).
