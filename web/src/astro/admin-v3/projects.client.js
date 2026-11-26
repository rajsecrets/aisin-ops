// The new Admin (v3), Projects: the browser part. Mounts into <div id="projects-v3"> (pages/admin-v3/projects.astro).
// The drawing and the rules are projects.view.js; this file asks a source for the data, listens, and does the work only a
// browser can: the window of table rows on scroll, the side panel, the right-click menus, drag on the board, the sheets.
//
// The source:
//   review mode (?mock=1 on a test host, K.reviewOf)   projects.mock.js (dynamic import): the sample, changes in memory
//   live                                               liveSource() below: reads the `projects` collection and the
//                                                      People who opted in to help only if they exist; the reads come
//                                                      from projects/{id}/reads/{uid} (one document per reader, never a
//                                                      map on the project, firestore.rules S8) and a read is the only
//                                                      write (ADMIN-V3-BACKEND-PLAN.md 1.9 lists the rest)
// Calls: load() -> { projects, helpers, readers, sources, team, maithili }; read(id, verdict, note); setStage(id, stage);
// assign(ids, uids); nudge(id); introduce(id, uid); promote(id, draft) -> { id, undo }; add(project) -> { id, undo }.
// Each change returns an undo. Nothing here sends email: "Maithili will write" is the server's job (plan 1.9).
//
// Review states: ?mock=1 the sample; &state=loading|empty|error the plain states; &space=aisin|cohort the place.

import * as K from '../admin-v2/inbox.kit.js';
import * as V from './projects.view.js';
import * as VD from './projects.verdict.js';
import { bindLinkMenu, bindMenu, copyWithToast, openMenu } from '../ui/ctx.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { bindSwipe } from '../ui/swipe.js';
import { closeSheet, openSheet } from '../ui/sheet.js';
import { upgradeFaces } from '../ui/face.js';
import { mountFields } from '../ui/fields.js';
import { normaliseLink } from '../ui/link.js';
import { mountPeek } from '../ui/peek.js';
import { openPeoplePicker } from '../ui/people.js';
import { showToast } from '../ui/toast.js';
import { makeSheet } from './team.sheet.js';

const MESSAGES = { load: 'Projects could not load. Check your connection and try again.', power: 'Projects is for the team. Ask an admin.' };
const NOT_YET = 'Saving this needs the server step that is not built yet.';

/** May this person open Projects: an admin, or anyone on the team (an operator). */
export const mayOpen = (me) => me?.role === 'admin' || me?.role === 'operator';
/** May this person accept, decline, promote and assign readers: an admin, or the Decide power for all cohorts. */
export const mayDecide = (me) => me?.role === 'admin' || ['decide', 'approve'].some((p) => (me?.powers?.['*'] || []).includes(p));

const VERDICTS = ['strong_no', 'no', 'yes', 'strong_yes'];
/** Read documents (projects/{id}/reads/{uid}) into { [projectId]: { [uid]: { verdict, note, at } } }. Drafts and off-shape rows are dropped. */
export function readsOf(docs = []) {
  const out = {};
  for (const d of docs) {
    const project = d.ref?.parent?.parent;
    if (!project || project.parent?.id !== 'projects') continue;
    const x = d.data?.() || {};
    if (!VERDICTS.includes(x.verdict) || x.readerUid !== d.id) continue;
    const at = typeof x.updatedAt?.toDate === 'function' ? K.istKey(x.updatedAt.toDate()) : '';
    (out[project.id] ||= {})[d.id] = { verdict: x.verdict, note: String(x.note || '').slice(0, 200), at };
  }
  return out;
}
/** The one document a reader writes for their read (firestore.rules projectReadShapeOk). */
export function readDoc(uid, verdict, note, now) {
  if (!VERDICTS.includes(verdict)) throw new Error('Pick one of the four reads');
  return { readerUid: uid, verdict, note: String(note || '').slice(0, 200), updatedAt: now };
}

