// The Admin's view of the member gallery's consent (people-consent.js): counts, the filter, read only, escaped.
//   node --test web/src/astro/admin-v3/people-consent.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SAMPLE_CONSENT } from '../member/people-gallery.mock.js';
import { consentModel, consentSheetHtml } from './people-consent.js';

test('Consent: counts per choice, Not asked yet for no answer, the filter narrows', () => {
  const m = consentModel(SAMPLE_CONSENT);
  assert.deepEqual(m.counts, { '': 10, everyone: 4, group: 3, nobody: 1, none: 2 });
  assert.deepEqual(consentModel(SAMPLE_CONSENT, 'none').rows.map((r) => r.name), ['Farah Siddiqui', 'Vikram Bhat']);
  const html = consentSheetHtml(consentModel(SAMPLE_CONSENT, 'group'));
  assert.match(html, /data-consent-f="group" aria-pressed="true"/);
  assert.match(html, /Only their group/);
  assert.match(html, /At cohort start, 11 Nov 2026/);
  assert.doesNotMatch(html, /<input|data-act=/, 'read only');
});

test('Consent: escaped, faces not initials, no dashes, opened from People > More', () => {
  const html = consentSheetHtml(consentModel([{ uid: '"><x>', name: '<img src=x>', choice: 'everyone', moment: 'start', at: '2026-11-10' }]));
  assert.doesNotMatch(html, /<img src=x>|"><x>/);
  assert.match(html, /pt-face/);
  assert.doesNotMatch(html, new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  assert.match(readFileSync(new URL('./people.view.js', import.meta.url), 'utf8'), /data-act="consent"', 'Who chose to be found'/);
  assert.match(readFileSync(new URL('./people.client.js', import.meta.url), 'utf8'), /name === 'consent'\) return import\('\.\/people-consent\.js'\)/);
});
