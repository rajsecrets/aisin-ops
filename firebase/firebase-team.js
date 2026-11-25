// AI Safety India admin v4: the team (staff and invites) and reviewer assignment.
//
// Reuses the app, auth and db that firebase-auth.js initialises, and the same SDK version from gstatic.
// firestore.rules is the source of truth; the shapes below follow its TEAM block and assignOk:
//   staff/{uid}      {role: 'admin' | 'reviewer', canShortlist, email, name, addedBy, at, updatedBy?, updatedAt?}
//   invites/{email}  {role, canShortlist, invitedBy, at}   (email lowercased, admin-only write)
//   applications/{id}.assignedTo  up to 2 distinct uids, written with lastAuditId in the same batch as
//                                 auditLog {actor, action:'assign', appId, to, at}
// Roles come from custom claims (scripts/set-claims.mjs) OR the staff document, and need a verified email.
// An admin cannot change or remove their own staff document (the rules refuse it); removing the last admin is
// also refused here. Team changes are logged to auditLog as action 'team'.

import { auth, db, SDK } from './firebase-auth.js';

const [A, F] = await Promise.all([import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`)]);
const { getIdTokenResult } = A;
const { collection, doc, getDoc, getDocs, writeBatch, serverTimestamp } = F;

export const BATCH_APPS = 10;      // rules allow 20 document lookups per batch: 10 audit entries + the staff doc
export const MAX_ASSIGNEES = 2;
const ROLES = ['admin', 'reviewer'];
// The owner(s): admin on any verified sign-in, no script or key needed. Keep in step with owners() in firestore.rules.
const OWNERS = ['adityaraj.ceo@gmail.com', 'mail@aisafetyindia.org'];
// The owner from staff documents (Phase 7, item 1). false (today): OWNERS above. true: staff/{uid} with role 'owner'
// (written only by firebase/scripts/set-owner.mjs) whose email is the signed-in verified email, as isOwner() in
// firebase/next-owner-rules/firestore.rules. Flip together with those rules and functions/src/config.js OWNER_FROM_STAFF,
// in the order firebase/next-owner-rules/README.md gives.
export const OWNER_FROM_STAFF = false;

const err = code => { const e = new Error(code); e.code = code; return e; };
const me = () => { const u = auth.currentUser; if (!u) throw err('auth/no-current-user'); return u; };
const lower = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^@ /,;]+@[^@ /,;]+[.][^@ /,;]+$/.test(e) && e.length <= 254;
const team = (b, uid, note) => b.set(doc(collection(db, 'auditLog')),
  { actor: uid, action: 'team', note: String(note).slice(0, 500), at: serverTimestamp() });

// ---------- who am I ----------
// { role: 'admin' | 'reviewer' | null, canShortlist, source: 'claims' | 'staff' | null, verified }.
// Claims win over the staff document. An unverified email has no role, as in the rules.
export async function myRole({ refresh = false } = {}) {
  const u = auth.currentUser;
  if (!u) return { role: null, canShortlist: false, source: null, verified: false };
  const c = (await getIdTokenResult(u, refresh)).claims || {};
  const verified = c.email_verified === true;
  if (!verified) return { role: null, canShortlist: false, source: null, verified };
  let s = null;
  try { const d = await getDoc(doc(db, 'staff', u.uid)); s = d.exists() ? d.data() : null; }
  catch (e) { console.warn('[TEAM] staff', e?.code); }
  const owner = OWNER_FROM_STAFF ? s?.role === 'owner' && lower(s.email) === lower(u.email) && lower(u.email) !== ''
    : OWNERS.includes(String(u.email || '').toLowerCase());
  if (owner) return { role: 'admin', canShortlist: true, source: 'owner', verified };
  if (c.admin === true || s?.role === 'admin') {
    return { role: 'admin', canShortlist: true, source: c.admin === true ? 'claims' : 'staff', verified };
  }
  if (c.reviewer === true || s?.role === 'reviewer') {
    return { role: 'reviewer', canShortlist: c.canShortlist === true || s?.canShortlist === true,
             source: c.reviewer === true ? 'claims' : 'staff', verified };
  }
  return { role: null, canShortlist: false, source: null, verified };
}

// The one access check every admin page uses (admin.html through firebase-admin-db.js, admin-certificates.html,
// admin-orgs.html, admin-settings.html), so a page can never say "no access" to someone the rules let in:
// { uid, name, email, verified, role, canShortlist, source }, or null when nobody is signed in.
// verified is the token's email_verified, as the rules read it; when the account says verified but the token is
// older than that, the token is fetched again once.
export async function whoAmI({ refresh = false } = {}) {
  // a page that asks right after loading must not read "nobody" while the saved sign-in is still being restored
  if (typeof auth.authStateReady === 'function') await auth.authStateReady();
  const u = auth.currentUser;
  if (!u) return null;
  let r = await myRole({ refresh });
  if (!r.verified && !refresh && u.emailVerified === true) r = await myRole({ refresh: true });
  return { uid: u.uid, name: u.displayName || '', email: u.email || '', verified: r.verified === true, role: r.role,
           canShortlist: r.canShortlist === true, source: r.source };
}

// ---------- joining ----------
// Call after sign-in. If an invite exists for my verified email and I have no staff document yet, creates
// staff/{my uid} exactly as the invite says and deletes the invite in the same batch (an invite works once).
// Resolves to the role claimed, or null when there is nothing to claim.
export async function claimInvite() {
  const u = me();
  await u.reload();
  const t = await getIdTokenResult(u, true);          // the rules read email_verified from the token
  if (t.claims.email_verified !== true) return null;
  const email = lower(u.email);
  if (!email) return null;
  const invRef = doc(db, 'invites', email), staffRef = doc(db, 'staff', u.uid);
  let inv;
  try { inv = await getDoc(invRef); } catch (e) { if (e?.code === 'permission-denied') return null; throw e; }
  if (!inv.exists()) return null;
  if ((await getDoc(staffRef)).exists()) return null;  // already on the team: an admin changes the role instead
  const i = inv.data();
  const b = writeBatch(db);
  const d = { role: i.role, canShortlist: i.canShortlist === true, email, addedBy: i.invitedBy, at: serverTimestamp() };
  if (u.displayName) d.name = u.displayName.slice(0, 100);
  else if (typeof i.name === 'string' && i.name) d.name = i.name.slice(0, 100);   // 2.1.1: else the name on the invite
  b.set(staffRef, d);
  b.delete(invRef);
  await b.commit();
  return i.role;
}

// ---------- admin: the team list ----------
// { members: [{uid, role, canShortlist, email, name, addedBy, at}], invites: [{email, role, canShortlist, invitedBy, at}] }
// Claim-only staff (set with set-claims.mjs and no staff document) do not appear; `node set-claims.mjs list` shows them.
export async function listTeam() {
  const [s, i] = await Promise.all([getDocs(collection(db, 'staff')), getDocs(collection(db, 'invites'))]);
  const ts = { serverTimestamps: 'estimate' };
  return {
    members: s.docs.map(d => ({ uid: d.id, ...d.data(ts) })).sort((a, b) => (a.email || '').localeCompare(b.email || '')),
    invites: i.docs.map(d => ({ email: d.id, ...d.data(ts) })).sort((a, b) => a.email.localeCompare(b.email)),
  };
}

export async function invite(email, { role = 'reviewer', canShortlist = false, name = '' } = {}) {
  const u = me(), e = lower(email);
  if (!okEmail(e)) throw err('team/invalid-email');
  if (!ROLES.includes(role)) throw err('team/invalid-role');
  if (e === lower(u.email)) throw err('team/self');
  const b = writeBatch(db);
  const nm = String(name || '').trim().slice(0, 100);   // 2.1.1: the name the admin typed, shown until they sign in
  b.set(doc(db, 'invites', e), { role, canShortlist: canShortlist === true, ...(nm ? { name: nm } : {}), invitedBy: u.uid, at: serverTimestamp() });
  team(b, u.uid, `invite ${e} as ${role}${canShortlist ? ' +shortlist' : ''}`);
  await b.commit();
}

export async function revokeInvite(email) {
  const u = me(), e = lower(email);
  const b = writeBatch(db);
  b.delete(doc(db, 'invites', e));
  team(b, u.uid, `revoke invite ${e}`);
  await b.commit();
}

// Counts staff-document admins, used to refuse removing or demoting the last one. With OWNER_FROM_STAFF an owner
// document counts as an admin too.
async function adminCount() {
  const s = await getDocs(collection(db, 'staff'));
  return s.docs.filter(d => d.data().role === 'admin' || (OWNER_FROM_STAFF && d.data().role === 'owner')).length;
}
// An owner document is never changed from the browser (the rules refuse it too): only set-owner.mjs changes it.
async function member(uid) {
  const d = await getDoc(doc(db, 'staff', uid));
  if (!d.exists()) throw err('team/not-a-member');
  if (OWNER_FROM_STAFF && d.data().role === 'owner') throw err('team/owner');
  return d.data();
}
async function patchMember(uid, patch, note) {
  const u = me();
  if (uid === u.uid) throw err('team/self');          // the rules refuse it too
  const b = writeBatch(db);
  b.update(doc(db, 'staff', uid), { ...patch, updatedBy: u.uid, updatedAt: serverTimestamp() });
  team(b, u.uid, note);
  await b.commit();
}

export async function setRole(uid, role) {
  if (!ROLES.includes(role)) throw err('team/invalid-role');
  const m = await member(uid);
  if (m.role === role) return;
  if (m.role === 'admin' && (await adminCount()) <= 1) throw err('team/last-admin');
  await patchMember(uid, { role }, `role ${uid} ${m.role} > ${role}`);
}

export async function setCanShortlist(uid, value) {
  await member(uid);
  await patchMember(uid, { canShortlist: value === true }, `canShortlist ${uid} ${value === true}`);
}

export async function removeMember(uid) {
  const u = me();
  if (uid === u.uid) throw err('team/self');
  const m = await member(uid);
  if (m.role === 'admin' && (await adminCount()) <= 1) throw err('team/last-admin');
  const b = writeBatch(db);
  b.delete(doc(db, 'staff', uid));
  team(b, u.uid, `remove ${uid} (${m.role})`);
  await b.commit();
}

// ---------- assigning reviewers ----------
// plan: [{ id, to: [uid, uid?] }]. Per application: auditLog/new {action:'assign', to} + update(assignedTo, lastAuditId),
// in batches of 10. A refused batch is retried one by one so the rest still land.
// Resolves to { ok: [ids], failed: [{ id, code }] }. onProgress(done, total) after each batch.
async function writeAssignments(plan, onProgress) {
  const u = me(), ok = [], failed = [], total = plan.length;
  const commit = async chunk => {
    const b = writeBatch(db);
    for (const p of chunk) {
      const logRef = doc(collection(db, 'auditLog'));
      b.set(logRef, { actor: u.uid, action: 'assign', appId: p.id, to: p.to, at: serverTimestamp() });
      b.update(doc(db, 'applications', p.id), { assignedTo: p.to, lastAuditId: logRef.id });
    }
    await b.commit();
  };
  for (let i = 0; i < plan.length; i += BATCH_APPS) {
    const chunk = plan.slice(i, i + BATCH_APPS);
    try { await commit(chunk); ok.push(...chunk.map(p => p.id)); }
    catch (e) {
      if (chunk.length === 1) failed.push({ id: chunk[0].id, code: e?.code || 'unknown' });
      else for (const p of chunk) { try { await commit([p]); ok.push(p.id); } catch (e2) { failed.push({ id: p.id, code: e2?.code || 'unknown' }); } }
      console.warn('[TEAM] assign', e?.code, e?.message);
    }
    if (onProgress) onProgress(Math.min(total, i + chunk.length), total);
  }
  return { ok, failed };
}

const cleanUids = uids => [...new Set((uids || []).filter(x => typeof x === 'string' && x))];

// Every application in appIds gets exactly these reviewers (0 to 2 uids; [] unassigns).
export function assign(appIds, uids, onProgress) {
  const to = cleanUids(uids);
  if (to.length > MAX_ASSIGNEES) throw err('team/too-many-assignees');
  return writeAssignments([...new Set(appIds)].map(id => ({ id, to })), onProgress);
}

// Spreads appIds across uids round robin, perApp reviewers each (1 or 2), so everyone gets an even share.
// With uids [a, b, c] and perApp 2: app1 [a,b], app2 [c,a], app3 [b,c] ...
export function spreadEvenly(appIds, uids, { perApp = 1, onProgress } = {}) {
  const pool = cleanUids(uids);
  const n = Math.min(Math.max(1, perApp | 0), MAX_ASSIGNEES);
  if (pool.length < n) throw err('team/not-enough-reviewers');
  let k = 0;
  const plan = [...new Set(appIds)].map(id => {
    const to = [];
    for (let j = 0; j < n; j++) to.push(pool[(k + j) % pool.length]);
    k = (k + n) % pool.length;
    return { id, to };
  });
  return writeAssignments(plan, onProgress);
}

// Pure helper for the page preview: how many applications each uid would get.
export function previewSpread(count, uids, perApp = 1) {
  const pool = cleanUids(uids), n = Math.min(Math.max(1, perApp | 0), MAX_ASSIGNEES), out = Object.fromEntries(pool.map(x => [x, 0]));
  if (pool.length < n) return out;
  let k = 0;
  for (let i = 0; i < count; i++) { for (let j = 0; j < n; j++) out[pool[(k + j) % pool.length]]++; k = (k + n) % pool.length; }
  return out;
}

export default { myRole, whoAmI, claimInvite, listTeam, invite, revokeInvite, setRole, setCanShortlist, removeMember, assign, spreadEvenly, previewSpread };
