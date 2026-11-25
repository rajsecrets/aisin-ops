// Certificates (2.11): the browser part. Mounts into <div id="certificates"> (certificates.astro) and reuses the old
// page's module unchanged, firebase/firebase-certs.js: me, watchAccepted, watchCertificates, cohorts, history, mark,
// issue, remove. The certificate is drawn by src/static/certificate.js (styles: /certificate.css); what it prints
// besides the holder's data is src/data/certificate.json. Gate: an admin, or an operator with the Certificates power.
//
// Review states (?mock=1, the old page's sample, admin-certificates.mock.json; nothing written anywhere):
//   &state=ready|issued   that tab      &state=open  the first certificate     &state=issue  the issue sheet
//   &state=mark           mark who completed     &state=delete  the delete sheet    &state=empty  nothing yet

import certificate from '../../data/certificate.json';
import { certMarkup, fitNames, fitPreviews, newId, placeholderSigs, programmeOf } from '../../static/certificate.js';
import * as V from './certificates.view.js';
import * as K from './inbox.kit.js';

const CFG = Object.fromEntries(Object.entries(certificate).filter(([k]) => !k.startsWith('_')));

// mockApi and liveApi are exported for the new Admin's Certificates (admin-v3/certificates.client.js), which reads the
// same data and draws it in the Apple look. Admin v2 is unchanged.
export async function mockApi(R) {
  const M = (await import('../admin/admin-certificates.mock.json')).default;
  const empty = R.state === 'empty';
  const apps = empty ? [] : M.apps.map((a) => ({ id: a.id, data: { ...a } }));
  const certs = empty ? [] : M.certs.map((c) => ({ id: c.id, data: { ...c } }));
  const log = {};
  const note = (id, text) => (log[id] ||= []).unshift({ at: new Date(), text });
  for (const x of apps) {
    if (x.data.certificateId) {
      const c = certs.find((y) => y.id === x.data.certificateId);
      log[x.id] = [{ at: new Date(c?.data.issuedAt || M.now), text: 'Issued by Kavya Rao' }, { at: new Date(x.data.completedAt), text: 'Marked completed by Kavya Rao' }];
    } else if (x.data.completed) log[x.id] = [{ at: new Date(x.data.completedAt), text: 'Marked completed by Kavya Rao' }];
  }
  const cb = {};
  const push = () => {
    cb.apps?.(apps.map((x) => ({ ...x })));
    cb.certs?.(certs.map((x) => ({ ...x })));
  };
  return {
    me: M.me, now: new Date(M.now), mock: true, sampleId: CFG.sample?.id,
    watchAccepted(f) { cb.apps = f; queueMicrotask(push); },
    watchCertificates(f) { cb.certs = f; queueMicrotask(push); },
    cohorts: async () => M.cohorts.map((c) => ({ id: c.id, data: c })),
    history: async (id) => log[id] || [],
    async mark(list) { await K.wait(250); for (const x of list) { const a = apps.find((y) => y.id === x.id); a.data.completed = x.completed; a.data.completedAt = new Date().toISOString(); note(x.id, `${x.completed ? 'Marked completed' : 'Unmarked completed'} by Kavya Rao`); } push(); },
    async issue(items, _me, mk) { await K.wait(350); const ok = items.map((it) => { const id = mk(it.prefix); certs.push({ id, data: { holderName: it.holderName, programme: it.programme, cohort: it.cohort, completedOn: it.completedOn, issuedAt: new Date().toISOString() } }); apps.find((a) => a.id === it.appId).data.certificateId = id; note(it.appId, 'Issued by Kavya Rao'); return { appId: it.appId, id }; }); push(); return { ok, failed: [] }; },
    async remove({ id, appId }) { await K.wait(250); certs.splice(certs.findIndex((c) => c.id === id), 1); const a = apps.find((x) => x.id === appId); if (a) { delete a.data.certificateId; note(appId, `Deleted ${id}`); } push(); },
  };
}

export async function liveApi() {
  const C = await import(/* @vite-ignore */ '/firebase/firebase-certs.js');
  const me = await C.me();
  if (!me || me.role !== 'admin') throw { code: 'permission-denied' };
  return { ...C, me, now: new Date(), mock: false, history: async (id) => (await C.history(id)).map((d) => ({ at: K.toDate(d.at), text: String(d.note || '') + (d.actor === me.uid ? ' by you' : '') })) };
}

