// Operator powers (2.11, task T10): grant and revoke an operator's powers, per power and per cohort.
//
// Design: mockups/cohort-admin/LOGIC.md 4.1 (the 19 powers), 4.2 (has, open, twoStep), 4.3 "Grant or remove an
// operator power", clash X1 (an operator with inviteOperators grants only powers they hold, only in cohorts they
// cover, never to themselves), and the roles slides 65 and 66 ("Never more than you have", "Removing ends access at
// once", "Every action logged").
//
// Where the grant lives: staff/{uid} {role 'operator', email, name?, addedBy, at, powers: {<cohortId or '*'>: [power]}}
// (shared/schemas/cohort.js operatorDoc). The rules read it (opPowers in firestore.rules) and never let a browser write
// it, so this module is the only writer. Scopes:
//   '<cohortId>'  that cohort
//   'all'         (request only) every cohort that exists now: stored as one entry per cohort (LOGIC 4.1: "all cohorts
//                 covers cohorts that exist at grant time"). For an operator, the cohorts they cover with both powers.
//   '*'           all cohorts AND future ones ("and future cohorts" ticked). Stored as '*'.
// Who granted what: powerGrants/{uid}~{scope}~{power} {uid, scope, power, grantedBy, grantedByRole, grantedAt}, server
// only (no rule opens it: the catch-all denies), so an operator removes only the grants they made (LOGIC 4.1).
//
// The three handlers take a callable's req.auth and req.data and return plain data, or throw TeamError (code is an
// HttpsError code; the wrapper in INTEGRATION-T10.md turns it into one):
//   listOperators(auth, {})                         who is on the team and what the caller may change
//   setOperatorPowers(auth, {uid | email, changes: [{power, scope, on}], reason?})
//   removeOperator(auth, {uid, reason?})            every grant the caller may remove, then sign-ins cut
// The result of a change is computed as a set: final = (held - revoked) + granted. Only pairs that really change are
// checked and written, so sending the same request twice changes nothing the second time and logs nothing (idempotent).
// One request is all or nothing: one refused pair refuses the whole request, with every problem listed.

import { OPERATOR, V2_PATTERNS } from '../../shared/schemas/cohort-limits.js';
import { operatorDoc, powersIn } from '../../shared/schemas/cohort.js';

export const ALL = 'all';
export const FUTURE = OPERATOR.allCohorts; // '*'
export const GRANTS = 'powerGrants';
// events/{id}.cohortId must be an id: a change to the '*' scope is logged under this name
export const ALL_COHORTS_EVENT = 'allCohorts';
export const MAX_CHANGES = 200;
// LOGIC X4 and open item O3: "Passkey or Google 2-step required now". A Google sign-in cannot prove 2-step from the
// token; the org enforces 2-step on the Google account. Kept true until the owner decides (O3, REVIEW-CODE L3); set
// false to require a Firebase second factor or a passkey. Every module checks 2-step through defaultTwoStep below
// (decisions, waitlist, notplaced, import through livePowers), so one switch changes them all.
export const TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP = true;

const UID_RE = new RegExp(V2_PATTERNS.UID);
const ID_RE = new RegExp(V2_PATTERNS.ID);
const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
const POWERS = new Set(OPERATOR.powers);
const lower = (s) => String(s ?? '').trim().toLowerCase();

export class TeamError extends Error {
  constructor(code, reason, message, problems = []) {
    super(message);
    this.code = code; // an HttpsError code
    this.reason = reason; // a stable key for the screen
    this.problems = problems;
  }
}

