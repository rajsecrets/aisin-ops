// First-run test (docs/build/FIRST-RUN-TEST.md, 25 Nov 2026): empty pages say one true thing and never wait forever.
//   node --test web/src/astro/admin-v3/firstrun.empty.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as D from './decisions.view.js';
import { V3_PAGES } from './pages.js';

D.useEscape(esc);
const LETTERS = { decided: 30, interview: 2, missing: 4, next: null, lastSent: null, undoSeconds: null };

test('Decisions with no applications: no claim about reads and no letters line under it', () => {
  const m = D.deskModel({ apps: [], tracks: D.tracksOf({ tracks: [{ id: 'technical', name: 'Technical', seats: 20 }] }), track: 'technical', f: 'needs' });
  const html = D.renderDesk(m, { zone: 'Asia/Kolkata', letters: LETTERS });
  assert.match(html, /No applications yet\. People show here once they apply\./);
  assert.doesNotMatch(html, /two reads|Letters: 30 of 36/);
});

test('a cohort page with no cohort: only its sentence shows (no loader under it), and the new Admin says Classes', async () => {
  const css = readFileSync(new URL('../../styles/admin-v3.css', import.meta.url), 'utf8');
  assert.match(css, /\.ax\[data-nocohort\] #v2-content > :not\(#v2-none\) \{ display: none !important; \}/);
  const S = await import('../admin-v2/shell.js');
  const { icon } = await import('../admin-v2/shell.icons.js');
  const { MOCK_PEOPLE } = await import('../admin-v2/shell.mock.js');
  const limits = await import('../../../../shared/schemas/cohort-limits.js');
  const m = { active: 'sessions', me: MOCK_PEOPLE.owner, review: { mock: true }, cohorts: [], cohort: null };
  S.useV3Pages(V3_PAGES);
  try {
    const html = S.noCohortHtml(m, { esc, icon, limits });
    assert.match(html, /<h1 id="v2-none-t" tabindex="-1">Classes<\/h1>/);
    assert.doesNotMatch(html, /Session/);
  } finally {
    S.useV3Pages([]);
  }
  assert.match(S.noCohortHtml(m, { esc, icon, limits }), />Sessions</, 'admin v2 keeps its own word');
});
