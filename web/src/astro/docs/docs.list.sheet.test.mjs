// node --test --test-concurrency=1 web/src/astro/docs/docs.list.sheet.test.mjs
// Docs step 7: the New sheet (Make weekly docs) is a dialog opened with showModal; Cancel at the left, one verb at the right; Esc,
// the focus trap and the backdrop are the browser's; focus goes back to the button that opened it. Run with a very small DOM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { all, FEl, installDom } from './docs.list.fakedom.mjs';

const doc = installDom('?mock=1&as=admin');
const V = await import('./docs.view.list.js');
const { openNew } = await import('./docs.sheet.client.js');
const src = readFileSync(new URL('./docs.sheet.client.js', import.meta.url), 'utf8');
const openNewSrc = src.slice(src.indexOf('export async function openNew'), src.indexOf('// ---------- share'));

const cohorts = [{ id: 'c2', name: 'Cohort 2', sessionCount: 8 }];

test('the dialog: one title, Cancel first, one verb, one grouped list, three rows, a text button at the foot', () => {
  const d = V.newDialog({ cohorts, weekCount: 8 });
  assert.equal(d.tagName, 'dialog');
  assert.equal(d.getAttribute('aria-labelledby'), 'dl-new-h');
  assert.equal(d.querySelector('#dl-new-h').textContent, 'Make weekly docs');
  const bar = d.querySelector('.suite-dialog-bar');
  const buttons = bar.querySelectorAll('button');
  assert.equal(buttons[0].textContent, 'Cancel');
  assert.equal(buttons[1].textContent, 'Make docs');
  assert.equal(buttons[1].getAttribute('type'), 'submit');
  assert.equal(all(d).filter((e) => e.classList.contains('is-main')).length, 1, 'one main button');
  assert.equal(d.querySelectorAll('.ax-group').length, 1);
  assert.equal(d.querySelectorAll('.ax-row').length, 3);
  assert.equal(d.querySelectorAll('.dl-wk').length, 8);
  assert.ok(d.querySelectorAll('.dl-wk').every((b) => b.getAttribute('aria-pressed') === 'false'));
  assert.equal(d.querySelector('#dl-from [aria-pressed=true]').textContent, 'Now');
  assert.equal(d.querySelector('#dl-from').querySelectorAll('button').length, 2);
  assert.equal(d.querySelector('#dl-newtpl').textContent, 'New template');
  assert.ok(d.querySelector('#dl-newtpl').classList.contains('dl-textbtn'));
  assert.ok(!/grabber|glass/.test(all(d).map((x) => x.className).join(' ')), 'no grabber, no glass');
  assert.ok(!/One doc for each group/.test(d.textContent), 'the help paragraph is gone');
  assert.equal(V.newDialog({ cohorts, weekCount: 3 }).querySelectorAll('.dl-wk').length, 3, 'one toggle for each session of the cohort');
});

test('hostile cohort names are text, not markup', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const d = V.newDialog({ cohorts: [{ id: 'c"1', name: evil }], weekCount: 1 });
  assert.ok(d.textContent.includes(evil));
  assert.ok(!all(d).some((e) => e.tagName === 'img'));
});

// a form that behaves a little like the real one: .cohort is the select, whose value is the first option
function makeEnv() {
  const root = new FEl('div');
  const opener = new FEl('button');
  opener.setAttribute('data-dl-new', '1');
  const toasts = [];
  const calls = { weekly: [], template: [] };
  const api = {
    cohorts: async () => cohorts,
    createWeekly: async (r) => {
      calls.weekly.push(r);
      return { made: r.weeks.map((w) => ({ docId: `d${w}` })), skipped: [] };
    },
    createTemplate: async (r) => {
      calls.template.push(r);
      return { docId: 't9' };
    },
  };
  return { root, opener, toasts, api, calls, toast: (m) => toasts.push(m) };
}
const open = async (env, apiOver = {}) => {
  await openNew({ root: env.root, api: { ...env.api, ...apiOver }, toast: env.toast, opener: env.opener });
  const dlg = env.root.querySelector('#dl-newsheet');
  const form = dlg.querySelector('form');
  Object.defineProperty(form, 'cohort', { value: { value: 'c2' } });
  return { dlg, form };
};

test('opening: showModal, focus inside, the sheet is in the page once', async () => {
  const env = makeEnv();
  const { dlg } = await open(env);
  assert.equal(dlg.modal, true);
  assert.equal(dlg.open, true);
  assert.ok(FEl.active && dlg.querySelectorAll('select, button').includes(FEl.active), 'focus is inside the sheet');
  await open(env);
  assert.equal(env.root.querySelectorAll('#dl-newsheet').length, 1, 'opening again replaces it');
});

test('Cancel and a click on the backdrop close it, and focus goes back to the button that opened it', async () => {
  const env = makeEnv();
  let { dlg, form } = await open(env);
  await form.querySelector('[data-dl-cancel]').click();
  assert.equal(dlg.open, false);
  assert.equal(FEl.active, env.opener);
  assert.equal(env.root.querySelector('#dl-newsheet'), null, 'the sheet is removed when it closes');
  FEl.active = null;
  ({ dlg } = await open(env));
  await dlg.dispatch('click', { target: dlg });
  assert.equal(dlg.open, false);
  assert.equal(FEl.active, env.opener);
  ({ dlg, form } = await open(env));
  await form.click(); // a click inside the sheet does not close it
  assert.equal(dlg.open, true);
});

