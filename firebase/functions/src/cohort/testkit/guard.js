// The kit's safety gate (task G13, CLAUDE.md rule 5: never production Firestore). The kit starts in one of two modes:
//   memory    pure in memory: the kit's own memDb and nothing else. Passing any other db is refused.
//   emulator  the local Firebase emulator only: FIRESTORE_EMULATOR_HOST must point at this machine and the project
//             must be demo-aisin. Every other emulator host that is set must be local too.
// Anything else throws a TestkitEnvError before a single read or write.

export const DEMO_PROJECT = 'demo-aisin';
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d{1,5})?$/i;
const EMULATOR_VARS = ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST', 'CLOUD_TASKS_EMULATOR_HOST', 'FUNCTIONS_EMULATOR_HOST'];

export class TestkitEnvError extends Error {
  constructor(message) {
    super(`testkit refused to start: ${message}`);
    this.name = 'TestkitEnvError';
    this.code = 'unsafe-env';
  }
}

export function projectOf(env, given) {
  if (given) return given;
  if (env.GCLOUD_PROJECT) return env.GCLOUD_PROJECT;
  if (env.GOOGLE_CLOUD_PROJECT) return env.GOOGLE_CLOUD_PROJECT;
  if (env.FIREBASE_CONFIG) {
    try {
      return JSON.parse(env.FIREBASE_CONFIG).projectId || null;
    } catch {
      return null;
    }
  }
  return null;
}

// Returns { mode, projectId?, host? } when safe; throws otherwise.
export function assertSafeEnv({ mode, env = process.env, projectId, db, isMemDb } = {}) {
  if (mode === 'memory') {
    if (db && !(typeof isMemDb === 'function' && isMemDb(db))) throw new TestkitEnvError('memory mode takes only the kit\'s own in-memory db');
    return { mode };
  }
  if (mode !== 'emulator') throw new TestkitEnvError(`mode must be "memory" or "emulator", not ${JSON.stringify(mode)}`);
  const host = env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new TestkitEnvError('FIRESTORE_EMULATOR_HOST is not set (start the emulator with project demo-aisin)');
  for (const v of EMULATOR_VARS) {
    if (env[v] && !LOCAL_HOST.test(String(env[v]).trim())) throw new TestkitEnvError(`${v}=${env[v]} is not this machine`);
  }
  const project = projectOf(env, projectId);
  if (project !== DEMO_PROJECT) throw new TestkitEnvError(`project is ${JSON.stringify(project)}, the kit runs only on ${DEMO_PROJECT}`);
  if (env.GCLOUD_PROJECT && env.GCLOUD_PROJECT !== DEMO_PROJECT) throw new TestkitEnvError(`GCLOUD_PROJECT is ${env.GCLOUD_PROJECT}`);
  if (env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_CLOUD_PROJECT !== DEMO_PROJECT) throw new TestkitEnvError(`GOOGLE_CLOUD_PROJECT is ${env.GOOGLE_CLOUD_PROJECT}`);
  if (db && isMemDb?.(db)) throw new TestkitEnvError('emulator mode needs the emulator db, not the in-memory one');
  return { mode, projectId: project, host };
}
