import { build } from 'vite';
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
} from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = fileURLToPath(new URL('.', import.meta.url));
const outDir = resolve(root, 'dist');
const production = {
  target: 'chrome120',
  outDir,
  assetsInlineLimit: 0,
  reportCompressedSize: false,
};
await build({
  root,
  base: './',
  configFile: false,
  publicDir: false,
  build: {
    ...production,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        worker: resolve(root, 'src/worker.ts'),
        panel: resolve(root, 'panel.html'),
      },
      output: { entryFileNames: '[name].js', chunkFileNames: 'lib/[name].js' },
    },
  },
});
await build({
  root,
  configFile: false,
  publicDir: false,
  build: {
    ...production,
    emptyOutDir: false,
    lib: {
      entry: resolve(root, 'src/read-portal.ts'),
      formats: ['iife'],
      name: 'MisePortal',
      fileName: () => 'reader.js',
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
copyFileSync(resolve(root, 'manifest.json'), resolve(outDir, 'manifest.json'));
mkdirSync(resolve(outDir, 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const name = 'icon-' + size + '.png';
  copyFileSync(
    resolve(root, '../../handover/exports/brand/extension-icons', name),
    resolve(outDir, 'icons', name),
  );
}
for (const name of ['geist-OFL.txt', 'hind-siliguri-OFL.txt'])
  copyFileSync(
    resolve(root, '../../packages/ui/assets/public-fonts', name),
    resolve(outDir, name),
  );
const files = {};
function collect(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const file = resolve(dir, entry.name);
    if (entry.isDirectory()) collect(file);
    else if (entry.isFile())
      files[relative(outDir, file).replaceAll('\\', '/')] = new Uint8Array(
        readFileSync(file),
      );
    else throw Error('Only local build files belong in this archive.');
  }
}
collect(outDir);
const archive = zipSync(files, {
  level: 9,
  mtime: new Date(2026, 0, 1, 0, 0, 0),
});
writeFileSync(resolve(root, 'mise-extension-preview.zip'), archive);
console.log(
  'Created Mise Capture preview with ' + Object.keys(files).length + ' files.',
);
