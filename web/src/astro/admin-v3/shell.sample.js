// The Admin frame's sample source for design review (?mock=1, never on the live site), as the person in &as=.
// admin-v2/shell.mock.js gives every sample person the same sidebar badges (Today 4 and so on), whatever the person may do.
// A badge says "this many things wait for YOU", so it may count only what that person can act on:
//   owner, operator   as the sample (they hold the powers Today's needs are cut by)
//   reviewer          nothing: the reviewer holds one power (review, in Cohort 3), and Today shows nothing for it
//                     ("Nothing needs you today"), so the sidebar must not say 4 waiting
//   outsider          the frame shows no sidebar at all
// admin-v2 is shared with the old Admin and is not changed; this file wraps its source.
import { mockSource } from '../admin-v2/shell.mock.js';

/** the badges one sample person sees for one cohort, from the badges the shell sample gives everyone */
export function sampleBadges(as, cohortId, badges) {
  if (as === 'reviewer' || as === 'outsider') return {};
  return badges || {};
}

/** the shell's mock source with the badges cut to the person */
export function sampleSource(review, deps) {
  const src = mockSource(review, deps);
  return { ...src, badges: async (cohortId) => sampleBadges(review?.as, cohortId, await src.badges(cohortId)) };
}
