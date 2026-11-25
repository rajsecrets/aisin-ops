# T05 Admin shell v2: what the coordinator registers

## Files (all new)
- `src/astro/layouts/AdminV2.astro`: the layout. Wraps `Admin.astro`. Props: `title`, `page`, `active` (one of `NAV_KEYS`: today, cohorts, people, groups, sessions, feedback, docs, growth, settings), `base` (`'../'` for a page in `admin-v2/`), `robots` (default `noindex, nofollow`). Slots: default (the page) and `head`.
- `src/astro/admin-v2/shell.js`: model, markup and `mountShell()`. No imports; its helpers come in as deps.
- `src/astro/admin-v2/shell.icons.js`: the 18 Lucide icons the shell draws (ISC, header kept).
- `src/astro/admin-v2/shell.mock.js`: the `?mock=1` sample (fictional people, dates worked out from now).
- `src/astro/admin-v2/shell.test.mjs`: 21 tests.
- `src/styles/admin-v2.css`: the stylesheet.

## 1. Tests
Add to the `npm test` list in `package.json`: `src/astro/admin-v2/shell.test.mjs` (or move it to `test/admin-v2-shell.test.mjs` and fix its relative imports: `../src/...`).

## 2. Files to publish (the layout loads them at these paths, relative to `base`)
| Served at | From |
| --- | --- |
| `admin-v2.css` | `src/styles/admin-v2.css` (add to `STYLESHEETS` in `tools/build.py`) |
| `admin-v2/shell.js` | `src/astro/admin-v2/shell.js` |
| `admin-v2/shell.icons.js` | `src/astro/admin-v2/shell.icons.js` |
| `admin-v2/shell.mock.js` | `src/astro/admin-v2/shell.mock.js` |
| `shared/time.js` | `shared/time.js` |
| `shared/settings.js` | `shared/settings.js` |
| `shared/schemas/cohort-limits.js` | `shared/schemas/cohort-limits.js` (settings.js imports it as `./schemas/cohort-limits.js`, so keep the tree) |
| `esc.js` | already served |

Do not publish `shell.test.mjs` or this file. `shared/schemas/cohort.js` is not needed in the browser (it needs Zod); `shell.js` has `powersFor()`, tested equal to `powersIn()`.

## 3. Routes
Nav links go to `ROUTE_PREFIX + key` (`/admin-v2/today`, `/admin-v2/people` ...), one constant in `shell.js`. Change it there if the pages live elsewhere. Pages (T08 today, T09 cohort-setup under `cohorts`, T10 team under `settings`, T18 groups, T30 people and sessions ...) need `src/astro/pages/admin-v2/<key>.astro` files using `AdminV2` with `base="../"`, listed in `tools/astro-pages.mjs` and `url-inventory.json`. Search, Sign in and Your account links use `/signin` and `/account`.

## 4. Live data (not built: needs a firebase/ module)
Without `?mock=1` the layout imports `firebase/firebase-cohort-shell.js` and calls `shellSource()`. It must return `{ load(), badges(cohortId), signOut() }`, as described under "THE SOURCE" in `shell.js`: `load()` gives `{ org: { homeZone }, me: { uid, name, email, role: 'admin'|'operator', allCohorts?, cohortIds?, powers?, tz?, facilitates? }, cohorts: [cohort records with counts] }`. Until that module exists the page shows "The live data is not connected on this page yet".

## 5. T01 hand-off
- Icons: once T01's Lucide set has a browser build, pass it as `deps.icon` in the layout's boot script and delete `shell.icons.js`. The names used are in `ICON_NAMES`.
- Avatars: pass T01's Notionists helper as `deps.avatar(person) -> html` (seed = `person.uid`). Until then the shell shows initials.

## 6. For page authors
The page listens on `document` for `v2:ready`, `v2:cohort`, `v2:zone`, `v2:search` (detail.query) and `v2:signout`; `window.aisinShell` holds `{ me, org, cohorts, cohort, zone, mock, powers, can(power) }`. Show every time in `aisinShell.zone` through `shared/time.js`.

Review states: `?mock=1` plus `&as=owner|operator|reviewer|outsider`, `&cohort=<id>`, `&w=phone|tablet`, `&rail=1`, `&open=switcher|me|cohort`, `&state=loading|empty|gate`, `&zone=mine`. All of them except `cohort` are dropped on aisafetyindia.org.

## 7. Open points for the owner
- The approved slides disagree on the sidebar: slide 34 lists more sections (Applications, End survey, Emails, Certificates, Organisations, Analytics). The build follows the brief's nine. Where those old sections go (most likely inside Cohorts, People and Settings) needs a yes.
- A tablet shows the 72 px icon rail, not the full sidebar of slide 81, to leave room for the admin tables. On desktop "Narrow sidebar" gives the same rail.

## npm deps
None.

## Third party
- Lucide icon shapes (ISC), https://github.com/lucide-icons/lucide, in `shell.icons.js` with the licence header.
