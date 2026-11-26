// The /join page (Copy invite link, owner yes 25 Nov 2026): one line saying who invited you and to what, Sign in, then
// Join. Every state is a title, one plain line and at most one main button, in the Admin look (a guest page of the
// Admin frame: no sidebar, no team check). Pure string building: every value goes through esc().
//
// v = { state, info?: {inviter, org, role, maskedEmail, expiresAt}, me?: {email}, message?, zone?, signInHref, adminHref, busy? }
// state: loading | ok (signed out) | ready (signed in) | joined | already | expired | used | cancelled | gone |
//        wrong-email | unverified | many | network

import { dayOf } from './team.invitelink.js';

export const STATES = Object.freeze(['loading', 'ok', 'ready', 'joined', 'already', 'expired', 'used', 'cancelled', 'gone', 'wrong-email', 'unverified', 'many', 'network']);
const ROLE = { admin: 'an admin', reviewer: 'a reviewer' };
const ASK = 'Ask the person who invited you for a new one.';

// the dead ends: a title and one line
export const DEAD = Object.freeze({
  expired: ['This link has expired', `Invite links work for 7 days. ${ASK}`],
  used: ['This link has been used', `An invite link works once. ${ASK}`],
  cancelled: ['This invite was cancelled', ASK],
  gone: ['This link does not work', `It may have been replaced by a newer link. ${ASK}`],
  many: ['Too many tries', 'Wait an hour and try again.'],
  network: ['Could not reach the server', 'Check your connection, then open the link again.'],
  unverified: ['Verify your email first', 'Open the email we sent when you made your account, then open this link again.'],
});

/** "Kavya Rao invited you to the AI Safety India Admin" (the one line). */
export const inviteLine = (info = {}) => `${info.inviter || 'Someone on the team'} invited you to the ${info.org || 'AI Safety India'} Admin`;

/** "As a reviewer, with p***@example.org. The link works once, until Wed 2 Dec." */
export const inviteSub = (info = {}, zone) => {
  const until = dayOf(info.expiresAt, zone);
  return `As ${ROLE[info.role] || 'a team member'}, with ${info.maskedEmail || 'the invited email'}. The link works once${until ? `, until ${until}` : ''}.`;
};

export function joinHtml(v, esc) {
  const e = (s) => esc(String(s ?? ''));
  const title = (t) => `<h1 id="jn-h" tabindex="-1">${e(t)}</h1>`;
  const line = (t) => `<p>${e(t)}</p>`;
  const main = (label, attrs) => `<button type="button" class="suite-btn is-main jn-btn" ${attrs}${v.busy ? ' aria-busy="true" aria-disabled="true"' : ''}>${e(v.busy ? 'Joining' : label)}</button>`;
  const link = (label, href, cls = 'suite-btn is-main jn-btn') => `<a class="${cls}" href="${e(href)}">${e(label)}</a>`;
  const quiet = (label, act) => `<button type="button" class="jn-quiet" data-act="${e(act)}">${e(label)}</button>`;
  const card = (inner) => `<div class="suite-empty jn-card" data-state="${e(v.state)}">${inner}</div>`;
  const zone = v.zone;

  switch (v.state) {
    case 'loading':
      return card(`<h1 id="jn-h" tabindex="-1" class="vh">Joining the team</h1><p role="status">Checking the link</p>`);
    case 'ok':
      return card(`<span class="jn-mark" aria-hidden="true"></span>${title(inviteLine(v.info))}${line(inviteSub(v.info, zone))}${link('Sign in', v.signInHref)}<p class="jn-small">No account yet? You can make one on the sign in page, with that email.</p>`);
    case 'ready':
      return card(`<span class="jn-mark" aria-hidden="true"></span>${title(inviteLine(v.info))}${line(inviteSub(v.info, zone))}${main(`Join as ${ROLE[v.info?.role] || 'a team member'}`, 'data-act="join"')}<p class="jn-small">Signed in as ${e(v.me?.email || 'you')}. ${quiet('Use another email', 'switch')}</p>`);
    case 'joined':
      return card(`${title('You are on the team')}${line(`You joined as ${ROLE[v.info?.role] || 'a team member'}. Your access starts now.`)}${link('Open the Admin', v.adminHref)}`);
    case 'already':
      return card(`${title('You are on the team already')}${line('This link is for someone new. Your own access is unchanged.')}${link('Open the Admin', v.adminHref)}`);
    case 'wrong-email':
      return card(`${title('This invite is for another email')}${line(v.message || `This invite is for ${v.info?.maskedEmail || 'another email'}. Sign in with that email, or ask for a new invite.`)}${main('Sign in with that email', 'data-act="switch"')}<p class="jn-small">Signed in as ${e(v.me?.email || 'you')}.</p>`);
    default: {
      const [t, l] = DEAD[v.state] || DEAD.gone;
      return card(`${title(t)}${line(l)}`);
    }
  }
}
