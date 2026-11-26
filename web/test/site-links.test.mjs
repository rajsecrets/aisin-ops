// Links from the app to the public website (web/src/static/site-links.js): built from the canonical address in
// shared/sites.js, never written out by hand, and never a bare "/events" that would open the app's own 404.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { LIVE_SITE, SITES, TEST_SITES } from '../../shared/sites.js';
import { siteHrefs, siteOrigin, siteUrl } from '../src/static/site-links.js';
import { ROUTES } from '../src/astro/member/cohort-participant.model.js';
import { shellLink, websitePath } from '../src/astro/lib/links.ts';

const MEMBER = new URL('../src/astro/member/', import.meta.url);
const read = (name) => readFileSync(new URL(name, MEMBER), 'utf8');
const memberFiles = readdirSync(MEMBER).filter((f) => /\.(html|js|ts)$/.test(f) && !/\.(test|mock)\./.test(f));

test('each app host links its own website; any other host links the live one', () => {
  for (const s of SITES) {
    assert.equal(siteOrigin(s.appHost), s.canonical, s.id);
    assert.equal(siteUrl('/events', s.appHost), `${s.canonical}/events`);
  }
  assert.equal(siteOrigin('apps-test.aisafetyindia.org'), TEST_SITES[0].canonical);
  assert.equal(siteOrigin('localhost'), LIVE_SITE.canonical);
  assert.equal(siteOrigin(undefined), LIVE_SITE.canonical);
  assert.equal(siteUrl('/privacy', 'app.aisafetyindia.org'), `${LIVE_SITE.canonical}/privacy`);
});

test('only a root path on the website is accepted', () => {
  for (const bad of ['events', '//evil.com/x', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '/a b', '/a"b', '', null])
    assert.throws(() => siteUrl(bad, 'app.aisafetyindia.org'), /not a website path/, String(bad));
});

test('the build turns href="site:/path" into the live address plus data-site', () => {
  assert.equal(siteHrefs('<a href="site:/events">x</a>'), `<a href="${LIVE_SITE.canonical}/events" data-site="/events">x</a>`);
  assert.equal(siteHrefs('<a href="/account">x</a>'), '<a href="/account">x</a>');
});

