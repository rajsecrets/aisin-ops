// Steps of a cohort or a hackathon: the defaults plus a team's changes. Pure, no clock, no network. The sidebar marks, the
// Next tag and the Steps page all read resolveSteps(), so they follow the team's list. Plan: docs/build/ADMIN-V3-STEPS-PLAN.md.
//
//   resolveSteps(kind, overrides?)     the list the team sees. kind is 'cohort' or 'hackathon'.
//   removalImpact(kind, ids, overrides?)   what removing steps would switch Off and which later steps need them
//   diffFromDefault(kind, overrides?)  the changes from the default list, in plain words ("3 changes")
//   gateStatus(steps, doneIds, signedIds?) each gate of a hackathon: met, or the steps still missing. A gate warns, it never blocks
//   cleanOverrides(kind, overrides)    the same overrides with anything unusable dropped (what the server stores)
//
// overrides (only the team's changes, never a copy of the defaults, so a better default reaches everyone who did not change it):
//   { edit: { [id]: { title, who, when, tool, mode } }, hide: [id], add: [{ id: 'u1', top, title, who, when, tool }], order: [id] }
// An unknown id, a wrong shape or a mode the automation does not allow is skipped, never thrown: a stored list must never
// stop the page from opening. Locked automations stay Automatic whatever is asked.

import { MODES, SPECS, isAllowed } from '../settings.js';
import { DEFAULT_STEPS, HACKATHON_ROLES } from './defaults.js';

export const CUSTOM_ID = /^u\d{1,4}$/;
export const WHO_COHORT = Object.freeze(['Admin', 'Operator', 'Facilitator', 'Participant', 'By itself']);
export const TOOLS = Object.freeze(['Docs', 'Forms', 'Email', 'Slides', 'Luma']);
export const MAX_CUSTOM = 100;
export const MAX_TITLE = 120;
export const MAX_WHEN = 120;

const plain = (v, max) => {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t && t.length <= max ? t : null;
};
const whoList = (kind) => (kind === 'hackathon' ? HACKATHON_ROLES : WHO_COHORT);
const toolList = (v) => (Array.isArray(v) ? [...new Set(v.filter((t) => TOOLS.includes(t)))] : null);

/** The modes a step may take: a mode that at least one of its automation keys allows. A step with no key has none.
 *  A mode is applied only to the keys that allow it, so a locked key stays Automatic whatever the step is set to. */
export const allowedModes = (step) => (step.auto.length ? MODES.filter((m) => step.auto.some((k) => isAllowed(k, m))) : []);
const keysFor = (step, mode) => step.auto.filter((k) => isAllowed(k, mode));
/** The mode a step starts in: the default of its first automation key. */
export const defaultMode = (step) => (step.auto.length ? SPECS[step.auto[0]].default : null);

const defs = (kind) => {
  const d = DEFAULT_STEPS[kind];
  if (!d) throw new TypeError(`steps: unknown kind "${kind}"`);
  return d;
};
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

/** Drop anything unusable. Returns { overrides, dropped } where dropped is the number of skipped items. */
export function cleanOverrides(kind, raw) {
  const d = defs(kind);
  const ids = new Set(d.steps.map((s) => s.id));
  const tops = new Set(d.tops.map((t) => t.id));
  const out = { edit: {}, hide: [], add: [], order: [] };
  let dropped = 0;
  const o = isObj(raw) ? raw : {};
  const stepOf = (id) => d.steps.find((s) => s.id === id);

  const custom = [];
  for (const a of Array.isArray(o.add) ? o.add : []) {
    const title = isObj(a) ? plain(a.title, MAX_TITLE) : null;
    if (!title || !CUSTOM_ID.test(a.id) || !tops.has(a.top) || custom.some((c) => c.id === a.id) || custom.length >= MAX_CUSTOM) { dropped++; continue; }
    const who = whoList(kind).includes(a.who) ? a.who : whoList(kind)[0];
    custom.push({ id: a.id, top: a.top, title, who, when: plain(a.when, MAX_WHEN) || 'Any time', tool: toolList(a.tool) || [] });
  }
  out.add = custom;
  const known = (id) => ids.has(id) || custom.some((c) => c.id === id);

  for (const [id, patch] of Object.entries(isObj(o.edit) ? o.edit : {})) {
    if (!known(id) || !isObj(patch)) { dropped++; continue; }
    const p = {};
    const title = plain(patch.title, MAX_TITLE); if (title) p.title = title; else if ('title' in patch) dropped++;
    if ('who' in patch) { if (whoList(kind).includes(patch.who)) p.who = patch.who; else dropped++; }
    const when = plain(patch.when, MAX_WHEN); if (when) p.when = when; else if ('when' in patch) dropped++;
    if ('tool' in patch) { const t = toolList(patch.tool); if (t) p.tool = t; else dropped++; }
    if ('mode' in patch) {
      const s = stepOf(id);
      if (s && s.auto.length && allowedModes(s).includes(patch.mode)) p.mode = patch.mode; else dropped++;
    }
    if (Object.keys(p).length) out.edit[id] = p;
  }
  for (const id of Array.isArray(o.hide) ? o.hide : []) {
    if (ids.has(id) && !out.hide.includes(id)) out.hide.push(id); else dropped++;
  }
  for (const id of Array.isArray(o.order) ? o.order : []) {
    if (known(id) && !out.order.includes(id)) out.order.push(id); else dropped++;
  }
  return { overrides: out, dropped };
}

