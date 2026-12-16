import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Playwright loads the test as CommonJS. Bundle only the native module fixture
// as ESM alongside the MCP server so its installed SDK resolves normally.
export async function startAgentConsole() {
  const entry = createRequire(resolve('package.json')).resolve('vite', {
    paths: [resolve('apps/web')],
  });
  const { build } = await import(pathToFileURL(entry).href);
  const built = await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: ['lz-string'] },
    build: {
      ssr: 'tests/fixtures/agent-console-service.ts',
      write: false,
      minify: false,
      rollupOptions: {
        external: ['@electric-sql/pglite'],
        output: { inlineDynamicImports: true },
      },
    },
  });
  const output = Array.isArray(built) ? built[0].output : built.output;
  const [chunk] = output.filter((v) => v.type === 'chunk');
  const directory = resolve('services/mcp/dist');
  mkdirSync(directory, { recursive: true });
  const file = resolve(directory, 'console-test-' + process.pid + '.mjs');
  writeFileSync(file, chunk.code, { flag: 'wx' });
  try {
    return await (await import(pathToFileURL(file).href)).startAgentConsole();
  } finally {
    unlinkSync(file);
  }
}
