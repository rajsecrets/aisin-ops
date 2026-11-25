// /account/requests (task T26): the spec the coordinator adds to data.ts (Member 'account/requests') and MemberPage.
// Astro only: no Python twin. The markup and its inline scripts are raw, written with set:html like the other
// account pages, so the CSP hashes stay stable. The page CSS goes after kit.css, auth.css and account.css.
import requestsCssRaw from './requests.css?raw';
import requestsMainRaw from './requests.main.html?raw';

const raw = (s: string): string => s.replace(/\r\n/g, '\n').replace(/\n$/, '');

export const requestsCss = raw(requestsCssRaw);

export function requestsSpec(): { title: string; description: string; main: string } {
  const main = raw(requestsMainRaw);
  if (/[\u2014\u2013]/.test(main)) throw new Error('account/requests: em or en dash found');
  return {
    title: 'Change your group or session · AI Safety India',
    description:
      'Join another group for one week, change your group for good, move to the next cohort, or for facilitators move a class and ask for a substitute.',
    main,
  };
}
