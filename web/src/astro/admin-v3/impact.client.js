// The new Admin (v3), Impact: the browser part. Mounts into <div id="impact-v3"> (impact.astro).
// The page asks a source for three things (impact.view.js lists them): cohorts(), hackathons(), alumni().
//   ?mock=1   the sample source (impact.mock.js): the approved mockup's numbers. States: &state=loading|empty|error.
//   live      this file's liveSource: only what the app already stores and already reads elsewhere.
//             Cohorts, names, year, week: the cohort records the shell already read (window.aisinShell.cohorts).
//             Applied and Accepted: server counts on applications (getCountFromServer, as analytics.client.js does,
//             no document is read). Started: a count on members. Finished: a count on certificates, closed cohorts only.
//             A count of 0 is a number that is not stored: null, drawn quietly. A read the rules refuse, or that
//             fails, is marked failed: that whole step is then "Not known yet" and "not yet" in the file's total.
//             Hackathons and the 6 and 12 month answers are not stored anywhere yet, so the live source answers with none.
// Nothing here writes anything. The file is made in the browser from what is on screen (impact.view.js csvRows).
// The gate: an admin, or an operator with the Analytics power on all cohorts (V.orgWide); the rules decide what each count may read.

import { esc } from '../../static/esc.js';
import * as K from '../admin-v2/inbox.kit.js';
import * as V from './impact.view.js';
import { bindMenu, copyWithToast, openMenu } from '../ui/ctx.js';

V.useEscape(esc);

const MESSAGES = {
  power: 'This page needs the Analytics power. Ask an admin.',
  load: 'The numbers could not load. Check your connection and try again.',
};

/** The live source. shell: window.aisinShell (its cohorts). */
export function liveSource(shell, { now = () => Date.now() } = {}) {
  const list = V.startedCohorts(shell?.cohorts);
  return {
    mock: false,
    async cohorts() {
      const { db, SDK } = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
      const F = await import(/* @vite-ignore */ `${SDK}/firebase-firestore.js`);
      // one count, from the server; a refused or failed read is a number that is not stored
      // a refused or failed read is marked in counts.failed, so the page can tell it from a number that is not stored
      const count = async (p, counts) => {
        try {
          const q = F.query(F.collection(db, p.coll), ...p.where.map(([f, op, v]) => F.where(f, op, v)));
          counts[p.key] = (await F.getCountFromServer(q)).data().count;
        } catch (e) {
          console.warn('Impact: a count could not be read', p.coll, e?.code || e?.message || e);
          counts.failed.push(p.key);
        }
      };
      const at = now();
      return Promise.all(
        list.map(async (c) => {
          const counts = { failed: [] };
          await Promise.all(V.countPlan(c).map((p) => count(p, counts)));
          return V.cohortRecord(c, counts, at);
        }),
      );
    },
    // nothing stores a hackathon's numbers or the alumni answers yet
    async hackathons() {
      return [];
    },
    async alumni() {
      return {};
    },
  };
}

