// The new Admin (v3), Settings: runs "Seen as it arrives" (owner approved 25 Nov 2026, mockups/m24-settings v1 with
// variation 3's history). admin v2's client (admin-v2/settings.client.js) still draws the page and saves its own
// settings (mail sender, reminders, the two email switches, the home zone, test addresses, services); this module:
//   - hands the view the rest of what the tiles show (useExtras) and remembers the chosen tile (#s-<tile>)
//   - saves the settings the page holds itself, each with Undo: who signs and the booking link (settings.voice.js),
//     form emails, the Docs page and seats (settings.prefs.js), the brand and track colours (settings.setup.js)
//   - keeps the right side in step while you type, without drawing the page again
//   - keeps "What changed" (settings.history.js) in the kit's side panel (ui/peek.js), with Undo on each change
//   - puts the right-click menus on tiles, rows, people, services and changes (ui/ctx.js)
// Stores: one storage for the page (localStorage on the site, memory in ?mock=1), the same one settings.prefs.client
// .js reads, so a sheet and a tile never disagree. Seats also go to the server through settings.prefs.js pushSeats.
// The change log: ?mock=1 starts from the sample (settings.tiles.mock.js); the live site keeps this visit's changes
// until the server writes settingsLog (docs/build/ADMIN-V3-BACKEND-PLAN.md, "Settings change log").
import * as P from './settings.prefs.js';
import * as V from './settings.view.js';
import { cleanBooking } from './settings.voice.js';
import { loadSetup, saveSetup } from './settings.setup.js';
import { TILES, TILE_IDS, stageHtml, tileHtml, tilesFor, icon, hh } from './settings.stage.js';
import { addChange, historyHtml, markUndone } from './settings.history.js';
import { mountColour, paintColours, paintTonal, parseHex, TRACK_SWATCHES, BRAND_SWATCHES } from '../ui/colour.js';
import { upgradeFaces } from '../ui/face.js';
import { mountPeek } from '../ui/peek.js';
import { bindMenu, copyWithToast } from '../ui/ctx.js';
import { setSelect } from '../ui/select.js';
import { closeSheet, openSheet } from '../ui/sheet.js';

const TILE_KEY = 'aisin.v3.settingsTile';
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/i;

/** A storage kept in memory (the sample page): nothing it holds outlives the visit. */
export function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

/**
 * Records a change once its save is sure: at once when nothing goes to the server (pending is null), after the server
 * took it otherwise; a refused save records nothing (R3-3). Resolves true when it was recorded.
 */
export function recordAfter(pending, rec) {
  if (!pending || typeof pending.then !== 'function') {
    rec();
    return Promise.resolve(true);
  }
  return pending.then(
    () => {
      rec();
      return true;
    },
    () => false,
  );
}

