// Session docs for a group (/run-a-group#get-docs, forms.py FORMS['group-docs']): one step, type 'group-docs', ref DOC-.
import { standardForm } from './build.js';

export const groupDocs = standardForm('group-docs', [['name', 'email', 'group', 'city', 'docs', 'privacy', 'updates']]);
export const { steps, formSchema, toDoc } = groupDocs;
