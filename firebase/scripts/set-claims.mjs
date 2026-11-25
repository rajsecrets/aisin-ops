#!/usr/bin/env node
// Grant or revoke the admin or reviewer role for a person, by email.
//
//   node set-claims.mjs grant  admin    someone@example.org
//   node set-claims.mjs grant  reviewer someone@example.org
//   node set-claims.mjs revoke reviewer someone@example.org
//   node set-claims.mjs show            someone@example.org
//   node set-claims.mjs list                                  (everyone with a role)
//
// The person must already have an account (signed up on the site once).
// After a grant they sign out and in again. After a revoke their sessions are ended at once
// (refresh tokens revoked); an ID token already issued can still work for up to an hour.
// Other custom claims on the account are kept. Every change is written to auditLog.

import { FieldValue } from 'firebase-admin/firestore';
import { init, fail, parseArgs } from './_admin.mjs';

const ROLES = ['admin', 'reviewer'];
const { pos } = parseArgs(process.argv.slice(2));
const [cmd, a, b] = pos;

if (!['grant', 'revoke', 'show', 'list'].includes(cmd)) {
  fail('Usage: node set-claims.mjs grant|revoke <admin|reviewer> <email>\n' +
       '       node set-claims.mjs show <email>\n' +
       '       node set-claims.mjs list');
}

const { auth, db, projectId } = init();

if (cmd === 'list') {
  let pageToken;
  let n = 0;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const u of page.users) {
      const c = u.customClaims || {};
      const roles = ROLES.filter((r) => c[r] === true);
      if (roles.length) { console.log(`${u.email || u.uid}\t${roles.join(', ')}`); n++; }
    }
    pageToken = page.pageToken;
  } while (pageToken);
  console.log(`${n} account(s) with a role in ${projectId}.`);
  process.exit(0);
}

const email = (cmd === 'show' ? a : b || '').trim().toLowerCase();
if (!email.includes('@')) fail('Give the email address the person signs in with.');

let user;
try {
  user = await auth.getUserByEmail(email);
} catch {
  fail(`No account for ${email} in ${projectId}. Ask them to sign up on the site first.`);
}

if (cmd === 'show') {
  console.log(email, JSON.stringify(user.customClaims || {}));
  process.exit(0);
}

const role = a;
if (!ROLES.includes(role)) fail(`Role must be one of: ${ROLES.join(', ')}`);
if (!user.emailVerified) {
  console.warn(`Warning: ${email} has not verified their email address yet.`);
}

const claims = { ...(user.customClaims || {}) };
if (cmd === 'grant') claims[role] = true; else delete claims[role];

await auth.setCustomUserClaims(user.uid, claims);
if (cmd === 'revoke') await auth.revokeRefreshTokens(user.uid);

await db.collection('auditLog').add({
  actor: 'script:set-claims',
  action: 'claims',
  note: `${cmd} ${role} for uid ${user.uid}`,
  at: FieldValue.serverTimestamp(),
});

console.log(`${cmd === 'grant' ? 'Granted' : 'Revoked'} ${role} for ${email}. Claims now: ${JSON.stringify(claims)}`);
console.log(cmd === 'grant' ? 'They need to sign out and back in.' : 'Their sessions have been ended.');
