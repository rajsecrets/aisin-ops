// /account/facilitator (task T28): the spec the coordinator adds to data.ts (Member 'account/facilitator') and
// MemberPage. Astro only: no Python twin. The markup and its inline scripts are raw, written with set:html like the
// other account pages, so the CSP hashes stay stable. The page CSS goes after kit.css, auth.css and account.css.
import facilitatorCssRaw from './cohort-facilitator.css?raw';
import facilitatorMainRaw from './cohort-facilitator.main.html?raw';

const raw = (s: string): string => s.replace(/\r\n/g, '\n').replace(/\n$/, '');

export const facilitatorCss = raw(facilitatorCssRaw);

export function facilitatorSpec(): { title: string; description: string; main: string } {
  const main = raw(facilitatorMainRaw);
  if (new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`).test(main)) throw new Error('account/facilitator: em or en dash found');
  return {
    title: 'Your groups · AI Safety India',
    description:
      'Your facilitator page: your groups and next classes, the one tap check-in, who came from the feedback forms, and the weekly feedback summary, without names.',
    main,
  };
}
