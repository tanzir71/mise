import { projectShopChange } from './operator-shop.ts';
import { readAuthBody } from './auth-http.ts';

export interface OperatorBackend {
  finish?(
    hash: string,
    op: string,
    args: Record<string, unknown>,
    plan: Record<string, unknown>,
  ): Promise<unknown>;
  execute(
    hash: string,
    op: string,
    args: Record<string, unknown>,
  ): Promise<unknown>;
}
const reply = (status: number, result: unknown) =>
  new Response(JSON.stringify(result), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
export function createOperatorHandler(store: OperatorBackend) {
  return async (request: Request) => {
    // Server-to-server only. The gateway's JWT check stays on. A browser JWT
    // alone cannot authorize this path or select an outlet.
    const key = request.headers.get('x-mise-operator-key');
    if (
      request.method !== 'POST' ||
      request.headers.has('Origin') ||
      !key ||
      !/^[A-Za-z0-9_-]{43}$/.test(key)
    )
      return reply(403, { error: 'Operator access required.' });
    if (
      !/^application\/json(?:;|$)/i.test(
        request.headers.get('Content-Type') || '',
      )
    )
      return reply(415, { error: 'Use JSON.' });
    try {
      const data = (await readAuthBody(request, 24576)) as {
        op: unknown;
        args: unknown;
      };
      if (
        !data ||
        Object.keys(data).sort().join() !== 'args,op' ||
        typeof data.op !== 'string' ||
        !/^[a-z_]{2,32}$/.test(data.op) ||
        !data.args ||
        typeof data.args !== 'object' ||
        Array.isArray(data.args)
      )
        throw Error();
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(key),
      );
      const hash = Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      const args = data.args as Record<string, unknown>;
      const result = await store.execute(hash, data.op, args);
      if (
        result &&
        typeof result === 'object' &&
        'state' in result &&
        result.state === 'project'
      ) {
        if (!store.finish) throw Error();
        const plan = projectShopChange(result as Record<string, unknown>);
        return reply(200, await store.finish(hash, data.op, args, plan));
      }
      return reply(200, result);
    } catch {
      return reply(403, {
        error: 'Check current operator access, limits and the original action.',
      });
    }
  };
}
export function operatorBackend(
  apiUrl: string,
  serviceKey: string,
  send: typeof fetch = fetch,
): OperatorBackend {
  const root = new URL(apiUrl);
  if (
    root.username ||
    root.password ||
    root.search ||
    root.hash ||
    root.pathname !== '/' ||
    !serviceKey ||
    (root.protocol !== 'https:' &&
      !(
        root.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(root.hostname)
      ))
  )
    throw Error('Configure the operator backend.');
  async function rpc(name: string, body: Record<string, unknown>) {
    const r = await send(new URL('rest/v1/rpc/' + name, root), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { apikey: serviceKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw Error('Command declined.');
    return r.json();
  }
  return {
    execute: (p_hash, p_op, p_args) =>
      rpc('operator_command', { p_hash, p_op, p_args }),
    finish: (p_hash, p_op, p_args, p_plan) =>
      rpc('finish_operator_shop', { p_hash, p_op, p_args, p_plan }),
  };
}
