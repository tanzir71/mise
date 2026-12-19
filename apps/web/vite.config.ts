import { defaultFlags } from '../../packages/core/flags';
import { defineConfig } from 'vite';
import { normalizeBase } from '../../packages/core/paths';
import { VitePWA } from 'vite-plugin-pwa';
import { appManifest } from './pwa-manifest';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {marketPacks} from '../../packages/core/packs';
import {publicShopBuild,publicOrderTemplate} from './public-shop-build';
import {prepareOcrAssets} from './prepare-ocr-assets';

const output = new URL('../../site/app/', import.meta.url);
const base = `${normalizeBase(process.env.BASE_PATH)}app/`;
prepareOcrAssets();
export default defineConfig(({command})=>({
  base,
  define:{__PUBLIC_ORDERS__:true,__PUBLIC_PAYMENTS__:JSON.stringify(Object.fromEntries(Object.entries(marketPacks).map(([market,pack])=>[market,[...new Set(['Cash',...pack['pay/wallets']])]])))},
  plugins: [VitePWA({ manifest: appManifest(base,defaultFlags.shareTarget), injectRegister: false, registerType: 'prompt', includeAssets: ['mise-mark.svg','apple-touch-icon.png','manifest-share.webmanifest'], strategies:'injectManifest',srcDir:'src',filename:'sw.ts',injectManifest:{globIgnores:['s/**','o/**','ocr/**'],globPatterns:['**/*.{js,css,html,woff2,svg}','assets/labels.bn-*.json'],rollupFormat:'iife',
    // Workbox repairs missing precache entries on a successful online read
    // only with known integrity. HTML is rewritten later by hardenSite.
    manifestTransforms: [async entries => ({
      manifest: entries.map(entry => {
        if (!/^assets\/[\w.-]+\.(js|css|woff2|json)$/.test(entry.url)) return entry;
        const bytes = readFileSync(new URL(entry.url, output));
        const integrity = 'sha384-' + createHash('sha384').update(bytes).digest('base64');
        return {...entry, integrity};
      }),
      warnings: [],
    })],
  } }),...(command==='serve'?[publicOrderTemplate(),publicShopBuild(base),publicShopBuild(base,'o')]:[])],
  build: { outDir: fileURLToPath(output), emptyOutDir: true,modulePreload:{polyfill:false},rollupOptions:{input:{app:fileURLToPath(new URL('./index.html',import.meta.url))}} },
}));
