// People gallery (Community): the browser side. Draws with people-gallery.view.js, decides with people-gallery.model.js.
// LIVE: signs in through /firebase/firebase-auth.js and reads with people-gallery.data.js (opted in profiles only).
// Sample (off on aisafetyindia.org): ?mock=1, plus &consent=start|end to show the consent card and
// &sim=normal|check|paused|cap to show a state without waiting for it.
//
// Client protections (deterrents; the real limits are on the server, docs/build/PEOPLE-PROTECTION-RULES.md):
//   a faint per-viewer watermark, the page blurs while the window is in the background, print and save are off,
//   links show only on click and count toward the daily cap, and automation signals lead to a check, then a pause.
import { closeMenu, bindMenu, openMenu } from '../ui/ctx.js';
import { upgradeFaces } from '../ui/face.js';
import { mountPeek } from '../ui/peek.js';
import { showToast } from '../ui/toast.js';
import * as M from './people-gallery.model.js';
import { firestoreStore } from './people-gallery.data.js';
import { SAMPLE_CONSENT, SAMPLE_LINK_OPENS, SAMPLE_ME, SAMPLE_PEOPLE, SAMPLE_VIEWERS } from './people-gallery.mock.js';
import * as V from './people-gallery.view.js';

const LIVE_HOST = /^((www|app)\.)?aisafetyindia\.(org|com)\.?$/i;
export { SAMPLE_CONSENT };

const zoneOf = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
};

/** The day's count of opens and reveals, mirrored in this browser (the server keeps the one that counts). */
export function capStore(uid, zone, ls = globalThis.localStorage) {
  const key = () => `aisin-pg:${uid}:${M.dayKey(Date.now(), zone)}`;
  return {
    get() {
      try {
        return Math.max(0, Number(ls?.getItem(key())) || 0);
      } catch {
        return 0;
      }
    },
    add() {
      const n = this.get() + 1;
      try {
        ls?.setItem(key(), String(n));
      } catch {}
      return n;
    },
  };
}

async function liveSource() {
  const A = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const user = await new Promise((res) => {
    const off = A.auth.onAuthStateChanged((u) => {
      off();
      res(u);
    });
  });
  if (!user) return { signin: true };
  const [fs, F] = await Promise.all([import(/* @vite-ignore */ `${A.SDK}/firebase-firestore.js`), import(/* @vite-ignore */ `${A.SDK}/firebase-functions.js`)]);
  const fns = F.getFunctions(A.app, 'asia-south1');
  if (A.EMULATOR) F.connectFunctionsEmulator(fns, location.hostname, 5001);
  const call = async (name, data) => (await F.httpsCallable(fns, name, { timeout: 20000 })(data)).data;
  const store = firestoreStore({ db: A.db, fs, uid: user.uid, call });
  const mine = await store.mine();
  if (!mine.member) return { notMember: true };
  const g = await store.group().catch(() => ({ groupId: '', cohortId: '' }));
  const [people, viewers] = await Promise.all(mine.paused ? [[], []] : [store.people(g.groupId), store.viewers().catch(() => [])]);
  // the name is the one on the member record (galleryAccess.name, written by the server): the rules refuse any other (S9)
  const me = { uid: user.uid, name: mine.name || user.displayName || mine.profile?.name || 'A member', number: '', groupId: g.groupId, groupName: mine.profile?.groupName || '', cohortId: g.cohortId, cohortName: '', photo: user.photoURL || '' };
  const base = mine.profile || { uid: user.uid, name: me.name, groupId: g.groupId, fields: {}, tracks: [], open: [], exp: [], foc: [] };
  if (mine.name) base.name = mine.name;
  base.link = mine.link;
  return {
    me, people, store, viewers, linkOpens: [],
    my: { who: mine.profile?.visibility || 'nobody', paused: !!mine.profile?.paused },
    mine: base,
    paused: mine.paused,
    consent: mine.consent ? null : 'start',
  };
}