// Plain words for every refusal (the screen shows them as they are)
export const MESSAGES = {
  signIn: 'Sign in first.',
  unverified: 'Verify your email first.',
  notTeam: 'Only an admin, or an operator with Invite operators, can change powers.',
  twoStep: 'Turn on 2-step sign-in first. No 2-step, no team screens.',
  self: 'You can not change your own powers. Someone else on the team must do it.',
  unknownPower: 'That power does not exist.',
  badScope: 'Pick a cohort, or all cohorts.',
  noCohort: 'That cohort does not exist.',
  accessEnded: "This cohort's team access has ended.",
  notHeld: 'You can only grant powers you hold, in cohorts you cover.',
  notYours: 'You can only remove grants you made. Ask an admin.',
  noAccount: 'Nobody has an account with that email yet. Ask them to make one, then add them.',
  unverifiedTarget: 'Their email is not verified yet. Ask them to verify it first.',
  otherRole: 'This person is already on the team as an admin or reviewer.',
  tooManyScopes: 'That is more cohorts than one person can hold.',
  badRequest: 'Something in the request is not right.',
  notOperator: 'This person is not an operator.',
};

const fail = (code, reason, problems) => new TeamError(code, reason, MESSAGES[reason] || MESSAGES.badRequest, problems);

// ---------- small pure helpers (exported for the tests) ----------

// an ISO string counts only with its zone (Z or an offset), as everywhere else in the cohort modules
const millis = (v) =>
  v == null
    ? null
    : typeof v === 'number'
      ? v
      : v instanceof Date
        ? v.getTime()
        : typeof v.toMillis === 'function'
          ? v.toMillis()
          : typeof v === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(v) && Number.isFinite(Date.parse(v))
            ? Date.parse(v)
            : null;

// LOGIC 4.2 open(c): now before the cohort's accessEndsAt (no accessEndsAt yet: open)
export const cohortOpen = (cohort, now) => {
  const end = millis(cohort?.accessEndsAt);
  return end == null || now < end;
};

// LOGIC 4.2 twoStep(p): a second factor in this sign-in, a passkey, or (see above) a Google sign-in
export function defaultTwoStep(auth) {
  const f = auth?.token?.firebase || {};
  if (f.sign_in_second_factor) return true;
  if (auth?.token?.passkey === true) return true;
  return TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP && f.sign_in_provider === 'google.com';
}

// LOGIC 4.2 has(p, power, c) for the modules that check powers themselves (decisions, waitlist, notplaced, import):
// the operator's powers in this cohort (with '*'), or none at all without 2-step in this sign-in or once the cohort's
// accessEndsAt has passed. One helper, so every module asks the same question (G19, H6).
export function livePowers({ staff, auth, cohort, cohortId, now, twoStep = defaultTwoStep }) {
  if (staff?.role !== OPERATOR.role) return [];
  if (twoStep(auth) !== true || !cohortOpen(cohort, now)) return [];
  return powersIn(staff, cohortId);
}

const pairKey = (scope, power) => `${scope}~${power}`;
const grantId = (uid, scope, power) => `${uid}~${scope === FUTURE ? ALL : scope}~${power}`;

// {scope: [power]} as a Set of "scope~power"
export function pairsOf(powers) {
  const out = new Set();
  for (const [scope, list] of Object.entries(powers || {})) for (const p of list || []) out.add(pairKey(scope, p));
  return out;
}

// a Set of "scope~power" back to {scope: [power]}, scopes and powers in a fixed order (the order of OPERATOR.powers)
export function powersFrom(pairs) {
  const map = {};
  for (const k of pairs) {
    const i = k.lastIndexOf('~');
    const scope = k.slice(0, i), power = k.slice(i + 1);
    (map[scope] ||= []).push(power);
  }
  const order = (p) => OPERATOR.powers.indexOf(p);
  return Object.fromEntries(
    Object.keys(map)
      .sort((a, b) => (a === FUTURE ? -1 : b === FUTURE ? 1 : a < b ? -1 : a > b ? 1 : 0))
      .map((s) => [s, map[s].sort((a, b) => order(a) - order(b))]),
  );
}

// Does this operator (staff doc) hold `power` for `scope`? '*' needs the '*' entry; a cohort needs it there or in '*',
// and the cohort still open (LOGIC 4.2 has()).
export function operatorHolds(staff, power, scope, cohorts, now) {
  if (staff?.role !== OPERATOR.role) return false;
  if (scope === FUTURE) return (staff.powers?.[FUTURE] || []).includes(power);
  const c = cohorts.get(scope);
  return Boolean(c) && cohortOpen(c, now) && powersIn(staff, scope).includes(power);
}