/** The tile a hash asks for: #s-<tile> (or #s-<tile>:<setting>), and the old hashes other pages link to. */
export function tileFromHash(hash) {
  let h;
  try {
    h = decodeURIComponent(String(hash || '').replace(/^#/, ''));
  } catch {
    return null; // a broken link (#s-%E0) opens the gallery, never a page error
  }
  if (h === 's-history') return { tile: '', setting: '', history: true };
  const m = /^s-([a-z]+)(?::([\w.:-]{1,60}))?$/.exec(h);
  if (m && TILE_IDS.includes(m[1])) return { tile: m[1], setting: m[2] || '' };
  if (/^c-[\w-]+$/.test(h)) return { tile: 'services', setting: '' }; // one service's sheet
  return Object.hasOwn(SHEET_TILE, h) ? { tile: SHEET_TILE[h], setting: '' } : null;
}

/** The old hashes and each sheet's hash, with the tile whose row opens it (the sheet still opens over that tile). */
export const SHEET_TILE = Object.freeze({
  reminders: 'reminders',
  zone: 'time',
  'my-calendar': 'time',
  connectors: 'services',
  more: 'services',
  mail: 'services',
  emails: 'data',
  demo: 'data',
  cohorts: 'cohorts',
  cohort: 'cohorts',
  'cohort-new': 'cohorts',
});

// ---------- the settings this page saves itself: read, write, words ----------

/** Every setting the page saves itself, read from the store. s: { store, cohortId }. */
export function readKey(key, s) {
  const [a, b] = String(key).split(/\.(.+)/);
  if (a === 'voice') return P.loadPref('voice', s.store)[b];
  if (a === 'sending') return P.loadPref('sending', s.store)[b];
  if (key === 'docsTheme') return P.loadPref('docsTheme', s.store);
  if (a === 'setup') return loadSetup(s.store)[b];
  if (a === 'program') return loadSetup(s.store).programs.find((p) => p.name === b)?.colour;
  if (a === 'seats') return P.seatsFor(P.loadPref('seats', s.store), s.cohortId)[b];
  return undefined;
}
/** Writes one setting; returns the problem in plain words, or ''. */
export function writeKey(key, value, s) {
  const [a, b] = String(key).split(/\.(.+)/);
  if (a === 'voice') {
    const v = { ...P.loadPref('voice', s.store), [b]: typeof value === 'string' ? value.trim() : value };
    if (b === 'booking' && !cleanBooking(v.booking)) return 'The booking link must be a full https:// address.';
    if (b === 'name' && !v.name) return 'Give the persona a name.';
    if (b === 'ownName' && v.mode === 'own' && !v.ownName) return 'Write your name.';
    P.savePref('voice', v, s.store);
    return '';
  }
  if (a === 'sending') {
    const v = { ...P.loadPref('sending', s.store), [b]: typeof value === 'string' ? value.trim() : value };
    if (b === 'replyTo' && v.replyTo && !EMAIL.test(v.replyTo)) return 'That reply address does not look right.';
    P.savePref('sending', v, s.store);
    return '';
  }
  if (key === 'docsTheme') {
    P.savePref('docsTheme', value, s.store);
    return '';
  }
  if (a === 'setup' || a === 'program') {
    const cur = loadSetup(s.store);
    if (a === 'program') {
      if (!parseHex(value)) return 'Pick a colour.';
      saveSetup({ ...cur, programs: cur.programs.map((p) => (p.name === b ? { ...p, colour: parseHex(value) } : p)) }, s.store);
    } else saveSetup({ ...cur, [b]: value }, s.store);
    return '';
  }
  if (a === 'seats') {
    const all = P.loadPref('seats', s.store);
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > P.SEATS_MAX) return `Seats are a whole number from 1 to ${P.SEATS_MAX}.`;
    P.savePref('seats', { ...all, [s.cohortId]: { ...P.seatsFor(all, s.cohortId), [b]: n } }, s.store);
    return '';
  }
  return 'That setting is not kept here.';
}

/** The label and the words for a value, as "What changed" shows them. */
export function describe(key, v, s) {
  const [a, b] = String(key).split(/\.(.+)/);
  const voice = P.loadPref('voice', s.store);
  const L = {
    'voice.mode': 'Who signs',
    'voice.name': 'Persona name',
    'voice.ownName': 'My name',
    'voice.org': 'Organisation',
    'voice.gender': 'Persona gender',
    'voice.booking': 'Booking link',
    'sending.fromName': 'Form emails sender',
    'sending.replyTo': 'Replies go to',
    'sending.quietFrom': 'No email from',
    'sending.quietTo': 'No email until',
    'sending.dailyLimit': 'Form emails a day, at most',
    docsTheme: 'Docs page',
    'setup.brand': 'Brand colour',
    'setup.short': 'Short name',
    'n:confirmations': 'Confirmation email',
    'n:teamNotices': 'Form notices to the team',
    zone: 'Home time zone',
  };
  const label = L[key] || (a === 'program' ? `${b} colour` : a === 'seats' ? `${b} seats` : key);
  let words = v;
  if (String(key).startsWith('n:')) words = v === true || v === 'On' ? 'On' : 'Off';
  else if (key === 'voice.mode') words = { persona: voice.name, own: voice.ownName || 'My name', org: voice.org }[v] || v;
  else if (a === 'sending' && b.startsWith('quiet')) words = hh(v);
  else if (key === 'sending.replyTo') words = v || 'The sending address';
  else if (key === 'docsTheme') words = v === 'white' ? 'White' : 'Cream';
  else if (key === 'setup.brand') words = { text: 'Brand', tone: v };
  else if (a === 'program') words = { text: b, tone: v };
  else if (a === 'seats') words = `${v} ${Number(v) === 1 ? 'seat' : 'seats'}`;
  else if (key === 'setup.short') words = v || 'None';
  return { label, words: words && typeof words === 'object' ? words : String(words ?? '') };
}
const tileOfKey = (key) => {
  const a = String(key).split('.')[0];
  if (a === 'voice' || a === 'sending' || key.startsWith('n:')) return 'emails';
  if (a === 'setup' || a === 'program' || key === 'docsTheme') return 'colours';
  if (a === 'seats') return 'cohorts';
  if (key === 'zone') return 'time';
  return 'emails';
};

/**
 * root: the Settings section. opts: { mock, store, toast(text, { undo }) }.
 * Returns { wrap(views), refresh(), cohorts(list) }.
 */
export function mountTiles(root, { mock = false, store = null, toast = () => {}, sample = null, log = [], loadTeam = null } = {}) {
  const S = {
    store: store || globalThis.localStorage,
    tile: null,
    who: 0,
    msg: '',
    drafts: {},
    errs: {},
    history: [...log],
    histTile: '',
    team: null,
    cohorts: null,
    vm: null,
    ui: null,
  };
  try {
    S.tile = sessionStorage.getItem(TILE_KEY);
  } catch {
    /* no storage: the first tile */
  }
  const fromHash = tileFromHash(location.hash);
  if (fromHash?.tile) S.tile = fromHash.tile;
  // on a phone (PHONE-PLAN.md phase 2) the tiles are a settings list; a row pushes its tile's screen (Back returns)
  const mq = globalThis.matchMedia?.('(max-width: 760px)'); // ui/phone.js PHONE_MEDIA
  const phone = () => !!mq?.matches;
  S.pushed = !!fromHash?.tile;
  let pushedHere = false; // pushed by a tap here, so Back goes back in the browser's history
  mq?.addEventListener?.('change', () => redraw());
  const shell = () => globalThis.aisinShell || {};
  const cohort = () => shell().cohort || null;
  const ctx = () => ({ store: S.store, cohortId: cohort()?.id || 'default' });
  const me = () => ({ uid: shell().me?.uid || 'me', name: shell().me?.name || 'You' });
  const undos = new Map(); // history id -> put the old value back

  // ---------- what the view reads ----------
  // a typed value shows in the preview at once, before it is saved (a value that would not save shows as typed)
  const withDrafts = (base, prefix) => {
    const out = { ...base };
    for (const [k, v] of Object.entries(S.drafts)) if (k.startsWith(`${prefix}.`)) out[k.slice(prefix.length + 1)] = v;
    return out;
  };
  const data = () => {
    const c = cohort();
    const voice = withDrafts(P.loadPref('voice', S.store), 'voice');
    if (S.drafts['voice.booking'] !== undefined && !cleanBooking(S.drafts['voice.booking'])) voice.booking = S.drafts['voice.booking'] ? S.drafts['voice.booking'] : '';
    return {
      tile: S.tile,
      who: S.who,
      msg: S.msg,
      drafts: S.drafts,
      errs: S.errs,
      voice,
      sending: withDrafts(P.loadPref('sending', S.store), 'sending'),
      replies: P.loadPref('replies', S.store),
      seats: P.seatsFor(P.loadPref('seats', S.store), c?.id || 'default'),
      docsTheme: P.loadPref('docsTheme', S.store),
      setup: withDrafts(loadSetup(S.store), 'setup'),
      cohortName: c?.name || '',
      team: S.team,
      cohorts: S.cohorts,
      sample,
      me: shell().me || null,
      now: Date.now(),
      phone: phone(),
      pushed: phone() && S.pushed,
      changesToday: S.history.filter((h) => !h.undone && new Date(h.at).toDateString() === new Date().toDateString()).length,
    };
  };
  V.useExtras(data);

  // ---------- after each draw: colours, faces, the colour pickers, the toolbar ----------
  const paint = (el) => {
    paintColours(el);
    for (const t of el.querySelectorAll('[data-tone]')) paintTonal(t, t.dataset.tone);
    for (const t of el.querySelectorAll('[data-at]')) {
      const v = `${Math.max(0, Math.min(100, Number(t.dataset.at) || 0))}%`;
      if (t.matches('em')) t.style.width = v;
      else t.style.left = v;
    }
    upgradeFaces(el);
  };
  const remember = (tile) => {
    try {
      sessionStorage.setItem(TILE_KEY, tile);
    } catch {
      /* fine */
    }
  };
  function mountColours() {
    for (const el of root.querySelectorAll('.st-colour[data-st-colour]:not(.pt-col)')) {
      const kind = el.dataset.stColour;
      const key = kind === 'brand' ? 'setup.brand' : `program.${el.dataset.name}`;
      mountColour(el, {
        value: el.dataset.value,
        mode: kind === 'brand' ? 'brand' : 'tag',
        label: el.dataset.label,
        sample: kind === 'brand' ? 'Book a call' : el.dataset.name,
        // tracks never take blue or violet; each row shows only its colour until clicked (declutter review 25 Nov 2026)
        swatches: kind === 'brand' ? BRAND_SWATCHES : TRACK_SWATCHES,
        folded: true,
        onChange: (hex) => change(key, hex, { light: true }),
        toast: (t) => toast(t),
      });
    }
  }
  function bar() {
    const tools = document.getElementById('v2-topr');
    let slot = document.getElementById('st-bar');
    if (!slot && tools) {
      slot = document.createElement('div');
      slot.id = 'st-bar';
      slot.className = 'st-bar';
      slot.innerHTML = `<button type="button" class="p-toolbar-btn st-hbtn" id="st-hbtn" aria-label="What changed" aria-haspopup="dialog" aria-expanded="false">${icon('clock')}<span>What changed</span></button>`;
      tools.before(slot);
    }
    const sub = document.getElementById('ax-sub');
    if (sub && !sub.textContent) sub.textContent = 'Changes save as you make them. A sheet saves with its button.';
  }
  function hydrate() {
    if (!root.querySelector('.st-work')) return;
    paint(root.querySelector('.st-main') || root);
    mountColours();
    bar();
    checkPending();
    refreshESheet();
    // the first draw: a link (search, a copied link) may name a setting or the history
    if (fromHash && !arrived) {
      arrived = true;
      setTimeout(() => (fromHash.history ? openHistory('') : goSetting(fromHash.setting)), 120);
    }
  }
  let arrived = false;

  // one draw at a time: a field that loses focus while the page is redrawn fires its own change, which must not draw again
  let drawing = false;
  const redraw = () => {
    if (drawing) return;
    drawing = true;
    try {
      root.dispatchEvent(new CustomEvent('st:redraw'));
    } finally {
      drawing = false;
    }
  };
  // the right side and the tiles only: what a key press changes, with the focus left where it is
  function light() {
    const D = V.dataFor(S.vm || {}, data());
    const stage = root.querySelector('#st-stage');
    if (stage) {
      const f = document.activeElement;
      const key = stage.contains(f) ? f?.getAttribute('data-st-who') : null;
      stage.innerHTML = stageHtml(V.tileFor(D), D);
      paint(stage);
      if (key != null) stage.querySelector(`[data-st-who="${key}"]`)?.focus();
    }
    const gal = root.querySelector('.st-gal');
    if (gal) {
      const on = V.tileFor(D);
      const f = gal.contains(document.activeElement) ? document.activeElement.dataset.tile : null;
      gal.innerHTML = tilesFor(D)
        .map((t) => tileHtml(t, D, t.id === on))
        .join('');
      paint(gal);
      if (f) gal.querySelector(`[data-tile="${f}"]`)?.focus();
    }
    if (peek.isOpen) peek.refresh();
  }

  // ---------- one change, saved, recorded, with Undo ----------
  function record(key, was, now, undo, { label = '', tile = '' } = {}) {
    const d0 = describe(key, was, ctx());
    const d1 = describe(key, now, ctx());
    const before = S.history[0];
    S.history = addChange(S.history, { key, tile: tile || tileOfKey(key), label: label || d0.label, was: d0.words, now: d1.words, who: me(), undo: !!undo });
    const head = S.history[0];
    if (head && head !== before && undo && !undos.has(head.id)) undos.set(head.id, undo);
  }
  /** Saves key = value (the old value comes from the store), records it, offers Undo. light: no full redraw. */
  function change(key, value, { light: lightOnly = false, quietToast = false } = {}) {
    const was = readKey(key, ctx());
    if (JSON.stringify(was) === JSON.stringify(value)) return true;
    const err = writeKey(key, value, ctx());
    if (err) {
      S.errs = { ...S.errs, [key]: err };
      redraw();
      return false;
    }
    const { [key]: _e, ...rest } = S.errs;
    S.errs = rest;
    delete S.drafts[key];
    const back = () => {
      writeKey(key, was, ctx());
      pushSeat(key, value, was)?.catch(() => {}); // the refusal toast is already shown
      redraw();
    };
    // R3-3: a seat change goes in What changed only once the server took it; a refusal leaves no entry
    recordAfter(pushSeat(key, was, value), () => {
      record(key, was, value, back);
      if (peek.isOpen) peek.refresh();
    });
    if (lightOnly) light();
    else redraw();
    const { label } = describe(key, value, ctx());
    if (!quietToast)
      toast(`${label} saved`, () => {
        back();
        const h = S.history.find((x) => x.key === key && !x.undone);
        if (h) S.history = markUndone(S.history, h.id);
        light();
      });
    return true;
  }
  // seats live on the server too (admins; the store refuses others). A refusal puts the old number back.
  function pushSeat(key, was, now) {
    if (mock || !String(key).startsWith('seats.')) return null;
    const t = key.slice(6);
    const c = cohort();
    const all = P.seatsFor(P.loadPref('seats', S.store), c?.id || 'default');
    return P.pushSeats(c, { ...all, [t]: was }, { ...all, [t]: now }).catch((e) => {
      writeKey(key, was, ctx());
      redraw();
      toast(e?.message ? `Not saved. ${e.message}` : 'Not saved. Try again.');
      throw e;
    });
  }

  // admin v2's own saves that the history also shows: the two email switches and the home zone
  let pending = [];
  function checkPending() {
    const vm = S.vm;
    if (!vm) return;
    pending = pending.filter((p) => {
      const nowV = p.read(vm);
      if (nowV === p.now) {
        if (!p.undoing) record(p.key, p.was, p.now, p.undo, { label: p.label, tile: p.tile });
        return false;
      }
      return Date.now() - p.at < 8000;
    });
  }
  const notifUndo = (field, want) => () => goThen('emails', () => {
    const sw = root.querySelector(`[data-sw="n:${field}"]`);
    if (sw && sw.getAttribute('aria-checked') !== String(want)) {
      pending.push({ key: `n:${field}`, undoing: true, read: (vm) => vm.email?.notif?.[field], now: want, at: Date.now() });
      sw.click();
    }
  });
  const zoneUndo = (zone) => () => goThen('time', () => {
    const b = root.querySelector('#st-zone');
    if (!b || !zone) return;
    pending.push({ key: 'zone', undoing: true, read: (vm) => vm.zone, now: zone, at: Date.now() });
    setSelect(b, zone, { quiet: true });
    b.closest('form')?.requestSubmit();
  });
  function goThen(tile, fn) {
    if (S.tile !== tile) {
      setTile(tile);
      setTimeout(fn, 60);
    } else fn();
  }

  // ---------- the tiles ----------
  function setTile(id, { focus = false, hash = true } = {}) {
    if (!TILE_IDS.includes(id)) return;
    S.tile = id;
    S.msg = id === 'emails' ? S.msg : '';
    remember(id);
    if (hash) history.replaceState(null, '', `${location.pathname}${location.search}#s-${id}`);
    redraw();
    if (focus) root.querySelector(`#st-tile-${id}`)?.focus();
  }
  function goSetting(setting) {
    if (!setting) return;
    const row = root.querySelector(`[data-setting="${CSS.escape(setting)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('st-flash');
    void row.offsetWidth;
    row.classList.add('st-flash');
    row.querySelector('input, button, a')?.focus({ preventScroll: true });
  }
  const followHash = () => {
    const t = tileFromHash(location.hash);
    if (!t) return;
    if (t.history) return openHistory('');
    if (t.tile !== S.tile) setTile(t.tile, { hash: false });
    setTimeout(() => goSetting(t.setting), 80);
  };
  addEventListener('hashchange', followHash);
  // Back on the phone: the list again, the row of the tile that was open in focus
  function phoneBack() {
    const was = S.tile;
    S.pushed = false;
    pushedHere = false;
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    redraw();
    // after the page's own focus keeping has run: the row of the tile that was open
    setTimeout(() => root.querySelector(`[data-st-push="${CSS.escape(was || '')}"]`)?.focus({ preventScroll: true }), 0);
  }
  addEventListener('popstate', () => {
    if (!phone() || !S.pushed || tileFromHash(location.hash)?.tile) return;
    phoneBack();
  });

  root.addEventListener(
    'click',
    (e) => {
      // admin v2's two switches: note the change before its client saves it (capture: this runs first)
      const sw = e.target.closest('[data-sw^="n:"]') || e.target.closest('[data-tog]')?.querySelector('[data-sw^="n:"]');
      if (sw && !sw.disabled && root.querySelector('.st-work')) {
        const field = sw.dataset.sw.slice(2);
        const was = sw.getAttribute('aria-checked') === 'true';
        if (!pending.some((p) => p.key === `n:${field}` && p.undoing)) {
          pending.push({ key: `n:${field}`, label: field === 'confirmations' ? 'Confirmation email' : 'Form notices to the team', tile: 'emails', was: was ? 'On' : 'Off', now: !was, read: (vm) => vm.email?.notif?.[field], undo: notifUndo(field, was), at: Date.now() });
        }
      }
    },
    true,
  );
  root.addEventListener('click', (e) => {
    const push = e.target.closest('[data-st-push]');
    if (push) {
      S.pushed = true;
      history.pushState({ st: 'pushed' }, '', `${location.pathname}${location.search}#s-${push.dataset.stPush}`);
      pushedHere = true;
      setTile(push.dataset.stPush, { hash: false });
      root.closest('.ax-content')?.scrollTo?.(0, 0);
      return root.querySelector('.st-ptitle')?.focus({ preventScroll: true });
    }
    if (e.target.closest('[data-st-back]')) {
      if (pushedHere) return history.back();
      return phoneBack();
    }
    if (e.target.closest('[data-st-hist]')) return openHistory('', e.target.closest('[data-st-hist]'));
    const t = e.target.closest('[data-tile]');
    if (t && t.classList.contains('st-tile')) return setTile(t.dataset.tile, { focus: true });
    const who = e.target.closest('[data-st-who]');
    if (who) {
      S.who = Number(who.dataset.stWho) || 0;
      return light();
    }
    const m = e.target.closest('[data-st-msg]');
    if (m) {
      S.msg = S.msg === m.dataset.stMsg ? '' : m.dataset.stMsg;
      return redraw();
    }
    const sg = e.target.closest('[data-st-seg]');
    if (sg && !sg.disabled) return change(sg.dataset.stSeg, sg.dataset.v);
  });
  // a segmented choice moves with the arrow keys, as a radio group does; the tiles too, as tabs do
  root.addEventListener('keydown', (e) => {
    const sg = e.target.closest?.('[data-st-seg]');
    const tl = e.target.closest?.('.st-tile');
    const el = sg || tl;
    if (!el || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const list = [...el.parentElement.querySelectorAll(sg ? '[data-st-seg]' : '.st-tile')];
    const i = list.indexOf(el);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1) + list.length) % list.length;
    e.preventDefault();
    if (tl) return setTile(list[j].dataset.tile, { focus: true });
    list[j].click();
    setTimeout(() => root.querySelector(`[data-st-seg="${CSS.escape(sg.dataset.stSeg)}"][aria-checked="true"]`)?.focus(), 30);
  });
  // a field: the preview follows each key; Enter or leaving the field saves it
  root.addEventListener('input', (e) => {
    const f = e.target.closest?.('[data-st-in]');
    if (!f) return;
    S.drafts[f.dataset.stIn] = f.value;
    if (S.errs[f.dataset.stIn]) {
      const { [f.dataset.stIn]: _x, ...rest } = S.errs;
      S.errs = rest;
      f.removeAttribute('aria-invalid');
      root.querySelector(`#${CSS.escape(f.id)}-e`)?.remove();
    }
    light();
  });
  const commit = (f) => {
    const key = f.dataset.stIn;
    if (S.drafts[key] === undefined) return;
    change(key, f.value);
  };
  root.addEventListener('change', (e) => {
    const f = e.target.closest?.('[data-st-in]');
    if (f) return commit(f);
    // a number (the kit stepper: typed, or minus and plus); the kit has clamped it already
    const st = e.target.closest?.('input[data-st-step]');
    if (st) return change(st.dataset.stStep, Number(st.value), { quietToast: false });
    const s = e.target.closest?.('[data-st-sel]');
    if (s) return change(s.dataset.stSel, Number(s.value));
    if (e.target.id === 'st-zone' && S.vm) {
      const was = S.vm.zone;
      const now = e.target.value;
      if (now && now !== was) {
        if (!pending.some((p) => p.key === 'zone' && p.undoing)) pending.push({ key: 'zone', label: 'Home time zone', tile: 'time', was: was || 'Not set', now, read: (vm) => vm.zone, undo: was ? zoneUndo(was) : null, at: Date.now() });
        e.target.closest('form')?.requestSubmit();
      }
    }
  });
  root.addEventListener('keydown', (e) => {
    const f = e.target.closest?.('[data-st-in]');
    if (f && e.key === 'Enter') {
      e.preventDefault();
      commit(f);
    }
  });

  // ---------- Emails on a phone: a row opens its sheet (owner approved 25 Nov 2026, m27-phone-declutter/emails.html) ----------
  // The sheet is the kit's (ui/sheet.js, on the page's body), so its controls are wired here to the same saves as the
  // page's: a choice (data-st-seg), a field (data-st-in: the preview follows each key, Enter or leaving saves it).
  let esheet = null; // { kind, el }
  const esheetBody = (kind) => V.emailSheetHtml(kind, V.dataFor(S.vm || {}, data()));
  function refreshESheet() {
    if (!esheet || !esheet.el.isConnected) return;
    // the sheet belongs to the phone's Emails screen: Back, another tile or the computer width closes it
    if (!phone() || !S.pushed || V.tileFor(V.dataFor(S.vm || {}, data())) !== 'emails') return void closeSheet();
    const box = esheet.el.querySelector('[data-st-esh]');
    if (!box || box.contains(document.activeElement)) return; // never under a field being typed in
    box.innerHTML = esheetBody(esheet.kind);
  }
  function openESheet(kind, from) {
    if (!V.ESHEETS[kind]) return;
    const sh = openSheet({ title: V.ESHEETS[kind], html: `<div class="st-esh" data-st-esh="${kind}">${esheetBody(kind)}</div>`, back: from, onClose: () => (esheet = null) });
    esheet = { kind, el: sh.el };
    const el = sh.el;
    el.addEventListener('click', (e) => {
      const sg = e.target.closest('[data-st-seg]');
      if (!sg || sg.disabled) return;
      change(sg.dataset.stSeg, sg.dataset.v);
      const box = el.querySelector('[data-st-esh]');
      if (box) box.innerHTML = esheetBody(kind);
      el.querySelector(`[data-st-seg][data-v="${CSS.escape(sg.dataset.v)}"]`)?.focus();
    });
    el.addEventListener('input', (e) => {
      const f = e.target.closest?.('[data-st-in]');
      if (!f) return;
      S.drafts[f.dataset.stIn] = f.value;
      light();
    });
    const save = (f) => {
      if (S.drafts[f.dataset.stIn] === undefined) return;
      const ok = change(f.dataset.stIn, f.value);
      const box = el.querySelector('[data-st-esh]');
      if (box) box.innerHTML = esheetBody(kind);
      if (!ok) el.querySelector('[data-st-in]')?.focus();
    };
    el.addEventListener('change', (e) => {
      const f = e.target.closest?.('[data-st-in]');
      if (f) save(f);
    });
    el.addEventListener('keydown', (e) => {
      const f = e.target.closest?.('[data-st-in]');
      if (f && e.key === 'Enter') {
        e.preventDefault();
        save(f);
      }
    });
  }
  root.addEventListener('click', (e) => {
    const r = e.target.closest?.('[data-st-esheet]');
    if (r) openESheet(r.dataset.stEsheet, r);
  });

  // ---------- What changed: the kit's side panel ----------
  let closedAt = 0;
  const labels = Object.fromEntries(TILES.map((t) => [t.id, t.label]));
  const peek = mountPeek({
    label: 'What changed',
    rowSelector: '.st-h-it[data-row]',
    render: () => historyHtml({ list: S.history, now: Date.now(), zone: S.vm?.zone || 'UTC', me: me().uid, tile: S.histTile, live: !mock, labels }),
    onShow: () => {
      paint(peek.el);
      document.getElementById('st-hbtn')?.setAttribute('aria-expanded', 'true');
    },
    onClose: () => {
      closedAt = Date.now();
      document.getElementById('st-hbtn')?.setAttribute('aria-expanded', 'false');
    },
  });
  peek.el.classList.add('st-hpk');
  const openHistory = (tile = '', from = null) => {
    S.histTile = tile;
    if (peek.isOpen) peek.refresh();
    else peek.open('history', from || document.getElementById('st-hbtn'));
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('#st-hbtn');
    if (!b) return;
    if (peek.isOpen) return peek.close();
    if (Date.now() - closedAt < 300) return; // the press that closed it
    openHistory('', b);
  });
  function undoChange(id) {
    const h = S.history.find((x) => x.id === id);
    if (!h || h.undone) return;
    const fn = undos.get(id) || sampleUndo(h);
    if (!fn) return;
    S.history = markUndone(S.history, id);
    fn();
    peek.refresh();
    toast(`${h.label} is back as it was`);
  }
  // a sample change (?mock=1) knows the key and the old value; settings this page keeps go back directly
  function sampleUndo(h) {
    if (h.set === undefined) return null;
    if (h.key.startsWith('n:')) return notifUndo(h.key.slice(2), h.set);
    if (h.key === 'zone') return zoneUndo(h.set);
    return () => {
      writeKey(h.key, h.set, ctx());
      redraw();
    };
  }
  peek.el.addEventListener('click', (e) => {
    const u = e.target.closest('[data-undo-change]');
    if (u) return undoChange(u.dataset.undoChange);
    if (e.target.closest('[data-st-hist-all]')) return openHistory('');
    const go = e.target.closest('[data-st-go]');
    if (go) {
      e.preventDefault();
      setTile(go.dataset.stGo);
    }
  });

  // ---------- right-click ----------
  const linkTo = (tile, setting = '') => `${location.origin}${location.pathname}${location.search}#s-${tile}${setting ? `:${setting}` : ''}`;
  bindMenu(
    root,
    '[data-ctx="tile"]',
    () => [{ key: 'open', label: 'Open' }, { key: 'link', label: 'Copy link to this setting' }, '-', { key: 'hist', label: 'What changed here' }],
    (k, el) => {
      const id = el.dataset.tile;
      if (k === 'open') setTile(id, { focus: true });
      else if (k === 'link') copyWithToast(linkTo(id), 'Copied the link');
      else openHistory(id, el);
    },
  );
  bindMenu(
    root,
    '[data-ctx="setting"]',
    (el) => {
      const key = el.dataset.setting || '';
      const draft = el.querySelector('[data-st-in]');
      return [
        { key: 'link', label: 'Copy link to this setting' },
        ...(draft ? [{ key: 'copy', label: 'Copy the value' }] : []),
        '-',
        { key: 'hist', label: 'What changed here' },
        ...(key.startsWith('pf:') ? [] : []),
      ];
    },
    (k, el) => {
      const tile = S.tile || 'emails';
      if (k === 'link') copyWithToast(linkTo(tile, el.dataset.setting), 'Copied the link');
      else if (k === 'copy') copyWithToast(el.querySelector('[data-st-in]')?.value || '', 'Copied');
      else openHistory(tile, el);
    },
  );
  // the email preview: copy what people will read
  bindMenu(
    root,
    '[data-ctx="preview"]',
    () => [{ key: 'copy', label: 'Copy the email text' }],
    (k, el) => copyWithToast(el.innerText.trim(), 'Copied the email'),
  );
  bindMenu(
    root,
    '[data-ctx="person"]',
    (el) => [{ key: 'team', label: 'Open in Team' }, ...(el.dataset.email ? [{ key: 'email', label: 'Copy email' }] : [])],
    (k, el) => {
      if (k === 'team') location.assign(V.PAGES.team);
      else copyWithToast(el.dataset.email, 'Copied the email');
    },
  );
  bindMenu(
    root,
    '[data-ctx="service"]',
    (el) => [...(el.matches('a[href]') ? [{ key: 'open', label: 'Open' }] : []), { key: 'link', label: 'Copy link to Services' }],
    (k, el) => (k === 'open' ? el.click() : copyWithToast(linkTo('services'), 'Copied the link')),
  );
  bindMenu(
    peek.el,
    '[data-ctx="change"]',
    (el) => {
      const h = S.history.find((x) => x.id === el.dataset.change);
      if (!h) return [];
      return [...(!h.undone && h.undo ? [{ key: 'undo', label: 'Undo' }] : []), { key: 'go', label: 'Open this setting' }, { key: 'copy', label: 'Copy what changed' }];
    },
    (k, el) => {
      const h = S.history.find((x) => x.id === el.dataset.change);
      if (!h) return;
      if (k === 'undo') undoChange(h.id);
      else if (k === 'go') setTile(h.tile);
      else {
        const w = (v) => (v && typeof v === 'object' ? v.tone : v);
        copyWithToast(`${h.who.name || 'Someone'} changed ${h.label}: was ${w(h.was)}, now ${w(h.now)}`, 'Copied');
      }
    },
  );

  // ---------- the team, for the Team tile ----------
  if (loadTeam)
    loadTeam()
      .then((t) => {
        S.team = t;
        if (S.vm) light();
      })
      .catch(() => {});

  // after a sheet in settings.prefs.client.js saved: what changed there goes in the history too
  let snap = null;
  const TRACK = ['voice.mode', 'voice.name', 'voice.ownName', 'voice.org', 'voice.gender', 'voice.booking', 'sending.fromName', 'sending.replyTo', 'sending.quietFrom', 'sending.quietTo', 'sending.dailyLimit', 'docsTheme'];
  const takeSnap = () => Object.fromEntries([...TRACK, ...Object.keys(P.seatsFor({}, '')).map((t) => `seats.${t}`)].map((k) => [k, readKey(k, ctx())]));
  function fromSheet() {
    const now = takeSnap();
    if (snap)
      for (const k of Object.keys(now))
        if (JSON.stringify(now[k]) !== JSON.stringify(snap[k])) {
          const was = snap[k];
          record(k, was, now[k], () => {
            writeKey(k, was, ctx());
            redraw();
          });
        }
    snap = now;
    redraw();
  }

  return {
    /** The views admin v2's client draws with: the same module, with a step after each draw. */
    wrap(views) {
      return {
        ...views,
        renderSettings(vm, ui, extra) {
          S.vm = vm;
          S.ui = ui;
          if (!snap) snap = takeSnap();
          const html = views.renderSettings(vm, ui, extra);
          queueMicrotask(hydrate);
          return html;
        },
      };
    },
    refresh: fromSheet,
    cohorts(list) {
      S.cohorts = Array.isArray(list) ? list.map((c) => ({ id: c.id, name: c.name, status: c.status, tracks: c.tracks || [] })) : null;
      if (S.vm) light();
    },
    state: () => S,
  };
}
