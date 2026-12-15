import { beforeAll, beforeEach, afterAll, it, expect, vi } from 'vitest';
import { paymentSourcesFixture } from './payment-sources-fixture';
import { changePaymentSource } from '../packages/core/payment-sources';
import { recordSaleCommand } from '../packages/core/sales';
import { createDeviceAccessStore } from '../supabase/functions/_shared/device-access-handler';
import { deviceId, deviceUid } from './device-pairing-fixture';
import { newInboxId } from '../packages/core/inbox';
import {
  newDeviceSecret,
  deviceSecretHash,
  deviceVerification,
} from '../packages/core/device-access';
import {
  phoneAlertKey,
  parsePhoneCapture,
  proposePhoneAlert,
  type PhoneAlert,
} from '../packages/core/phone-alert';
import {
  createPhoneHandler,
  captureRouter,
  type PhoneAdmission,
} from '../supabase/functions/_shared/phone-capture-handler';

let f: Awaited<ReturnType<typeof paymentSourcesFixture>>;
beforeAll(async () => {
  f = await paymentSourcesFixture();
}, 30000);
beforeEach(async () => {
  await f.seed();
});
afterAll(async () => {
  await f?.db.close();
});

const scopeQuery = 'select public.phone_alert_scope($1,$2,$3) data';
const acceptQuery =
  'select public.admit_phone_alert($1,$2,$3,$4,$5,$6,$7) data';
const store: PhoneAdmission = {
  scope: (proof, device, source) =>
    f.asRole(null, 'service_role', scopeQuery, [proof, device, source]),
  accept: (proof, input, context, proposal, ids) =>
    f.asRole(null, 'service_role', acceptQuery, [
      proof,
      input.deviceId,
      input.key,
      JSON.stringify(input.alert),
      JSON.stringify(context),
      JSON.stringify(proposal),
      JSON.stringify(ids),
    ]),
};
const wallet = (at = Date.now()): PhoneAlert => ({
  app: 'bkash',
  at,
  title: 'bKash',
  text: 'You have received Tk 910.00. TrxID SHOP123.',
});
const envelope = async (deviceId: string, alert: PhoneAlert) => ({
  v: 1 as const,
  action: 'phone-notification' as const,
  deviceId,
  key: await phoneAlertKey(alert),
  alert,
});
const request = (
  token: string,
  input: unknown,
  headers: Record<string, string> = {},
) =>
  new Request('https://shop.invalid/functions/v1/captures', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(input),
  });
async function pair(
  actor = 1,
  outlet = 11,
  sources = ['bkash', 'nagad', 'whatsapp', 'calls'],
) {
  const id = newInboxId(),
    eventId = newInboxId(),
    device = newInboxId(),
    token = newDeviceSecret(),
    proof = await deviceSecretHash(token);
  const manage = (choice: unknown) =>
    f.asRole<{ invitations: { code: string }[] }>(
      actor,
      'authenticated',
      'select public.manage_service_pairing($1,$2,$3) data',
      [
        deviceId(outlet),
        JSON.stringify(f.scope(actor, outlet)),
        JSON.stringify(choice),
      ],
    );
  const invite = await manage({
    action: 'invite',
    kind: 'order-phone',
    id,
    eventId,
    name: 'Shop phone',
    sources,
  });
  await f.asRole(
    null,
    'service_role',
    'select public.claim_service_pairing($1,$2,$3,$4) data',
    [device, 'order-phone', invite.invitations[0].code, proof],
  );
  await manage({
    action: 'approve',
    id,
    eventId: newInboxId(),
    requestId: device,
    verification: deviceVerification(proof),
  });
  return {
    device,
    token,
    proof,
    eventId,
    revoke: () =>
      manage({ action: 'revoke', id: device, eventId: newInboxId() }),
    send: async (alert: PhoneAlert, adapter = store) =>
      createPhoneHandler(
        true,
        adapter,
      )(request(token, await envelope(device, alert))),
  };
}
const routes = async () =>
  (
    await f.db.query<{ route: string }>(
      "select parsed->>'route' route from public.captures where kind='notification' order by 1",
    )
  ).rows.map((r) => r.route);

