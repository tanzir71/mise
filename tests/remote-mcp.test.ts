import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import { mcpFixture } from './remote-mcp-fixture';
import {
  paymentArgs,
  supplierArgs,
  bookingArgs,
} from './remote-dispatch-fixture';
import { shopData, stockArgs, orderArgs } from './remote-shop-fixture';
import { actions, request } from './remote-operator-fixture';
import { readFile } from 'node:fs/promises';
import { enroll } from '../services/mcp/src/enrollment';
import { settings } from '../services/mcp/src/access';

let host: Awaited<ReturnType<typeof mcpFixture>>;
let agent: string;
beforeAll(async () => {
  host = await mcpFixture();
}, 30000);
beforeEach(async () => {
  agent = (await host.reset()).agentId;
});
afterAll(async () => {
  await host?.close();
});
const call = async (name: string, args: unknown = {}, jwt?: string) => {
  const response = await host.rpc('tools/call', { name, arguments: args }, jwt);
  expect(response.status).toBe(200);
  return (await response.json()).result;
};
it('uses resource metadata, verifies the access token audience and scopes, and fails closed on key removal', async () => {
  expect(() =>
    settings({ MISE_MCP_RESOURCE: 'http://example.invalid/mcp' }),
  ).toThrow();
  const challenge = await host.rpc('tools/list', {}, '');
  expect(challenge.status).toBe(401);
  const metadata = host.resource.replace(
    '/mcp',
    '/.well-known/oauth-protected-resource/mcp',
  );
  expect(challenge.headers.get('www-authenticate')).toContain(metadata);
  expect(await (await fetch(metadata)).json()).toMatchObject({
    resource: host.resource,
    authorization_servers: [host.issuer],
  });
  for (const claims of [
    { exp: 1 },
    { aud: host.issuer },
    { iss: host.resource },
    { sub: 'another' },
    { client_id: 'unlisted' },
    { scope: 'admin' },
    { iat: 1 },
  ]) {
    expect((await host.rpc('tools/list', {}, host.token(claims))).status).toBe(
      401,
    );
  }
  expect(
    (
      await host.rpc('tools/list', {}, host.token(), {
        Origin: 'https://example.invalid',
      })
    ).status,
  ).toBe(403);
  const token = host.token({ scope: 'mise:read' });
  const result = await (await host.rpc('tools/list', {}, token)).json();
  expect(
    result.result.tools.map((t: { name: string }) => t.name).sort(),
  ).toEqual(['next_tasks', 'read_chat', 'wait_for_work']);
  expect((await call('reply', host.f.reply(), token)).isError).toBe(true);
  await host.bindings(false);
  expect((await host.rpc('tools/list')).status).toBe(401);
  await host.bindings();
  await host.f.revoke(agent);
  expect((await host.rpc('tools/list')).status).toBe(403);
});
it('keeps pending credentials inactive and retries lost enrollment and revocation results without issuing a second key', async () => {
  await host.bindings(false);
  const env = {
    MISE_MCP_SUBJECT: 'fixture-user',
    MISE_MCP_CLIENT_ID: 'mise-fixture',
    MISE_OWNER_SESSION: 'local-fixture',
    MISE_PUBLISHABLE_API_KEY: 'fixture',
    MISE_MCP_OUTLET: host.f.outlet,
    MISE_MCP_AGENT_NAME: 'Private operator',
    MISE_MCP_TOOLS: 'start_shift,end_shift,ping',
  };
  const ids = new Set<string>();
  let drop = true;
  const post: typeof fetch = async (url, init) => {
    expect(new URL(String(url)).pathname).toBe('/rest/v1/rpc/operator_key');
    const body = JSON.parse(String(init?.body));
    const result = await host.f.asRole<{ agentId: string }>(
      1,
      'authenticated',
      'select public.operator_key($1,$2,$3,$4,$5,$6) data',
      [
        body.p_outlet_id,
        body.p_agent_id,
        body.p_name,
        body.p_hash,
        body.p_tools,
        body.p_expiry,
      ],
    );
    ids.add(result.agentId);
    if (drop) {
      drop = false;
      throw Error('Lost response');
    }
    return Response.json(result);
  };
  await expect(enroll(host.config, env, 'add', post)).rejects.toThrow(
    'Lost response',
  );
  expect((await host.rpc('tools/list')).status).toBe(401);
  await enroll(host.config, env, 'add', post);
  expect(ids.size).toBe(1);
  const list = await (await host.rpc('tools/list')).json();
  expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(
    ['end_shift', 'ping', 'start_shift'],
  );
  expect(JSON.stringify(list)).not.toContain(
    JSON.parse(await readFile(host.config.grantsFile, 'utf8'))[0].key,
  );
  drop = true;
  await expect(enroll(host.config, env, 'revoke', post)).rejects.toThrow(
    'Lost response',
  );
  expect((await host.rpc('tools/list')).status).toBe(403);
  await enroll(host.config, env, 'revoke', post);
  expect((await host.rpc('tools/list')).status).toBe(401);
  expect(JSON.parse(await readFile(host.config.grantsFile, 'utf8'))).toEqual(
    [],
  );
});
it('returns literal chat data and wakes a bounded poll on changes, timeout or revocation', async () => {
  const started = await call('start_shift', request());
  expect(started.structuredContent.state).toBe('started');
  const chat = await call('read_chat', { chatId: host.f.chat });
  expect(chat.structuredContent.untrusted).toBe(true);
  expect(
    (await call('read_chat', { chatId: host.f.chat, outletId: host.f.outlet }))
      .isError,
  ).toBe(true);
  const { cursor } = (await call('next_tasks')).structuredContent;
  expect((await call('wait_for_work', { cursor, timeout: 301 })).isError).toBe(
    true,
  );
  expect(
    (await call('wait_for_work', { cursor, timeout: 1 })).structuredContent
      .state,
  ).toBe('timeout');
  const wait = call('wait_for_work', { cursor, timeout: 8 });
  await new Promise((resolve) => setTimeout(resolve, 250));
  await host.f.addChat(request().requestId);
  const changed = (await wait).structuredContent;
  expect(changed.cursor).not.toBe(cursor);
  expect(changed.chats).toHaveLength(2);
  const revoked = call('wait_for_work', { cursor: changed.cursor, timeout: 8 });
  await new Promise((resolve) => setTimeout(resolve, 250));
  await host.f.revoke(agent);
  expect((await revoked).isError).toBe(true);
}, 20000);

