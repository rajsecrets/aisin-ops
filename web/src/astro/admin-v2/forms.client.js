// Forms (2.11): the browser part. Mounts into <div id="forms"> (forms.astro). Reuses the old admin's calls: the cohorts
// through firebase/firebase-admin-db.js watchCohorts, and the publish write of admin-settings.html (cohorts/{id}.form
// plus an auditLog note, in one batch, firestore.rules). The draft lives in this browser, under the same key the old
// settings page used ('aisi:form-draft:<cohort>'), until it is published. The built-in form is
// src/astro/admin/admin-settings.form.json, as before. Gate: an admin, or an operator with the Forms power.
//
// Review states (?mock=1, the old settings sample: admin-settings.form.json and admin-settings.mock.json):
//   &state=editor    the Cohort 2 form open        &state=question  its first question's sheet
//   &state=publish   a change, then Publish        &state=new       the New form sheet
//   &state=site      the Career advising form      &state=preview   the preview sheet     &state=empty  no cohorts
//   #new opens New form (search); #f-<cohort id> opens that form

import * as V from './forms.view.js';
import { FT } from './inbox.view.js';
import * as K from './inbox.kit.js';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* this visit only */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* nothing kept */ } },
};
const clone = (o) => JSON.parse(JSON.stringify(o));

async function mockApi(R) {
  const base = (await import('../admin/admin-settings.form.json')).default;
  const M = (await import('../admin/admin-settings.mock.json')).default;
  const D = (await import('../admin/admin.mock.json')).default;
  const cohorts = R.state === 'empty' ? [] : Object.entries(D.cohorts).map(([id, c]) => ({ id, name: c.name, status: c.status, form: id === 'cohort-2' ? { ...clone(base), version: M.formVersion, publishedAt: M.formPublishedAt } : null }));
  return { base, cohorts, apps: { 'cohort-2': M.appsCount }, subs: D.subs, mock: true, watch() {}, publish: () => K.wait(400) };
}

