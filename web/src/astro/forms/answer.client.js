// AISIN Forms, the answer page in the browser: /forms/answer?f=<formId>. No account needed for an open form (owner
// decision 6). formLoad gives the live version, the server time and, for open forms, a one-use load token; the answers
// are kept on this device (device.js) from the first tap and cleared only after formSubmit says Sent. The same
// clientId goes with every retry, so a double tap or a retry after a dropped network lands one answer.
// The page runs the server's own check (functions/src/forms/logic.js checkSubmission) for speed; the server decides.
// Review states: ?mock=1 &state=closed|notYet|answered|signIn|notMember|missing &fail=offline|closed|rate|invalid

import { checkSubmission } from '../../../../firebase/functions/src/forms/logic.js';
import { siteForHost, LIVE_SITE } from '../../../../shared/sites.js';
import { isOffline, makeApi } from './api.js';
import { answerCopy, safeStorage } from './device.js';
import { renderLoading, renderOpen, renderState, renderThanks } from './answer.view.js';
import { applyWidths, mountBar, whenReady } from './fx.frame.js';
import { countMdWords, mountRichText } from '../ui/richtext.js';
import { normaliseLink } from '../ui/link.js';
import { newClientId } from './ui.js';
import { cleanRules, keptAnswers, shownIds, visibleVersion } from './showwhen.js';
import '../ui/parts.css';
import './forms.css';
import './forms.answer.css';

const PHONE = '(max-width: 760px)';

