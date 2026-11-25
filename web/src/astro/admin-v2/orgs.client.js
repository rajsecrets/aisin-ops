// Organisations (2.11): the browser part. Mounts into <div id="orgs"> (orgs.astro) and reuses the old page's module
// unchanged, firebase/firebase-orgs-admin.js: me, watchOrgs, watchRequests, create, save, remove, importStarter,
// approve. The starter list is src/data/orgs.json, as before. Gate: an admin, or an operator with the Organisations
// power (off by default); the rules keep orgs writes to admins.
//
// Review states (?mock=1, the old page's sample: the starter list less four, two requests at @example.com):
//   &state=published|hidden|requests  that tab      &state=open  the first entry    &state=new  Add organisation
//   &state=request  the first request               &state=import  the import sheet  &state=delete  the delete sheet
//   &state=empty    an empty directory              #new opens Add organisation (search)
// Links from the new Admin (admin-v3/orgs, the parts it does not draw): #org-<slug> opens that entry (edit, publish or
// hide, delete), #req-<id> that request (approve), #import the import sheet, #requests the Requests tab.

import orgsJson from '../../data/orgs.json';
import * as V from './orgs.view.js';
import * as K from './inbox.kit.js';

const KEYS = ['name', 'slug', 'type', 'city', 'website', 'description', 'focus', 'logoUrl', 'status'];
const pick = (o) => Object.fromEntries(KEYS.filter((k) => k in o).map((k) => [k, o[k]]));
export const STARTER = orgsJson.orgs.map(pick);

export function mockApi(R) {
  const LEFT_OUT = new Set(['cerai-iit-madras', 'aapti-institute', 'electric-sheep', 'ai-safety-atlas']);
  const orgs = R.state === 'empty' ? [] : STARTER.filter((o) => !LEFT_OUT.has(o.slug)).map((o, i) => ({ id: o.slug, data: { ...o, createdAt: '2026-10-20T09:00:00+05:30', updatedAt: `2026-10-${i % 5 ? 20 : 21}T${String(10 + (i % 8)).padStart(2, '0')}:15:00+05:30` } }));
  const reqs = [
    { id: 'mock-req-1', data: { type: 'org', status: 'new', name: 'Meera Pillai', email: 'meera.pillai@example.com', ref: 'ORG-7K2Q', createdAt: '2026-10-21T08:40:00+05:30', answers: { orgName: 'Kerala Responsible AI Lab', kind: 'Responsible AI initiative', city: 'Kochi', website: 'https://example.com/krail', oneLine: 'Workshops on safe and fair AI for public services in Kerala.', role: 'Founder', listOk: true } } },
    { id: 'mock-req-2', data: { type: 'org', status: 'in_progress', name: 'Tanvi Deshpande', email: 'tanvi.d@example.com', ref: 'ORG-3MXA', createdAt: '2026-10-19T17:05:00+05:30', answers: { orgName: 'Pune Alignment Reading Group', kind: 'AI safety research organisation', city: 'Pune', website: 'example.org/parg', oneLine: 'A weekly reading group on alignment papers, open to students.', role: 'Organiser', listOk: true } } },
  ];
  const cb = {};
  const push = () => {
    cb.orgs?.(orgs.map((x) => ({ ...x, data: { ...x.data } })));
    cb.reqs?.(reqs.map((x) => ({ ...x, data: { ...x.data } })));
  };
  const put = (o, extra = {}) => {
    const i = orgs.findIndex((x) => x.id === o.slug);
    const d = { id: o.slug, data: { ...o, updatedAt: new Date().toISOString(), ...extra } };
    if (i >= 0) orgs[i] = d;
    else orgs.push(d);
  };
  return {
    me: { uid: 'kr', name: 'Kavya Rao', role: 'admin' }, mock: true,
    watchOrgs(f) { cb.orgs = f; queueMicrotask(push); },
    watchRequests(f) { cb.reqs = f; queueMicrotask(push); },
    async create(o) { await K.wait(250); put(o, { createdAt: new Date().toISOString() }); push(); },
    async save(o) { await K.wait(250); put(o); push(); },
    async remove(slug) { await K.wait(250); orgs.splice(orgs.findIndex((x) => x.id === slug), 1); push(); },
    async importStarter(list, _me, onProgress) { for (const o of list) put(o); onProgress?.(list.length, list.length); await K.wait(300); push(); return { ok: list.map((o) => o.slug), failed: [] }; },
    async approve(o, id) { await K.wait(250); put({ ...o, status: 'published' }, { submissionId: id }); reqs.find((r) => r.id === id).data.status = 'done'; push(); },
  };
}