async function liveApi() {
  const me = await K.liveMe();
  if (!me || me.role !== 'admin') throw { code: 'permission-denied' };
  const base = (await import('../admin/admin-settings.form.json')).default;
  const DB = await import(/* @vite-ignore */ '/firebase/firebase-admin-db.js');
  const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-firestore.js`);
  const api = {
    base, cohorts: [], apps: {}, subs: [], mock: false,
    watch(redraw, fail) {
      DB.watchCohorts((ch) => {
        for (const c of ch) {
          const i = api.cohorts.findIndex((x) => x.id === c.id);
          if (c.type === 'removed') { if (i >= 0) api.cohorts.splice(i, 1); continue; }
          const d = { id: c.id, name: c.data.name || c.id, status: c.data.status || '', form: c.data.form ? { ...c.data.form, publishedAt: K.toDate(c.data.form.publishedAt)?.toISOString() || null } : null };
          if (i >= 0) api.cohorts[i] = d;
          else api.cohorts.push(d);
        }
        redraw();
      }, fail);
    },
    // the old page's publishForm, word for word in what it writes
    async publish(id, f) {
      const b = F.writeBatch(fb.db);
      b.set(F.doc(fb.db, 'cohorts', id), { form: { ...f, publishedAt: F.serverTimestamp(), publishedBy: me.uid }, updatedAt: F.serverTimestamp() }, { merge: true });
      b.set(F.doc(F.collection(fb.db, 'auditLog')), { actor: me.uid, action: 'note', note: `cohorts/${id}.form version ${f.version} published (${f.questions.length} questions)`.slice(0, 500), at: F.serverTimestamp() });
      await b.commit();
    },
  };
  return api;
}

export async function boot(root) {
  const R = K.reviewOf(location.search, location.hostname);
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['forms'])) {
    root.innerHTML = K.gate('fm-h', 'Forms', 'You need the Forms power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = K.gate('fm-h', 'Forms', e?.code === 'permission-denied' ? 'Publishing a form needs an admin account. Ask an admin.' : 'The forms could not load. Try again in a minute.');
    return;
  }
  const key = (id) => `aisi:form-draft:${id}${api.mock ? ':mock' : ''}`;
  const made = new Set(); // cohorts given a new form in this visit (shown before they are published)
  const forms = () =>
    api.cohorts
      .filter((c) => c.form || made.has(c.id) || store.get(key(c.id)))
      .map((c) => {
        const pub = V.normForm(c.form || { ...clone(api.base), version: 0 });
        let draft = V.normForm(clone(pub));
        try {
          const d = JSON.parse(store.get(key(c.id)) || 'null');
          if (d && d.base === pub.version && d.form) draft = V.normForm({ ...d.form, version: pub.version });
        } catch {
          /* a broken draft is ignored */
        }
        return { id: c.id, name: c.name, pub, draft, dirty: V.isDirty(draft, pub) };
      });
  const keep = (f) => {
    if (V.isDirty(f.draft, f.pub) || made.has(f.id)) store.set(key(f.id), JSON.stringify({ base: f.pub.version, form: f.draft }));
    else store.del(key(f.id));
  };
  const S = { open: null };
  const cur = () => forms().find((f) => f.id === S.open);
  const appsBy = Object.fromEntries(Object.keys(FT).map((t) => [t, (api.subs || []).filter((s) => s.type === t).length || 0]));
  const draw = (focus) => {
    const f = S.open && cur();
    if (S.open && !f) S.open = null;
    root.innerHTML = f ? V.renderEditor(f, { apps: api.apps[f.id] || 0 }) : V.renderList({ forms: forms(), appsBy: api.mock ? appsBy : null });
    if (focus) root.querySelector('#fm-h')?.focus();
  };
  const openForm = (id) => {
    S.open = id;
    history.replaceState(null, '', `#f-${id}`);
    draw(true);
  };

  const openQ = (f, id, isNew) => {
    const orig = f.draft.questions.find((q) => q.id === id);
    let q = clone(orig);
    const published = f.pub.version > 0 && f.pub.questions.some((p) => p.id === id) && !isNew;
    const vm = () => ({ isNew, published, sectionTitle: f.draft.sections.find((s) => s.id === q.section)?.title || '' });
    const save = () => {
      const i = f.draft.questions.findIndex((x) => x.id === orig.id);
      f.draft.questions[i] = V.tidyQ(q);
      keep(f);
    };
    const sh = K.openSheet(V.renderQuestion(q, vm()), {
      onAct: (act) => {
        if (act === 'done') {
          save();
          sh.close();
          draw();
          return K.toast(isNew ? 'Question added to the draft.' : 'Question saved in the draft.');
        }
        if (act === 'up' || act === 'down') {
          save();
          if (!V.moveQ(f.draft, orig.id, act === 'up' ? -1 : 1)) return K.toast(`Already the ${act === 'up' ? 'first' : 'last'} in its step.`);
          keep(f);
          draw();
          return K.toast(`Moved ${act}.`);
        }
        if (act === 'dup') {
          const nid = V.nextQ(f.draft, f.pub);
          if (!nid) return K.toast('The form holds up to 60 extra questions. Delete one to add another.');
          save();
          const i = f.draft.questions.findIndex((x) => x.id === orig.id);
          f.draft.questions.splice(i + 1, 0, { ...V.tidyQ(q), id: nid, label: `${q.label} (copy)` });
          keep(f);
          sh.close();
          draw();
          return K.toast('Question duplicated.');
        }
        if (act === 'del') {
          const before = clone(f.draft);
          f.draft.questions = f.draft.questions.filter((x) => x.id !== orig.id);
          keep(f);
          sh.close();
          draw();
          K.toast('Question deleted from the draft.', () => {
            f.draft = before;
            keep(f);
            draw();
          });
        }
      },
      onClose: () => {
        // a new question closed without Done is left out
        if (isNew && f.draft.questions.some((x) => x.id === orig.id && x.label === '' )) {
          f.draft.questions = f.draft.questions.filter((x) => x.id !== orig.id);
          keep(f);
          draw();
        }
      },
    });
    const read = (el) => {
      const k = el.dataset.qd;
      if (!k) return;
      if (k === 'required') q.required = el.checked;
      else if (k === 'options') q.options = el.value.split('\n');
      else if (k === 'maxWords' || k === 'maxChars') q[k] = el.value ? Math.max(1, Math.round(Number(el.value))) || null : null;
      else q[k] = el.value;
      if (k === 'type') {
        if (V.HAS_OPTS(q.type) && !q.options.length) q.options = ['Option 1'];
        sh.set(V.renderQuestion(q, vm()));
        sh.el.querySelector('#q-type')?.focus();
      }
    };
    sh.el.addEventListener('input', (e) => read(e.target));
    sh.el.addEventListener('change', (e) => e.target.dataset.qd === 'type' || e.target.type === 'checkbox' ? read(e.target) : null);
  };

  const addQ = (f, sec) => {
    const id = V.nextQ(f.draft, f.pub);
    if (!id) return K.toast('The form holds up to 60 extra questions. Delete one to add another.');
    f.draft.questions.push({ id, section: sec, type: 'short', label: '', help: '', options: [], required: true, maxWords: null, maxChars: null, prefill: '' });
    keep(f);
    openQ(f, id, true);
  };

  const publish = (f) => {
    const sh = K.openSheet(V.renderPublish(f, api.apps[f.id] || 0), {
      onAct: async (act) => {
        if (act === 'cancel') return sh.close();
        const next = (f.pub.version || 0) + 1;
        const out = V.publishShape(f.draft, next);
        try {
          await api.publish(f.id, out);
          const c = api.cohorts.find((x) => x.id === f.id);
          c.form = { ...out, publishedAt: new Date().toISOString() };
          made.delete(f.id);
          store.del(key(f.id));
          sh.close();
          draw();
          K.toast(`Version ${next} published.`);
        } catch (e) {
          K.toast(`Could not publish (${e?.code || 'error'}).`);
        }
      },
    });
  };
  const preview = (f) => {
    let step = 0;
    const sh = K.openSheet(V.renderPreview(f, step), {
      wide: true,
      onAct: (act) => {
        step = Math.max(0, Math.min(f.draft.sections.length - 1, step + (act === 'pv-next' ? 1 : -1)));
        sh.set(V.renderPreview(f, step));
        sh.el.querySelector(`[data-act="${act}"]`)?.focus();
      },
    });
  };
  const newForm = () => {
    const vm = { cohorts: api.cohorts, forms: forms() };
    const sh = K.openSheet(V.renderNew(vm), {
      onAct: (act) => {
        if (act === 'cohorts') return location.assign(`/admin-v2/cohorts${location.search}`);
        if (act !== 'make') return;
        const id = sh.el.querySelector('#nf-co').value;
        const from = sh.el.querySelector('#nf-from').value;
        const src = from ? vm.forms.find((f) => f.id === from).pub : V.normForm(clone(api.base));
        const c = api.cohorts.find((x) => x.id === id);
        const pubVersion = c.form ? V.normForm(c.form).version : 0;
        made.add(id);
        store.set(key(id), JSON.stringify({ base: pubVersion, form: { sections: clone(src.sections), questions: clone(src.questions) } }));
        sh.close();
        openForm(id);
        K.toast(`${c.name} form made as a draft. Publish it when it reads right.`);
      },
    });
  };
  const site = (t) => {
    const sh = K.openSheet(V.renderSite(t), {
      onAct: (act) => {
        if (act === 'inbox') location.assign(`/admin-v2/inbox${location.search}#f/${t}`);
        if (act === 'page') window.open(FT[t].page, '_blank', 'noopener');
        sh.close();
      },
    });
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    K.closeMenus(root);
    const act = b.dataset.act;
    const f = cur();
    if (act === 'new') return newForm();
    if (act === 'edit') return openForm(b.dataset.id);
    if (act === 'site') return site(b.dataset.id);
    if (act === 'list') {
      S.open = null;
      history.replaceState(null, '', location.pathname + location.search);
      return draw(true);
    }
    if (!f) return;
    if (act === 'q') return openQ(f, b.dataset.id, false);
    if (act === 'add') return addQ(f, b.dataset.id);
    if (act === 'publish') return publish(f);
    if (act === 'preview') return preview(f);
    if (act === 'discard') {
      const sh = K.openSheet(V.renderConfirm('Discard your changes?', 'The form goes back to the published version. Nothing that applicants see changes. This cannot be undone.', 'Discard'), {
        onAct: (x) => {
          if (x === 'confirm') {
            store.del(key(f.id));
            made.delete(f.id);
            draw();
            K.toast('Changes discarded.');
          }
          sh.close();
        },
      });
    }
  });

  const fromHash = () => {
    const h = location.hash.slice(1);
    if (h === 'new') return newForm();
    const m = /^f-([A-Za-z0-9_-]{1,100})$/.exec(h);
    if (m && api.cohorts.some((c) => c.id === m[1])) openForm(m[1]);
  };
  window.addEventListener('hashchange', fromHash);
  draw();
  api.watch(() => draw(), (e) => {
    root.innerHTML = K.gate('fm-h', 'Forms', e?.code === 'permission-denied' ? 'Reading the forms needs an admin account. Ask an admin.' : 'The forms could not load. Try again in a minute.');
  });
  fromHash();
  const first = forms()[0];
  if (first && ['editor', 'question', 'publish', 'preview'].includes(R.state)) {
    openForm(first.id);
    const f = cur();
    if (R.state === 'question') openQ(f, f.draft.questions[0].id, false);
    if (R.state === 'preview') preview(f);
    if (R.state === 'publish') {
      f.draft.questions[0].label = `${f.draft.questions[0].label}, please`;
      keep(f);
      draw();
      publish(cur());
    }
  }
  if (R.state === 'new') newForm();
  if (R.state === 'site') site('advising');
}
