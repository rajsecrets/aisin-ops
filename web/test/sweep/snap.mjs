// Check 9: one screenshot per page and width, compared with the baseline. Uses pixelmatch and pngjs when they are
// installed; otherwise the PNG reader that ships inside Playwright (playwright-core's bundled pngjs) and a plain
// per-pixel diff here; otherwise the comparison is skipped and the report says so. Nothing is downloaded.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

export async function loadDiff() {
  let PNG = null;
  let pixelmatch = null;
  let how = '';
  try { ({ PNG } = await import('pngjs')); how = 'pngjs'; } catch {}
  if (!PNG) {
    try {
      const core = createRequire(require.resolve('playwright')).resolve('playwright-core/package.json');
      ({ PNG } = require(join(dirname(core), 'lib', 'utilsBundle.js')));
      if (PNG) how = "Playwright's bundled pngjs";
    } catch {}
  }
  try { pixelmatch = (await import('pixelmatch')).default; how += ' + pixelmatch'; } catch { how += ' + a plain per-pixel diff'; }
  if (!PNG) return { why: 'no PNG reader (pngjs) is installed, so screenshots are saved but not compared' };
  const decode = (buf) => PNG.sync.read(buf);
  /** share of pixels that differ by more than a small tolerance, 0 to 1; null when the sizes differ */
  const compare = (a, b) => {
    const A = decode(a);
    const B = decode(b);
    if (A.width !== B.width || A.height !== B.height) return { share: null, size: `${B.width}x${B.height} was ${A.width}x${A.height}` };
    const n = A.width * A.height;
    if (pixelmatch) return { share: pixelmatch(A.data, B.data, null, A.width, A.height, { threshold: 0.1 }) / n };
    let diff = 0;
    for (let i = 0; i < A.data.length; i += 4) {
      const d = Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2]);
      if (d > 48) diff++;
    }
    return { share: diff / n };
  };
  return { compare, how };
}
