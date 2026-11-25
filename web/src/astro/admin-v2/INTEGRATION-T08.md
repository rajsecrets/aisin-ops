# INTEGRATION-T08: Admin Today page

What the coordinator registers for task T08 (the admin home across cohorts, slides 34, 35 and 67). T08 edited no shared file.

## Files (all in `src/astro/admin-v2/`)

| File | What |
|---|---|
| `today.astro` | The page body component: `<div id="today">` plus a Vite processed `<script>` that calls `boot({ esc })`. Imports `today.css` |
| `today.model.js` | Pure view model: `buildToday(input)`. Imports `shared/time.js`, `shared/settings.js`, `shared/schemas/cohort-limits.js` |
| `today.view.js` | HTML strings. Takes `esc` through `useEscape(esc)` (no import path that differs between repo and site) |
| `today.data.js` | `loadToday(store)` (asks only for what the viewer's powers open) and `firestoreStore({ db, fs, me, names, serverNow })` |
| `today.client.js` | Browser entry: mount, refresh each minute while visible, Not now, zone switch, shell events, review states |
| `today.mock.js` | The DATA.md sample (Tue 1 Dec 2026, 9:40 pm IST) for `?mock=1` |
| `today.css` | Styles, brand.css tokens only, container queries on `#today` (desktop, tablet at 1100, phone at 720) |
| `today.test.mjs` | 23 tests, all green: `node --test src/astro/admin-v2/today.test.mjs` |

## 1. Test file

Add to `package.json` `"test"`: `src/astro/admin-v2/today.test.mjs`

## 2. Page

New Astro only page (add to `tools/astro-pages.mjs` `NEW_PAGES` and `docs/migration/url-inventory.json` as noindex staff page `/admin-v2/today`):

```astro
---
// src/astro/pages/admin-v2/today.astro
import AdminV2 from '../../layouts/AdminV2.astro';
import Today from '../../admin-v2/today.astro';
---
<AdminV2 title="Today · AI Safety India Admin" page="admin-v2/today.html" active="today" base="../"><Today /></AdminV2>
```

The shell's nav already links `today` to `/admin-v2/today` (`shell.js` `hrefFor`). Today reads the shell's `v2:ready`, `v2:zone` and `v2:cohort` events (and `window.aisinShell`): inside the shell the top bar owns the zone switch, so Today draws none of its own.

If the coordinator prefers raw published modules over the Vite `<script>`: publish `today.*.js` at `/admin-v2/`, `shared/` at `/shared/` (T05 already needs that) and call `boot({ esc })` with esc from `/esc.js`. `today.model.js` imports `../../../shared/...`, which resolves to `/shared/...` from `/admin-v2/`.

## 3. Server side Today needs (owned by other tasks or the coordinator)

| Need | Shape | Why |
|---|---|---|
| Callable `snoozeApproval` | `{ approvalId, version }` -> `{ ok }` or `{ stale: true }`. Checks `approve` plus the item's `powerNeeded`; sets `state: 'NotNow'`, `askAgainAt` = now + 7 days for `removal` (R7), else `needsYou.snoozeDays`; bumps `version`; writes event `approval.snooze` (T02 `writeEvent`) | "Not now" |
| Collection `approvals/{id}` + rules | LOGIC 1.1 object 30: `cohortId, kind, subjectRef, state, askAgainAt, powerNeeded, version, createdAt, preview { title, text, action? }, contactUid?, href?`. Read: admins, operators with `approve` and `powerNeeded` in that cohort. Server writes only. Not in stage 1 rules yet | Needs you items. Until it exists Today shows the flags it can see itself (no check-in, Not held with no new date, waiting requests, flagged substitutes, removal pending) |
| `cohortStats/{cohortId}` (server written) | `{ tracks: { <trackId>: { attendance: 0..1, feedback: 1..5 } } }`, read like members | Track card attendance and feedback score; shows "Not yet" without it |
| Callable `cohortNames` | `{ uids }` -> `{ people: { uid: { name, phone? } } }` for the team only | Names on rows ("Priya S."); members and groups hold uids only (I37) |
| Callable `serverTime` | `{}` -> `{ now }` | LOGIC 0.1: the browser clock is never trusted; falls back to it for display only |
| `settings/org` doc | `{ homeZone, adminCount, connectors: { calendar, email, slack } }` | Home zone of every time shown; admin system health items |
| Cohort anchors | `cohort.firstWeekStart` (resolved UTC instant), `cohort.sessionCount`, `cohort.counts.applications` | Week n of m, Applications open · 64 in |
| Event types (T02) | Counted from `events`: `email` (1), `email.batch` (`after.count`, `after.templateKey`), `calendar.write`, `calendar.sync`, `answer.receive` (objectRef `sessions/<id>`), `checkin.save` with `after.result: 'Held'`, `session.move`, `offer.passOn`, `digest.send`, `checkin.ask` / `checkin.reminder`. Mapping table: `AUTOPILOT` and `EMAIL_KINDS` in `today.model.js` | Autopilot strip |
| Firestore indexes | `sessions (cohortId, startsAt)`, `events (cohortId, at desc)`, `requests (cohortId, kind)`, `approvals (cohortId, state)` | `firestoreStore` queries |

Operators without `auditRead` see no autopilot strip (rules: events are admins and auditRead only). If the owner wants operators to see it, a server written daily count doc is the clean way.

## 4. Review states

`/admin-v2/today?mock=1` plus `&as=operator`, `&tz=london` (viewer in London, zone switch outside the shell), `&state=calm|empty|system|loading|error`. Checked at 1440, 900 and 375 (no horizontal scroll), Not now and the zone switch work, no console errors.

## Third party

None. No npm dependencies.