/** The live source: reads the collections only if they exist and the rules let this person read them. */
export function liveSource({ today = () => K.istKey(new Date()), me = null } = {}) {
  const no = async () => {
    throw new Error(NOT_YET);
  };
  const clean = (d) => {
    const x = d.data() || {};
    const s = (v, n = 300) => String(v ?? '').slice(0, n);
    const ppl = (l) => (Array.isArray(l) ? l.slice(0, 12).map((t) => ({ uid: s(t?.uid, 128), name: s(t?.name, 120), role: s(t?.role, 40) })) : []);
    return {
      id: d.id, space: x.space === 'aisin' ? 'aisin' : 'cohort', title: s(x.title, 200), summary: s(x.summary), track: s(x.track, 20), stage: s(x.stage, 20),
      source: x.source ? { kind: s(x.source.kind, 20), name: s(x.source.name, 120) } : null, team: ppl(x.team), mentor: x.mentor ? ppl([x.mentor])[0] : null,
      needs: Array.isArray(x.needs) ? x.needs.map((v) => s(v, 20)) : [], links: Array.isArray(x.links) ? x.links.slice(0, 8).map((l) => ({ label: s(l?.label, 40), url: s(l?.url, 2000) })) : [],
      problem: s(x.problem, 8000), did: s(x.did, 8000), submitted: s(x.submitted, 10), updated: s(x.updated, 10), readers: Array.isArray(x.readers) ? x.readers.map((v) => s(v, 128)) : [],
      reads: {}, visibility: s(x.visibility, 20), promotedFrom: x.promotedFrom ? { id: s(x.promotedFrom.id, 128), name: s(x.promotedFrom.name, 120) } : null, promotedTo: s(x.promotedTo, 128) || null,
      history: Array.isArray(x.history) ? x.history.slice(-30).map((h) => ({ at: s(h?.at, 10), text: s(h?.text, 200) })) : [],
    };
  };
  let live = null; // { F, db, uid, projects } after load()
  return {
    mock: false,
    canEdit: false,
    today,
    async load() {
      const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
      const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-firestore.js`);
      const db = F.getFirestore(fb.app);
      const uid = fb.auth?.currentUser?.uid || me?.uid || '';
      const read = async (q) => {
        try {
          return (await F.getDocs(q)).docs;
        } catch {
          return []; // not there yet, or not this person's to read: an empty page, never an error
        }
      };
      const projects = (await read(F.query(F.collection(db, 'projects'), F.limit(5000)))).map(clean);
      // The reads: an admin reads them all; anyone else reads their own, and the others only on the projects where they
      // gave theirs (the rules refuse the rest, so the hiding is not only on screen)
      const all = me?.role === 'admin';
      const own = readsOf(await read(F.query(F.collectionGroup(db, 'reads'), ...(all ? [] : [F.where('readerUid', '==', uid)]), F.limit(5000))));
      const reads = all ? own : { ...own };
      if (!all) {
        const given = Object.keys(own).filter((id) => own[id][uid]);
        for (const id of given) Object.assign(reads, readsOf(await read(F.collection(db, 'projects', id, 'reads'))));
      }
      for (const p of projects) p.reads = reads[p.id] || {};
      live = { F, db, uid, projects };
      // People who chose to be visible and open to help (plan 1.9: a server written list, never the whole People data)
      const helpers = (await read(F.query(F.collection(db, 'projectHelpers'), F.where('optIn', '==', true), F.limit(200)))).map((d) => {
        const x = d.data() || {};
        return { uid: d.id, name: String(x.name || '').slice(0, 120), line: String(x.line || '').slice(0, 160), track: String(x.track || ''), can: Array.isArray(x.can) ? x.can.map(String) : [], optIn: x.optIn === true };
      });
      return { projects, helpers, readers: [], sources: [], team: [], maithili: { uid: 'maithili', name: 'Maithili' } };
    },
    async read(id, verdict, note) {
      if (!live?.uid) throw new Error(MESSAGES.load);
      const { F, db, uid, projects } = live;
      const ref = F.doc(db, 'projects', id, 'reads', uid);
      const body = readDoc(uid, verdict, note, F.serverTimestamp());
      const had = await F.getDoc(ref).catch(() => null);
      if (had?.exists?.()) await F.updateDoc(ref, body);
      else await F.setDoc(ref, { ...body, createdAt: F.serverTimestamp() });
      const p = projects.find((x) => x.id === id);
      if (p) p.reads = { ...p.reads, [uid]: { verdict, note: body.note, at: today() } };
      return { ok: true }; // a read locks once given (rules), so there is no undo
    },
    setStage: no,
    assign: no,
    nudge: no,
    introduce: no,
    promote: no,
    add: no,
  };
}

export async function boot({ esc, root = typeof document === 'undefined' ? null : document.getElementById('projects-v3'), loc = typeof location === 'undefined' ? null : location } = {}) {
  if (!root) return;
  V.useEscape(esc);
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const R = K.reviewOf(loc.search, loc.hostname);
  const byId = (id) => doc.getElementById(id);

  root.innerHTML = V.renderLoading();
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  const me = shell?.me || null;
  if (!mayOpen(me)) {
    root.innerHTML = V.renderMessage(MESSAGES.power);
    return;
  }
  const source = R.mock ? (await import('./projects.mock.js')).mockSource({ state: R.state, me }) : liveSource({ me });
  let data;
  try {
    data = await source.load();
  } catch {
    root.innerHTML = V.renderMessage(MESSAGES.load);
    return;
  }
  if (!source.mock && !data.projects.length) {
    root.innerHTML = V.renderEmptyLive();
    return;
  }

  const today = source.today();
  const canEdit = !!source.canEdit;
  const canDecide = canEdit && mayDecide(me);
  const all = data.projects;
  const find = (id) => all.find((p) => p.id === id) || null;
  const names = new Map([...(data.readers || []), ...(data.team || [])].map((p) => [p.uid, p.name]));
  if (me?.uid) names.set(me.uid, me.name || 'You');
  const groups = (data.sources || []).map(([n]) => n);
  const q0 = new URLSearchParams(loc.search);
  const S = {
    space: q0.get('space') === 'aisin' ? 'aisin' : 'cohort',
    layout: 'board',
    f: { view: 'all', q: '' },
    af: {},
    sort: null,
    group: true,
    closed: new Set(),
    sel: new Set(),
    anchor: null,
    nudged: new Set(),
    introduced: new Set(),
    submit: null,
  };
  let FLAT = [];
  let IDS = [];
  let last = '';

  const cohortList = () => all.filter((p) => p.space === 'cohort');
  const aisinList = () => V.aisinFilter(all.filter((p) => p.space === 'aisin'), S.af, today);
  const plain = () => !S.f.mine && !S.f.q.trim() && !S.f.stage && !S.f.track && !S.f.kind && !S.f.quiet && !S.f.split && !S.f.needs && (S.f.view === 'all' || S.f.view === 'review') && !S.sort;
  const ctxBase = () => ({ me, today, names, people: data.helpers, canEdit, canDecide, nudged: S.nudged, introduced: S.introduced, maithili: data.maithili, open: peek?.current ?? null, sel: S.sel });
  const ctxFor = (p) => ({ ...ctxBase(), canRead: canEdit && !!p && (me?.role === 'admin' || (p.readers || []).includes(me?.uid)) });

  // ---------- the toolbar: the two places as one capsule (as on Hackathons) ----------
  const bar = doc.querySelector('.ax-bar');
  let slot = byId('pj-bar');
  if (!slot && bar) {
    slot = doc.createElement('div');
    slot.id = 'pj-bar';
    slot.className = 'pj-tbar';
    const tools = byId('v2-topr');
    if (tools) tools.before(slot);
    else bar.append(slot);
  }
  const drawBar = () => {
    if (slot) slot.innerHTML = V.barHtml(S.space);
  };
  // the title is the place: a click opens the kit menu of the two places
  slot?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act="space"]');
    if (!b) return;
    const r = b.getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, V.SPACES.map(([k, n]) => ({ key: k, label: n, kbd: k === S.space ? 'On' : '' })), (k) => goSpace(k), { back: b, doc, win });
  });
  const goSpace = (k) => {
    if (!k || k === S.space) return;
    peek.close();
    S.space = k;
    S.submit = null;
    const q = new URLSearchParams(loc.search);
    q.set('space', S.space);
    win.history.replaceState(null, '', `${loc.pathname}?${q}`);
    draw();
  };

  // ---------- the side panel ----------
  const peek = mountPeek({
    label: 'Project',
    keys: () => (S.space === 'cohort' ? IDS : [...root.querySelectorAll('[data-open]')].map((c) => c.getAttribute('data-open'))),
    render: (id) => V.panelHtml(find(id), ctxFor(find(id))),
    onShow: (id) => {
      upgradeFaces(peek.el);
      if (S.space === 'cohort') reveal(id);
      for (const c of root.querySelectorAll('[data-open]')) c.classList.toggle('pj-cur', c.getAttribute('data-open') === id);
    },
    onClose: () => {
      for (const c of root.querySelectorAll('.pj-cur')) c.classList.remove('pj-cur');
      paint(true);
    },
    rowSelector: 'tr[data-row], [data-open]',
    doc,
  });
  peek.el.classList.add('pj-peek');

  // ---------- Cohort and hackathon: the table, a window of rows at a time ----------
  const compute = () => {
    const list = cohortList();
    const rows = V.sortCohort(V.filterCohort(list, S.f, me, today), S.sort, me);
    FLAT = V.flatRows(rows, { group: S.group && !S.sort, groups, closed: S.closed, queue: V.readingQueue(list, me), showQueue: plain() && !phone() }); // a phone has For you as a segment, so not a group too
    IDS = [...new Set(FLAT.filter((r) => r.p).map((r) => r.p.id))];
    return rows.length;
  };
  // the window's arithmetic: desktop rows of 36 under a 32 px head; phone list rows of 64 and no head (projects.css)
  const phone = () => !!win.matchMedia?.(PHONE_MEDIA).matches;
  const geo = () => (phone() ? { row: V.ROW_H_PHONE, head: 0 } : { row: V.ROW_H, head: 32 });
  const sizeWrap = () => {
    const w = byId('pj-tw');
    if (!w) return;
    const top = w.getBoundingClientRect().top;
    // on a phone the box ends above the tab bar (the frame's dock), not at the window's foot
    // and above the plus (Add a project), so it never covers a row's faces (UI issue U50)
    const fab = phone() ? root.querySelector('.pj-fab')?.getBoundingClientRect() : null;
    const tabTop = phone() ? (doc.getElementById('v2-tabs')?.getBoundingClientRect().top ?? win.innerHeight) : win.innerHeight;
    const foot = fab && fab.height ? Math.min(tabTop, fab.top) : tabTop;
    w.style.height = `${Math.max(280, Math.round(foot - top - (phone() ? 8 : 24)))}px`; // CSSOM, never an inline style attribute
  };
  function paint(force = false) {
    const w = byId('pj-tw');
    const tb = byId('pj-tb');
    if (!w || !tb) return;
    const g = geo();
    const [a, b] = V.windowOf(w.scrollTop, w.clientHeight, FLAT.length, g);
    const key = `${a}:${b}:${FLAT.length}`;
    if (!force && key === last) return;
    last = key;
    const had = doc.activeElement?.closest?.('#pj-tb tr[data-row]')?.getAttribute('data-row');
    tb.innerHTML = V.windowHtml(FLAT, a, b, ctxBase());
    const pads = tb.querySelectorAll('.pj-pad td');
    if (pads.length === 2) {
      pads[0].style.height = `${a * g.row}px`;
      pads[1].style.height = `${(FLAT.length - b) * g.row}px`;
      pads[0].parentElement.hidden = a === 0;
      pads[1].parentElement.hidden = b === FLAT.length;
    }
    upgradeFaces(tb);
    if (had) tb.querySelector(`tr[data-row="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }
  let raf = 0;
  const onScroll = () => {
    if (!raf) raf = win.requestAnimationFrame(() => ((raf = 0), paint()));
  };
  /** Scroll the table so the row is in view, and draw it. */
  function reveal(id) {
    const w = byId('pj-tw');
    const i = FLAT.findIndex((r) => r.p?.id === id);
    if (!w || i < 0) return;
    const g = geo();
    const y = g.head + i * g.row;
    if (y < w.scrollTop + g.head || y + g.row > w.scrollTop + w.clientHeight) w.scrollTop = Math.max(0, y - w.clientHeight / 2);
    paint(true);
  }
  const refreshCohort = (keepTop = true) => {
    const shown = compute();
    const list = cohortList();
    const line = root.querySelector('.pj-line');
    if (line) line.outerHTML = V.countsLineHtml(V.countsOf(list, me, today), S.f);
    const ph = root.querySelector('.pj-ph');
    if (ph) {
      const had = doc.activeElement?.closest?.('.pj-ph [data-pseg], .pj-ph [data-pfilter]');
      const sel = had ? (had.dataset.pseg ? `[data-pseg="${CSS.escape(had.dataset.pseg)}"]` : '[data-pfilter]') : '';
      ph.outerHTML = V.phoneHeadHtml(S.f, V.countsOf(list, me, today), { canEdit, space: S.space });
      if (sel) root.querySelector(`.pj-ph ${sel}`)?.focus({ preventScroll: true });
    }
    const vc = V.viewCounts(list, S.f, me, today);
    for (const t of root.querySelectorAll('.pj-bar [data-view]')) {
      t.setAttribute('aria-selected', String(t.dataset.view === (S.f.view || 'all')));
      const n = t.querySelector('.pt-view-n');
      if (n) n.textContent = Number(vc[t.dataset.view] || 0).toLocaleString('en-IN');
    }
    const chips = byId('pj-chips');
    if (chips) chips.innerHTML = V.chipsHtml(S.f);
    const thead = root.querySelector('.pj-vt thead');
    if (thead) thead.outerHTML = new DOMParser().parseFromString(`<table>${V.tableFrameHtml(S.sort, FLAT.length).match(/<thead>.*<\/thead>/)[0]}</table>`, 'text/html').querySelector('thead').outerHTML;
    const say = byId('pj-say');
    if (say) say.textContent = `${shown.toLocaleString('en-IN')} of ${list.length.toLocaleString('en-IN')} projects shown`;
    const w = byId('pj-tw');
    if (w && !keepTop) w.scrollTop = 0;
    paint(true);
  };
  function drawCohort() {
    compute();
    const list = cohortList();
    root.innerHTML = `<div class="pj pj-cz${S.sopen || S.f.q ? ' pj-sopen' : ''}"><h1 class="vh">Cohort and hackathon projects</h1>${V.phoneHeadHtml(S.f, V.countsOf(list, me, today), { canEdit, space: S.space })}${V.countsLineHtml(V.countsOf(list, me, today), S.f)}${V.cohortBarHtml(S.f, V.viewCounts(list, S.f, me, today), { canEdit })}${V.tableFrameHtml(S.sort, FLAT.length)}<p class="vh" id="pj-say" aria-live="polite"></p></div>`;
    byId('pj-tw').addEventListener('scroll', onScroll, { passive: true });
    sizeWrap();
    last = '';
    paint(true);
    let qRaf = 0;
    byId('pj-q').addEventListener('input', (e) => {
      S.f.q = e.target.value;
      if (!qRaf) qRaf = win.requestAnimationFrame(() => ((qRaf = 0), refreshCohort(false)));
    });
  }

  // ---------- AI Safety India: Board and Portfolio ----------
  function drawAisin() {
    const list = aisinList();
    const body = S.layout === 'board' ? V.boardHtml(list, today, { canEdit }) : V.portfolioHtml(list, today);
    root.innerHTML = `<div class="pj pj-ai"><h1 class="vh">AI Safety India projects</h1>${V.aisinLineHtml(all.filter((p) => p.space === 'aisin'), today, S.af)}${V.aisinBarHtml(S.layout, S.af, { canEdit })}${body}</div>`;
    upgradeFaces(root);
  }

  // ---------- Submit a project: one question per screen ----------
  let form = null;
  function drawSubmit() {
    const st = S.submit;
    root.innerHTML = `<div class="pj pj-apply">${V.submitHtml(st.step, st.data, { space: st.space, sources: data.sources || [], maithili: data.maithili })}</div>`;
    upgradeFaces(root);
    const steps = V.submitSteps(st.space, data.sources || []);
    form = null;
    if (st.step < steps.length) {
      const defs = steps[st.step].f.map((d) => ({ ...d, id: `pj-f-${d.id}`, name: d.id, value: st.data[d.id] || '' }));
      form = { defs, api: mountFields(root.querySelector('form'), defs, { today, doc, win }) };
    }
    byId('pj-st')?.focus({ preventScroll: true });
  }
  const startSubmit = (space) => {
    peek.close();
    S.submit = { space, step: 0, data: { team: [], needs: [], track: space === 'aisin' ? 'both' : '' } };
    draw();
  };

  function draw() {
    drawBar();
    if (S.submit) return drawSubmit();
    if (S.space === 'aisin') drawAisin();
    else drawCohort();
  }

  // ---------- changes, each with Undo ----------
  const fail = (e) => showToast(e?.message === NOT_YET ? NOT_YET : 'That could not be saved. Try again.');
  const afterChange = () => {
    if (S.space === 'cohort' && !S.submit) refreshCohort();
    else draw();
    if (peek.isOpen) peek.refresh();
  };
  async function act(fn, done, { undo = true } = {}) {
    try {
      const r = await fn();
      const back = typeof r === 'function' ? r : r?.undo;
      afterChange();
      showToast(done, { undo: undo && back ? async () => (await back(), afterChange()) : null });
      return r;
    } catch (e) {
      fail(e);
      return null;
    }
  }
  const setStage = (ids, stage, word) => act(async () => {
    const u = [];
    for (const id of ids) u.push(await source.setStage(id, stage));
    return () => u.forEach((f) => f());
  }, ids.length > 1 ? `${ids.length} ${word}` : word.charAt(0).toUpperCase() + word.slice(1));
  const assign = (ids, anchor) => {
    const first = find(ids[0]);
    openPeoplePicker(anchor, {
      team: (data.readers || []).slice(0, 4).concat(me?.uid ? [{ uid: me.uid, name: me.name }] : []).map((p) => ({ id: p.uid, uid: p.uid, name: p.name, role: 'Reader' })),
      selected: first?.readers || [],
      onChange: (uids) => act(() => source.assign(ids, uids), ids.length > 1 ? `Readers set on ${ids.length} projects` : 'Readers set'),
      doc,
      win,
    });
  };

  async function giveRead(id, verdict) {
    const note = peek.el.querySelector('#pj-note')?.value || '';
    const r = await act(() => source.read(id, verdict, note), `Your read: ${VD.verdictWord(verdict)}`);
    if (!r) return;
    // the next one in your queue opens on its own, so a reader never hunts for it
    const nextOne = V.readingQueue(cohortList(), me)[0];
    if (nextOne && S.space === 'cohort') peek.open(nextOne.id);
  }

  // ---------- Promote: the sheet with four checks ----------
  const sheet = makeSheet(doc, {
    cls: 'pj-sheet',
    labelId: 'pj-sheet-t',
    on: {
      click: (e) => sheetClick(e),
      keydown: (e) => {
        if (e.key === 'Enter' && e.target.id === 'pj-wl') {
          e.preventDefault();
          addLink();
        }
      },
    },
  });
  let draft = null;
  const paintSheet = (focus = null) => {
    const p = find(draft.id);
    sheet.set(V.promoteSheetHtml(p, draft, { maithili: data.maithili }), focus);
    upgradeFaces(sheet.el);
  };
  function openPromote(id) {
    const p = find(id);
    if (!p) return;
    peek.close();
    draft = { id, support: new Set(p.needs || []), vis: 'members', owner: null, link: '', linkRaw: '' };
    paintSheet();
  }
  function addLink() {
    const inp = sheet.el?.querySelector('#pj-wl');
    const n = normaliseLink(inp?.value);
    if (!n.ok) {
      inp?.setAttribute('aria-invalid', 'true');
      const err = sheet.el?.querySelector('#pj-wl-err');
      if (err) {
        err.textContent = 'Enter a link like aisafetyindia.org';
        err.hidden = false;
      }
      inp?.focus();
      return;
    }
    draft.link = n.url.replace(/^http:\/\//i, 'https://');
    paintSheet('[data-promote]');
  }
  async function sheetClick(e) {
    const t = e.target;
    if (t.closest('[data-close]')) return sheet.close();
    if (t.closest('[data-addlink]')) return addLink();
    const sup = t.closest('[data-sup]');
    if (sup) {
      const k = sup.dataset.sup;
      if (draft.support.has(k)) draft.support.delete(k);
      else draft.support.add(k);
      return paintSheet(`[data-sup="${k}"]`);
    }
    const vis = t.closest('[data-vis]');
    if (vis) {
      draft.vis = vis.dataset.vis;
      return paintSheet(`[data-vis="${draft.vis}"]`);
    }
    const own = t.closest('[data-owner]');
    if (own) {
      return openPeoplePicker(own, {
        team: (data.team || []).map((p) => ({ id: p.uid, uid: p.uid, name: p.name, role: 'AI Safety India' })),
        selected: draft.owner ? [draft.owner.uid] : [],
        onChange: (ids) => {
          const uid = ids.filter((x) => x !== draft.owner?.uid)[0] || ids[0];
          const p = (data.team || []).find((x) => x.uid === uid);
          draft.owner = p ? { uid: p.uid, name: p.name } : null;
          paintSheet('[data-owner]');
        },
        doc,
        win,
      });
    }
    const go = t.closest('[data-promote]');
    if (go && !go.disabled) {
      const p = find(draft.id);
      if (!V.readyToPromote(p, draft) || !draft.owner) return;
      const d = { owner: draft.owner, support: [...draft.support], vis: draft.vis, link: draft.link || V.writeupOf(p)?.url || '' };
      sheet.close();
      await act(() => source.promote(p.id, d), 'Promoted. Maithili will write to the team');
    }
  }

  // ---------- right-click menus ----------
  const rowItems = (tr) => {
    const id = tr.getAttribute('data-row');
    const p = find(id);
    if (!p) return [];
    if (S.sel.size > 1 && S.sel.has(id)) {
      const n = S.sel.size;
      return [
        ...(canDecide ? [{ key: 'assign-many', label: `Assign readers to ${n}` }, { key: 'accept-many', label: `Accept ${n} for showcase` }] : []),
        { key: 'clear', label: 'Clear selection' },
      ];
    }
    return [
      { key: 'open', label: 'Open' },
      ...(canDecide && (p.stage === 'submitted' || p.stage === 'reviewed') ? [{ key: 'assign', label: 'Assign readers' }] : []),
      ...(canDecide && p.stage === 'reviewed' ? [{ key: 'accept', label: 'Accept for showcase' }] : []),
      ...(canDecide && p.stage === 'accepted' ? [{ key: 'promote', label: 'Promote to AI Safety India project' }] : []),
      ...(canDecide && (p.stage === 'submitted' || p.stage === 'reviewed') ? [{ key: 'decline', label: 'Not this time' }] : []),
      '-',
      { key: 'select', label: S.sel.has(id) ? 'Deselect' : 'Select', kbd: 'Ctrl click' },
      { key: 'copy', label: 'Copy link' },
    ];
  };
  const linkTo = (id) => {
    const q = new URLSearchParams(loc.search);
    q.set('space', find(id)?.space || S.space);
    q.set('open', id);
    return `${loc.origin}${loc.pathname}?${q}`;
  };
  const rowPick = (k, tr) => {
    const id = tr.getAttribute('data-row');
    if (k === 'open') return peek.open(id, tr);
    if (k === 'assign') return assign([id], tr);
    if (k === 'assign-many') return assign([...S.sel], tr);
    if (k === 'accept') return setStage([id], 'accepted', 'accepted for showcase');
    if (k === 'accept-many') {
      const ids = [...S.sel].filter((x) => find(x)?.stage === 'reviewed');
      if (!ids.length) return showToast('None of these have both reads yet');
      return setStage(ids, 'accepted', 'accepted for showcase');
    }
    if (k === 'decline') return setStage([id], 'declined', 'marked not this time');
    if (k === 'promote') return openPromote(id);
    if (k === 'select') return toggleSel(id);
    if (k === 'clear') return (S.sel.clear(), paint(true));
    if (k === 'copy') return copyWithToast(linkTo(id), 'Copied the link');
  };
  const cardItems = (el) => {
    const p = find(el.getAttribute('data-open'));
    if (!p) return [];
    return [
      { key: 'open', label: 'Open' },
      ...(canEdit ? V.AISIN_STAGES.filter(([k]) => k !== p.stage).map(([k, n]) => ({ key: `move:${k}`, label: `Move to ${n}` })) : []),
      ...(canEdit && V.isQuiet(p, today) && !S.nudged.has(p.id) ? [{ key: 'nudge', label: 'Ask Maithili to check in' }] : []),
      '-',
      { key: 'copy', label: 'Copy link' },
    ];
  };
  const cardPick = (k, el) => {
    const id = el.getAttribute('data-open');
    if (k === 'open') return peek.open(id, el);
    if (k.startsWith('move:')) return move(id, k.slice(5));
    if (k === 'nudge') return nudge(id);
    if (k === 'copy') return copyWithToast(linkTo(id), 'Copied the link');
  };
  bindMenu(root, 'tr[data-row]', rowItems, rowPick, { doc });
  bindMenu(root, '[data-ctx="card"]', cardItems, cardPick, { doc });
  // on a phone a swipe left shows the menu's first actions after Open (a tap opens); the long press opens the whole menu
  const notOpen = (items) => items.filter((it) => it.key !== 'open');
  bindSwipe(root, 'tr[data-row]', (tr) => notOpen(rowItems(tr)), rowPick, { doc });
  bindSwipe(root, '[data-ctx="card"]', (el) => notOpen(cardItems(el)), cardPick, { doc });
  // a group heading: fold or open it; the "For you" heading shows only what is left for you
  bindMenu(
    root,
    'tr[data-ctx="grp"]',
    (el) => (el.dataset.g ? [{ key: 'fold', label: S.closed.has(el.dataset.g) ? 'Open the group' : 'Fold the group' }, { key: 'name', label: 'Copy name' }] : [{ key: 'mine', label: S.f.mine ? 'Show everything' : 'Show only mine' }]),
    (k, el) => {
      const g = el.dataset.g;
      if (k === 'name') return copyWithToast(g, 'Copied the name');
      if (k === 'mine') S.f.mine = !S.f.mine;
      else if (S.closed.has(g)) S.closed.delete(g);
      else S.closed.add(g);
      refreshCohort(false);
    },
    { doc },
  );
  bindMenu(peek.el, '[data-person]', (el) => [{ key: 'name', label: `Copy ${el.querySelector('b, span')?.firstChild?.textContent?.trim() || 'name'}` }], (k, el) => copyWithToast(el.querySelector('b, span')?.firstChild?.textContent?.trim() || '', 'Copied the name'), { doc });
  bindLinkMenu(peek.el, 'a[data-ctx="link"]', { win });

  const move = (id, stage) => {
    const p = find(id);
    if (!p || p.stage === stage) return;
    act(() => source.setStage(id, stage), `Moved to ${V.AISIN_STAGES.find((s) => s[0] === stage)?.[1] || stage}`);
  };
  const nudge = (id) => act(async () => {
    const u = await source.nudge(id);
    S.nudged.add(id);
    return () => (S.nudged.delete(id), u());
  }, 'Maithili will check in with the team');

  // ---------- selection: Ctrl or Cmd click toggles, Shift click picks a range (like Finder) ----------
  function toggleSel(id) {
    if (S.sel.has(id)) S.sel.delete(id);
    else S.sel.add(id);
    S.anchor = id;
    paint(true);
    if (S.sel.size > 1) showToast(`${S.sel.size} selected. Right-click for what to do with them`);
  }
  root.addEventListener(
    'click',
    (e) => {
      const tr = e.target.closest('tr[data-row]');
      if (!tr || !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
      e.preventDefault();
      e.stopPropagation();
      const id = tr.getAttribute('data-row');
      if (e.shiftKey && S.anchor) {
        const a = IDS.indexOf(S.anchor);
        const b = IDS.indexOf(id);
        if (a >= 0 && b >= 0) for (const x of IDS.slice(Math.min(a, b), Math.max(a, b) + 1)) S.sel.add(x);
        paint(true);
        return showToast(`${S.sel.size} selected. Right-click for what to do with them`);
      }
      toggleSel(id);
    },
    true,
  );

  // ---------- the taps ----------
  const openMenuAt = (btn, items, pick) => {
    const r = btn.getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, items, pick, { back: btn, doc, win });
  };
  const on = (v) => (v ? 'On' : '');
  // the phone's Filter: one sheet with the desktop's Filter and Group choices and the two views the segments leave out;
  // a tap turns a row on or off and the sheet stays, its ticks redrawn, so several can be set at once
  const openPhoneFilter = (btn) => {
    const s = openSheet({ title: 'Filter', html: `<div class="pj-fsheet">${V.phoneFilterHtml(S.f, S.group)}</div>`, back: btn, detent: 'large', doc, win });
    s.el.addEventListener('click', (e) => {
      const r = e.target.closest('[data-pf]');
      if (!r) return;
      const [a, b] = r.dataset.pf.split(':');
      if (a === 'group') S.group = b === 'on';
      else if (a === 'view') {
        S.f.view = S.f.view === b ? 'all' : b;
        S.f.mine = false;
      } else if (b) S.f[a] = S.f[a] === b ? '' : b;
      else S.f[a] = !S.f[a];
      const k = r.dataset.pf;
      s.el.querySelector('.pj-fsheet').innerHTML = V.phoneFilterHtml(S.f, S.group);
      s.el.querySelector(`[data-pf="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
      refreshCohort(false);
    });
  };
  // pull the list down at its top and the search field comes out from under the title (APPLE-MOBILE-GUIDE section 2);
  // it stays out while it holds words. The frame's round Search finds projects too, so it is never the only way in
  const revealSearch = () => {
    const cz = root.querySelector('.pj-cz');
    if (!cz || cz.classList.contains('pj-sopen') || !phone()) return;
    cz.classList.add('pj-sopen');
    S.sopen = true;
    sizeWrap();
    paint(true);
  };
  {
    let y0 = null;
    const atTop = () => (byId('pj-tw')?.scrollTop || 0) <= 0;
    root.addEventListener('touchstart', (e) => (y0 = atTop() ? e.touches[0].clientY : null), { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (y0 != null && e.touches[0].clientY - y0 > 48) revealSearch();
    }, { passive: true });
    root.addEventListener('wheel', (e) => {
      if (e.deltaY < -20 && atTop()) revealSearch();
    }, { passive: true });
  }
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('.pt-menu')) return;
    // the phone's head: the place, the three segments, the Filter sheet
    const psp = t.closest('.pj-ph [data-act="space"]');
    if (psp) return openMenuAt(psp, V.SPACES.map(([k, n]) => ({ key: k, label: n, kbd: k === S.space ? 'On' : '' })), (k) => goSpace(k));
    const pseg = t.closest('[data-pseg]');
    if (pseg) {
      const k = pseg.dataset.pseg;
      S.f.mine = k === 'mine';
      S.f.view = k === 'accepted' ? 'accepted' : 'all';
      return refreshCohort(false);
    }
    if (t.closest('[data-pfilter]')) return openPhoneFilter(t.closest('[data-pfilter]'));
    const view = t.closest('[data-view]');
    if (view) {
      S.f.view = view.dataset.view;
      return refreshCohort(false);
    }
    const layout = t.closest('[data-layout]');
    if (layout) {
      S.layout = layout.dataset.layout;
      return drawAisin();
    }
    const stage = t.closest('[data-stage]');
    if (stage) {
      S.f.stage = S.f.stage === stage.dataset.stage ? '' : stage.dataset.stage;
      return refreshCohort(false);
    }
    const fl = t.closest('[data-filter]');
    if (fl) {
      const k = fl.dataset.filter;
      if (S.space === 'aisin') {
        S.af.quiet = !S.af.quiet;
        return drawAisin();
      }
      S.f[k] = !S.f[k];
      return refreshCohort(false);
    }
    const clr = t.closest('[data-clear]');
    if (clr) {
      const k = clr.dataset.clear;
      if (S.space === 'aisin') {
        S.af[k] = k === 'quiet' ? false : '';
        return drawAisin();
      }
      S.f[k] = typeof S.f[k] === 'boolean' ? false : '';
      return refreshCohort(false);
    }
    const sort = t.closest('[data-sort]');
    if (sort) {
      const k = sort.dataset.sort;
      S.sort = !S.sort || S.sort.key !== k ? { key: k, dir: 'asc' } : S.sort.dir === 'asc' ? { key: k, dir: 'desc' } : null;
      return refreshCohort(false);
    }
    const g = t.closest('[data-grp]');
    if (g) {
      const k = g.dataset.grp;
      if (S.closed.has(k)) S.closed.delete(k);
      else S.closed.add(k);
      return refreshCohort();
    }
    const menu = t.closest('[data-menu]');
    if (menu) {
      const m = menu.dataset.menu;
      if (m === 'group')
        return openMenuAt(menu, [{ key: 'on', label: 'By cohort or hackathon', kbd: on(S.group) }, { key: 'off', label: 'No groups', kbd: on(!S.group) }], (k) => {
          S.group = k === 'on';
          refreshCohort(false);
        });
      if (m === 'filter')
        return openMenuAt(
          menu,
          [
            { key: 'group:on', label: 'Group by cohort or hackathon', kbd: on(S.group) },
            { key: 'group:off', label: 'No groups', kbd: on(!S.group) },
            '-',
            ...V.COHORT_STAGES.map(([k, n]) => ({ key: `stage:${k}`, label: n, kbd: on(S.f.stage === k) })),
            '-',
            { key: 'track:technical', label: 'Technical', kbd: on(S.f.track === 'technical') },
            { key: 'track:governance', label: 'Governance', kbd: on(S.f.track === 'governance') },
            '-',
            { key: 'kind:cohort', label: 'Cohorts', kbd: on(S.f.kind === 'cohort') },
            { key: 'kind:hackathon', label: 'Hackathons', kbd: on(S.f.kind === 'hackathon') },
            '-',
            { key: 'quiet', label: 'Gone quiet', kbd: on(S.f.quiet) },
            { key: 'split', label: 'Split reads', kbd: on(S.f.split) },
            ...V.NEEDS.map(([k, n]) => ({ key: `needs:${k}`, label: `Needs ${n.toLowerCase()}`, kbd: on(S.f.needs === k) })),
          ],
          (k) => {
            const [a, b] = k.split(':');
            if (a === 'group') S.group = b === 'on';
            else if (b) S.f[a] = S.f[a] === b ? '' : b;
            else S.f[a] = !S.f[a];
            refreshCohort(false);
          },
        );
      if (m === 'afilter')
        return openMenuAt(menu, [{ key: 'technical', label: 'Technical', kbd: on(S.af.track === 'technical') }, { key: 'governance', label: 'Governance', kbd: on(S.af.track === 'governance') }, '-', { key: 'quiet', label: 'Gone quiet', kbd: on(S.af.quiet) }], (k) => {
          if (k === 'quiet') S.af.quiet = !S.af.quiet;
          else S.af.track = S.af.track === k ? '' : k;
          drawAisin();
        });
    }
    const a = t.closest('[data-act]');
    if (a && (a.dataset.act === 'add' || a.dataset.act === 'new')) return startSubmit(S.space);
    // the submit flow
    if (S.submit) return submitClick(e);
    const tr = t.closest('tr[data-row]');
    if (tr && !t.closest('button, a, input')) return peek.open(tr.getAttribute('data-row'), tr);
    const card = t.closest('[data-open]');
    if (card) return peek.open(card.getAttribute('data-open'), card);
  });

  // keyboard on the table: Enter opens; Up and Down move through every row, drawing the window as they go
  root.addEventListener('keydown', (e) => {
    const tr = e.target.closest?.('tr[data-row]');
    const card = e.target.closest?.('[data-open]');
    if (card && e.target === card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return peek.open(card.getAttribute('data-open'), card);
    }
    if (!tr || e.target !== tr) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      return peek.open(tr.getAttribute('data-row'), tr);
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = IDS.indexOf(tr.getAttribute('data-row'));
    const id = IDS[Math.max(0, Math.min(IDS.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    reveal(id);
    byId('pj-tb')?.querySelector(`tr[data-row="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });
  // the first row takes the keyboard from the table
  root.addEventListener('focusin', (e) => {
    if (e.target.id === 'pj-tw') byId('pj-tb')?.querySelector('tr[data-row]')?.focus();
  });

  // ---------- the side panel's own taps: the read, introductions, the check in, accept, promote ----------
  peek.el.addEventListener('click', async (e) => {
    const id = peek.current;
    if (!id) return;
    const t = e.target;
    const v = t.closest('[data-verdict]');
    if (v) return giveRead(id, v.dataset.verdict);
    const intro = t.closest('[data-intro]');
    if (intro) {
      const uid = intro.dataset.intro;
      return act(async () => {
        const u = await source.introduce(id, uid);
        S.introduced.add(`${id}:${uid}`);
        return () => (S.introduced.delete(`${id}:${uid}`), u());
      }, 'Maithili will introduce them by email');
    }
    if (t.closest('[data-nudge]')) return nudge(id);
    const a = t.closest('[data-act]');
    if (!a) return;
    if (a.dataset.act === 'accept') return setStage([id], 'accepted', 'accepted for showcase');
    if (a.dataset.act === 'promote') return openPromote(id);
    if (a.dataset.act === 'goto') {
      S.space = 'aisin';
      draw();
      return peek.open(a.dataset.id);
    }
  });
  // keys 1 to 4 give the read (never while typing)
  doc.addEventListener('keydown', (e) => {
    if (!peek.isOpen || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]')) return;
    const verdict = VD.verdictForKey(e.key);
    if (!verdict || !peek.el.querySelector(`[data-verdict="${verdict}"]`)) return;
    e.preventDefault();
    giveRead(peek.current, verdict);
  });

  // ---------- drag a card to another column on the board (with Undo) ----------
  let dragging = null;
  root.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('.pj-card[draggable="true"]');
    if (!c || !e.dataTransfer) return;
    dragging = c.getAttribute('data-open');
    e.dataTransfer.setData('text/x-aisin-project', dragging);
    e.dataTransfer.effectAllowed = 'move';
    c.classList.add('pj-drag');
  });
  root.addEventListener('dragover', (e) => {
    const col = e.target.closest?.('[data-stage-col]');
    if (!col || !dragging) return;
    e.preventDefault();
    for (const c of root.querySelectorAll('.pj-over')) if (c !== col) c.classList.remove('pj-over');
    col.classList.add('pj-over');
  });
  root.addEventListener('drop', (e) => {
    const col = e.target.closest?.('[data-stage-col]');
    if (!col || !dragging) return;
    e.preventDefault();
    const id = dragging;
    dragging = null;
    move(id, col.dataset.stageCol);
  });
  root.addEventListener('dragend', () => {
    dragging = null;
    for (const c of root.querySelectorAll('.pj-over, .pj-drag')) c.classList.remove('pj-over', 'pj-drag');
  });

  // ---------- the submit flow's taps ----------
  function submitClick(e) {
    const st = S.submit;
    const t = e.target;
    const steps = V.submitSteps(st.space, data.sources || []);
    if (t.closest('[data-sback]')) {
      if (form) Object.assign(st.data, valuesOf());
      if (st.step === 0) S.submit = null;
      else st.step -= 1;
      return draw();
    }
    const goto = t.closest('[data-goto]');
    if (goto) {
      st.step = Number(goto.dataset.goto) || 0;
      return draw();
    }
    const nd = t.closest('[data-need]');
    if (nd) {
      const k = nd.dataset.need;
      st.data.needs = st.data.needs.includes(k) ? st.data.needs.filter((x) => x !== k) : [...st.data.needs, k];
      nd.setAttribute('aria-pressed', String(st.data.needs.includes(k)));
      return;
    }
    const tm = t.closest('[data-team]');
    if (tm) {
      const pool = (data.readers || []).filter((p) => p.uid?.startsWith('pj-') || !source.mock);
      return openPeoplePicker(tm, {
        team: pool.map((p) => ({ id: p.uid, uid: p.uid, name: p.name })),
        selected: st.data.team.map((x) => x.uid),
        onChange: (ids) => {
          st.data.team = ids.map((x) => pool.find((p) => p.uid === x)).filter(Boolean).map((p) => ({ uid: p.uid, name: p.name }));
          const holder = root.querySelector('[data-team]');
          if (holder) {
            holder.outerHTML = new DOMParser().parseFromString(V.submitHtml(st.step, st.data, { space: st.space, sources: data.sources || [], maithili: data.maithili }), 'text/html').querySelector('[data-team]').outerHTML;
            upgradeFaces(root);
            root.querySelector('[data-team]')?.focus();
          }
        },
        doc,
        win,
      });
    }
    if (t.closest('[data-snext]')) {
      if (!st.data.team.length) {
        const err = byId('pj-team-err');
        if (err) {
          err.textContent = 'Add at least one person';
          err.hidden = false;
        }
        return root.querySelector('[data-team]')?.focus();
      }
      st.step += 1;
      return draw();
    }
    if (t.closest('[data-ssend]')) {
      return act(async () => {
        const r = await source.add(V.projectFrom(st.data, st.space, me));
        st.step = steps.length + 2;
        return r;
      }, st.space === 'aisin' ? 'Added to Proposed' : 'Project sent in').then(() => draw());
    }
    if (t.closest('[data-sagain]')) return startSubmit(st.space);
    if (t.closest('[data-sdone]')) {
      S.submit = null;
      return draw();
    }
  }
  const valuesOf = () => form.api.values();
  root.addEventListener('submit', (e) => {
    if (!S.submit || !form) return;
    e.preventDefault();
    if (form.api.check().length) {
      root.querySelector('.pt-fbad input, .pt-fbad [role="textbox"], .pt-fbad select')?.focus();
      return;
    }
    Object.assign(S.submit.data, valuesOf());
    S.submit.step += 1;
    draw();
  });

  win.addEventListener('resize', () => {
    sizeWrap();
    paint(true);
  });

  win.matchMedia?.(PHONE_MEDIA).addEventListener?.('change', () => {
    if (S.space === 'cohort' && !S.submit) refreshCohort();
  });
  // a phone opens on For you when there is something left to read (the mockup's first segment); the computer keeps All
  if (phone() && V.readingQueue(cohortList(), me).length) S.f.mine = true;
  draw();
  const want = q0.get('open');
  if (want && find(want)) {
    const p = find(want);
    if (p.space !== S.space) {
      S.space = p.space;
      draw();
    }
    peek.open(want);
  }
}