export async function boot(root) {
  const api = makeApi();
  if (!(await whenReady())) return;
  const bar = mountBar(root, { title: 'Form', tools: '' });
  const view = document.createElement('div');
  root.append(view);
  const q = new URLSearchParams(location.search);
  const formId = q.get('f') || (api.mock ? 'sampleFormWeek3' : '');
  // the sample is reviewed from the Suite: Back returns to the form list, never to / (the member home)
  if (api.mock) for (const id of ['suite-teamback', 'suite-back']) document.getElementById(id)?.setAttribute('href', '/forms/?mock=1');
  // kept answers belong to this person on this device: keyed by form and uid (anon when signed out)
  const who = await api.user().catch(() => null);
  const copy = answerCopy(safeStorage(window), formId || 'none', who?.uid || null);
  const home = siteForHost(location.hostname)?.canonical || LIVE_SITE.canonical || 'https://www.aisafetyindia.org';
  const signInHref = `../signin?next=${encodeURIComponent(location.pathname + location.search)}`;
  const s = { form: {}, answers: {}, errors: {}, step: 0, phone: matchMedia(PHONE).matches, now: Date.now(), rules: null };
  // "Show this question when ...": only questions whose rules match are shown, checked and sent (none on live until the
  // server stores rules, so the full form shows there)
  const shown = () => visibleVersion(s.version, s.rules, s.answers);
  const shownKey = () => [...shownIds(s.version?.questions, s.rules, s.answers)].join(',');

  const show = (html) => {
    view.innerHTML = html;
    if (s.form.title) bar.setTitle(s.form.title);
    applyWidths(view);
    view.querySelector('[data-focus]')?.focus({ preventScroll: true });
  };
  const state = (kind, kept = false) => show(renderState(kind, s.form, { now: s.now, signInHref, kept, home }));
  const draw = (focus) => {
    s.now = Date.now();
    show(renderOpen({ ...s, version: shown() }));
    mountLong();
    if (focus) view.querySelector(focus)?.focus();
  };

  async function load() {
    show(renderLoading());
    if (!formId) return state('missing');
    let r;
    try {
      r = await api.load({ formId });
    } catch (e) {
      const reason = e.details?.reason;
      if (reason === 'signIn' || e.code === 'unauthenticated') return state('signIn');
      if (reason === 'verify') return state('verify');
      if (reason === 'notMember') return state('notMember');
      if (e.code === 'not-found' || e.code === 'invalid-argument') return state('missing');
      return state('error', !!copy.get());
    }
    s.form = r.form || {};
    s.offset = (r.serverNow || Date.now()) - Date.now();
    if (r.state !== 'open') return state(r.state, !!copy.get());
    s.version = r.version;
    let raw = null;
    try {
      raw = api.rules ? await api.rules({ formId }) : null;
    } catch {
      raw = null; // no rules readable: show the whole form, never hide a question by mistake
    }
    s.rules = cleanRules(raw, r.version.questions);
    s.token = r.token;
    const kept = copy.get();
    s.clientId = kept?.clientId || newClientId();
    s.answers = kept && kept.version === r.version.version ? kept.answers || {} : {};
    s.kept = Object.keys(s.answers).length > 0;
    copy.save({ version: s.version.version, clientId: s.clientId, answers: s.answers });
    draw();
  }

  let saveT = null;
  const keep = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => copy.save({ version: s.version.version, clientId: s.clientId, answers: s.answers }), 250);
  };
  const qOf = (id) => s.version.questions.find((x) => x.id === id);
  // the long answers are rich text boxes: each reports its Markdown here, kept like any other answer
  function mountLong() {
    for (const box of view.querySelectorAll('[data-rtq]')) {
      const id = box.dataset.rtq;
      const rt = box.querySelector('.pt-rt');
      if (!rt) continue;
      mountRichText(rt, {
        onInput: (md) => {
          s.answers[id] = md;
          if (s.errors[id]) {
            delete s.errors[id];
            box.closest('.fx-group')?.classList.remove('is-invalid');
            view.querySelector(`#a-${id}-e`)?.remove();
          }
          const q = qOf(id);
          const c = view.querySelector(`[data-count="${id}"]`);
          if (c && q?.maxWords) c.textContent = `${countMdWords(md)} of ${q.maxWords} words`;
          keep();
        },
      });
    }
  }
  // people type aisafetyindia.org: links are made into full https addresses before the check and the send
  const fixLinks = (qs, a) => {
    const o = { ...a };
    for (const q of qs) {
      if (q.type !== 'link' || typeof o[q.id] !== 'string' || !o[q.id].trim()) continue;
      const n = normaliseLink(o[q.id]);
      if (n.ok) o[q.id] = n.url.replace(/^http:\/\//i, 'https://');
    }
    return o;
  };
  const checkOne = (q) => checkSubmission({ questions: [q] }, fixLinks([q], { [q.id]: s.answers[q.id] })).errors[q.id];

  async function send() {
    const hp = view.querySelector('[data-hp]')?.value || '';
    const vis = shown();
    const sendAnswers = fixLinks(shown().questions, keptAnswers(s.version, s.rules, s.answers));
    const chk = checkSubmission(vis, sendAnswers);
    if (!chk.ok) {
      s.errors = chk.errors;
      const first = vis.questions.findIndex((x) => chk.errors[x.id]);
      if (s.phone) s.step = first;
      s.banner = null;
      draw(s.phone ? '.fx-qv input, .fx-qv textarea, .fx-qv select, .fx-qv .fx-choice' : `[data-qv="${vis.questions[first].id}"] input, [data-qv="${vis.questions[first].id}"] textarea, [data-qv="${vis.questions[first].id}"] select, [data-qv="${vis.questions[first].id}"] .fx-choice`);
      return;
    }
    copy.save({ version: s.version.version, clientId: s.clientId, answers: s.answers });
    s.sending = true;
    s.banner = null;
    draw();
    try {
      await api.submit({ formId, version: s.version.version, clientId: s.clientId, answers: sendAnswers, hp, ...(s.token ? { token: s.token } : {}) });
      copy.clear();
      s.now = Date.now();
      show(renderThanks(s, { home }));
      return;
    } catch (e) {
      s.sending = false;
      const reason = e.details?.reason;
      if (isOffline(e)) s.banner = { bad: true, retry: true, text: 'Not sent yet: no connection. Your answers are on this device.' };
      else if (e.code === 'invalid-argument' && e.details?.errors) {
        s.errors = e.details.errors;
        if (s.phone) s.step = Math.max(0, shown().questions.findIndex((x) => s.errors[x.id]));
        s.banner = { bad: true, text: e.message };
      } else if (reason === 'closed') return state('closed', true);
      else if (reason === 'answered') return state('answered');
      else if (reason === 'reload') {
        s.banner = { bad: true, text: 'The page was out of date, so it was loaded again. Your answers are kept. Check them and send.' };
        await load();
        s.banner = { bad: false, text: 'Loaded again. Your answers are kept. Check them and send.' };
        draw();
        return;
      } else s.banner = { bad: true, retry: e.code !== 'invalid-argument', text: e.message || 'Not sent yet. Your answers are on this device.' };
      draw('.fx-banner');
    }
  }

  root.addEventListener('input', (e) => {
    const id = e.target.dataset.q;
    if (!id || !s.version) return;
    const before = s.rules ? shownKey() : '';
    s.answers[id] = e.target.value;
    if (s.rules && shownKey() !== before) {
      keep();
      return draw(`[data-q="${id}"]`);
    }
    if (s.errors[id]) {
      delete s.errors[id];
      e.target.closest('.fx-group')?.classList.remove('is-invalid');
      e.target.removeAttribute('aria-invalid');
      const err = view.querySelector(`#a-${id}-e`);
      if (err) err.remove();
    }
    const q = qOf(id);
    const c = view.querySelector(`[data-count="${id}"]`);
    if (c && q.maxWords) {
      const n = String(e.target.value).trim() ? String(e.target.value).trim().split(/\s+/).length : 0;
      c.textContent = `${n} of ${q.maxWords} words`;
    }
    keep();
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.q && !b.classList.contains('pt-pick')) {
      const q = qOf(b.dataset.q);
      if (b.dataset.tick) s.answers[q.id] = s.answers[q.id] === true ? false : true;
      else if (q.type === 'multi') {
        const o = q.options[+b.dataset.o];
        const cur = Array.isArray(s.answers[q.id]) ? s.answers[q.id] : [];
        s.answers[q.id] = cur.includes(o) ? cur.filter((x) => x !== o) : [...cur, o];
      } else s.answers[q.id] = q.options[+b.dataset.o];
      delete s.errors[q.id];
      keep();
      draw(`[data-q="${q.id}"]${b.dataset.o != null ? `[data-o="${b.dataset.o}"]` : ''}`);
      return;
    }
    const a = b.dataset.act;
    if (a === 'reload') return load();
    if (a === 'forget') {
      copy.clear();
      s.answers = {};
      s.errors = {};
      s.kept = false;
      if (s.version) {
        s.step = 0;
        draw('[data-form="answer"] input, [data-form="answer"] textarea, [data-form="answer"] .fx-choice');
      } else load();
      return;
    }
    if (a === 'send' && !s.sending) return send();
    if (a === 'next' || a === 'back') {
      const q = shown().questions[s.step];
      if (a === 'next') {
        const err = checkOne(q);
        if (err) {
          s.errors[q.id] = err;
          return draw('.fx-qv input, .fx-qv textarea, .fx-qv select, .fx-qv .fx-choice');
        }
      }
      go(s.step + (a === 'next' ? 1 : -1));
    }
  });
  // arrow keys move between the options of one choice, as a radio group does
  root.addEventListener('keydown', (e) => {
    const b = e.target.closest?.('.fx-choice[role="radio"]');
    if (b && ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const all = [...b.parentNode.querySelectorAll('.fx-choice')];
      const i = (all.indexOf(b) + (['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : all.length - 1)) % all.length;
      all[i].click();
    } else if (e.key === 'Enter' && e.target.matches('input.fx-field') && s.phone) {
      e.preventDefault();
      view.querySelector('[data-act="next"], [data-act="send"]')?.click();
    }
  });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function go(i) {
    const qv = view.querySelector('.fx-qv');
    const focus = '.fx-qv input, .fx-qv textarea, .fx-qv select, .fx-qv .fx-choice[aria-checked="true"], .fx-qv .fx-choice';
    if (reduced.matches || !qv) {
      s.step = i;
      return draw(focus);
    }
    qv.classList.add('is-out'); // a soft fade, 200ms
    setTimeout(() => {
      s.step = i;
      draw();
      view.querySelector(focus)?.focus({ preventScroll: true });
    }, 200);
  }
  matchMedia(PHONE).addEventListener('change', (m) => {
    s.phone = m.matches;
    if (s.version && view.querySelector('[data-form="answer"]')) draw();
  });
  // back online: say so, the answers are still here
  addEventListener('online', () => {
    if (s.banner?.retry) {
      s.banner = { bad: false, retry: true, text: 'Back online. Send again when you are ready.' };
      draw();
    }
  });

  await load();
}
