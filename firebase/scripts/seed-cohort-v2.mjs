#!/usr/bin/env node
// Fill the Firestore EMULATOR with a made-up cohort of the cohort system v2, for load tests of the admin People and
// Sessions screens (task T30) and anything else that reads cohorts at scale. EMULATOR ONLY: it refuses to run unless
// FIRESTORE_EMULATOR_HOST is set and the project id starts with "demo-" (a demo project has no real resources, so
// nothing can reach production even by mistake). Never point it at a real project (the live one is aisafetyindia-nov2026).
//
//   firebase emulators:start --only firestore --project demo-aisin        (in another terminal)
//   PowerShell: $env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
//   bash:       export FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
//
//   node seed-cohort-v2.mjs                          42 participants and 7 facilitators (the DATA.md sample people)
//   node seed-cohort-v2.mjs --people 5000            5,000 made-up participants (the 5,000 applications load test)
//   node seed-cohort-v2.mjs --people 5000 --facilitators 700 --cohort load-5k --weeks-done 3 --seed 7
//   node seed-cohort-v2.mjs --zone Europe/London     the org's home zone (default: the AISIN home zone, Asia/Kolkata)
//   node seed-cohort-v2.mjs --dry-run                count what would be written, write nothing
//   node seed-cohort-v2.mjs --remove --cohort load-5k   delete that seeded cohort and its seeded people
//   --project demo-other                             another demo project (default demo-aisin, or GCLOUD_PROJECT)
//
// What it writes (people.seed.js, the same generator the review states and tests use): cohorts/{id}, users/seed-...,
// members/{id}_{uid}, groups/, sessions/ (one per instance), answers/ (no free text), attendance/ marks, events/.
// Everyone is fictional (@example.com); uids start with "seed-<cohort>-". Dates follow today: the cohort is in its
// week (weeks-done + 1). Re-running with the same options writes the same documents again (same ids).

import { buildCohortSeed } from '../../web/src/astro/admin-v2/people.seed.js';

const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const next = argv[i + 1];
  if (next !== undefined && !next.startsWith('--')) {
    opt[a.slice(2)] = next;
    i++;
  } else opt[a.slice(2)] = true;
}
const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};
const int = (k, def, min, max) => {
  if (opt[k] === undefined) return def;
  const n = Number(opt[k]);
  if (!Number.isInteger(n) || n < min || n > max) fail(`--${k} is a whole number from ${min} to ${max}.`);
  return n;
};

// ---------- the guard: the emulator and a demo project, or nothing ----------
function guard(env, projectOpt) {
  const project = String(projectOpt || env.GCLOUD_PROJECT || env.GOOGLE_CLOUD_PROJECT || 'demo-aisin');
  if (!env.FIRESTORE_EMULATOR_HOST) return { ok: false, why: 'Refusing to run: FIRESTORE_EMULATOR_HOST is not set. This script only writes to the Firestore emulator. Start it with "firebase emulators:start --only firestore --project demo-aisin" and set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080.' };
  if (!/^demo-[a-z0-9-]{1,40}$/.test(project)) return { ok: false, why: `Refusing to run: the project "${project}" is not a demo project. Use --project demo-aisin (demo projects have no real data).` };
  return { ok: true, project };
}

const g = guard(process.env, opt.project);
if (!g.ok && !opt['dry-run']) fail(g.why);

const cohortId = String(opt.cohort || 'load-cohort');
if (!/^[a-z0-9-]{1,60}$/.test(cohortId)) fail('The cohort id is lower-case letters, digits and dashes, like load-5k.');
const people = int('people', 42, 0, 100000);
const facilitators = int('facilitators', people === 42 ? 7 : Math.max(2, Math.ceil(people / 7)), 0, 20000);
const weeksDone = int('weeks-done', 2, -52, 20);
const seed = int('seed', 1, 0, 2 ** 31);
const zone = String(opt.zone || 'Asia/Kolkata');
try {
  new Intl.DateTimeFormat('en', { timeZone: zone });
} catch {
  fail(`--zone must be an IANA time zone name, like Asia/Kolkata. Got "${zone}".`);
}

const started = Date.now();
const { docs, summary } = opt.remove
  ? { docs: [], summary: null }
  : buildCohortSeed({ cohortId, cohortName: opt.name ? String(opt.name) : `Load test (${people} people)`, participants: people, facilitators, weeksDone, seed, homeZone: zone, named: people <= 42 });

if (opt['dry-run']) {
  console.log(`Would write ${docs.length} documents for cohorts/${cohortId} (home zone ${zone}):`);
  console.log(JSON.stringify(summary, null, 2));
  if (!g.ok) console.log(`(Not connected: ${g.why})`);
  process.exit(0);
}

const { initializeApp } = await import('firebase-admin/app');
const { FieldPath, getFirestore } = await import('firebase-admin/firestore');
const db = getFirestore(initializeApp({ projectId: g.project }));

if (opt.remove) {
  const writer = db.bulkWriter();
  let n = 0;
  for (const coll of ['members', 'groups', 'sessions', 'answers', 'attendance', 'events', 'feedbackWindows']) {
    const snap = await db.collection(coll).where('cohortId', '==', cohortId).get();
    for (const d of snap.docs) {
      writer.delete(d.ref);
      n++;
    }
  }
  const prefix = `seed-${cohortId}-`;
  const users = await db.collection('users').where(FieldPath.documentId(), '>=', db.doc(`users/${prefix}`)).where(FieldPath.documentId(), '<', db.doc(`users/${prefix}\uf8ff`)).get();
  for (const d of users.docs) {
    writer.delete(d.ref);
    n++;
  }
  writer.delete(db.doc(`cohorts/${cohortId}`));
  await writer.close();
  console.log(`Removed cohorts/${cohortId} and ${n} seeded documents from ${g.project} (emulator ${process.env.FIRESTORE_EMULATOR_HOST}).`);
  process.exit(0);
}

const writer = db.bulkWriter();
writer.onWriteError((err) => err.failedAttempts < 5);
for (const d of docs) writer.set(db.doc(d.path), d.data);
await writer.close();
const secs = ((Date.now() - started) / 1000).toFixed(1);
console.log(`Wrote ${docs.length} documents to ${g.project} (emulator ${process.env.FIRESTORE_EMULATOR_HOST}) in ${secs} s:`);
console.log(JSON.stringify(summary, null, 2));
console.log(`Open the People screen with ?cohort=${cohortId}, or remove it with: node seed-cohort-v2.mjs --remove --cohort ${cohortId}`);
process.exit(0);
