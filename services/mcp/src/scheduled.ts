import { z } from 'zod';
type Env = Record<string, string | undefined>;
export function scheduledRequest(
  env: Env,
  flag: 'MISE_OPERATOR_MONITOR_ENABLED' | 'MISE_BUILTIN_CHECKS_ENABLED',
  send: typeof fetch,
) {
  const key = env.MISE_SERVICE_API_KEY;
  if (env[flag] !== 'true' || !key || !/^sb_secret_[A-Za-z0-9_-]+$/.test(key))
    throw Error('Monitor disabled or incomplete.');
  const host = new URL(env.SUPABASE_URL ?? '');
  if (host.protocol !== 'https:' || host.href !== host.origin + '/')
    throw Error('Check monitor settings.');
  return async function rpc(
    name: 'monitor_operators' | 'claim_operator_wake' | 'run_builtin_checks',
    body: Record<string, string>,
  ) {
    const response = await send(new URL('/rest/v1/rpc/' + name, host), {
      method: 'POST',
      headers: { apikey: key!, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error('Database check failed.');
    return response.json();
  };
}
export async function runChecks(env: Env, send: typeof fetch = fetch) {
  const rpc = scheduledRequest(env, 'MISE_BUILTIN_CHECKS_ENABLED', send);
  return z
    .strictObject({
      created: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    })
    .parse(await rpc('run_builtin_checks', {}));
}
