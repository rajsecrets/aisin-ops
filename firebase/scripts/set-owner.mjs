#!/usr/bin/env node
// The owner's staff document (Phase 7, item 1): staff/{uid} with role 'owner'. Only this script (the Admin SDK) ever
// writes role 'owner'; the rules in firebase/next-owner-rules/ refuse it from every browser, and refuse any browser
// change or delete of an owner document. Read firebase/next-owner-rules/README.md for the order of the switch.
//
//   node set-owner.mjs add    <email> --project <id>            dry run: shows what it would write
//   node set-owner.mjs add    <email> --project <id> --apply    writes staff/{uid} and an auditLog entry
//   node set-owner.mjs list           --project <id>
//   node set-owner.mjs remove <email> --project <id> --apply    refuses to remove the last owner unless --force
//
// DRY RUN BY DEFAULT: nothing is written without --apply.
// THE PROJECT IS ALWAYS NAMED: --project is required and the script talks to that project only.
//   Emulator: with FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST both set, only a demo- project, no key.
//   A real project: no emulator variables at all; the key in AISI_SERVICE_ACCOUNT (or GOOGLE_APPLICATION_CREDENTIALS)
//   must be for that same project, or your own gcloud login (application default credentials) is used. Writing to a real
//   project needs --apply and --yes.
// The person must have an account with a verified email (they signed up and clicked the link).
import { readFileSync } from 'node:fs';
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { parseArgs } from './_admin.mjs';

const ACTOR = 'script:set-owner';
const USAGE = 'Usage: node set-owner.mjs add|remove <email> --project <id> [--apply] [--yes] [--force]\n       node set-owner.mjs list --project <id>';
const stop = (msg) => { console.error(msg); process.exit(1); };

const { pos, opt } = parseArgs(process.argv.slice(2));
const [cmd, rawEmail] = pos;
if (!['add', 'remove', 'list'].includes(cmd)) stop(USAGE);
const project = typeof opt.project === 'string' ? opt.project.trim() : '';
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) stop(`Refused: name the project with --project <id> (no default, on purpose).\n${USAGE}`);
const apply = opt.apply === true;

// ---------- which project, and how ----------
const fsEmu = process.env.FIRESTORE_EMULATOR_HOST, authEmu = process.env.FIREBASE_AUTH_EMULATOR_HOST;
let app;
if (fsEmu || authEmu) {
  if (!(fsEmu && authEmu)) stop('Refused: set both FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST, or neither. One alone would mix the emulator with a real project.');
  if (!project.startsWith('demo-')) stop(`Refused: the emulator variables are set, but ${project} is not a demo- project.`);
  app = initializeApp({ projectId: project });
} else {
  if (project.startsWith('demo-')) stop(`Refused: ${project} is a demo project, which only exists on the emulator (set the emulator variables).`);
  for (const v of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    if (process.env[v] && process.env[v] !== project) stop(`Refused: ${v} is ${process.env[v]}, not ${project}.`);
  }
  const keyPath = process.env.AISI_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyPath) {
    let key;
    try { key = JSON.parse(readFileSync(keyPath, 'utf8')); } catch (e) { stop(`Could not read the key in the environment variable: ${e.message}`); }
    if (key.project_id !== project) stop(`Refused: the key is for ${key.project_id}, not ${project}.`);
    app = initializeApp({ credential: cert(key), projectId: project });
  } else {
    app = initializeApp({ credential: applicationDefault(), projectId: project });
  }
  if (apply && opt.yes !== true) stop(`Refused: writing to the real project ${project} needs --apply --yes. Run it without --apply first and read what it would do.`);
}
const auth = getAuth(app), db = getFirestore(app);

const owners = async () => (await db.collection('staff').where('role', '==', 'owner').get()).docs.map((d) => ({ uid: d.id, ...d.data() }));
const audit = (b, note) => b.set(db.collection('auditLog').doc(), { actor: ACTOR, action: 'team', note: String(note).slice(0, 500), at: FieldValue.serverTimestamp() });

if (cmd === 'list') {
  const list = await owners();
  for (const o of list) console.log(`${o.email}\t${o.uid}`);
  console.log(`${list.length} owner(s) in ${project}.`);
  process.exit(0);
}

const email = String(rawEmail || '').trim().toLowerCase();
if (!/^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/.test(email) || email.length > 254) stop(`Give the email address the owner signs in with.\n${USAGE}`);

if (cmd === 'add') {
  let user;
  try { user = await auth.getUserByEmail(email); } catch { stop(`Refused: no account for ${email} in ${project}. They sign up on the site first.`); }
  if (!user.emailVerified) stop(`Refused: ${email} has not verified their email address. They click the link in the verification email first.`);
  const ref = db.doc(`staff/${user.uid}`);
  const cur = (await ref.get()).data();
  if (cur?.role === 'owner' && cur.email === email) { console.log(`${email} (${user.uid}) is already an owner of ${project}. Nothing to do.`); process.exit(0); }
  const doc = { role: 'owner', canShortlist: true, email, ...(user.displayName ? { name: user.displayName.slice(0, 100) } : {}), addedBy: ACTOR };
  console.log(`${apply ? 'Writing' : 'Would write'} staff/${user.uid} in ${project}${cur ? ` (now role ${cur.role}, replaced)` : ''}:`);
  console.log(JSON.stringify({ ...doc, at: '(server time)' }, null, 2));
  console.log(`and an auditLog entry: ${ACTOR}, team, "owner ${email}".`);
  if (!apply) { console.log('\nDry run: nothing was written. Add --apply to write it.'); process.exit(0); }
  const b = db.batch();
  b.set(ref, { ...doc, at: FieldValue.serverTimestamp() });
  audit(b, `owner ${email} (uid ${user.uid})`);
  await b.commit();
  console.log(`Done. ${email} is an owner of ${project}. Check with: node set-owner.mjs list --project ${project}`);
  process.exit(0);
}

if (cmd === 'remove') {
  const list = await owners();
  const mine = list.filter((o) => o.email === email);
  if (!mine.length) stop(`Refused: ${email} is not an owner of ${project}.`);
  if (list.length - mine.length < 1 && opt.force !== true) stop(`Refused: ${email} is the last owner of ${project}. Add another owner first, or pass --force.`);
  console.log(`${apply ? 'Deleting' : 'Would delete'} ${mine.map((o) => `staff/${o.uid}`).join(', ')} in ${project}, with an auditLog entry.`);
  if (!apply) { console.log('\nDry run: nothing was written. Add --apply to do it.'); process.exit(0); }
  const b = db.batch();
  for (const o of mine) b.delete(db.doc(`staff/${o.uid}`));
  audit(b, `owner removed ${email}`);
  await b.commit();
  console.log(`Done. ${email} is no longer an owner of ${project}.`);
  process.exit(0);
}
