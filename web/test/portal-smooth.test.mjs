// The portal smoothness guard (owner, 24 Nov 2026: "when login is happening it's so abrupt, like something jumping").
// docs/build/PORTAL-SMOOTHNESS-ANALYSIS.md names the jumps; this test keeps them from coming back. A real sign-in against
// the local Firebase emulators (never the live project), in a real browser, watching what is painted every 50 ms:
//   - no blank frame between the sign-in page and the account, nor on a tab switch
//   - a repeat visit to the account paints one state only (the person's view), never placeholders first
//   - no block moves more than 2 px when the fresh data arrives
//   - a signed-in person never sees the signed-out header on an account page
//   - a tab switch shows its content within 200 ms; sign in to account content within 600 ms
// Needs: npm run build, and the emulators (cd firebase && firebase emulators:start --only auth,firestore). Run with
//   npm run test:portal
// Skipped (not failed) when dist is not built, the emulators are not running, or no browser can start.
// PORTAL_RECORD=<folder> also saves frames of each step (for the before and after contact sheets).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const AUTH_EMU = 'http://127.0.0.1:9099', FS_EMU = 'http://127.0.0.1:8080', PROJECT = 'aisafetyindia-nov2026';
const RECORD = process.env.PORTAL_RECORD || '';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.avif': 'image/avif' };
const fileFor = (pathname) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};
function serve() {
  const server = createServer((req, res) => {
    const hit = fileFor(new URL(req.url, 'http://x').pathname);
    if (!hit) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(hit)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(hit));
  });
  return new Promise((done) => server.listen(0, 'localhost', () => done(server)));
}
const up = async (u) => { try { await fetch(u, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; } };

// a verified person with a profile and a submitted application, made in the emulators only
async function makePerson() {
  const email = `smooth.${Date.now()}@example.com`, password = 'a-long-test-password-1';
  const r = await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, displayName: 'Asha Verma', returnSecureToken: true }) });
  const { localId: uid } = await r.json();
  await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uid, emailVerified: true }) });
  const put = (path, fields) => fetch(`${FS_EMU}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' }, body: JSON.stringify({ fields }) });
  await put(`users/${uid}`, { name: { stringValue: 'Asha Verma' }, email: { stringValue: email }, city: { stringValue: 'Bengaluru' }, hub: { stringValue: 'bengaluru' }, interests: { arrayValue: { values: [{ stringValue: 'technical' }] } } });
  return { email, password, uid };
}

// what is painted now: one word for the state, the header, and where the main blocks sit
const LOOK = () => {
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const st = document.documentElement.dataset.state || '';
  const main = document.querySelector('.acc-main'), card = document.querySelector('.a-card');
  let kind = 'other';
  if (main) {
    const head = [...main.querySelectorAll('.acc-sec h1, .acc-sec h2')].find(vis);
    kind = st === 'loading' ? 'placeholders' : head ? 'content' : 'blank';
  } else if (card) {
    const step = [...document.querySelectorAll('.a-step')].find((s) => !s.hidden);
    kind = vis(card) && step ? `signin:${step.dataset.step}` : document.documentElement.dataset.authCheck ? 'wait' : 'blank';
  } else if (!document.body || !document.body.innerText.trim()) kind = 'blank';
  const me = document.getElementById('me');
  const rects = main ? [...main.querySelectorAll('.acc-sec h1, .acc-sec > h2, .acc-sec .card, .acc-sec .group, .acc-sec .wk')].filter(vis).slice(0, 8).map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)]; }) : [];
  return { at: Date.now(), path: location.pathname, kind, signedHeader: !!(me && me.classList.contains('is-in')), rects };
};

// a frame as painted now, through the DevTools protocol (it does not wait for the page to finish loading, as page.screenshot does)
const cdps = new WeakMap();
async function snap(page, file) {
  let c = cdps.get(page); if (!c) { c = await page.context().newCDPSession(page); cdps.set(page, c); }
  const shot = await Promise.race([c.send('Page.captureScreenshot', { format: 'png' }), new Promise((r) => setTimeout(() => r(null), 400))]);
  if (!shot) return; const { data } = shot;
  writeFileSync(file, Buffer.from(data, 'base64'));
}
async function watch(page, ms, act, shots) {
  const out = []; let stop = false, done = false, n = 0;
  // samples for at least ms, and until the action has finished (a slow first load must still be watched to its end)
  const loop = (async () => { const t0 = Date.now(); while (!stop && (Date.now() - t0 < ms || (!done && Date.now() - t0 < 15000))) {
    try { const l = await page.evaluate(LOOK); l.t = Date.now() - t0; out.push(l);
      if (shots && n < 40) { await snap(page, join(shots, `${String(n).padStart(2, '0')}-${l.t}ms.png`)); n++; } } catch { out.push({ t: Date.now() - t0, kind: 'nav' }); }
    await new Promise((r) => setTimeout(r, shots ? 10 : 50)); } })();
  const started = Date.now(); try { await act(); } finally { done = true; } const took = Date.now() - started;
  await loop; stop = true; return { out, took };
}
// the states in order, repeats and navigation gaps dropped
const states = (out) => out.filter((l) => l.kind !== 'nav').map((l) => l.kind).filter((k, i, a) => i === 0 || k !== a[i - 1]);
const firstContent = (out) => out.find((l) => l.kind === 'content');
const moved = (out) => { const c = out.filter((l) => l.kind === 'content' && l.rects.length); if (c.length < 2) return 0; const a = c[0].rects, b = c[c.length - 1].rects;
  let m = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(a[i][k] - b[i][k])); return m; };

for (const [w, h] of [[1440, 900], [390, 844]]) {
  test(`the portal is smooth at ${w} px`, { timeout: 120000 }, async (t) => {
    if (!existsSync(join(DIST, 'signin.html'))) return t.skip('web/dist is not built');
    if (!(await up(AUTH_EMU)) || !(await up(FS_EMU))) return t.skip('the Firebase emulators are not running');
    let chromium; try { ({ chromium } = await import('playwright')); } catch { return t.skip('playwright is not installed'); }
    let browser; try { browser = await chromium.launch(); } catch { return t.skip('no browser can start here'); }
    const server = await serve(); const base = `http://localhost:${server.address().port}`;
    const shots = (name) => { if (!RECORD) return null; const d = join(RECORD, `${w}`, name); mkdirSync(d, { recursive: true }); return d; };
    const report = {};
    try {
      const who = await makePerson();
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await ctx.newPage();
      // 1 the sign-in page: the card is on the first frame
      const s1 = await watch(page, 1500, async () => { await page.goto(`${base}/signin?emulator=1`, { waitUntil: 'commit' }); await page.waitForSelector('#email', { state: 'visible', timeout: 20000 }); }, shots('1-signin'));
      await page.waitForFunction(() => !!window.AUTH, null, { timeout: 20000 });   // 25 Nov 2026 (flaky): Firebase is ready before anything is typed
      const still = s1.out.filter((l) => l.kind === 'signin:email');
      report.signin = states(s1.out);
      assert.ok(still.length, 'the sign-in card shows');
      // 2 email, then password: the card changes step without a blank frame
      await page.fill('#email', who.email);
      const s2 = await watch(page, 600, () => page.click('#in-email .btn-primary'), shots('2-steps'));
      report.steps = states(s2.out);
      assert.ok(!states(s2.out).includes('blank'), `no blank frame between steps: ${states(s2.out)}`);
      // 3 sign in: straight to the account content, no blank frame, no placeholders, within 600 ms of the password being accepted
      await page.fill('#password', who.password);
      let accepted = 0;
      page.on('response', (r) => { if (!accepted && /accounts:signInWithPassword/.test(r.url())) accepted = Date.now(); });
      const logs = []; page.on('console', (m) => logs.push(m.text())); page.on('pageerror', (e) => logs.push(String(e)));
      const s3 = await watch(page, 4000, async () => { await page.click('#in-pw .btn-primary'); await page.waitForURL('**/account', { timeout: 8000, waitUntil: 'commit' }).catch(async (e) => { throw new Error(`no account: ${page.url()} alert=${await page.textContent('#pw-alert').catch(() => '')} logs=${logs.join(' | ').slice(0, 600)}`); }); await page.waitForFunction(() => document.documentElement.dataset.state && document.documentElement.dataset.state !== 'loading', null, { timeout: 8000 }); }, shots('3-signed-in'));
      report.signIn = states(s3.out);
      const fc = firstContent(s3.out);
      assert.ok(fc, 'the account content shows');
      const t0 = s3.out.length ? Date.now() - s3.out[s3.out.length - 1].t : 0;
      if (accepted) report.signInMs = fc.at - accepted;
      assert.ok(!states(s3.out).includes('blank'), `no blank frame from sign in to the account: ${states(s3.out)}`);
      assert.ok(!states(s3.out).includes('placeholders'), `the account opens filled after sign in: ${states(s3.out)}`);
      if (accepted) assert.ok(fc.at - accepted <= 600, `sign in to content ${fc.at - accepted} ms`);
      assert.ok(s3.out.filter((l) => l.path === '/account' && l.kind === 'content').every((l) => l.signedHeader), 'the signed-in header on the account');
      assert.ok(moved(s3.out) <= 2, `blocks moved ${moved(s3.out)} px when the data arrived`);
      await page.waitForTimeout(800);
      // 4 to 7 the tabs: in place, under 200 ms, no blank, the header and the sidebar never repaint
      for (const [label, path] of [['Account', '/account/settings'], ['Application', '/account/application'], ['Journey', '/account/journey'], ['Today', '/account']]) {
        const link = page.locator(w > 900 ? `.acc-side a[data-acc][href^="${path}"]` : `#acc-pages a[data-acc][href^="${path}"]`).first();
        await link.hover().catch(() => {}); await page.waitForTimeout(150);
        const marker = await page.evaluate(() => { const s = document.querySelector('.acc-side'); if (s) s.dataset.keep = String(Math.random()); return s ? s.dataset.keep : ''; });
        const tt = Date.now();
        const s = await watch(page, 900, async () => { await link.click(); await page.waitForFunction((p) => location.pathname === p, path, { timeout: 4000 }); }, shots(`tab-${label}`));
        const c = s.out.find((l) => l.kind === 'content' && l.path === path);
        report[`tab ${label}`] = { states: states(s.out), ms: c ? c.at - tt : null };
        assert.ok(c, `${label} shows its content`);
        assert.ok(c.at - tt <= 200 + 60, `${label}: ${c.at - tt} ms to content`);   // 60 ms: the 50 ms sampling step
        assert.ok(!states(s.out).includes('blank') && !states(s.out).includes('placeholders'), `${label}: ${states(s.out)}`);
        assert.ok(!s.out.some((l) => l.kind === 'nav'), `${label} switched in place, no page load`);
        assert.equal(await page.evaluate(() => document.querySelector('.acc-side')?.dataset.keep || ''), marker, `${label}: the sidebar stayed`);
      }
      // 8 a repeat visit: one painted state (the person's view), nothing moves
      const s8 = await watch(page, 1500, () => page.reload({ waitUntil: 'commit' }), shots('8-repeat'));
      report.repeat = states(s8.out);
      assert.ok(!states(s8.out).includes('placeholders'), `repeat visit paints the person's view first: ${states(s8.out)}`);
      assert.ok(moved(s8.out) <= 2, `repeat visit: blocks moved ${moved(s8.out)} px`);
      // 9 the sign-in page while signed in: straight to the account, the sign-in card never paints
      const s9 = await watch(page, 1500, () => page.goto(`${base}/signin`, { waitUntil: 'commit' }), shots('9-signin-again'));
      report.signinAgain = states(s9.out);
      if (process.env.PORTAL_DEBUG) t.diagnostic(JSON.stringify(s9.out.map((l) => [l.t, l.kind, l.path])));
      assert.ok(!states(s9.out).some((k) => k.startsWith('signin:')), `the sign-in form never shows to a signed-in person: ${states(s9.out)}`);
      // 10 security (review, 24 Nov 2026): a new tab on the same device has no proof of who it is yet, so the device copy
      //    of the last view is never painted before Firebase answers: placeholders first, then this person's view
      const tab2 = await ctx.newPage();
      // 25 Nov 2026 (flaky): watched until the person shows, not for a fixed 1.5 s (a slow Firebase load left nothing seen)
      const s10 = await watch(tab2, 1500, async () => { await tab2.goto(`${base}/account?emulator=1`, { waitUntil: 'commit' }); await tab2.waitForFunction(() => document.documentElement.dataset.state && document.documentElement.dataset.state !== 'loading', null, { timeout: 12000 }).catch(() => {}); });
      const seen10 = states(s10.out).filter((k) => k !== 'blank' && k !== 'nav');
      report.newTab = seen10;
      assert.equal(seen10[0], 'placeholders', `a new tab waits for Firebase before showing the kept view: ${seen10}`);
      assert.ok(seen10.includes('content'), 'then shows the person');
      await ctx.close();
      t.diagnostic(JSON.stringify(report));
    } finally {
      await browser.close(); server.close();
    }
  });
}
