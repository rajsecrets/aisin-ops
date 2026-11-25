#!/usr/bin/env node
// Builds firebase/next-owner-rules/firestore.rules from the live firebase/firestore.rules with the owner change applied,
// so the two never drift: every other rule is byte for byte the live one. Run it after any change to the live rules:
//   node firebase/next-owner-rules/make-rules.mjs
// test/owner.rules.test.mjs fails when the committed file is not what this gives.
//
// The change (docs/migration/plan-hardening.md section 1):
//   owners() (the hardcoded email) is gone. isOwner() is a staff/{uid} document with role 'owner' whose email is the
//   caller's verified email. No browser can write role 'owner' (staffShapeOk and inviteShapeOk only allow admin and
//   reviewer), and no browser can change or delete a document whose role is 'owner' (notOwnerDoc), the owner included.
//   remindersAdmin() becomes isAdmin(), which now covers the owner.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIVE = fileURLToPath(new URL('../firestore.rules', import.meta.url));
const NEXT = fileURLToPath(new URL('./firestore.rules', import.meta.url));

const EDITS = [
  ['header', `// One exception, the owner: the email(s) in owners() are admin as soon as they sign in with a verified email,
// so the first admin needs no script or key. Change the list here and in firebase/firebase-team.js (OWNERS), then deploy.`,
  `// The owner: staff/{uid} with role 'owner', written ONLY by firebase/scripts/set-owner.mjs (Admin SDK), for a verified
// email. isOwner() needs that document AND the same verified email on the token, so a uid alone is never enough. No browser
// can write role 'owner' or change or delete an owner document, the owner included. The real root is the project's IAM.
// [next-owner-rules] Built from firebase/firestore.rules by firebase/next-owner-rules/make-rules.mjs; see its README.`],
  ['owners', `    function owners()     { return ['adityaraj.ceo@gmail.com', 'mail@aisafetyindia.org']; }
    function isOwner()    { return verified() && myEmail() in owners(); }`,
  `    function staffRole()  { return exists(docPath('staff', request.auth.uid)) ? get(docPath('staff', request.auth.uid)).data.get('role', '') : ''; }
    function isOwner()    { return verified() && staffRole() == 'owner'
                              && get(docPath('staff', request.auth.uid)).data.get('email', '') == myEmail() && myEmail().size() > 3; }`],
  ['ownerSafe', `    // [red team P08] The owner's own staff document (its email in owners()) is changed or removed only by an owner.
    // owners() stay admin through isOwner() anyway; this keeps their Team entry from being demoted or hidden by another admin.
    function ownerSafe(d) { return !(d.get('email', '') in owners()) || (isOwner() && strongSignIn() && recentSignIn()); }`,
  `    // [red team P08, owner from staff] A document whose role is 'owner' is never written, changed or deleted from a
    // browser, by an admin or by the owner: only set-owner.mjs (Admin SDK) touches it. staffShapeOk already refuses the role.
    function notOwnerDoc(d) { return d.get('role', '') != 'owner'; }`],
  ['create', `                          && ownerSafe(request.resource.data)`, `                          && notOwnerDoc(request.resource.data)`],
  ['update', `        && ownerSafe(resource.data)`, `        && notOwnerDoc(resource.data)`],
  ['delete', `      allow delete: if isAdmin() && recentSignIn() && !isMe(uid) && ownerSafe(resource.data);`, `      allow delete: if isAdmin() && recentSignIn() && !isMe(uid) && notOwnerDoc(resource.data);`],
  ['reminders', `    // [app 0.1] the same as isAdmin(), so the strong sign-in rule has no side door (staff role 'admin' is in isAdmin())
    function remindersAdmin() { return isAdmin(); }`, `    function remindersAdmin() { return isAdmin(); }   // [owner from staff] isAdmin() covers staff admins and the owner`],
];

export function nextRules(live) {
  let s = live.replace(/\r\n/g, '\n');
  for (const [name, from, to] of EDITS) {
    const n = s.split(from).length - 1;
    if (n !== 1) throw new Error(`make-rules: the "${name}" part of firebase/firestore.rules is not there exactly once (${n}); update EDITS`);
    s = s.replace(from, () => to);
  }
  if (/owners\(\)|ownerSafe|adityaraj/.test(s)) throw new Error('make-rules: a reference to the hardcoded owner is left');
  return s;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(NEXT, nextRules(readFileSync(LIVE, 'utf8')));
  console.log('firebase/next-owner-rules/firestore.rules written from firebase/firestore.rules');
}
export { LIVE, NEXT };
