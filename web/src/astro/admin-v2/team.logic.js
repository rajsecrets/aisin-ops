// Settings > Team (admin v2, task T10): the pure part of the screen. No DOM, so node --test runs it
// (src/astro/admin-v2/team.logic.test.mjs) and the browser module (team.client.js) imports it.
//
// What the screen shows for one person in the cohort picked in the switcher: per power, Off, "<Cohort> only" or "All
// cohorts", plus one "and future cohorts" tick for the person (LOGIC 4.1: all cohorts covers the ones that exist now,
// future ones only when ticked). Presets only pre-tick switches (LOGIC 4.1). The server (firebase/functions/src/cohort/
// team.js setOperatorPowers) is the judge: this file only turns what the screen shows into the request it sends.

import { OPERATOR } from '../../../../shared/schemas/cohort-limits.js';

export const FUTURE = OPERATOR.allCohorts; // '*'
export const ALL = 'all';

// Plain words for each of the 19 powers (LOGIC 4.1; labels and lines as on roles slide 65)
export const POWER_INFO = {
  review: { label: 'Review applications', help: 'Read, score, second reads' },
  decide: { label: 'Decide places', help: 'Accept, waitlist, decline' },
  people: { label: 'Manage people', help: 'Invite, edit, remove' },
  groups: { label: 'Groups and times', help: 'Build groups, approve switches' },
  sessions: { label: 'Sessions and calendar', help: 'Move, add, skip, substitutes' },
  attendance: { label: 'Correct attendance', help: 'Change a mark, with a reason' },
  emails: { label: 'Send emails', help: 'To a group, track or cohort' },
  automations: { label: 'Run automations', help: 'Turn an automation on or off' },
  approve: { label: 'Approve Ask me first', help: 'Decide Needs you items, with the power of each item' },
  certificates: { label: 'Certificates', help: 'Issue, reissue, withdraw' },
  testimonials: { label: 'Publish testimonials', help: 'Put a testimonial on the site' },
  docs: { label: 'Docs templates', help: 'Edit the course doc templates' },
  settings: { label: 'Settings', help: 'Cohort settings, never connectors or billing' },
  export: { label: 'Data export', help: 'Download people and results' },
  feedback: { label: 'Feedback with names', help: 'Read answers with names' },
  reports: { label: 'Reports', help: 'Analytics and cohort comparisons' },
  growth: { label: 'Growth', help: 'Funnel, sources, campaign links' },
  inviteOperators: { label: 'Invite operators', help: 'Hand out powers they hold' },
  auditRead: { label: 'Audit log', help: 'Read the whole log of the cohort' },
  peopleView: { label: 'See people', help: "Open People and each person's timeline" },
  forms: { label: 'Forms', help: 'Edit and publish the application form' },
  inbox: { label: 'Inbox', help: 'Read and reply to the site forms' },
  analytics: { label: 'Analytics', help: 'Visitors, the apply funnel, site status' },
  orgs: { label: 'Organisations', help: 'Edit the directory, approve requests' },
};

export const POWER_GROUPS = [
  { id: 'applications', label: 'Applications', powers: ['review', 'decide'] },
  { id: 'people', label: 'People and sessions', powers: ['peopleView', 'people', 'groups', 'sessions', 'attendance'] },
  { id: 'emails', label: 'Emails', powers: ['emails', 'automations', 'approve'] },
  { id: 'end', label: 'Course end', powers: ['certificates', 'testimonials'] },
  { id: 'content', label: 'Content and data', powers: ['docs', 'settings', 'export'] },
  { id: 'insight', label: 'Feedback and growth', powers: ['feedback', 'reports', 'growth'] },
  { id: 'team', label: 'Team', powers: ['inviteOperators', 'auditRead'] },
  { id: 'site', label: 'Site', powers: ['forms', 'inbox', 'analytics', 'orgs'] },
];

// Presets (slide 65). 'cohort' = this cohort only, 'all' = all cohorts.
const COHORT_OPERATOR = ['review', 'decide', 'people', 'groups', 'sessions', 'attendance', 'emails', 'automations', 'approve', 'certificates', 'docs', 'feedback', 'reports'];
export const PRESETS = [
  { id: 'reviewer', label: 'Reviewer', help: 'Review applications only', choices: { review: 'cohort' } },
  { id: 'cohortOperator', label: 'Cohort operator', help: 'Runs one cohort, no settings', choices: Object.fromEntries(COHORT_OPERATOR.map((p) => [p, 'cohort'])) },
  { id: 'fullOperator', label: 'Full operator', help: 'Every power except admin ones', choices: Object.fromEntries(OPERATOR.powers.filter((p) => !OPERATOR.offByDefault.includes(p)).map((p) => [p, 'all'])) },
];

const openIds = (cohorts) => (cohorts || []).filter((c) => c.open).map((c) => c.id);
const has = (powers, scope, p) => (powers?.[scope] || []).includes(p);

