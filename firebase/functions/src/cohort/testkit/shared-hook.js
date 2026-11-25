// The cohort modules import ../../shared/, the copy tools/bundle-shared.mjs writes into firebase/functions/shared/.
// Until that copy holds shared/logic, time.js, settings.js and the cohort schemas, this hook reads a missing file
// from the repo's shared/ instead (test and kit only; the same hook the T14, T23, T24, T25 tests use). Importing this
// file twice registers it once.
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FLAG = Symbol.for('aisin.testkit.sharedHook');
if (!globalThis[FLAG]) {
  globalThis[FLAG] = true;
  registerHooks({
    resolve(spec, ctx, next) {
      if (ctx.parentURL && /\/shared\//.test(spec) && ctx.parentURL.includes('/firebase/functions/')) {
        const p = fileURLToPath(new URL(spec, ctx.parentURL));
        if (!existsSync(p)) {
          const alt = p.replace(/[\\/]firebase[\\/]functions[\\/]shared[\\/]/, '/shared/');
          if (existsSync(alt)) return next(pathToFileURL(alt).href, ctx);
        }
      }
      return next(spec, ctx);
    },
  });
}
