// The new Admin (v3), the Apple look: Organisations. Draws admin v2's sample (the starter list less four, two requests),
// escapes every value, keeps the hooks admin-v3/orgs.client.js wires to, sends every part it does not draw to the v2
// page (whose client reads those hashes), and has no em or en dashes.
//   node --test src/astro/admin-v3/orgs.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import * as O from '../admin-v2/orgs.view.js';
import * as V from './orgs.view.js';

V.useEscape(esc);
const here = (f) => new URL(f, import.meta.url);
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const STARTER = JSON.parse(readFileSync(here('../../data/orgs.json'), 'utf8')).orgs;
const LEFT_OUT = new Set(['cerai-iit-madras', 'aapti-institute', 'electric-sheep', 'ai-safety-atlas']);
const REQS = [
  ['mock-req-1', { status: 'new', name: 'Meera Pillai', email: 'meera.pillai@example.com', createdAt: '2026-11-16T08:40:00+05:30', answers: { orgName: 'Kerala Responsible AI Lab', kind: 'Responsible AI initiative', city: 'Kochi' } }],
  ['mock-req-2', { status: 'in_progress', name: 'Tanvi Deshpande', email: 'tanvi.d@example.com', createdAt: '2026-10-19T17:05:00+05:30', answers: { orgName: 'Pune Alignment Reading Group', kind: 'AI safety research organisation', city: 'Pune' } }],
];
function sample({ orgs = STARTER.filter((o) => !LEFT_OUT.has(o.slug)), reqs = REQS } = {}) {
  return {
    orgs: new Map(orgs.map((o) => [o.slug, O.fromOrg(o.slug, o)])),
    reqs: new Map(reqs.map(([id, d]) => [id, O.fromReq(id, d)])),
  };
}

