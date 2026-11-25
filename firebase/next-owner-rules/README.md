# Next rules: the owner from `staff`, not a hardcoded email

Phase 7, item 1 (`docs/migration/plan-hardening.md` section 1). **Nothing here is live.** The deployed rules are
`firebase/firestore.rules`, which still name the owner by email in `owners()`. This folder holds the next version and its
tests, so the switch is one reviewed step when the owner is ready.

| File | What |
|---|---|
| `firestore.rules` | The live rules with the owner change, built by `make-rules.mjs`. Every other rule is byte for byte the live one |
| `make-rules.mjs` | Builds `firestore.rules` from `../firestore.rules`. Run it after any change to the live rules |
| `test/owner.rules.test.mjs` | Rules tests for the change, part of `npm run test:rules`. It also fails if `firestore.rules` is not what `make-rules.mjs` gives |

## What changes

- `owners()` is gone. `isOwner()` is a `staff/{uid}` document with `role: 'owner'` **and** an `email` equal to the
  caller's verified email. A uid alone, or the old email alone, is never enough.
- `isAdmin()` covers the owner; `remindersAdmin()` becomes `isAdmin()`.
- **No browser can make an owner:** `staffShapeOk` and `inviteShapeOk` only allow `admin` and `reviewer`, so no create,
  update, invite or invite claim can carry `owner`.
- **No browser can change or delete an owner document**, not another admin, not another owner, not the owner themselves
  (`notOwnerDoc`). Only `firebase/scripts/set-owner.mjs` (Admin SDK) writes or removes one.
- The project's IAM is the real root: keep two IAM owners on `aisafetyindia-nov2026`, so a lost Gmail account is fixed by
  running the script for a new address.

The code that reads the owner from staff is in place and **off**:

| Flag | File | Default |
|---|---|---|
| `OWNER_FROM_STAFF` | `firebase/firebase-team.js` (admin pages: who is the owner, Team changes) | `false` |
| `OWNER_FROM_STAFF` | `firebase/functions/src/config.js` (admin callables, the mail owner, team notices, uptime and security alerts, through `src/owners.js`) | `false` |

## The order (prevents a lock-out)

Do these on the emulator first (below), then on production in exactly this order. Each step can stop there safely.

1. **Run the script** (the live rules stay as they are; the Admin SDK skips rules, so it works today):
   ```
   cd firebase/scripts
   node set-owner.mjs add adityaraj.ceo@gmail.com --project aisafetyindia-nov2026             # dry run: read what it would write
   node set-owner.mjs add adityaraj.ceo@gmail.com --project aisafetyindia-nov2026 --apply --yes
   ```
   It needs your own gcloud login (application default credentials) or a key for that project in `AISI_SERVICE_ACCOUNT`,
   and refuses any other project. The account must exist and have a verified email.
2. **Verify:**
   ```
   node set-owner.mjs list --project aisafetyindia-nov2026
   ```
   It must show the owner's email and uid. In the Firebase console, `staff/{uid}` has `role: "owner"`, `email` lower case.
   Admin Settings > Team now shows the owner as Admin (never as Reviewer); nothing else changes yet.
3. **Deploy the rules:** copy `firebase/next-owner-rules/firestore.rules` over `firebase/firestore.rules` in a commit,
   with the tests: move the cases of `test/owner.rules.test.mjs` into `firebase/test/`, rewrite the "owner email is admin"
   tests there (`rules.test.mjs`, `features.rules.test.mjs`, `attacks.rules.test.mjs` P15 to P17 and P08) to seed an
   owner document, and run `npm run test:rules` until it ends `fail 0`. Then
   `npx --yes firebase-tools@15.34.0 deploy --only firestore:rules --project aisafetyindia-nov2026`.
   Sign out and in, open admin Settings: you are still the owner (now through the staff document).
4. **Deploy the code:** set both `OWNER_FROM_STAFF` flags to `true` in one commit, `npm test` and the functions suites,
   build, ship the site and deploy the functions (CLAUDE.md commands). Then the hardcoded email can be removed from
   `firebase-team.js` and `functions/src/config.js` in a later commit.

**Rollback:** each step undoes on its own. Before step 3, nothing depends on the document. After step 3, redeploying the old
rules brings back `owners()`; the owner document does no harm under them. After step 4, setting the flags back to `false`
restores today's code.

## On the emulator

```
cd firebase
npx --yes firebase-tools@15.34.0 emulators:start --only firestore,auth --project demo-aisin
# in another terminal, with FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 and FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099:
node scripts/set-owner.mjs add owner@example.org --project demo-aisin --apply
node scripts/set-owner.mjs list --project demo-aisin
```

The tests do the same: `firebase/test/set-owner.test.mjs` (the script) and `test/owner.rules.test.mjs` (the rules), both in
`npm run test:rules`.
