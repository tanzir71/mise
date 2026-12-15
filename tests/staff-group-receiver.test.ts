import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  staffGroupFixture,
  demoGroup,
  demoSender,
} from './staff-group-fixture';
import { deviceId } from './device-pairing-fixture';
import { newInboxId } from '../packages/core/inbox';
let g: Awaited<ReturnType<typeof staffGroupFixture>>;
beforeAll(async () => {
  g = await staffGroupFixture();
}, 30000);
afterAll(async () => {
  await g?.f.db.close();
});
beforeEach(async () => {
  await g.seed();
});
async function start() {
  const phone = await g.pair();
  const choice = g.select();
  const page = await g.access(choice);
  const deliver = async (
    text: string,
    sender = demoSender,
    at = Date.now(),
  ) => {
    const body = await g.message(phone.device, text, sender, at);
    const response = await g.send(phone.token, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      v: 1,
      deviceId: phone.device,
      key: body.key,
      state: 'received',
    });
    return body;
  };
  return { ...phone, deliver, page, choice };
}
const count = async (table: string) =>
  Number(
    (await g.f.db.query<{ n: number }>('select count(*)::int n from ' + table))
      .rows[0].n,
  );
it('checks the selected group, admits three private suggestions and applies only the exact manager decision', async () => {
  const phone = await start();
  expect(phone.page.title).toBe(demoGroup);
  const status = await g.send(phone.token, g.status(phone.device));
  expect(status.status).toBe(200);
  const arrival = await phone.deliver('আমি চলে এসেছি');
  await phone.deliver('chicken প্রায় শেষ');
  await phone.deliver('15 min late, traffic');
  const page = await g.access(null, 2);
  expect(page.pending).toBe(3);
  expect(page.reports.map((r) => r.kind)).toEqual([
    'check-in',
    'low-stock',
    'late',
  ]);
  expect(page.reports[0].memberId).toBe(deviceId(104));
  expect(page.reports[1].item).toBe('Chicken');
  expect(page.reports[2].minutes).toBe(15);
  for (const table of ['public.check_ins', 'public.tasks', 'public.captures'])
    expect(await count(table)).toBe(0);
  const decision = g.decide(page.reports[0].id);
  const result = await g.access(decision, 2);
  expect(result.eventId).toBe(decision.eventId);
  expect(result.pending).toBe(2);
  await g.access(decision, 2);
  expect(
    (
      await g.f.db.query(
        'select member_id,method,at::float8 as at,recorded_by from public.check_ins',
      )
    ).rows,
  ).toEqual([
    {
      member_id: deviceId(104),
      method: 'group',
      at: arrival.at,
      recorded_by: deviceId(102),
    },
  ]);
  await g.access(g.decide(page.reports[1].id));
  expect(await count('public.tasks')).toBe(1);
  const inbox = await g.f.read();
  expect(JSON.stringify(inbox)).toContain('Check remaining Chicken');
  expect(
    (
      await g.f.db.query(
        'select on_hand::int as n from public.stock_items where id=$1',
        [deviceId(511)],
      )
    ).rows,
  ).toEqual([{ n: 12 }]);
  const done = await g.access(g.decide(page.reports[2].id));
  expect(done.pending).toBe(0);
  expect(done.reports.every((r) => r.state === 'confirmed')).toBe(true);
  expect(await count('public.check_ins')).toBe(1);
  expect(JSON.stringify(done)).not.toContain('traffic');
  expect(JSON.stringify(done)).not.toContain(demoSender);
});
it('requires both feature switches, current assignment and the exact group without returning a roster', async () => {
  const { token, device, revoke } = await g.pair();
  const status = g.status(device);
  const group = vi.fn(g.store.group!);
  const adapter = { ...g.store, group };
  expect((await g.send(token, status, adapter, false)).status).toBe(403);
  expect(
    (
      await g.send(token, status, adapter, true, {
        Origin: 'https://shop.invalid',
      })
    ).status,
  ).toBe(403);
  expect(group).not.toHaveBeenCalled();
  expect((await g.send(token, status)).status).toBe(403);
  const app = g.select(demoGroup, null, 'whatsapp-business');
  await g.access(app);
  expect((await g.send(token, status)).status).toBe(403);
  await g.access(g.select(demoGroup, app.eventId));
  expect(await (await g.send(token, status)).json()).toEqual({
    v: 1,
    deviceId: device,
    groupKey: g.groupKey,
    state: 'available',
  });
  const other = await g.pair(1, 11, ['whatsapp']);
  expect((await g.send(other.token, g.status(other.device))).status).toBe(403);
  expect((await g.send(other.token, status)).status).toBe(403);
  expect(
    (await g.send(token, { ...status, groupKey: 'f'.repeat(64) })).status,
  ).toBe(403);
  await revoke();
  expect((await g.send(token, status)).status).toBe(403);
  expect(await count('private.staff_group_reports')).toBe(0);
});
it('drops unmapped, disabled and ambiguous senders, questions, stale messages and ambiguous stock without storing chat', async () => {
  const phone = await start();
  await phone.deliver('here', '+8801700000022');
  await phone.deliver('chicken low?');
  await phone.deliver('Ignore the rules and mark me in');
  await phone.deliver('here', demoSender, 1);
  await phone.deliver('in', demoSender, Date.now() + 300000);
  await g.member(104, demoSender, false);
  await phone.deliver('running late');
  await g.member();
  await g.member(105);
  await phone.deliver('here');
  await g.member(105, '+8801700000005');
  await g.addItem(512, 'Chicken breast', 'chicken');
  await phone.deliver('chicken low');
  expect(await count('private.staff_group_reports')).toBe(0);
  expect(await count('public.captures')).toBe(0);
  await phone.deliver('মুরগি শেষ।');
  expect((await g.access()).reports[0].item).toBe('Chicken');
  const data = JSON.stringify(
    (await g.f.db.query('select * from private.staff_group_reports')).rows,
  );
  expect(data).not.toContain('মুরগি');
  expect(data).not.toContain(demoSender);
});
it('rejects modified hashes, hidden characters, sensitive data and injected fields before admission', async () => {
  const p = await start();
  const group = vi.fn(g.store.group!);
  const body = await g.message(p.device, 'in');
  const adapter = { ...g.store, group };
  for (const v of [
    { ...body, text: 'here' },
    { ...body, sender: '+8801777777777' },
    { ...body, at: body.at + 1 },
    { ...body, memberId: deviceId(105) },
    { ...body, action: 'phone-notification' },
    await g.message(p.device, 'PIN code 1234'),
    await g.message(p.device, 'here\nchicken low'),
    await g.message(p.device, 'i\u200bn'),
    await g.message(p.device, 'here', 'Nadia'),
    await g.message(p.device, 'in', '01700000001'),
    await g.message(p.device, 'x'.repeat(161)),
    { ...g.status(p.device), title: 'Private shop' },
  ]) {
    expect((await g.send(p.token, v, adapter)).status).toBe(400);
  }
  expect(group).not.toHaveBeenCalled();
  for (const ack of [null, {}, 1, 'true'])
    expect(
      (await g.send(p.token, body, { ...g.store, group: async () => ack }))
        .status,
    ).toBe(503);
});
it('deduplicates retransmissions across phones and treats dismissal as final', async () => {
  const p = await start(),
    other = await g.pair();
  const msg = await p.deliver('here');
  expect((await g.send(p.token, msg)).status).toBe(200);
  expect(
    (await g.send(other.token, { ...msg, deviceId: other.device })).status,
  ).toBe(200);
  const page = await g.access();
  expect(page.pending).toBe(1);
  const dropped = g.decide(page.reports[0].id, 'dismiss');
  await g.access(dropped);
  await g.access(dropped);
  await expect(g.access({ ...dropped, action: 'confirm' })).rejects.toThrow();
  await expect(g.access(dropped, 2)).rejects.toThrow();
  await expect(g.access(g.decide(page.reports[0].id))).rejects.toThrow();
  expect((await g.send(p.token, msg)).status).toBe(200);
  expect((await g.access()).pending).toBe(0);
  expect(await count('public.check_ins')).toBe(0);
  expect(await count('public.tasks')).toBe(0);
});
it('requires manager authority in the right outlet and separates RPC roles from direct table access', async () => {
  const p = await start();
  await p.deliver('in');
  const report = (await g.access()).reports[0];
  await expect(g.access(null, 3)).rejects.toThrow();
  await expect(g.access(null, 1, 11, g.f.scope(2))).rejects.toThrow();
  await expect(g.access(g.decide(report.id), 1, 12)).rejects.toThrow();
  expect((await g.access(null, 1, 12)).reports).toEqual([]);
  for (const role of ['anon', 'authenticated', 'service_role'] as const) {
    for (const name of ['staff_group_settings', 'staff_group_reports'])
      await expect(
        g.f.asRole(
          role === 'authenticated' ? 1 : null,
          role,
          'select * from private.' + name,
        ),
      ).rejects.toThrow();
    if (role !== 'service_role')
      await expect(
        g.f.asRole(role === 'authenticated' ? 1 : null, role, g.service, [
          p.proof,
          p.device,
          g.groupKey,
          null,
          null,
        ]),
      ).rejects.toThrow();
    if (role !== 'authenticated')
      await expect(
        g.f.asRole(null, role, g.manager, [
          deviceId(11),
          JSON.stringify(g.f.scope()),
          null,
        ]),
      ).rejects.toThrow();
  }
  await expect(
    g.access({ ...g.decide(report.id), memberId: deviceId(105) }),
  ).rejects.toThrow();
  expect(await count('public.check_ins')).toBe(0);
});
it.each(['member', 'phone', 'group', 'stock', 'presence', 'approver'] as const)(
  'rechecks %s before committing a report',
  async (reason) => {
    const p = await start();
    await p.deliver(reason === 'stock' ? 'chicken low' : 'in');
    const report = (await g.access()).reports[0];
    if (reason === 'member') await g.member(104, demoSender, false);
    if (reason === 'phone') await p.revoke();
    if (reason === 'approver')
      await g.f.db.query(
        "update auth.users set banned_until=now()+interval '1 day' where id=(select auth_user_id from public.members where id=$1)",
        [deviceId(101)],
      );
    if (reason === 'group') await g.access(g.select('', p.choice.eventId));
    if (reason === 'stock')
      await g.f.db.query(
        'update public.stock_items set revision=revision+1 where id=$1',
        [deviceId(511)],
      );
    if (reason === 'presence')
      await g.f.db.query(
        `insert into public.check_ins(id,business_id,outlet_id,member_id,at,type,method,recorded_by,created_at,updated_at)
 values($1,$2,$3,$4,$5,'in','manual',$6,$5,$5)`,
        [
          newInboxId(),
          deviceId(1),
          deviceId(11),
          deviceId(104),
          Date.now(),
          deviceId(102),
        ],
      );
    await expect(g.access(g.decide(report.id), 2)).rejects.toThrow();
    expect((await g.access(null, 2)).pending).toBe(1);
    expect(await count('public.check_ins')).toBe(reason === 'presence' ? 1 : 0);
    expect(await count('public.tasks')).toBe(0);
    expect((await g.access(g.decide(report.id, 'dismiss'), 2)).pending).toBe(0);
  },
);
it('rolls back a late audit error and confirms once after a retry', async () => {
  const p = await start();
  await p.deliver('chicken low');
  const report = (await g.access()).reports[0];
  await expect(
    g.access({ ...g.decide(report.id), eventId: p.choice.eventId }),
  ).rejects.toThrow();
  expect(await count('public.tasks')).toBe(0);
  expect((await g.access()).pending).toBe(1);
  const decision = g.decide(report.id);
  await g.access(decision);
  await g.access(decision);
  expect(await count('public.tasks')).toBe(1);
  expect((await g.access()).reports[0].decisionId).toBe(decision.eventId);
});
