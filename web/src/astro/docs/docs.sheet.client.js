// AISIN Docs dialogs, in the browser: the host of one dialog at a time, the New sheet (admins) and the Share dialog. The markup
// of New is in docs.view.list.js and of Share in docs.view.panel.js.

import { openMenu } from '../ui/ctx.js';
import { upgradeAvatars } from '../../static/cohort/avatar.js';
import * as V from './docs.view.js';
import { newestLink, withMock } from './docs.client.common.js';
import { plainDocError } from './docs.plain.js';

// ---------- the host of the Share dialog: one dialog at a time; showModal gives Esc, the focus trap and the backdrop ----------
// The doc page still calls sheets(root) and sh.show(el); el is a dialog now. Focus goes back to the button that opened it.

export function sheets() {
  let open = null;
  let from = null;
  const close = () => {
    if (open?.open) open.close(); // its close event clears the host, removes the dialog and gives the focus back
    else open = null;
  };
  const show = (el) => {
    let back = open ? from : document.activeElement;
    if (open && open !== el) {
      const old = open;
      open = null;
      if (old.open) old.close();
      old.remove(); // a rebuilt dialog replaces the old one: the focus goes back to the first opener, not to the old dialog
    }
    from = back;
    open = el;
    el.addEventListener('close', () => {
      if (open !== el) return;
      open = null;
      el.remove();
      from?.focus?.({ preventScroll: true });
    });
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('[data-dp-done]')) close(); // the backdrop, or Done
    });
    if (!el.open) el.showModal();
  };
  return { show, close, get open() {
    return open;
  } };
}

// ---------- New (admins): the weekly docs for a cohort, or a new template. Nothing is made on its own (owner decision 4). ----------

// A dialog opened with showModal: Esc, the focus trap and the backdrop are the browser's; focus goes back to the button that opened it.
// Messages inside the sheet are one quiet line in the sheet itself (the page's note cannot show above a modal).
// toast: the page's note, used after the sheet has closed. opener: the button that opened it. sh: the old sheet host (Share), not used here.
export async function openNew({ root, api, toast = V.toast, opener = null }) {
  const cohorts = await api.cohorts().catch(() => []);
  const c = cohorts[0];
  const weeks = new Set();
  const sheet = V.newDialog({ cohorts, weekCount: c?.sessionCount || 8 });
  const form = sheet.querySelector('form');
  const note = V.h('p', { class: 'dl-msg', role: 'alert', hidden: true });
  form.querySelector('.suite-dialog-body').prepend(note);
  const say = (m) => {
    note.textContent = m;
    note.hidden = !m;
  };
  root.querySelector('#dl-newsheet')?.remove();
  root.append(sheet);
  const close = () => sheet.close();
  sheet.addEventListener('close', () => {
    sheet.remove();
    (opener || document.querySelector('[data-dl-new]'))?.focus?.({ preventScroll: true });
  });
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet) close(); // a click on the backdrop
  });
  form.querySelector('[data-dl-cancel]').addEventListener('click', close);
  form.querySelector('.dl-weeks').addEventListener('click', (e) => {
    const b = e.target.closest('.dl-wk');
    if (!b) return;
    const w = +b.dataset.w;
    weeks.has(w) ? weeks.delete(w) : weeks.add(w);
    b.setAttribute('aria-pressed', String(weeks.has(w)));
    say('');
  });
  form.querySelector('#dl-from').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) form.querySelectorAll('#dl-from button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  form.querySelector('#dl-newtpl').addEventListener('click', async (e) => {
    const tb = e.currentTarget;
    if (tb.disabled) return;
    tb.disabled = true; // one tap makes one template
    let r = null;
    try {
      r = await api.createTemplate({ cohortId: form.cohort.value, title: 'Session doc' });
    } catch (err) {
      say(plainDocError(err?.code, 'Could not make the template. Try again.'));
    }
    if (r?.docId) location.href = withMock(`/docs/doc?id=${encodeURIComponent(r.docId)}`);
    else tb.disabled = false;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!weeks.size) return say('Choose at least one week');
    const btn = form.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await api.createWeekly({ cohortId: form.cohort.value, weeks: [...weeks].sort((a, b) => a - b), membersFrom: form.querySelector('#dl-from [aria-pressed=true]').dataset.v });
      close();
      toast(`${r.made.length} doc${r.made.length === 1 ? '' : 's'} made${r.skipped.length ? `, ${r.skipped.length} already there` : ''}`);
    } catch (err) {
      say(plainDocError(err?.code, 'Could not make the docs. Try again.'));
    } finally {
      btn.disabled = false;
    }
  });
  sheet.showModal();
  form.querySelector('select, button.dl-wk')?.focus({ preventScroll: true });
}