// What the screen shows for one person in cohort `cohortId`: {choices: {power: off|cohort|all}, future, elsewhere}
// 'all' when the person holds it with '*', or in every open cohort (two or more). elsewhere: other cohorts holding it.
export function viewOf(powers, cohortId, cohorts) {
  const open = openIds(cohorts);
  const choices = {}, elsewhere = {};
  let future = false;
  for (const p of OPERATOR.powers) {
    const inFuture = has(powers, FUTURE, p);
    if (inFuture) future = true;
    const everyOpen = open.length > 1 && open.every((id) => has(powers, id, p));
    choices[p] = inFuture || everyOpen ? 'all' : has(powers, cohortId, p) ? 'cohort' : 'off';
    elsewhere[p] = Object.keys(powers || {}).filter((s) => s !== FUTURE && s !== cohortId && has(powers, s, p)).sort();
  }
  return { choices, future, elsewhere };
}

// The changes to send for one power going from `from` to `to` (see team.js: the server removes before it grants).
function stepsFor(p, from, to, cohortId, futureFrom, futureTo) {
  const allScope = futureTo ? FUTURE : ALL;
  if (from === to) {
    if (to !== 'all' || futureFrom === futureTo) return [];
    return futureTo ? [{ power: p, scope: FUTURE, on: true }] : [{ power: p, scope: FUTURE, on: false }, { power: p, scope: ALL, on: true }];
  }
  if (to === 'off') return [{ power: p, scope: from === 'all' ? ALL : cohortId, on: false }];
  if (to === 'cohort') return from === 'all' ? [{ power: p, scope: ALL, on: false }, { power: p, scope: cohortId, on: true }] : [{ power: p, scope: cohortId, on: true }];
  return [{ power: p, scope: allScope, on: true }];
}

// The request's changes, from what was loaded (`powers`) and what the screen now shows (`choices`, `future`).
export function changesFor(powers, choices, future, cohortId, cohorts) {
  const was = viewOf(powers, cohortId, cohorts);
  return OPERATOR.powers.flatMap((p) => stepsFor(p, was.choices[p], choices[p] || 'off', cohortId, was.future, future));
}

export function presetChoices(id) {
  const preset = PRESETS.find((x) => x.id === id);
  return Object.fromEntries(OPERATOR.powers.map((p) => [p, preset?.choices[p] || 'off']));
}

// The preset nearest to what is shown (fewest differences), and those differences.
export function nearestPreset(choices) {
  let best = null;
  for (const preset of PRESETS) {
    const want = presetChoices(preset.id);
    const diffs = OPERATOR.powers.filter((p) => (choices[p] || 'off') !== want[p]);
    if (!best || diffs.length < best.diffs.length) best = { id: preset.id, label: preset.label, diffs };
  }
  return best;
}

const scopeWords = (choice, cohortName) => (choice === 'all' ? 'on for all cohorts' : choice === 'cohort' ? `on for ${cohortName} only` : 'off');

// "Changed from Cohort operator: Docs templates on for all cohorts." ('' when it matches a preset or is far from all)
export function changedNote(choices, cohortName) {
  const n = nearestPreset(choices);
  if (!n || n.diffs.length === 0 || n.diffs.length > 3) return '';
  const parts = n.diffs.map((p) => `${POWER_INFO[p].label} ${scopeWords(choices[p], cohortName)}`);
  return `Changed from ${n.label}: ${parts.join(', ')}.`;
}

// Can the viewer turn this power on for this scope? An admin: yes. An operator: only with inviteOperators and the power
// in that scope ('all' and '*' need them in '*'), as the server checks (team.js checkPair).
export function canGrant(me, power, scope) {
  if (me?.admin) return true;
  const ps = me?.powers || {};
  const holds = (p, s) => has(ps, FUTURE, p) || (s !== FUTURE && s !== ALL && has(ps, s, p));
  if (scope === ALL || scope === FUTURE) return has(ps, FUTURE, 'inviteOperators') && has(ps, FUTURE, power);
  return holds('inviteOperators', scope) && holds(power, scope);
}

// Can the viewer turn it off? An admin: yes. An operator: only a grant they made (listOperators gives grants[..].mine).
export function canRemove(me, person, power, scope) {
  if (me?.admin) return true;
  const g = person?.grants?.[`${scope}~${power}`];
  return Boolean(g?.mine);
}

// One line for the "Changes are logged" box: "turned on Send emails for Cohort 2, turned off Data export"
export function describeResult(result, cohortName, cohorts) {
  const name = (s) => (s === FUTURE ? 'all cohorts and future ones' : cohorts?.find((c) => c.id === s)?.name || s);
  const words = (list, verb) => {
    const byPower = new Map();
    for (const { scope, power } of list || []) (byPower.get(power) || byPower.set(power, []).get(power)).push(scope);
    return [...byPower].map(([p, scopes]) => {
      const where = scopes.length > 1 && scopes.length === openIds(cohorts).length ? 'all cohorts' : scopes.map(name).join(', ');
      return `${verb} ${POWER_INFO[p]?.label || p} for ${where}`;
    });
  };
  const parts = [...words(result?.added, 'turned on'), ...words(result?.removed, 'turned off')];
  return parts.length ? parts.join(', ') : `no change for ${cohortName}`;
}

// Initials for the avatar circle ("Neha Kapoor" -> "NK"; an email -> its first two letters)
export function initials(name, email) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return String(email || '?').slice(0, 2).toUpperCase();
}

// How many powers the person has in this cohort (own scope plus '*'), for the list
export function countIn(powers, cohortId) {
  return new Set([...(powers?.[cohortId] || []), ...(powers?.[FUTURE] || [])]).size;
}
