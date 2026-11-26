// Sign-in ?next= (app 0.1, security review F7): only a page of the app, never another host and never a public site
// path. Checks firebase-auth.js safeNext and the RETURN of the sign in and sign up pages with the same payloads.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';

const WEB = join(import.meta.dirname, '..');
const read = (...p) => readFileSync(join(WEB, ...p), 'utf8');

// firebase-auth.js loads the Firebase SDK at the top, so the two exports are taken out and run alone
const AUTH = read('..', 'firebase', 'firebase-auth.js');
const pick = (re) => {
  const m = re.exec(AUTH);
  assert.ok(m, String(re));
  return m[0].replace(/^export /, '');
};
const ctx = vm.createContext({});
vm.runInContext(`${pick(/export const APP_NEXT = .*;/)}\n${pick(/export const safeNext = n => \{[\s\S]*?\n\};/)}\nthis.safeNext = safeNext;`, ctx);
const safeNext = ctx.safeNext;

// the page's RETURN, run with a given ?next=
const pageReturn = (file) => {
  const src = read('src', 'astro', 'member', file);
  const app = /const APP_NEXT = .*;/.exec(src)[0];
  const ret = /const RETURN = \(n =>[\s\S]*?\(new URLSearchParams\(location\.search\)\.get\('next'\) \|\| ''\);/.exec(src)[0];
  return (next) => {
    const c = vm.createContext({ URLSearchParams, location: { search: `?next=${encodeURIComponent(next)}` } });
    vm.runInContext(`${app}\n${ret}\nthis.RETURN = RETURN;`, c);
    return c.RETURN;
  };
};

const GOOD = ['/account', '/account/application', '/account/course?state=live', '/admin-v2/today', '/admin-v2/settings#c-google', '/app', '/apply', '/apply?track=technical', '/account.html', '/docs', '/docs/doc?id=a1', '/forms/', '/forms/answer?f=x1', '/admin-v3/today', '/join'];
const BAD = [
  '//evil.example', '/\\evil.example', '/%2f%2fevil.example', '/%2F%2Fevil.example', 'https://evil.example/account',
  'https://apps.aisafetyindia.org@evil.example/account', '/account@evil.example', 'javascript:alert(1)', 'JavaScript:alert(1)',
  '/account\t', '/acc\nount', ' /account', '/account/../../evil', '/events', '/privacy', '/', '', '/accounts-evil', '/applyx',
  '/admin', '/docs/../x', '/forms//evil', '/docsx', '/formsx', '/admin-v3x', '/joinx', '/join/../evil', '/signin', 'data:text/html,x', '\\\\evil.example', '/./account', 'evil.html',
];

describe('firebase-auth.js safeNext', () => {
  for (const g of GOOD.filter((x) => x.startsWith('/'))) test(`keeps ${g}`, () => assert.equal(safeNext(g), g));
  for (const b of BAD) test(`refuses ${JSON.stringify(b)}`, () => assert.equal(safeNext(b), ''));
});

for (const file of ['signin.main.html', 'signup.main.html']) {
  describe(`${file} RETURN`, () => {
    const run = pageReturn(file);
    test('keeps app pages', () => {
      for (const g of GOOD) assert.equal(run(g), g, g);
      assert.equal(run('apply.html'), 'apply.html');
    });
    test('refuses other hosts, public paths and tricks', () => {
      for (const b of BAD) assert.equal(run(b), '', JSON.stringify(b));
    });
  });
}

// 24 Nov 2026: a person this device knows as signed in leaves /signin from the first script, before anything paints. That
// early path follows the same rule as RETURN (an app page only, else /account).
describe('signin.main.html early return for a remembered person', () => {
  const src = read('src', 'astro', 'member', 'signin.main.html');
  const m = /const n = q\.get\('next'\) \|\| '', back = ([\s\S]*?\? n : '');/.exec(src);
  test('the early path is there', () => assert.ok(m));
  const run = (next) => {
    const c = vm.createContext({ q: new URLSearchParams(`?next=${encodeURIComponent(next)}`) });
    vm.runInContext(`const n = q.get('next') || '', back = ${m[1]}; this.back = back;`, c);
    return c.back;
  };
  test('keeps app pages', () => { for (const g of GOOD) assert.equal(run(g), g, g); });
  test('refuses other hosts, public paths and tricks', () => { for (const b of BAD) assert.equal(run(b), '', JSON.stringify(b)); });
});
