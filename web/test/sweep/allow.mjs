// Known, intended exceptions. Each entry needs a reason; keep this list short. A finding is dropped when its check
// matches and the page and selector match the given patterns (and detail, when given).
//   { check, page: /regex/, sel: /regex/, detail?: /regex/, reason: 'why this is intended' }
// The website frame: the account, sign in and sign up pages sit inside the website's header and footer (site.css), so they
// keep the website's type scale and rings, not the Admin's (BASICS-REVIEW.md, decided 25 Nov 2026).
const SITE = /^\/(account|signin|signup)(\/|$|\?)/;
// The floating glass tab bar of a phone (Admin #v2-tabs .pt-pt, the course pages' .cp-tabs, Community's .mt-tabs): the
// page scrolls under it on purpose (PHONE-PLAN.md section 8, variation B, like iOS). The sweep's reach check holds the
// other half: scrolled to the end, the last row sits fully above the bar.
const TAB_BAR = /ul\.pt-pt\b|a\.v2-tab|pt-pt-tab|pt-pt-l|nav\.cp-tabs|nav\.mt-tabs|#ax-now|\.pt-now/;
export const ALLOW = [
  {
    check: 'overlap',
    maxWidth: 760,
    sel: /pt-fab|pj-fab|hk-fab|#dl-bar|#tm-bar|apx-go/,
    reason: 'a floating action on a phone (the plus, New, Start reading): the list scrolls under it like the tab bar; the covered check proves the last row can still be tapped',
  },
  {
    check: 'overlap',
    maxWidth: 760,
    detail: /pt-fab|pj-fab|hk-fab|#dl-bar|#tm-bar|apx-go/,
    reason: 'a floating action on a phone (the plus, New, Start reading): the list scrolls under it like the tab bar; the covered check proves the last row can still be tapped',
  },
  {
    check: 'type-size',
    detail: /^0 px$/,
    reason: 'words hidden on purpose by a zero font size (an icon only button named by aria-label, or the week strip marks that are dots on a phone); a screen reader still reads them',
  },
  {
    check: 'contrast',
    detail: /, 0 px\)/,
    reason: 'words hidden by a zero font size (the week strip marks are dots on a phone): there is no text to read',
  },
  {
    check: 'type-size',
    maxWidth: 760,
    sel: /b\.apx-big|b\.dk-pbig|span\.td-cd/,
    reason: 'the one big number of an approved phone screen (Home A countdown 72, Applications and Decisions what is left 56), the Apple lock screen style the owner chose on 25 Nov 2026',
  },
  {
    check: 'type-size',
    maxWidth: 760,
    page: /^\/forms\/results/,
    detail: /^16 px/,
    reason: 'Forms results on a phone read at 16 px, the Forms scale (as the answer page)',
  },
  {
    check: 'type-size',
    page: /^\/admin-v3\/kit/,
    sel: /pt-now/,
    reason: 'the kit page shows the Now strip at its phone size (15 px quiet line, the phone scale) at every width',
  },
  {
    check: 'overlap',
    maxWidth: 960,
    page: /^\/account\//,
    detail: /nav\.(mt|cp)-tabs/,
    reason: 'the member pages keep their floating tab bar up to 960 px (their own phone width, member/account.css): the page scrolls under it',
  },
  {
    check: 'overlap',
    page: /^\/admin-v3\/library/,
    sel: /span\.lb-min$/,
    reason: 'a Library row is one button the width of the row; its minutes sit at the trailing end on top of it, as a row detail (looked at by eye, 26 Nov 2026)',
  },
  {
    check: 'overlap',
    page: /^\/admin-v3\/sessions/,
    sel: /p\.ss-meta > span$/,
    detail: /button\.ss-open/,
    reason: 'a Classes ticket: the group name is a button that stretches over the ticket so the whole ticket opens the class; the line under it is drawn on that area on purpose',
  },
  {
    check: 'overlap',
    page: /^\/forms\/automations/,
    sel: /span\.fx-comma$/,
    reason: 'an automation reads as a sentence of word buttons: the comma touches the word before it by a few pixels, as punctuation does',
  },
  {
    check: 'overlap',
    page: /^\/slides\/deck/,
    sel: /sl-add|sl-th|sl-num|sl-mini|sl-wt/,
    detail: /sl-add|sl-th|Add slide/,
    reason: 'the slide strip scrolls under its Add slide button, which stays at the foot of the strip; scrolled to its end the last slide clears it',
  },
  {
    check: 'gap',
    page: /^\/admin-v3\/today/,
    sel: /div\.td-bento > article\.td-card\.td-week$/,
    reason: 'the Today bento: the week card starts under the taller hero, so its distance from the shorter Needs you card beside it is the grid, not a gap',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/applications/,
    detail: /first block div#applications > div\.apx text/,
    reason: 'Applications: the search and Filter line sits at the right end above the table (owner, 24 Nov 2026, the A look); the table starts on the title edge',
  },
  {
    check: 'align',
    page: /^\/(docs|forms|slides)\/?(\?|$|automations)/,
    sel: /header\.ax-bar > b\.ax-title/,
    reason: 'the Suite pages centre their content column (Docs, Forms, Slides lists, an automation) under a toolbar that starts at the sidebar edge, as the approved Suite frame',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/projects/,
    maxWidth: 760,
    detail: /first block tbody#pj-tb text/,
    reason: 'Projects on a phone: each row starts with its mark, so its words sit after it; the rows themselves start on the title edge',
  },
  {
    check: 'rightclick',
    page: /^\/admin-v3\/orgs/,
    sel: /ul\.ax-group > li\.ax-row$/,
    reason: 'a waiting organisation request has no menu on purpose (U91): Copy name was its only item, and a request is reviewed in the Inbox',
  },
  {
    check: 'rightclick',
    page: /^\/account\/course/,
    sel: /section\.cp-card\.cp-prog$/,
    reason: 'the course progress card is a picture of the classes so far; nothing on it acts, so it has no menu',
  },
  {
    check: 'click',
    page: /^\/admin-v3\/kit/,
    sel: /kt-ph-dock/,
    reason: 'the kit page shows a picture of the phone dock and Now strip: its handle and X are drawn, not wired',
  },
  {
    check: 'overlap',
    maxWidth: 760,
    sel: TAB_BAR,
    reason: 'the floating tab bar of a phone: rows pass under its glass while the page scrolls (the reach check proves the last row clears it)',
  },
  {
    check: 'overlap',
    maxWidth: 760,
    detail: TAB_BAR,
    reason: 'the floating tab bar of a phone: rows pass under its glass while the page scrolls (the reach check proves the last row clears it)',
  },
  {
    check: 'align',
    maxWidth: 760,
    sel: /header\.ax-bar > b\.ax-title$/,
    reason: 'the phone shell (PHONE-PLAN.md section 8): under 760 px the bar title is centred, as on iOS, and shows only once the large title has scrolled away',
  },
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
    detail: /div\.st-gal(\.[\w-]+)* text/,
    reason: 'the Settings gallery: each tile is a picture card, the face or icon inside it is drawn art; the tile names under the cards sit on the text line',
  },
  {
    check: 'align',
    page: /^\/admin-v3\/sessions/,
    sel: /ax-title$/,
    detail: /ss-strip(\.[\w-]+)* text at x/,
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

export const allowed = (f) => ALLOW.find((a) => a.check === f.check && (!a.maxWidth || f.width <= a.maxWidth) && (!a.page || a.page.test(f.page)) && (!a.sel || a.sel.test(f.sel)) && (!a.detail || a.detail.test(f.detail)));
