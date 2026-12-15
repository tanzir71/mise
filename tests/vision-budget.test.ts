import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createPairingDatabase,
  deviceId,
  deviceUid,
} from './device-pairing-fixture';

let f: Awaited<ReturnType<typeof createPairingDatabase>>;
beforeAll(async () => {
  f = await createPairingDatabase();
}, 30000);
beforeEach(async () => {
  await f.seed();
});
afterAll(async () => {
  await f?.db.close();
});
const sql =
  'select public.vision_allowance($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) data';
function args() {
  return [
    deviceUid(1),
    deviceId(1),
    deviceId(11),
    deviceId(101),
    'owner',
    'BDT',
    25,
    50,
    null,
    null,
  ] as unknown[];
}
const budget = (values = args()) =>
  f.asRole<{ month: string; state: string; spent: number }>(
    null,
    'service_role',
    sql,
    values,
  );
const read = (month: string, index: number) => [
  ...args().slice(0, 8),
  deviceId(index),
  month,
];

it('requires a backend-only call for the exact live account, member, outlet and currency', async () => {
  for (const role of ['anon', 'authenticated'] as const) {
    await expect(f.asRole(1, role, sql, args())).rejects.toThrow();
    await expect(
      f.asRole(1, role, 'select * from private.vision_attempts'),
    ).rejects.toThrow();
    await expect(
      f.asRole(1, role, 'select * from private.vision_months'),
    ).rejects.toThrow();
  }
  await expect(f.asRole(1, 'service_role', sql, args())).rejects.toThrow();
  for (const [i, v] of [
    [0, deviceUid(2)],
    [1, deviceId(2)],
    [2, deviceId(21)],
    [3, deviceId(104)],
    [4, 'manager'],
    [5, 'USD'],
    [6, 0],
    [6, -1],
    [6, 51],
    [7, 0],
    [7, 1000000000001],
    [8, deviceId(50)],
    [9, '2026-10'],
  ] as const) {
    const values = args();
    values[i] = v;
    await expect(budget(values)).rejects.toThrow();
  }
  const manager = args();
  manager[0] = deviceUid(2);
  manager[3] = deviceId(102);
  manager[4] = 'manager';
  expect((await budget(manager)).state).toBe('quote');
  manager[2] = deviceId(12);
  await expect(budget(manager)).rejects.toThrow();
  manager[2] = deviceId(11);
  await f.db.query('delete from public.member_outlets where member_id=$1', [
    deviceId(102),
  ]);
  await expect(budget(manager)).rejects.toThrow();
  const anonymous = args();
  anonymous[0] = deviceUid(5);
  anonymous[3] = deviceId(110);
  await expect(budget(anonymous)).rejects.toThrow();
  await f.db.query(
    'update auth.users set phone_confirmed_at=null where id=$1',
    [deviceUid(1)],
  );
  await expect(budget()).rejects.toThrow();
});
it('reserves at most the monthly amount across devices, duplicate requests and price changes', async () => {
  const { month, spent } = await budget();
  expect(spent).toBe(0);
  const results = await Promise.all(
    [1, 1, 2, 3, 4, 5].map((n) => budget(read(month, n))),
  );
  expect(results.filter((r) => r.state === 'reserved')).toHaveLength(2);
  expect(results.filter((r) => r.state === 'duplicate')).toHaveLength(1);
  expect((await budget()).spent).toBe(50);
  const changed = read(month, 7);
  changed[6] = 1;
  changed[7] = 30;
  expect((await budget(changed)).state).toBe('limit');
  const other = read(month, 1);
  other[2] = deviceId(12);
  expect(await budget(other)).toMatchObject({ state: 'reserved', spent: 25 });
  const counts = await f.db.query(
    'select count(*)::int n,sum(price)::int total from private.vision_attempts',
  );
  expect(counts.rows).toEqual([{ n: 3, total: 75 }]);
});
it('stale consent, replay over a month boundary or an aborted transaction cannot spend twice', async () => {
  const { month } = await budget();
  expect((await budget(read('2000-01', 1))).state).toBe('changed');
  await f.db.query(
    "insert into private.vision_months values($1,'2000-01-01','BDT',25)",
    [deviceId(11)],
  );
  await f.db.query(
    "insert into private.vision_attempts(outlet_id,request_id,period,member_id,price) values($1,$2,'2000-01-01',$3,25)",
    [deviceId(11), deviceId(1), deviceId(101)],
  );
  expect(await budget(read(month, 1))).toMatchObject({
    state: 'duplicate',
    spent: 0,
  });
  await f.db.exec(
    'alter table private.vision_attempts add constraint synthetic_failure check (price<>25) not valid',
  );
  try {
    await expect(budget(read(month, 2))).rejects.toThrow();
  } finally {
    await f.db.exec(
      'alter table private.vision_attempts drop constraint synthetic_failure',
    );
  }
  expect((await budget()).spent).toBe(0);
  expect((await budget(read(month, 2))).state).toBe('reserved');
});

it('locks down both ledgers and exposes only an invoker wrapper to the service role', async () => {
  const tables = await f.db
    .query(`select c.relname as name,c.relrowsecurity as rls,c.relforcerowsecurity as forced,
 has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') as anon,
 has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') as member,
 has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE') as service
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname in ('vision_months','vision_attempts') order by c.relname`);
  expect(tables.rows).toEqual(
    ['vision_attempts', 'vision_months'].map((name) => ({
      name,
      rls: true,
      forced: true,
      anon: false,
      member: false,
      service: false,
    })),
  );
  const functions = await f.db
    .query(`select n.nspname as schema,p.prosecdef as elevated,
 has_function_privilege('anon',p.oid,'EXECUTE') as anon,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as member,
 has_function_privilege('service_role',p.oid,'EXECUTE') as service
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname='vision_allowance' order by n.nspname`);
  expect(functions.rows).toEqual([
    {
      schema: 'private',
      elevated: true,
      anon: false,
      member: false,
      service: true,
    },
    {
      schema: 'public',
      elevated: false,
      anon: false,
      member: false,
      service: true,
    },
  ]);
});
