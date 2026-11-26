// node --test web/src/astro/ui/qr.test.mjs
// The QR code the kit draws (ui/qr.js on the app's one encoder, static/qr.js): checked against the numbers printed in the
// spec (ISO/IEC 18004), then every drawn code decoded back by a decoder written from the spec, not from the encoder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { QR_PARTS } from '../../static/qr.js';
import { formatBits, qrCodeSvg, qrDecode, qrFromSvg, qrMatrix, QR_QUIET } from './qr.js';

const { rsDivisor, rsRemainder, codewords, interleave, build } = QR_PARTS;
const bin = (s) => parseInt(s, 2);

test('format bits for level M, all eight masks, as the spec table lists them', () => {
  const M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  M.forEach((s, mask) => assert.equal(formatBits(mask), bin(s), `mask ${mask}`));
  // and the encoder writes those bits: read back from a code built with each mask
  const cw = interleave(codewords([...Buffer.from('AISIN')], 1), 1);
  for (let mask = 0; mask < 8; mask++) {
    const m = build(1, cw, mask);
    const cells = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
    assert.equal(cells.reduce((a, [i, j]) => (a << 1) | (m[i][j] ? 1 : 0), 0), bin(M[mask]));
  }
});

test('the generator polynomial for 10 error correction words is the spec one (Annex A)', () => {
  const exp = [1];
  for (let i = 1; i < 255; i++) { let x = exp[i - 1] << 1; if (x & 0x100) x ^= 0x11d; exp.push(x); }
  // x^10 + a^251 x^9 + a^67 x^8 + a^46 x^7 + a^61 x^6 + a^118 x^5 + a^70 x^4 + a^64 x^3 + a^94 x^2 + a^32 x + a^45
  assert.deepEqual(rsDivisor(10), [251, 67, 46, 61, 118, 70, 64, 94, 32, 45].map((e) => exp[e]));
});

test('the error correction words of the spec example (Annex I, 01234567 as 1-M)', () => {
  const data = [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsRemainder(data, rsDivisor(10)), [165, 36, 212, 193, 237, 54, 199, 135, 44, 85]);
});

test('byte mode data words: mode 0100, an 8 bit length, the bytes, the terminator, then 236 and 17', () => {
  assert.deepEqual(codewords([...Buffer.from('Hello')], 1), [0x40, 0x54, 0x86, 0x56, 0xc6, 0xc6, 0xf0, 236, 17, 236, 17, 236, 17, 236, 17, 236]);
});

test('sizes: the smallest version that holds the text; a 150 character link fits; past 213 bytes it refuses', () => {
  assert.equal(qrMatrix('A').length, 21);
  assert.equal(qrMatrix('x'.repeat(14)).length, 21, '14 bytes is 1-M');
  assert.equal(qrMatrix('x'.repeat(15)).length, 25, '15 bytes needs 2-M');
  const long = `https://apps.aisafetyindia.org/forms/answer?f=${'a'.repeat(150 - 46)}`;
  assert.equal(long.length, 150);
  assert.ok(qrMatrix(long).length <= 57);
  assert.ok(qrMatrix('x'.repeat(213)));
  assert.throws(() => qrMatrix('x'.repeat(214)), /too long/);
});

test('every drawn code decodes back to its text (versions 1 to 10, every block layout)', () => {
  const texts = ['A', 'Hello', 'https://apps.aisafetyindia.org/forms/answer?f=sampleFormEvent1', 'http://localhost:8784/forms/answer?f=sampleFormEvent1',
    'Delhi meetup, नमस्ते', ...[20, 30, 50, 70, 90, 110, 140, 160, 190, 213].map((k) => 'u'.repeat(k))];
  const seen = new Set();
  for (const t of texts) {
    const m = qrMatrix(t);
    seen.add(m.length);
    assert.equal(qrDecode(m), t);
    assert.equal(qrDecode(qrFromSvg(qrCodeSvg(t))), t, 'through the SVG too');
  }
  assert.deepEqual([...seen].sort((a, b) => a - b), [21, 25, 29, 33, 37, 41, 45, 49, 53, 57]);
});

test('a code with one wrong module does not read as right', () => {
  const m = qrMatrix('https://apps.aisafetyindia.org/forms/answer?f=x');
  m[m.length - 1][m.length - 1] = !m[m.length - 1][m.length - 1];
  assert.throws(() => qrDecode(m));
});

test('the SVG: a white quiet zone of 4 modules, one path, the label escaped, no script', () => {
  const s = qrCodeSvg('https://apps.aisafetyindia.org/forms/answer?f=x', { label: 'Opens <b>"x"</b>' });
  const n = qrMatrix('https://apps.aisafetyindia.org/forms/answer?f=x').length;
  assert.equal(QR_QUIET, 4);
  assert.match(s, new RegExp(`viewBox="-4 -4 ${n + 8} ${n + 8}"`));
  assert.match(s, new RegExp(`<rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#fff"/>`));
  assert.equal((s.match(/<path/g) || []).length, 1);
  assert.match(s, /aria-label="Opens &lt;b&gt;&quot;x&quot;&lt;\/b&gt;"/);
  assert.doesNotMatch(s, /<script|on\w+=/);
});
