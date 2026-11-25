// Known, intended exceptions. Each entry needs a reason; keep this list short. A finding is dropped when its check
// matches and the page and selector match the given patterns (and detail, when given).
//   { check, page: /regex/, sel: /regex/, detail?: /regex/, reason: 'why this is intended' }
// The website frame: the account, sign in and sign up pages sit inside the website's header and footer (site.css), so they
// keep the website's type scale and rings, not the Admin's (BASICS-REVIEW.md, decided 25 Nov 2026).
const SITE = /^\/(account|signin|signup)(\/|$|\?)/;
export const ALLOW = [
  {
    check: '404',
    detail: /\/api\/hit$/,
    reason: 'the visit counter beacon (static/site.js) is answered by the Node host in production, not by web/dist',
  },
  {
    check: 'click',
    page: /^\/admin-v3\/(library|settings)/,
    sel: /(span\.lb-seg > button\.lb-sg\.on|span\.st-seg > button)$/,
    detail: /does nothing/,
    reason: 'the segment that is already chosen: clicking it again rightly changes nothing, as in any segmented control',
  },
  {
    check: 'overlap',
    page: /^\/admin-v3\/kit/,
    sel: /input#kt-start$/,
    detail: /pt-datef-b/,
    reason: 'the kit date field: its calendar button sits inside the field on purpose; the field pads its text clear (parts.css .pt-datef input)',
  },
  {
    check: 'type-size',
    sel: /div#kf-why/,
    detail: /^16 px/,
    reason: 'a field people type into is 16 px under 600 px wide, so phones do not zoom the page on focus (ui/richtext.js)',
  },
  {
    check: 'rightclick',
    page: /^\/admin-v3\/projects/,
    sel: /tr\.pj-pad$/,
    reason: 'the spacer row of the windowed table (projects.client.js) holds the height of rows not drawn yet; it is not a thing to act on',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/inbox/,
    sel: /h1#ib3-h$|ax-title$/,
    detail: /page title (starts )?at x/,
    reason: 'Email is a list beside a reading pane: the page title over the pane is the open message, not a title over the list',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/settings/,
    sel: /ax-title$/,
    detail: /div\.st-gal text/,
    reason: 'the Settings gallery: each tile is a picture card, the face or icon inside it is drawn art; the tile names under the cards sit on the text line',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/sessions/,
    sel: /ax-title$/,
    detail: /ss-strip text at x/,
    reason: 'Classes: the week is one card of seven day cells, each with its own highlight, so the words of a day sit 20 px in; at wide widths the title follows the strip',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/team/,
    sel: /h1#tm-h$|ax-title$/,
    detail: /page title (starts )?at x 9\d\d/,
    reason: 'wide windows: the person opens in a side panel beside the table (declutter review), so their name heads the panel, not the page column',
  },
  {
    check: 'type-size',
    page: SITE,
    detail: /^(13|15|16|42|47\.1|54) px/,
    reason: 'website frame pages keep the site scale (13 meta, 15 nav, 16 header and footer, the fluid display titles)',
  },
  {
    check: 'focus',
    page: SITE,
    sel: /foot-grid|socials|fb-links|^div > p > a$|brand-wrap|ul\.menu|fh-b|ul#fc-/,
    reason: 'the website header and footer (site.css): light rings on the dark footer, the site logo ring',
  },
  {
    check: 'overflow',
    page: SITE,
    detail: /^text runs 4 px past its box/,
    reason: 'brand.css .btn-sm::after and the footer links widen the touch area by 4 px with an empty box; no text moves',
  },
  {
    check: 'overlap',
    page: SITE,
    sel: /tabbar|a-actions\.stuck|fbk-foot/,
    reason: 'a bar fixed to the foot of a phone screen; the page scrolls under it and ends above it',
  },
  {
    check: 'overlap',
    page: SITE,
    detail: /tabbar|a-actions\.stuck|fbk-foot/,
    reason: 'a bar fixed to the foot of a phone screen; the page scrolls under it and ends above it',
  },
  {
    check: 'overlap',
    page: /^\/signup/,
    sel: /input#password|button\.show/,
    reason: 'the Show button sits inside the password field, which leaves room for it on the right',
  },
  {
    check: 'click',
    page: /^\/account\/feedback/,
    sel: /fbk-dot > input/,
    reason: 'a native radio: the dot fills through CSS :checked, which changes nothing the sweep can watch',
  },
  {
    check: 'overflow',
    page: /^\/signup/,
    sel: /a-side/,
    reason: 'on a phone the side column is for screen readers only (visually hidden in auth.css); nothing shows',
  },
  {
    check: 'rightclick',
    page: /^\/(signin|signup)/,
    sel: /a-card/,
    reason: 'the sign in and sign up card is a form; it has no secondary actions to put in a menu',
  },
  {
    check: 'align',
    page: /^\/(forms\/results|slides\/deck)/,
    sel: /ax-title/,
    reason: 'an editor: the toolbar holds the document name after Back (Numbers, Keynote); the content has no title of its own',
  },
  {
    check: 'type-size',
    page: /^\/docs\/doc/,
    sel: /ProseMirror > p$/,
    detail: /^15 px/,
    reason: 'the doc paper has its own approved scale (12, 15, 18, 24, 32, 40; docs.m6.test.mjs): every note is written at 15 px',
  },
  {
    check: 'type-size',
    page: /^\/slides\/deck/,
    sel: /#sl-notes > ul > li$/,
    detail: /^16 px/,
    reason: 'a notes field people type into is 16 px under 600 px wide, so phones do not zoom the page on focus (ui/richtext.js)',
  },
  {
    check: 'rightclick',
    page: /^\/docs\/doc/,
    sel: /^article#dx-doc$/,
    reason: 'the paper is taller than the window: the click scrolls its middle into view, and that scroll lands after the menu opens and closes it (ui/pop.js); on a still page the paper opens the doc menu (checked with Playwright)',
  },
  {
    check: 'type-size',
    page: /^\/forms\/answer/,
    detail: /^16 px/,
    reason: 'the member\'s form, filled in mostly on a phone: questions and choices are 16 px, the size of the answers typed under them, so nothing zooms (the Forms scale lists 16)',
  },
  {
    check: 'align',
    page: /^\/account\//,
    detail: /first block .*(cm-tabs|cp-tabs|fbk-top)/,
    reason: 'two columns: the side tabs (or the feedback top bar) start the page and the title starts the main column beside them',
  },
];

export const allowed = (f) => ALLOW.find((a) => a.check === f.check && (!a.page || a.page.test(f.page)) && (!a.sel || a.sel.test(f.sel)) && (!a.detail || a.detail.test(f.detail)));
