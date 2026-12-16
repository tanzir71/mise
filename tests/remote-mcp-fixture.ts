import {
  createServer,
  type Server,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { createRequire } from 'node:module';
import { stripVTControlCharacters } from 'node:util';
import { actions, remoteOperatorFixture } from './remote-operator-fixture';
import { createMiseMcp } from '../services/mcp/src/server';
import { scopes, settings } from '../services/mcp/src/access';
import { createOperatorHandler } from '../supabase/functions/_shared/operator-commands';

const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Loopback test listener unavailable.');
  return 'http://127.0.0.1:' + address.port;
};
const close = (s: Server) =>
  new Promise<void>((resolve) => {
    s.close(() => resolve());
    s.closeAllConnections();
  });
const base64 = (v: object) =>
  Buffer.from(JSON.stringify(v)).toString('base64url');
const bytes = async (req: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const chunk of req) parts.push(chunk);
  return Buffer.concat(parts).toString();
};
const json = (res: ServerResponse, value: unknown) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(value));
};

// Isolated test issuer. Only a preselected loopback callback receives its one-use
// PKCE code. No real browser, provider state, grant or stored login is touched.
export async function mcpFixture(root?: string) {
  const f = await remoteOperatorFixture(root);
  const dir = await mkdtemp(join(tmpdir(), 'mise-inspector-'));
  const file = join(dir, 'grants.json'),
    authState = join(dir, 'oauth.json');
  const client = 'mise-fixture',
    subject = 'fixture-user',
    gateway = randomBytes(32).toString('hex');
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    alg: 'ES256',
    kid: 'local-only',
    use: 'sig',
  };
  const callbackServer = createServer();
  const callback = (await listen(callbackServer)) + '/oauth/callback';
  await close(callbackServer);
  let issuer = '',
    resource = '',
    code = '',
    challenge = '',
    issued = 0;
  const oauthRequests: string[] = [];
  function token(patch: Record<string, unknown> = {}) {
    const now = Math.floor(Date.now() / 1000);
    const value =
      base64({ typ: 'at+jwt', kid: jwk.kid, alg: 'ES256' }) +
      '.' +
      base64({
        iss: issuer,
        aud: resource,
        client_id: client,
        sub: subject,
        iat: now,
        exp: now + 1200,
        scope: scopes.join(' '),
        ...patch,
      });
    return (
      value +
      '.' +
      sign('sha256', Buffer.from(value), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      }).toString('base64url')
    );
  }
  const handler = createOperatorHandler({
    execute: f.execute,
    finish: f.finish,
  });
  const backend = createServer(async (req, res) => {
    const url = new URL(req.url || '/', issuer);
    const query = url.searchParams;
    if (
      url.pathname === '/commands' &&
      query.get('operator') === '1' &&
      req.headers.authorization === 'Bearer ' + gateway
    ) {
      const response = await handler(
        new Request(url, {
          method: 'POST',
          headers: req.headers as Record<string, string>,
          body: await bytes(req),
        }),
      );
      res.statusCode = response.status;
      res.setHeader('content-type', 'application/json');
      res.end(await response.text());
      return;
    }
    oauthRequests.push(url.pathname);
    if (url.pathname === '/keys') return json(res, { keys: [jwk] });
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return json(res, {
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/keys',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: scopes,
      });
    if (
      url.pathname === '/authorize' &&
      query.get('client_id') === client &&
      query.get('response_type') === 'code' &&
      query.get('redirect_uri') === callback &&
      query.get('code_challenge_method') === 'S256' &&
      query.get('resource') === resource &&
      query.get('code_challenge')
    ) {
      code = randomBytes(32).toString('base64url');
      challenge = query.get('code_challenge')!;
      const target = new URL(callback);
      target.searchParams.set('code', code);
      target.searchParams.set('state', query.get('state') || '');
      res.writeHead(302, { Location: target.href });
      res.end();
      return;
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(await bytes(req));
      if (
        code &&
        form.get('code') === code &&
        form.get('client_id') === client &&
        form.get('grant_type') === 'authorization_code' &&
        form.get('redirect_uri') === callback &&
        form.get('resource') === resource &&
        createHash('sha256')
          .update(form.get('code_verifier') || '')
          .digest('base64url') === challenge
      ) {
        code = '';
        issued++;
        return json(res, {
          access_token: token(),
          token_type: 'Bearer',
          expires_in: 1200,
          scope: scopes.join(' '),
        });
      }
    }
    res.statusCode = 400;
    json(res, { error: 'invalid_request' });
  });
  issuer = await listen(backend);
  const server = createServer();
  resource = (await listen(server)) + '/mcp';
  let activeAgent = '';
  const bindings = (enabled = true) =>
    writeFile(
      file,
      JSON.stringify(
        enabled
          ? [
              {
                issuer,
                resource,
                agent: activeAgent,
                outlet: f.outlet,
                name: 'Mise fixture',
                orderPhone: '+8801712345678',
                expiresAt: Date.now() + 3600000,
                tools: actions,
                subject,
                clientId: client,
                key: f.key,
              },
            ]
          : [],
      ),
      { mode: 0o600 },
    );
  const reset = async () => {
    const grant = await f.reset();
    activeAgent = grant.agentId;
    await bindings();
    return grant;
  };
  const config = settings({
    MISE_MCP_RESOURCE: resource,
    MISE_MCP_ISSUER: issuer,
    MISE_MCP_JWKS_URL: issuer + '/keys',
    MISE_MCP_COMMANDS_URL: issuer + '/commands',
    MISE_MCP_GATEWAY_JWT: gateway,
    MISE_MCP_GRANTS_FILE: file,
    MISE_AGENT_CONSOLE: 'true',
  });
  server.on('request', createMiseMcp(config));
  async function rpc(
    method: string,
    params: unknown = {},
    auth = token(),
    extra: Record<string, string> = {},
  ) {
    return fetch(resource, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
        ...extra,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  }
  const inspected = new Set<string>();
  async function inspect(name?: string, args: Record<string, unknown> = {}) {
    const cli = process.env.MISE_INSPECTOR_CLI;
    if (!cli) throw Error('Set the local Inspector CLI path for this check.');
    const params = [
      '--cli',
      resource,
      '--transport',
      'http',
      '--client-id',
      client,
      '--callback-url',
      callback,
      '--format',
      'json',
      '--method',
      name ? 'tools/call' : 'tools/list',
    ];
    if (name) params.push('--tool-name', name);
    for (const [key, value] of Object.entries(args))
      params.push(
        '--tool-arg',
        key +
          '=' +
          (typeof value === 'object' ? JSON.stringify(value) : String(value)),
      );
    const output = join(dir, randomBytes(12).toString('hex') + '.json');
    params.push('--output', output);
    const pty = createRequire(cli)('node-pty');
    const child = pty.spawn(process.execPath, [cli, ...params], {
      cwd: dir,
      cols: 3000,
      rows: 24,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) =>
            /^(systemroot|windir|path|pathext|comspec|lang|lc_all)$/i.test(key),
          ),
        ),
        TEMP: dir,
        TMP: dir,
        TMPDIR: dir,
        HOME: dir,
        USERPROFILE: dir,
        APPDATA: dir,
        LOCALAPPDATA: dir,
        MCP_STORAGE_DIR: dir,
        MCP_INSPECTOR_OAUTH_STATE_PATH: authState,
        MCP_AUTO_OPEN_ENABLED: 'false',
        NO_COLOR: '1',
      },
    });
    let out = '',
      followed = false;
    child.onData((buffer: string) => {
      out += buffer;
      const match = stripVTControlCharacters(out).match(
        /http:\/\/127\.0\.0\.1:\d+\/authorize\?[^\s]+(?=\s)/,
      );
      if (followed || !match || new URL(match[0]).origin !== issuer) return;
      followed = true;
      void fetch(match[0], { redirect: 'manual' })
        .then(async (response) => {
          const target = new URL(
            response.headers.get('location') || 'about:blank',
          );
          if (target.origin + target.pathname === callback)
            await fetch(target, { redirect: 'manual' });
        })
        .catch(() => {
          child.kill();
        });
    });
    const exit = await new Promise<number>((resolve) => {
      const timer = setTimeout(() => child.kill(), 15000);
      child.onExit(({ exitCode }: { exitCode: number }) => {
        clearTimeout(timer);
        resolve(exitCode);
      });
    });
    let result;
    try {
      result = JSON.parse(await readFile(output, 'utf8'));
    } catch {
      throw Error(
        'Inspector failed with status ' +
          exit +
          ' at ' +
          oauthRequests.join(',') +
          ' (no JSON).',
      );
    }
    if (exit && !result.isError && !result.result?.isError)
      throw Error(
        'Inspector failed with status ' +
          exit +
          ' at ' +
          oauthRequests.join(',') +
          ' (' +
          Object.keys(result).join(',') +
          ').',
      );
    if (name && !result.isError) inspected.add(name);
    return result;
  }
  return {
    f,
    token,
    bindings,
    reset,
    config,
    resource,
    issuer,
    rpc,
    inspect,
    inspected,
    oauthRequests,
    get issued() {
      return issued;
    },
    async close() {
      await close(server);
      await close(backend);
      await f.db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