/** The list the team sees. */
export function resolveSteps(kind, overrides) {
  const d = defs(kind);
  const { overrides: o } = cleanOverrides(kind, overrides);
  const hidden = new Set(o.hide);
  const base = [
    ...d.steps.map((s) => ({ ...s, custom: false })),
    ...o.add.map((a) => ({ id: a.id, top: a.top, title: a.title, who: a.who, when: a.when, tool: a.tool, needs: [], auto: [], page: null, custom: true, ...(kind === 'hackathon' ? { module: 'core', gate: false } : {}) })),
  ];
  const withEdits = base
    .filter((s) => !hidden.has(s.id))
    .map((s) => {
      const p = o.edit[s.id] || {};
      const step = { ...s, title: p.title ?? s.title, who: p.who ?? s.who, when: p.when ?? s.when, tool: p.tool ?? s.tool, edited: Object.keys(p).length > 0 };
      step.does = step.auto.length > 0;
      step.allowedModes = allowedModes(step);
      step.mode = step.does ? p.mode ?? defaultMode(step) : null;
      return step;
    });
  const tops = d.tops.map((t) => {
    const mine = withEdits.filter((s) => s.top === t.id);
    const rank = new Map(o.order.map((id, i) => [id, i]));
    const listed = mine.filter((s) => rank.has(s.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    const rest = mine.filter((s) => !rank.has(s.id));
    const steps = [...listed, ...rest];
    return { id: t.id, name: t.name, steps, count: steps.length };
  });
  // the automations the team changed: key to mode. Removing a step turns its keys Off where a key allows it.
  const modes = {};
  const off = [];
  const stuck = [];
  for (const s of withEdits) if (s.does && o.edit[s.id]?.mode) for (const k of keysFor(s, o.edit[s.id].mode)) modes[k] = o.edit[s.id].mode;
  for (const id of o.hide) {
    const s = d.steps.find((x) => x.id === id);
    for (const k of s ? s.auto : []) {
      const other = withEdits.some((v) => v.auto.includes(k));
      if (other) continue;
      if (isAllowed(k, 'Off')) { modes[k] = 'Off'; if (!off.includes(k)) off.push(k); } else if (!stuck.includes(k)) stuck.push(k);
    }
  }
  return { kind, tops, steps: tops.flatMap((t) => t.steps), modes, off, stuck, overrides: o };
}

/** What removing these default steps would do. Custom steps can always be removed: nothing needs them. */
export function removalImpact(kind, ids, overrides) {
  const d = defs(kind);
  const cur = resolveSteps(kind, overrides);
  const gone = new Set(ids);
  const targets = d.steps.filter((s) => gone.has(s.id));
  const turnOff = [];
  const stuck = [];
  for (const s of targets) {
    for (const k of s.auto) {
      if (cur.steps.some((v) => !gone.has(v.id) && v.auto.includes(k))) continue;
      if (isAllowed(k, 'Off')) { if (!turnOff.includes(k)) turnOff.push(k); } else if (!stuck.includes(k)) stuck.push(k);
    }
  }
  const needed = [];
  for (const v of cur.steps) {
    if (gone.has(v.id)) continue;
    for (const n of v.needs) if (gone.has(n)) needed.push({ step: v.id, title: v.title, needs: n });
  }
  return { steps: targets.map((s) => s.id), turnOff, stuck, needed };
}

/** The changes from the default list, as plain rows: { what: 'Mode' | 'Changed' | 'Added' | 'Removed', text }. */
export function diffFromDefault(kind, overrides) {
  const d = defs(kind);
  const { overrides: o } = cleanOverrides(kind, overrides);
  const rows = [];
  const title = (id) => d.steps.find((s) => s.id === id)?.title ?? id;
  for (const [id, p] of Object.entries(o.edit)) {
    const s = d.steps.find((x) => x.id === id);
    if (p.mode) rows.push({ what: 'Mode', text: `${title(id)} is ${p.mode}` });
    if (p.title || p.who || p.when || p.tool) rows.push({ what: 'Changed', text: s ? title(id) : p.title || id });
  }
  for (const a of o.add) rows.push({ what: 'Added', text: a.title });
  for (const id of o.hide) rows.push({ what: 'Removed', text: title(id) });
  return rows;
}

/** Each gate of a hackathon: met when signed off or every step it needs is done. Never blocks, it only says what is missing. */
export function gateStatus(steps, doneIds = [], signedIds = []) {
  const done = new Set(doneIds);
  const signed = new Set(signedIds);
  return steps
    .filter((s) => s.gate)
    .map((g) => {
      const missing = g.needs.filter((n) => steps.some((s) => s.id === n) && !done.has(n));
      return { id: g.id, title: g.title, met: signed.has(g.id) || missing.length === 0, signed: signed.has(g.id), missing };
    });
}