export async function boot({ esc: escFn = esc, root = document.getElementById('impact-v3'), loc = location } = {}) {
  if (!root) return;
  V.useEscape(escFn);
  const doc = root.ownerDocument;
  const R = K.reviewOf(loc.search, loc.hostname);
  root.innerHTML = V.renderLoading();
  V.afterDraw(null, root);
  const shell = await K.waitShell();
  // an org-wide page: an admin, or an operator whose Analytics power covers all cohorts (never the one cohort selected)
  if (!V.orgWide(shell?.me)) {
    root.innerHTML = V.renderMessage(MESSAGES.power);
    return;
  }
  const source = R.mock ? (await import('./impact.mock.js')).mockSource(R) : liveSource(shell);
  const S = { model: null, vm: null, period: 'all', showAll: false };
  const byId = (id) => doc.getElementById(id);

  // ---- the toast: stays until a click elsewhere, never on a timer ----
  const toastEl = () => {
    let t = byId('ax-im-toast');
    if (!t) {
      t = doc.createElement('div');
      t.id = 'ax-im-toast';
      t.className = 'ax-im-toast';
      t.setAttribute('role', 'status');
      t.setAttribute('aria-live', 'polite');
      doc.body.append(t);
    }
    return t;
  };
  const say = (text) => {
    const t = toastEl();
    t.textContent = text;
    t.classList.add('on');
  };
  const hideToast = () => byId('ax-im-toast')?.classList.remove('on');

  // ---- drawing: the bars glide from where they were to where they go ----
  function draw(move) {
    const was = {};
    root.querySelectorAll('.ax-im-st').forEach((r) => {
      was[r.dataset.k] = r.querySelector('.t i')?.style.width || '0%';
    });
    S.vm = V.impactVm(S.model, { period: S.period, showAll: S.showAll, mock: source.mock });
    S.period = S.vm.period.id;
    root.innerHTML = V.renderPage(S.vm);
    V.afterDraw(S.vm, root);
    root.querySelectorAll('.ax-im-st .t i').forEach((bar) => {
      const to = `${bar.dataset.w}%`;
      bar.style.width = was[bar.closest('.ax-im-st').dataset.k] || '0%';
      void bar.offsetWidth;
      requestAnimationFrame(() => {
        bar.style.width = to;
      });
    });
    if (move)
      for (const el of [byId('ax-im-aft'), root.querySelector('.ax-im-hk')]) {
        if (!el) continue;
        el.classList.remove('fade');
        void el.offsetWidth;
        el.classList.add('fade');
      }
  }

  async function load() {
    root.innerHTML = V.renderLoading();
    V.afterDraw(null, root);
    try {
      const [cohorts, hackathons, alumni] = await Promise.all([
        source.cohorts(),
        source.hackathons().catch(() => []),
        source.alumni().catch(() => ({})),
      ]);
      S.model = V.modelOf({ cohorts, hackathons, alumni, meta: source.meta });
      if (!S.model.cohorts.length) {
        root.innerHTML = V.renderEmpty();
        V.afterDraw(null, root);
        return;
      }
      draw(false);
    } catch (e) {
      console.warn('Impact could not load', e?.code || e?.message || e);
      root.innerHTML = V.renderMessage(MESSAGES.load, true);
      V.afterDraw(null, root);
    }
  }

  // ---- the period menu (in the toolbar, so its taps are heard on the document) ----
  const menu = () => byId('ax-im-menu');
  const btn = () => byId('ax-im-per');
  const isOpen = () => !!menu() && !menu().hidden;
  function pop(on, back) {
    const m = menu();
    const b = btn();
    if (!m || !b) return;
    m.hidden = !on;
    b.setAttribute('aria-expanded', String(on));
    if (on) (m.querySelector('[aria-checked="true"]') || m.querySelector('button'))?.focus();
    else if (back) b.focus();
  }

  function save() {
    if (!S.model || !S.vm) return;
    const name = V.csvName(S.vm.period.name);
    K.downloadCsv(V.csvRows(S.model, S.period), name);
    say(`Saved ${name} (CSV)`);
  }

  doc.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const toast = byId('ax-im-toast');
    if (!(toast && toast.contains(t)) && !t.closest('#ax-im-export, .pt-menu')) hideToast(); // the More menu's Export CSV keeps its toast too
    if (t.closest('#ax-im-per')) {
      pop(!isOpen(), false);
      return;
    }
    const pick = t.closest('#ax-im-menu [data-p]');
    if (pick && S.model) {
      S.period = pick.dataset.p;
      S.showAll = false;
      draw(true); // the toolbar is drawn again, menu closed, focus kept on the period button
      return;
    }
    if (!t.closest('.ax-im-perwrap')) pop(false, false);
    if (t.closest('#ax-im-export')) return save();
    const more = t.closest('#ax-im-more');
    if (more) {
      const r = more.getBoundingClientRect();
      openMenu(r.right, r.bottom + 4, [{ key: 'csv', label: 'Export CSV' }], (k) => k === 'csv' && save(), { back: more, doc });
      return;
    }
    if (t.closest('[data-retry]') && root.contains(t)) return load();
    const all = t.closest('#ax-im-all');
    if (all && root.contains(all)) {
      S.showAll = !S.showAll;
      byId('ax-im-fold')?.classList.toggle('open', S.showAll);
      all.setAttribute('aria-expanded', String(S.showAll));
      all.textContent = S.showAll ? 'Show fewer' : `Show ${all.dataset.n} more`;
    }
  });
  // right click a row (audit 25 Nov): copy it as words, copy it as a spreadsheet row, or save the whole report
  const parts = (row) => [...row.querySelectorAll('.nm, .q, .v, .c')].map((el) => el.textContent.trim()).filter(Boolean);
  bindMenu(
    root,
    '.ax-im-st, .ax-im-al, .ax-im-hr:not(.tot)',
    () => [{ key: 'copy', label: 'Copy' }, { key: 'row', label: 'Copy as a table row' }, '-', { key: 'csv', label: 'Save the report (CSV)', disabled: !S.model }],
    (key, row) => {
      if (key === 'copy') return copyWithToast(row.getAttribute('aria-label') || parts(row).join(', '), 'Copied');
      if (key === 'row') return copyWithToast(parts(row).join('\t'), 'Copied as a table row');
      if (key === 'csv') return save();
    },
    { doc },
  );
  doc.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    if (e.key === 'Escape') {
      pop(false, true);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...menu().querySelectorAll('button')];
    const i = items.indexOf(doc.activeElement);
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  });

  await load();
}