// The request, checked for shape only. Returns {target: {uid} | {email}, changes: [{power, scope, on}], reason}.
export function parseRequest(data, { needChanges = true } = {}) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  let target;
  if (typeof d.uid === 'string' && UID_RE.test(d.uid)) target = { uid: d.uid };
  else if (typeof d.email === 'string' && EMAIL_RE.test(d.email.trim()) && d.email.trim().length <= 254) target = { email: lower(d.email) };
  else throw fail('invalid-argument', 'badRequest');
  const reason = d.reason == null ? '' : String(d.reason).replace(/\s+/g, ' ').trim().slice(0, 1000);
  if (!needChanges) return { target, changes: [], reason };
  if (!Array.isArray(d.changes) || d.changes.length === 0 || d.changes.length > MAX_CHANGES) throw fail('invalid-argument', 'badRequest');
  const problems = [];
  const changes = d.changes.map((c, i) => {
    const power = c?.power, scope = c?.scope, on = c?.on;
    if (!POWERS.has(power)) problems.push({ i, reason: 'unknownPower' });
    else if (!(scope === ALL || scope === FUTURE || (typeof scope === 'string' && ID_RE.test(scope)))) problems.push({ i, reason: 'badScope' });
    else if (typeof on !== 'boolean') problems.push({ i, reason: 'badRequest' });
    return { power, scope, on };
  });
  if (problems.length) throw fail('invalid-argument', problems[0].reason, problems);
  return { target, changes, reason };
}

// The cohorts 'all' stands for: every open cohort for an admin; for an operator, the open cohorts where they hold both
// inviteOperators and the power (they can never grant past what they cover).
function allScopes(power, ctx) {
  const ids = [...ctx.cohorts.keys()].filter((id) => cohortOpen(ctx.cohorts.get(id), ctx.now)).sort();
  if (ctx.actor.admin) return ids;
  return ids.filter((id) => operatorHolds(ctx.actorStaff, 'inviteOperators', id, ctx.cohorts, ctx.now) && operatorHolds(ctx.actorStaff, power, id, ctx.cohorts, ctx.now));
}

// The final set of pairs. Revokes first, then grants, so "revoke all, grant cohort-3" keeps cohort-3.
// A revoke of 'all' removes the power everywhere the person holds it ('*' and every cohort).
export function planChanges(held, changes, ctx) {
  const before = pairsOf(held);
  const after = new Set(before);
  for (const c of changes.filter((x) => !x.on)) {
    if (c.scope === ALL) for (const k of before) { if (k.endsWith(`~${c.power}`)) after.delete(k); }
    else after.delete(pairKey(c.scope, c.power));
  }
  for (const c of changes.filter((x) => x.on)) {
    const scopes = c.scope === ALL ? allScopes(c.power, ctx) : [c.scope];
    for (const s of scopes) after.add(pairKey(s, c.power));
  }
  const added = [...after].filter((k) => !before.has(k));
  const removed = [...before].filter((k) => !after.has(k));
  return { before, after, added, removed };
}

const split = (k) => {
  const i = k.lastIndexOf('~');
  return { scope: k.slice(0, i), power: k.slice(i + 1) };
};

// LOGIC 4.3 "Grant or remove an operator power": isAdmin(p, c), or has(p, inviteOperators, c) and the inviter holds
// that power in c and is not the grantee. Removing: only grants the operator made. Returns a problem or null.
export function checkPair({ scope, power }, adding, ctx) {
  const { actor, actorStaff, targetUid, cohorts, now, grants } = ctx;
  if (targetUid === actor.uid) return 'self';
  if (!POWERS.has(power)) return 'unknownPower';
  if (scope !== FUTURE) {
    const c = cohorts.get(scope);
    if (!c) return adding ? 'noCohort' : actor.admin ? null : 'notHeld'; // a grant for a cohort that is gone: admins clear it
    if (adding && !cohortOpen(c, now)) return 'accessEnded';
  }
  if (actor.admin) return null;
  if (!actor.twoStep) return 'twoStep';
  if (!operatorHolds(actorStaff, 'inviteOperators', scope, cohorts, now)) return 'notHeld';
  if (adding) return operatorHolds(actorStaff, power, scope, cohorts, now) ? null : 'notHeld';
  return grants.get(pairKey(scope, power))?.grantedBy === actor.uid ? null : 'notYours';
}

