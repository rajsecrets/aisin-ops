// The one rule for the local "Test as" switcher: the page is on this computer AND emulator mode is on. Pure, so a test can
// prove it is false on aisafetyindia.org and the test host. firebase/firebase-auth.js says the same thing with its EMULATOR flag
// (which is itself only true on localhost or 127.0.0.1), and the server refuses /dev/ and /test on every other host.
export const LOCAL_HOSTS = ['localhost', '127.0.0.1'];
export const switcherAllowed = (hostname, emulatorOn) => LOCAL_HOSTS.includes(String(hostname || '').toLowerCase()) && emulatorOn === true;
