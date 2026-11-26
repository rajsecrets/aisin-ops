// The new Admin (v3), Certificates: the browser part. Mounts into <div id="certificates"> (certificates.astro).
// The data is admin v2's: admin-v2/certificates.client.js mockApi (the ?mock=1 sample) and liveApi (firebase-certs.js:
// the accepted applications, the certificates, the cohorts). Who is on track comes from the cohort setup's read only
// preview (admin-v2/cohort-setup.data.js: the sample's numbers, or the cohortSetup callable { op: 'preview' }); when
// that cannot be read the tiles are left out. Gate: an admin, or an operator with the Certificates power, as on v2.
// Who gets a certificate and who does not is drawn for a finished cohort (real data). Issue certificates is drawn only in
// review mode (?mock=1): the real issue is a browser write that sends no email and has no hold and no Undo, so it has no
// honest 10 second Undo. In review mode it works on the sample, with the confirm and Undo (nextstep.js words).
// Review: &cohortstatus=Closing|Closed|Running (the sample cohort in that status, see nextstep.js).

import certificate from '../../data/certificate.json';
import { newId, placeholderSigs, programmeOf } from '../../static/certificate.js';
import { liveApi, mockApi } from '../admin-v2/certificates.client.js';
import { cohortName, completionFor, fromApp, fromCert, progOf } from '../admin-v2/certificates.view.js';
import { liveStore, mockStore } from '../admin-v2/cohort-setup.data.js';
import { valueOf } from '../admin-v2/cohort-setup.logic.js';
import * as K from '../admin-v2/inbox.kit.js';
import { backendFor, reviewOf as peopleReview } from '../admin-v2/people.client.js';
import * as NS from './nextstep.js';
import { makeSheet, makeToast } from './sessions.kit.js';
import * as V from './certificates.view.js';
import { bindMenu } from './parts/ctx.js';
import { bindRowActions } from '../ui/swipe.js';
import { upgradeFaces } from './parts/face.js';
import { showToast } from './parts/toast.js';

const MESSAGES = {
  power: 'You need the Certificates power for this. Ask an admin.',
  admin: 'Certificates need an admin account. Ask an admin.',
  load: 'Certificates could not load. Try again in a minute.',
};

// The three tiles open People, so they count the way People counts (the same numbers, the same list): the tile and the
// list it opens cannot disagree. Without the People power, or when the read fails, null.
async function peopleStanding(cohort) {
  try {
    const api = await backendFor(peopleReview());
    const r = await api.listPeople({ cohortId: cohort.id, tab: 'participants', filter: null, trackId: null, view: 'checklist', q: '', cursor: null, limit: 1 });
    const c = r?.counts;
    if (!c || ![c.participants, c.atRisk, c.outOfReach].every(Number.isFinite)) return null;
    return { outOfReach: c.outOfReach, atRisk: c.atRisk, onTrack: Math.max(0, c.participants - c.atRisk - c.outOfReach - (Number(c.notPlaced) || 0)) };
  } catch {
    return null;
  }
}

async function standingOf(R, cohort) {
  if (!cohort) return { standing: null, rule: null };
  const people = await peopleStanding(cohort);
  if (people) return { standing: people, rule: await ruleFor(R, cohort) };
  return standingFromSetup(R, cohort);
}

async function ruleFor(R, cohort) {
  try {
    if (R.mock) {
      const CS = (await import('../admin-v2/cohort-setup.mock.json')).default;
      const rec = CS.cohorts.find((c) => c.id === cohort.id || c.name === cohort.name);
      return rec ? V.ruleOf(rec, valueOf) : null;
    }
    return V.ruleOf(cohort, valueOf);
  } catch {
    return null;
  }
}

async function standingFromSetup(R, cohort) {
  const maxMissedFor = (rec) => (t) => valueOf(rec, t, 'maxMissed');
  try {
    if (R.mock) {
      // the cohort setup's sample holds the misses; it names the cohort the same way
      const CS = (await import('../admin-v2/cohort-setup.mock.json')).default;
      const rec = CS.cohorts.find((c) => c.id === cohort.id || c.name === cohort.name);
      if (!rec) return { standing: null, rule: null };
      const standing = await mockStore(CS).preview(rec.id, { record: rec, maxMissedFor: maxMissedFor(rec) });
      return { standing, rule: V.ruleOf(rec, valueOf) };
    }
    const standing = await liveStore().preview(cohort.id, { maxMissedFor: maxMissedFor(cohort) });
    return { standing, rule: V.ruleOf(cohort, valueOf) };
  } catch (e) {
    console.warn('[CERTIFICATES] standing', e?.code || e);
    return { standing: null, rule: V.ruleOf(cohort, valueOf) };
  }
}

