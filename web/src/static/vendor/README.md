# Vendored browser libraries (T01, release 2.11)

Copied once from npm tarballs, committed, served by our own server at `/vendor/`. Nothing here is installed with npm
and nothing is loaded from another site. Every file starts with a `/*!` licence comment; full texts are in `licenses/`.

| File | What | Version | Licence |
| --- | --- | --- | --- |
| `preact.js` | Preact core (`dist/preact.module.js`, unchanged) | preact 10.29.8 | MIT |
| `preact-hooks.js` | Preact hooks (`hooks/dist/hooks.module.js`; only its import of `preact` becomes `./preact.js`) | preact 10.29.8 | MIT |
| `htm.js` | htm, tagged templates instead of JSX (`dist/htm.module.js`, unchanged) | htm 3.1.1 | Apache-2.0 |
| `preact-htm.js` | Our entry: everything from Preact and hooks, plus `html` | ours | |
| `dicebear-notionists.js` | DiceBear core and the Notionists style, bundled into one module: `createAvatar`, `notionists` | @dicebear/core and @dicebear/notionists 9.4.3 | code MIT, artwork CC0 1.0 |
| `lucide-paths.js` | The Lucide drawings we use (generated, only the names in `lucide-names.js`) | lucide-static 1.55.0 | ISC |
| `lucide-names.js` | Semantic icon names (the deck's set and the plain controls) mapped to Lucide names | ours | |
| `lucide.js` | `icon()`, `iconProps()`, `iconSprite()`, `iconUse()`; typed for Astro in `src/astro/lib/icons-lucide.ts` | ours | |

## Use

```js
import { html, render, useState } from '/vendor/preact-htm.js';
import { icon, iconProps } from '/vendor/lucide.js';
import { avatarImg, upgradeAvatars } from '/cohort/avatar.js';
```

Always import Preact through these files (never a second copy), so hooks work. Icons come in 16, 20 or 24 px only.
Avatars: `src/static/cohort/avatar.js` (seed = the user id; local fallback with initials).

## Update a library

1. In an empty scratch folder: `npm pack preact@<v> htm@<v> @dicebear/core@<v> @dicebear/notionists@<v> lucide-static@<v>`,
   then unpack each tarball into its own folder named `<name>-<version>` (`dicebear-core-9.4.3`, `lucide-static-1.55.0`).
   Pick versions at least two weeks old.
2. Change `VERSIONS` in `.dev/build-vendor.mjs`, then run `node src/static/vendor/.dev/build-vendor.mjs <scratch folder>`.
3. Change the versions in the test (`.dev/t01-vendor.test.mjs`, or `test/cohort-vendor.test.mjs` once moved) and run it.
   The avatar test checks that the local DiceBear still draws byte for byte what api.dicebear.com drew for the deck.

`.dev/` starts with a dot, so `tools/build.py` never copies it into the site.
