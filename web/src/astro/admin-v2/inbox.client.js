// Inbox (2.11; 2.12 the Apple Mail list): the browser part. Mounts into <div id="inbox"> (inbox.astro) and reuses the
// old admin's calls (firebase/firebase-admin-db.js): watchSubmissions, setSubmission, subNotes, addSubNote, subMails,
// sendSubReply, deleteSubmission, watchApplications and queueEmails (Emails), watchTemplates and saveTemplate
// (Templates), logExport. Gate: an admin, or an operator with the Inbox power (off by default). EMAIL_ENABLED false is
// test mode: nothing is mailed, a reply opens the email app instead.
// Layout: one list of every submission. A message opens in a sheet; when the content area is 900 px or wider it opens
// in a right-side pane instead and the list stays. On a touch screen a row swipes left to Done (a short swipe shows
// the Done button, a long one marks it at once), with Undo.
//
// Review states (?mock=1, the old admin's sample, admin.mock.json; nothing written anywhere):
//   &state=form     the list filtered to Career advising   &state=open      its first request, open
//   &state=reply    the reply sheet               &state=emails    the Emails tab   &state=bulk  Email N people
//   &state=templates the Templates tab            &state=template  the first template's sheet  &state=empty  no messages
//   &state=search   a search across every form    &state=filtered  Only in progress, assigned to me
//   #emails, #templates, #f/<form type>  open that tab or form filter (search links use them); #s/<id> opens a message
//   (Copy link)

import * as A from './applications.view.js';
import * as V from './inbox.view.js';
import * as K from './inbox.kit.js';
import * as REP from './report/inbox-report.client.js';

export async function mockApi(R) {
  const D = (await import('../admin/admin.mock.json')).default;
  const team = A.MOCK_TEAM(D);
  const empty = R.state === 'empty';
  return {
    me: team[0], team, admin: true, testMode: false, now: new Date(`${D.now}:00+05:30`),
    subs: empty ? [] : [...REP.mockReports(new Date(`${D.now}:00+05:30`), V.subFrom, { hostile: R.state === 'hostile' }), ...V.mockSubs(D, team)], apps: empty ? [] : A.hydrateMock(D), cohorts: D.cohorts, tpls: V.defaultTemplates(),
    watch() {},
    set: () => K.wait(150), note: () => K.wait(150), reply: async () => { await K.wait(300); return { sent: true }; }, del: () => K.wait(200),
    detail: async () => {}, queue: () => K.wait(400), saveTpl: () => K.wait(300), logExport: async () => {},
  };
}

