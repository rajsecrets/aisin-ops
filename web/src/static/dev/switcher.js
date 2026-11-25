// Local "Test as" switcher. Loaded ONLY by firebase/firebase-auth.js when EMULATOR is on (localhost or 127.0.0.1 with ?emulator=1)
// and by the /test start page; the server answers 404 for /dev/ and /test on every other host. It checks the gate again here.
// Signs in through the Auth emulator with an unsigned custom token for the cast uid, so no password exists anywhere in the page.
import { switcherAllowed } from './gate.js';

const SDK = 'https://www.gstatic.com/firebasejs/12.19.0';
const START_PAGE = location.pathname.replace(/\/$/, '') === '/test';
const ROLES = [['admin', 'Admin'], ['operator', 'Operators'], ['facilitator', 'Facilitators'], ['participant', 'Participants']];

const emulatorOn = () => {
  if (START_PAGE) { try { sessionStorage.setItem('aisin-emulator', '1'); } catch { /* private mode */ } return true; }
  try { return sessionStorage.getItem('aisin-emulator') === '1' || new URLSearchParams(location.search).get('emulator') === '1'; } catch { return false; }
};

// An unsigned JWT: the Auth emulator accepts alg "none" custom tokens and signs the person in as that uid.
const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
export const emulatorToken = (uid, now = Math.floor(Date.now() / 1000)) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
  iss: 'firebase-auth-emulator@example.com', sub: uid, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid,
})}.`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

async function start() {
  if (!switcherAllowed(location.hostname, emulatorOn())) return;
  const css = el('link'); css.rel = 'stylesheet'; css.href = '/dev/switcher.css'; document.head.append(css);
  const [{ auth }, { signInWithCustomToken, onAuthStateChanged }, cast] = await Promise.all([
    import('/firebase/firebase-auth.js'), import(`${SDK}/firebase-auth.js`), fetch('/dev/cast.json', { cache: 'no-store' }).then((r) => r.json()),
  ]);
  const people = cast.people;
  let me = null, scrim = null, sheet = null;

  const go = async (p) => {
    await auth.signOut();
    await signInWithCustomToken(auth, emulatorToken(p.uid));
    location.assign(p.home);
  };

  const build = (onClose) => {
    const box = el('div', 'tas-sheet'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Test as');
    const head = el('div', 'tas-head'); head.append(el('h2', 'tas-title', 'Test as'));
    if (onClose) { const x = el('button', 'tas-x', 'Close'); x.type = 'button'; x.addEventListener('click', onClose); head.append(x); }
    box.append(head);
    for (const [role, label] of ROLES) {
      const list = people.filter((p) => p.role === role); if (!list.length) continue;
      const g = el('div', 'tas-group'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); g.append(el('p', 'tas-label', label));
      for (const p of list) {
        const b = el('button', 'tas-row'); b.type = 'button'; b.dataset.uid = p.uid; if (me && me.uid === p.uid) b.setAttribute('aria-current', 'true');
        b.append(el('span', 'tas-name', p.name), el('span', 'tas-detail', me && me.uid === p.uid ? 'Signed in now. ' + p.detail : p.detail));
        b.addEventListener('click', () => { b.disabled = true; go(p).catch((e) => { b.disabled = false; b.lastChild.textContent = 'Could not sign in: ' + (e && e.code || e); }); });
        g.append(b);
      }
      box.append(g);
    }
    box.append(el('p', 'tas-note', 'Local emulator only. Fake people, no password.'));
    return box;
  };

  if (START_PAGE) {
    document.body.classList.add('tas-page');
    onAuthStateChanged(auth, (u) => { me = u; document.querySelector('.tas-sheet')?.remove(); document.getElementById('tas-mount').append(build(null)); });
    return;
  }

  const pill = el('button', 'tas-pill'); pill.type = 'button'; pill.setAttribute('aria-haspopup', 'dialog'); pill.setAttribute('aria-expanded', 'false');
  const label = () => { const p = me && people.find((x) => x.uid === me.uid); pill.textContent = p ? 'Test as ' + p.first : 'Test as'; };
  const close = () => { scrim?.remove(); sheet?.remove(); scrim = sheet = null; pill.setAttribute('aria-expanded', 'false'); pill.focus(); };
  const open = () => {
    scrim = el('div', 'tas-scrim'); scrim.addEventListener('click', close);
    sheet = build(close); document.body.append(scrim, sheet); pill.setAttribute('aria-expanded', 'true'); sheet.querySelector('.tas-row')?.focus();
  };
  pill.addEventListener('click', () => (sheet ? close() : open()));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet) close(); });
  onAuthStateChanged(auth, (u) => { me = u; label(); });
  label(); document.body.append(pill);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
