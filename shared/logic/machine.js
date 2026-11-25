// The state machine core for the cohort system (LOGIC.md section 2). Pure: no Firestore, no clock, no imports beyond
// this folder. Every lifecycle file beside this one calls defineTable() with its states, its transitions and its named
// guards, and gets back one frozen table:
//
//   { name, states, transitions: [{ from, to, event, who, guard }], guards }
//
// from    a state, or null for "(none)": the record does not exist yet
// to      a state
// event   the trigger, one word per row of LOGIC 2 (several rows may share a pair with different events or actors)
// who     the actors allowed, any one of them is enough:
//           'system'          the server (a timer or another event)
//           'self'            the person the record is about (applicant, offer holder, participant, holder)
//           'facilitator'     a facilitator of the object (lead, co or substitute of the instance; the requester)
//           'admin'           an admin of the cohort
//           'team:a+b'        an admin, or an operator holding every listed power (LOGIC 4.1)
// guard   the name of a pure function in guards, given the plain context object; absent means no guard
//
// The context is a plain object: { actor, now, event?, ...facts }. actor is
//   { system?, self?, facilitator?, admin?, powers?: [] }. Times are milliseconds since the epoch (UTC).
// Any pair of states not listed is refused (LOGIC 2, first paragraph). A missing actor refuses everything.

const TEAM = 'team:';

// The transitions in a definition may name several from or to states, or 'any' (every state but the target). They
// are expanded here, so the frozen table holds one row per (from, to, event, who) and nothing else.
export function defineTable({ name, states, transitions, guards = {} }) {
  if (!name || !Array.isArray(states) || !states.length) throw new Error('defineTable: name and states are required');
  const known = new Set(states);
  if (known.size !== states.length) throw new Error(`${name}: duplicate state`);
  const rows = [];
  for (const t of transitions) {
    const tos = [].concat(t.to);
    for (const to of tos) {
      if (!known.has(to)) throw new Error(`${name}: unknown target state ${to}`);
      const froms = t.from === 'any' ? states.filter((s) => s !== to && !(t.except || []).includes(s)) : [].concat(t.from);
      for (const from of froms) {
        if (from !== null && !known.has(from)) throw new Error(`${name}: unknown source state ${from}`);
        if (!t.event) throw new Error(`${name}: ${from} to ${to} has no event`);
        if (!Array.isArray(t.who) || !t.who.length) throw new Error(`${name}: ${from} to ${to} has no who`);
        if (t.guard && typeof guards[t.guard] !== 'function') throw new Error(`${name}: unknown guard ${t.guard}`);
        const row = { from, to, event: t.event, who: Object.freeze([...t.who]) };
        if (t.guard) row.guard = t.guard;
        if (t.inferred) row.inferred = true;
        rows.push(Object.freeze(row));
      }
    }
  }
  return Object.freeze({
    name,
    states: Object.freeze([...states]),
    transitions: Object.freeze(rows),
    guards: Object.freeze({ ...guards }),
  });
}

// True when the actor in the context is one of the who tokens.
export function actorMatches(who, actor) {
  if (!actor || typeof actor !== 'object') return false;
  const powers = new Set(Array.isArray(actor.powers) ? actor.powers : []);
  return who.some((token) => {
    if (token === 'system') return actor.system === true;
    if (token === 'self') return actor.self === true;
    if (token === 'facilitator') return actor.facilitator === true;
    if (token === 'admin') return actor.admin === true;
    if (token.startsWith(TEAM)) {
      if (actor.admin === true) return true;
      return token
        .slice(TEAM.length)
        .split('+')
        .every((p) => powers.has(p));
    }
    return false;
  });
}

// The first transition that lets this move happen, with a reason when none does.
// Reasons: 'not-allowed' (no such pair in the table), 'wrong-event', 'not-permitted' (actor), 'guard:<name>'.
export function check(table, from, to, ctx = {}) {
  const rows = table.transitions.filter((t) => t.from === (from ?? null) && t.to === to);
  if (!rows.length) return { ok: false, reason: 'not-allowed' };
  const byEvent = ctx.event ? rows.filter((t) => t.event === ctx.event) : rows;
  if (!byEvent.length) return { ok: false, reason: 'wrong-event' };
  let reason = 'not-permitted';
  for (const t of byEvent) {
    if (!actorMatches(t.who, ctx.actor)) continue;
    if (t.guard && !safeGuard(table.guards[t.guard], ctx)) {
      reason = `guard:${t.guard}`;
      continue;
    }
    return { ok: true, transition: t };
  }
  return { ok: false, reason };
}

export function canMove(table, from, to, ctx = {}) {
  return check(table, from, to, ctx).ok;
}

// Every state the record may move to from here, for this context, in table order and without repeats.
export function nextStates(table, from, ctx = {}) {
  const out = [];
  for (const t of table.transitions) {
    if (t.from !== (from ?? null) || out.includes(t.to)) continue;
    if (canMove(table, from, t.to, ctx)) out.push(t.to);
  }
  return out;
}

// A guard that throws refuses (fail closed): a missing fact never lets a move through.
function safeGuard(fn, ctx) {
  try {
    return fn(ctx) === true;
  } catch {
    return false;
  }
}

// Small helpers the guard files share. A time that is not a finite number fails every comparison.
const num = (x) => typeof x === 'number' && Number.isFinite(x);
export const before = (a, b) => num(a) && num(b) && a < b;
export const atOrAfter = (a, b) => num(a) && num(b) && a >= b;
export const hasReason = (ctx) => typeof ctx.reason === 'string' && ctx.reason.trim().length > 0;
