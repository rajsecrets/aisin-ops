#!/usr/bin/env node
// The one time move of the application dates (the applications switch plan, section 2). Admin, Cohorts kept a cohort's
// open, close and first week dates as text inside settings.windows ('cohort.openAt', 'cohort.closeAt',
// 'cohort.firstWeekStart'). They now live at the top of the cohort record as Timestamps (openAt, closeAt,
// firstWeekStart), written only by the server. This copies each date found in settings.windows up to the top level and
// removes it there. Run it on your own machine with the Admin SDK (_admin.mjs), never on the website. The owner runs it.
//
//   node migrate-application-dates.mjs                 dry run (the default): lists what would move, writes nothing
//   node migrate-application-dates.mjs --id cohort-3   one cohort only
//   node migrate-application-dates.mjs --write         does the move, one update per cohort, and one auditLog note
//   node migrate-application-dates.mjs --write --replace-old   also moves the cohorts flagged OLD DATE CHANGES below
//
// A top level date that is already there wins: when it differs from the settings.windows copy, the cohort is listed as a
// conflict and nothing of it changes, so a person can look first. A text that is not an instant with Z is listed and
// left as it is. Old v1 names (opensAt, closesAt, startDate) are never touched, but the readers take the new name first,
// so a move that would put a different date in front of an old one changes what people see: the dry run flags it
// (OLD DATE CHANGES) and --write skips that cohort unless --replace-old is given.

import { pathToFileURL } from 'node:url';

export const MOVES = Object.freeze({ 'cohort.openAt': 'openAt', 'cohort.closeAt': 'closeAt', 'cohort.firstWeekStart': 'firstWeekStart' });
export const OLD_NAMES = Object.freeze({ openAt: 'opensAt', closeAt: 'closesAt', firstWeekStart: 'startDate' });
const DAY = 24 * 3600 * 1000;
// an old date as milliseconds: a Timestamp, or startDate's YYYY-MM-DD text (a calendar day, no time)
const oldMs = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : msOf(v));

const msOf = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'string' && /Z$/.test(v)) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};

// What would move for one cohort, pure: { id, set: { field: ms }, remove: [windowsKey], conflicts, bad }
export function planFor(id, data) {
  const windows = data?.settings?.windows && typeof data.settings.windows === 'object' ? data.settings.windows : {};
  const out = { id, set: {}, remove: [], conflicts: [], bad: [], changesOld: [] };
  for (const [key, field] of Object.entries(MOVES)) {
    if (!Object.hasOwn(windows, key)) continue;
    const value = windows[key];
    const ms = msOf(value);
    if (ms === null) {
      out.bad.push({ key, value });
      continue;
    }
    const top = msOf(data[field]);
    if (top !== null && top !== ms) {
      out.conflicts.push({ key, field, top, windows: ms });
      continue;
    }
    if (top === null) {
      out.set[field] = ms;
      // the readers read the new name first: a different old date would stop showing (startDate is a day, so a day apart)
      const old = data[OLD_NAMES[field]];
      if (old != null && old !== '') {
        const o = oldMs(old);
        const same = o !== null && (field === 'firstWeekStart' ? Math.abs(o - ms) < DAY : o === ms);
        if (!same) out.changesOld.push({ field, old: OLD_NAMES[field], oldValue: o !== null ? o : old, value: ms });
      }
    }
    out.remove.push(key);
  }
  return out;
}

const iso = (ms) => new Date(ms).toISOString();
export function describe(p) {
  const lines = [];
  for (const [f, ms] of Object.entries(p.set)) lines.push(`  set ${f} = ${iso(ms)}`);
  for (const k of p.remove) lines.push(`  remove settings.windows['${k}']`);
  for (const c of p.conflicts) lines.push(`  CONFLICT ${c.field}: top level ${iso(c.top)}, settings.windows ${iso(c.windows)}. Left as it is.`);
  for (const b of p.bad) lines.push(`  NOT AN INSTANT settings.windows['${b.key}'] = ${JSON.stringify(b.value)}. Left as it is.`);
  for (const c of p.changesOld) lines.push(`  OLD DATE CHANGES ${c.old} ${typeof c.oldValue === 'number' ? iso(c.oldValue) : JSON.stringify(c.oldValue)} would read as ${c.field} ${iso(c.value)}. Moved only with --replace-old.`);
  return lines;
}

// deps: { db (Admin SDK Firestore), stamp(ms) -> Timestamp, del() -> FieldValue.delete(), path(...parts) -> FieldPath,
// now() -> server time value, log }. Writes only when write is true.
export async function run({ db, write = false, replaceOld = false, only = null, stamp, del, path, now, log = console.log }) {
  const snaps = only ? [await db.collection('cohorts').doc(only).get()].filter((s) => s.exists) : (await db.collection('cohorts').get()).docs;
  const plans = snaps.map((s) => planFor(s.id, s.data() || {})).filter((p) => Object.keys(p.set).length || p.remove.length || p.conflicts.length || p.bad.length || p.changesOld.length);
  if (!plans.length) log('Nothing to move.');
  for (const p of plans) {
    log(`cohorts/${p.id}`);
    for (const l of describe(p)) log(l);
  }
  const movable = plans.filter((p) => !p.conflicts.length && (Object.keys(p.set).length || p.remove.length));
  const moving = movable.filter((p) => replaceOld || !p.changesOld.length);
  const held = movable.filter((p) => !moving.includes(p)).map((p) => p.id);
  if (held.length) log(`Skipped, an old date would change (add --replace-old to move them): ${held.join(', ')}`);
  if (!write) {
    log(`Dry run: ${moving.length} cohort(s) would change. Nothing was written. Run again with --write to do it.`);
    return { plans, written: [], held };
  }
  const written = [];
  for (const p of moving) {
    const args = [];
    for (const [f, ms] of Object.entries(p.set)) args.push(path(f), stamp(ms));
    for (const k of p.remove) args.push(path('settings', 'windows', k), del());
    args.push(path('updatedAt'), now());
    await db.collection('cohorts').doc(p.id).update(...args);
    written.push(p.id);
  }
  if (written.length) {
    await db.collection('auditLog').add({ actor: 'script:migrate-application-dates', action: 'note', note: `moved the application dates of ${written.join(', ')} to the top level`, at: now() });
  }
  log(`Wrote ${written.length} cohort(s).`);
  return { plans, written, held };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { init, fail, parseArgs } = await import('./_admin.mjs');
  const { FieldPath, FieldValue, Timestamp } = await import('firebase-admin/firestore');
  const { opt } = parseArgs(process.argv.slice(2));
  const only = opt.id ? String(opt.id) : null;
  if (only && !/^[A-Za-z0-9_-]{1,100}$/.test(only)) fail('The cohort id is letters, digits, dashes and underscores, like cohort-3.');
  const { db, projectId } = init();
  console.log(`Project ${projectId}. ${opt.write ? 'WRITING.' : 'Dry run.'}`);
  await run({
    db,
    write: opt.write === true,
    replaceOld: opt['replace-old'] === true,
    only,
    stamp: (ms) => Timestamp.fromMillis(ms),
    del: () => FieldValue.delete(),
    path: (...parts) => new FieldPath(...parts),
    now: () => FieldValue.serverTimestamp(),
  });
  process.exit(0);
}
