import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

let bundle;
export async function installPortalReader(page) {
  bundle ??= (async () => {
    const viteUrl = pathToFileURL(
      createRequire(resolve('package.json')).resolve('vite', {
        paths: [resolve('apps/web')],
      }),
    );
    const { build } = await import(viteUrl.href);
    const built = await build({
      configFile: false,
      root: process.cwd(),
      logLevel: 'silent',
      build: {
        write: false,
        minify: false,
        lib: {
          entry: resolve('apps/extension/src/read-portal.ts'),
          formats: ['iife'],
          name: 'MisePortal',
        },
        rollupOptions: { output: { inlineDynamicImports: true } },
      },
    });
    const output = Array.isArray(built) ? built[0].output : built.output;
    const chunks = output.filter((item) => item.type === 'chunk');
    if (chunks.length !== 1) throw Error('Expected one portal reader');
    return chunks[0].code;
  })();
  await page.addScriptTag({ content: await bundle });
}