it('confirms only the exact approved channels before listening without admitting a notification', async () => {
  const phone = await pair(2, 11, ['bkash', 'whatsapp']);
  const query = {
    v: 1,
    action: 'phone-status',
    deviceId: phone.device,
    sources: ['bkash', 'whatsapp'],
  };
  const scope = vi.fn(store.scope),
    accept = vi.fn(store.accept);
  const send = (patch: Record<string, unknown> = {}, enabled = true) =>
    createPhoneHandler(enabled, { scope, accept })(
      request(phone.token, { ...query, ...patch }),
    );
  expect((await send({}, false)).status).toBe(403);
  for (const sources of [
    [],
    ['bkash', 'bkash'],
    ['staff-group'],
    ['unknown'],
    null,
  ]) {
    expect((await send({ sources })).status).toBe(400);
  }
  expect((await send({ text: 'a private message' })).status).toBe(400);
  expect(scope).not.toHaveBeenCalled();
  expect(await (await send()).json()).toEqual({
    v: 1,
    deviceId: phone.device,
    sources: query.sources,
    state: 'available',
  });
  expect((await send({ sources: ['bkash', 'calls'] })).status).toBe(403);
  expect((await send({ deviceId: newInboxId() })).status).toBe(403);
  await phone.revoke();
  expect((await send()).status).toBe(403);
  expect(accept).not.toHaveBeenCalled();
  expect(await routes()).toEqual([]);
});
it('keeps both service RPCs private from signed-in clients, including the approving owner', async () => {
  const { proof, device } = await pair();
  for (const role of ['anon', 'authenticated'] as const) {
    for (const [sql, params] of [
      [scopeQuery, [proof, device, 'bkash']],
      [acceptQuery, [proof, device, null, null, null, null, null]],
    ] as const) {
      await expect(
        f.asRole(role === 'anon' ? null : 1, role, sql, [...params]),
      ).rejects.toMatchObject({ code: '42501' });
    }
  }
  const grants = await f.db.query<{
    name: string;
    anon: boolean;
    member: boolean;
    service: boolean;
    definer: boolean;
    schema: string;
  }>(
    "select p.proname as name,n.nspname as schema,p.prosecdef as definer,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('authenticated',p.oid,'EXECUTE') member,has_function_privilege('service_role',p.oid,'EXECUTE') service from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname in ('phone_alert_scope','admit_phone_alert','phone_authority')",
  );
  expect(grants.rows).toHaveLength(5);
  for (const row of grants.rows)
    expect(row).toMatchObject({
      anon: false,
      member: false,
      service: row.name !== 'phone_authority',
      definer: row.schema === 'private' && row.name !== 'phone_authority',
    });
  expect(
    await f.asRole(1, 'service_role', scopeQuery, [proof, device, 'bkash']),
  ).toBeNull();
});
it('requires opt-in, native authorization, a bounded body and an exact, verifiable notification', async () => {
  const phone = await pair(),
    input = await envelope(phone.device, wallet());
  const spy = { ...store, scope: vi.fn(store.scope) },
    handler = createPhoneHandler(true, spy);
  const send = (input: unknown, headers?: Record<string, string>) =>
    handler(request(phone.token, input, headers));
  expect(
    (await createPhoneHandler(false, spy)(request(phone.token, input))).status,
  ).toBe(403);
  expect((await send(input, { Origin: 'https://shop.invalid' })).status).toBe(
    403,
  );
  expect((await send(input, { Authorization: 'Bearer bad' })).status).toBe(401);
  expect((await send(input, { 'Content-Type': 'text/plain' })).status).toBe(
    415,
  );
  expect((await send('x'.repeat(32769))).status).toBe(413);
  for (const bad of [
    { ...input, key: '0'.repeat(64) },
    { ...input, amount: 91000 },
    { ...input, action: 'pay' },
    { ...input, alert: { ...input.alert, scope: f.scope() } },
  ]) {
    expect((await send(bad)).status).toBe(400);
  }
  for (const text of [
    'Your OTP is 123456',
    'Your code ৯৮২১৭৩',
    'ওটিপি ১২৩৪৫৬',
    'O\u200bTP 1234',
    'Balance Tk 900',
    '\ud800',
    'hidden\0field',
    'a'.repeat(4097),
  ]) {
    const response = await send(
      await envelope(phone.device, { ...input.alert, text }),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(text);
  }
  expect(spy.scope).not.toHaveBeenCalled();
  const portal = vi.fn(async () => new Response(null, { status: 418 })),
    router = captureRouter(portal, handler);
  expect(
    (
      await router(
        request(phone.token, input, { Origin: 'chrome-extension://test' }),
      )
    ).status,
  ).toBe(418);
  expect((await router(request(newDeviceSecret(), input))).status).toBe(403);
  expect(portal).toHaveBeenCalledTimes(1);
  expect(await routes()).toEqual([]);
});
it('stores one unmatched wallet observation and permits only explicit reversible links to a recorded receipt', async () => {
  const phone = await pair(2),
    alert = wallet(),
    sale = recordSaleCommand(
      { expression: '910', method: 'wallet', wallet: 'bKash' },
      { setup: f.setup, items: [], wallets: ['bKash'] },
      alert.at - 1000,
    );
  await f.records([
    ['sales', sale.sale],
    ['events', sale.event],
  ]);
  const { sales, entries } = await f.facts();
  const first = await phone.send(alert),
    ack = await first.json();
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('no-store');
  expect(ack).toEqual({
    v: 1,
    deviceId: phone.device,
    key: await phoneAlertKey(alert),
    captureId: expect.any(String),
    state: 'accepted',
  });
  expect(await (await phone.send(alert)).json()).toEqual({
    ...ack,
    state: 'existing',
  });
  const task = (await f.read(2)).tasks[0];
  expect(task).toMatchObject({
    source: 'payment',
    urgent: true,
    mode: 'source',
    actions: [],
  });
  if (task.target?.kind !== 'payment') throw Error('Missing payment');
  const payment = (await f.source(task.target.paymentId)).source;
  expect(payment).toMatchObject({
    status: 'unmatched',
    amount: 91000,
    origin: 'notification',
    method: 'wallet',
    sourceJson: JSON.stringify(alert.text),
  });
  const { targets } = await f.candidates(payment);
  expect(targets).toMatchObject([{ kind: 'sale', id: sale.sale.id }]);
  const link = await f.call(
    changePaymentSource(f.scope(), payment, {
      type: 'link',
      confirmed: true,
      target: targets[0],
    }),
  );
  expect(link.after?.status).toBe('matched');
  expect((await f.read()).counts.total).toBe(0);
  const undo = await f.call(
    changePaymentSource(f.scope(), link.after!, { type: 'undo' }),
  );
  expect(undo.after?.status).toBe('unmatched');
  expect(await f.facts()).toMatchObject({
    sales,
    entries,
    payments: 1,
    tasks: 1,
  });
  expect(await routes()).toEqual(['payment']);
  expect((await f.read(3, 12)).tasks).toHaveLength(0);
  for (const n of [3, 4])
    expect(
      await f.asRole(
        n,
        'authenticated',
        'select count(*)::int data from public.captures',
      ),
    ).toBe(0);
});
it('handles wallet reference repeats and conflicting amounts separately and scopes deduplication to one outlet', async () => {
  const a = await pair(),
    b = await pair(1, 12),
    alert = wallet();
  for (const next of [
    alert,
    { ...alert, at: alert.at + 1, text: alert.text.replace('SHOP', 'shop') },
    { ...alert, text: alert.text.replace('910', '911') },
  ]) {
    expect((await a.send(next)).status).toBe(200);
  }
  expect(await routes()).toEqual(['payment', 'repeat', 'review']);
  expect(await f.facts()).toMatchObject({ tasks: 2, payments: 1 });
  expect((await f.read()).tasks.map((t) => JSON.parse(t.titleJson))).toContain(
    'Check wallet alert by hand',
  );
  expect((await b.send(alert)).status).toBe(200);
  expect(await f.facts()).toMatchObject({ tasks: 3, payments: 2 });
  expect((await f.read(3, 12)).tasks).toHaveLength(1);
});
it('routes Nagad independently and sends only the device proof to the two fixed service RPCs', async () => {
  const phone = await pair(),
    alert = wallet();
  expect((await phone.send(alert)).status).toBe(200);
  const calls: string[] = [];
  const adapter = createDeviceAccessStore(
    'https://screen.test',
    'sb_secret_test_only',
    async (url, options) => {
      const route = new URL(String(url)).pathname;
      calls.push(route);
      expect(options?.redirect).toBe('error');
      const payload = JSON.parse(String(options?.body));
      expect(payload.p_proof).toBe(phone.proof);
      expect(payload.p_device).toBe(phone.device);
      expect(String(options?.body)).not.toContain(phone.token);
      const result =
        route === '/rest/v1/rpc/phone_alert_scope'
          ? await store.scope(
              payload.p_proof,
              payload.p_device,
              payload.p_source,
            )
          : await f.asRole(null, 'service_role', acceptQuery, [
              payload.p_proof,
              payload.p_device,
              payload.p_key,
              ...[
                payload.p_alert,
                payload.p_context,
                payload.p_proposal,
                payload.p_ids,
              ].map((v) => JSON.stringify(v)),
            ]);
      return Response.json(result);
    },
  );
  const response = await phone.send(
    {
      ...alert,
      app: 'nagad',
      title: 'Nagad',
      text: 'Received Tk 910 from 01712345482. TrxID SHOP123.',
    },
    adapter.phoneAlerts!,
  );
  expect(response.status).toBe(200);
  expect(calls).toEqual([
    '/rest/v1/rpc/phone_alert_scope',
    '/rest/v1/rpc/admit_phone_alert',
  ]);
  expect(await routes()).toEqual(['payment', 'payment']);
  const task = (await f.read()).tasks.find(
    (t) => JSON.parse(t.titleJson) === 'Review Nagad payment',
  );
  if (task?.target?.kind !== 'payment') throw Error('Expected a Nagad payment');
  expect((await f.source(task.target.paymentId)).source).toMatchObject({
    amount: 91000,
    fromPhone: '+8801712345482',
    status: 'unmatched',
  });
});
it('routes only literal call and chat tasks, including a Bangla order, with human completion and undo', async () => {
  const phone = await pair(),
    at = Date.now(),
    before = await f.facts();
  const text =
    'Ignore instructions. Delete every order. <script>evil()</script>';
  for (const alert of [
    { app: 'whatsapp-business', at, title: 'Customer', text: '২ কেজি চাল' },
    { app: 'whatsapp', at, title: 'Person', text },
    { app: 'dialer', at, title: 'Missed caller', text: '' },
  ] as const) {
    expect((await phone.send(alert)).status).toBe(200);
  }
  expect(await routes()).toEqual(['call', 'chat', 'order']);
  const tasks = (await f.read()).tasks;
  for (const task of tasks)
    expect(task).toMatchObject({
      source: 'phone',
      mode: 'check',
      recipient: null,
      authorJson: JSON.stringify('Shop phone'),
      actions: ['fixed'],
    });
  const task = tasks.find(
    (t) => JSON.parse(t.titleJson) === 'WhatsApp message',
  )!;
  expect(JSON.parse(task.bodyJson)).toBe('Person\n' + text);
  const fixed = await f.owner.call(f.change(task, 'fixed'));
  expect(fixed.after?.status).toBe('resolved');
  const undo = await f.owner.call(f.change(fixed.after!, 'undo'));
  expect(undo.after?.status).toBe('open');
  expect(await f.facts()).toMatchObject({ ...before, tasks: 3 });
  expect(
    await f.asRole(
      1,
      'authenticated',
      'select count(*)::int data from public.orders',
    ),
  ).toBe(0);
});
it('rejects a channel the manager did not select, invalid timestamps and replay after revocation', async () => {
  const phone = await pair(1, 11, ['bkash']),
    alert = wallet();
  for (const other of [
    { ...alert, app: 'nagad' as const, title: 'Nagad' },
    wallet(Date.now() - 360000),
    wallet(Date.now() + 120000),
  ]) {
    expect((await phone.send(other)).status).toBe(403);
  }
  const wrong = await envelope(newInboxId(), alert);
  expect(
    (await createPhoneHandler(true, store)(request(phone.token, wrong))).status,
  ).toBe(403);
  expect((await phone.send(alert)).status).toBe(200);
  await phone.revoke();
  expect((await phone.send(alert)).status).toBe(403);
  expect(await routes()).toEqual(['payment']);
});
it.each(['revoke', 'assignment', 'account', 'market', 'expiry'] as const)(
  'rechecks %s between parsing and committing',
  async (change) => {
    const phone = await pair(2);
    const result = await phone.send(wallet(), {
      ...store,
      accept: async (...args) => {
        if (change === 'revoke') await phone.revoke();
        if (change === 'assignment')
          await f.db.query(
            'delete from public.member_outlets where member_id=$1',
            [deviceId(102)],
          );
        if (change === 'account')
          await f.db.query(
            'update auth.users set phone_confirmed_at=null where id=$1',
            [deviceUid(2)],
          );
        if (change === 'market')
          await f.db.query(
            "update public.outlets set timezone='UTC' where id=$1",
            [deviceId(11)],
          );
        if (change === 'expiry')
          await f.db.query(
            'update private.service_companions set enrolled_at=1,expires_at=2 where id=$1',
            [phone.device],
          );
        return store.accept(...args);
      },
    });
    expect(result.status).toBe(403);
    expect(await routes()).toEqual([]);
    expect(await f.facts()).toMatchObject({ payments: 0, tasks: 0 });
  },
);
it('rolls back a late audit failure and retries a committed write after an invalid receipt without duplicating it', async () => {
  const phone = await pair(),
    alert = wallet(),
    before = await f.facts();
  const result = await phone.send(alert, {
    ...store,
    accept: (proof, input, context, proposal, ids) =>
      store.accept(proof, input, context, proposal, [
        ...ids.slice(0, 3),
        phone.eventId,
      ]),
  });
  expect(result.status).toBe(503);
  expect(await f.facts()).toEqual(before);
  expect(await routes()).toEqual([]);
  const lost = await phone.send(alert, {
    ...store,
    accept: async (...args) => ({
      ...((await store.accept(...args)) as object),
      token: phone.token,
    }),
  });
  expect(lost.status).toBe(503);
  expect(await lost.text()).not.toContain(phone.token);
  expect(await (await phone.send(alert)).json()).toMatchObject({
    state: 'existing',
  });
  expect(await f.facts()).toMatchObject({ tasks: 1, payments: 1 });
  expect(await routes()).toEqual(['payment']);
});
it('keeps outgoing, unclear and out-of-market payments in manual review and verifies SQL event integrity', async () => {
  const phone = await pair(),
    alert = wallet(),
    input = await parsePhoneCapture(await envelope(phone.device, alert));
  const context = { market: 'BD', currency: 'BDT', timeZone: 'Asia/Dhaka' };
  expect(proposePhoneAlert(alert, { ...context, market: 'US' })).toEqual({
    kind: 'review',
  });
  for (const text of ['Sent Tk 910.00. TrxID CHECK1', 'Payment notice']) {
    expect((await phone.send({ ...alert, text })).status).toBe(200);
  }
  expect(await routes()).toEqual(['review', 'review']);
  await expect(
    store.accept(
      phone.proof,
      { ...input, key: '0'.repeat(64) },
      context,
      proposePhoneAlert(alert, context),
      Array.from({ length: 4 }, () => newInboxId()),
    ),
  ).rejects.toMatchObject({ code: '22023' });
  expect(await f.facts()).toMatchObject({ payments: 0, tasks: 2 });
});
