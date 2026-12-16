import express from 'express';
import { z } from 'zod';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { registerConsole } from './console.js';
import { accessVerifier, scopes, type Settings } from './access.js';
import {
  commandClient,
  invoke,
  permitted,
  tools,
  type Operation,
} from './tools.js';

export function createMiseMcp(config: Settings) {
  const app = express(),
    verify = accessVerifier(config),
    command = commandClient(config);
  const metadata = new URL(
    getOAuthProtectedResourceMetadataUrl(config.resource),
  );
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (
      req.headers.host !== config.resource.host ||
      (req.headers.origin && req.headers.origin !== config.resource.origin)
    ) {
      res.status(403).end();
      return;
    }
    next();
  });
  if (config.browserConsole)
    registerConsole(app, config.resource.origin, command, verify);
  app.get(metadata.pathname, (_req, res) => {
    res.json({
      resource: config.resource.href,
      resource_name: 'Mise',
      authorization_servers: [config.issuer],
      scopes_supported: scopes,
      bearer_methods_supported: ['header'],
    });
  });
  app.post(
    '/mcp',
    express.json({ limit: '32kb', inflate: false }),
    async (req, res) => {
      const closed = new AbortController();
      res.once('close', () => closed.abort());
      const access = await verify(req.headers.authorization).catch(() => null);
      if (!access) {
        res
          .set(
            'WWW-Authenticate',
            'Bearer resource_metadata="' +
              metadata.href +
              '", scope="' +
              scopes.join(' ') +
              '"',
          )
          .status(401)
          .end();
        return;
      }
      const permittedTools: Operation[] = await permitted(
        command,
        access,
        closed.signal,
      ).catch(() => []);
      if (!permittedTools.length) {
        res.status(403).end();
        return;
      }
      const server = new Server(
        { name: 'mise', version: '0.1.0' },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: permittedTools.map((name) => ({
          name,
          description: tools[name].description,
          inputSchema: {
            ...z.toJSONSchema(tools[name].schema, { target: 'draft-7' }),
            type: 'object' as const,
          },
          annotations: {
            readOnlyHint: ['read_chat', 'next_tasks', 'wait_for_work'].includes(
              name,
            ),
            openWorldHint: false,
          },
        })),
      }));
      server.setRequestHandler(
        CallToolRequestSchema,
        async (request, extra) => {
          try {
            const op = request.params.name as Operation;
            if (!permittedTools.includes(op)) throw Error('Not available.');
            const result = await invoke(
              command,
              access,
              op,
              request.params.arguments,
              AbortSignal.any([closed.signal, extra.signal]),
            );
            return {
              content: [{ type: 'text', text: JSON.stringify(result) }],
              structuredContent: result,
            };
          } catch {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: 'Mise could not confirm this request. Check current work, permissions and limits before retrying the same request ID.',
                },
              ],
            };
          }
        },
      );
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.once('close', () => {
        void server.close().catch(() => {});
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch {
        if (!res.headersSent) res.status(400);
        res.end();
      }
    },
  );
  app.all('/mcp', (_req, res) => {
    res.set('Allow', 'POST').status(405).end();
  });
  app.use(
    (
      _: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      void _next;
      res.status(400).end();
    },
  );
  return app;
}