function sampleSource(q) {
  const people = SAMPLE_PEOPLE.map((p) => ({ ...p, fields: { ...p.fields }, link: M.safeLink(p.link) }));
  const mine = people.find((p) => p.uid === SAMPLE_ME.uid);
  const c = q.get('consent');
  return { me: { ...SAMPLE_ME }, people, store: null, viewers: SAMPLE_VIEWERS, linkOpens: SAMPLE_LINK_OPENS, my: { who: mine.visibility, paused: false }, mine, paused: false, consent: c === 'start' || c === 'end' ? c : null };
}

export async function start(root) {
  if (!root) return;
  const q = new URLSearchParams(location.search);
  const mock = !LIVE_HOST.test(location.hostname) && q.get('mock') === '1';
  const sim = mock ? q.get('sim') : null;
  const zone = zoneOf();
  root.innerHTML = V.messageHtml('Community', 'Loading the people who chose to be found');

  let src;
  try {
    src = mock ? sampleSource(q) : await liveSource();
  } catch {
    root.innerHTML = V.messageHtml('Community', 'Community could not load. Try again in a minute.');
    return;
  }
  if (src.notMember) {
    root.innerHTML = V.messageHtml('Community', 'Community is for members of a cohort, a hub or a hackathon. It opens for you when you join one.');
    return;
  }
  if (src.signin) {
    root.innerHTML = V.messageHtml('Community', 'Sign in to see the people in the community.');
    return;
  }

  const { me, store } = src;
  const cap = capStore(me.uid, zone);
  const S = { f: {}, rules: false, revealed: new Set(), viewed: new Set(), opens: [], inputs: 0, failed: false, passed: sim === 'normal', env: mock ? [] : M.envSignals(navigator, window), simUsed: sim === 'cap' ? M.DAY_CAP : null };
  const used = () => S.simUsed ?? cap.get();
  const find = (id) => src.people.find((p) => p.uid === id);
  // the person check guards the live page only: the sample never asks (a test browser reads as automated)
  const state = () => M.pageState({ mock, sim, paused: src.paused, env: S.env, behaviour: M.behaviourSignals(S.opens, S.inputs), failed: S.failed, passed: S.passed });
  const vm = () => ({ me, f: S.f, rules: S.rules, left: M.leftToday(used()), stamp: M.stampOf(me, Date.now(), zone), list: M.galleryOf(src.people, me, S.f), revealed: S.revealed, viewers: src.viewers, linkOpens: src.linkOpens, my: src.my, mine: src.mine });

  const peek = mountPeek({
    label: 'Profile',
    keys: () => M.galleryOf(src.people, me, S.f).map((p) => p.uid),
    render: (id) => (find(id) ? V.profileHtml(find(id), vm()) : ''),
    rowSelector: '.pg-card',
    onShow: (id) => {
      counted(id);
      upgradeFaces(peek.el);
    },
  });
  peek.el.classList.add('pg-peek');

  // ----- drawing -----
  let layer = null;
  function draw(keepFocus = null) {
    const st = state();
    if (st === 'paused') {
      peek.close?.();
      root.innerHTML = `<div class="pg-wrap">${V.pausedHtml(M.pausedWhy(S.env, M.behaviourSignals(S.opens, S.inputs)))}</div>`;
      if (!layer || layer.dataset.kind !== 'appeal') closeLayer();
      return;
    }
    root.innerHTML = V.galleryHtml(vm());
    upgradeFaces(root);
    fitPills(root);
    if (keepFocus) {
      const el = root.querySelector(keepFocus.sel);
      if (el) {
        el.focus({ preventScroll: true });
        if (keepFocus.caret != null) el.setSelectionRange?.(keepFocus.caret, keepFocus.caret);
      }
    }
    if (st === 'check' && !layer) openLayer('check', V.checkHtml());
  }

  // ----- opening a profile and revealing a link: each counts toward today's cap -----
  function spend() {
    if (M.leftToday(used()) <= 0) {
      showToast(`You have opened ${M.DAY_CAP} profiles and links today. More tomorrow. This keeps members safe from copying.`);
      return false;
    }
    if (S.simUsed != null) S.simUsed++;
    else cap.add();
    S.opens.push(Date.now());
    return true;
  }
  function counted(id) {
    // every new profile counts once per session, also the ones the peek's own Up and Down (J, K) step to
    if (id === me.uid || S.viewed.has(id)) return;
    if (!spend()) return peek.close();
    S.viewed.add(id);
    const p = find(id);
    if (p) p.views = (Number(p.views) || 0) + 1;
    // the rules take the viewer's name from their own profile (S11), so only a member with a profile leaves a view row
    if (src.my.who !== 'nobody') store?.view(p, me.name).catch(() => {});
    afterSpend();
  }
  function openPerson(id, el) {
    if (state() !== 'normal') return draw();
    if (id !== me.uid && !S.viewed.has(id) && M.leftToday(used()) <= 0) return spend();
    peek.open(id, el);
  }
  function afterSpend() {
    const n = root.querySelector('[data-left]');
    if (n) n.textContent = String(M.leftToday(used()));
    if (state() !== 'normal' || M.leftToday(used()) <= 0) draw();
  }
  async function reveal(id) {
    const p = find(id);
    if (!p || S.revealed.has(id) || state() !== 'normal') return;
    if (!spend()) return;
    if (store) {
      try {
        const l = await store.reveal(p);
        if (!l) throw { code: 'empty' };
        p.link = l;
      } catch {
        showToast('Links open through the server, which is not switched on yet. Nothing was counted.');
        return;
      }
    }
    S.revealed.add(id);
    afterSpend();
    if (peek.current === id) peek.refresh();
  }

  // ----- dialogs: consent, my profile, the check, the appeal, a report -----
  function openLayer(kind, html) {
    closeLayer();
    layer = document.createElement('div');
    layer.className = 'pg-layer';
    layer.dataset.kind = kind;
    layer.innerHTML = html;
    document.body.appendChild(layer);
    upgradeFaces(layer);
    (layer.querySelector('[aria-checked="true"], textarea, input, .pg-main') || layer.querySelector('button'))?.focus();
    layer.addEventListener('click', onLayer);
    layer.addEventListener('change', onLayerChange);
  }
  function closeLayer() {
    if (!layer) return;
    layer.remove();
    layer = null;
  }
  let pick = null;
  function consent(moment) {
    pick = src.my.who === 'nobody' && !src.mine?.visibility ? 'everyone' : src.my.who;
    openLayer('consent', V.consentHtml(moment, vm(), pick));
  }
  const whoSaid = (w) => (w === 'nobody' ? 'Hidden from everyone' : w === 'group' ? 'Only your group sees you' : 'Everyone in the community can find you');
  async function setWho(who, moment) {
    const was = src.my.who;
    src.my.who = who;
    if (src.mine) src.mine.visibility = who;
    upsertMine();
    try {
      await store?.choose(who, moment, me.cohortId, src.mine);
    } catch (e) {
      src.my.who = was;
      if (src.mine) src.mine.visibility = was;
      upsertMine();
      draw();
      return showToast(`Not saved (${e?.code || 'error'}).`);
    }
    draw();
    showToast(whoSaid(who), { undo: store ? null : () => setWho(was, moment) });
  }
  function upsertMine() {
    const i = src.people.findIndex((p) => p.uid === me.uid);
    if (src.mine && src.my.who !== 'nobody' && !src.my.paused) {
      const p = { ...src.mine, visibility: src.my.who, paused: false };
      if (i >= 0) src.people[i] = p;
      else src.people.push(p);
    } else if (i >= 0) src.people[i] = { ...src.people[i], visibility: src.my.who, paused: !!src.my.paused };
  }
  function onLayer(e) {
    if (e.target === layer && layer.dataset.kind !== 'check') return closeLayer();
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'shut') return closeLayer();
    if (b.dataset.pick) {
      pick = b.dataset.pick;
      layer.querySelectorAll('[data-pick]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      layer.querySelector('[data-prev]').innerHTML = V.previewHtml(vm(), pick);
      upgradeFaces(layer);
      return;
    }
    if (act === 'consent-save') {
      closeLayer();
      return setWho(pick, b.dataset.moment || 'start');
    }
    if (b.dataset.who) {
      layer.querySelectorAll('[data-who]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      setWho(b.dataset.who, 'settings').then(() => refreshSheet());
      return;
    }
    if (act === 'pass') {
      if (!layer.querySelector('#pg-ck')?.checked) {
        S.failed = true;
        closeLayer();
        return draw();
      }
      S.passed = true;
      closeLayer();
      return draw();
    }
    if (act === 'appeal-send') {
      const t = layer.querySelector('#pg-ap')?.value.trim() || '';
      if (!t) return layer.querySelector('#pg-ap')?.focus();
      closeLayer();
      (store ? store.appeal(t) : Promise.resolve()).then(
        () => showToast('Sent. Maithili usually replies within a day.'),
        () => showToast('Not sent. Try again in a minute.'),
      );
      return;
    }
    if (act === 'report-send') {
      const why = layer.querySelector('input[name="pg-rp"]:checked')?.value || V.REPORT_WHY[0];
      const p = find(b.dataset.id);
      closeLayer();
      (store && p ? store.report(p, why) : Promise.resolve()).then(
        () => showToast('Thanks. Maithili will look at it within a day. They are not told who reported.'),
        () => showToast('Not sent. Try again in a minute.'),
      );
    }
  }
  function refreshSheet() {
    if (layer?.dataset.kind !== 'sheet') return;
    const prev = layer.querySelector('[data-prev]');
    const tmp = document.createElement('div');
    tmp.innerHTML = V.sheetHtml(vm());
    prev.innerHTML = tmp.querySelector('[data-prev]').innerHTML;
    upgradeFaces(prev);
  }
  function onLayerChange(e) {
    const t = e.target;
    if (t.dataset.field && src.mine) {
      src.mine.fields = { ...src.mine.fields, [t.dataset.field]: t.checked };
      upsertMine();
      store?.saveProfile(src.mine, src.my.who)?.catch(() => showToast('Not saved. Try again in a minute.'));
      refreshSheet();
      draw();
    }
    if (t.hasAttribute('data-pause')) {
      src.my.paused = t.checked;
      if (src.mine) src.mine.paused = t.checked;
      upsertMine();
      // the pause is saved on the profile, so lists leave it out (S21); before, it changed this screen only
      store?.saveProfile(src.mine, src.my.who)?.catch(() => showToast('Not saved. Try again in a minute.'));
      refreshSheet();
      draw();
      showToast(t.checked ? 'Profile paused' : 'Profile visible again');
    }
    if (t.id === 'pg-link' && src.mine) {
      const l = M.safeLink(t.value);
      if (t.value.trim() && !l) return showToast('That link does not look right. Try linkedin.com/in/your-name.');
      src.mine.link = l;
      store?.saveLink(l).catch(() => showToast('Not saved. Try again in a minute.'));
      showToast(l ? 'Link saved' : 'Link removed');
    }
  }

  // ----- clicks, keys, menus -----
  root.addEventListener('click', (e) => {
    const card = e.target.closest('.pg-card');
    if (card) return openPerson(card.dataset.row, card);
    const b = e.target.closest('[data-act], [data-fm]');
    if (!b) return;
    if (b.dataset.fm) return filterMenu(b);
    const act = b.dataset.act;
    if (act === 'rules') {
      S.rules = !S.rules;
      return draw({ sel: '[data-act="rules"]' });
    }
    if (act === 'me') return openLayer('sheet', V.sheetHtml(vm()));
    if (act === 'appeal') return openLayer('appeal', V.appealHtml());
  });
  root.addEventListener('keydown', (e) => {
    const card = e.target.closest?.('.pg-card');
    if (card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openPerson(card.dataset.row, card);
    }
  });
  let qT = 0;
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'pg-q') return;
    S.f.q = e.target.value.slice(0, 80);
    clearTimeout(qT);
    const caret = e.target.selectionStart;
    qT = setTimeout(() => draw({ sel: '#pg-q', caret }), 120);
  });
  peek.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act="reveal"]');
    if (b && !b.disabled) reveal(b.dataset.id);
  });
  function filterMenu(btn) {
    const key = btn.dataset.fm;
    const vals = M.filterValues(src.people, me, key);
    const r = btn.getBoundingClientRect();
    openMenu(r.left, r.bottom + 6, [{ key: '', label: 'Any' }, '-', ...vals.map((v) => ({ key: v, label: v }))], (v) => {
      S.f[key] = v || '';
      draw({ sel: `[data-fm="${key}"]` });
    }, { back: btn });
  }
  bindMenu(root, '.pg-card', (el) => {
    const id = el.dataset.row;
    const you = id === me.uid;
    return you ? [{ key: 'open', label: 'Open profile' }, { key: 'me', label: 'My profile and privacy' }] : [{ key: 'open', label: 'Open profile' }, { key: 'reveal', label: 'Connect', disabled: !find(id)?.link && !find(id)?.hasLink }, '-', { key: 'report', label: 'Report', danger: true }];
  }, (k, el) => {
    const id = el.dataset.row;
    if (k === 'open') return openPerson(id, el);
    if (k === 'me') return openLayer('sheet', V.sheetHtml(vm()));
    if (k === 'reveal') {
      openPerson(id, el);
      return reveal(id);
    }
    if (k === 'report' && find(id)) return openLayer('report', V.reportHtml(find(id)));
  });

  // ----- protections -----
  const veil = (on) => document.documentElement.classList.toggle('pg-veil', on);
  window.addEventListener('blur', () => veil(true));
  window.addEventListener('focus', () => veil(false));
  document.addEventListener('visibilitychange', () => veil(document.visibilityState === 'hidden'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && layer && layer.dataset.kind !== 'check') return closeLayer();
    const k = String(e.key).toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'p' || k === 's')) {
      e.preventDefault();
      showToast('Printing and saving are turned off on Community, to keep members safe.');
    }
  }, true);
  window.addEventListener('beforeprint', () => showToast('Printing is turned off on Community, to keep members safe.'));
  const guarded = (t) => t?.closest?.('.pg-wrap, .pg-peek') && !t.closest('input, textarea');
  document.addEventListener('copy', (e) => {
    if (guarded(e.target) || guarded(document.getSelection()?.anchorNode?.parentElement)) {
      e.preventDefault();
      showToast('Copying is turned off on Community. Use Connect to reach someone.');
    }
  });
  document.addEventListener('dragstart', (e) => {
    if (guarded(e.target)) e.preventDefault();
  });
  document.addEventListener('contextmenu', (e) => {
    // the kit's own menu opens on cards; nowhere else on the page offers Save image or Copy
    if (guarded(e.target) && !e.target.closest('.pg-card')) e.preventDefault();
  });
  const input = () => {
    S.inputs++;
  };
  for (const t of ['pointermove', 'wheel', 'keydown', 'touchstart']) window.addEventListener(t, input, { passive: true, capture: true });

  // ----- go -----
  draw();
  if (src.consent && state() === 'normal') consent(src.consent);
  // a signal may arrive after load (an agent attaching later): look again now and then
  setInterval(() => {
    const env = M.envSignals(navigator, window);
    if (env.join() !== S.env.join()) {
      S.env = env;
      draw();
    }
  }, 5000);
  return { draw, close: () => closeMenu() };
}

/** Pill rows show every pill (never "+N"); they wrap, and a pill too long for the card is cut with its full text as a title. */
export function fitPills(root) {
  for (const t of root.querySelectorAll('.pg-pills .pt-tag')) {
    if (t.scrollWidth > t.clientWidth + 1) t.title = t.textContent;
    else t.removeAttribute('title');
  }
}