export async function boot(root) {
  const R = K.reviewOf(location.search, location.hostname);
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['certificates'])) {
    root.innerHTML = K.gate('ce-h', 'Certificates', 'You need the Certificates power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = K.gate('ce-h', 'Certificates', e?.code === 'permission-denied' ? 'Issuing certificates needs an admin account. Ask an admin.' : 'Certificates could not load. Try again in a minute.');
    return;
  }
  const D = { apps: new Map(), certs: new Map(), cohorts: new Map(), got: 0 };
  const S = { tab: ['ready', 'issued'].includes(R.state) ? R.state : 'all', q: '', date: '', busy: false };
  const sigsOk = !placeholderSigs(CFG);
  const today = K.istKey(api.now);
  const markup = (c) => `<div class="cprev">${certMarkup(c, CFG, { base: '/', hidden: true })}</div>`;
  const vm = (extra = {}) => ({ rows: V.rowsOf(D.apps, D.certs), apps: D.apps, certs: D.certs, cohorts: D.cohorts, cfg: CFG, today, date: S.date, sigsOk, mock: api.mock, markup, tab: S.tab, q: S.q, ...extra });
  const draw = () => {
    const had = document.activeElement?.id === 'ce-q';
    root.innerHTML = V.renderList(vm());
    if (had) {
      const q = root.querySelector('#ce-q');
      q.focus();
      q.setSelectionRange(q.value.length, q.value.length);
    }
  };
  const fit = (el) => requestAnimationFrame(() => { fitPreviews(el); fitNames(el); });
  const rowBy = (key) => V.rowsOf(D.apps, D.certs).find((r) => r.key === key);

  const issue = async (appIds, sh) => {
    if (!sigsOk || S.busy) return;
    S.busy = true;
    const date = sh?.el.querySelector('#cdate')?.value || '';
    if (V.okIso(date)) S.date = date;
    const items = appIds.map((id) => D.apps.get(id)).filter((a) => a?.name).map((a) => ({ appId: a.id, holderName: a.name, programme: V.progOf(CFG, a), cohort: V.cohortName(D.cohorts, a.cohortId), completedOn: S.date || V.completionFor(D.cohorts, a.cohortId, today), prefix: programmeOf(CFG, V.progOf(CFG, a)).prefix }));
    try {
      const r = await api.issue(items, api.me, (p) => newId(p, Number(today.slice(0, 4))));
      if (r.ok.length) K.toast(r.ok.length === 1 ? `Certificate ${r.ok[0].id} issued to ${D.apps.get(r.ok[0].appId)?.name || 'them'}.` : `${r.ok.length} certificates issued.`);
      if (r.failed.length) K.toast(`${K.plural(r.failed.length, 'certificate')} could not be issued (${r.failed[0].code}).`);
    } catch (e) {
      K.toast(`Could not issue (${e?.code || 'error'}).`);
    }
    S.busy = false;
    sh?.close();
  };
  const openRow = async (key) => {
    const r = rowBy(key);
    if (!r) return;
    let history = [];
    if (r.app) {
      try {
        history = (await api.history(r.app.id)).map((h) => ({ text: h.text, when: K.dTime(K.toDate(h.at)) }));
      } catch {
        history = [];
      }
    }
    const sh = K.openSheet(V.renderRow(r, vm({ history })), {
      wide: true,
      onAct: async (act) => {
        if (act === 'issue-one') return issue([r.app.id], sh);
        if (act === 'open-page' || act === 'pdf') {
          if (api.mock && r.cert.id !== api.sampleId) return K.toast(`Sample data: only ${api.sampleId} has a page, on test hosts.`);
          return window.open(`/certificate/${encodeURIComponent(r.cert.id)}${act === 'pdf' ? '?print=1' : ''}`, '_blank', 'noopener');
        }
        if (act === 'delete-sheet') {
          sh.close();
          const s2 = K.openSheet(V.renderDelete(r), {
            onAct: async (x) => {
              if (x === 'cancel') return s2.close();
              try {
                await api.remove({ id: r.cert.id, appId: r.app ? r.app.id : '' }, api.me);
                K.toast(`Certificate ${r.cert.id} deleted. Its link now shows Page not found.`);
              } catch (e) {
                K.toast(`Could not delete it (${e?.code || 'error'}).`);
              }
              s2.close();
            },
          });
        }
      },
    });
    fit(sh.el);
  };
  const openIssue = () => {
    if (!V.rowsOf(D.apps, D.certs).some((r) => r.kind === 'ready' && r.app.name)) return;
    const sh = K.openSheet(V.renderIssue(vm()), { wide: true, onAct: (act) => act === 'issue-all' && issue(vm().rows.filter((r) => r.kind === 'ready' && r.app.name).map((r) => r.app.id), sh) });
    fit(sh.el);
    sh.el.addEventListener('change', (e) => {
      if (e.target.id !== 'cdate' || !V.okIso(e.target.value)) return;
      S.date = e.target.value;
      sh.set(V.renderIssue(vm()));
      fit(sh.el);
      sh.el.querySelector('#cdate')?.focus();
    });
  };
  const openMark = () => {
    const sel = new Map([...D.apps.values()].map((a) => [a.id, a.completed]));
    const sh = K.openSheet(V.renderMark(vm({ sel })), {
      onAct: async (act) => {
        if (act !== 'save-mark') return;
        const list = [...sel].filter(([id, v]) => D.apps.get(id)?.completed !== v).map(([id, completed]) => ({ id, completed }));
        try {
          await api.mark(list, api.me);
          K.toast(`${K.plural(list.length, 'change')} saved.`);
        } catch (e) {
          K.toast(`Could not save (${e?.code || 'error'}).`);
        }
        sh.close();
      },
    });
    sh.el.addEventListener('change', (e) => {
      const mk = e.target.closest('[data-mk]');
      if (!mk) return;
      sel.set(mk.dataset.mk, mk.checked);
      const n = [...sel].filter(([id, v]) => D.apps.get(id)?.completed !== v).length;
      const b = sh.el.querySelector('[data-act="save-mark"]');
      b.disabled = !n;
      b.textContent = n ? `Save ${K.plural(n, 'change')}` : 'Save';
    });
  };

  root.addEventListener('input', (e) => {
    if (e.target.id !== 'ce-q') return;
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
    if (!b || b.disabled) return;
    K.closeMenus(root);
    if (b.dataset.act === 'open') return openRow(b.dataset.id);
    if (b.dataset.act === 'issue-sheet') return openIssue();
    if (b.dataset.act === 'mark') return openMark();
  });

  let first = true;
  const ready = () => {
    if (D.got < 2) return;
    draw();
    if (!first) return;
    first = false;
    const rows = V.rowsOf(D.apps, D.certs);
    if (R.state === 'issue') openIssue();
    if (R.state === 'mark') openMark();
    if (R.state === 'open' && rows[0]) openRow(rows.find((r) => r.cert)?.key || rows[0].key);
    if (R.state === 'delete' && rows.find((r) => r.cert)) {
      const r = rows.find((x) => x.cert);
      const s2 = K.openSheet(V.renderDelete(r), { onAct: () => s2.close() });
    }
  };
  const fail = (e) => {
    root.innerHTML = K.gate('ce-h', 'Certificates', e?.code === 'permission-denied' ? 'Certificates could not be read: access was refused. Ask the site owner to check the access rules.' : 'Certificates could not load. Try again in a minute.');
  };
  try {
    for (const c of await api.cohorts()) D.cohorts.set(c.id, c.data);
  } catch {
    /* cohort names fall back to their ids */
  }
  let gotA = false;
  let gotC = false;
  api.watchAccepted((list) => {
    D.apps = new Map(list.map((x) => [x.id, V.fromApp(x.id, x.data)]));
    if (!gotA) D.got++;
    gotA = true;
    ready();
  }, fail);
  api.watchCertificates((list) => {
    D.certs = new Map(list.map((x) => [x.id, V.fromCert(x.id, x.data)]));
    if (!gotC) D.got++;
    gotC = true;
    ready();
  }, fail);
  root.innerHTML = `<div class="cm-pg">${K.head('ce-h', 'Certificates', 'Loading')}</div>`;
}
