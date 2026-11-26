// Who counts as an admin, ONE rule for the callers (src/reminders.js isAdminCaller, from the sign in token) and for a
// person read back from their user record (src/invite-link.js, the inviter and the link's maker still admins; R5-7).
// The same rule as firestore.rules isAdmin(): a verified email, then the admin custom claim, the owner, or
// staff/{uid}.role 'admin'. The owner: an email in OWNERS while OWNER_FROM_STAFF is false (owners() in firestore.rules);
// with it true, a staff document with role 'owner' whose email is the person's verified email (isOwner() in
// firebase/next-owner-rules/firestore.rules). The strong sign in check is the caller's own (isAdminCaller), not here.
//
//   person   { verified, email, admin, staff: async () => staff data or null }  (staff is read only when needed)
//   options  { fromStaff, isOwnerEmail }
const lower = (s) => String(s ?? '').trim().toLowerCase();

export async function adminOf(person, { fromStaff = false, isOwnerEmail = () => false } = {}) {
  if (!person || person.verified !== true) return false;
  if (person.admin === true) return true;
  const email = lower(person.email);
  if (!fromStaff && email && isOwnerEmail(email)) return true;
  const s = typeof person.staff === 'function' ? await person.staff() : null;
  if (!s) return false;
  if (s.role === 'admin') return true;
  return fromStaff === true && s.role === 'owner' && !!email && lower(s.email) === email;
}
