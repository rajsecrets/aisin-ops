// Volunteer roles (hiring.py ROLES): which questions each role page asks in step 1, and which of them it requires.
// The required ones are limits.js VOLUNTEER.roleRequired (the rules' volRoleOk); the rest are optional.
// The profile link in step 2 is required everywhere but the two creative roles (VOLUNTEER.linkOptional).

import { z } from 'zod';
import { ANSWERS, VOLUNTEER } from '../limits.js';
import { CODES as C } from '../messages.js';
import { uiAnswer } from './build.js';

// step 1 questions per role page, in page order
export const ROLE_QUESTIONS = {
  'facilitator-technical-ai-safety': ['courses', 'led'],
  'research-mentor-technical-ai-safety': ['areas', 'workLink'],
  'facilitator-ai-governance': ['courses', 'led'],
  'research-mentor-ai-governance': ['areas', 'workLink'],
  'graphic-designer': ['workLink', 'tools', 'brandWork'],
  'video-editor': ['workLink', 'tools', 'formats'],
};

export const OPEN = 'open'; // /hiring/open: any role, or not-sure-yet, and no role questions

// the role field: the page's own slug (a hidden field), or a choice of every role on the open form
export const roleField = (slug) =>
  slug === OPEN ? z.enum([...VOLUNTEER.roles, VOLUNTEER.openRole], { error: C.ENUM }) : z.literal(slug, { error: C.ENUM });

// { key: schema } for one role page's own questions, each required or not as the rules say
export function roleQuestionFields(slug) {
  if (slug === OPEN) return {};
  const need = VOLUNTEER.roleRequired[slug];
  return Object.fromEntries(ROLE_QUESTIONS[slug].map((k) => [k, uiAnswer(ANSWERS.volunteer[k], need.includes(k))]));
}

export const linkRequired = (slug) => slug === OPEN || !VOLUNTEER.linkOptional.includes(slug);
