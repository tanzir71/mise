import { parseDownloadsManifest } from '../../../packages/core/downloads';

export interface UpdateCheck {
  setup: string;
  checkedAt: number;
  available?: string;
  failed?: boolean;
}
export const checkInterval = 86400000;
export function setupAddress(input: string) {
  const url = new URL(input);
  if (
    url.protocol !== 'https:' ||
    input !== url.origin + url.pathname ||
    url.username ||
    url.password ||
    input.length > 1024 ||
    !/^\/(?:[a-zA-Z0-9_-]+\/)*setup\/$/.test(url.pathname)
  )
    throw Error('Use the HTTPS Setup page, ending in /setup/.');
  return url.href;
}
function version(value: string) {
  const m =
    /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-preview\.(\d{1,9}))?$/.exec(
      value,
    );
  if (!m) throw Error('Check the extension version.');
  return [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    m[4] ? Number(m[4]) : Infinity,
  ];
}
export function newer(candidate: string, installed: string) {
  const a = version(candidate),
    b = version(installed);
  const i = a.findIndex((n, j) => n !== b[j]);
  return i !== -1 && a[i] > b[i];
}
export async function checkUpdate(
  input: string,
  installed: string,
  send: typeof fetch = fetch,
): Promise<UpdateCheck> {
  const setup = setupAddress(input),
    checkedAt = Date.now();
  try {
    const response = await send(new URL('../downloads/manifest.json', setup), {
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      signal: AbortSignal.timeout(5000),
    });
    if (
      !response.ok ||
      response.redirected ||
      !response.body ||
      Number(response.headers.get('content-length')) > 16384
    ) {
      await response.body?.cancel();
      throw Error();
    }
    const reader = response.body.getReader(),
      buffer = new Uint8Array(16384);
    let offset = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.length > buffer.length) throw Error();
        buffer.set(value, offset);
        offset += value.length;
      }
      const manifest = parseDownloadsManifest(
        JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(
            buffer.subarray(0, offset),
          ),
        ),
      );
      const item = manifest.items.find((item) => item.id === 'extension');
      if (!item) throw Error();
      return {
        setup,
        checkedAt,
        available: newer(item.version, installed) ? item.version : undefined,
      };
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch {
    return { setup, checkedAt, failed: true };
  }
}
