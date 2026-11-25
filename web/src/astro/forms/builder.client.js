// AISIN Forms builder in the browser: /forms/build?f=<formId>. Draws with builder.view.js, keeps the draft on this
// device (device.js, one key per form with the version it started from), checks it with the server's own rules
// (functions/src/forms/logic.js checkDraft) and publishes through formPublish. Settings go through formSettings.
// The toolbar's tools (the view switch, the one filled button, More) live in the Admin toolbar when the frame is there, and
// in the page's own toolbar when it is not (fx.frame.js). Review states: ?mock=1 (&state=draft for a form never published).

import { ANSWER_ID, checkDraft } from '../../../../firebase/functions/src/forms/logic.js';
import { bindMenu, openMenu } from '../ui/ctx.js';
import { showToast } from '../ui/toast.js';

// a menu opened from the question sheet (a modal dialog on narrow screens) must live inside that dialog, or the
// modal makes it inert; on wide screens the panel is not modal and the menu stays on the page
function menuAt(x, y, items, onPick, opts) {
  const el = openMenu(x, y, items, onPick, opts);
  const host = opts?.back?.closest?.('dialog');
  if (host?.open && host.matches(':modal')) {
    host.appendChild(el);
    el.querySelector('.pt-mi:not([disabled])')?.focus();
  }
  return el;
}
import { makeApi } from './api.js';
import { draftCopy, safeStorage } from './device.js';
import { OPS, TYPES, addQuestion, cleanRules, addSection, builderTools, draftFrom, duplicate, inspectorInner, isDirty, kindLine, move, moreHtml, remove, renderBuilder, renderConfirm, renderSettings, setType } from './builder.view.js';
import { PHONE, framed, mountBar, observePanel, openDialog, toaster, whenReady } from './fx.frame.js';
import { esc, fromInput, localInput, time24, whenWords } from './ui.js';
import { openCalendar, toIso } from '../ui/calendar.js';
import '../ui/parts.css';
import './forms.css';
import './forms.build.css';

const isModal = (d) => { try { return d.matches(':modal'); } catch { return false; } };
// a column is a dialog opened without a backdrop; the browser moves focus into it, so give focus back to where it was
function showColumn(d) {
  const prev = document.activeElement;
  d.show();
  if (!d.contains(document.activeElement)) return;
  if (prev && prev !== document.body && !d.contains(prev)) prev.focus({ preventScroll: true });
  else document.activeElement.blur();
}

