// SHIP-APP: the app's release gate, the same gate as the website's SHIP. Every step must pass, in order:
//   1. npm ci (root, then the three firebase packages)      4. unit tests (npm test)
//   2. build (npm run build)                                5. rules tests (emulators, demo-aisin)
//   3. the built pages hold no inline script (csp --check)  6. functions tests (emulators, demo-aisin)
// Then it asks for the project and a typed confirmation. The deploy steps are COMMENTED OUT until Firebase Hosting is
// set up on the test project (the next phase). Nothing here deploys, pushes or touches production data today.
//   tools\SHIP-APP.cmd            (or: node tools/ship-app.mjs)
//   node tools/ship-app.mjs --skip-install   when node_modules are fresh (saves disk and time)
import { spawnSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIREBASE_TOOLS = 'firebase-tools@15.34.0';
const EMU = (what) => ['npx', '--yes', FIREBASE_TOOLS, 'emulators:exec', '--only', 'firestore,auth', '--project', 'demo-aisin', `npm --prefix ${what} test`];
const skipInstall = process.argv.includes('--skip-install');

function run(label, cmd, cwd = ROOT) {
  console.log(`\n== ${label}: ${cmd.join(' ')}`);
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nSHIP-APP stopped at "${label}" (exit ${r.status}). Nothing was deployed.`);
    process.exit(1);
  }
}

try {
  const s = statfsSync(ROOT);
  const free = (s.bavail * s.bsize) / 1e9;
  if (free < 2) {
    console.error(`SHIP-APP needs about 2 GB free; ${free.toFixed(1)} GB left.`);
    process.exit(1);
  }
} catch {
  /* statfs not available: go on */
}

if (!skipInstall) {
  run('install', ['npm', 'ci', '--no-audit', '--no-fund']);
  for (const d of ['test', 'scripts', 'functions']) run(`install firebase/${d}`, ['npm', 'ci', '--no-audit', '--no-fund'], join(ROOT, 'firebase', d));
}
run('build', ['npm', 'run', 'build']);
run('no inline script', ['node', 'tools/csp.mjs', '--check']);
run('unit tests', ['npm', 'test']);
run('rules tests', EMU('test'), join(ROOT, 'firebase'));
run('functions tests', EMU('functions'), join(ROOT, 'firebase'));

console.log('\nEvery gate passed.');
console.log('Deploy is not switched on yet: the lead deploys app.aisafetyindia.org (aisafetyindia-nov2026) by hand.');

// ---------- deploy (commented out until hosting is set up; the owner types SHIP, the project is named every time) ----------
// const project = process.argv.find((a) => a.startsWith('--project='))?.slice(10);
// if (project !== 'aisafetyindia-nov2026') { console.error('name the project: --project=<id>'); process.exit(1); }
// const ask = (q) => { process.stdout.write(q); const b = Buffer.alloc(64); const n = require('node:fs').readSync(0, b); return b.toString('utf8', 0, n).trim(); };
// if (ask(`Type SHIP to deploy hosting, rules and functions to ${project}: `) !== 'SHIP') process.exit(1);
// if (project === 'aisafetyindia-nov2026' && ask('This is the LIVE project. Type LIVE to go on: ') !== 'LIVE') process.exit(1);
// run('deploy rules', ['npx', '--yes', FIREBASE_TOOLS, 'deploy', '--only', 'firestore:rules,firestore:indexes', '--project', project], join(ROOT, 'firebase'));
// run('deploy hosting', ['npx', '--yes', FIREBASE_TOOLS, 'deploy', '--only', 'hosting', '--project', project], join(ROOT, 'firebase'));
// Functions stay a hand deploy from a clean worktree of the release tag (FUNCTIONS_DISCOVERY_TIMEOUT=90), as on the website.
