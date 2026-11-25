// Admin Settings (task 2.12): the live reads and writes behind the Mail sender, Reminders and the instant email
// switches. The same paths and rules as the old Settings page (branch archive/old-admin, admin-settings.body.html):
//   the mail sender    firebase/firebase-mail.js: settings/mailStatus, saveMailSettings, sendTestMail (the owner only)
//   reminders          settings/reminders, merged, in one batch with an auditLog note saying what it set
//   instant emails     settings/notifications { confirmations, teamNotices }, the same way
//   who is the owner   firebase/firebase-team.js myRole() source 'owner' (owners() in firestore.rules)
// firestore.rules settings/{doc}: admins read, admins write everything but mailStatus and org. The server decides;
// the page only shows what it may change. Loaded only on the live page (never on ?mock=1).

import { normNotif, notifNote, remNote } from './settings-email.js';

/** authMod: firebase/firebase-auth.js (app, db, SDK, auth); dir: the folder of the firebase modules, ending in "/". */
export function emailLive({ authMod, dir }) {
  let F = null;
  const fs = async () => F || (F = await import(/* @vite-ignore */ `${authMod.SDK}/firebase-firestore.js`));
  let MM = null;
  const mailMod = async () => MM || (MM = await import(/* @vite-ignore */ `${dir}firebase-mail.js`));
  let uid = null;
  // one settings write with its auditLog note, as the old page did it
  const write = async (name, data, note) => {
    const { doc, collection, writeBatch, serverTimestamp } = await fs();
    const db = authMod.db;
    const b = writeBatch(db);
    b.set(doc(db, 'settings', name), { ...data, updatedAt: serverTimestamp(), updatedBy: uid }, { merge: true });
    b.set(doc(collection(db, 'auditLog')), { actor: uid, action: 'note', note: String(note).slice(0, 500), at: serverTimestamp() });
    await b.commit();
  };
  const read = async (name) => {
    const { doc, getDoc } = await fs();
    const s = await getDoc(doc(authMod.db, 'settings', name));
    return s.exists() ? s.data() : null;
  };
  return {
    /** -> { mail, mailErr, reminders, remErr, notif, owner, myEmail } */
    async load(me) {
      uid = me?.uid || authMod.auth?.currentUser?.uid || null;
      const [mail, rem, notif, role] = await Promise.allSettled([
        mailMod().then((m) => m.loadMailStatus()),
        read('reminders'),
        read('notifications'),
        import(/* @vite-ignore */ `${dir}firebase-team.js`).then((t) => t.myRole()),
      ]);
      for (const [k, r] of Object.entries({ mail, rem, notif, role })) if (r.status === 'rejected') console.warn('[SETTINGS] email', k, r.reason?.code || r.reason);
      return {
        mail: mail.status === 'fulfilled' ? mail.value : null,
        mailErr: mail.status === 'rejected',
        reminders: rem.status === 'fulfilled' ? rem.value : null,
        remErr: rem.status === 'rejected',
        notif: notif.status === 'fulfilled' ? notif.value : null,
        owner: role.status === 'fulfilled' && role.value?.source === 'owner',
        myEmail: me?.email || authMod.auth?.currentUser?.email || '',
      };
    },
    saveMail: async (body) => (await mailMod()).saveMailSettings(body),
    testMail: async () => (await mailMod()).sendTestMail(),
    saveReminders: (rec) => write('reminders', rec, `settings/reminders: ${remNote(rec)} (admin-v2/settings)`),
    saveNotif: (n) => {
      const v = normNotif(n);
      return write('notifications', v, notifNote(v));
    },
  };
}
