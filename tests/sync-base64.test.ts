import { expect, it } from 'vitest';
import fc from 'fast-check';
import { decodeSyncBase64, syncPartBudget } from '../packages/core/sync-read';

it.each([
  0,
  1,
  2,
  3,
  4,
  255,
  256,
  syncPartBudget - 2,
  syncPartBudget - 1,
  syncPartBudget,
])(
  'canonical binary fragments of %i bytes preserve every byte and the exact caller budget',
  (length) => {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 197 + 83) % 256),
      encoded = Buffer.from(bytes).toString('base64');
    expect(decodeSyncBase64(encoded, length)).toEqual(bytes);
    if (length) expect(() => decodeSyncBase64(encoded, length - 1)).toThrow();
  },
);

it.each([
  'A',
  'AA',
  'AAA',
  'A===',
  '====',
  'AA=A',
  '=AAA',
  'AA==AAAA',
  'AAA=AAAA',
  'AA==\n',
  ' AA==',
  'AA== ',
  'AA-_',
  'AA\0A',
  'AAéA',
  'AA🧾',
  'AB==',
  'A/==',
  'AAB=',
  'AA/=',
])(
  'rejects noncanonical, truncated or foreign-alphabet fragment %j',
  (encoded) => {
    expect(() => decodeSyncBase64(encoded, syncPartBudget)).toThrow();
  },
);

it('rejects a full fragment beyond the unchanged physical byte budget', () => {
  const bytes = Buffer.alloc(syncPartBudget + 1, 255);
  expect(() =>
    decodeSyncBase64(bytes.toString('base64'), syncPartBudget),
  ).toThrow();
});

it('canonical encoding and independent Node binary data agree across every tail length', () => {
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 1024 }), (bytes) => {
      const encoded = Buffer.from(bytes).toString('base64');
      expect(Buffer.from(decodeSyncBase64(encoded, bytes.length))).toEqual(
        Buffer.from(bytes),
      );
    }),
    { numRuns: 400, seed: 20261214 },
  );
});

it('accepts exactly the independent canonical-base64 language, including strict padding bits', () => {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/= \n\r\t-_é';
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 0, max: alphabet.length - 1 }), {
        maxLength: 160,
      }),
      (chars) => {
        const encoded = chars.map((i) => alphabet[i]).join(''),
          expected =
            encoded.length % 4 === 0 &&
            /^[A-Za-z0-9+/]*={0,2}$/.test(encoded) &&
            Buffer.from(encoded, 'base64').toString('base64') === encoded;
        let actual = false;
        try {
          decodeSyncBase64(encoded, 160);
          actual = true;
        } catch {
          /* Invalid fragments are expected to fail closed. */
        }
        expect(actual).toBe(expected);
      },
    ),
    { numRuns: 1000, seed: 20261215 },
  );
});
