// Cohort setup, test mode and dry run (task G18, extends T09). Pure logic for the "Test mode" tab: the three fields
// on the cohort record exactly as T04's jobs.js reads them, who may change them, the checks, the patch and the
// warning shown before test mode goes off.
//
//   testMode        absent or true -> on for every automation (the default: BUILD-PLAN, every automation starts in
//                   test mode); false -> off; { all?: bool, 'auto.x'?: bool } -> per automation (jobs.js testModeOn)
//   testRecipients  the team addresses test emails go to, marked TEST (jobs.js teamEmails, LOGIC 3.3 rule 8)
//   dryRun          { 'auto.x': true }: that automation plans instead of acting (jobs.js dryRunOn)
//
// Who (LOGIC 4.1 and 4.3): turning test mode on, the addresses and dry runs need `automations` in the cohort (or
// admin). Turning test mode off sends real email to real people: that is Go live, admin only, never grantable.
// The save goes through cohortSetup { op: 'testMode', id, patch, reason } (PROPOSED for G1, INTEGRATION-G18.md):
// admin-api.js `save` takes only the config fields, so these three need their own op.

import { COHORT_V2, G10_PATTERNS } from '../../../../shared/schemas/cohort-limits.js';
import { isKnownKey, isLocked } from '../../../../shared/settings.js';

export const TEST_FIELDS = Object.freeze(['testMode', 'testRecipients', 'dryRun']);
const AUTO_KEY = new RegExp(G10_PATTERNS.AUTO_KEY);
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// the same answer as jobs.js testModeOn(cohort, automation)
export function testModeOn(cohort, automation = null) {
  const tm = cohort?.testMode;
  if (tm === false) return false;
  if (tm && typeof tm === 'object') {
    if (automation && typeof tm[automation] === 'boolean') return tm[automation];
    if (typeof tm.all === 'boolean') return tm.all;
  }
  return true;
}
export const dryRunOn = (cohort, automation) => !!(automation && cohort?.dryRun && cohort.dryRun[automation] === true);

// What the tab shows: on for all, with any automations that differ listed
export function testState(cohort) {
  const on = testModeOn(cohort);
  const tm = cohort?.testMode;
  const exceptions = tm && typeof tm === 'object' ? Object.keys(tm).filter((k) => k !== 'all' && typeof tm[k] === 'boolean' && tm[k] !== on) : [];
  return {
    on,
    exceptions, // automations whose test mode differs from the cohort's (set by the server or an older screen)
    recipients: Array.isArray(cohort?.testRecipients) ? [...cohort.testRecipients] : [],
    dryRun: Object.keys(cohort?.dryRun || {}).filter((k) => cohort.dryRun[k] === true),
  };
}

// ---------- edits (each returns a new record) ----------

// on/off for every automation; per automation exceptions are dropped so one switch means one thing
export function setTestMode(cohort, on) {
  const next = clone(cohort);
  if (on) delete next.testMode; // absent = on (the default)
  else next.testMode = false;
  return next;
}

export function setRecipients(cohort, list) {
  const next = clone(cohort);
  if (!list.length) delete next.testRecipients;
  else next.testRecipients = [...list];
  return next;
}

export function setDryRun(cohort, key, on) {
  if (!AUTO_KEY.test(key) || !isKnownKey(key)) throw new Error(`Not an automation: ${key}`);
  const next = clone(cohort);
  const d = { ...(next.dryRun || {}) };
  if (on) d[key] = true;
  else delete d[key];
  if (Object.keys(d).length) next.dryRun = d;
  else delete next.dryRun;
  return next;
}

// ---------- the team addresses ----------

