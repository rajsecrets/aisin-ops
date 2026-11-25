#!/usr/bin/env node
// Seed the named test cast (firebase/scripts/cast/) into the LOCAL EMULATOR for the real-life run
// (mockups/cohort-admin/TEST-BRIEF.md section 1). It refuses to write anywhere else:
//   FIRESTORE_EMULATOR_HOST must be set to a local address (localhost, 127.0.0.1 or [::1]) and the project must be
//   demo-aisin. FIREBASE_AUTH_EMULATOR_HOST is optional; when set (local only) the sign-in accounts are made too.
//
//   node firebase/scripts/seed-cohort-cast.mjs                       seed, first week on the next Monday (IST)
//   node firebase/scripts/seed-cohort-cast.mjs --start 2027-01-04    seed with that Monday as week 1
//   node firebase/scripts/seed-cohort-cast.mjs --cohort cohort-2     the cast cohort id (default cohort-2)
//   node firebase/scripts/seed-cohort-cast.mjs --dry-run             print what would be written, write nothing
//   node firebase/scripts/seed-cohort-cast.mjs --stories             rewrite cast/stories.md from people.mjs
//
// Every document is checked against shared/schemas before anything is written. firebase-admin is loaded only after
// the guard passes, so nothing here can reach a real project.

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCast, HOME_ZONE, renderStories } from './cast/build.mjs';
import { CAST_PASSWORD } from './cast/people.mjs';
import { addDaysToDate, localDate } from '../../shared/time.js';

export const DEMO_PROJECT = 'demo-aisin';
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/;
// the collections the cast writes; anything else is a bug
export const CAST_COLLECTIONS = Object.freeze(['cohorts', 'users', 'staff', 'applications', 'members', 'groups', 'sessions', 'waitlists', 'events', 'settings', 'cohortPrivate']);

export class RefuseError extends Error {}

// Throws RefuseError unless this is the local emulator with the demo project.
export function guard(env = process.env, projectId = DEMO_PROJECT) {
  const host = env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new RefuseError('Refusing: FIRESTORE_EMULATOR_HOST is not set. The cast is seeded into the local emulator only.');
  if (!LOCAL_HOST.test(host)) throw new RefuseError(`Refusing: FIRESTORE_EMULATOR_HOST "${host}" is not a local address.`);
  if (projectId !== DEMO_PROJECT) throw new RefuseError(`Refusing: project "${projectId}" is not ${DEMO_PROJECT}.`);
  for (const k of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    if (env[k] && env[k] !== DEMO_PROJECT) throw new RefuseError(`Refusing: ${k} is "${env[k]}", not ${DEMO_PROJECT}.`);
  }
  const auth = env.FIREBASE_AUTH_EMULATOR_HOST;
  if (auth && !LOCAL_HOST.test(auth)) throw new RefuseError(`Refusing: FIREBASE_AUTH_EMULATOR_HOST "${auth}" is not a local address.`);
  return { host, projectId, withAuth: !!auth };
}

// The schema each document path must pass (loaded lazily: the schemas need zod)
export async function validateCast(cast) {
  const { cohortConfig, eventDoc, groupDoc, memberDoc, operatorDoc, sessionDoc } = await import('../../shared/schemas/cohort.js');
  const { applicationDoc } = await import('../../shared/schemas/application.js');
  const { userDoc } = await import('../../shared/schemas/profile.js');
  const problems = [];
  const check = (path, schema, data) => {
    const r = schema.safeParse(data);
    if (!r.success) problems.push(`${path}: ${r.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join(', ')}`);
  };
  for (const { path, data } of cast.docs) {
    const coll = path.split('/')[0];
    if (!CAST_COLLECTIONS.includes(coll)) problems.push(`${path}: not a cast collection`);
    if (coll === 'cohorts') check(path, cohortConfig, data);
    else if (coll === 'users') check(path, userDoc, data);
    else if (coll === 'staff' && data.role === 'operator') check(path, operatorDoc, data);
    else if (coll === 'applications') {
      // the create shape (status 'received'); the stored status is the team's later decision
      // the create shape (status 'received', no decision yet); the stored status is the team's later decision (v2)
      const { decision, decisionSentAt, ...created } = data;
      check(path, applicationDoc, { ...created, status: 'received' });
      if (!['DecisionSent', 'Scored'].includes(data.status)) problems.push(`${path}: status ${data.status}`);
      if (data.status === 'DecisionSent' && !['accepted', 'waitlisted'].includes(decision)) problems.push(`${path}: decision ${decision}`);
    } else if (coll === 'members') check(path, memberDoc, data);
    else if (coll === 'groups') check(path, groupDoc, data);
    else if (coll === 'sessions') check(path, sessionDoc, data);
    else if (coll === 'events') check(path, eventDoc, data);
  }
  return problems;
}

