import { expect, it, vi } from 'vitest';
import {
  checkUpdate,
  newer,
  setupAddress,
} from '../apps/extension/src/updates';

const setup = 'https://shop.example.test/mise/setup/';
const fixture = {
  updatedAt: null,
  items: [
    {
      id: 'extension',
      name: 'Chrome extension',
      file: '0.5.0/mise-extension-0.5.0.zip',
      latest: 'latest/mise-extension.zip',
      sha256: 'b'.repeat(64),
      bytes: 2048,
      version: '0.5.0',
    },
  ],
};
it('checks the installation manifest without credentials and returns only the typed Setup URL for updates', async () => {
  const send = vi.fn<typeof fetch>(async () => Response.json(fixture));
  expect(await checkUpdate(setup, '0.5.0-preview.2', send)).toMatchObject({
    setup,
    available: '0.5.0',
  });
  expect(String(send.mock.calls[0][0])).toBe(
    'https://shop.example.test/mise/downloads/manifest.json',
  );
  expect(send.mock.calls[0][1]).toMatchObject({
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
  });
  expect(send.mock.calls[0][1]?.headers).toBeUndefined();
  const root = 'https://shop.example.test/setup/';
  expect((await checkUpdate(root, '0.5.0', send)).available).toBeUndefined();
  expect(String(send.mock.calls[1][0])).toBe(
    'https://shop.example.test/downloads/manifest.json',
  );
});
it('compares release numbers and preview order without descending to an earlier build', () => {
  expect(newer('0.5.0-preview.10', '0.5.0-preview.9')).toBe(true);
  expect(newer('0.5.0-preview.10', '0.5.0')).toBe(false);
  expect(newer('0.5.0', '1.0.0-preview.1')).toBe(false);
  expect(newer('0.10.0', '0.9.0')).toBe(true);
  expect(newer('0.5.0', '0.5.0')).toBe(false);
});
it('keeps unexpected addresses and unverified downloads out of update notices', async () => {
  for (const value of [
    'http://bad.example.test/setup/',
    setup + '?secret=no',
    setup + '#hash',
    'https://name@shop.example.test/setup/',
    setup + '..',
    'https://shop.example.test/a/../setup/',
    'https://shop.example.test/order/',
  ])
    expect(() => setupAddress(value)).toThrow();
  for (const response of [
    new Response('x'.repeat(16385)),
    new Response(null, { status: 503 }),
    Response.json({ items: [], updatedAt: null }),
    Response.json({
      ...fixture,
      items: [
        { ...fixture.items[0], latest: 'https://untrusted.example.test/' },
      ],
    }),
  ]) {
    const result = await checkUpdate(setup, '0.5.0', async () => response);
    expect(result.failed).toBe(true);
    expect(result.available).toBeUndefined();
  }
});
