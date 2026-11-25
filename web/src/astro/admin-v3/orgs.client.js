// The new Admin (v3), Organisations: the taps. The same sources as admin v2 Organisations (admin-v2/orgs.client.js:
// liveApi over firebase/firebase-orgs-admin.js, mockApi for ?mock=1, the starter list) and the same rules
// (admin-v2/orgs.view.js check, fromOrg, fromReq). The same gate: an admin, or an operator with the Organisations
// power, and the directory itself needs an admin account (the rules keep orgs writes to admins).
//
// The one write drawn here is the switch: it publishes or hides an entry with api.save, exactly as v2's Publish and
// Hide do (the whole entry again, checked first, its createdAt kept). Everything else opens on the v2 page.
//
// Review states (localhost and the test host only): ?mock=1 the v2 sample; &state=empty an empty directory.

import * as K from '../admin-v2/inbox.kit.js';
import { STARTER, liveApi, mockApi } from '../admin-v2/orgs.client.js';
import * as O from '../admin-v2/orgs.view.js';
import { bindMenu, copyWithToast } from '../ui/ctx.js';
import { afterDraw, orgsVm, renderLoading, renderMessage, renderOrgs, useEscape } from './orgs.view.js';

export async function boot({ esc, root = document.getElementById('orgs-v3'), loc = location } = {}) {
  if (!root) return;
  useEscape(esc);
  const R = K.reviewOf(loc.search, loc.hostname);
  const doc = root.ownerDocument;
  root.innerHTML = renderLoading();
  afterDraw(null, root);

  const shell = await K.waitShell();
  if (!K.allowed(shell, ['orgs'])) {
    root.innerHTML = renderMessage('You need the Organisations power for this. Ask an admin.', R.mock);
    return;
  }
  let api;
  try {
    api = R.mock ? mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = renderMessage(e?.code === 'permission-denied' ? 'The directory needs an admin account. Ask an admin.' : 'The directory could not load. Try again in a minute.', R.mock);
    return;
  }

  const D = { orgs: new Map(), reqs: new Map(), gotO: false, gotR: false };
  const S = { busy: new Set(), msg: '' };
  const live = (text) => {
    const r = doc.getElementById('v2-live');
    if (r) r.textContent = text;
  };
  const say = (text) => {
    S.msg = text;
    live(text);
  };

  function draw(focus = null) {
    if (!D.gotO || !D.gotR) return;
    const a = doc.activeElement;
    const keep = focus || (a && root.contains(a) && a.dataset.slug ? `[data-slug="${CSS.escape(a.dataset.slug)}"]` : null);
    const vm = orgsVm(D, STARTER, { mock: R.mock, busy: S.busy, msg: S.msg, ready: true });
    root.innerHTML = renderOrgs(vm);
    afterDraw(vm, root);
    if (keep) root.querySelector(keep)?.focus();
  }

  // show or hide (right-click): publish or hide at once, as v2's Publish and Hide
  async function flip(slug) {
    const org = D.orgs.get(slug);
    if (!org || S.busy.has(slug)) return;
    const status = org.status === 'published' ? 'hidden' : 'published';
    const c = O.check({ ...org, focus: org.focus.join(', '), status }, { isNew: false });
    if (!c.ok) {
      say(`${org.name} has a field to fix first. Click its name to edit it.`);
      return draw(`[data-slug="${CSS.escape(slug)}"]`);
    }
    S.busy.add(slug);
    say(status === 'published' ? `Showing ${org.name} on the site.` : `Hiding ${org.name} from the site.`);
    draw(`[data-slug="${CSS.escape(slug)}"]`);
    try {
      await api.save({ ...c.o, submissionId: org.submissionId || undefined }, org.createdAt, api.me, org.status);
      S.busy.delete(slug);
      say(status === 'published' ? `${org.name} is shown on the site.` : `${org.name} is hidden from the site.`);
    } catch (e) {
      S.busy.delete(slug);
      say(`Not saved (${e?.code || 'error'}). Try again.`);
    }
    draw(`[data-slug="${CSS.escape(slug)}"]`);
  }

  // right click an organisation (owner rule 9): show or hide it on the site, or copy its name
  bindMenu(
    root,
    '[data-ctx="org"]',
    (el) => [
      { key: 'sw', label: el.getAttribute('data-on') === '1' ? 'Hide from the site' : 'Show on the site', disabled: S.busy.has(el.dataset.slug) },
      { key: 'name', label: 'Copy name' },
    ],
    (key, el) => (key === 'sw' ? flip(el.dataset.slug) : copyWithToast(el.querySelector('.ax-og-name')?.textContent || '', 'Copied the name')),
  );

  // a request waiting to be added: copy its name (it is added from the website's form flow, not here)
  bindMenu(root, '[data-ctx="org-req"]', () => [{ key: 'name', label: 'Copy name' }], (key, el) => copyWithToast(el.querySelector('b')?.textContent || '', 'Copied the name'));

  const fail = (e) => {
    root.innerHTML = renderMessage(e?.code === 'permission-denied' ? 'The directory could not be read: access was refused. Ask an admin.' : 'The directory could not load. Try again in a minute.', R.mock);
  };
  api.watchOrgs((list) => {
    D.orgs = new Map(list.map((x) => [x.id, O.fromOrg(x.id, x.data)]));
    D.gotO = true;
    draw();
  }, fail);
  api.watchRequests((list) => {
    D.reqs = new Map(list.map((x) => [x.id, O.fromReq(x.id, x.data)]));
    D.gotR = true;
    draw();
  }, fail);
}