export async function boot(root) {
  const api = makeApi();
  const q = new URLSearchParams(location.search);
  const formId = q.get('f') || (api.mock ? 'sampleFormWeek3' : '');
  const mockQ = api.mock ? `&mock=1${q.get('state') ? `&state=${encodeURIComponent(q.get('state'))}` : ''}` : '';
  const back = `./${api.mock ? '?mock=1' : ''}`;
  if (!(await whenReady())) return;
  let bar = mountBar(root, { title: 'Form', back, tools: '' });
  const view = document.createElement('div');
  view.className = 'fx-view';
  root.append(view);
  if (!formId) return fail(view, 'This link has no form in it.', 'Open a form from the Forms list.', back);
  if (!api.mock && !(await api.user())) {
    location.href = `../signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }
  let data;
  try {
    data = await api.getForm(formId);
  } catch (e) {
    return fail(view, e.code === 'not-found' ? 'This form does not exist.' : 'You do not have access to this form.', 'Ask the person who made it to share it with you.', back);
  }
  const store = draftCopy(safeStorage(window), formId);
  const s = { formId, form: data.form, mockQ, now: Date.now(), problems: [], savedWord: '' };
  let pub = data.version ? draftFrom(data.form, data.version) : null;
  const base = () => (Number.isInteger(s.form.liveVersion) ? s.form.liveVersion : null);
  const live = () => Number.isInteger(s.form.liveVersion);
  const kept = store.get();
  // a draft read back from this device is not trusted: every id and limit must be the shape the server accepts
  const keptOk = (d) => Array.isArray(d?.questions) && d.questions.length > 0 && d.questions.every((q) => ANSWER_ID.test(String(q?.id)) && ['maxWords', 'maxChars'].every((k) => q[k] == null || Number.isInteger(q[k])));
  let note = '';
  if (kept && kept.base === base() && keptOk(kept.draft)) s.draft = kept.draft;
  else {
    if (kept) note = 'A newer version was published, so the old draft on this device was set aside.';
    s.draft = draftFrom(data.form, data.version);
  }
  s.selected = s.draft.questions[0]?.id;
  // logic rules: the server has none yet (backend plan step 6), so live is null and the inspector says so in one line
  s.rules = cleanRules(await api.rules({ formId }).catch(() => null), s.draft.questions);

  const toolHost = framed() ? document.getElementById('v2-topr') : null;
  const hosts = [root, toolHost].filter(Boolean);
  const on = (type, fn) => hosts.forEach((h) => h.addEventListener(type, fn));
  const tools = () => toolHost || root.querySelector('.fx-tools');
  const toast = toaster(root);
  const dirty = () => isDirty(s.draft, pub);
  const titleOf = () => s.draft.title || 'Untitled form';
  const drawBar = () => {
    bar = mountBar(root, { title: titleOf(), back, tools: builderTools({ formId, form: s.form, dirty: dirty(), mockQ, savedWord: s.savedWord }) });
  };

  let saveT = null;
  const saveSoon = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      store.save(base(), s.draft);
      s.savedWord = 'Saved on this device';
      const el = tools()?.querySelector('.fx-saved');
      if (el) el.textContent = s.savedWord;
      syncPrimary();
    }, 400);
  };
  // the one filled button follows the draft without a redraw (typing keeps its focus)
  const syncPrimary = () => {
    const b = tools()?.querySelector('.fx-btn.is-main');
    if (!b) return;
    const publishNow = dirty() || !live();
    b.dataset.act = publishNow ? 'publish' : 'share';
    b.textContent = publishNow ? 'Publish' : 'Copy link';
  };

  // ---------- the settings of the selected question: a column (wide) or a sheet (narrow) ----------
  const insp = () => view.querySelector('#insp');
  const column = () => view.dataset.panel === 'column';
  const sel = () => s.draft.questions.find((x) => x.id === s.selected);
  function syncInsp() {
    const d = insp();
    if (!d) return;
    if (column()) {
      if (isModal(d)) d.close();
      if (!d.open && sel()) showColumn(d);
    } else if (d.open && !isModal(d)) d.close();
  }
  function fillInsp() {
    const d = insp();
    const qq = sel();
    d.innerHTML = qq ? inspectorInner(qq, { published: !!(s.form.idTypes && s.form.idTypes[qq.id]), n: s.draft.questions.indexOf(qq) + 1, rules: s.rules, questions: s.draft.questions }) : '';
    if (!qq && d.open) d.close();
  }
  observePanel(view, syncInsp);

  function draw(focusSel) {
    s.now = Date.now();
    const d0 = insp();
    const wasSheet = !!d0 && isModal(d0);
    view.innerHTML = renderBuilder({ ...s, dirty: dirty() });
    drawBar();
    syncInsp();
    if (wasSheet && !column() && sel()) insp().showModal();
    if (focusSel) (view.querySelector(focusSel) || tools()?.querySelector(focusSel))?.focus();
  }
  const changed = (redraw, focusSel) => {
    s.problems = [];
    saveSoon();
    if (redraw) draw(focusSel);
  };

  // ---------- dialogs ----------
  function openSettings() {
    const d = openDialog(root, renderSettings(s.form, { localInput }), null);
    const f = d.querySelector('form');
    // Opens and Closes: the kit calendar with a time, and "No date" as a quiet chip
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act="pickwhen"]');
      if (!b) return;
      e.preventDefault();
      const hid = f.elements[b.dataset.name];
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(hid.value || '');
      const h = m ? +m[2].slice(0, 2) : null;
      openCalendar(b, {
        today: toIso(Date.now()),
        start: m ? m[1] : null,
        time: m ? `${h % 12 || 12}:${m[2].slice(3)} ${h < 12 ? 'am' : 'pm'}` : '',
        withTime: true,
        footer: true,
        chips: [['No date', 'none']],
        label: b.dataset.name === 'opensAt' ? 'When it opens' : 'When it closes',
        onDone: (out) => {
          hid.value = out.word === 'none' || !out.start ? '' : `${out.start}T${time24(out.time) || '09:00'}`;
          b.querySelector('span').textContent = whenWords(hid.value);
        },
      });
      // Settings is a modal dialog (the top layer), so the calendar moves inside it to stay visible and clickable
      for (const n of [...document.body.children]) if (n.matches('.pt-cal, .pt-scrim')) d.appendChild(n);
    });
    // Esc closes the open calendar first, not the whole Settings dialog
    d.addEventListener('cancel', (e) => {
      const cal = d.querySelector('.pt-cal');
      if (!cal) return;
      e.preventDefault();
      cal.querySelector('[data-cancel]')?.click();
    });
    f.addEventListener('change', (e) => {
      if (e.target.name === 'who') {
        d.querySelectorAll('.fx-who .fx-mark').forEach((r) => r.classList.toggle('on', r.previousElementSibling.checked));
        const one = f.elements.oneEach;
        one.disabled = e.target.value === 'open' || (s.form.answerCount || 0) > 0;
        if (e.target.value === 'open') one.checked = false;
      }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = d.querySelector('[data-act="savesettings"]');
      const err = d.querySelector('[data-err]');
      const v = {
        formId, notice: f.elements.notice.value, thanks: f.elements.thanks.value,
        opensAt: fromInput(f.elements.opensAt.value), closesAt: fromInput(f.elements.closesAt.value),
      };
      if ((s.form.answerCount || 0) === 0) Object.assign(v, { who: f.elements.who.value, oneEach: f.elements.oneEach.checked });
      btn.classList.add('is-loading');
      try {
        await api.settings(v);
        Object.assign(s.form, v);
        d.close();
        draw();
        toast('Settings saved.');
      } catch (x) {
        err.hidden = false;
        err.textContent = x.message;
      } finally {
        btn.classList.remove('is-loading');
      }
    });
  }
  async function share() {
    const url = new URL(`answer?f=${encodeURIComponent(formId)}`, location.href).href;
    try {
      if (navigator.share && matchMedia(`(max-width: ${PHONE}px)`).matches) await navigator.share({ title: s.form.title, url });
      else {
        await navigator.clipboard.writeText(url);
        toast('Answer link copied.');
      }
    } catch {
      toast(url);
    }
  }
  function publish() {
    s.problems = checkDraft(s.draft, s.form.idTypes || {});
    if (s.problems.length) {
      draw();
      view.querySelector('.fx-problems')?.scrollIntoView({ block: 'center' });
      return;
    }
    const n = (s.form.liveVersion || 0) + 1;
    const lead = n === 1 ? 'People can answer as soon as it is live, by the settings you chose.' : `New answers use version ${n}. Answers already given keep their questions.`;
    openDialog(root, renderConfirm(`Publish version ${n}?`, lead, 'Publish'), async (a, d, close) => {
      if (a !== 'confirm') return;
      const b = d.querySelector('[data-act="confirm"]');
      b.classList.add('is-loading');
      try {
        const r = await api.publish({ formId, baseVersion: base(), draft: s.draft });
        s.form.liveVersion = r.version;
        s.form.state = 'Live';
        s.form.idTypes = { ...(s.form.idTypes || {}), ...Object.fromEntries(s.draft.questions.map((x) => [x.id, x.type])) };
        s.form.title = s.draft.title;
        pub = JSON.parse(JSON.stringify(s.draft));
        store.clear();
        s.savedWord = '';
        close();
        draw();
        toast(`Version ${r.version} is live.`);
      } catch (x) {
        b.classList.remove('is-loading');
        close();
        s.problems = x.details?.problems || [x.message];
        draw();
      }
    });
  }

  // ---------- typing (no redraw) ----------
  on('input', (e) => {
    const t = e.target;
    const qq = t.dataset.q ? s.draft.questions.find((x) => x.id === t.dataset.q) : null;
    if (t.dataset.f === 'title') {
      s.draft.title = t.value;
      bar.setTitle(titleOf());
    } else if (t.dataset.f === 'purpose') s.draft.purpose = t.value;
    else if (t.dataset.f === 'label' && qq) qq.label = t.value;
    else if (t.dataset.opt != null && qq) qq.options[+t.dataset.opt] = t.value;
    else if (t.dataset.sec) s.draft.sections.find((x) => x.id === t.dataset.sec).title = t.value;
    else if (t.dataset.i === 'help' && sel()) sel().help = t.value;
    else if (t.dataset.rval != null && sel() && s.rules) {
      const set = s.rules[sel().id];
      if (set?.rules[+t.dataset.rval]) set.rules[+t.dataset.rval].value = t.value;
      return;
    }
    else if ((t.dataset.i === 'maxWords' || t.dataset.i === 'maxChars') && sel()) {
      const n = parseInt(t.value, 10);
      sel()[t.dataset.i] = Number.isInteger(n) && n > 0 ? n : null;
      const k = view.querySelector(`[data-card="${s.selected}"] .fx-kind`);
      if (k) k.textContent = kindLine(sel());
    } else return;
    changed(false);
  });
  on('change', (e) => {
    const t = e.target;
    if (t.dataset.i === 'type' && sel()) {
      setType(s.draft, s.selected, t.value);
      changed(true, '[data-i="type"]');
    } else if (t.dataset.i === 'required' && sel()) {
      sel().required = t.checked;
      changed(true, '[data-i="required"]');
    }
  });
  const closeMenu = (focusBack) => {
    const m = tools()?.querySelector('#more-menu');
    if (!m || m.hidden) return;
    m.hidden = true;
    const b = tools().querySelector('[data-act="more"]');
    b?.setAttribute('aria-expanded', 'false');
    if (focusBack) b?.focus();
  };
  on('keydown', (e) => {
    const t = e.target;
    if (t.dataset.opt != null && e.key === 'Enter') {
      e.preventDefault();
      const qq = s.draft.questions.find((x) => x.id === t.dataset.q);
      if (qq.options.length >= 50) return;
      qq.options.splice(+t.dataset.opt + 1, 0, '');
      changed(true, `[data-q="${qq.id}"][data-opt="${+t.dataset.opt + 1}"]`);
    } else if (t.dataset.opt != null && e.key === 'Backspace' && !t.value) {
      const qq = s.draft.questions.find((x) => x.id === t.dataset.q);
      if (qq.options.length <= 1) return;
      e.preventDefault();
      qq.options.splice(+t.dataset.opt, 1);
      changed(true, `[data-q="${qq.id}"][data-opt="${Math.max(0, +t.dataset.opt - 1)}"]`);
    } else if (t.classList.contains('fx-qlabel') && e.key === 'Enter') e.preventDefault();
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && t.closest('[data-card]')) {
      // Alt and the arrows move the question, as on the Slides strip; the cursor stays in the same field
      e.preventDefault();
      const id = t.closest('[data-card]').dataset.card;
      if (move(s.draft, id, e.key === 'ArrowUp' ? -1 : 1)) changed(true, `[data-q="${id}"][data-f="label"]`);
    }
    else if (e.key === 'Escape') closeMenu(true);
  });
  // drag a question to reorder it (the side panel holds no Move buttons): a card drags from anywhere but its fields
  let drag = null;
  const dropOff = () => view.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
  view.addEventListener('pointerdown', (e) => {
    const c = e.target.closest?.('[data-card]');
    if (c) c.draggable = !e.target.closest('input, textarea, button, [contenteditable]');
  });
  view.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('[data-card]');
    if (!c || !c.draggable) return;
    drag = c.dataset.card;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag);
  });
  view.addEventListener('dragover', (e) => {
    const c = e.target.closest?.('[data-card]');
    if (!drag || !c) return;
    e.preventDefault();
    dropOff();
    if (c.dataset.card !== drag) c.classList.add('is-drop');
  });
  view.addEventListener('dragend', () => { drag = null; dropOff(); });
  view.addEventListener('drop', (e) => {
    const c = e.target.closest?.('[data-card]');
    const id = drag;
    drag = null;
    dropOff();
    if (!id || !c || c.dataset.card === id) return;
    e.preventDefault();
    const at = (q) => s.draft.questions.findIndex((x) => x.id === q);
    const to = at(c.dataset.card);
    let moved = false;
    for (let i = 0; i < 60 && at(id) !== to; i++) { if (!move(s.draft, id, at(id) > to ? -1 : 1)) break; moved = true; }
    if (moved) { s.selected = id; changed(true); }
  });
  root.addEventListener('focusin', (e) => {
    const c = e.target.closest('[data-card]');
    if (c && c.dataset.card !== s.selected) select(c.dataset.card, e.target);
  });

  function select(id, from) {
    s.selected = id;
    view.querySelectorAll('[data-card]').forEach((c) => c.classList.toggle('is-sel', c.dataset.card === id));
    fillInsp();
    const d = insp();
    if (!sel()) return;
    if (column()) {
      if (!d.open) showColumn(d);
    } else if (!from?.matches?.('input, textarea, select') && !d.open) d.showModal();
  }

  // ---------- right click on a question (rule 9): Duplicate, Move, Required, Remove with Undo ----------
  // a right press does not move the focus: selecting the card would redraw the side panel and close the menu at once
  view.addEventListener('mousedown', (e) => { if (e.button === 2 && e.target.closest('[data-card]')) e.preventDefault(); });
  bindMenu(view, '[data-card]', (t) => {
    const q = s.draft.questions.find((x) => x.id === t.dataset.card);
    if (!q) return [];
    return [
      { key: 'dup', label: 'Duplicate' },
      { key: 'up', label: 'Move up', kbd: 'Alt Up' },
      { key: 'down', label: 'Move down', kbd: 'Alt Down' },
      { key: 'req', label: q.required ? 'Make optional' : 'Make required' },
      '-',
      { key: 'del', label: 'Remove', danger: true },
    ];
  }, (k, t) => {
    const id = t.dataset.card;
    const q = s.draft.questions.find((x) => x.id === id);
    if (!q) return;
    if (k === 'dup') {
      const nid = duplicate(s.draft, s.form, id);
      if (!nid) return toast('A form has at most 60 questions.');
      s.selected = nid;
      return changed(true, `[data-q="${nid}"][data-f="label"]`);
    }
    if (k === 'up' || k === 'down') {
      if (move(s.draft, id, k === 'up' ? -1 : 1)) changed(true);
      return;
    }
    if (k === 'req') {
      q.required = !q.required;
      changed(true);
      return showToast(q.required ? 'Now required' : 'Now optional', { undo: () => { q.required = !q.required; changed(true); } });
    }
    if (k === 'del') {
      const before = JSON.stringify(s.draft);
      const wasSel = s.selected;
      const next = remove(s.draft, id);
      if (!next) return toast('A form keeps at least one question.');
      if (s.selected === id) s.selected = next;
      changed(true);
      showToast('Question removed', { undo: () => { s.draft = JSON.parse(before); s.selected = wasSel; changed(true); } });
    }
  });

  // ---------- taps ----------
  on('click', async (e) => {
    const actEl = e.target.closest('[data-act]');
    const a = actEl?.dataset.act;
    if (a !== 'more') closeMenu(false);
    if (!a) {
      const c = e.target.closest('[data-card]');
      if (c) {
        if (c.dataset.card !== s.selected) select(c.dataset.card, e.target);
        else if (!column() && !e.target.matches('input, textarea, select') && !insp().open) insp().showModal();
      }
      return;
    }
    const id = actEl.dataset.q || s.selected;
    const qq = s.draft.questions.find((x) => x.id === id);
    switch (a) {
      case 'more': {
        const m = tools().querySelector('#more-menu');
        if (m.hidden) m.innerHTML = moreHtml({ formId, form: s.form, dirty: dirty(), mockQ });
        m.hidden = !m.hidden;
        actEl.setAttribute('aria-expanded', String(!m.hidden));
        if (!m.hidden) m.querySelector('.fx-mi')?.focus();
        return;
      }
      case 'addopt':
        if (qq.options.length >= 50) return;
        qq.options.push('');
        return changed(true, `[data-q="${id}"][data-opt="${qq.options.length - 1}"]`);
      case 'delopt':
        if (qq.options.length <= 1) return;
        qq.options.splice(+actEl.dataset.opt, 1);
        return changed(true, `[data-q="${id}"][data-opt="0"]`);
      case 'addq': {
        const nid = addQuestion(s.draft, s.form, s.selected);
        if (!nid) return toast('A form has at most 60 questions.');
        s.selected = nid;
        return changed(true, `[data-q="${nid}"][data-f="label"]`);
      }
      case 'addsec': {
        const nid = addSection(s.draft, s.form);
        if (!nid) return toast('A form has at most 12 parts.');
        s.selected = nid;
        return changed(true, `[data-q="${nid}"][data-f="label"]`);
      }
      case 'typemenu': {
        const r = actEl.getBoundingClientRect();
        menuAt(r.left, r.bottom + 6, Object.entries(TYPES).map(([k, l]) => ({ key: k, label: k === qq.type ? `${l}, chosen` : l })), (k) => {
          setType(s.draft, s.selected, k);
          changed(true, '[data-act="typemenu"]');
        }, { back: actEl });
        return;
      }
      case 'rjoin':
      case 'radd':
      case 'rdel':
      case 'rq':
      case 'rop':
      case 'rval': {
        e.preventDefault();
        if (!s.rules) return;
        const set = (s.rules[s.selected] ||= { join: 'all', rules: [] });
        const i = +actEl.dataset.r;
        const earlier = s.draft.questions.slice(0, s.draft.questions.findIndex((x) => x.id === s.selected)).filter((x) => x.type !== 'long');
        const redraw = () => draw('[data-act="radd"], [data-act="rjoin"][aria-checked="true"]');
        const at = actEl.getBoundingClientRect();
        if (a === 'rjoin') {
          if (actEl.dataset.join === 'always') set.rules = [];
          else {
            set.join = actEl.dataset.join;
            if (!set.rules.length && earlier.length) set.rules.push({ q: earlier[earlier.length - 1].id, op: 'is', value: '' });
          }
          return redraw();
        }
        if (a === 'radd') {
          if (!earlier.length) return;
          set.rules.push({ q: earlier[earlier.length - 1].id, op: 'is', value: '' });
          return redraw();
        }
        if (a === 'rdel') {
          set.rules.splice(i, 1);
          redraw();
          return toast('Rule removed');
        }
        if (a === 'rq') return menuAt(at.left, at.bottom + 6, earlier.map((x) => ({ key: x.id, label: x.label || 'Untitled question' })), (k) => { set.rules[i] = { q: k, op: 'is', value: '' }; redraw(); }, { back: actEl });
        if (a === 'rop') return menuAt(at.left, at.bottom + 6, Object.entries(OPS).map(([k, l]) => ({ key: k, label: l })), (k) => { set.rules[i].op = k; redraw(); }, { back: actEl });
        const src = s.draft.questions.find((x) => x.id === set.rules[i]?.q);
        return menuAt(at.left, at.bottom + 6, (src?.options || []).filter(Boolean).map((o) => ({ key: o, label: o })), (k) => { set.rules[i].value = k; redraw(); }, { back: actEl });
      }
      case 'closeinsp':
        insp().close();
        return;
      case 'settings':
        return openSettings();
      case 'share':
        return share();
      case 'publish':
        return publish();
      case 'discard':
        return openDialog(root, renderConfirm('Discard your changes?', 'The form goes back to the live version. Your draft on this device is removed.', 'Discard', false), (b, d, close) => {
          if (b !== 'confirm') return;
          s.draft = JSON.parse(JSON.stringify(pub));
          store.clear();
          s.selected = s.draft.questions[0]?.id;
          s.savedWord = '';
          close();
          draw();
        });
      default:
    }
  });

  draw();
  if (note) toast(note);
}

function fail(view, title, line, back) {
  view.innerHTML = `<main class="fx-main"><div class="fx-empty"><h1 tabindex="-1" data-focus>${esc(title)}</h1><p>${esc(line)}</p><a class="fx-btn" href="${esc(back)}">Forms</a></div></main>`;
  view.querySelector('[data-focus]')?.focus({ preventScroll: true });
}
