// The member pages (Phase 5, part 2): sign in, sign up, apply and the four account pages, wrapped in InfoLayout with
// their scripts unchanged (docs/migration/PLAN.md section 0: the form UI stays vanilla; no Preact, no react-hook-form).
// What each page puts inside <main> is a raw file beside this one, kept exactly as the Python generators write it
// (src/pages/auth.py, apply.py, account.py, which still write the reference pages in reference/: QUESTIONS.md Q27):
//   signin.main.html, signup.main.html, apply.main.html   the page's <main>, its inline scripts included
//   apply.css, account.css                                the page's own CSS, after kit.css and auth.css
//   account-<page>.main.html                              an account page's markup (boot script, side nav, its sections)
//   account.script.html                                   the script the four account pages share (PAGE = '__PAGE__')
// They are imported with ?raw and written with set:html, so Astro never bundles, minifies, reorders or hoists a script
// or a style: the bytes, and so the CSP hashes of the inline blocks, stay what they were. The firebase-*.js modules
// the scripts import are untouched. test/ported.test.mjs checks every page against reference/ byte for byte.

import accountCssRaw from './account.css?raw';
import accountToday from './account.main.html?raw';
import accountScript from './account.script.html?raw';
import accountApplication from './account-application.main.html?raw';
import accountJourney from './account-journey.main.html?raw';
import accountSettings from './account-settings.main.html?raw';
import applyCssRaw from './apply.css?raw';
import applyMain from './apply.main.html?raw';
// 2.11 cohort system: the member pages of the new course (Astro only, no Python twin)
import checkinCssRaw from './checkin.css?raw';
import checkinMain from './checkin.main.html?raw';
import chooseGroupCssRaw from './choose-group.css?raw';
import chooseGroupMain from './choose-group.main.html?raw';
import chooseGroupScript from './choose-group.script.html?raw';
import { facilitatorCss, facilitatorSpec } from './cohort-facilitator';
import { confirmCss, confirmSpec } from './confirm';
import { requestsCss, requestsSpec } from './requests';
import signinMain from './signin.main.html?raw';
import signupMain from './signup.main.html?raw';
import { LIVE_HOSTS } from '../../../../shared/sites.js';
import { FIRST_WEEK } from '../admin-v3/sample.cohort.js';
import { SAMPLE_NOW } from '../admin-v3/sample.today.js';

/** A raw file as the page writes it: LF line endings, without the one line break that ends the file. */
export const raw = (s: string): string => s.replace(/\r\n/g, '\n').replace(/\n$/, '');

/**
 * R5-6: the live hosts in an inline script, from the one list in shared/sites.js (isLiveHost), never a regex in a page.
 * An expression that is true on a live host: the host lower cased, without one trailing dot, is in LIVE_HOSTS.
 */
export const IS_LIVE_HOST_JS = `${JSON.stringify(LIVE_HOSTS)}.indexOf(location.hostname.toLowerCase().replace(/\\.$/, '')) >= 0`;
/** a sign in page's markup with its live host test written in (the marker in the raw file is replaced once) */
export const withLiveHosts = (s: string): string => {
  if (s.split('/*IS_LIVE_HOST*/false').length !== 2) throw new Error('member/data.ts: the page needs exactly one /*IS_LIVE_HOST*/false marker');
  return s.replace('/*IS_LIVE_HOST*/false', IS_LIVE_HOST_JS);
};

// the sample person of the account pages' ?mock=1 preview (account.py ME): the header shows her name
/**
 * The head script that asks for the Firebase SDK modules on live pages only (U96): in sample mode (?mock=1 on a host that
 * is not the live site, the same rule as every member page's review states) nothing reads Firebase, so the page never
 * fetches it from gstatic.
 */
export const sdkPreload = (urls: string[]): string => `\n<script>(function () { if (new URLSearchParams(location.search).get('mock') === '1' && !(${IS_LIVE_HOST_JS})) return;
  ${JSON.stringify(urls)}.forEach(function (h) { var l = document.createElement('link'); l.rel = 'modulepreload'; l.href = h; document.head.appendChild(l); }); })();</script>`;

// The sample member (?mock=1): Pooja Bhat, a participant in Group B of the Admin's sample Cohort 2 (admin-v3/sample.cohort.js,
// Wednesday 8:00 pm with Rahul Desai), never a facilitator. Every account and course page talks about her.
export const MOCK_NAME = 'Pooja Bhat';
// her face in the sample (ui/face.js seeds; admin-v3/sample.cast.js castSeed gives Pooja the seed "Kabir", a face that
// fits the name). Live, the seed is always the person's user id, never a name.
export const MOCK_FACE = 'Kabir';
// The facilitator pages' sample person: Priya Sharma, who leads Group A (and Group C with Nisha) in the Admin's sample.
// Her cast seed is "Kabir" too (sample.cast.js), so the header face is the same.
export const MOCK_FACILITATOR = 'Priya Sharma';
/** the account pages whose sample is the facilitator's, not the member's */
export const FACILITATOR_PAGES: readonly string[] = ['account/facilitator', 'account/checkin'];