export async function liveApi() {
  const me = await K.liveMe();
  if (!me || !['admin', 'reviewer'].includes(me.role)) throw { code: 'no-access' };
  const DB = await import(/* @vite-ignore */ '/firebase/firebase-admin-db.js');
  const admin = me.role === 'admin';
  let team = [];
  if (admin) {
    try {
      const t = await DB.listTeam();
      team = (Array.isArray(t) ? t : t?.members || []).map((m) => ({ uid: m.uid, name: m.name || m.email || 'A team member' }));
    } catch {
      team = [];
    }
  }
  if (!team.some((t) => t.uid === me.uid)) team.unshift({ uid: me.uid, name: me.name || me.email });
  const hb = (s) => s.replace(/\{(\w+)\}/g, '{{$1}}');
  const api = {
    me, team, admin, testMode: !DB.EMAIL_ENABLED, now: new Date(), subs: [], apps: [], cohorts: {},
    tpls: A.DEFAULT_TPL.map((t) => ({ ...t, subject: hb(t.subject), body: hb(t.body) })),
    watch(redraw, fail) {
      const by = new Map();
      DB.watchSubmissions((ch) => {
        for (const c of ch) {
          if (!/^[A-Za-z0-9_-]{1,200}$/.test(c.id)) continue;
          if (c.type === 'removed') {
            const i = api.subs.findIndex((s) => s.id === c.id);
            if (i >= 0) api.subs.splice(i, 1);
            by.delete(c.id);
            continue;
          }
          const s = V.subFrom(c.id, c.data, by.get(c.id));
          if (!by.has(c.id)) {
            by.set(c.id, s);
            api.subs.push(s);
          }
        }
        redraw();
      }, fail);
      if (admin) {
        DB.watchCohorts((ch) => {
          for (const c of ch) if (c.type !== 'removed') api.cohorts[c.id] = { name: c.data.name || c.id, startDate: c.data.startDate || '', status: c.data.status || '' };
        }, () => {});
        const ab = new Map();
        DB.watchApplications((ch) => {
          for (const c of ch) {
            if (c.type === 'removed') continue;
            const a = A.fromDoc(c.id, c.data);
            if (ab.has(c.id)) Object.assign(ab.get(c.id), a);
            else {
              ab.set(c.id, a);
              api.apps.push(a);
            }
          }
          redraw();
        }, () => {});
        DB.watchTemplates((ch) => {
          for (const c of ch) {
            if (c.type === 'removed') continue;
            const t = api.tpls.find((x) => x.id === c.id);
            const d = { id: c.id, name: c.data.label || c.id, subject: c.data.subject || '', body: c.data.text || '', status: c.data.statusFor || null };
            if (t) Object.assign(t, d);
            else api.tpls.push(d);
          }
          redraw();
        }, () => {});
      }
    },
    set: (s, patch, prev) => DB.setSubmission(s.id, patch, me, prev),
    note: (s, text) => DB.addSubNote(s.id, text, me),
    reply: (s, subj, text) => DB.sendSubReply(s.id, s.email, subj, text, me),
    del: (s) => DB.deleteSubmission(s.id, me, s.type),
    async detail(s) {
      const jobs = [DB.subNotes(s.id).then((l) => { s.notes = l.sort((x, y) => (K.toDate(x.at) || 0) - (K.toDate(y.at) || 0)); }).catch(() => { s.notes = []; })];
      if (admin) jobs.push(DB.subMails(s.id).then((m) => { s.mails = m; }).catch(() => {}));
      else s.mails = 'hidden';
      await Promise.allSettled(jobs);
    },
    queue: (items) => DB.queueEmails(items, me),
    saveTpl: (t) => DB.saveTemplate(t.id, { subject: t.subject, text: t.body, label: t.name, statusFor: t.status || undefined }, me),
    logExport: (n) => DB.logExport(n, me),
  };
  return api;
}