// ---------- share ----------

export const joinedByLink = (doc) => Object.values(doc.access || {}).filter((a) => a && a.via === 'link').length;
export const removedWord = (head, n) => (n > 0 ? `${head}. ${n} ${n === 1 ? 'person was' : 'people were'} removed.` : `${head}.`);
const confirmWord = (t) => (typeof confirm === 'function' ? confirm(t) : true);

// The Share dialog: who can open the doc, the link (one at a time), copy link. A message is the one quiet line inside it
// (the page's toast sits under a modal); a rebuilt dialog carries the last message over.
export function shareSheetControl({ root, api, doc, me, getPw, sh, menu = openMenu }) {
  let token = null;
  let busy = false;
  let said = '';
  const openShare = () => {
    for (const d of root.querySelectorAll('#dx-share-sheet')) if (!d.open) d.remove(); // an open one is replaced by the host
    const s = V.shareDialog({ doc, me, link: newestLink(doc), canChangeRoles: !!api.canChangeRoles && getPw().share, groupLabel: doc.groupName });
    root.append(s);
    try {
      Promise.resolve(upgradeAvatars(s)).catch(() => {}); // a face for each person, never initials
    } catch {
      /* the plain head stays */
    }
    const line = s.querySelector('.dp-msg');
    const say = (m) => {
      said = m || '';
      line.textContent = said;
      line.hidden = !said;
    };
    say(said);
    said = '';
    const seg = s.querySelector('#dx-link-seg');
    const copy = s.querySelector('#dx-copy');
    // while a link call runs the link buttons and Copy are off, so a double tap can not run it twice
    const lock = (on) => {
      busy = on;
      seg.querySelectorAll('button').forEach((x) => (x.disabled = on));
      if (on) copy.disabled = true;
    };
    seg.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (busy || !b || b.getAttribute('aria-pressed') === 'true') return;
      const role = b.dataset.v;
      const had = Object.keys(doc.links || {}).length > 0;
      const n = joinedByLink(doc);
      // turning the link off, or changing it, stops the old link and removes who joined through it: say so first
      if (had && n > 0 && !confirmWord(`${n} ${n === 1 ? 'person' : 'people'} joined by this link. ${role === 'off' ? 'Turning it off' : 'Changing it'} removes ${n === 1 ? 'them' : 'all of them'}. Go on?`)) return;
      lock(true);
      const before = [...seg.querySelectorAll('button')].find((x) => x.getAttribute('aria-pressed') === 'true');
      seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      let ok = false;
      try {
        if (role === 'off') {
          const r = await api.linkRevoke(doc.id);
          doc.links = {};
          token = null;
          say(removedWord('Link turned off', r?.removed));
        } else {
          // one link at a time from this sheet: the old ones stop, and who joined through them is removed
          let gone;
          if (had) gone = (await api.linkRevoke(doc.id))?.removed;
          const r = await api.linkCreate(doc.id, role, 7);
          token = r.token;
          doc.links = { [r.linkId || 'new']: { role, expiresAt: Date.parse(r.expiresAt) || r.expiresAt?._seconds * 1000 || r.expiresAt } };
          say(removedWord(`Anyone signed in with the link can ${role}`, gone));
        }
        ok = true;
      } catch {
        say('Could not change the link. Try again.');
      }
      lock(false);
      if (!ok && before) seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === before)));
      if (ok) openShareKeep();
      else copy.disabled = !Object.keys(doc.links || {}).length;
    });
    copy.addEventListener('click', async () => {
      if (busy) return;
      if (!token) {
        // a link made earlier: its token was shown once. Make a fresh one with the same role (the old one stops working)
        const l = newestLink(doc);
        if (!l) return;
        if (!confirmWord('The link you sent before will stop working, and anyone who joined by it is removed. Make a new link?')) return;
        lock(true);
        const r = await api.linkCreate(doc.id, l.role, 7).catch(() => null);
        lock(false);
        copy.disabled = false;
        if (!r) return say('Could not make the link. Try again.');
        token = r.token;
      }
      const url = `${location.origin}/docs/join#t=${token}`;
      try {
        await navigator.clipboard.writeText(url);
        say('Link copied');
      } catch {
        say('Copy did not work here. Select the link and copy it.');
      }
    });
    // a modal dialog sits in the top layer: the menu goes inside it, or it would open under it and never be pressed
    const inDialog = (el) => {
      if (el && el.parentNode !== s && typeof s.append === 'function') {
        s.append(el);
        el.querySelector?.('.pt-mi:not([disabled])')?.focus?.({ preventScroll: true }); // a scroll would close the menu
      }
    };
    // each role is a button that opens our menu (no browser drop-down); a change can be undone in the dialog
    const setRoleOf = async (btn, to, { undo = true } = {}) => {
      const was = btn.dataset.role;
      if (to === was) return;
      try {
        await api.setRole?.(doc.id, btn.dataset.group ? 'group' : btn.dataset.uid, to);
      } catch {
        return say('Could not change it. Try again.');
      }
      if (btn.dataset.group) doc.memberRole = to;
      else if (doc.access?.[btn.dataset.uid]) doc.access[btn.dataset.uid].role = to;
      btn.dataset.role = to;
      btn.textContent = V.roleWord(to);
      btn.setAttribute('aria-label', btn.getAttribute('aria-label').replace(/: .*$/, `: ${V.roleWord(to)}`));
      if (!undo) return say('Undone');
      // the page's toast sits under the modal, so Undo is in the dialog's own line
      const u = V.h('button', { type: 'button', class: 'dp-textbtn dp-undo' }, 'Undo');
      u.addEventListener('click', () => setRoleOf(btn, was, { undo: false }));
      line.replaceChildren(`Changed to ${V.roleWord(to).toLowerCase()}. `, u);
      line.hidden = false;
    };
    s.addEventListener('click', (e) => {
      const btn = e.target.closest('.dp-role');
      if (!btn) return;
      const r = btn.getBoundingClientRect?.() || { left: 0, bottom: 0 };
      inDialog(menu(r.left, r.bottom + 4, V.ROLE_ITEMS, (key) => setRoleOf(btn, key), { back: btn }));
    });
    // right click a person: change their role, or copy their email when the doc knows it
    s.addEventListener('contextmenu', (e) => {
      const li = e.target.closest('[data-ctx="person"]');
      if (!li) return;
      e.preventDefault();
      const btn = li.querySelector('.dp-role');
      const items = btn ? V.ROLE_ITEMS : [{ key: 'none', label: 'This role is set by the cohort', disabled: true }];
      inDialog(menu(e.clientX, e.clientY, items, (key) => btn && setRoleOf(btn, key), { back: li }));
    });
    return s;
  };
  const openShareKeep = () => {
    const s = openShare();
    sh.show(s);
    (s.querySelector('#dx-link-seg [aria-pressed=true]') || s.querySelector('[data-dp-done]'))?.focus({ preventScroll: true });
  };
  return { openShare, openShareKeep };
}
