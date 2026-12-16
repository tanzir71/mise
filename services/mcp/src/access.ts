import { readFile } from 'node:fs/promises';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';

export const scopes = [
  'mise:shift',
  'mise:read',
  'mise:reply',
  'mise:inbox',
  'mise:undo',
  'mise:orders',
  'mise:stock',
  'mise:courier',
  'mise:payments',
  'mise:suppliers',
] as const;
export type Scope = (typeof scopes)[number];
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const ulid = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
export const binding = z.strictObject({
  issuer: z.string(),
  resource: z.string(),
  outlet: ulid,
  agent: ulid.nullable(),
  expiresAt: z.number().int().positive(),
  name: z.string().trim().min(1).max(80),
  orderPhone: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/)
    .optional(),
  tools: z.array(z.string()).min(1).max(32),
  subject: z.string().min(1).max(256),
  clientId: z.string().min(1).max(256),
  key: secret,
});
export const registry = z.array(binding).max(1024);
export interface Settings {
  resource: URL;
  issuer: string;
  jwks: URL;
  commands: URL;
  gateway: string;
  grantsFile: string;
  browserConsole?: boolean;
}
export function settings(env: NodeJS.ProcessEnv): Settings {
  const get = (name: string) => {
    const value = env[name];
    if (!value || value.trim() !== value)
      throw Error('Configure ' + name + ' on this server.');
    return value;
  };
  function url(name: string) {
    const value = new URL(get(name));
    if (
      value.username ||
      value.password ||
      value.search ||
      value.hash ||
      (value.protocol !== 'https:' &&
        !(value.protocol === 'http:' && value.hostname === '127.0.0.1'))
    )
      throw Error('Use a private HTTPS configuration for ' + name + '.');
    return value;
  }
  const resource = url('MISE_MCP_RESOURCE'),
    commands = url('MISE_MCP_COMMANDS_URL');
  if (resource.pathname !== '/mcp' || !commands.pathname.endsWith('/commands'))
    throw Error('Check the /mcp and /commands URLs.');
  const issuer = url('MISE_MCP_ISSUER');
  if (
    issuer.href !== get('MISE_MCP_ISSUER') &&
    issuer.origin !== get('MISE_MCP_ISSUER')
  )
    throw Error('Provide the exact OAuth issuer.');
  const jwks = url('MISE_MCP_JWKS_URL');
  if (
    resource.protocol === 'https:' &&
    [issuer, jwks, commands].some((u) => u.protocol !== 'https:')
  )
    throw Error('All remote endpoints must use HTTPS.');
  return {
    resource,
    commands,
    issuer: get('MISE_MCP_ISSUER'),
    jwks,
    gateway: get('MISE_MCP_GATEWAY_JWT'),
    grantsFile: get('MISE_MCP_GRANTS_FILE'),
    browserConsole: env.MISE_AGENT_CONSOLE === 'true',
  };
}

export type Access = {
  key: string;
  orderPhone?: string;
  scopes: Scope[];
  expires: number;
  current: () => Promise<void>;
};
export function accessVerifier(config: Settings) {
  const keys = createRemoteJWKSet(config.jwks, { timeoutDuration: 5000 });
  return async (header: string | undefined): Promise<Access> => {
    if (
      !header ||
      header.length > 8192 ||
      !/^Bearer [A-Za-z0-9_.-]+$/i.test(header)
    )
      throw Error('Sign in.');
    const { payload } = await jwtVerify(header.slice(7), keys, {
      algorithms: ['ES256', 'RS256', 'EdDSA'],
      issuer: config.issuer,
      audience: config.resource.href,
      requiredClaims: ['sub', 'client_id', 'iat', 'exp', 'scope'],
      typ: 'at+jwt',
      maxTokenAge: 3600,
    });
    if (
      typeof payload.scope !== 'string' ||
      !payload.exp ||
      !payload.iat ||
      payload.exp - payload.iat > 3600 ||
      typeof payload.client_id !== 'string' ||
      typeof payload.sub !== 'string'
    )
      throw Error('Check the access token.');
    const requested = new Set(payload.scope.split(' '));
    const allowed = scopes.filter((s) => requested.has(s));
    if (!allowed.length) throw Error('Missing Mise scopes.');
    const lookup = async () => {
      const entries = registry.parse(
        JSON.parse(await readFile(config.grantsFile, 'utf8')),
      );
      const found = entries.filter(
        (g) =>
          g.agent &&
          g.expiresAt > Date.now() &&
          g.issuer === config.issuer &&
          g.resource === config.resource.href &&
          g.clientId === payload.client_id &&
          g.subject === payload.sub,
      );
      if (
        found.length !== 1 ||
        new Set(entries.map((e) => e.key)).size !== entries.length
      )
        throw Error('Check the operator assignment.');
      return found[0]!;
    };
    const { key, orderPhone } = await lookup(),
      expires = payload.exp * 1000;
    return {
      key,
      scopes: allowed,
      orderPhone,
      expires,
      current: async () => {
        const active = await lookup();
        if (
          Date.now() >= expires ||
          active.key !== key ||
          active.orderPhone !== orderPhone
        )
          throw Error('Operator access changed.');
      },
    };
  };
}
