import { beforeAll, afterAll, beforeEach, expect, it } from 'vitest';
import { mcpFixture } from './remote-mcp-fixture';
import { request } from './remote-operator-fixture';
import { commandClient } from '../services/mcp/src/tools';
let host: Awaited<ReturnType<typeof mcpFixture>>;
beforeAll(async () => {
  host = await mcpFixture();
}, 30000);
beforeEach(async () => {
  await host.reset();
});
afterAll(async () => {
  await host?.close();
});
const send = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(new URL('/agent/commands', host.resource), {
    method: 'POST',
    headers: {
      Origin: new URL(host.resource).origin,
      'Content-Type': 'application/json',
      'X-Mise-Console': '1',
      Authorization: 'Bearer ' + host.token(),
      ...headers,
    },
    body: JSON.stringify(body),
  });
it('holds the exact reply for human approval and rejects changed arguments and cross-shift retries',async()=>{
  const view=async()=> (await send({op:'view',args:{}})).json();
  const {agentId,shiftId}=(await view()).status;
  expect((await send({op:'start_shift',args:request(),agentId,shiftId})).ok).toBe(true);
  const session={agentId,shiftId:(await view()).status.shiftId};
  const args=host.f.reply();
  const reply=await send({...session,op:'reply',args});
  expect(await reply.json()).toMatchObject({state:'waiting',id:args.requestId});
  const resume={...session,op:'resume',args:{requestId:args.requestId}};
  expect((await send(resume)).ok).toBe(false);
  const task=(await host.f.read()).tasks[0];
  await host.f.callRaw(host.f.change(task,'allow'));
  expect((await send({...resume,args:{...resume.args,message:'different'}})).ok).toBe(false);
  expect((await send({...resume,shiftId:null})).ok).toBe(false);
  const result=await send(resume);
  expect(await result.json()).toMatchObject({requestId:args.requestId,state:'manual_delivery'});
  expect((await send({...session,op:'reply',args})).ok).toBe(true);
  expect((await host.f.read()).tasks).toHaveLength(1);
});
it('rejects unrelated receipts, oversized replies without a length header and aborted commands',async()=>{
  const access: Parameters<ReturnType<typeof commandClient>>[0]={scopes:['mise:shift'],current:async()=>{},key:'fixture',expires:Date.now()+60000};
  const controller=new AbortController();
  const args=request();
  let sends=0;
  const run=commandClient(host.config,async()=>{
    sends++;
    return sends===1?Response.json({...request(),state:'started'}):
      Response.json({...args,state:'started',extra:'x'.repeat(524288)});
  });
  const act=()=>run(access,'start_shift',args,controller.signal);
  await expect(act()).rejects.toThrow(/original action/);
  await expect(act()).rejects.toThrow(/large/);
  controller.abort();
  await expect(act()).rejects.toThrow();
  expect(sends).toBe(2);
});
it('rejects cross-origin commands, missing identity, ungranted operations and a stale shift', async () => {
  const read = { op: 'view', args: {} };
  const rejected: Record<string, string>[] = [
    { Origin: 'https://example.invalid' },
    { Authorization: 'Bearer invalid' },
    { 'X-Mise-Console': '0' },
  ];
  for (const headers of rejected)
    expect((await send(read, headers)).ok).toBe(false);
  const first = await send(read);
  expect(first.headers.get('cache-control')).toBe('no-store');
  const state = await first.json();
  const { agentId, shiftId } = state.status;
  const start = { op: 'start_shift', args: request(), agentId, shiftId };
  expect((await send(start)).ok).toBe(true);
  expect((await send(start)).ok).toBe(false);
  const next = await (await send(read)).json();
  expect(next.queue.chats).toHaveLength(1);
  expect(JSON.stringify(next)).not.toContain(host.f.key);
  const limited = await (
    await send(read, {
      Authorization: 'Bearer ' + host.token({ scope: 'mise:shift mise:read' }),
    })
  ).json();
  expect(limited.queue.console.orderPhone).toBeNull();
  expect(limited.queue.console.kitchen).toEqual([]);
  expect(limited.allowed).not.toContain('note');
  const context = { agentId, shiftId: next.status.shiftId };
  const done = {
    ...context,
    op: 'note',
    args: {
      ...request(),
      completion: { id: host.f.chat, subject: 'chat', revision: 1 },
    },
  };
  expect(
    (
      await send(done, {
        Authorization:
          'Bearer ' + host.token({ scope: 'mise:shift mise:read' }),
      })
    ).ok,
  ).toBe(false);
  expect((await send(done)).ok).toBe(true);
  expect(
    (await send({ ...context, op: 'update_stock', args: request() })).ok,
  ).toBe(false);
  await host.f.revoke(agentId);
  expect((await send(read)).ok).toBe(false);
});
