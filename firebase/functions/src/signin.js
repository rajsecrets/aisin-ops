// How strong and how recent a caller's sign-in is (app 0.1, security review F3). The same two tests as
// firestore.rules strongSignIn() and recentSignIn(); keep them in step.
//   strongSignIn(auth)        a second factor in this sign-in, a passkey, or Google sign-in while staff trust it as
//                             2-step (cohort/team.js TRUST_GOOGLE_SIGN_IN_AS_TWO_STEP). A password alone is never strong.
//   recentSignIn(auth, now?)  auth_time (when the person last signed in; a refreshed token keeps it) within the last
//                             12 hours. Owner-only changes (mail settings, app credentials) and staff changes need it.
import { defaultTwoStep } from './cohort/team.js';

export const RECENT_SIGN_IN_S = 12 * 3600;

export const strongSignIn = (auth) => defaultTwoStep(auth) === true;

export function recentSignIn(auth, nowMs = Date.now()) {
  const t = Number(auth?.token?.auth_time);
  if (!Number.isFinite(t) || t <= 0) return false;
  const now = nowMs / 1000;
  return now - t <= RECENT_SIGN_IN_S && t <= now + 300;
}