export async function liveApi() {
  const O = await import(/* @vite-ignore */ '/firebase/firebase-orgs-admin.js');
  const me = await O.me();
  if (!me || me.role !== 'admin') throw { code: 'permission-denied' };
  return { ...O, me, mock: false };
}

export async function boot(root) {
  const R = K.reviewOf(location.search, location.hostname);
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['orgs'])) {
    root.innerHTML = K.gate('og-h', 'Organisations', 'You need the Organisations power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = K.gate('og-h', 'Organisations', e?.code === 'permission-denied' ? 'The directory needs an admin account. Ask an admin.' : 'The directory could not load. Try again in a minute.');
    return;
  }
  const D = { orgs: new Map(), reqs: new Map(), got: 0 };
  const S = { tab: ['published', 'hidden', 'requests'].includes(R.state) ? R.state : R.state === 'request' ? 'requests' : 'all', q: '', busy: false };
  const draw = () => {
    const had = document.activeElement?.id === 'og-q';
    root.innerHTML = V.renderList({ orgs: D.orgs, reqs: D.reqs, tab: S.tab, q: S.q, starter: STARTER, ready: D.got >= 2 });
    if (had) {
      const q = root.querySelector('#og-q');
      q.focus();
      q.setSelectionRange(q.value.length, q.value.length);
    }
  };
  const run = async (fn, ok) => {
    if (S.busy) return false;
    S.busy = true;
    try {
      await fn();
      K.toast(ok);
      return true;
    } catch (e) {
      K.toast(`Not saved (${e?.code || 'error'}).`);
      return false;
    } finally {
      S.busy = false;
    }
  };
  const taken = (slug) => D.orgs.has(slug);

  const openOrg = (slug) => {
    const org = D.orgs.get(slug);
    if (!org) return;
    const sh = K.openSheet(V.renderOrg(org), {
      wide: true,
      onAct: async (act) => {
        if (act === 'delete-sheet') {
          sh.close();
          const s2 = K.openSheet(V.renderDelete(org), {
            onAct: async (x) => {
              if (x === 'delete') await run(() => api.remove(org.slug, api.me), `${org.name} deleted.`);
              s2.close();
            },
          });
          return;
        }
        const status = act === 'publish' ? 'published' : act === 'hide' ? 'hidden' : org.status;
        const c = V.check({ ...V.readForm(sh.el, org), slug: org.slug, status }, { isNew: false });
        if (!c.ok) return sh.set(V.renderOrg({ ...org, ...c.o, focus: c.o.focus }, c.bad));
        const msg = status !== org.status ? `${c.o.name} ${status === 'published' ? 'published. It shows on /orgs.' : 'hidden from /orgs.'}` : `${c.o.name} saved.`;
        if (await run(() => api.save({ ...c.o, submissionId: org.submissionId || undefined }, org.createdAt, api.me, org.status), msg)) sh.close();
      },
    });
  };
  const openNew = (seed = {}) => {
    let o = { name: '', slug: '', type: 'community', city: '', website: '', description: '', focus: [], logoUrl: '', status: 'hidden', ...seed };
    const sh = K.openSheet(V.renderNew(o), {
      wide: true,
      onAct: async (act) => {
        if (act !== 'create') return;
        const v = V.readForm(sh.el, o);
        const c = V.check({ ...v, slug: v.slug || V.slugOf(v.name), status: 'hidden' }, { isNew: true, taken });
        if (!c.ok) {
          o = { ...o, ...c.o };
          return sh.set(V.renderNew(o, c.bad));
        }
        if (await run(() => api.create(c.o, api.me), `${c.o.name} added, hidden. Publish it when it reads right.`)) sh.close();
      },
    });
    // the address follows the name until it is typed
    let typed = false;
    sh.el.addEventListener('input', (e) => {
      if (e.target.dataset.f === 'slug') typed = true;
      if (e.target.dataset.f === 'name' && !typed) sh.el.querySelector('#og-slug').value = V.slugOf(e.target.value);
    });
  };
  const openReq = (id) => {
    const r = D.reqs.get(id);
    if (!r) return;
    let o = V.orgFromReq(r);
    const sh = K.openSheet(V.renderReq(r, o, {}, D.orgs), {
      wide: true,
      onAct: async (act) => {
        if (act === 'inbox') return location.assign(`/admin-v2/inbox${location.search}#f/org`);
        if (act === 'open-org') {
          sh.close();
          return openOrg(V.approvedAs(D.orgs, r).slug);
        }
        if (act !== 'approve') return;
        const c = V.check({ ...V.readForm(sh.el, o), status: 'published' }, { isNew: true, taken });
        if (!c.ok) {
          o = { ...o, ...c.o };
          return sh.set(V.renderReq(r, o, c.bad, D.orgs));
        }
        if (await run(() => api.approve(c.o, r.id, api.me), `${c.o.name} is in the directory and published. The request is marked done.`)) sh.close();
      },
    });
  };
  const openImport = () => {
    const m = V.missing(D.orgs, STARTER);
    if (!m.length) return K.toast('Everything on the starter list is in the directory.');
    const sh = K.openSheet(V.renderImport(m.length), {
      onAct: async (act) => {
        if (act === 'cancel') return sh.close();
        if (S.busy) return;
        S.busy = true;
        try {
          const r = await api.importStarter(m, api.me, (done, total) => { const b = sh.el.querySelector('[data-act="do-import"]'); if (b) b.textContent = `Importing ${done} of ${total}`; });
          K.toast(r.failed.length ? `${r.ok.length} imported, ${r.failed.length} not (${r.failed[0].code}).` : `${K.plural(r.ok.length, 'organisation')} imported.`);
        } catch (e) {
          K.toast(`Not imported (${e?.code || 'error'}).`);
        }
        S.busy = false;
        sh.close();
      },
    });
  };

  root.addEventListener('input', (e) => {
    if (e.target.id !== 'og-q') return;
    S.q = e.target.value;
    draw();
  });
  root.addEventListener('click', (e) => {
    const sg = e.target.closest('[data-seg="tab"]');
    if (sg) {
      S.tab = sg.dataset.v;
      draw();
      return root.querySelector(`[data-seg="tab"][data-v="${S.tab}"]`)?.focus();
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    K.closeMenus(root);
    const act = b.dataset.act;
    if (act === 'org') return openOrg(b.dataset.id);
    if (act === 'req') return openReq(b.dataset.id);
    if (act === 'new') return openNew();
    if (act === 'import') return openImport();
    if (act === 'site') return window.open('/orgs', '_blank', 'noopener');
  });

  let first = true;
  const ready = () => {
    draw();
    if (D.got < 2 || !first) return;
    first = false;
    const firstOrg = [...D.orgs.values()].sort((x, y) => x.name.localeCompare(y.name))[0];
    if (R.state === 'open' && firstOrg) openOrg(firstOrg.slug);
    if (R.state === 'new' || location.hash === '#new') openNew();
    if (R.state === 'request' && D.reqs.size) openReq([...D.reqs.keys()][0]);
    if (R.state === 'import') openImport();
    if (R.state === 'delete' && firstOrg) {
      const s2 = K.openSheet(V.renderDelete(firstOrg), { onAct: () => s2.close() });
    }
    fromHash();
  };
  // the new Admin's links into this page (see the header)
  const fromHash = () => {
    const h = location.hash;
    if (h === '#import') return openImport();
    if (h === '#requests') {
      S.tab = 'requests';
      return draw();
    }
    const m = /^#(org|req)-([A-Za-z0-9_-]{1,120})$/.exec(h);
    if (m?.[1] === 'org') openOrg(m[2]);
    if (m?.[1] === 'req') openReq(m[2]);
  };
  const fail = (e) => {
    root.innerHTML = K.gate('og-h', 'Organisations', e?.code === 'permission-denied' ? 'The directory could not be read: access was refused. Ask an admin.' : 'The directory could not load. Try again in a minute.');
  };
  let gotO = false;
  let gotR = false;
  root.innerHTML = `<div class="cm-pg">${K.head('og-h', 'Organisations', 'Loading')}</div>`;
  api.watchOrgs((list) => {
    D.orgs = new Map(list.map((x) => [x.id, V.fromOrg(x.id, x.data)]));
    if (!gotO) D.got++;
    gotO = true;
    ready();
  }, fail);
  api.watchRequests((list) => {
    D.reqs = new Map(list.map((x) => [x.id, V.fromReq(x.id, x.data)]));
    if (!gotR) D.got++;
    gotR = true;
    ready();
  }, fail);
  window.addEventListener('hashchange', () => (location.hash === '#new' ? openNew() : D.got >= 2 && fromHash()));
}
