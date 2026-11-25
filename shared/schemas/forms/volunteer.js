// Volunteer (hiring.py): the open form (/hiring/open) and the six role pages (/hiring/<slug>), type 'volunteer', ref VOL-.
// Step 1: the role (fixed on a role page, a choice on the open form), hours, and the role's own questions.
// Step 2: name, email, city, profile link, background, AI safety so far, privacy and news.

import { ANSWERS, VOLUNTEER } from '../limits.js';
import { common, makeForm, uiAnswer } from './build.js';
import { linkRequired, OPEN, ROLE_QUESTIONS, roleField, roleQuestionFields } from './volunteer-roles.js';

export function volunteerForm(slug) {
  const a = ANSWERS.volunteer;
  const fields = {
    role: roleField(slug),
    hours: uiAnswer(a.hours),
    ...roleQuestionFields(slug),
    ...common('volunteer'),
    city: uiAnswer(a.city),
    link: uiAnswer(a.link, linkRequired(slug)),
    background: uiAnswer(a.background),
    aiSafety: uiAnswer(a.aiSafety),
  };
  const step1 = ['role', 'hours', ...(slug === OPEN ? [] : ROLE_QUESTIONS[slug])];
  const step2 = ['name', 'email', 'city', 'link', 'background', 'aiSafety', 'privacy', 'updates'];
  return { slug, page: `/hiring/${slug}`, ...makeForm('volunteer', [step1, step2], fields) };
}

// every volunteer form by slug: the six roles and 'open'
export const volunteerForms = Object.fromEntries([...VOLUNTEER.roles, OPEN].map((s) => [s, volunteerForm(s)]));
export const { steps, formSchema, toDoc } = volunteerForms[OPEN];