export const applyCss = raw(applyCssRaw);
export const accountCss = raw(accountCssRaw);

// 2.11: each cohort page's own CSS, after the account CSS (MemberPage.astro)
export const cohortCss: Partial<Record<Member, string>> = {
  'account/confirm': confirmCss,
  'account/choose-group': raw(chooseGroupCssRaw),
  'account/checkin': raw(checkinCssRaw),
  'account/requests': requestsCss,
  'account/facilitator': facilitatorCss,
};

export type Member =
  | 'signin'
  | 'signup'
  | 'apply'
  | 'account'
  | 'account/application'
  | 'account/journey'
  | 'account/settings'
  | 'account/confirm'
  | 'account/choose-group'
  | 'account/checkin'
  | 'account/requests'
  | 'account/facilitator';

interface Spec {
  title: string;
  description: string;
  main: string; // what goes inside <main>
  current?: string; // the header link marked aria-current (sign in marks its own)
}

// the account pages (account.py PAGES): key for the shared script, raw markup
const ACCOUNT: Record<string, [key: string, markup: string]> = {
  account: ['today', accountToday],
  'account/application': ['application', accountApplication],
  'account/journey': ['journey', accountJourney],
  'account/settings': ['settings', accountSettings],
};

function accountMain(page: string): string {
  const [key, markup] = ACCOUNT[page];
  const parts = raw(accountScript).split('__PAGE__');
  if (parts.length !== 2) throw new Error(`account.script.html must hold __PAGE__ exactly once (found ${parts.length - 1})`);
  // the sample's clock and course start: the one sample moment (Tue 1 Dec) and Cohort 2's first week, so Today and Journey
  // read week 3 of 6 like the Admin's sample, whatever the real date
  const script = parts.join(key).replace('__SAMPLE_NOW__', String(SAMPLE_NOW)).replace('__SAMPLE_START__', `${FIRST_WEEK}T00:00:00+05:30`);
  return `${raw(markup)}\n${script}`;
}

const SPECS: Record<Member, () => Spec> = {
  signin: () => ({
    title: 'Sign in · AI Safety India',
    description: 'Sign in to AI Safety India to see your applications, events and next step.',
    main: withLiveHosts(raw(signinMain)),
    current: 'signin.html',
  }),
  signup: () => ({
    title: 'Create an account · AI Safety India',
    description: 'Create an AI Safety India account: apply, follow your application, find events near you and see your next step.',
    main: withLiveHosts(raw(signupMain)),
  }),
  apply: () => ({
    title: 'Apply for a free AI safety course · AI Safety India',
    description: 'Apply to the next cohort of Fundamentals of Safe AI with AI Safety India: six short steps, saved as you go.',
    // v2.1: apply is single-source here (its Python reference is retired). 2.11: the cohort, its name, start date and
    // tracks come from the cohort record in the browser (firebase/firebase-apply.js), never from the build.
    main: raw(applyMain),
  }),
  account: () => ({
    title: 'Your account · AI Safety India',
    description: 'Your AI Safety India account: your next step and what is near you.',
    main: accountMain('account'),
  }),
  'account/application': () => ({
    title: 'Your application · AI Safety India',
    description: 'Your application to an AI Safety India course: where it stands, your answers and the decision.',
    main: accountMain('account/application'),
  }),
  'account/journey': () => ({
    title: 'Your journey · AI Safety India',
    description: 'Your course with AI Safety India, week by week, and your certificate.',
    main: accountMain('account/journey'),
  }),
  'account/settings': () => ({
    title: 'Account settings · AI Safety India',
    description: 'Your AI Safety India account details, email preferences and sign-in methods.',
    main: accountMain('account/settings'),
  }),
  // 2.11 cohort system
  'account/confirm': () => confirmSpec(),
  'account/facilitator': () => facilitatorSpec(),
  'account/requests': () => requestsSpec(),
  'account/choose-group': () => ({
    title: 'Choose your group · AI Safety India',
    description: 'Pick the group time that fits you best.',
    main: `${raw(chooseGroupMain)}
${raw(chooseGroupScript)}`,
  }),
  'account/checkin': () => ({
    title: 'Check-in · AI Safety India',
    description: 'Tell us after each call whether your class was held, moved or not held.',
    main: raw(checkinMain),
  }),
};

/** A member page's title, description, <main> and current link; no em dash anywhere (the generators' own check). */
export function member(page: Member): Spec {
  const spec = SPECS[page]();
  if (spec.main.includes('—')) throw new Error(`${page}: em dash found`);
  // every page's review states switch off on a live host: the test written in from the one list (IS_LIVE_HOST_JS)
  return { ...spec, main: spec.main.split('/*IS_LIVE_HOST*/false').join(IS_LIVE_HOST_JS) };
}
