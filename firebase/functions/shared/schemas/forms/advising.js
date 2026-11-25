// Career advising (/career-advising#apply, forms.py FORMS['advising']): two steps, type 'advising', ref ADV-.
import { standardForm } from './build.js';

export const advising = standardForm('advising', [
  ['name', 'email', 'basedIn', 'linkedin', 'stage'],
  ['side', 'done', 'stuck', 'planLink', 'heardFrom', 'privacy', 'updates'],
]);
export const { steps, formSchema, toDoc } = advising;