export async function boot({ esc, root = document.getElementById('certificates') } = {}) {
  if (!root) return;
  V.useEscape(esc);
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-retry]')) location.reload();
  });
  const R = K.reviewOf(location.search, location.hostname);
  if (R.mock && R.state === 'loading') return void (root.innerHTML = V.renderLoading());
  const shell = await K.waitShell();
  if (!K.allowed(shell, ['certificates'])) return void (root.innerHTML = V.renderMessage(MESSAGES.power));
  let api;
  try {
    api = R.mock ? await mockApi(R) : await liveApi();
  } catch (e) {
    root.innerHTML = V.renderMessage(e?.code === 'permission-denied' ? MESSAGES.admin : MESSAGES.load, e?.code !== 'permission-denied');
    return;
  }
  const today = K.istKey(api.now);
  const D = { certs: new Map(), apps: null, cohorts: new Map(), got: false, extra: { standing: null, rule: null }, cohort: null, busy: false };
  const CFG = Object.fromEntries(Object.entries(certificate).filter(([k]) => !k.startsWith('_')));
  const sigsOk = !placeholderSigs(CFG);
  const reviewStatus = NS.reviewStatus(location.search, location.hostname);
  const toast = makeToast(document);
  const sheet = makeSheet(document);
  try {
    for (const c of await api.cohorts()) D.cohorts.set(c.id, c.data);
  } catch {
    /* no cohort: the finish date and the rule are left out */
  }

  const model = () => ({ ...V.buildCertificates({ certs: D.certs, cohort: D.cohort, today, mock: !!R.mock, status: NS.statusNow(window.aisinShell?.cohort, reviewStatus), apps: D.apps, sigsOk, ...D.extra }), busy: D.busy });
  // what the viewer has chosen on the page: a group of faces (cf) and the search words (q)
  // on a phone: who is held back (review mode), the issued list pushed over the page (view), and its search (pq)
  const UI = { cf: '', q: '', held: new Set(), view: '', pq: '' };
  const draw = () => {
    if (!D.got) return;
    const vm = model();
    root.innerHTML = V.renderCertificates(vm, UI);
    V.afterDraw(vm, root);
    upgradeFaces(root);
  };
  // the badges only, so the search field keeps its focus while you type
  const drawBadges = () => {
    const box = root.querySelector('[data-badges]');
    if (!box || !D.got) return;
    box.innerHTML = V.badgesHtml(model(), UI);
    upgradeFaces(box);
  };

  // Issue certificates (review mode only): the confirm, the sample issue, then 10 seconds of Undo. Anyone held back on
  // the phone is left out of the issue and counted with those who do not get one.
  const heldOut = (m) => m.who.gets.filter((g) => !UI.held.has(g.id));
  const issueOf = (m) => {
    const n = m.who.gets.length - heldOut(m).length;
    return { ...m.issue, gets: m.issue.gets - n, not: m.issue.not + n };
  };
  const issueOpen = () => {
    const m = model();
    if (!R.mock || !m.issue || D.busy) return;
    sheet.set(V.issueSheetHtml(issueOf(m)), '[data-autofocus]');
  };
  // ids: one person (a swiped row's Issue, no confirm: Undo stands in for it), else everyone ready and not held
  const issueGo = async (ids = null) => {
    const m = model();
    if (!R.mock || !m.issue || !m.issue.ok || D.busy || !D.apps) return;
    const gets = ids ? m.who.gets.filter((g) => ids.includes(g.id)) : heldOut(m);
    if (!gets.length) return;
    sheet.close();
    D.busy = true;
    draw();
    const w = NS.issueWords({ gets: gets.length, not: m.issue.gets + m.issue.not - gets.length });
    const items = gets
      .map((g) => D.apps.get(g.id))
      .filter(Boolean)
      .map((a) => ({ appId: a.id, holderName: a.name, programme: progOf(CFG, a), cohort: cohortName(D.cohorts, a.cohortId), completedOn: completionFor(D.cohorts, a.cohortId, today), prefix: programmeOf(CFG, progOf(CFG, a)).prefix }));
    let ok = [];
    try {
      ok = (await api.issue(items, api.me, (p) => newId(p, Number(today.slice(0, 4))))).ok;
    } catch {
      ok = [];
    }
    D.busy = false;
    draw();
    if (!ok.length) return toast.show('Could not issue. No certificate was issued.');
    toast.show(w.toast, {
      seconds: NS.UNDO_SECONDS,
      done: w.done,
      undo: async () => {
        try {
          for (const x of ok) await api.remove({ id: x.id, appId: x.appId }, api.me);
          toast.show(w.undone);
        } catch {
          toast.show('Could not undo. Check the certificates, then try again.');
        }
      },
    });
  };
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('#ax-ce-bar [data-issue], [data-ce-ph] [data-issue]')) issueOpen();
    else if (e.target.closest('dialog.ax-sh [data-issue-go]')) issueGo();
  });
  // a group of faces filters the badges; a second click shows everyone again
  root.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-cf]') : null;
    if (!b) return;
    UI.cf = UI.cf === b.dataset.cf ? '' : b.dataset.cf;
    root.querySelectorAll('[data-cf]').forEach((x) => {
      const on = x.dataset.cf === UI.cf;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', String(on));
    });
    drawBadges();
  });
  root.addEventListener('input', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.matches('[data-ce-pq]')) {
      UI.pq = e.target.value;
      const box = root.querySelector('[data-ce-prows]');
      if (box) {
        box.innerHTML = V.phoneIssuedRowsHtml(model(), UI);
        upgradeFaces(box);
      }
      return;
    }
    if (!e.target.matches('[data-ce-q]')) return;
    UI.q = e.target.value;
    drawBadges();
  });

  // the phone: the issued row pushes the full list (Back, or the browser's Back, returns); a ready row swipes for Hold
  // and Issue, and a long press or right click opens the same two as a menu
  let pushedHere = false;
  const content = () => document.getElementById('v2-content');
  const pushIssued = (push = true) => {
    UI.view = 'issued';
    if (push) {
      history.pushState({ ce: 'issued' }, '', `${location.pathname}${location.search}#issued`);
      pushedHere = true;
    }
    draw();
    content()?.scrollTo?.(0, 0);
    root.querySelector('[data-ce-ph] .ce-plt')?.focus({ preventScroll: true });
  };
  const popIssued = () => {
    UI.view = '';
    UI.pq = '';
    pushedHere = false;
    draw();
    root.querySelector('[data-ce-push]')?.focus({ preventScroll: true });
  };
  root.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-ce-push]')) return pushIssued();
    if (e.target.closest('[data-ce-back]')) {
      if (pushedHere) return history.back();
      history.replaceState(null, '', `${location.pathname}${location.search}`);
      return popIssued();
    }
  });
  addEventListener('popstate', () => {
    if (UI.view && location.hash !== '#issued') popIssued();
  });
  if (location.hash === '#issued') UI.view = 'issued';
  const readyAct = (key, id) => {
    const p = (model().people || []).find((x) => x.id === id);
    if (!p) return;
    if (key === 'issue') return issueGo([id]);
    if (key !== 'hold') return;
    UI.held.add(id);
    draw();
    toast.show(`Held back ${p.name}`, {
      seconds: NS.UNDO_SECONDS,
      done: `${p.name} is held back. No certificate for now`,
      undo: () => {
        UI.held.delete(id);
        draw();
      },
    });
  };
  bindRowActions(root, '[data-ce-ready]', () => V.readyMenu(model()), (key, el) => readyAct(key, el.getAttribute('data-ce-ready')));
  // right-click a badge: Open certificate, Copy certificate link, Copy email (only what the badge already shows)
  const copy = async (text, said) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(said);
    } catch {
      showToast('Could not copy. Select the text and copy it yourself');
    }
  };
  bindMenu(root, '[data-ctx-ce]', (el) => V.badgeMenu(el), (key, el) => {
    const cert = el.getAttribute('data-cert');
    if ((key === 'issue' || key === 'hold') && el.getAttribute('data-ce-id')) return readyAct(key, el.getAttribute('data-ce-id'));
    if (key === 'open' && cert) location.assign(cert);
    else if (key === 'link' && cert) copy(new URL(cert, location.origin).href, 'Copied the certificate link');
    else if (key === 'email' && el.getAttribute('data-email')) copy(el.getAttribute('data-email'), 'Copied the email');
  });
  // the cohort the shell has chosen, and who is on track in it
  const follow = async (sh) => {
    // the frame's cohort says whether it is running; the record (an old sample or the database) only adds its end date
    const mine = sh?.cohort;
    const rec = mine ? (D.cohorts.has(mine.id) ? { id: mine.id, ...D.cohorts.get(mine.id) } : [...D.cohorts].map(([id, c]) => ({ id, ...c })).find((c) => c.name === mine.name) || null) : V.pickCohort(D.cohorts, {});
    D.cohort = V.cohortNow(mine, rec, sh?.org?.homeZone || sh?.zone || undefined);
    D.extra = await standingOf(R, D.cohort);
    draw();
  };
  document.addEventListener('v2:cohort', (e) => follow(e.detail || window.aisinShell));

  root.innerHTML = V.renderLoading();
  api.watchCertificates(
    (list) => {
      D.certs = new Map(list.map((x) => [x.id, fromCert(x.id, x.data)]));
      D.got = true;
      draw();
    },
    (e) => {
      root.innerHTML = V.renderMessage(e?.code === 'permission-denied' ? 'Certificates could not be read: access was refused. Ask the site owner to check the access rules.' : MESSAGES.load, true);
    },
  );
  try {
    // who has finished: the accepted applications (real data). Without them the two groups are left out.
    api.watchAccepted(
      (list) => {
        D.apps = new Map(list.map((x) => [x.id, fromApp(x.id, x.data)]));
        draw();
      },
      () => {
        D.apps = null;
      },
    );
  } catch {
    D.apps = null;
  }
  await follow(shell);
}
