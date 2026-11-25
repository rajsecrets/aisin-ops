// The pages Astro builds itself (Phase 3 on: docs/migration/PLAN.md section 4), as the files they become in dist/:
// every .astro file under src/astro/pages/ (styleguide.astro -> styleguide.html, hi/technical-ai-safety.astro ->
// hi/technical-ai-safety.html; build.format 'preserve' in astro.config.mjs). A page here is Astro's, so:
//   - tools/sync-static.mjs leaves its passthrough copy out of static/ (Astro writes the page into dist/ instead),
//   - tools/determinism.mjs leaves it out of the dist/ against reference/ comparison,
//   - test/ported.test.mjs compares it with the Python reference that reference/ still holds (QUESTIONS.md Q27).
// Dynamic routes ([slug].astro) are refused: the file a route becomes must be readable from its name.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** dist/ paths of the pages Astro builds (POSIX separators, sorted). */
export function astroPages(root = ROOT) {
  const base = join(root, 'src', 'astro', 'pages');
  if (!existsSync(base)) return [];
  const walk = (dir) =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [relative(base, p).split(sep).join('/')];
    });
  return walk(base)
    .filter((f) => f.endsWith('.astro') && !f.split('/').some((part) => part.startsWith('_')))
    .map((f) => {
      if (f.includes('[')) throw new Error(`astro-pages: ${f} is a dynamic route; give each page its own file`);
      return f.replace(/\.astro$/, '.html');
    })
    .sort();
}

// pages Astro builds that have no Python twin in reference/ (new pages, not ports). v2.7 (CHANGES.md G1, G2): the two
// guides are single source, src/content/guides/en/<page>.md; test/ported.test.mjs checks them against their copy.
export const NEW_PAGES = new Set(['styleguide.html', 'career-guide-india.html', 'funding-guide-india.html',
  // 2.11 cohort system (Astro only, no Python twin): the admin v2 screens, the member pages and the /app install page
  'admin-v2/today.html', 'admin-v2/cohorts.html', 'admin-v2/team.html', 'admin-v2/import.html', 'admin-v2/decisions.html',
  'admin-v2/waitlist.html', 'admin-v2/groups.html', 'admin-v2/people.html', 'admin-v2/sessions.html',
  'admin-v2/feedback.html', 'admin-v2/settings.html', 'admin-v2/docs.html', 'admin-v2/growth.html',
  // 2.11: the old admin's areas in the calm shell
  // the new Admin (v3, 12 Nov 2026), built page by page beside admin v2
  'admin-v3/today.html', 'admin-v3/apps.html', 'admin-v3/hackathons.html', 'admin-v3/projects.html', 'admin-v3/impact.html', 'admin-v3/alumni.html', 'admin-v3/library.html', 'admin-v3/people.html', 'admin-v3/settings.html', 'admin-v3/feedback.html', 'admin-v3/certificates.html', 'admin-v3/groups.html', 'admin-v3/sessions.html', 'admin-v3/applications.html', 'admin-v3/decisions.html', 'admin-v3/team.html', 'admin-v3/orgs.html', 'admin-v3/analytics.html', 'admin-v3/inbox.html',
  'admin-v2/forms.html', 'admin-v2/applications.html', 'admin-v2/inbox.html', 'admin-v2/analytics.html', 'admin-v2/certificates.html', 'admin-v2/orgs.html',
  'account/confirm.html', 'account/choose-group.html', 'account/feedback.html', 'account/checkin.html',
  'account/requests.html', 'account/course.html', 'account/facilitator.html', 'app.html',
  // suite 1.0: Docs (the list, the doc, the private link page), Forms (list, builder, answering, results), Report a problem
  'docs.html', 'docs/doc.html', 'docs/join.html',
  'forms/index.html', 'forms/build.html', 'forms/answer.html', 'forms/results.html',
  'report/index.html']);

// Astro pages whose Python generator is retired, so reference/ has no reference to compare with. Each has its own test:
// the server page shells (Phase 4, test/templates.test.mjs,
// moved to dist/_templates/ by the build), apply (v2.1 W4 stepper, test/account.test.mjs) and the events page
// (v2.1 W2: the agenda is Astro's alone; test/features.test.mjs checks the served page).
export const RETIRED = (p) =>
  p === 'apply.html' || p === 'events.html' || p.startsWith('server-templates/');

// v2.1: Astro pages changed on purpose, so their Python page in reference/ is no longer a byte-for-byte reference. The
// generator still writes it (llms.txt, the sitemap and the photo list read reference/, QUESTIONS.md Q27; tools/hindi.py
// makes /hi/ from reference/index.html), but the page's one source is now its Astro view.
// SINGLE_SOURCE (W1): test/ported.test.mjs checks the built page against its content collection.
// v2.7 (CHANGES.md C1): contact adds the tracks, steps and questions; its test is in test/ported.test.mjs too.
export const SINGLE_SOURCE = new Set(['theory-of-change.html', 'contact.html']);
// V21 (W3, W6): test/v21-pages.test.mjs checks each against its frozen reference with only the v2.1 parts taken out,
// so nothing else on the page can drift.
// v2.2 (CHANGES.md H1) adds the other two hubs: every hub has the city hero.
export const V21 = new Set([
  'index.html',
  'ai-safety-bengaluru.html',
  'ai-safety-delhi.html',
  'ai-safety-nit-agartala.html',
  'technical-ai-safety.html',
  'ai-governance.html',
]);

/** The ported pages: Astro's pages that replace a Python page (everything but the new, retired and v2.1 ones). */
export const portedPages = (root = ROOT) =>
  astroPages(root).filter((p) => !NEW_PAGES.has(p) && !RETIRED(p) && !SINGLE_SOURCE.has(p) && !V21.has(p));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(astroPages().join('\n'));
}
