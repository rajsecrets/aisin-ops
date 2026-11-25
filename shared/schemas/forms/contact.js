// Contact (/contact, forms.py FORMS['contact']): one step, type 'contact', ref CON-.
import { standardForm } from './build.js';

export const contact = standardForm('contact', [['name', 'email', 'role', 'link', 'topic', 'message', 'privacy', 'updates']]);
export const { steps, formSchema, toDoc } = contact;