// ---------- the module, with its outside world passed in ----------
// deps: { db (Admin SDK Firestore), auth (Admin SDK Auth: getUser, getUserByEmail, getUsers, revokeRefreshTokens),
//         writeEvent (T02: writeEvent(tx, {type, actor, object, before, after, reason, cohortId})),
//         isAdmin (async (auth) => bool, src/reminders.js isAdminCaller), twoStep?, now? (() => ms), logger? }
export function makeTeam(deps) {
  const { db, auth, isAdmin } = deps;
  // events.js needs the db (G19, H7)
  const writeEvent = (tx, input) => deps.writeEvent(tx, input, { db });
  const twoStep = deps.twoStep || defaultTwoStep;
  const now = deps.now || (() => Date.now());
  const logger = deps.logger || console;

  async function actorOf(authCtx) {
    if (!authCtx?.uid) throw fail('unauthenticated', 'signIn');
    if (authCtx.token?.email_verified !== true) throw fail('permission-denied', 'unverified');
    return { uid: authCtx.uid, admin: (await isAdmin(authCtx)) === true, twoStep: twoStep(authCtx) === true };
  }

  // an operator may use the team screen only with inviteOperators somewhere, and 2-step
  function mayUseScreen(actor, actorStaff, cohorts, t) {
    if (actor.admin) return true;
    if (actorStaff?.role !== OPERATOR.role) return false;
    const scopes = [FUTURE, ...cohorts.keys()];
    return scopes.some((s) => operatorHolds(actorStaff, 'inviteOperators', s, cohorts, t));
  }

  async function loadCohorts() {
    const snap = await db.collection('cohorts').get();
    return new Map(snap.docs.map((d) => [d.id, d.data() || {}]));
  }

  async function resolveTarget(target) {
    let user;
    try {
      user = target.uid ? await auth.getUser(target.uid) : await auth.getUserByEmail(target.email);
    } catch (e) {
      if (e?.code === 'auth/user-not-found') throw fail('not-found', 'noAccount');
      throw e;
    }
    if (!user) throw fail('not-found', 'noAccount');
    return user;
  }

  // The shared core of setOperatorPowers and removeOperator.
  // removeAll: every pair the person holds; the ones the caller may not remove (an operator, someone else's grant) are
  // kept instead of refusing the whole request.
  async function change(authCtx, { target, changes, reason }, { removeAll = false } = {}) {
    const actor = await actorOf(authCtx);
    const t = now();
    const cohorts = await loadCohorts();
    const user = await resolveTarget(target);
    const targetUid = user.uid;
    if (targetUid === actor.uid) throw fail('permission-denied', 'self');

    const result = await db.runTransaction(async (tx) => {
      // reads first (Firestore transactions read before they write)
      const actorStaff = actor.admin ? null : (await tx.get(db.doc(`staff/${actor.uid}`))).data() || null;
      if (!mayUseScreen(actor, actorStaff, cohorts, t)) throw fail('permission-denied', 'notTeam');
      if (!actor.admin && !actor.twoStep) throw fail('permission-denied', 'twoStep');
      const staffSnap = await tx.get(db.doc(`staff/${targetUid}`));
      const staff = staffSnap.exists ? staffSnap.data() : null;
      if (staff && staff.role !== OPERATOR.role) throw fail('failed-precondition', 'otherRole');
      if (removeAll && !staff) throw fail('not-found', 'notOperator');
      const held = staff?.powers || {};

      const list = removeAll ? [...pairsOf(held)].map((k) => ({ ...split(k), on: false })) : changes;
      const ctx = { actor, actorStaff, targetUid, cohorts, now: t, grants: new Map() };
      const plan = planChanges(held, list, ctx);
      // who made each grant that would go (an operator removes only their own)
      for (const k of plan.removed) {
        const { scope, power } = split(k);
        const g = await tx.get(db.doc(`${GRANTS}/${grantId(targetUid, scope, power)}`));
        if (g.exists) ctx.grants.set(k, g.data());
      }

      const problems = [];
      for (const k of plan.added) {
        const why = checkPair(split(k), true, ctx);
        if (why) problems.push({ ...split(k), on: true, reason: why });
      }
      for (const k of plan.removed) {
        const why = checkPair(split(k), false, ctx);
        if (!why) continue;
        if (removeAll && why === 'notYours') { plan.after.add(k); continue; } // keep what someone else granted
        problems.push({ ...split(k), on: false, reason: why });
      }
      if (problems.length) {
        const first = problems[0].reason;
        throw fail(['noCohort'].includes(first) ? 'not-found' : 'permission-denied', first, problems);
      }
      const added = plan.added;
      const removed = plan.removed.filter((k) => !plan.after.has(k));
      if (!added.length && !removed.length) return { uid: targetUid, powers: held, added: [], removed: [], events: 0, created: false, deleted: false };

      if (!user.emailVerified && added.length) throw fail('failed-precondition', 'unverifiedTarget');
      const powers = powersFrom(plan.after);
      if (Object.keys(powers).length > OPERATOR.maxScopes) throw fail('failed-precondition', 'tooManyScopes');

      // writes
      const ref = db.doc(`staff/${targetUid}`);
      const at = new Date(t);
      const deleted = Object.keys(powers).length === 0;
      if (deleted) tx.delete(ref);
      else {
        const name = String(staff?.name || user.displayName || '').trim().slice(0, 100);
        const doc = staff
          ? { ...staff, powers, updatedBy: actor.uid, updatedAt: at }
          : { role: OPERATOR.role, email: lower(user.email), ...(name ? { name } : {}), addedBy: actor.uid, at, powers };
        const ok = operatorDoc.safeParse(doc);
        if (!ok.success) throw fail('invalid-argument', 'badRequest');
        tx.set(ref, doc);
      }
      const role = actor.admin ? 'admin' : 'operator';
      for (const k of added) {
        const { scope, power } = split(k);
        tx.set(db.doc(`${GRANTS}/${grantId(targetUid, scope, power)}`), { uid: targetUid, scope, power, grantedBy: actor.uid, grantedByRole: role, grantedAt: at });
      }
      for (const k of removed) {
        const { scope, power } = split(k);
        tx.delete(db.doc(`${GRANTS}/${grantId(targetUid, scope, power)}`));
      }

      // one event per scope that changed (I28: every state change, in the same transaction)
      const scopes = [...new Set([...added, ...removed].map((k) => split(k).scope))].sort();
      const eventActor = { uid: actor.uid, role, ...(actor.admin ? {} : { power: 'inviteOperators' }) };
      for (const scope of scopes) {
        await writeEvent(tx, {
          type: deleted ? 'operator.removed' : staff ? 'operator.powersChanged' : 'operator.added',
          cohortId: scope === FUTURE ? ALL_COHORTS_EVENT : scope,
          actor: eventActor,
          object: `staff/${targetUid}`,
          before: { scope, powers: held[scope] || [] },
          after: { scope, powers: powers[scope] || [] },
          reason: reason || undefined,
        });
      }
      return {
        uid: targetUid,
        powers,
        added: added.map(split),
        removed: removed.map(split),
        events: scopes.length,
        created: !staff,
        deleted,
      };
    });

    // LOGIC 4.3: takes effect at once. The rules read staff/{uid} on every request already; this also ends sign-ins.
    if (result.removed.length) {
      try {
        await auth.revokeRefreshTokens(targetUid);
        result.tokensRevoked = true;
      } catch (e) {
        logger.warn('operator tokens not revoked', e?.message);
        result.tokensRevoked = false;
      }
    }
    return { ...result, at: t };
  }

  return {
    async setOperatorPowers(authCtx, data) {
      return change(authCtx, parseRequest(data));
    },

    async removeOperator(authCtx, data) {
      const req = parseRequest(data, { needChanges: false });
      if (!req.target.uid) throw fail('invalid-argument', 'badRequest');
      return change(authCtx, req, { removeAll: true });
    },

    // Who is on the team, as the caller may see it. An admin sees every operator and every scope; an operator with
    // inviteOperators sees the scopes they cover (all of them when they hold it for '*'), never themselves.
    async listOperators(authCtx) {
      const actor = await actorOf(authCtx);
      const t = now();
      const cohorts = await loadCohorts();
      const meSnap = actor.admin ? null : await db.doc(`staff/${actor.uid}`).get();
      const actorStaff = meSnap?.exists ? meSnap.data() : null;
      if (!mayUseScreen(actor, actorStaff, cohorts, t)) throw fail('permission-denied', 'notTeam');
      if (!actor.admin && !actor.twoStep) throw fail('permission-denied', 'twoStep');

      const seeAll = actor.admin || operatorHolds(actorStaff, 'inviteOperators', FUTURE, cohorts, t);
      const visible = (scope) => seeAll || (scope !== FUTURE && operatorHolds(actorStaff, 'inviteOperators', scope, cohorts, t));

      const snap = await db.collection('staff').where('role', '==', OPERATOR.role).get();
      const rows = [];
      for (const d of snap.docs) {
        if (d.id === actor.uid) continue;
        const s = d.data() || {};
        const powers = Object.fromEntries(Object.entries(s.powers || {}).filter(([scope]) => visible(scope)));
        if (!seeAll && !Object.keys(powers).length) continue;
        rows.push({ uid: d.id, email: s.email || '', name: s.name || '', addedBy: s.addedBy || '', at: millis(s.at), powers, grants: {} });
      }
      // who made each grant (chunks of 30, the Firestore 'in' limit)
      for (let i = 0; i < rows.length; i += 30) {
        const chunk = rows.slice(i, i + 30);
        const g = await db.collection(GRANTS).where('uid', 'in', chunk.map((r) => r.uid)).get();
        for (const doc of g.docs) {
          const x = doc.data();
          const row = chunk.find((r) => r.uid === x.uid);
          if (row && visible(x.scope)) row.grants[pairKey(x.scope, x.power)] = { grantedBy: x.grantedBy, mine: x.grantedBy === actor.uid, at: millis(x.grantedAt) };
        }
      }
      // last active and 2-step, from Auth (chunks of 100, the getUsers limit)
      if (typeof auth.getUsers === 'function') {
        for (let i = 0; i < rows.length; i += 100) {
          const chunk = rows.slice(i, i + 100);
          try {
            const got = await auth.getUsers(chunk.map((r) => ({ uid: r.uid })));
            for (const u of got.users || []) {
              const row = chunk.find((r) => r.uid === u.uid);
              if (!row) continue;
              const last = u.metadata?.lastRefreshTime || u.metadata?.lastSignInTime;
              row.lastActiveAt = last ? new Date(last).getTime() : null;
              row.twoStep = (u.multiFactor?.enrolledFactors || []).length > 0 ? 'secondFactor' : 'none';
              if (!row.name && u.displayName) row.name = String(u.displayName).slice(0, 100);
            }
          } catch (e) {
            logger.warn('operator sign-in details not read', e?.message);
          }
        }
      }
      rows.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
      return {
        me: { uid: actor.uid, admin: actor.admin, powers: actor.admin ? null : actorStaff?.powers || {} },
        cohorts: [...cohorts].map(([id, c]) => ({ id, name: String(c.name || id), accessEndsAt: millis(c.accessEndsAt), open: cohortOpen(c, t) })).sort((a, b) => (a.id < b.id ? -1 : 1)),
        operators: rows,
        at: t,
      };
    },
  };
}