test('Esc and the focus trap are the dialog\'s own: the client adds no key handler and no scrim', () => {
  assert.doesNotMatch(openNewSrc, /keydown|Escape|scrim|focus trap|offsetParent/);
  assert.match(openNewSrc, /showModal\(\)/);
  assert.match(openNewSrc, /addEventListener\('close'/);
});

test('weeks toggle, Now or A day before, and Make docs sends the chosen weeks in order', async () => {
  const env = makeEnv();
  const { dlg, form } = await open(env);
  const wk = form.querySelectorAll('.dl-wk');
  await wk[2].dispatch('click', { target: wk[2] });
  await wk[0].dispatch('click', { target: wk[0] });
  assert.equal(wk[2].getAttribute('aria-pressed'), 'true');
  await wk[2].dispatch('click', { target: wk[2] });
  assert.equal(wk[2].getAttribute('aria-pressed'), 'false');
  await wk[2].dispatch('click', { target: wk[2] });
  const seg = form.querySelectorAll('#dl-from button');
  await seg[1].dispatch('click', { target: seg[1] });
  assert.equal(seg[0].getAttribute('aria-pressed'), 'false');
  assert.equal(seg[1].getAttribute('aria-pressed'), 'true');
  await form.dispatch('submit');
  assert.deepEqual(env.calls.weekly, [{ cohortId: 'c2', weeks: [1, 3], membersFrom: 'dayBefore' }]);
  assert.equal(dlg.open, false, 'the sheet closes');
  assert.deepEqual(env.toasts, ['2 docs made']);
});

test('"Choose at least one week" is one quiet line inside the sheet (a note on the page would sit behind the modal)', async () => {
  const env = makeEnv();
  const { dlg, form } = await open(env);
  await form.dispatch('submit');
  const note = dlg.querySelector('.dl-msg');
  assert.equal(note.textContent, 'Choose at least one week');
  assert.equal(note.hidden, false);
  assert.equal(note.getAttribute('role'), 'alert');
  assert.equal(env.calls.weekly.length, 0);
  assert.deepEqual(env.toasts, []);
  const wk = form.querySelectorAll('.dl-wk')[0];
  await wk.dispatch('click', { target: wk });
  assert.equal(note.hidden, true, 'it clears when a week is chosen');
});

test('a failure keeps the sheet open, says so inside it, and the button works again; one doc says "doc"', async () => {
  const env = makeEnv();
  let n = 0;
  const { dlg, form } = await open(env, { createWeekly: async (r) => { if (!n++) throw new Error('Could not make the docs. Try again.'); return { made: [{}], skipped: [{}, {}] }; } });
  const wk = form.querySelectorAll('.dl-wk')[0];
  await wk.dispatch('click', { target: wk });
  await form.dispatch('submit');
  assert.equal(dlg.open, true);
  assert.equal(dlg.querySelector('.dl-msg').textContent, 'Could not make the docs. Try again.');
  assert.equal(form.querySelector('[type=submit]').disabled, false);
  await form.dispatch('submit');
  assert.deepEqual(env.toasts, ['1 doc made, 2 already there']);
});

test('one tap makes one template; Make docs cannot run twice at once', async () => {
  const env = makeEnv();
  const { form } = await open(env);
  const tb = form.querySelector('#dl-newtpl');
  const a = tb.click();
  const b = tb.click();
  await Promise.all([a, b]);
  assert.equal(env.calls.template.length, 1);
  assert.deepEqual(env.calls.template[0], { cohortId: 'c2', title: 'Session doc' });
  assert.match(src, /if \(tb\.disabled\) return;/);
  assert.match(src, /if \(btn\.disabled\) return;/);
  const env2 = makeEnv();
  let release;
  const slow = new Promise((r) => (release = r));
  const { form: f2 } = await open(env2, { createWeekly: async (r) => { env2.calls.weekly.push(r); await slow; return { made: [{}], skipped: [] }; } });
  const w = f2.querySelectorAll('.dl-wk')[0];
  await w.dispatch('click', { target: w });
  const s1 = f2.dispatch('submit');
  const s2 = f2.dispatch('submit');
  release();
  await Promise.all([s1, s2]);
  assert.equal(env2.calls.weekly.length, 1);
});

test('the toast: one status line, hidden at first, gone by itself', async () => {
  const root = new FEl('div');
  const realSet = globalThis.setTimeout;
  globalThis.setTimeout = () => 0; // the 5 second timer is not waited for
  const say = V.makeToast(root);
  const el = root.querySelector('.suite-toast');
  assert.equal(el.hidden, true);
  assert.equal(el.getAttribute('role'), 'status');
  say('3 docs made');
  assert.equal(el.hidden, false);
  assert.equal(el.textContent, '3 docs made');
  assert.ok(!all(el).some((e) => e.tagName === 'svg' || e.tagName === 'img'), 'no icon, no colour');
  globalThis.setTimeout = realSet;
});

test('the old sheet is not used by the list any more', () => {
  const client = readFileSync(new URL('./docs.list.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(client, /newSheet|sheets\(/);
  assert.doesNotMatch(openNewSrc, /V\.newSheet|grabber|glass/);
  void doc;
});
