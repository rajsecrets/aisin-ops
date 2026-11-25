// The CSS blocks the layouts inline, read from src/styles/ as text. Line endings are made LF here, so a checkout
// with CRLF files (Windows, core.autocrlf) still builds the same bytes as Linux (determinism, decision D2).
import authRaw from '../../styles/auth.css?raw';
import brandRaw from '../../styles/brand.css?raw';
import formsRaw from '../../styles/forms.css?raw';
import kitRaw from '../../styles/kit.css?raw';
import peopleRaw from '../../styles/people.css?raw';
import writingRaw from '../../styles/writing.css?raw';

const lf = (s: string) => s.replace(/\r\n/g, '\n');

export const kit = lf(kitRaw); // the shared kit, first in the <style> of every kit page
export const forms = lf(formsRaw); // our forms, after the kit on form pages
export const auth = lf(authRaw); // sign in, sign up, apply, account: after the kit
export const people = lf(peopleRaw); // the people cards (PersonCard; results.py inlines it today)
export const writing = lf(writingRaw); // the latest-writing cards and rows (PostCard; about.py inlines it today)
// brand.css without its four font @imports (Google Fonts and Fontshare), for pages with self-hosted fonts
export const brandSelfHosted = lf(brandRaw).replace(
  /^@import url\("https:\/\/(fonts\.googleapis\.com|api\.fontshare\.com)\/[^"]*"\);\n/gm,
  '',
);
