# INTEGRATION T02: event log and idempotency

Files: `firebase/functions/src/cohort/events.js`, `firebase/functions/src/cohort/keys.js`, `firebase/functions/test/cohort-events.test.js` (30 tests, offline, no emulator).

## For the coordinator to register

1. **Bundle shared.** Run `node tools/bundle-shared.mjs` so `firebase/functions/shared/` gets `schemas/cohort-limits.js`, `schemas/cohort.js` (and the rest of the new `shared/`). `events.js` imports `../../shared/schemas/cohort-limits.js` and `../../shared/schemas/cohort.js`; a deploy fails without the copy. Until then the test loads the missing files from the repo's `shared/` through a resolve hook (`node:module` `registerHooks`, Node 22.15 or later); once the copy exists the hook does nothing.
2. **`firebase/functions/package.json`**
   - `scripts.test`: add `test/cohort-events.test.js` (anywhere before the emulator files).
   - `scripts.check`: add `&& node --check src/cohort/events.js && node --check src/cohort/keys.js`.
3. **`firebase/functions/index.js`**: nothing. These are helpers, no exported function.
4. **Rules**: nothing. `events/{eventId}` already denies every browser write; this code writes with the Admin SDK.
5. **Indexes**: nothing. The three `events` indexes already in `firebase/firestore.indexes.json` (objectRef + at desc, actorUid + at desc, cohortId + at desc) cover every query here (the id tie-break on `__name__` desc rides on them).
6. **npm deps**: none new (uses `firebase-admin`, `zod` via shared, `node:crypto`).
7. **Third party**: none.

## How other tasks use it

```js
import { writeEvent, once, diff, personTimeline, sessionTimeline } from './cohort/events.js';
import { jobKey, isCurrent, nextVersion, dedupeKey, calendarRequestId, taskName } from './cohort/keys.js';

// any state change: one entry in the same transaction (I28)
await db.runTransaction(async (tx) => {
  const snap = await tx.get(ref);                      // reads first
  tx.update(ref, { status: 'Active' });
  writeEvent(tx, { cohortId, type: 'member.statusChanged', actor: { uid, role: 'operator', power: 'people' },
    object: ref, ...diff(snap.data(), { ...snap.data(), status: 'Active' }), reason }, { db });
});

// a job or retry that must happen once: the event id comes from the key
const key = jobKey(sessionId, 'windowClose', version);
if (!isCurrent(key, (await sessionRef.get()).get('version'))) return; // stale job: do nothing (I42)
await once(db, key, async (tx, write) => {
  tx.update(sessionRef, { windowOpen: false });
  write({ cohortId, type: 'session.windowClosed', actor: 'system', object: sessionRef });
});
```

Notes:
- `once(fn)` must call `write` exactly once; a stale job (`isCurrent` false) should be checked before calling `once`.
- `actor` is `'system'` or `{ uid, role?, power? }`; `object` is `'collection/id'`, a top level `DocumentReference` or `{ collection, id }`.
- `dedupeKey(template, objectId, version, toPersonId)` adds the recipient so a group email reaches every member once (I31).
- `taskName(key)` is the Cloud Tasks task id (T04): hash prefix, safe characters, at most 500.
- Timelines return `{ items, next }`, `at` in milliseconds, newest first; pass `next` back as `cursor`. Who may read is the calling callable's check (LOGIC 4.3).
