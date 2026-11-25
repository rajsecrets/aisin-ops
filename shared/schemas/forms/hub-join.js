// Join a hub (/hubs/<hub>#join, forms.py FORMS['hub-join'] with a hub): two steps, type 'hub-join', ref HUB-.
// answers.hub comes from the page (a hidden field, forms.py HUBS), one of limits.js JOIN_HUBS; toDoc takes it from ctx.hub.
import { standardForm } from './build.js';

export const hubJoin = standardForm('hub-join', [
  ['name', 'email', 'affiliation', 'link', 'stage'],
  ['looking', 'why', 'ideas', 'privacy', 'updates', 'hub'],
]);
export const { steps, formSchema, toDoc } = hubJoin;
