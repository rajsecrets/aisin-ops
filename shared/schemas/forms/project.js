// Project proposal (/projects-and-tools#propose, forms.py FORMS['project']): two steps, type 'project', ref PRJ-.
// No news box; credit is a checkbox ticked by default.
import { standardForm } from './build.js';

export const project = standardForm('project', [
  ['kind', 'title', 'question', 'doneLooksLike', 'help', 'link'],
  ['name', 'email', 'affiliation', 'role', 'privacy', 'credit'],
]);
export const { steps, formSchema, toDoc } = project;
