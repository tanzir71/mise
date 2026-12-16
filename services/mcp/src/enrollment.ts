import { createHash, randomBytes } from 'node:crypto';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { binding, registry, ulid, type Settings } from './access.js';
import { names } from './tools.js';

// The owner session is only required by this administrative process.
// A pending binding stays unusable across a timeout and is retried verbatim.
export async function enroll(
  config: Settings,
  env: NodeJS.ProcessEnv,
  operation: string,
  send: typeof fetch = fetch,
) {
  const { grantsFile: file, issuer } = config,
    resource = config.resource.href;
  const subject = env.MISE_MCP_SUBJECT,
    clientId = env.MISE_MCP_CLIENT_ID;
  const owner = env.MISE_OWNER_SESSION,
    publishable = env.MISE_PUBLISHABLE_API_KEY;
  if (
    !isAbsolute(file) ||
    !subject ||
    !clientId ||
    !owner ||
    !publishable ||
    !['add', 'revoke'].includes(operation)
  )
    throw Error('Configure the installation.');
  const outlet = ulid.parse(env.MISE_MCP_OUTLET);
  const lock = await open(file + '.lock', 'wx', 0o600);
  try {
    const entries = registry.parse(
      JSON.parse(
        await readFile(file, 'utf8').catch((error) => {
          if (error.code === 'ENOENT') return '[]';
          throw error;
        }),
      ),
    );
    const save = async () => {
      const tmp = file + '.' + randomBytes(12).toString('hex') + '.tmp';
      const fd = await open(tmp, 'wx', 0o600);
      try {
        await fd.writeFile(JSON.stringify(registry.parse(entries)) + '\n');
        await fd.sync();
      } finally {
        await fd.close();
      }
      await rename(tmp, file);
    };
    const matches = entries.filter(
      (e) =>
        e.issuer === issuer &&
        e.resource === resource &&
        e.clientId === clientId &&
        e.subject === subject,
    );
    if (matches.length > 1 || matches.some((e) => e.outlet !== outlet))
      throw Error('Check the existing outlet binding.');
    let item = matches[0];
    if (operation === 'add') {
      if (item?.agent)
        throw Error('Revoke the existing key before replacing it.');
      if (!item) {
        const tools = env.MISE_MCP_TOOLS?.split(',').map((t) => t.trim()) ?? [];
        if (
          !['start_shift', 'end_shift', 'ping'].every((t) =>
            tools.includes(t),
          ) ||
          new Set(tools).size !== tools.length ||
          tools.some((t) => !names.some((n) => n === t))
        )
          throw Error('Check selected tools.');
        item = binding.parse({
          subject,
          clientId,
          outlet,
          issuer,
          resource,
          agent: null,
          key: randomBytes(32).toString('base64url'),
          expiresAt: Date.now() + 30 * 86400000,
          tools,
          name: env.MISE_MCP_AGENT_NAME,
          orderPhone: env.MISE_MCP_ORDER_PHONE || undefined,
        });
        entries.push(item);
        await save();
      }
    } else if (!item?.agent) throw Error('Check the operator to revoke.');
    const adding = operation === 'add';
    const response = await send(
      new URL('/rest/v1/rpc/operator_key', config.commands),
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          apikey: publishable,
          Authorization: 'Bearer ' + owner,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          p_outlet_id: outlet,
          p_agent_id: item.agent,
          p_name: adding ? item.name : null,
          p_hash: adding
            ? createHash('sha256').update(item.key).digest('hex')
            : null,
          p_tools: adding ? item.tools : null,
          p_expiry: adding ? item.expiresAt : null,
        }),
      },
    );
    if (!response.ok) throw Error('Review owner access.');
    const result = await response.json();
    if (result.outletId !== outlet || !ulid.safeParse(result.agentId).success)
      throw Error('Check enrollment.');
    if (adding) {
      if (
        result.expiresAt !== item.expiresAt ||
        JSON.stringify(result.tools) !== JSON.stringify(item.tools)
      )
        throw Error('Check enrollment.');
      item.agent = result.agentId;
    } else {
      if (!result.revoked || result.agentId !== item.agent)
        throw Error('Check revocation.');
      entries.splice(entries.indexOf(item), 1);
    }
    await save();
  } finally {
    await lock.close();
    await unlink(file + '.lock');
  }
}
