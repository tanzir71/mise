import { it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import {
  remoteOperatorFixture,
  request,
  type RemoteFixture,
} from './remote-operator-fixture';
import { shopData } from './remote-shop-fixture';
import { observation } from './remote-dispatch-fixture';
import { deviceId as id } from './device-pairing-fixture';
import { saveOrderCommand } from '../packages/core/orders';
import { runChecks } from '../services/mcp/src/scheduled';
import { parseCheckPage } from '../packages/core/builtin-checks';
let f: RemoteFixture;
beforeAll(async () => {
  f = await remoteOperatorFixture();
}, 30000);
beforeEach(async () => {
  await f.reset();
});
afterAll(async () => {
  await f?.db.close();
});
const settings = (cfg: unknown, rev = 0, n = 1, outlet = f.outlet) =>
  f.asRole<{
    settings: unknown;
    revision: number;
    counts: Record<string, number>;
  }>(n, 'authenticated', 'select public.manage_checks($1,$2,$3) data', [
    outlet,
    rev,
    cfg === null ? null : JSON.stringify(cfg),
  ]);
const sweep = () =>
  f.asRole<{ created: number; failed: number }>(
    null,
    'service_role',
    'select public.run_builtin_checks() data',
  );
const cases = async () =>
  (
    await f.db.query<{ rule: string; task_id: string; linked: boolean }>(
      'select rule,task_id,linked from private.check_cases where active order by rule',
    )
  ).rows;
async function check(rule: string, linked = false) {
  const found = await cases();
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ rule, linked });
  expect(await sweep()).toEqual({ created: 0, failed: 0 });
  expect(await cases()).toEqual(found);
  const tasks = (await f.read(2)).tasks;
  expect(tasks).toHaveLength(1);
  expect(tasks[0].id).toBe(found[0].task_id);
  if (!linked) {
    expect(tasks[0].actions).toEqual(['fixed']);
    expect(tasks[0].authorJson).toBe('"Mise checks"');
    await f.callRaw(f.change(tasks[0], 'fixed'));
    await sweep();
    expect((await f.read()).tasks).toHaveLength(0);
    expect((await f.read(1, 11, 'resolved')).tasks).toHaveLength(1);
  }
}
async function customer() {
  return (
    await f.db.query<{ id: string }>(
      'select id from public.customers where business_id=$1 limit 1',
      [id(1)],
    )
  ).rows[0].id;
}
async function order(
  sequence: number,
  status: string,
  at = Date.now() - 4000000,
) {
  const p = saveOrderCommand(
    {
      source: 'phone',
      sourceText: 'A customer message',
      name: 'Shop buyer',
      phone: '01712345482',
      type: 'delivery',
      address: 'Shop road',
      table: '',
      lines: [{ name: 'Rice', unit: 'kg', qty: 1, unitPrice: 10000 }],
      deliveryFee: 0,
      discount: 0,
      payment: { method: 'cash' },
    },
    { setup: f.khata.setup, items: [], sequence },
    null,
    0,
    at,
  );
  const customerId = await customer();
  await f.db.transaction(async (tx) => {
    await f.insert('orders', p.order, f.khata.setup.business.id, tx);
    await f.insert('events', p.event, f.khata.setup.business.id, tx);
    await tx.query(
      'update public.orders set customer_id=$1,status=$2 where id=$3',
      [customerId, status, p.order.id],
    );
  });
  return p.order.id;
}
it('starts off, scopes settings and thresholds to the outlet and rejects stale or unauthorized changes', async () => {
  expect(await settings(null)).toMatchObject({ settings: {}, revision: 0 });
  for (const cfg of [
    { stock: 101 },
    { payment: -1 },
    { cod: 4 },
    { cash: 0 },
    { unknown: true },
    { regular: '5' },
    { short: null },
    [],
  ])
    await expect(settings(cfg)).rejects.toThrow();
  for (const n of [3, 4, 5])
    await expect(settings({ stock: 100 }, 0, n)).rejects.toThrow();
  await expect(settings({ stock: 100 }, 0, 2, id(12))).rejects.toThrow();
  expect(await settings({ stock: 100 }, 0, 2)).toMatchObject({ revision: 1 });
  await expect(settings({}, 0)).rejects.toThrow();
  await settings({}, 1);
  await shopData(f);
  expect(await cases()).toHaveLength(0);
  for (const sql of [
    'select * from private.check_cases',
    'select public.run_builtin_checks() data',
    'select private.run_outlet_checks(null,now()) data',
  ])
    await expect(f.asRole(1, 'authenticated', sql)).rejects.toThrow();
});
it('stock below target is event-driven, survives a sweep and rearms only after recovery', async () => {
  await settings({ stock: 100 });
  await shopData(f);
  await check('stock');
  await f.db.exec('update public.stock_items set on_hand=20');
  expect(await cases()).toHaveLength(0);
  await f.db.exec('update public.stock_items set on_hand=4');
  expect((await f.read()).tasks).toHaveLength(1);
});
it('missing rider pickup uses a scheduled clock and ignores a different outlet', async () => {
  await settings({ rider: 10 });
  await order(1, 'ready', Date.now() - 60000);
  expect(await cases()).toHaveLength(0);
  const step = await f.db.query<{ n: number }>(
    "select private.run_outlet_checks($1,clock_timestamp()+interval '12 minutes') n",
    [f.outlet],
  );
  expect(step.rows[0].n).toBe(1);
  expect((await f.read()).tasks).toHaveLength(1);
  await f.db.exec(
    'update public.orders set status_changed_at=status_changed_at-900000',
  );
  await check('rider');
});
it('two returns among the last three deliveries flag a new COD order without changing its payment', async () => {
  await settings({ cod: 2 });
  for (const [n, status] of [
    'returned',
    'delivered',
    'returned',
    'new',
  ].entries())
    await order(n + 1, status);
  await check('cod');
  expect((await f.db.query('select id from public.sales')).rows).toHaveLength(
    0,
  );
});
it('a regular with three completed deliveries and 30 quiet days needs a follow-up', async () => {
  await settings({ regular: 30 });
  for (let i = 1; i <= 3; i++)
    await order(i, 'delivered', Date.now() - 31 * 86400000);
  await check('regular');
});
it('a payday reminder uses the local date and a real positive khata balance', async () => {
  await settings({ payday: 1 });
  await f.db.exec(
    "update public.credit_accounts set reminder=json_build_object('enabled',true,'dayOfMonth',extract(day from now() at time zone 'Asia/Dhaka')::int)",
  );
  await check('payday');
});
it('dinner coverage compares active assignments against the outlet headcount', async () => {
  await settings({ short: 2, dinnerAt: 1140 });
  await check('short');
});
it('a late staff check-in follows local recurring shifts including midnight', async () => {
  await settings({ missed: 5 });
  await f.db.query(
    `insert into private.staff_profiles(business_id,outlet_id,member_id,profile,revision,last_action_id,updated_at)
 select $1,$2,$3,jsonb_build_object('shift',jsonb_build_object('days','[0,1,2,3,4,5,6]'::jsonb,'start',(mins+1420)%1440,'end',(mins+60)%1440)),1,$4,1
 from (select extract(hour from x)::int*60+extract(minute from x)::int mins from (select now() at time zone 'Asia/Dhaka' x) y) t`,
    [id(1), f.outlet, id(102), request().requestId],
  );
  await check('missed');
});
it('an unmatched payment keeps its existing source task and matching action', async () => {
  await settings({ payment: 0 });
  await observation(f);
  await check('payment', true);
});
it('only the private scheduled worker can sweep time-based rules while the operator stays paused', async () => {
  const env = {
    SUPABASE_URL: 'https://db.example.invalid',
    MISE_SERVICE_API_KEY: ['sb', 'secret', 'synthetic'].join('_'),
    MISE_BUILTIN_CHECKS_ENABLED: 'true',
  };
  const requests: Request[] = [];
  const send: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    requests.push(req);
    expect(req.url).toBe(
      'https://db.example.invalid/rest/v1/rpc/run_builtin_checks',
    );
    expect(req.headers.get('apikey')).toBe(env.MISE_SERVICE_API_KEY);
    expect(req.redirect).toBe('error');
    expect(await req.json()).toEqual({});
    return Response.json(await sweep());
  };
  await expect(
    runChecks({ ...env, MISE_BUILTIN_CHECKS_ENABLED: 'false' }, send),
  ).rejects.toThrow();
  expect(requests).toHaveLength(0);
  await settings({ rider: 10 });
  await order(1, 'ready', Date.now() - 60000);
  await f.db
    .exec(`update private.operator_rules set settings=settings||'{"paused":true}'::jsonb;
   alter table public.orders disable trigger queue_checks;
   update public.orders set status_changed_at=status_changed_at-900000;
   alter table public.orders enable trigger queue_checks;`);
  expect(await cases()).toHaveLength(0);
  expect(await runChecks(env, send)).toEqual({ created: 1, failed: 0 });
  expect(requests).toHaveLength(1);
  await check('rider');
});
it('validates the authenticated response before displaying outlet settings', async () => {
  const scope = {
    businessId: id(1),
    anchorId: f.outlet,
    actorId: id(101),
    actorRole: 'owner' as const,
  };
  const input = await settings({ stock: 95 });
  expect(parseCheckPage(input, scope).settings.stock).toBe(95);
  for (const wrong of [
    { settings: { stock: 101 } },
    { extra: true },
    { counts: { rider: -1 } },
    { counts: { secret: 1 } },
  ])
    expect(() => parseCheckPage({ ...input, ...wrong }, scope)).toThrow();
  expect(() => parseCheckPage(input, { ...scope, actorId: id(102) })).toThrow();
});
it('a cash surplus opens a count review without posting a walk-in sale', async () => {
  await settings({ cash: 100 });
  const eventId = request().requestId;
  await f.db.query(
    `insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
  values($1,$2,$3,'member',$4,'day.close','null','{}',1)`,
    [eventId, id(1), f.outlet, id(101)],
  );
  await f.db.query(
    `insert into public.day_closings(id,business_id,outlet_id,day,timezone,currency,summary,counted_cash,expected_cash,difference,added_walk_in,note,preview_fingerprint,created_by,created_by_name,event_id,created_at,updated_at)
 values($1,$2,$3,current_date,'Asia/Dhaka','BDT','{}',12500,10000,2500,0,'""','count',$4,'"Owner"',$5,1,1)`,
    [id(801), id(1), f.outlet, id(101), eventId],
  );
  await check('cash');
  expect((await f.db.query('select id from public.sales')).rows).toHaveLength(
    0,
  );
});
it('a signed-out delivery channel alerts the desk once even when another report arrives', async () => {
  await settings({ channel: 0 });
  await f.db.query(
    `insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at)
 values($1,$2,$3,'Shop PC','extension','{foodpanda}',sha256('local'::bytea),1,$4)`,
    [id(721), id(1), f.outlet, Date.now() + 86400000],
  );
  await f.db.query(
    `insert into private.service_companion_reports(device_id,reported_at,state,sources)
  values($1,$2,'ready','[{"source":"foodpanda","state":"signed-out"}]')`,
    [id(721), Date.now() - 1000],
  );
  await f.db.exec(
    'update private.service_companion_reports set reported_at=reported_at+10',
  );
  await check('channel');
});
async function nativeAlert(rule: 'kitchen' | 'portal') {
  const orderId = await order(1, 'new'),
    task = request().requestId;
  await settings({ [rule]: 0 });
  await f.db.query(
    `insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
 values($1,$2,$3,'check','"Review order"','"Confirm the order."','[]','human','open',1,1,1)`,
    [task, id(1), f.outlet],
  );
  if (rule === 'kitchen')
    await f.db.query(
      `insert into private.kitchen_alarm_tasks(task_id,business_id,outlet_id,order_id,content_hash,source_revision,generation,raised_at,resolve_event_id)
 values($1,$2,$3,$4,repeat('a',64),1,1,1,$5)`,
      [task, id(1), f.outlet, orderId, request().requestId],
    );
  else
    await f.db.query(
      'insert into private.portal_order_reviews values($1,$2,$3,$4)',
      [task, id(1), f.outlet, orderId],
    );
  await check(rule, true);
  expect((await f.read()).tasks[0].source).toBe(rule);
}
it('an unacknowledged kitchen ticket retains its native alarm and resolution', () =>
  nativeAlert('kitchen'));
it('a missing portal order retains its recovered draft and human review', () =>
  nativeAlert('portal'));
it('the channel check links the actual 15-minute agent alert without a second task', async () => {
  const grant = await f.call('ping');
  await settings({ channel: 0 });
  await f.asRole(
    1,
    'authenticated',
    "select public.operator_setup($1,'save',0,$2) data",
    [
      f.outlet,
      JSON.stringify({
        agentId: grant.agentId,
        opens: 0,
        closes: 0,
        watch: true,
        wake: false,
      }),
    ],
  );
  await f.db.exec(
    "update private.operator_monitors set since=now()-interval '16 minutes';update private.operator_keys set checked_at=now()-interval '16 minutes'",
  );
  await f.asRole(
    null,
    'service_role',
    'select public.monitor_operators() data',
  );
  await check('channel', true);
});
