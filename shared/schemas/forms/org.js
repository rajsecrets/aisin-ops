// Add an organisation (/add-organisation, forms.py FORMS['org']): two steps, type 'org', ref ORG-.
// No news box; listOk must be ticked.
import { standardForm } from './build.js';

export const org = standardForm('org', [
  ['orgName', 'kind', 'city', 'website', 'oneLine'],
  ['name', 'email', 'role', 'listOk', 'privacy'],
]);
export const { steps, formSchema, toDoc } = org;
