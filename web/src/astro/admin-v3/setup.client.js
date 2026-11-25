// The new Admin (v3), the Setup assistant: the browser part. Mounts into <div id="setup-v3"> (pages/admin-v3/setup.astro).
// The drawing is setup.view.js; the answers are kept by the Settings code: who signs with settings.voice.js (saveVoice),
// the brand colour, short name, website and program colours with settings.setup.js (saveSetup), and the home time zone
// on the organisation record through the same server call Settings, Time zone uses (cohortSetup { op: 'homeZone' },
// admin-v2/settings.logic.js zoneRequest). Nothing is saved until the last step, so Back never leaves half an answer.
//
//   review mode (?mock=1 on a test host)   everything in memory; the sample organisation's name fills the first field
//   live                                   this browser's store plus the server call for the time zone
// Review states: ?mock=1 the sample; &state=loading; &state=fail (the time zone save fails); &firstrun=1 makes Today
// open this page as a first run would.
import * as K from '../admin-v2/inbox.kit.js';
import { zoneRequest } from '../admin-v2/settings.logic.js';
import * as V from './setup.view.js';
import { cleanVoice, loadVoice, saveVoice, voiceProblem, VOICE_KEY } from './settings.voice.js';
import { cleanSetup, loadSetup, nextColour, orgProblem, programProblem, saveSetup } from './settings.setup.js';
import { mountColour, paintColours, paintTonal } from '../ui/colour.js';
import { mountFields } from '../ui/fields.js';
import { upgradeFaces } from '../ui/face.js';
import { bindMenu } from '../ui/ctx.js';
import { showToast } from '../ui/toast.js';
import { gateHtml } from './plain.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};
// the sample organisation (review mode only): the name the sample frame already shows
const SAMPLE_ORG = Object.freeze({ name: 'AI Safety India', short: 'AISIN', site: 'https://aisafetyindia.org' });

/** The server call for the home time zone, made only when it is needed (live only). */
export function liveZoneSaver(root) {
  return async (data) => {
    const authUrl = root?.dataset?.auth || '/firebase/firebase-auth.js';
    const authMod = await import(/* @vite-ignore */ authUrl);
    const fns = await import(/* @vite-ignore */ `${authMod.SDK}/firebase-functions.js`);
    const functions = fns.getFunctions(authMod.app, root?.dataset?.region || 'asia-south1');
    try {
      return (await fns.httpsCallable(functions, 'cohortSetup')(data)).data;
    } catch (e) {
      if (e?.code === 'functions/not-found' || e?.code === 'functions/unavailable') throw new Error('Saving the time zone needs the server, which is not reachable now.');
      throw new Error('The time zone did not save.');
    }
  };
}

const allZones = () => {
  try {
    return typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC', 'Asia/Kolkata', 'Europe/London', 'America/New_York'];
  } catch {
    return ['UTC', 'Asia/Kolkata'];
  }
};