test('the member pages write no website page as a bare path, and the known links go through site:', () => {
  const APP = /^\/(account|apply|signin|signup|app|admin-v2|report|ui|free-hours\.css)?(?=$|[/?#])/;
  for (const f of memberFiles) {
    const src = read(f);
    for (const [, p] of src.matchAll(/href\s*[:=]\s*["'`](\/[^"'`]*)/g)) assert.match(p, APP, `${f}: ${p} is a website page; write href="site:${p}"`);
  }
  const site = (f) => [...read(f).matchAll(/href="site:(\/[^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(site('account-application.main.html'), [...Array(5).fill('/technical-ai-safety'), '/events']);
  assert.deepEqual(site('account.main.html').sort(), ['/ai-safety-bengaluru', '/career-advising', '/career-advising', '/events']);
  assert.deepEqual(site('apply.main.html'), ['/privacy']);
  assert.deepEqual(site('confirm.main.html'), ['/privacy']);
  const script = read('account.script.html');
  assert.match(script, /y\.dataset\.site = '\/certificate\/'/);
  assert.match(script, /row\.dataset\.site = '\/events'/);
  assert.match(script, /row\.dataset\.site = hub\.href/);
  assert.equal(ROUTES.courses, `${LIVE_SITE.canonical}/technical-ai-safety`);
});

test('no website address is hard-coded in the member pages', () => {
  for (const f of memberFiles)
    for (const s of SITES) assert.ok(!read(f).includes(`href="${s.canonical}`), `${f} writes ${s.canonical} by hand`);
});

test('the shell on an app page: website links are full addresses with data-site; app pages and outside links stay', () => {
  const L = LIVE_SITE.canonical;
  assert.deepEqual(shellLink('./', '../', 'en', true), { href: `${L}/`, 'data-site': '/' });
  assert.deepEqual(shellLink('/about', '', 'en', true), { href: `${L}/about`, 'data-site': '/about' });
  assert.deepEqual(shellLink('/brand', '../', 'en', true), { href: `${L}/brand`, 'data-site': '/brand' });
  assert.deepEqual(shellLink('/privacy-policy', '', 'en', true), { href: `${L}/privacy`, 'data-site': '/privacy' });
  assert.deepEqual(shellLink('career-guide-india.html', '../', 'en', true), { href: `${L}/career-guide-india`, 'data-site': '/career-guide-india' });
  assert.deepEqual(shellLink('/signin', '../', 'en', true), { href: '../signin.html' }, 'an app page stays');
  assert.deepEqual(shellLink('mailto:contact@aisafetyindia.org', '', 'en', true), { href: 'mailto:contact@aisafetyindia.org' });
  assert.deepEqual(shellLink('https://aisafetyindia.substack.com', '', 'en', true), { href: 'https://aisafetyindia.substack.com' });
  assert.deepEqual(shellLink('/about', '../'), { href: '../about.html' }, 'a website page is unchanged');
  assert.equal(websitePath('logo/symbol.svg'), null, 'an asset is never a website page');
});

// After npm run build: every member page (Page.astro with site) links the website only by its full address.
const DIST = new URL('../dist/', import.meta.url);
const MEMBER_PAGES = ['signin.html', 'signup.html', 'apply.html', 'account.html', ...readdirSync(new URL('../src/astro/pages/account/', import.meta.url)).map((f) => `account/${f.replace(/\.astro$/, '.html')}`)];
const between = (html, a, b) => {
  const i = html.indexOf(a), j = html.lastIndexOf(b);
  return i >= 0 && j > i ? html.slice(i, j + b.length) : '';
};
test('the built member pages: header, footer and tab bar write no relative website link (after npm run build)', { skip: !existsSync(DIST) && 'no web/dist yet' }, () => {
  const APP = /^(\.\.\/)?(signin|signup)\.html$/;
  for (const p of MEMBER_PAGES) {
    const html = readFileSync(new URL(p, DIST), 'utf8');
    if (!html.includes('<header class="top"')) continue; // a bare page (account/feedback) has no site shell
    const shell = between(html, '<header', '</header>') + between(html, '<footer', '</footer>') + between(html, '<nav class="tabbar', '</dialog>');
    assert.ok(shell.includes('data-site="/about"') && shell.includes('data-site="/privacy"'), `${p}: the shell links the website`);
    for (const [, h] of shell.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/g))
      assert.ok(/^(https:|mailto:|\/account$)/.test(h) || APP.test(h), `${p}: ${h} is a relative website link`);
    assert.match(html, /<script type="module" src="\/site-links\.js"><\/script>/, `${p} loads /site-links.js`);
  }
});

// R5-6 follow up: the live hosts are one list, shared/sites.js (isLiveHost, LIVE_HOSTS). No page, module or layout keeps a
// host pattern of its own (there were about 30, and they disagreed: some knew apps., some only www. and app.). Inline
// scripts get the test written in at build (member/data.ts IS_LIVE_HOST_JS, the /*IS_LIVE_HOST*/false marker; site.js
// through web/tools/sync-public.mjs). The one exception is the old guide's test host list (a test host, not a live one).
test('one list of live hosts: no host pattern of our domain outside shared/sites.js', () => {
  const ROOT = new URL('../../', import.meta.url);
  const walk = (u) => readdirSync(u, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (/^(node_modules|dist|public|paraglide)$/.test(d.name) ? [] : walk(new URL(`${d.name}/`, u))) : [new URL(d.name, u)]));
  const files = [...walk(new URL('web/src/', ROOT)), ...readdirSync(new URL('firebase/', ROOT)).filter((f) => /\.js$/.test(f)).map((f) => new URL(`firebase/${f}`, ROOT))]
    .filter((u) => /\.(js|mjs|ts|astro|html)$/.test(u.pathname) && !/\.test\.|\/test\//.test(u.pathname));
  const pattern = /aisafetyindia\\+\.\(?(org|com)/;
  const own = [];
  for (const u of files) {
    const lines = readFileSync(u, 'utf8').split('\n');
    lines.forEach((l, i) => { if (pattern.test(l) && !/const TEST_HOST = /.test(l)) own.push(`${decodeURIComponent(u.pathname).split('/web/src/').pop()}:${i + 1}`); });
  }
  assert.deepEqual(own, [], 'these lines test the host with a pattern of their own; use isLiveHost (shared/sites.js) or IS_LIVE_HOST_JS');
  assert.ok(files.length > 300, 'the walk found the source');
  // the marker is written in everywhere: no built inline script keeps it
  const site = readFileSync(new URL('web/src/static/site.js', ROOT), 'utf8');
  assert.equal(site.split('/*IS_LIVE_HOST*/false').length, 2, 'site.js has its one marker (sync-public writes the test in)');
});
