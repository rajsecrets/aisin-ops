// The pages the sweep opens, all in the sample (?mock=1&as=owner). The Admin list comes from admin-v3/pages.js, so a
// new Admin page is swept the day it is added there. Everything else is listed here by hand.
import { V3_PAGES } from '../../src/astro/admin-v3/pages.js';

export const OTHER_PAGES = [
  '/admin-v3/kit',
  '/slides/',
  '/slides/deck?id=open-evening',
  '/slides/join',
  '/forms/',
  '/forms/build',
  '/forms/answer',
  '/forms/results',
  '/forms/automations',
  '/docs',
  '/docs/doc?id=s_g4w3',
  '/meet/answer',
  '/meet/book',
  '/signin',
  '/signup',
  '/account',
  '/account/application',
  '/account/checkin',
  '/account/choose-group',
  '/account/confirm',
  '/account/course',
  '/account/facilitator',
  '/account/feedback',
  '/account/journey',
  '/account/people',
  '/account/requests',
  '/account/settings',
];

export const PAGES = [...V3_PAGES.map((k) => `/admin-v3/${k}`), ...OTHER_PAGES];

export const sampleUrl = (base, path) => `${base}${path}${path.includes('?') ? '&' : '?'}mock=1&as=owner`;
