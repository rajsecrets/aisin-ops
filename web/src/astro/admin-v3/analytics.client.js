// The new Admin (v3), Website analytics: the browser part. Mounts into <div id="analytics-v3"> (analytics.astro).
// The gate and the day counts are admin v2 Analytics' (admin-v2/analytics.client.js): the rules keep analyticsDaily to
// admins, so anyone else is told plainly that this page is for admins. It reads every stored day once
// (firebase-admin-db.js loadAnalytics: one read per counted day, about 30 today) and adds up each period in the browser.
// Applications sent are Firestore aggregation counts (getCountFromServer on applications, by submittedAt): one count for
// the period on screen, and one per month only when the monthly file is saved. No application document is ever read.
// The rules allow it (staff may list applications) and a single field range needs no composite index.
//
// Review states (?mock=1, localhost and the test host only, inbox.kit.js reviewOf):
//   ?mock=1                counting began 20 Oct 2026, as on the live site: 1 year and All years not ready yet
//   &state=years           counts since 1 Apr 2025, so every period opens
//   &state=nosent          applications could not be counted: the path's last step says so
//   &state=loading|empty|error   the three states

import { esc } from '../../static/esc.js';
import { addDays, keyMs } from '../admin-v2/analytics.view.js';
import * as K from '../admin-v2/inbox.kit.js';
import * as C from './analytics.csv.js';
import * as V from './analytics.view.js';
import { setDate } from '../ui/datepick.js';
import { openMenu } from '../ui/ctx.js';

V.useEscape(esc);

const MOCK_NOW = '2026-11-18T15:30:00+05:30';

async function mockApi(R) {
  const today = K.istKey(new Date(MOCK_NOW));
  const docs = R.state === 'empty' ? [] : V.mockDocs(today, R.state === 'years' ? '2025-04-01' : '2026-10-20');
  return {
    mock: true,
    today: () => today,
    async load() {
      if (R.state === 'loading') return new Promise(() => {});
      await K.wait(200);
      if (R.state === 'error') throw { code: 'unavailable' };
      return docs;
    },
    async countSent(a, b) {
      await K.wait(150);
      return R.state === 'nosent' ? null : V.sentOf(V.mockSent(docs), a, b);
    },
  };
}

async function liveApi() {
  const me = await K.liveMe();
  if (!me || me.role !== 'admin') throw { code: 'permission-denied' };
  const DB = await import(/* @vite-ignore */ '/firebase/firebase-admin-db.js');
  const today = () => K.istKey(new Date());
  return {
    mock: false,
    today,
    load: () => DB.loadAnalytics(V.FLOOR, today()),
    // applications sent from India day a to day b, both kept: a count from the server, no documents
    async countSent(a, b) {
      const { db, SDK } = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
      const F = await import(/* @vite-ignore */ `${SDK}/firebase-firestore.js`);
      const q = F.query(F.collection(db, 'applications'), F.where('submittedAt', '>=', F.Timestamp.fromMillis(keyMs(a))), F.where('submittedAt', '<', F.Timestamp.fromMillis(keyMs(addDays(b, 1)))));
      return (await F.getCountFromServer(q)).data().count;
    },
  };
}

