import { settings } from './access.js';
import { createMiseMcp } from './server.js';

const port = Number(process.env.PORT ?? 8787);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
  throw Error('Configure a valid port.');
const server = createMiseMcp(settings(process.env)).listen(
  port,
  process.env.MISE_MCP_BIND ?? '127.0.0.1',
);
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.setTimeout(320000);