// Write the cast through a Firestore-like db ({ doc(path), batch() }) and, if given, an Auth-like admin.
// The guard runs here too, so a caller that skips main() still cannot write outside the emulator.
export async function seedCast({ db, auth = null, cast, env = process.env, projectId = DEMO_PROJECT, log = () => {} }) {
  const g = guard(env, projectId);
  const problems = await validateCast(cast);
  if (problems.length) throw new Error(`The cast does not match the schemas:\n  ${problems.join('\n  ')}`);
  let written = 0;
  for (let i = 0; i < cast.docs.length; i += 400) {
    const batch = db.batch();
    for (const { path, data } of cast.docs.slice(i, i + 400)) batch.set(db.doc(path), data);
    await batch.commit();
    written += Math.min(400, cast.docs.length - i);
  }
  let accounts = 0;
  if (auth && g.withAuth) {
    for (const x of cast.people) {
      const user = { uid: x.uid, email: x.email, emailVerified: true, displayName: x.name, password: CAST_PASSWORD };
      try {
        await auth.createUser(user);
      } catch (e) {
        if (e?.code !== 'auth/uid-already-exists' && e?.code !== 'auth/email-already-exists') throw e;
        await auth.updateUser(x.uid, { email: x.email, emailVerified: true, displayName: x.name, password: CAST_PASSWORD });
      }
      // Team accounts pass the same checks as the real ones: a verified email (above) and 2-step in the sign-in.
      // team.js defaultTwoStep reads token.passkey === true (a passkey sign-in); the emulator cannot do passkeys or
      // phone second factors from the password page, so the claim stands in for it. Admins get admin: true as well.
      if (x.role === 'admin') await auth.setCustomUserClaims(x.uid, { admin: true, passkey: true });
      else if (x.role === 'operator') await auth.setCustomUserClaims(x.uid, { passkey: true });
      accounts += 1;
    }
  }
  log(`Seeded ${written} documents and ${accounts} accounts into ${g.projectId} at ${g.host}.`);
  return { written, accounts };
}

// The next Monday at least two days away, in the home zone
export function nextMonday(now = Date.now()) {
  let d = localDate(now, HOME_ZONE);
  d = addDaysToDate(d, 2);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDaysToDate(d, 1);
  return d;
}

function parseArgs(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      opt[k] = next;
      i++;
    } else opt[k] = true;
  }
  return opt;
}

export const STORIES_PATH = fileURLToPath(new URL('./cast/stories.md', import.meta.url));

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const firstWeekStart = String(opt.start || nextMonday());
  // week 1 must start on a Monday (YYYY-MM-DD): every day of the cast plan counts from it
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstWeekStart) || new Date(`${firstWeekStart}T00:00:00Z`).getUTCDay() !== 1) {
    console.error(`Refusing: --start ${firstWeekStart} is not a Monday (YYYY-MM-DD).`);
    process.exitCode = 1;
    return;
  }
  const cast = buildCast({ firstWeekStart, cohortId: opt.cohort ? String(opt.cohort) : undefined });
  if (opt.stories) {
    writeFileSync(STORIES_PATH, renderStories(cast));
    console.log(`Wrote ${STORIES_PATH}`);
    return;
  }
  if (opt['dry-run']) {
    const problems = await validateCast(cast);
    const counts = {};
    for (const { path } of cast.docs) counts[path.split('/')[0]] = (counts[path.split('/')[0]] || 0) + 1;
    console.log(`Would write ${cast.docs.length} documents for ${cast.cohortId}, week 1 on ${firstWeekStart}:`, counts);
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exitCode = 1;
    }
    return;
  }
  const projectId = String(opt.project || DEMO_PROJECT);
  guard(process.env, projectId);
  const { initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const { getAuth } = await import('firebase-admin/auth');
  const app = initializeApp({ projectId }, 'cast');
  const db = getFirestore(app);
  const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST ? getAuth(app) : null;
  await seedCast({ db, auth, cast, projectId, log: console.log });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e instanceof RefuseError ? e.message : e);
    process.exitCode = 1;
  });
}
