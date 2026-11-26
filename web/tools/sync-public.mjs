// Writes web/public/ (Astro's publicDir, generated, not in git) before every build, the way the website's build.py
// step 4 wrote its static files:
//   src/static/**                  the app's own files (app/, cohort/, vendor/, logo/, icons/, sw.js, manifests ...)
//   src/styles/<STYLESHEETS>       the stylesheets the pages link, at the root
//   shared/ (browser copy)         time, settings, sites, the cohort limits and shared/logic (never the Zod schemas)
//   src/astro/admin-v2/<shell>     the admin shell's run-time modules (layouts/AdminV2.astro imports them)
//   firebase/firebase-*.js         the Firebase browser modules (not the example config)
//   node web/tools/sync-public.mjs
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('..', import.meta.url));
const REPO = join(WEB, '..');
const PUB = join(WEB, 'public');
const SKIP = /(node_modules|\.log$|(^|\/)\.|(^|\/)INTEGRATION-[^/]*\.md$|(^|\/)README\.md$|\.test\.mjs$)/;
const STYLESHEETS = ['brand.css', 'site.css', 'motion.css', 'admin.css', 'admin-v2.css', 'admin-v3.css', 'admin-v3-grid.css', 'free-hours.css'];
const SHELL = ['shell.js', 'shell.icons.js', 'shell.mock.js', 'guide.js'];

let n = 0;
const copy = (src, rel) => {
  const out = join(PUB, rel);
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(src, out);
  n++;
};
const files = (dir) =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? files(p) : [p];
    });

rmSync(PUB, { recursive: true, force: true });
const STATIC = join(WEB, 'src', 'static');
for (const f of files(STATIC)) {
  const rel = relative(STATIC, f).split(sep).join('/');
  if (!SKIP.test(rel)) copy(f, rel);
}
// site.js is a plain script (no import): its live host test is written in here from the one list in shared/sites.js
// (the same expression the member pages get, member/data.ts IS_LIVE_HOST_JS), never a regex of its own
{
  const { LIVE_HOSTS } = await import('../../shared/sites.js');
  const src = readFileSync(join(STATIC, 'site.js'), 'utf8');
  const parts = src.split('/*IS_LIVE_HOST*/false');
  if (parts.length !== 2) throw new Error('sync-public: site.js needs exactly one /*IS_LIVE_HOST*/false marker');
  writeFileSync(join(PUB, 'site.js'), parts.join(`${JSON.stringify(LIVE_HOSTS)}.indexOf(location.hostname.toLowerCase().replace(/\\.$/, '')) >= 0`));
}
for (const name of STYLESHEETS) copy(join(WEB, 'src', 'styles', name), name);
for (const rel of ['time.js', 'settings.js', 'sites.js', 'schemas/cohort-limits.js']) copy(join(REPO, 'shared', rel), `shared/${rel}`);
for (const name of readdirSync(join(REPO, 'shared', 'logic')).filter((f) => f.endsWith('.js')).sort()) copy(join(REPO, 'shared', 'logic', name), `shared/logic/${name}`);
for (const name of SHELL) copy(join(WEB, 'src', 'astro', 'admin-v2', name), `admin-v2/${name}`);
// the new Admin (v3): the Apple drawing of the same shell (layouts/AdminApple.astro imports it)
const SHELL_V3 = ['shell.views.js', 'shell.sample.js', 'shell.phone.js'];
for (const name of SHELL_V3) copy(join(WEB, 'src', 'astro', 'admin-v3', name), `admin-v3/${name}`);
for (const name of readdirSync(join(REPO, 'firebase')).filter((f) => /^firebase-.*\.js$/.test(f) && f !== 'firebase-config.example.js').sort()) {
  copy(join(REPO, 'firebase', name), `firebase/${name}`);
}
// the kit's rich text field for pages that are plain HTML (the cohort application at /apply): served at /ui/richtext.js,
// with its one import pointed at the published /esc.js. A module file, so the CSP rules hold (no inline code).
{
  const src = readFileSync(join(WEB, 'src', 'astro', 'ui', 'richtext.js'), 'utf8');
  const out = src.replace("from '../../static/esc.js'", "from '../esc.js'");
  if (out === src) throw new Error('sync-public: richtext.js import of esc.js changed; update sync-public.mjs');
  if (/^import .* from '(?!\.\.\/esc\.js'|\.\/link\.js')/m.test(out)) throw new Error('sync-public: richtext.js has an import /ui/ cannot serve');
  mkdirSync(join(PUB, 'ui'), { recursive: true });
  writeFileSync(join(PUB, 'ui', 'richtext.js'), out);
  n++;
}
// the kit's link helper (no imports): richtext.js imports ./link.js, so it is served beside it at /ui/link.js
{
  const src = readFileSync(join(WEB, 'src', 'astro', 'ui', 'link.js'), 'utf8');
  if (/^import /m.test(src)) throw new Error('sync-public: ui/link.js must have no imports');
  mkdirSync(join(PUB, 'ui'), { recursive: true });
  writeFileSync(join(PUB, 'ui', 'link.js'), src);
  n++;
}
// the kit's icons (no imports): the Admin frame's sidebar draws its space icons with them (shell.views.js imports ../ui/icons.js)
{
  const src = readFileSync(join(WEB, 'src', 'astro', 'ui', 'icons.js'), 'utf8');
  if (/^import /m.test(src)) throw new Error('sync-public: ui/icons.js must have no imports');
  mkdirSync(join(PUB, 'ui'), { recursive: true });
  writeFileSync(join(PUB, 'ui', 'icons.js'), src);
  n++;
}
// the kit menu, date and time fields (owner, 25 Nov 2026: never the browser's own list or picker) for the plain HTML
// member pages (apply, account settings, check-in, confirm): served at /ui/ with esc.js pointed at the published /esc.js,
// and the kit's stylesheet beside them at /ui/parts.css
for (const name of ['select.js', 'pop.js', 'calendar.js', 'datepick.js', 'parts.css']) {
  const src = readFileSync(join(WEB, 'src', 'astro', 'ui', name), 'utf8');
  const out = src.replace("from '../../static/esc.js'", "from '../esc.js'");
  if (/^import .* from '(?!\.\.\/esc\.js'|\.\/(select|pop|calendar)\.js')/m.test(out)) throw new Error(`sync-public: ui/${name} has an import /ui/ cannot serve`);
  mkdirSync(join(PUB, 'ui'), { recursive: true });
  writeFileSync(join(PUB, 'ui', name), out);
  n++;
}
// the phone shell's kit parts (no imports): the frame draws the tab bar and the Now strip with ui/phone.js, the sheets'
// handle with ui/sheet.js, and links ui/phone.css (docs/build/PHONE-PLAN.md section 8)
for (const name of ['phone.js', 'sheet.js', 'phone.css']) {
  const src = readFileSync(join(WEB, 'src', 'astro', 'ui', name), 'utf8');
  if (/^import /m.test(src)) throw new Error(`sync-public: ui/${name} must have no imports`);
  mkdirSync(join(PUB, 'ui'), { recursive: true });
  writeFileSync(join(PUB, 'ui', name), src);
  n++;
}
if (!existsSync(join(PUB, 'sw.js'))) throw new Error('public/sw.js missing');
console.log(`public/: ${n} files`);
