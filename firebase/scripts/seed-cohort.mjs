#!/usr/bin/env node
// Create or update the cohort document the Apply form needs (cohorts/{id}).
// The rules refuse an application unless its cohorts/{cohortId} document exists, and cohorts are admin-write only,
// so this runs here with the Admin SDK, never from the website.
//
//   node seed-cohort.mjs                       creates cohorts/cohort-2 with the defaults below (refuses if it exists)
//   node seed-cohort.mjs --update              writes the defaults over an existing document (merge)
//   node seed-cohort.mjs --status closed       close applications now (closeAt is set to this moment)
//   node seed-cohort.mjs --closes 2026-11-01   change the closing date (11:59 pm that day, India time)
//   node seed-cohort.mjs --id cohort-3 --name "Cohort 3" --opens 2027-01-05 --closes 2027-02-01 --start 2027-02-15
//   node seed-cohort.mjs --dry-run             print what would be written, write nothing
//   node seed-cohort.mjs ... --force           write 'Applications open' even when another cohort's window overlaps
//
// The applications switch (12 Nov 2026, plan section 2): this writes the new names only, as the Admin action does:
// status 'Applications open' (open) or 'Planning' (draft), openAt, closeAt and firstWeekStart (Timestamps). The old
// names (opensAt, closesAt, startDate) are never written again; an existing document's old names are left as they are
// (the readers take the new name first), and firebase/scripts/migrate-application-dates.mjs tidies them.
// The page treats a cohort as open when its status takes applications and now is from openAt and before closeAt.

import { Timestamp, FieldValue } from 'firebase-admin/firestore';
import { init, fail, parseArgs } from './_admin.mjs';
import { applicationsState, TAKING } from '../../shared/logic/applications.js';

const { opt } = parseArgs(process.argv.slice(2));
const id = String(opt.id || 'cohort-2');
if (!/^[a-z0-9-]{1,100}$/.test(id)) fail('The cohort id is lower-case letters, digits and dashes, like cohort-2.');

// Dates are India time (IST, UTC+05:30), as the Admin action reads them: openAt is 9:00 am, closeAt 11:59 pm, and
// firstWeekStart the start of that day.
const day = (s, hhmm) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) fail(`Dates are YYYY-MM-DD, got "${s}".`);
  const d = new Date(`${s}T${hhmm}:00+05:30`);
  if (Number.isNaN(d.getTime())) fail(`Not a real date: ${s}`);
  return Timestamp.fromDate(d);
};

const given = String(opt.status || 'open');
if (!['open', 'closed', 'draft'].includes(given)) fail('Status is open, closed or draft.');
// open and closed both keep the status that takes applications; closed moves closeAt to now
const status = given === 'draft' ? 'Planning' : 'Applications open';

const data = {
  name: String(opt.name || 'Cohort 2'),
  programme: 'Fundamentals of Safe AI',
  // Stored exactly as the form writes trackInterest and applyingAs.
  tracks: ['Technical AI Safety', 'AI Governance', 'Not sure yet'],
  roles: ['Participant', 'Facilitator'],
  status,
  openAt: day(opt.opens || '2026-10-01', '09:00'),
  closeAt: given === 'closed' ? Timestamp.now() : day(opt.closes || '2026-10-31', '23:59'),
  firstWeekStart: day(opt.start || '2026-11-09', '00:00'),   // placeholder until the team confirms the first week
  weeks: 6,
  updatedAt: FieldValue.serverTimestamp(),
};
if (data.closeAt.toMillis() <= data.openAt.toMillis()) fail('closeAt must be after openAt.');
if (data.firstWeekStart.toMillis() <= data.closeAt.toMillis() && given !== 'closed') fail('The course must start after applications close.');

const iso = (t) => t.toDate().toISOString();
if (opt['dry-run']) {
  console.log(`Would write cohorts/${id}:`);
  console.log(JSON.stringify({ ...data, openAt: iso(data.openAt), closeAt: iso(data.closeAt), firstWeekStart: iso(data.firstWeekStart), updatedAt: '(server time)' }, null, 2));
  process.exit(0);
}

const { db, projectId } = init();
const ref = db.collection('cohorts').doc(id);
const snap = await ref.get();

const onlyStatusOrDates = ['status', 'closes', 'opens', 'start'].some((k) => k in opt) && !opt.update;
if (snap.exists && !opt.update && !onlyStatusOrDates) {
  fail(`cohorts/${id} already exists in ${projectId}. Use --update to overwrite it, or --status / --closes to change one thing.`);
}

let patch = null;
if (snap.exists && onlyStatusOrDates) {
  patch = { updatedAt: FieldValue.serverTimestamp() };
  if ('status' in opt) patch.status = data.status;
  if ('status' in opt && given === 'closed') patch.closeAt = data.closeAt;
  if ('opens' in opt) patch.openAt = data.openAt;
  if ('closes' in opt) patch.closeAt = data.closeAt;
  if ('start' in opt) patch.firstWeekStart = data.firstWeekStart;
}

// One cohort takes applications at a time (the applications switch plan, section 4): the window this would leave must
// not overlap another cohort's that takes or will take applications, unless --force.
const result = patch ? { ...snap.data(), ...patch } : snap.exists ? { ...snap.data(), ...data } : data;
const LIVE = ['scheduled', 'open', 'closing'];
const nowMs = Date.now();
const mine = applicationsState(result, nowMs);
if (LIVE.includes(mine.state) && !opt.force) {
  const others = (await db.collection('cohorts').where('status', 'in', [...TAKING]).get()).docs.filter((d) => d.id !== id);
  for (const d of others) {
    const o = applicationsState(d.data() || {}, nowMs);
    if (!LIVE.includes(o.state)) continue;
    if ((o.openAt ?? -Infinity) < (mine.closeAt ?? Infinity) && (o.closeAt ?? Infinity) > (mine.openAt ?? nowMs)) {
      fail(`cohorts/${d.id} takes applications${o.closeAt != null ? ` until ${new Date(o.closeAt).toISOString()}` : ''}, which overlaps this window. Close it first, or add --force.`);
    }
  }
}

if (patch) {
  await ref.update(patch);
} else {
  await ref.set(snap.exists ? data : { ...data, createdAt: FieldValue.serverTimestamp() }, { merge: true });
}

await db.collection('auditLog').add({
  actor: 'script:seed-cohort',
  action: 'note',
  note: `${snap.exists ? 'updated' : 'created'} cohorts/${id} (status ${status})`,
  at: FieldValue.serverTimestamp(),
});

const after = (await ref.get()).data();
const shown = (t) => (t && typeof t.toDate === 'function' ? t.toDate().toISOString() : 'not set');
console.log(`${snap.exists ? 'Updated' : 'Created'} cohorts/${id} in ${projectId}: status ${after.status}, ` +
  `opens ${shown(after.openAt)}, closes ${shown(after.closeAt)}, starts ${shown(after.firstWeekStart)}.`);
process.exit(0);
