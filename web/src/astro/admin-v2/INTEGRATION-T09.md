# T09 Cohort setup: what the coordinator registers

## Files (all in `src/astro/admin-v2/`)
| File | What |
|---|---|
| `cohort-setup.logic.js` | Pure logic: field and automation catalogues, cascade through `shared/settings.js` (`resolveSetting`, `storageOf`), `setValue`, tracks (add, rename, on/off, reorder, remove only in Planning), checks (G-T1, G-T3, sizes, reflection day), `newCohort` (fresh or duplicate, E1), `setDates` and `timeline` (LOGIC 5.3 anchors via `shared/time.js`), `changes`, `patchFor`, G-R1 trigger, `abilities` (LOGIC 4.3) |
| `cohort-setup.data.js` | Store interface: `mockStore` (review states) and `liveStore` (Firebase from the CDN through `firebase/firebase-auth.js`) |
| `cohort-setup.view.js` | Vanilla screens: Cohorts, Tracks (+ track sheet), Rules, Windows, Automations; one save bar; G-R1 dialog; create / duplicate dialog |
| `cohort-setup.css` | Brand tokens only |
| `cohort-setup.astro` | Content block for the AdminV2 shell (imports the CSS and mounts the view) |
| `cohort-setup.mock.json` | Made-up review data |
| `cohort-setup.test.mjs` | 13 tests, `node --test src/astro/admin-v2/cohort-setup.test.mjs` |
| `cohort-setup.preview.html` | Review harness without the build (serve the repo root, open with `?mock=1`). Not built by Astro; delete if unwanted |

## To register
1. **Test**: add `src/astro/admin-v2/cohort-setup.test.mjs` to `npm test` in `package.json` (or move it to `test/cohort-setup.test.mjs` and change its imports from `./` to `../src/astro/admin-v2/`, and `../../../shared/` to `../shared/`).
2. **Page** (new, Astro only, so also in `tools/astro-pages.mjs` `NEW_PAGES` / `SINGLE_SOURCE`, and in `docs/migration/url-inventory.json`): e.g. `src/astro/pages/admin-v2/cohort-setup.astro`:
   ```astro
   ---
   import AdminV2 from '../../layouts/AdminV2.astro';
   import CohortSetup from '../../admin-v2/cohort-setup.astro';
   ---
   <AdminV2 title="Cohort settings · AI Safety India Admin" page="admin-v2/cohort-setup.html" section="settings"><CohortSetup /></AdminV2>
   ```
   (props depend on T05's layout). The block uses Astro's bundled `<script>`, so `shared/settings.js`, `shared/schemas/cohort-limits.js` and `shared/time.js` are bundled into the page.
3. **Shell (T05) events**: the page listens for `window` event `admin:cohort` `{ detail: { cohortId } }` from the cohort switcher, and fires `admin:cohort-picked` and `admin:cohort-created` with the same detail. It also reads `?cohort=<id>`. Brand classes used from `brand.css`: `.btn .btn-primary .btn-secondary .btn-sm`.
4. **Server callable `cohortSetup`** (asia-south1; not written, my task owns no function file). Needed for: operators (rules deny them on `cohorts/{id}`), "Also recompute the sessions already held" (E78 then E54b), and the G-R1 preview. Ops:
   - `{op:'create', id, record}`: check `isAdmin` or `settings` on `*`; refuse an existing id; `cohortConfig` parse; write with `writeEvent(tx, {type:'cohort.create', ...})`.
   - `{op:'save', id, patch, reason, recomputePast}`: check `settings` for non-mode keys and `automations` for mode keys (`changes()` from the logic module tells which), refuse Locked keys and closed cohorts; `null` in the patch deletes the field; `problems()` must be empty; event `setting.change` with before/after; if `recomputePast`, queue E54b.
   - `{op:'preview', id, record}`: `{onTrack, atRisk, outOfReach}` counted with the record's `maxMissed` per track.
   Until it exists the screen says so and disables nothing for admins (admins write directly, as `firestore.rules` allows).
5. **Event log for admin direct writes**: the browser cannot write `events/`. Recommend a Firestore trigger on `cohorts/{id}` write (T02's area) that writes `cohort.create` / `setting.change` with before/after, or route admin saves through the callable too (change `liveStore.save` to always call it).
6. **Home zone**: read from the first doc of `orgs` (`homeZone`, LOGIC 1.1 object 1). Needs a rules read for staff on `orgs/{id}` and the org record to exist; until then the page asks to set the home zone and hides the date fields. Nothing hard-codes a zone.

## Gaps in the schema found (owner or stage 1 to decide)
- `settings.windows` holds scalars only, so `session.weeklyEmail`, `team.mondayEmail`, `growth.weeklyEmail` (day and time objects) and `onboard.nudgeDays` (a list) can not be set per cohort; the Windows tab says they keep their defaults.
- Group sizes, `maxMissed`, `reflectionRequired`, `projectRequired`, `visitorCap`, `facilitatorsPerGroup` have no cohort level (`storageOf(...).cohort === null`): "Edit defaults" for them is per track. The deck's "Defaults for all tracks: Group size" is shown read only.
- `trackDoc` has no curriculum, facilitators or "switch to another track" rule, so the sheet points to Docs and People instead of the deck's curriculum list and switch seg.
- Dates are stored as `settings.windows['cohort.openAt' | 'cohort.closeAt']` (ISO, from the home zone at 09:00 and 23:59). The v1 fields `opensAt` / `closesAt` are not written; T06 / T07 should read the windows keys.
- Cohort `format` (`weekly | flexible | intensive`) and `number`, `duplicatedFrom`, `createdBy` are stored as top-level fields (the config schema is passthrough).

## Small deviations from the mockup
- The track sheet's buttons are "Cancel" and "Done" (edits go to the page's one save bar) instead of "Save track".
- "Add track" asks the name with the browser's prompt, because the id is made from it once and never changes.

## Third party
- Lucide icons (ISC licence, https://github.com/lucide-icons/lucide): `lock`, `x`, `chevron-up`, `chevron-down`, `plus`, `minus`, `undo` paths inline in `cohort-setup.view.js`. Swap for T01's `icons-lucide` module when it is available in the browser.

## npm dependencies
None.