test('Organisations: the requests, then the directory; only a hidden row says Hidden, no switches', () => {
  const d = sample();
  const vm = V.orgsVm(d, STARTER, { mock: true, ready: true });
  const html = V.renderOrgs(vm);
  const shown = [...d.orgs.values()].filter((o) => o.status === 'published').length;
  assert.equal(vm.sub, `${shown} on the site, ${d.orgs.size - shown} hidden`);
  assert.match(html, /Asked to be added/);
  assert.match(html, /In the directory<span>24<\/span>/);
  assert.equal((html.match(/role="switch"/g) || []).length, 0, 'show and hide live in the right-click menu');
  assert.equal((html.match(/class="ax-og-hid">Hidden</g) || []).length, d.orgs.size - shown, 'normal says nothing');
  assert.equal((html.match(/data-ctx="org"/g) || []).length, d.orgs.size);
  assert.match(html, /Kerala Responsible AI Lab<\/b><p><span class="ax-og-long">Responsible AI initiative, Kochi\. Sent from the website on Mon 16 Nov<\/span><span class="ax-og-short" aria-hidden="true">Kochi, Mon 16 Nov<\/span><\/p>/);
  assert.ok(html.indexOf('Kerala') < html.indexOf('Pune Alignment'), 'newest request first');
  assert.match(html, /A hidden organisation stays here but does not show on the website\. <a/);
  // the names in order, as v2 sorts them
  const names = [...html.matchAll(/class="ax-og-name"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
});

test('Organisations: never a link into the old Admin (owner, 19 Nov 2026: keep the two apart)', () => {
  const d = sample();
  const vm = V.orgsVm(d, STARTER, { mock: true, ready: true });
  const html = V.renderOrgs(vm);
  assert.doesNotMatch(html + V.barHtml(vm) + V.renderMessage('x', true), /admin-v2/);
  assert.equal(V.barHtml(vm), '', 'Add and Import wait for their v3 screens');
  assert.match(html, /href="https:\/\/[a-z.-]*aisafetyindia\.org\/orgs" target="_blank" rel="noopener"/, "the directory opens on the website, never this app's /orgs (a 404)");
  // earlier requests (done, approved) show as a count with no link; none in the sample
  assert.doesNotMatch(html, /Earlier requests/);
  const done = sample({ reqs: [...REQS, ['r3', { status: 'done', name: 'X', createdAt: '2026-10-01T10:00:00Z', answers: {} }]] });
  assert.match(V.renderOrgs(V.orgsVm(done, STARTER)), /<div><b>Earlier requests<\/b>.*>1</);
  const v2 = readFileSync(here('../admin-v2/orgs.client.js'), 'utf8');
  assert.match(v2, /export function mockApi/);
  assert.match(v2, /export async function liveApi/);
  assert.match(v2, /export const STARTER/);
  // live (no mock): nothing carried
  assert.equal(V.v2Href('org', 'abc'), '/admin-v2/orgs#org-abc');
  assert.equal(V.v2Href('req', 'bad id"<'), '/admin-v2/orgs');
});

test('Organisations: every value is escaped and links stay inside the app', () => {
  const EVIL = `<img src=x onerror="alert(1)">'&`;
  const orgs = STARTER.slice(0, 2).map((o, i) => (i ? o : { ...o, name: EVIL, city: EVIL }));
  const d = sample({ orgs, reqs: [['e1', { status: 'new', name: EVIL, createdAt: '2026-11-16T08:40:00Z', answers: { orgName: EVIL, kind: EVIL, city: EVIL } }]] });
  const vm = V.orgsVm(d, STARTER, { msg: EVIL });
  const html = V.renderOrgs(vm) + V.barHtml(vm) + V.renderMessage(EVIL);
  assert.doesNotMatch(html, /<img/);
  assert.ok(html.includes(esc(EVIL)));
  assert.equal(V.safeHref('javascript:alert(1)'), '#');
  assert.equal(V.safeHref('//evil.example'), '#');
  assert.equal(V.safeHref('/admin-v2/orgs'), '/admin-v2/orgs');
  // links stay inside the app, except the one to the website's directory, built from shared/sites.js (siteUrl)
  for (const m of html.matchAll(/href="([^"]*)"/g)) if (m[1] !== V.siteHref()) assert.match(m[1], /^\/(?![/\\])/);
  assert.match(V.siteHref(), /^https:\/\/[a-z.-]*aisafetyindia\.org\/orgs$/);
  assert.throws(() => V.useEscape((s) => s));
});

test('Organisations: the row hook, Saving while it saves, and an empty directory', () => {
  const d = sample();
  const slug = [...d.orgs.keys()][0];
  const html = V.renderOrgs(V.orgsVm(d, STARTER, { busy: new Set([slug]) }));
  assert.match(html, new RegExp(`data-slug="${slug}"[^>]*tabindex="0"`));
  assert.match(html, /aria-busy="true">Saving</);
  const none = V.renderOrgs(V.orgsVm(sample({ orgs: [], reqs: [] }), STARTER, { ready: true }));
  assert.match(none, /Nobody is waiting\./);
  assert.match(none, /The directory is empty\./);
  // an approved request is not waiting (v2's approvedAs)
  const ap = sample({ orgs: [{ ...STARTER[0], submissionId: 'mock-req-1' }] });
  assert.doesNotMatch(V.renderOrgs(V.orgsVm(ap, STARTER)), /Kerala/);
});

test('Organisations: no em or en dashes, Satoshi only, the hooks kept in every file', () => {
  const d = sample();
  const vm = V.orgsVm(d, STARTER, { mock: true, ready: true });
  assert.doesNotMatch(V.renderOrgs(vm) + V.barHtml(vm) + V.backHtml(true) + V.renderLoading(), DASHES);
  for (const f of ['orgs.view.js', 'orgs.client.js', 'orgs.css', 'orgs.astro', '../pages/admin-v3/orgs.astro', '../admin-v2/orgs.client.js']) {
    const s = readFileSync(here(f), 'utf8');
    assert.doesNotMatch(s, DASHES, f);
    assert.doesNotMatch(s, /font-family:(?!\s*var\(--f\))/, f);
    assert.doesNotMatch(s, /\bsession/i, f); // "class" is the v3 word
  }
  const page = readFileSync(here('../pages/admin-v3/orgs.astro'), 'utf8');
  assert.match(page, /<AdminApple [^>]*active="orgs" heading="Organisations"/);
  const client = readFileSync(here('orgs.client.js'), 'utf8');
  assert.match(client, /data-slug/);
  assert.match(client, /api\.save\(/);
  assert.match(V.backHtml(true), /href="\/admin-v3\/settings\?mock=1"/);
});

test('Organisations: no toolbar buttons until Add and Import have v3 screens', () => {
  assert.equal(V.barHtml(V.orgsVm(sample(), STARTER, { mock: true, ready: true })), '');
});
