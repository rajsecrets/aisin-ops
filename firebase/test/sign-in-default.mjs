// Loaded before every rules test file (package.json: node --import ./sign-in-default.mjs). Since app 0.1 the rules
// give admin power only to a strong, and for staff changes a recent, sign-in (firestore.rules strongSignIn,
// recentSignIn; security review F3). The test library's mock token says sign_in_provider 'custom' and auth_time 0
// (1970), so every older test would sign in weakly. This makes the default what staff really do: a Google sign-in
// just now. A test that passes its own `firebase` or `auth_time` keeps them (sign-in.rules.test.mjs checks the weak
// and stale cases). Outside the emulator (export, restore) it does nothing.
// Both builds of the library are patched: the test files import the ES module, and next-owner-rules/test loads it with
// require.resolve (the CommonJS build), and each build has its own class.
import { createRequire } from 'node:module';
import * as esm from '@firebase/rules-unit-testing';

const cjs = createRequire(import.meta.url)('@firebase/rules-unit-testing');

async function patch({ initializeTestEnvironment }) {
    const env = await initializeTestEnvironment({ projectId: 'demo-aisin-sign-in-default' });
    const proto = Object.getPrototypeOf(env);
    const original = proto.authenticatedContext;
    if (!original.signInDefault) {
      const patched = function authenticatedContext(uid, token = {}) {
        const now = Math.floor(Date.now() / 1000);
        const t = { ...token };
        if (!('firebase' in t)) t.firebase = { sign_in_provider: 'google.com', identities: {} };
        if (!('auth_time' in t) && !('iat' in t)) {
          t.iat = now;
          t.auth_time = now;
        }
        return original.call(this, uid, t);
      };
      patched.signInDefault = true;
      proto.authenticatedContext = patched;
    }
    await env.cleanup();
}

if (process.env.FIRESTORE_EMULATOR_HOST) {
  for (const lib of [esm, cjs]) {
    try {
      await patch(lib);
    } catch (e) {
      console.error('sign-in-default: not applied:', e.message);
    }
  }
}
