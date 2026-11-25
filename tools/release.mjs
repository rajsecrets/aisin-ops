// Gets a release branch of the app ready for SHIP-APP in one step:
//
//   npm run release -- 0.2.0 "what changed, in one line"
//
// On the branch you are on (never main, with a clean working tree): sets the version in package.json and
// package-lock.json, writes docs/RELEASE.json (this branch, this version, whether the rules changed since the last tag),
// adds the version to the top of docs/CHANGELOG.md and makes one commit. It does not push, build or deploy.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const NAME = 'aisafetyindia-app';
const VERSION = /^\d+\.\d+\.\d+$/;
export const RULES_FILES = ['firebase/firestore.rules', 'firebase/firestore.indexes.json'];

/** package-lock.json with the root package's two version fields set (the top one and packages[""]). */
export function bumpLock(text, version) {
  const re = new RegExp(`("name": "${NAME}",\\r?\\n\\s+"version": )"[^"]+"`, 'g');
  const out = text.replace(re, `$1"${version}"`);
  const n = (out.match(new RegExp(`"name": "${NAME}",\\r?\\n\\s+"version": "${version.replace(/\./g, '\\.')}"`, 'g')) || []).length;
  if (n !== 2) throw new Error('package-lock.json: the two root version fields were not found');
  return out;
}

/** The changelog with the new version at the top. */
export function bumpChangelog(text, version, branch, note) {
  if (text.includes(`\n## ${version} `)) throw new Error(`docs/CHANGELOG.md already has ${version}`);
  const first = text.search(/^## /m);
  const head = first < 0 ? text.trimEnd() + '\n\n' : text.slice(0, first);
  const rest = first < 0 ? '' : text.slice(first);
  return `${head}## ${version} (branch \`${branch}\`)\n\n${note.trim()}\n\n${rest}`;
}

const git = (...a) => {
  const r = spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout.trim();
};

function main([version, note]) {
  if (!VERSION.test(version || '')) throw new Error('usage: npm run release -- <x.y.z> "one line"');
  if (!note || !note.trim()) throw new Error('a one line note is needed');
  if (new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`).test(note)) throw new Error('no em or en dashes in the note');
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch === 'main' || branch === 'HEAD') throw new Error('release from a ui/v<x.y> branch, not main');
  if (git('status', '--porcelain')) throw new Error('the working tree is not clean');
  const last = spawnSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  const rulesChanged = last ? git('diff', '--name-only', last, 'HEAD', '--', ...RULES_FILES) !== '' : true;
  const p = (...x) => join(ROOT, ...x);
  const pkg = JSON.parse(readFileSync(p('package.json'), 'utf8'));
  pkg.version = version;
  const files = {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'package-lock.json': bumpLock(readFileSync(p('package-lock.json'), 'utf8'), version),
    'docs/RELEASE.json': JSON.stringify({ version, branch, note: note.trim(), rulesChanged }, null, 2) + '\n',
    'docs/CHANGELOG.md': bumpChangelog(readFileSync(p('docs', 'CHANGELOG.md'), 'utf8'), version, branch, note),
  };
  for (const [f, t] of Object.entries(files)) writeFileSync(p(f), t);
  git('add', ...Object.keys(files));
  git('commit', '-m', `Release ${version}: ${note.trim()}`);
  console.log(`${version} committed on ${branch} (rules changed: ${rulesChanged}). Push it, then run tools\\SHIP-APP.cmd.`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`release: ${e.message}`);
    process.exitCode = 1;
  }
}