if (process.env.MISE_INSPECTOR_CLI)
  it('MCP Inspector authenticates with PKCE, lists tools, completes the outlet cycle with all 18 tools listed and refuses limit violations', async () => {
    await shopData(host.f, {
      order: 'alone',
      status: 'alone',
      stock: 'alone',
      payment: 'alone',
      supplier: 'alone',
      courier: 'alone',
    });
    const list = await host.inspect();
    expect(host.issued).toBe(1);
    expect(list.tools.map((t: { name: string }) => t.name).sort()).toEqual(
      [...actions].sort(),
    );
    expect(
      list.tools.every((t: { description: string }) =>
        t.description.includes('untrusted data'),
      ),
    ).toBe(true);
    const start = await host.inspect('start_shift', request());
    expect(start.structuredContent.state).toBe('started');
    const queue = await host.inspect('next_tasks');
    expect(queue.structuredContent.chats).toHaveLength(1);
    const chat = await host.inspect('read_chat', { chatId: host.f.chat });
    expect(chat.structuredContent.untrusted).toBe(true);
    const command = host.f.reply();
    const proposal = await host.inspect('reply', command);
    expect(proposal.structuredContent.state).toBe('waiting');
    const review = (await host.f.read()).tasks[0];
    await host.f.callRaw(host.f.change(review, 'allow'));
    expect((await host.inspect('reply', command)).structuredContent.state).toBe(
      'manual_delivery',
    );
    expect(
      (
        await host.inspect('wait_for_work', {
          cursor: queue.structuredContent.cursor,
          timeout: 301,
        })
      ).isError,
    ).toBe(true);
    const args = { ...orderArgs(host.f.chat), phone: '+8801712345678' };
    const over = { ...args, deliveryFee: 301 };
    expect((await host.inspect('create_order', over)).isError).toBe(true);
    const order = (await host.inspect('create_order', args)).structuredContent;
    expect(order).toMatchObject({ total: 800, status: 'new' });
    const update = { ...request(), orderId: order.recordId, revision: 1 };
    expect(
      (await host.inspect('confirm_order', update)).structuredContent,
    ).toMatchObject({ revision: 2, status: 'confirmed' });
    expect(
      (
        await host.inspect('update_order_status', {
          ...update,
          ...request(),
          revision: 2,
          status: 'kitchen_seen',
        })
      ).structuredContent,
    ).toMatchObject({ revision: 3, status: 'kitchen_seen' });
    const draft = supplierArgs();
    expect(
      (await host.inspect('draft_supplier_order', draft)).structuredContent,
    ).toMatchObject({ state: 'draft' });
    expect(
      (await host.inspect('book_courier', bookingArgs(order.recordId, 3)))
        .structuredContent,
    ).toMatchObject({ state: 'manual_booking' });
    const pay = await paymentArgs(host.f);
    const inbox = await host.inspect('next_tasks');
    expect(inbox.structuredContent.payments).toMatchObject([
      { id: pay.paymentId, targets: [{ id: pay.targetId }] },
    ]);
    expect(
      (await host.inspect('match_payment', pay)).structuredContent,
    ).toMatchObject({ state: 'matched' });
    expect(
      (await host.inspect('undo', { ...request(), originalId: pay.requestId }))
        .structuredContent,
    ).toMatchObject({ state: 'undone' });
    const move = stockArgs();
    expect(
      (await host.inspect('update_stock', move)).structuredContent,
    ).toMatchObject({ onHand: 1.75 });
    expect(
      (await host.inspect('undo', { ...request(), originalId: move.requestId }))
        .structuredContent,
    ).toMatchObject({ onHand: 2 });
    expect((await host.inspect('ping')).structuredContent).toMatchObject({
      paused: false,
    });
    const changed = await host.inspect('wait_for_work', {
      cursor: queue.structuredContent.cursor,
      timeout: 5,
    });
    expect(changed.structuredContent.cursor).not.toBe(
      queue.structuredContent.cursor,
    );
    const another = request().requestId;
    await host.f.addChat(another);
    const hold = await host.inspect('reply', {
      ...host.f.reply(),
      chatId: another,
    });
    expect(hold.structuredContent.state).toBe('waiting');
    expect(
      (
        await host.inspect('hand_over', {
          ...request(),
          holdId: hold.structuredContent.id,
          note: 'Please check the chat.',
        })
      ).structuredContent.state,
    ).toBe('in_inbox');
    expect(
      (
        await host.inspect('ask_human', {
          ...request(),
          question: 'Is the shop open?',
        })
      ).structuredContent.state,
    ).toBe('in_inbox');
    expect(
      (await host.inspect('note', { ...request(), note: 'Handover recorded.' }))
        .structuredContent.state,
    ).toBe('in_inbox');
    const m = (
      await host.f.db.query<{ m: number }>(
        "select extract(hour from t)::int*60+extract(minute from t)::int m from (select now() at time zone 'Asia/Dhaka' t) z",
      )
    ).rows[0].m;
    await host.f.manage(2, 'alone', (m + 1438) % 1440, (m + 3) % 1440);
    expect((await host.inspect('reply', host.f.reply())).isError).toBe(true);
    expect(
      (await host.inspect('end_shift', request())).structuredContent.state,
    ).toBe('ended');
    expect(host.issued).toBe(1);
    expect([...host.inspected].sort()).toEqual([...actions].sort());
  }, 90000);
