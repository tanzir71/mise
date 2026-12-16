import { z } from 'zod';

type Env = Record<string, string | undefined>;
const id = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const targets = z
  .array(
    z.strictObject({
      outletId: id,
      agentId: id,
      url: z
        .string()
        .max(4096)
        .url()
        .refine((s) => {
          const u = new URL(s);
          return (
            u.protocol === 'https:' && !u.hash && !u.username && !u.password
          );
        }),
    }),
  )
  .max(100);

// Separate scheduled process, never loaded by the connector or browser.
// Credentials are used only on the installation's database connection.
export async function monitorOperators(env: Env, send: typeof fetch = fetch) {
  const key = env.MISE_SERVICE_API_KEY;
  if (
    env.MISE_OPERATOR_MONITOR_ENABLED !== 'true' ||
    !key ||
    !/^sb_secret_[A-Za-z0-9_-]+$/.test(key)
  )
    throw Error('Monitor disabled or incomplete.');
  const host = new URL(env.SUPABASE_URL ?? '');
  if (host.protocol !== 'https:' || host.href !== host.origin + '/')
    throw Error('Check monitor settings.');
  async function rpc(name: string, body: Record<string, string>) {
    const response = await send(new URL('/rest/v1/rpc/' + name, host), {
      method: 'POST',
      headers: { apikey: key!, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error('Database check failed.');
    return response.json();
  }
  const alerts = z
    .number()
    .int()
    .nonnegative()
    .parse(await rpc('monitor_operators', {}));
  // A bad optional trigger must not suppress the manager's Inbox alert.
  const routes = targets.parse(
    JSON.parse(env.MISE_OPERATOR_WAKE_TARGETS || '[]'),
  );
  if (new Set(routes.map((t) => t.outletId)).size !== routes.length)
    throw Error('Choose one trigger per outlet.');
  let sent = 0,
    failed = 0;
  const queue = [...routes];
  async function deliver() {
    for (let route = queue.shift(); route; route = queue.shift()) {
      try {
        const claimed = z
          .boolean()
          .parse(
            await rpc('claim_operator_wake', {
              p_outlet: route.outletId,
              p_agent: route.agentId,
            }),
          );
        if (!claimed) continue;
        const res = await send(route.url, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ event: 'urgent' }),
        });
        await res.body?.cancel();
        if (res.ok) sent++;
        else failed++;
      } catch {
        failed++;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, queue.length) }, deliver));
  return { alerts, sent, failed };
}