export function parseRecipients(text) {
  const parts = String(text ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const emails = [];
  const bad = [];
  for (const p of parts) {
    const e = p.toLowerCase();
    if (e.length > COHORT_V2.email.max || !EMAIL.test(e)) bad.push(p);
    else if (!emails.includes(e)) emails.push(e);
  }
  return { emails, bad };
}

// ---------- checks ----------

export function testProblems(cohort) {
  const out = [];
  const s = testState(cohort);
  const anyOn = s.on || s.exceptions.length > 0;
  if (anyOn && !s.recipients.length) out.push({ key: 'testRecipients', message: 'Test mode needs at least one team address, or the test emails go nowhere.' });
  if (s.recipients.length > COHORT_V2.maxTestRecipients) out.push({ key: 'testRecipients', message: `At most ${COHORT_V2.maxTestRecipients} team addresses.` });
  if (s.recipients.some((e) => typeof e !== 'string' || !EMAIL.test(e))) out.push({ key: 'testRecipients', message: 'One of the team addresses is not an email address.' });
  if (s.dryRun.length > COHORT_V2.maxDryRun) out.push({ key: 'dryRun', message: `At most ${COHORT_V2.maxDryRun} dry runs.` });
  return out;
}

// ---------- who may change it ----------

// actor as cohort-setup.data.js actorFor gives it: { admin, powers: [...] }
export function testAbilities(actor, cohort) {
  const closed = ['Closed', 'Archived'].includes(cohort?.status);
  const admin = actor?.admin === true;
  const auto = admin || (actor?.powers || []).includes('automations');
  return {
    edit: !closed && auto, // turn on, addresses, dry runs
    goLive: !closed && admin, // turn off
  };
}

// ---------- changes and the patch ----------

export function testChanges(before, after) {
  return TEST_FIELDS.filter((k) => !same(before?.[k], after?.[k])).map((key) => ({ key, before: clone(before?.[key]) ?? null, after: clone(after?.[key]) ?? null }));
}

// whole fields; null removes one (as T09's patchFor)
export function testPatch(before, after) {
  const p = {};
  for (const c of testChanges(before, after)) p[c.key] = after?.[c.key] === undefined ? null : clone(after[c.key]);
  return p;
}

// every automation key either record names in testMode (besides `all`)
const autoKeys = (...cs) => [...new Set(cs.flatMap((c) => (c?.testMode && typeof c.testMode === 'object' ? Object.keys(c.testMode).filter((k) => k !== 'all') : [])))];

// REVIEW-CODE-3 M2: test mode counts as on unless every part of it is off
export function testModeAnyOn(cohort) {
  return testModeOn(cohort) || autoKeys(cohort).some((k) => testModeOn(cohort, k));
}

// Go live: any automation (the `all` default or one named `auto.*` key) whose test mode is on before and off after.
// { all: true, 'auto.x': false } is Go live for auto.x (jobs.js sends it for real), so it is admin only (LOGIC 4.1).
export function goesLive(before, after) {
  return [null, ...autoKeys(before, after)].some((k) => testModeOn(before, k) && !testModeOn(after, k));
}

// Whether this actor may save this change at all: Go live is admin only and never grantable; the rest needs edit
export function testSaveAllowed(actor, before, after) {
  const can = testAbilities(actor, after ?? before);
  return goesLive(before, after) ? can.goLive : can.edit;
}

export function describeTest(list, after) {
  return list
    .map((c) => {
      if (c.key === 'testMode') return testModeOn(after) ? 'Test mode on' : 'Test mode off: real emails';
      if (c.key === 'testRecipients') return 'Team addresses';
      return 'Dry runs';
    })
    .join(', ');
}

// the plain warning before test mode goes off (LOGIC 3.3 rule 8, SPEC setup step 9)
export function offWarning(cohort, counts = null) {
  const name = cohort?.name || 'this cohort';
  const people = counts ? Object.values(counts).reduce((s, n) => s + (Number(n) || 0), 0) : 0;
  return {
    title: 'Turn test mode off?',
    lines: [
      `From the moment you save, every automation of ${name} that is not Off sends real emails, calendar invites and Slack invites to real people.`,
      people ? `${people} ${people === 1 ? 'person is' : 'people are'} in this cohort now.` : 'Anyone who applies or joins from then on gets them too.',
      'You can turn test mode back on at any time. Anything already sent cannot be taken back.',
    ],
    confirm: 'Turn off test mode',
  };
}

export const RECIPIENTS_HELP = 'While test mode is on, every email of this cohort goes only to these addresses, marked TEST.';
