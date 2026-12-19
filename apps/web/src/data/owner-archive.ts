import {
  readCloudConnection,
  type CloudConnection,
} from '@mise/core/cloud-connection';
import { MAX_BACKUP_BYTES } from '@mise/core/backup-tables';
import { cloudUploadHash } from '@mise/core/cloud-upload';
import type { PhoneAuth } from './phone-auth';
import { db } from './db';

export interface ArchiveEntry {
  digest: string;
  bytes: number;
  started: string;
  saved: string | null;
}
const chunkSize = 262144;
const validSize = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && n <= MAX_BACKUP_BYTES;
const fail = () => Error('Archive transfer incomplete.');
const encode = (input: Uint8Array) => {
  let text = '';
  for (let i = 0; i < input.length; i += 8192)
    text += String.fromCharCode(...input.subarray(i, i + 8192));
  return btoa(text);
};
export async function openArchive(
  config: CloudConnection,
  auth: PhoneAuth,
  signal: AbortSignal,
) {
  const access = await auth.commandAuthorization();
  function current() {
    const connection = readCloudConnection(localStorage);
    if (
      signal.aborted ||
      connection?.apiUrl !== config.apiUrl ||
      connection.publishableKey !== config.publishableKey
    )
      throw fail();
    auth.assertCommandAuthorization(access);
  }
  async function call(action: string, body: object) {
    current();
    const response = await fetch(config.apiUrl + '/rest/v1/rpc/owner_archive', {
      method: 'POST',
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: {
        apikey: config.publishableKey,
        Authorization: 'Bearer ' + access.jwt,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_action: action, p_body: body }),
    });
    if (!response.ok) throw fail();
    const data = await response.json();
    current();
    return data;
  }
  return {
    async list(): Promise<ArchiveEntry[]> {
      const rows = await call('list', {});
      if (
        !Array.isArray(rows) ||
        rows.length > 10 ||
        rows.some(
          (row) =>
            typeof row?.digest !== 'string' ||
            !/^[0-9a-f]{64}$/.test(row.digest) ||
            !validSize(row.bytes) ||
            !Number.isFinite(Date.parse(row.started)) ||
            (row.saved !== null && !Number.isFinite(Date.parse(row.saved))),
        )
      )
        throw fail();
      return rows;
    },
    async upload(file: File, progress: (n: number) => void) {
      if (!validSize(file.size)) throw fail();
      const data = new Uint8Array(await file.arrayBuffer());
      const digest = await cloudUploadHash(data);
      const start = await call('begin', { digest, bytes: file.size });
      if (start?.complete === true) return;
      if (!Array.isArray(start?.received)) throw fail();
      const have = new Set(start.received);
      const count = Math.ceil(file.size / chunkSize);
      for (let part = 0; part < count; part++) {
        if (!have.has(part)) {
          const payload = encode(
            data.subarray(part * chunkSize, (part + 1) * chunkSize),
          );
          const ack = await call('put', { digest, part, data: payload });
          if (ack?.part !== part) throw fail();
        }
        progress(Math.floor((99 * (part + 1)) / count));
      }
      if ((await call('finish', { digest }))?.digest !== digest) throw fail();
    },
    async download(
      { bytes, digest, saved }: ArchiveEntry,
      progress: (n: number) => void,
    ) {
      if (!saved || !validSize(bytes)) throw fail();
      const full = new Uint8Array(bytes);
      for (let part = 0; part * chunkSize < bytes; part++) {
        const reply = await call('get', { digest, part });
        if (
          reply?.part !== part ||
          typeof reply.data !== 'string' ||
          reply.data.length > 360000
        )
          throw fail();
        const text = atob(reply.data),
          offset = part * chunkSize;
        if (text.length !== Math.min(bytes - offset, chunkSize)) throw fail();
        for (let i = 0; i < text.length; i++)
          full[offset + i] = text.charCodeAt(i);
        progress(
          Math.min(99, Math.floor((100 * (offset + text.length)) / bytes)),
        );
      }
      if ((await cloudUploadHash(full)) !== digest) throw fail();
      const file = new File(
        [full.buffer],
        'mise-backup-' + digest.slice(0, 12) + '.json',
        { type: 'application/json' },
      );
      const preview = await db.previewRestore(await file.text());
      current();
      return { file, preview };
    },
    async remove(digest: string) {
      if (
        (await call('remove', { digest, confirmed: true }))?.removed !== digest
      )
        throw fail();
    },
  };
}