export async function boot(root) {
  if (!root) return;
  const R = K.reviewOf(location.search, location.hostname);
  root.innerHTML = V.renderLoading();
  V.afterDraw(null, root);
  const shell = await K.waitShell();
  // the counts are admins only (firestore.rules analyticsDaily), so an operator with the Analytics power is told so plainly
  if (!K.allowed(shell, ['analytics']) || (!R.mock && shell?.me?.role !== 'admin')) {
    root.innerHTML = V.renderAdminsOnly();
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = e?.code === 'permission-denied' ? V.renderAdminsOnly() : V.renderError(e?.code || 'error');
    return;
  }

  const counts = new Map(); // 'from|to' -> applications sent, null when the count failed
  const S = { store: null, key: 'd14', custom: null, compare: false, open: { pages: false, refs: false }, vm: null, at: -1 };
  const doc = root.ownerDocument;
  const draw = () => {
    const first = V.build(S.store, { key: S.key, today: api.today(), compare: S.compare, mock: api.mock, custom: S.custom, open: S.open });
    const ck = `${first.start}|${first.end}`;
    S.vm = counts.has(ck) ? V.build(S.store, { key: S.key, today: api.today(), compare: S.compare, mock: api.mock, custom: S.custom, open: S.open, sentCount: counts.get(ck) }) : first;
    S.key = S.vm.key;
    if (S.vm.state === 'normal' && !counts.has(ck)) countFor(first.start, first.end).then(() => {
      if (S.vm && `${S.vm.start}|${S.vm.end}` === ck) draw();
    });
    S.at = -1;
    root.innerHTML = V.renderPage(S.vm);
    V.afterDraw(S.vm, root);
    wireChart();
  };
  const load = async () => {
    root.innerHTML = V.renderLoading();
    V.afterDraw(null, root);
    try {
      S.store = V.storeOf(await api.load());
      draw();
    } catch (e) {
      root.innerHTML = V.renderError(e?.code || 'error');
      V.afterDraw(null, root);
    }
  };

  // pointing at the line, by mouse, touch or the arrow keys: one guide line and one small label
  function wireChart() {
    const svg = root.querySelector('.ax-an-chart svg');
    const tip = root.querySelector('.ax-an-tip');
    const read = root.querySelector('#ax-an-read');
    if (!svg || !tip) return;
    const g = V.geometry(S.vm);
    const gd = svg.querySelector('.ax-an-gd');
    const hide = () => {
      tip.hidden = true;
      gd.setAttribute('opacity', '0');
    };
    const show = (i, say) => {
      S.at = i;
      const r = svg.getBoundingClientRect();
      const x = g.x(i).toFixed(1);
      gd.setAttribute('x1', x);
      gd.setAttribute('x2', x);
      gd.setAttribute('opacity', '1');
      tip.innerHTML = V.tipHtml(S.vm, i);
      tip.hidden = false;
      tip.style.left = `${Math.max(80, Math.min(r.width - 80, (g.x(i) / g.W) * r.width))}px`;
      if (say && read) read.textContent = tip.innerText.replace(/\s*\n\s*/g, ', ');
    };
    const point = (e) => {
      const r = svg.getBoundingClientRect();
      if (r.width) show(Math.max(0, Math.min(g.n - 1, Math.round(((e.clientX - r.left) / r.width) * (g.n - 1)))), false);
    };
    svg.addEventListener('pointermove', point);
    svg.addEventListener('pointerdown', point);
    svg.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') hide();
    });
    svg.addEventListener('focus', () => show(S.at >= 0 ? S.at : g.n - 1, true));
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      const at = S.at < 0 ? g.n : S.at;
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: g.n - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      show(Math.max(0, Math.min(g.n - 1, to)), true);
    });
  }

  // one count per range, asked once; a failed count is kept as null (the page says it could not be counted)
  const pending = new Map();
  function countFor(a, b) {
    const k = `${a}|${b}`;
    if (counts.has(k)) return Promise.resolve(counts.get(k));
    if (!pending.has(k))
      pending.set(
        k,
        api
          .countSent(a, b)
          .then((n) => (Number.isFinite(n) ? n : null))
          .catch((e) => {
            console.warn('Applications sent could not be counted', e?.code || e?.message || e);
            return null;
          })
          .then((n) => {
            counts.set(k, n);
            pending.delete(k);
            return n;
          }),
      );
    return pending.get(k);
  }

  // the More menu (Compare and the export files) and the Custom dates
  const byId = (id) => doc.getElementById(id);
  const setMenu = (open, focus = false) => {
    const m = byId('ax-an-menu');
    const b = doc.querySelector('#ax-an-bar [data-more]');
    if (!m || !b) return;
    m.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    if (open && focus) m.querySelector('button:not([disabled])')?.focus();
  };
  const setPop = (open) => {
    const p = byId('ax-an-cpop');
    const b = doc.querySelector('#ax-an-bar [data-period="custom"]');
    if (!p || !b) return;
    p.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    if (open) {
      const f = byId('ax-an-from');
      const t = byId('ax-an-to');
      if (f && !f.value && S.vm) setDate(f, S.vm.start, { quiet: true });
      if (t && !t.value && S.vm) setDate(t, S.vm.end, { quiet: true });
      f?.focus();
    }
  };
  const apply = () => {
    const from = byId('ax-an-from')?.value || '';
    const to = byId('ax-an-to')?.value || '';
    const err = V.customError(from, to, S.store?.first, api.today());
    const box = byId('ax-an-cerr');
    if (err) {
      if (box) {
        box.textContent = err;
        box.hidden = false;
      }
      return;
    }
    S.key = 'custom';
    S.custom = { from, to };
    S.compare = false;
    draw();
    doc.querySelector('#ax-an-bar [data-period="custom"]')?.focus();
  };
  const save = async (kind) => {
    if (!S.vm || S.vm.state !== 'normal') return;
    const vm = S.vm;
    const name = C.fileName(kind, vm);
    let monthly = null;
    if (kind === 'months') {
      const ranges = C.monthRanges(S.store, vm.today);
      await Promise.all(ranges.map((r) => countFor(r.from, r.to)));
      monthly = new Map(ranges.map((r) => [`${r.from}|${r.to}`, counts.get(`${r.from}|${r.to}`)]));
      if ([...monthly.values()].every((n) => n === null)) monthly = null; // none could be counted: leave the column out
    }
    K.downloadCsv(C.rowsFor(kind, S.store, vm, monthly), name);
    const said = byId('ax-an-saved');
    if (said) said.textContent = `Saved ${name}`;
  };

  // the toolbar lives in the frame, outside the page, so its taps are heard on the document
  doc.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t?.closest('#ax-an-bar, .pt-cal')) {
      setMenu(false);
      setPop(false);
      if (t?.closest('[data-retry]') && root.contains(t)) load();
      // Show all, or Show fewer, in one of the two lists
      const all = t?.closest('[data-all]');
      if (all && root.contains(all) && all.dataset.all in S.open) {
        const which = all.dataset.all;
        S.open[which] = !S.open[which];
        draw();
        root.querySelector(`[data-all="${which}"]`)?.focus();
      }
      return;
    }
    if (t.closest('#ax-an-cpop')) {
      if (t.closest('[data-custom-apply]')) apply();
      return;
    }
    // the phone capsule: the same periods as a menu; a pick taps that period's own button (Custom opens its dates)
    const pick = t.closest('[data-anpick]');
    if (pick) {
      const list = [...doc.querySelectorAll('#ax-an-bar [data-period]:not([disabled])')];
      const r = pick.getBoundingClientRect();
      openMenu(r.left, r.bottom + 4, list.map((b, i) => ({ key: String(i), label: (b.getAttribute('aria-pressed') === 'true' ? '\u2713 ' : '') + b.textContent })), (k) => list[Number(k)]?.click(), { back: pick, doc });
      return;
    }
    const per = t.closest('[data-period]');
    if (per && !per.disabled) {
      setMenu(false);
      if (per.dataset.period === 'custom') return setPop(byId('ax-an-cpop')?.hidden ?? false);
      setPop(false);
      if (per.dataset.period !== S.key) {
        S.key = per.dataset.period;
        S.compare = false;
        draw();
      }
      return;
    }
    if (t.closest('[data-compare]:not([disabled])')) {
      setPop(false);
      S.compare = !S.compare;
      draw(); // the menu is drawn again, closed
      doc.querySelector('#ax-an-bar [data-more]')?.focus();
      return;
    }
    if (t.closest('[data-more]:not([disabled])')) {
      setPop(false);
      setMenu(byId('ax-an-menu')?.hidden ?? false, e.detail === 0);
      return;
    }
    const f = t.closest('[data-file]:not([disabled])');
    if (f) {
      setMenu(false);
      save(f.dataset.file);
      doc.querySelector('#ax-an-bar [data-more]')?.focus();
    }
  });
  doc.addEventListener('keydown', (e) => {
    const pop = byId('ax-an-cpop');
    if (pop && !pop.hidden) {
      if (e.key === 'Escape') {
        setPop(false);
        doc.querySelector('#ax-an-bar [data-period="custom"]')?.focus();
      } else if (e.key === 'Enter' && pop.contains(e.target) && e.target.tagName === 'INPUT') apply();
      return;
    }
    const m = byId('ax-an-menu');
    if (!m || m.hidden) return;
    if (e.key === 'Escape') {
      setMenu(false);
      doc.querySelector('#ax-an-bar [data-more]')?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...m.querySelectorAll('button:not([disabled])')];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(doc.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });

  await load();
}
