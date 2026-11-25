// University groups (/university-groups#apply, forms.py FORMS['uni-group']): two steps, type 'uni-group', ref UNI-.
import { standardForm } from './build.js';

export const uniGroup = standardForm('uni-group', [
  ['name', 'email', 'whatsapp', 'city', 'university'],
  ['plan', 'whyYou', 'heardFrom', 'privacy', 'updates'],
]);
export const { steps, formSchema, toDoc } = uniGroup;
