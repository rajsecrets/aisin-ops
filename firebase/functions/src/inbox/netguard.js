// The address guard of the admin mailbox (docs/build/ADMIN-MAIL-PLAN.md, section 5). The mail server name is fixed in
// code, never taken from a request; this is the second layer: the name is looked up once, EVERY address it gives must be
// an ordinary public one (no private, loopback, link-local or cloud metadata address), and the connection then goes to
// the address that was checked, with the certificate checked against the name. The idea is Focus Dial's netguard,
// cut down to this one use.
import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';

// [network, prefix length]
const BLOCKED_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const num4 = (p) => ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
const parts4 = (ip) => (net.isIPv4(ip) ? ip.split('.').map(Number) : null);
function blocked4(p) {
  const n = num4(p);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) === (num4(base.split('.').map(Number)) & mask);
  });
}

// Eight 16-bit groups, or null when the text is not an IPv6 address. Handles :: and a dotted tail.
export function parseV6(input) {
  let s = String(input).trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.includes('%') || !net.isIPv6(s)) return null;   // a zone id is never a public address
  let tail = [];
  const dot = s.lastIndexOf('.');
  if (dot !== -1) {
    const cut = s.lastIndexOf(':', dot);
    const v4 = parts4(s.slice(cut + 1));
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    s = `${s.slice(0, cut + 1)}0:0`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null;
  const g = [...head, ...(halves.length === 2 ? Array(fill).fill('0') : []), ...rest].map((x) => parseInt(x, 16));
  if (g.length !== 8 || g.some((x) => !Number.isInteger(x) || x < 0 || x > 0xffff)) return null;
  if (tail.length) { g[6] = tail[0]; g[7] = tail[1]; }
  return g;
}
const from16 = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255];
function blocked6(g) {
  const zero = (a, b) => g.slice(a, b).every((x) => x === 0);
  if (zero(0, 8)) return true;                                               // ::
  if (zero(0, 7) && g[7] === 1) return true;                                 // ::1
  if (zero(0, 5) && g[5] === 0xffff) return blocked4(from16(g[6], g[7]));    // IPv4-mapped: judge the IPv4 part
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return blocked4(from16(g[6], g[7]));   // IPv4-translated
  if (zero(0, 6)) return blocked4(from16(g[6], g[7]));                       // old IPv4-compatible
  if (g[0] === 0x64 && g[1] === 0xff9b) return zero(2, 6) ? blocked4(from16(g[6], g[7])) : true;   // NAT64
  if ((g[0] & 0xffc0) === 0xfe80) return true;                               // link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true;                               // old site-local
  if ((g[0] & 0xfe00) === 0xfc00) return true;                               // unique local
  if ((g[0] & 0xff00) === 0xff00) return true;                               // multicast
  if (g[0] === 0x2002) return blocked4(from16(g[1], g[2]));                  // 6to4: judge the embedded IPv4
  if (g[0] === 0x2001 && g[1] === 0) return true;                            // Teredo
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;                       // documentation
  if (g[0] === 0x0100 && zero(1, 4)) return true;                            // discard only
  return false;
}

// True for anything but an ordinary public internet address. A format this code does not know is blocked.
export function isBlockedAddress(ip) {
  if (typeof ip !== 'string' || !ip) return true;
  const v4 = parts4(ip);
  if (v4) return blocked4(v4);
  const v6 = parseV6(ip);
  return v6 ? blocked6(v6) : true;
}

export const defaultLookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));

const fail = (code) => Object.assign(new Error(code), { code });

// One checked address for a fixed server name: { address, family, servername }. Throws { code: 'EDNS' } when the name
// cannot be found in time and { code: 'EBLOCKED' } when any of its addresses is not public.
export async function resolvePublic(host, lookup = defaultLookup, timeoutMs = 8000) {
  let list, timer;
  try {
    list = await Promise.race([
      lookup(host),
      new Promise((_, rej) => { timer = setTimeout(() => rej(fail('EDNS')), timeoutMs); }),
    ]);
  } catch { throw fail('EDNS'); } finally { clearTimeout(timer); }
  if (!Array.isArray(list) || !list.length) throw fail('EDNS');
  if (list.some((a) => isBlockedAddress(a?.address))) throw fail('EBLOCKED');
  const pick = list.find((a) => a.family === 4) ?? list[0];   // one address, no falling back to the next
  return { address: pick.address, family: pick.family, servername: host };
}
