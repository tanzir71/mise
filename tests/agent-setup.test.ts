import { it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import {
  remoteOperatorFixture,
  request,
  type RemoteFixture,
  actions,
  fingerprint,
} from './remote-operator-fixture';
import { deviceId } from './device-pairing-fixture';
import {
  parseMonitorPage,
  cycleStatus,
  codexSetup,
  type MonitorPage,
} from '../packages/core/agent-setup';
import { monitorOperators } from '../services/mcp/src/monitor';
let f: RemoteFixture, agent: string;
beforeAll(async () => {
  f = await remoteOperatorFixture();
}, 30000);
beforeEach(async () => {
  agent = (await f.reset()).agentId;
});
afterAll(async () => {
  await f?.db.close();
});
const fields = () => ({
  agentId: agent,
  opens: 0,
  closes: 0,
  watch: true,
  wake: true,
});
function raw(
  action = 'read',
  version = 0,
  value: unknown = null,
  account = 1,
  outlet = f.outlet,
) {
  return f.asRole<MonitorPage>(
    account,
    'authenticated',
    'select public.operator_setup($1,$2,$3,$4) data',
    [outlet, action, version, value === null ? null : JSON.stringify(value)],
  );
}
const page = async () =>
  parseMonitorPage(await raw(), {
    businessId: deviceId(1),
    anchorId: f.outlet,
    actorId: deviceId(101),
    actorRole: 'owner',
  });
const scan = () =>
  f.asRole<number>(
    null,
    'service_role',
    'select public.monitor_operators() data',
  );
const wake = (who = agent) =>
  f.asRole<boolean>(
    null,
    'service_role',
    'select public.claim_operator_wake($1,$2) data',
    [f.outlet, who],
  );
async function age(minutes: number) {
  await f.db.query(
    'update private.operator_monitors set since=clock_timestamp()-make_interval(mins=>$1)',
    [minutes],
  );
  await f.db.query(
    'update private.operator_keys set checked_at=clock_timestamp()-make_interval(mins=>$1) where agent_id=$2',
    [minutes, agent],
  );
}
it('limits setup and test control to this outlet and rejects stale revisions and secret-bearing responses', async () => {
  expect((await page()).agents).toMatchObject([
    { id: agent, canTest: true, lastAt: null },
  ]);
  for (const n of [3, 4, 5])
    await expect(raw('read', 0, null, n)).rejects.toThrow();
  for (const change of [
    { opens: 1440 },
    { closes: -2 },
    { watch: 'yes' },
    { agentId: deviceId(106) },
    { url: 'https://example.invalid/other' },
  ]) {
    await expect(raw('save', 0, { ...fields(), ...change })).rejects.toThrow();
  }
  await expect(raw('save', 0, fields(), 1, deviceId(12))).rejects.toThrow();
  const p = await raw('save', 0, fields(), 2);
  expect(p.revision).toBe(1);
  expect(JSON.stringify(p)).not.toContain(fingerprint(f.key));
  await expect(raw('save', 0, fields())).rejects.toThrow();
  await expect(raw('test', 0)).rejects.toThrow();
  const scope = {
    businessId: deviceId(1),
    anchorId: f.outlet,
    actorId: deviceId(102),
    actorRole: 'manager' as const,
  };
  expect(() => parseMonitorPage({ ...p, key: 'private' }, scope)).toThrow();
  expect(() =>
    parseMonitorPage(p, { ...scope, anchorId: deviceId(12) }),
  ).toThrow();
  for (const sql of [
    'select public.monitor_operators() data',
    'select private.check_operator_heartbeats(now()) data',
    'select * from private.operator_monitors',
    'select public.claim_operator_wake(null,null) data',
  ]) {
    await expect(f.asRole(1, 'authenticated', sql)).rejects.toThrow();
  }
});
it('requires a fresh ping and list on the same active shift and records pass or timeout without handling any tasks', async () => {
  await f.call('start_shift', request());
  await f.call('ping');
  await f.call('next_tasks');
  await raw('save', 0, fields());
  await raw('test', 1);
  expect(cycleStatus(await page())).toBe('waiting');
  const second = await f.issue(1, actions, 'a'.repeat(43));
  expect(second.agentId).not.toBe(agent);
  const other = fingerprint('a'.repeat(43));
  await f.execute(other, 'start_shift', request());
  await f.execute(other, 'next_tasks');
  await f.execute(other, 'ping');
  expect((await page()).pingAt).toBeNull();
  await f.call('ping');
  await f.call('end_shift', request());
  await f.call('start_shift', request());
  await f.call('next_tasks');
  expect((await page()).pingAt).toBeNull();
  await f.call('ping');
  const p = await page();
  expect(cycleStatus(p)).toBe('passed');
  expect(p.chats).toBe(1);
  expect((await f.read()).tasks).toHaveLength(0);
  await raw('test', 2);
  await f.db.exec(
    "update private.operator_monitors set tested=now()-interval '6 minutes'",
  );
  await f.call('ping');
  await f.call('next_tasks');
  expect(cycleStatus(await page())).toBe('failed');
  await f.revoke(agent);
  expect(cycleStatus(await page())).toBe('unavailable');
  await expect(raw('test', 3)).rejects.toThrow();
});
it('records successful tool calls, ignores key checks and failures, and raises one urgent manager task per 15-minute gap', async () => {
  await f.call('start_shift', request());
  await raw('save', 0, fields());
  await age(14);
  expect(await scan()).toBe(0);
  await age(15);
  const old = (await page()).agents[0].lastAt;
  await f.call('check');
  await expect(f.call('read_chat', { chatId: f.other })).rejects.toThrow();
  expect((await page()).agents[0].lastAt).toBe(old);
  expect(await scan()).toBe(1);
  expect(await scan()).toBe(0);
  const tasks = (await f.read(2)).tasks;
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ urgent: true, mode: 'check' });
  expect(JSON.stringify(tasks[0])).toContain('Agent missed a check-in');
  expect(await wake(deviceId(106))).toBe(false);
  expect(await wake()).toBe(true);
  expect(await wake()).toBe(false);
  await f.call('read_chat', { chatId: f.chat });
  expect((await page()).agents[0].lastAt).toBeGreaterThan(old!);
  expect(await scan()).toBe(0);
  await f.db.exec(
    "update private.operator_monitors set alerted=clock_timestamp()-interval '21 minutes'",
  );
  await age(16);
  expect(await scan()).toBe(1);
  expect((await f.read()).tasks).toHaveLength(2);
  expect(await wake()).toBe(true);
});
it('observes local opening, overnight closing, pause, opt-outs, key expiry and revocation', async () => {
  const sql =
    "select private.operator_open_since($1,'Asia/Dhaka',$2,$3) as opened";
  const open = async (at: string, a: number, b: number) =>
    (await f.db.query<{ opened: Date | null }>(sql, [at, a, b])).rows[0].opened;
  expect(await open('2026-12-15T02:59Z', 540, 1080)).toBeNull();
  expect((await open('2026-12-15T03:00Z', 540, 1080))?.toISOString()).toBe(
    '2026-12-15T03:00:00.000Z',
  );
  expect((await open('2026-12-15T19:00Z', 1200, 120))?.toISOString()).toBe(
    '2026-12-15T14:00:00.000Z',
  );
  expect(await open('2026-12-15T20:00Z', 1200, 120)).toBeNull();
  await raw('save', 0, { ...fields(), watch: false });
  await age(16);
  expect(await scan()).toBe(0);
  await raw('save', 1, { ...fields(), wake: false });
  await age(16);
  await f.db.exec(
    `update private.operator_rules set settings=settings||'{"paused":true}'::jsonb`,
  );
  expect(await scan()).toBe(0);
  await expect(raw('test', 2)).rejects.toThrow();
  await f.db.exec(
    `update private.operator_rules set settings=settings||'{"paused":false}'::jsonb`,
  );
  expect(await scan()).toBe(0);
  await age(16);
  expect(await scan()).toBe(1);
  expect(await wake()).toBe(false);
  await f.db.exec(
    "update private.operator_keys set expires_at=now()-interval '1 minute'",
  );
  expect((await page()).agents).toHaveLength(0);
  expect(await scan()).toBe(0);
  await f.db.exec(
    "update private.operator_keys set expires_at=now()+interval '1 hour'",
  );
  await f.revoke(agent);
  expect((await page()).agents).toHaveLength(0);
  expect(await scan()).toBe(0);
});
it('sends only an opaque wake-up to the private installation URL after a claim and never follows redirects', async () => {
  const env = {
    MISE_OPERATOR_MONITOR_ENABLED: 'true',
    SUPABASE_URL: 'https://db.example.invalid',
    MISE_SERVICE_API_KEY: ['sb', 'secret', 'synthetic'].join('_'),
    MISE_OPERATOR_WAKE_TARGETS: JSON.stringify([
      {
        url: 'https://wake.example.invalid/run',
        agentId: agent,
        outletId: f.outlet,
      },
    ]),
  };
  const seen: Request[] = [];
  const send: typeof fetch = async (url, init) => {
    const req = new Request(url, init);
    seen.push(req);
    expect(req.redirect).toBe('error');
    if (new URL(req.url).hostname === 'db.example.invalid') {
      expect(req.headers.get('apikey')).toBe(env.MISE_SERVICE_API_KEY);
      if (req.url.endsWith('monitor_operators'))
        return Response.json(await scan());
      expect(await req.json()).toEqual({ p_outlet: f.outlet, p_agent: agent });
      return Response.json(await wake());
    }
    return new Response(null, {
      status: 302,
      headers: { Location: 'https://elsewhere.invalid/' },
    });
  };
  await expect(monitorOperators({}, send)).rejects.toThrow();
  expect(seen).toHaveLength(0);
  await raw('save', 0, fields());
  await age(16);
  expect(await monitorOperators(env, send)).toEqual({
    alerts: 1,
    sent: 0,
    failed: 1,
  });
  expect(seen).toHaveLength(3);
  expect(seen[2].url).toBe('https://wake.example.invalid/run');
  expect([...seen[2].headers.keys()]).toEqual(['content-type']);
  expect(await seen[2].json()).toEqual({ event: 'urgent' });
  expect(await monitorOperators(env, send)).toEqual({
    alerts: 0,
    sent: 0,
    failed: 0,
  });
  expect(seen).toHaveLength(5);
  await expect(
    monitorOperators(
      {
        ...env,
        MISE_OPERATOR_WAKE_TARGETS: env.MISE_OPERATOR_WAKE_TARGETS.replace(
          'https:',
          'http:',
        ),
      },
      send,
    ),
  ).rejects.toThrow();
  expect(seen).toHaveLength(6);
});
it('copies two Codex setup commands only for clean installation addresses', () => {
  expect(codexSetup('https://shop.example.invalid/mcp')).toBe(
    'codex mcp add mise --url https://shop.example.invalid/mcp\ncodex mcp login mise',
  );
  for (const path of [
    'http://shop.invalid/mcp',
    'https://user:pass@shop.invalid/mcp',
    'https://shop.invalid/mcp?key=x',
    'https://shop.invalid/mcp&exit',
    'https://shop.invalid/mcp\nexit',
    'https://shop.invalid/mcp#token',
    'https://$(echo).invalid/mcp',
    '',
  ])
    expect(codexSetup(path)).toBeNull();
});
