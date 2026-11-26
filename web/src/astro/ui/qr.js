// Shared part: a QR code drawn as SVG. The encoder is the one the app already ships for the certificate
// (static/qr.js: byte mode, error correction level M, versions 1 to 10, up to 213 bytes, the best of the 8 masks), so
// there is one encoder in the app. This file adds what a screen needs: the quiet zone of 4 modules inside the SVG (a
// code scanned from across a room must not lean on the paper around it), and a decoder the tests use to prove that a
// drawn code reads back to the same text.
//
//   qrCodeSvg('https://apps.aisafetyindia.org/forms/answer?f=abc', { label: 'Code that opens the form' })  ->  '<svg ...>'
//   qrFromSvg(svg)      the matrix back from a drawn SVG (boolean[n][n], true = dark)
//   qrDecode(matrix)    the text in a matrix, or throws (format, version, error correction words, byte mode)

import { qrMatrix } from '../../static/qr.js';

export { qrMatrix };
export const QR_QUIET = 4;

const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** one path of dark squares on a white square that holds the quiet zone; viewBox in modules */
export function qrCodeSvg(text, { label = 'QR code', color = '#1D1D1F' } = {}) {
  const m = qrMatrix(text);
  const n = m.length;
  const q = QR_QUIET;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x} ${y}h1v1h-1z`;
  return `<svg class="pt-qr" xmlns="http://www.w3.org/2000/svg" viewBox="${-q} ${-q} ${n + 2 * q} ${n + 2 * q}" shape-rendering="crispEdges" role="img" aria-label="${escAttr(label)}" data-n="${n}"><rect x="${-q}" y="${-q}" width="${n + 2 * q}" height="${n + 2 * q}" fill="#fff"/><path fill="${escAttr(color)}" d="${d}"/></svg>`;
}

/** the matrix back from a drawn code (its data-n and its path of M x y squares) */
export function qrFromSvg(svg) {
  const n = Number(/data-n="(\d+)"/.exec(svg)?.[1]);
  const d = /<path[^>]* d="([^"]*)"/.exec(svg)?.[1] || '';
  if (!(n >= 21)) throw new Error('qr: no size');
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  for (const [, x, y] of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) m[+y][+x] = true;
  return m;
}

// ---------- the decoder: written from the spec (ISO/IEC 18004), separate from the encoder ----------
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** the 15 format bits for level M and a mask (spec 7.9: BCH(15,5), then XOR 101010000010010) */
export function formatBits(mask) {
  const data = (0b00 << 3) | mask;
  let r = data << 10;
  for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
  return ((data << 10) | r) ^ 0x5412;
}
const MASK = [(i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0];
const ALIGN_STEP = [0, 0, 0, 0, 0, 0, 0, 16, 18, 20, 22]; // versions 7 to 10 have three centres: 6, 6 + step, 6 + 2 * step
function alignCentres(ver) {
  if (ver === 1) return [];
  const last = ver * 4 + 10;
  return ver < 7 ? [6, last] : [6, 6 + ALIGN_STEP[ver], last];
}

/** which modules hold no data: finders and separators, timing, alignment, format and version areas */
function reserved(ver) {
  const n = ver * 4 + 17;
  const r = Array.from({ length: n }, () => new Array(n).fill(false));
  const box = (r0, c0, h, w) => { for (let i = r0; i < r0 + h; i++) for (let j = c0; j < c0 + w; j++) if (i >= 0 && j >= 0 && i < n && j < n) r[i][j] = true; };
  box(0, 0, 9, 9); box(0, n - 8, 9, 8); box(n - 8, 0, 8, 9);
  box(6, 0, 1, n); box(0, 6, n, 1);
  const al = alignCentres(ver);
  const end = al[al.length - 1];
  // every pair of centres, except the three that would sit on a finder
  for (const a of al) for (const b of al) if (!((a === 6 && b === 6) || (a === 6 && b === end) || (a === end && b === 6))) box(a - 2, b - 2, 5, 5);
  if (ver >= 7) { box(0, n - 11, 6, 3); box(n - 11, 0, 3, 6); }
  return r;
}

export function qrDecode(m) {
  const n = m.length;
  const ver = (n - 17) / 4;
  if (!Number.isInteger(ver) || ver < 1 || ver > 10) throw new Error('qr: size');
  // format: the copy around the top left finder, read most significant bit first
  const at = (i, j) => (m[i][j] ? 1 : 0);
  const cells = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  let f = 0;
  for (const [i, j] of cells) f = (f << 1) | at(i, j);
  // the second copy: under the top right finder and beside the bottom left one
  const cells2 = [];
  for (let k = 0; k < 7; k++) cells2.push([n - 1 - k, 8]);
  for (let k = 0; k < 8; k++) cells2.push([8, n - 8 + k]);
  let f2 = 0;
  for (const [i, j] of cells2) f2 = (f2 << 1) | at(i, j);
  let mask = -1;
  for (let k = 0; k < 8; k++) if (formatBits(k) === f && formatBits(k) === f2) mask = k;
  if (mask < 0) throw new Error('qr: format bits are not level M');
  if (!m[n - 8][8]) throw new Error('qr: dark module');
  if (ver >= 7) {
    let v = 0;
    for (let k = 17; k >= 0; k--) v = (v << 1) | at(Math.floor(k / 3), n - 11 + (k % 3));
    if (v >> 12 !== ver) throw new Error('qr: version bits');
  }
  // data: two columns at a time from the right, up then down, the timing column skipped; unmasked as read
  const res = reserved(ver);
  const bits = [];
  let up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c = 5;
    for (let k = 0; k < n; k++) {
      const i = up ? n - 1 - k : k;
      for (const j of [c, c - 1]) if (!res[i][j]) bits.push(at(i, j) ^ (MASK[mask](i, j) ? 1 : 0));
    }
    up = !up;
  }
  const raw = [];
  for (let k = 0; k + 8 <= bits.length && raw.length < TOTAL[ver]; k += 8) raw.push(bits.slice(k, k + 8).reduce((a, b) => (a << 1) | b, 0));
  // blocks: short ones first; data interleaved, then the error correction words interleaved
  const nb = BLOCKS_M[ver], ecc = ECC_M[ver], total = TOTAL[ver];
  const shortData = Math.floor(total / nb) - ecc, nLong = total % nb;
  const blocks = Array.from({ length: nb }, (_, b) => ({ data: [], ecc: [], len: shortData + (b >= nb - nLong ? 1 : 0) }));
  let p = 0;
  for (let k = 0; k < shortData + 1; k++) for (const b of blocks) if (k < b.len) b.data.push(raw[p++]);
  for (let k = 0; k < ecc; k++) for (const b of blocks) b.ecc.push(raw[p++]);
  // every block must divide by the generator: all syndromes zero (no error correction here; a clean drawing has no errors)
  for (const b of blocks) {
    const word = b.data.concat(b.ecc);
    for (let s = 0; s < ecc; s++) {
      let v = 0;
      for (const c of word) v = mul(v, EXP[s]) ^ c;
      if (v !== 0) throw new Error('qr: error correction words do not match');
    }
  }
  const data = blocks.flatMap((b) => b.data);
  let q = 0;
  const take = (len) => { let v = 0; for (let k = 0; k < len; k++, q++) v = (v << 1) | ((data[q >> 3] >> (7 - (q & 7))) & 1); return v; };
  if (take(4) !== 4) throw new Error('qr: not byte mode');
  const len = take(ver < 10 ? 8 : 16);
  const out = [];
  for (let k = 0; k < len; k++) out.push(take(8));
  return new TextDecoder().decode(new Uint8Array(out));
}
