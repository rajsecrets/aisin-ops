// /account/confirm (task T14): the spec the coordinator adds to data.ts (Member 'account/confirm') and MemberPage.
// Astro only: no Python twin. The markup and its inline scripts are raw, written with set:html like the other
// account pages, so the CSP hashes stay stable. The page CSS goes after kit.css, auth.css and account.css.
import confirmCssRaw from './confirm.css?raw';
import confirmMainRaw from './confirm.main.html?raw';

const raw = (s: string): string => s.replace(/\r\n/g, '\n').replace(/\n$/, '');

export const confirmCss = raw(confirmCssRaw);

export function confirmSpec(): { title: string; description: string; main: string } {
  const main = raw(confirmMainRaw);
  if (new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`).test(main)) throw new Error('account/confirm: em or en dash found');
  return {
    title: 'Confirm your place · AI Safety India',
    description: 'Confirm your AI Safety India course place by marking your free hours, change them later, or decline your place.',
    main,
  };
}
