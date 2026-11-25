// What is left in src/astro/admin/ since the old admin pages left the site (2.11: /admin, /admin-settings,
// /admin-certificates and /admin-orgs are 301s to /admin-v2/; their sources are on branch archive/old-admin and in the
// old-admin-archive folder beside the repo). The new admin (src/astro/admin-v2/) still reads from here:
//   admin.mock.json, admin-settings.mock.json, admin-certificates.mock.json   the ?mock=1 samples (fictional, fixed seed)
//   admin-settings.form.json   the bundled application form (default_form() of src/pages/apply.py, frozen)
//   this file: body() and compact() for the Decisions page's raw body, siteLd for /app.
// Raw files are imported with ?raw and written with set:html, so Astro never bundles, minifies, reorders or hoists a
// script or a style: the bytes, and so the CSP hashes of the inline blocks, stay what they were.
import { organisation } from '../lib/graph';
import { ldScript } from '../lib/share';

const lf = (s: string) => s.replace(/\r\n/g, '\n');

/** A pretty JSON file written compact, token for token (numbers keep their spelling: 12.0 stays 12.0, as Python wrote it). */
export const compact = (json: string): string => lf(json).replace(/"(?:[^"\\]|\\.)*"|\s+/g, (m) => (m[0] === '"' ? m : ''));

/** Python's json.dumps(o, ensure_ascii=False, separators=(',', ':')) for data of strings, integers, booleans and null. */
export const dumps = (o: unknown): string => JSON.stringify(o);

/** The head file as the layout's head slot wants it. */
export const head = (raw: string): string => lf(raw);

/** The body with the page data in place of __DATA__ (the generators' HTML.replace('__DATA__', ...)); no em or en dash. */
export function body(page: string, raw: string, data: string): string {
  const parts = lf(raw).replace(/\n$/, '').split('__DATA__');
  if (parts.length !== 2) throw new Error(`${page}: the body must hold __DATA__ exactly once (found ${parts.length - 1})`);
  const out = parts.join(data);
  if (/[–—]/.test(out)) throw new Error(`${page}: em or en dash found`);
  return out;
}

/** The JSON-LD of an admin page (tools/structured-data.py): the Organization, only who we are (an admin page shows none
 * of its other claims). The WebSite is on the homepage only. */
export const siteLd = ldScript({ '@context': 'https://schema.org', '@graph': [organisation()] });
