// "Coming in a later release" (admin v2, task G18): the calm screen for the sections the sidebar lists but this
// release does not build yet (Docs and Growth), so no nav item leads nowhere. Pure string building, used by
// later.astro at build time (no browser script) and by later.test.mjs.
//
// WIREFRAME (calm pass, mockups/cohort-admin/apple-pass-2/DESIGN-LAWS.md law 15: one sentence and one action)
//   label 13 crimson: Coming in a later release
//   title (40 desktop, 32 phone): the section name
//   one plain line on what it will do (from the approved slides: Docs 104 to 121, Growth 98 to 103)
//   one filled button: Back to Today
//   one disclosure row "What it will hold": the three points, what to do until then, and a Settings row
//   PHONE: the same column, the button full width.

import { esc } from '../../static/esc.js';

export const LATER = Object.freeze({
  docs: Object.freeze({
    title: 'Docs',
    lead: 'Session docs, rebuilt inside the app: one live doc per group and session, easy to use on a phone.',
    points: ['One template for every group, filled in by itself before each session', 'Who wrote what, at a glance, and every change remembered', 'Bring a Google Doc in once, then edit it here'],
    meanwhile: 'Until then, groups keep the session docs they use today. Nothing here needs you now.',
  }),
  growth: Object.freeze({
    title: 'Growth',
    lead: 'Who brought whom, and where people come from, with names kept private.',
    points: ['Who referred whom, as counts the team can read', 'Where applicants first heard of the course', 'A short weekly growth email to the team'],
    meanwhile: 'Nothing here needs you now.',
  }),
});
export const LATER_KEYS = Object.freeze(Object.keys(LATER));

export const LINKS = Object.freeze({ today: '/admin-v2/today', settings: '/admin-v2/settings' });

const CHEV = '<svg class="cm-chev lt-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg>';

export function renderLater(section) {
  const s = LATER[section];
  if (!s) throw new TypeError(`renderLater: section must be one of ${LATER_KEYS.join(', ')}`);
  const point = (p) => `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt lt-pt">${esc(p)}</span></span></span></li>`;
  return `<div class="cm-pg lt-pg">
    <p class="cm-label lt-kicker">Coming in a later release</p>
    <h1 id="lt-h">${esc(s.title)}</h1>
    <p class="cm-lead">${esc(s.lead)}</p>
    <div class="cm-acts"><a class="cm-btn fill" href="${LINKS.today}">Back to Today</a></div>
    <details class="cm-sec lt-more">
      <summary class="cm-group"><span class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">What it will hold</span><span class="cm-ts">${esc(s.meanwhile)}</span></span>${CHEV}</span></span></summary>
      <ul class="cm-group lt-pts">${s.points.map(point).join('')}<li><a class="cm-row" href="${LINKS.settings}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Settings</span></span>${CHEV}</span></a></li></ul>
    </details>
  </div>`;
}