export async function boot(root) {
  const R = K.reviewOf(location.search, location.hostname);
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['inbox'])) {
    root.innerHTML = K.gate('ib-h', 'Inbox', 'You need the Inbox power for this. Ask an admin.');
    return;
  }
  let api;
  try {
    api = R.mock ? await mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = K.gate('ib-h', 'Inbox', e?.code === 'no-access' ? 'The inbox needs an admin or reviewer account. Ask an admin.' : 'The inbox could not load. Try again in a minute.');
    return;
  }
  const me = api.me;
  const meFirst = String(me.name || '').split(' ')[0] || 'The team';
  const now = () => (R.mock ? api.now : new Date());
  const fromHash = () => {
    const h = location.hash.slice(1);
    if (h === 'emails' || h === 'templates') return { tab: h };
    const m = /^f\/([\w-]+)$/.exec(h);
    if (m && V.FT[m[1]]) return { tab: 'forms', type: m[1], q: '' };
    const o = /^s\/([A-Za-z0-9_-]{1,200})$/.exec(h);
    return o ? { tab: 'forms', open: o[1] } : null;
  };
  const S = { tab: 'forms', ...V.S0(), noting: false, cur: null };
  if (R.state === 'bulk' || R.state === 'emails') S.tab = 'emails';
  if (R.state === 'templates' || R.state === 'template') S.tab = 'templates';
  if (['form', 'open', 'reply'].includes(R.state)) S.type = 'advising';
  if (R.state === 'search') S.q = 'interpretability';
  if (R.state === 'filtered') Object.assign(S, { status: 'in_progress', mine: true });
  const h0 = fromHash() || {};
  const openFirst = h0.open;
  delete h0.open;
  Object.assign(S, h0);
  const nameOf = (uid) => (!uid ? '' : api.team.find((t) => t.uid === uid)?.name || 'A team member');

  // the frame: the list, and the pane beside it on a wide screen
  root.innerHTML = '<div class="ib-split"><div class="ib-main"></div><aside class="cm-sheet kit-sheet ib-pane" aria-labelledby="ib-pane-t" hidden></aside></div>';
  const split = root.firstElementChild;
  const main = split.firstElementChild;
  const paneEl = split.lastElementChild;
  const wide = () => S.tab === 'forms' && root.clientWidth >= 900;
  let sh = null; // the open message: { el, set, close, pane }

  const draw = () => {
    const had = document.activeElement?.id === 'ib-q';
    const w = wide();
    split.classList.toggle('is-split', w);
    main.innerHTML = V.renderHome({ subs: api.subs, tab: S.tab, S, me, now: now(), cur: w ? S.cur : null, apps: api.apps, tpls: api.tpls, testMode: api.testMode, admin: api.admin });
    paneEl.hidden = !w;
    if (w && !sh?.pane) {
      paneEl.removeAttribute('aria-labelledby');
      paneEl.setAttribute('aria-label', 'Message');
      paneEl.innerHTML = V.renderNone();
    }
    if (had) {
      const q = main.querySelector('#ib-q');
      q?.focus();
      q?.setSelectionRange(q.value.length, q.value.length);
    }
  };
  let lastW = wide();
  new ResizeObserver(() => {
    const w = wide();
    if (w === lastW) return;
    lastW = w;
    if (!w && sh?.pane) sh.close();
    draw();
  }).observe(root);
  window.addEventListener('hashchange', () => {
    const h = fromHash();
    if (!h) return;
    const id = h.open;
    delete h.open;
    Object.assign(S, h);
    draw();
    const s = id && api.subs.find((x) => x.id === id);
    if (s) openSub(s);
  });

  // ----- one message: a sheet, or the pane on a wide screen -----
  const subVm = () => ({ team: api.team, me, admin: api.admin, noting: S.noting, now: now() });
  const paneHtml = (h) => h.replace('<div class="cm-grab" aria-hidden="true"></div>', '').replace('id="kit-sh-t"', 'id="ib-pane-t"');
  let paneAct = null;
  paneEl.addEventListener('click', (e) => {
    if (!sh?.pane) return;
    if (e.target.closest('[data-close]')) return sh.close();
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) paneAct?.(b.dataset.act, b, e);
  });
  paneEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !sh?.pane) return;
    const menu = paneEl.querySelector('details.cm-more[open]');
    if (menu) {
      menu.open = false;
      return menu.querySelector('summary')?.focus();
    }
    sh.close();
  });
  const openPane = (s, html) => {
    paneAct = (a, b) => subAct(s, a, b);
    paneEl.setAttribute('aria-labelledby', 'ib-pane-t');
    paneEl.removeAttribute('aria-label');
    paneEl.innerHTML = paneHtml(html);
    paneEl.scrollTop = 0;
    const focus = () => (paneEl.querySelector('[data-autofocus]') || paneEl.querySelector('h2'))?.focus({ preventScroll: true });
    focus();
    return {
      el: paneEl, pane: true,
      set: (h) => { paneEl.innerHTML = paneHtml(h); focus(); },
      close: () => {
        const id = S.cur;
        sh = null;
        paneAct = null;
        S.cur = null;
        draw();
        main.querySelector(`.ib-row[data-id="${CSS.escape(id || '')}"]`)?.focus();
      },
    };
  };
  const refresh = () => sh?.set(V.renderSub(sh.s, subVm()));
  const openSub = async (s, first = true) => {
    if (!s) return;
    if (first) S.noting = false;
    const html = V.renderSub(s, subVm());
    if (sh && sh.s !== s && first) {
      if (sh.pane) sh.s = s;
      else sh.close();
    }
    if (wide()) {
      if (sh && !sh.pane) sh.close();
      S.cur = s.id;
      if (sh?.pane) {
        paneAct = (a, b) => subAct(s, a, b);
        sh.set(html);
      } else sh = openPane(s, html);
      draw();
    } else if (sh && !sh.pane) sh.set(html);
    else sh = K.openSheet(html, { wide: true, onAct: (a, b) => subAct(s, a, b), onClose: () => { sh = null; } });
    sh.s = s;
    if (first && !R.mock && (s.notes == null || s.mails == null)) {
      await api.detail(s);
      if (sh?.s === s) refresh();
    }
  };
  const setStatus = async (s, status, { close = false } = {}) => {
    const was = s.status;
    if (!status || was === status) return;
    s.status = status;
    if (close && sh?.s === s && !sh.pane) sh.close();
    draw();
    if (sh?.s === s) refresh();
    try {
      await api.set(s, { status }, { status: was });
      K.toast(`${s.name} marked ${V.SST[status]}.`, async () => {
        s.status = was;
        draw();
        if (sh?.s === s) refresh();
        await api.set(s, { status: was }, { status }).catch(() => {});
      });
    } catch (e) {
      s.status = was;
      draw();
      if (sh?.s === s) refresh();
      K.toast(`Not saved (${e?.code || 'error'}).`);
    }
  };
  const setAssignee = async (s, uid) => {
    const was = s.assignee;
    s.assignee = uid;
    draw();
    try {
      await api.set(s, { assignee: uid || null }, { assignee: was });
      K.toast(uid ? `Assigned to ${nameOf(uid)}.` : 'Unassigned.');
    } catch (e) {
      s.assignee = was;
      K.toast(`Not saved (${e?.code || 'error'}).`);
    }
  };
  const copy = async (text, said) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* the toast still says what to copy */
    }
    K.toast(said);
  };
  const subAct = async (s, act, b) => {
    if (sh) K.closeMenus(sh.el);
    if (act === 'set') return setStatus(s, b.dataset.id || V.nextStatus(s.status), { close: b.dataset.id === 'done' });
    if (act === 'spam') return setStatus(s, s.status === 'spam' ? 'new' : 'spam', { close: true });
    if (act === 'mine') {
      await setAssignee(s, s.assignee === me.uid ? '' : me.uid);
      return refresh();
    }
    if (act === 'copy') return copy(s.email, 'Email address copied.');
    if (act === 'copy-link') return copy(`${location.origin}${location.pathname}${location.search}#s/${s.id}`, 'Link copied.');
    if (act === 'export-one') {
      K.downloadCsv(V.subCsv([s], nameOf), `${s.type}-${s.ref || s.id}.csv`);
      api.logExport(1).catch(() => {});
      return K.toast(`Exported ${s.name}.`);
    }
    if (act === 'note') {
      S.noting = true;
      return openSub(s, false);
    }
    if (act === 'save-note') {
      const ta = sh.el.querySelector('#ib-note');
      const text = ta.value.trim();
      if (!text) return K.toast('Write the note first.');
      try {
        await api.note(s, text);
        (s.notes ||= []).push({ text, byName: me.name || me.email, at: new Date() });
        S.noting = false;
        openSub(s, false);
        K.toast('Note saved.');
      } catch (e) {
        K.toast(`Note not saved (${e?.code || 'error'}).`);
      }
      return;
    }
    // the other sheets open over the message (a sheet is replaced, then comes back; the pane stays)
    const swap = (html, onAct) => {
      const inPane = !!sh?.pane;
      if (!inPane) sh?.close();
      const s2 = K.openSheet(html, {
        onAct: (x, bb) => (x === 'cancel' ? s2.close() : onAct(x, bb, s2)),
        onClose: () => {
          if (!api.subs.includes(s)) return;
          if (inPane) return sh?.s === s && refresh();
          if (!sh) openSub(s, false);
        },
      });
      return s2;
    };
    if (act === 'fixed' && s.type === 'problem') return REP.openFixed(s, { swap, draw, refresh, toast: K.toast, mock: R.mock });
    if (act === 'assign') return swap(V.renderAssign(s, api.team, me), async (x, bb, s2) => { if (x === 'pick') { s2.close(); await setAssignee(s, bb.dataset.id); refresh(); } });
    if (act === 'delete') {
      return swap(V.renderDelete(s), async (x, _bb, s2) => {
        if (x !== 'confirm-delete') return;
        try {
          await api.del(s);
          api.subs.splice(api.subs.indexOf(s), 1);
          s2.close();
          if (sh?.s === s) sh.close();
          draw();
          K.toast(`${s.name} deleted.`);
        } catch (e) {
          K.toast(`Not deleted (${e?.code || 'error'}).`);
        }
      });
    }
    if (act === 'reply') {
      const vm = { admin: api.admin, testMode: api.testMode, meFirst };
      const s2 = swap(V.renderReply(s, vm), async (x) => {
        if (x !== 'send') return;
        const subj = s2.el.querySelector('#rp-s').value.trim();
        const body = s2.el.querySelector('#rp-b').value;
        const prog = s2.el.querySelector('#rp-prog').checked && s.status === 'new';
        if (!subj || !body.trim()) return K.toast('Add a subject and a message first.');
        if (!api.admin || api.testMode) {
          location.href = `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
          s2.close();
          if (prog) setStatus(s, 'in_progress');
          return;
        }
        try {
          const r = await api.reply(s, subj, body);
          s2.close();
          if (!r?.sent) return K.toast('Email not sent: test mode.');
          if (prog) await setStatus(s, 'in_progress');
          else K.toast(`Reply sent to ${s.f}.`);
        } catch (e) {
          K.toast(`Not sent (${e?.code || 'error'}).`);
        }
      });
      s2.el.querySelector('#rp-tpl').addEventListener('change', (e) => {
        const t = V.REPLIES.find((r) => r.id === e.target.value);
        s2.el.querySelector('#rp-s').value = t.subject;
        s2.el.querySelector('#rp-b').value = t.body(s.f, meFirst);
      });
    }
  };

  // ----- Emails: Email N people -----
  const openBulk = (g) => {
    const st = { list: V.toEmail(api.apps, g), tpls: api.tpls, tplId: V.tplFor(api.tpls, g).id, cur: 0, cohorts: api.cohorts, me, group: g, testMode: api.testMode };
    const send = async (when, s2) => {
      const t = api.tpls.find((x) => x.id === st.tplId);
      const n = st.list.length;
      const who = n === 1 ? st.list[0].f : K.plural(n, 'person', 'people');
      s2.close();
      if (api.testMode) return K.toast(`Email not sent: test mode. ${who} would get "${t.name}".`);
      try {
        await api.queue(st.list.map((a) => ({ id: a.id, to: a.email, template: t.id, data: A.mergeVals(a, api.cohorts, me) })));
        const sent = st.list.slice();
        for (const a of sent) a.emailedAt = new Date();
        draw();
        K.toast(when ? `Scheduled for ${who}, ${when}.` : `Sent to ${who}.`, R.mock ? () => { for (const a of sent) a.emailedAt = null; draw(); } : null);
      } catch (e) {
        K.toast(`Not sent (${e?.code || 'error'}).`);
      }
    };
    const s2 = K.openSheet(V.renderBulk(st), {
      wide: true,
      onAct: (x) => {
        if (x === 'prev' || x === 'next') {
          st.cur = Math.max(0, Math.min(st.list.length - 1, st.cur + (x === 'next' ? 1 : -1)));
          s2.set(V.renderBulk(st));
          s2.el.querySelector(`[data-act="${x}"]`)?.focus();
          wireTpl();
        }
        if (x === 'send') send(null, s2);
        if (x === 'schedule') {
          const s3 = K.openSheet(V.renderSchedule(), { onAct: (y, b) => { if (y === 'when') { s3.close(); send(b.dataset.id, s2); } } });
        }
      },
    });
    const wireTpl = () => s2.el.querySelector('#b-tpl')?.addEventListener('change', (e) => { st.tplId = e.target.value; s2.set(V.renderBulk(st)); wireTpl(); });
    wireTpl();
  };

  // ----- Templates -----
  const openTpl = (t) => {
    const sample = api.apps[0] || { f: 'Priya', name: 'Priya Raghavan', track: 'Technical AI Safety', cohort: '' };
    const s2 = K.openSheet(V.renderTemplate(t, { admin: api.admin, sample }), {
      wide: true,
      onAct: async (x, b) => {
        const sub = s2.el.querySelector('#t-sub');
        const body = s2.el.querySelector('#t-body');
        if (x === 'field') {
          const f = R.mock ? `{${b.dataset.v}}` : `{{${b.dataset.v}}}`;
          const i = body.selectionStart ?? body.value.length;
          body.value = body.value.slice(0, i) + f + body.value.slice(body.selectionEnd ?? i);
          body.focus();
          return prev();
        }
        if (x === 'save-tpl') {
          const next = { ...t, subject: sub.value, body: body.value };
          try {
            await api.saveTpl(next);
            Object.assign(t, next);
            s2.close();
            draw();
            K.toast(`${t.name} saved.`);
          } catch (e) {
            K.toast(`Not saved (${e?.code || 'error'}).`);
          }
        }
        if (x === 'dup-tpl') {
          const copy = { ...t, id: `${t.id}-copy-${Date.now().toString(36)}`, name: `${t.name} copy`, status: null, subject: sub.value, body: body.value };
          try {
            await api.saveTpl(copy);
            api.tpls.push(copy);
            s2.close();
            draw();
            K.toast(`${copy.name} made.`);
          } catch (e) {
            K.toast(`Not saved (${e?.code || 'error'}).`);
          }
        }
      },
    });
    const prev = () => {
      const p = s2.el.querySelector('#t-prev');
      if (p) p.innerHTML = V.previewText({ subject: s2.el.querySelector('#t-sub').value, body: s2.el.querySelector('#t-body').value }, A.mergeVals(sample, api.cohorts, me));
    };
    s2.el.addEventListener('input', prev);
    prev();
  };

  // ----- swipe a row left on a touch screen: a short swipe shows Done, a long one marks it -----
  let sw = null;
  let swiped = false;
  const unswipe = (except) => {
    for (const li of main.querySelectorAll('.ib-li.is-open')) {
      if (li === except) continue;
      li.classList.remove('is-open');
      li.querySelector('.ib-row').style.transform = '';
      li.querySelector('.ib-sw')?.setAttribute('tabindex', '-1');
    }
  };
  main.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    const li = e.target.closest('.ib-li');
    if (!li?.querySelector('.ib-swipe') || e.target.closest('.ib-swipe')) return;
    unswipe(li);
    sw = { li, row: li.querySelector('.ib-row'), x0: e.clientX, y0: e.clientY, dx: 0, base: li.classList.contains('is-open') ? -96 : 0, on: false, id: e.pointerId };
  });
  main.addEventListener('pointermove', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x0;
    const dy = e.clientY - sw.y0;
    if (!sw.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; }
      if (Math.abs(dx) < 10) return;
      sw.on = true;
      sw.li.classList.add('is-swiping');
      try { sw.row.setPointerCapture(e.pointerId); } catch { /* the row moved */ }
    }
    sw.dx = Math.min(0, sw.base + dx);
    sw.row.style.transform = `translateX(${sw.dx}px)`;
  });
  const endSwipe = (e, cancel) => {
    if (!sw || e.pointerId !== sw.id) return;
    const { li, row, dx, on } = sw;
    sw = null;
    if (!on) return;
    swiped = true;
    setTimeout(() => { swiped = false; }, 120);
    li.classList.remove('is-swiping');
    const s = api.subs.find((x) => x.id === row.dataset.id);
    if (!cancel && s && dx < -li.clientWidth * 0.45) {
      row.style.transform = '';
      return setStatus(s, V.swipeTo(s.status));
    }
    const open = !cancel && dx < -40;
    li.classList.toggle('is-open', open);
    row.style.transform = open ? 'translateX(-96px)' : '';
    li.querySelector('.ib-sw')?.setAttribute('tabindex', open ? '0' : '-1');
  };
  main.addEventListener('pointerup', (e) => endSwipe(e, false));
  main.addEventListener('pointercancel', (e) => endSwipe(e, true));
  main.addEventListener('click', (e) => {
    if (!swiped) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  // ----- the page -----
  main.addEventListener('input', (e) => {
    if (e.target.id !== 'ib-q') return;
    S.q = e.target.value;
    draw();
  });
  main.addEventListener('click', async (e) => {
    if (!e.target.closest('.ib-swipe')) unswipe();
    const sg = e.target.closest('[data-seg]');
    if (sg) {
      if (sg.dataset.seg === 'tab') {
        S.tab = sg.dataset.v;
        if (S.tab !== 'forms' && sh?.pane) sh.close();
        history.replaceState(null, '', S.tab === 'forms' ? location.pathname + location.search : `#${S.tab}`);
      } else if (sg.dataset.seg === 'type') {
        S.type = sg.dataset.v;
        history.replaceState(null, '', S.type ? `#f/${S.type}` : location.pathname + location.search);
      }
      draw();
      main.querySelector(`[data-seg="${sg.dataset.seg}"][data-v="${sg.dataset.v}"]`)?.focus();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    K.closeMenus(main);
    const act = b.dataset.act;
    const keep = (sel) => main.querySelector(sel)?.focus();
    if (act === 'sub') return openSub(api.subs.find((s) => s.id === b.dataset.id));
    if (act === 'swipe') {
      const s = api.subs.find((x) => x.id === b.dataset.id);
      unswipe();
      return s && setStatus(s, V.swipeTo(s.status));
    }
    if (act === 'egroup') return openBulk(b.dataset.id);
    if (act === 'tpl') return openTpl(api.tpls.find((t) => t.id === b.dataset.id));
    if (act === 'status') {
      S.status = b.dataset.id || '';
      draw();
      return keep('#ib-h');
    }
    if (act === 'mine') {
      S.mine = !S.mine;
      draw();
      return keep('#ib-h');
    }
    if (act === 'sort') {
      S.sort = S.sort === 'old' ? 'new' : 'old';
      draw();
      return keep('#ib-h');
    }
    if (act === 'clear') {
      Object.assign(S, { type: '', status: '', q: '', mine: false });
      history.replaceState(null, '', location.pathname + location.search);
      draw();
      return keep('#ib-q');
    }
    if (act === 'link') return copy(new URL(V.FT[S.type].page, location.href).href, 'Form link copied.');
    if (act === 'csv') {
      const list = V.inboxRows(api.subs, S, me);
      K.downloadCsv(V.subCsv(list, nameOf), `${S.q ? 'search' : S.type || 'inbox'}-${K.istKey(new Date())}.csv`);
      api.logExport(list.length).catch(() => {});
      return K.toast(`Exported ${K.plural(list.length, 'message')}.`);
    }
  });

  draw();
  api.watch(draw, (e) => {
    root.innerHTML = K.gate('ib-h', 'Inbox', e?.code === 'permission-denied' ? 'The inbox needs an admin or reviewer account. Ask an admin.' : 'The forms could not load. Try again in a minute.');
  });
  if (openFirst) {
    // a copied link: open it once the messages are in (the live list arrives a moment after the first draw)
    let tries = 0;
    const look = () => {
      const s = api.subs.find((x) => x.id === openFirst);
      if (s) return openSub(s);
      if (++tries < 40) setTimeout(look, 250);
    };
    look();
  }
  const first = S.type && V.inboxRows(api.subs, S, me)[0];
  if (first && (R.state === 'open' || R.state === 'reply')) {
    await openSub(first);
    if (R.state === 'reply') subAct(first, 'reply');
  }
  if (R.state === 'bulk') openBulk('accepted');
  if (R.state === 'template' && api.tpls[0]) openTpl(api.tpls[0]);
}
