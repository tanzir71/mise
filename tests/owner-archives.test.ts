import 'fake-indexeddb/auto';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { db, MiseDatabase } from '../apps/web/src/data/db';
import { openArchive } from '../apps/web/src/data/owner-archive';
import type { PhoneAuth } from '../apps/web/src/data/phone-auth';
import { readBackupText } from '../apps/web/src/data/export-files';
import { inboxImageFile } from './inbox-fixture';

const uid = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const source = new MiseDatabase('archive-source');
let sql: PGlite;
beforeAll(async () => {
  sql = await PGlite.create();
  for (const f of ['supabase-auth.sql', 'supabase-storage.sql'])
    await sql.exec(
      readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8'),
    );
  await sql.exec(
    'create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,not_after timestamptz)',
  );
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort())
    await sql.exec(readFileSync(new URL(file, dir), 'utf8'));
  for (const n of [1, 2]) {
    await sql.query(
      'insert into auth.users(id,phone,phone_confirmed_at) values($1,$2,now())',
      [uid(n), '1415555010' + n],
    );
    await sql.query('insert into auth.sessions(id,user_id) values($1,$2)', [
      uid(n + 100),
      uid(n),
    ]);
  }
}, 60000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await Promise.all([source.delete(), db.delete(), sql?.close()]);
});

function call(n: number, action: string, body: object) {
  return sql.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        role: 'authenticated',
        sub: uid(n),
        session_id: uid(n + 100),
      }),
    ]);
    return (
      await tx.query<{ reply: unknown }>(
        'select public.owner_archive($1,$2::jsonb) as reply',
        [action, JSON.stringify(body)],
      )
    ).rows[0].reply;
  });
}
it('resumes only the missing parts of a private archive and restores complete checked bytes', async () => {
  const config = {
    apiUrl: 'https://cloud.test',
    publishableKey: 'sb_publishable_test_only',
  };
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(config) });
  const auth = {
    getSnapshot: () => ({ userId: uid(1) }),
    commandAuthorization: async () => ({ userId: uid(1) }),
    assertCommandAuthorization: () => {},
  } as unknown as PhoneAuth;
  await source.saveSetup({
    businessType: 'corner_shop',
    marketCode: 'BD',
    name: 'Archive fixture',
    phone: '01712345482',
  });
  await source.captureInbox({
    text: 'a shared item',
    files: [inboxImageFile()],
  });
  await source.recordSale({ expression: '33', method: 'cash' });
  const file = new File(
    [JSON.stringify(await source.readBackup()).padEnd(270000)],
    'archive.json',
  );
  let loseReply = true,
    damage = false;
  const sent: number[] = [];
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    const { p_action: action, p_body: body } = JSON.parse(String(init.body));
    const data = await call(1, action, body);
    if (action === 'put') {
      sent.push(body.part);
      if (loseReply) {
        loseReply = false;
        throw Error('Interrupted');
      }
    }
    if (action === 'get' && damage)
      return Response.json({ part: body.part, data: 'QQ==' });
    return Response.json(data);
  });
  const open = () => openArchive(config, auth, new AbortController().signal);
  const first = await open();
  await expect(first.upload(file, () => {})).rejects.toThrow('Interrupted');
  const [incomplete] = await first.list();
  expect(incomplete.saved).toBeNull();
  await expect(first.download(incomplete, () => {})).rejects.toThrow();
  await expect(
    call(1, 'finish', { digest: incomplete.digest }),
  ).rejects.toThrow();
  await expect(
    call(1, 'get', { digest: incomplete.digest, part: 0 }),
  ).rejects.toThrow();
  const next = await open();
  await next.upload(file, () => {});
  await next.upload(file, () => {});
  expect(sent).toEqual([0, 1]);
  const [ready] = await next.list();
  expect(await call(2, 'list', {})).toEqual([]);
  await expect(
    call(2, 'get', { digest: ready.digest, part: 0 }),
  ).rejects.toThrow();
  damage = true;
  await expect(next.download(ready, () => {})).rejects.toThrow();
  expect(await db.setup()).toBeNull();
  damage = false;
  const copy = await next.download(ready, () => {});
  expect(await copy.file.text()).toBe(await file.text());
  await db.restoreBackup(await readBackupText(copy.file), copy.preview, {
    emptyDevice: true,
    assertCurrent: next.assertCurrent,
  });
  expect(await db.sales.count()).toBe(1);
  expect((await db.readBackup()).tables.inboxItems).toEqual(
    (await source.readBackup()).tables.inboxItems,
  );
  await sql.query('delete from auth.sessions where user_id=$1', [uid(1)]);
  await expect(next.list()).rejects.toThrow();
}, 30000);

it('rejects broken UTF-8 instead of silently changing shop text', async () => {
  await expect(
    readBackupText(new Blob([new Uint8Array([0x22, 0xff, 0x22])])),
  ).rejects.toThrow('incomplete or unreadable');
});