export async function boot({ root = typeof document === 'undefined' ? null : document.getElementById('setup-v3'), loc = typeof location === 'undefined' ? null : location } = {}) {
  if (!root) return;
  const doc = root.ownerDocument;
  const R = K.reviewOf(loc.search, loc.hostname);
  root.innerHTML = V.loadingHtml();
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  if (shell?.me?.role !== 'admin') {
    root.innerHTML = gateHtml('Setup assistant', V.ONLY_ADMIN);
    return;
  }
  const store = R.mock ? memory() : globalThis.localStorage;
  const saved = loadSetup(store);
  const voiceWas = R.mock ? cleanVoice(undefined) : loadVoice(store);
  let voiceStored = false;
  try {
    voiceStored = !R.mock && store?.getItem(VOICE_KEY) != null;
  } catch {
    /* storage off */
  }
  const browserZone = V.zoneName(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const orgZone = shell?.org?.homeZone || '';
  const saveZone = R.mock ? async () => {
    await new Promise((r) => setTimeout(r, 200));
    if (R.state === 'fail') throw new Error('The time zone did not save.');
  } : liveZoneSaver(root);

  const S = {
    step: 0,
    me: shell.me,
    // live: the name the organisation record or a saved voice holds, else empty (never a sample name)
    org: R.mock ? { ...SAMPLE_ORG } : { name: String(shell?.org?.name || (voiceStored ? voiceWas.org : '')).trim(), short: saved.short, site: saved.site },
    brand: saved.brand,
    voice: { mode: voiceWas.mode, name: voiceWas.name, gender: voiceWas.gender, face: voiceWas.face, ownName: voiceWas.ownName || (shell.me?.name || '') },
    programs: saved.programs.map((p) => ({ ...p })),
    tOpen: -1,
    zone: orgZone || saved.zone || browserZone,
    zoneFrom: orgZone ? 'org' : 'browser',
    zoneSet: false,
    tzOpen: false,
    problem: '',
    saveNote: '',
  };
  let zones = null;
  const zoneList = () => (zones = zones || allZones().map((z) => V.zoneBits(z)));

  const focusTitle = () => root.querySelector('#su-h')?.focus({ preventScroll: true });
  function draw(focus = '') {
    root.innerHTML = V.pageHtml(S);
    paintColours(root);
    for (const el of root.querySelectorAll('[data-tone]')) paintTonal(el, el.dataset.tone);
    upgradeFaces(root);
    wire();
    if (focus) root.querySelector(focus)?.focus({ preventScroll: true });
  }
  const go = (d) => {
    S.step = Math.max(0, Math.min(V.STEPS.length - 1, S.step + d));
    S.problem = '';
    S.tOpen = -1;
    S.tzOpen = false;
    draw();
    focusTitle();
    globalThis.scrollTo?.(0, 0);
  };
  const refreshPreview = () => {
    const p = root.querySelector('#su-prev');
    if (!p) return;
    p.outerHTML = V.voicePreview(S.voice, S.org.name);
    upgradeFaces(root);
  };

  // the answers are written once, at the end; the time zone goes to the organisation only when it changed
  async function finish() {
    S.saveNote = '';
    saveVoice({ ...S.voice, org: S.org.name }, store);
    saveSetup({ brand: S.brand, short: S.org.short, site: S.org.site, programs: S.programs, zone: S.zone, done: Date.now() }, store);
    const r = zoneRequest(S.zone, orgZone || undefined);
    if (r.data) {
      try {
        await saveZone(r.data);
      } catch (e) {
        S.saveNote = `${e?.message || 'The time zone did not save.'} Set it in Settings, Time zone.`;
      }
    }
  }

  function wire() {
    const orgf = root.querySelector('#su-orgf');
    if (orgf) {
      const defs = [{ id: 'su-oname', label: 'Organisation name' }, { id: 'su-oshort', label: 'Short name', optional: true }, { id: 'su-osite', label: 'Website', kind: 'url', optional: true }];
      const form = mountFields(orgf, defs, { doc });
      mountColour(root.querySelector('#su-brand'), { value: S.brand, mode: 'brand', label: 'Brand colour', onChange: (v) => { S.brand = v; } });
      orgf.addEventListener('submit', (e) => {
        e.preventDefault();
        const errs = form?.check?.() || [];
        const vals = form?.values?.() || {};
        const d = { name: String(vals['su-oname'] ?? orgf.querySelector('#su-oname').value).trim(), short: String(vals['su-oshort'] ?? '').trim(), site: String(vals['su-osite'] ?? '').trim() };
        const p = orgProblem(d);
        if (errs.length || p) {
          (orgf.querySelector('[aria-invalid]') || orgf.querySelector('#su-oname'))?.focus();
          return;
        }
        // the name is cleaned the way the voice cleans it (settings.voice.js), so every place shows the same words
        S.org = { name: d.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80), short: cleanSetup({ short: d.short }).short, site: cleanSetup({ site: d.site }).site };
        go(1);
      });
    }
    const voicef = root.querySelector('#su-voicef');
    if (voicef) {
      const pn = voicef.querySelector('#su-pname');
      pn?.addEventListener('input', () => { S.voice.name = pn.value.trim(); refreshPreview(); });
      const own = voicef.querySelector('#su-own');
      own?.addEventListener('input', () => { S.voice.ownName = own.value.trim(); refreshPreview(); });
      voicef.addEventListener('submit', (e) => {
        e.preventDefault();
        const p = voiceProblem({ ...S.voice, org: S.org.name || 'x' });
        if (p) {
          S.problem = p;
          draw(S.voice.mode === 'own' ? '#su-own' : '#su-pname');
          return;
        }
        go(1);
      });
    }
    const trackf = root.querySelector('#su-trackf');
    if (trackf) {
      trackf.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = trackf.querySelector('#su-tin');
        const name = input.value.replace(/\s+/g, ' ').trim();
        const p = programProblem(name, S.programs);
        if (p) {
          S.problem = p;
          draw('#su-tin');
          return;
        }
        S.programs.push({ name, colour: nextColour(S.programs) });
        S.problem = '';
        draw('#su-tin');
      });
    }
    const progf = root.querySelector('#su-progf');
    if (progf) {
      progf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = progf.querySelector('[data-go="next"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Saving'; }
        await finish();
        go(1);
      });
    }
    const tcp = root.querySelector('#su-tcp');
    if (tcp && S.programs[S.tOpen]) {
      const i = S.tOpen;
      mountColour(tcp, {
        value: S.programs[i].colour,
        mode: 'tag',
        label: `Colour for ${S.programs[i].name}`,
        sample: S.programs[i].name,
        onChange: (v) => {
          S.programs[i].colour = v;
          const row = root.querySelector(`[data-prog="${i}"]`);
          const pill = row?.querySelector('.su-pill');
          if (pill) paintTonal(pill, v);
          row?.querySelector('.su-colbtn i')?.style.setProperty('--c', v);
        },
      });
    }
    const tzq = root.querySelector('#su-tzq');
    if (tzq) {
      const list = root.querySelector('#su-tzl');
      const paint = () => { list.innerHTML = V.zoneListHtml(V.zoneHits(zoneList(), tzq.value), S.zone); };
      tzq.addEventListener('input', paint);
      tzq.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('[data-zone]')?.focus(); }
        if (e.key === 'Escape') { e.preventDefault(); S.tzOpen = false; draw('[data-act="tz"]'); }
      });
      list.addEventListener('keydown', (e) => {
        const all = [...list.querySelectorAll('[data-zone]')];
        const at = all.indexOf(doc.activeElement);
        if (e.key === 'ArrowDown' && at >= 0) { e.preventDefault(); all[Math.min(all.length - 1, at + 1)]?.focus(); }
        if (e.key === 'ArrowUp' && at >= 0) { e.preventDefault(); (at === 0 ? tzq : all[at - 1]).focus(); }
        if (e.key === 'Escape') { e.preventDefault(); S.tzOpen = false; draw('[data-act="tz"]'); }
      });
      paint();
      tzq.focus();
    }
  }

  const removeProgram = (i) => {
    const was = S.programs.map((p) => ({ ...p }));
    const name = S.programs[i]?.name;
    if (!name) return;
    S.programs.splice(i, 1);
    S.tOpen = -1;
    draw();
    showToast(`${name} removed`, { doc, undo: () => { S.programs = was; draw(); } });
  };

  root.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) {
      if (g.dataset.go === 'back') return go(-1);
      if (g.type === 'submit') return; // the form checks itself, then moves on
      return go(1);
    }
    const vm = e.target.closest('[data-vmode]');
    if (vm) {
      S.voice.mode = vm.dataset.vmode;
      S.problem = '';
      draw(`[data-vmode="${vm.dataset.vmode}"]`);
      return;
    }
    const gd = e.target.closest('[data-gender]');
    if (gd) {
      S.voice.gender = gd.dataset.gender;
      root.querySelectorAll('[data-gender]').forEach((b) => b.setAttribute('aria-checked', String(b === gd)));
      return;
    }
    const av = e.target.closest('[data-av]');
    if (av) {
      S.voice.face = av.dataset.av;
      root.querySelectorAll('[data-av]').forEach((b) => b.setAttribute('aria-checked', String(b === av)));
      refreshPreview();
      return;
    }
    const tc = e.target.closest('[data-tcol]');
    if (tc) {
      const i = Number(tc.dataset.tcol);
      S.tOpen = S.tOpen === i ? -1 : i;
      draw(`[data-tcol="${i}"]`);
      return;
    }
    const rm = e.target.closest('[data-rm]');
    if (rm) return removeProgram(Number(rm.dataset.rm));
    const zn = e.target.closest('[data-zone]');
    if (zn) {
      S.zone = zn.dataset.zone;
      S.zoneSet = true;
      S.tzOpen = false;
      draw('[data-act="tz"]');
      showToast(`Time zone set to ${S.zone}`, { doc });
      return;
    }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    if (a.dataset.act === 'tz') {
      S.tzOpen = !S.tzOpen;
      draw(S.tzOpen ? '' : '[data-act="tz"]');
    } else if (a.dataset.act === 'later') later();
  });
  // put off: it will not open by itself again here; Settings, Setup assistant opens it any time
  function later() {
    saveSetup({ ...loadSetup(store), done: Date.now() }, store);
    showToast('Open it any time from Settings', { doc });
    globalThis.location?.assign?.(`${V.TODAY_HREF}${V.withoutFirstRun(loc.search)}`);
  }

  // right click the card (owner rule 9; audit 25 Nov): the step's own moves, the same as its buttons, and Finish later.
  // Bound before the program rows, so a right-click on a program opens the program's menu over this one.
  bindMenu(
    root,
    '[data-ctx="setup"]',
    (card) => {
      const next = card.querySelector('[data-go="next"], [data-act="open"]');
      return [
        ...(next ? [{ key: 'next', label: next.textContent.trim() }] : []),
        ...(card.querySelector('[data-go="back"]') ? [{ key: 'back', label: 'Back' }] : []),
        '-',
        { key: 'later', label: 'Finish later' },
      ];
    },
    (key, card) => {
      if (key === 'next') card.querySelector('[data-go="next"], [data-act="open"]')?.click();
      else if (key === 'back') card.querySelector('[data-go="back"]')?.click();
      else if (key === 'later') later();
    },
    { doc },
  );

  // right click a program (owner rule 9): its colour and Remove with Undo, the same as the buttons on the row
  bindMenu(
    root,
    '[data-ctx="program"]',
    () => [{ key: 'colour', label: 'Change colour' }, '-', { key: 'rm', label: 'Remove', danger: true }],
    (key, target) => {
      const i = Number(target.dataset.prog);
      if (key === 'rm') removeProgram(i);
      if (key === 'colour') { S.tOpen = i; draw(`[data-tcol="${i}"]`); }
    },
    { doc },
  );

  draw();
}
