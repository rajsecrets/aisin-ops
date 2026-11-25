// Runs astro build (the last step of npm run build) with Astro's telemetry off, so a build never phones home and
// needs no environment variable to say so (CLAUDE.md rule 3: no host variables; this also covers CI and laptops).
//   node tools/astro-build.mjs
process.env.ASTRO_TELEMETRY_DISABLED = '1';
// the UI strings first: messages/ into src/astro/paraglide/, and the Hindi check for the translated pages (D4)
const { compileMessages } = await import('./i18n.mjs');
await compileMessages();
const { build } = await import('astro');
await build({ root: new URL('..', import.meta.url) });
