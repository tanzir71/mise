import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseDownloadsManifest } from '../../packages/core/downloads';

const fixture = { updatedAt: '2026-11-15T08:00:00Z', items: [
  { id: 'extension', name: 'Chrome extension', version: '0.5.0', file: '0.5.0/mise-extension-0.5.0.zip', latest: 'latest/mise-extension.zip', bytes: 421888, sha256: 'a'.repeat(64), minApp: '0.5.0' },
  { id: 'order-phone', name: 'Android order phone', version: '0.5.0', file: '0.5.0/mise-order-phone-0.5.0.apk', latest: 'latest/mise-order-phone.apk', bytes: 8808038, sha256: 'b'.repeat(64), minApp: '0.5.0', minAndroid: '8.0' },
] };

test('empty manifest is honest and app cards link to the placeholder', async ({ page }) => {
  await page.route('**/downloads/manifest.json', route => route.fulfill({ json: {updatedAt:null,items:[]} }));
  await page.goto('setup/');
  await expect(page.locator('#manifest-status')).toHaveText('Device builds are coming in a later version.');
  await expect(page.locator('.download-link:visible')).toHaveCount(0);
  await expect(page.locator('.downloads-grid').getByRole('link', { name: 'Open the app' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Install Mise on your devices', exact: true })).toBeVisible();
  await expect(page.getByText('Allow from this source', { exact: true })).toBeVisible();
  await expect(page.locator('#android-install')).toContainText('Unknown sources');
  await page.locator('.downloads-grid').getByRole('link', { name: 'Set up kitchen' }).click();
  await expect(page.locator('#kitchen-install')).toHaveAttribute('open');
});

test('the published Chrome build matches the repository ZIP, both URLs and the Setup checksum',async({page,request,baseURL})=>{
  const response=await request.get('downloads/manifest.json');
  expect(response.ok()).toBe(true);
  const manifest=parseDownloadsManifest(await response.json());
  expect(manifest).toEqual(parseDownloadsManifest(JSON.parse(readFileSync('downloads/manifest.json','utf8'))));
  const client=manifest.items.find(item=>item.id==='extension')!;
  expect(client).toBeDefined();
  const archive=readFileSync('downloads/'+client.file);
  expect(archive.length).toBe(client.bytes);
  expect(createHash('sha256').update(archive).digest('hex')).toBe(client.sha256);
  for(const path of [client.file,client.latest]){
    const download=await request.get('downloads/'+path);
    expect(download.ok()).toBe(true);
    expect((await download.body()).equals(archive)).toBe(true);
  }
  await page.goto('setup/');
  if(manifest.items.length===1)await expect(page.locator('#manifest-status')).toHaveText('1 device build available');
  const card=page.locator('[data-download="extension"]');
  await expect(card.locator('.download-link')).toHaveAttribute('href',new URL(baseURL!).pathname+'downloads/'+client.latest);
  await expect(card.locator('[data-version]')).toHaveText('v'+client.version);
  await expect(card.locator('[data-checksum]')).toHaveText(client.sha256);
  await expect(page.locator('#extension-install')).toContainText('Compare all four groups');
  await expect(page.locator('#extension-install')).toContainText('Enable order imports');
  const href = await page.getByRole('link', { name: 'Deploy to Vercel' }).getAttribute('href');
  expect(new URL(href!).searchParams.get('repository-url')).toBe('https://github.com/tanzir71/mise');
  expect((await request.get('docs/deploy-own-vercel.md')).ok()).toBeTruthy();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations).toEqual([]);
});

test('the Android preview serves the same signed APK at both addresses and shows the matching checksum',async({page,request,baseURL})=>{
  const manifest=parseDownloadsManifest(JSON.parse(readFileSync('downloads/manifest.json','utf8')));
  const item=manifest.items.find(entry=>entry.id==='order-phone')!;
  expect(item).toBeDefined();
  const file=readFileSync('downloads/'+item.file);
  const digest=createHash('sha256').update(file).digest('hex');
  expect(item.sha256).toBe(digest);
  expect(item.bytes).toBe(file.length);
  expect(item.minAndroid).toBe('8.0');
  expect(readFileSync('downloads/'+item.version+'/SHA256SUMS.txt','utf8').trim()).toBe(digest+'  '+item.file.split('/').at(-1));
  expect(readFileSync('downloads/'+item.latest).equals(file)).toBe(true);
  for(const name of [item.file,item.latest]){
    const response=await request.get('downloads/'+name);
    expect(response.ok()).toBe(true);
    expect((await response.body()).equals(file)).toBe(true);
  }
  await page.goto('setup/');
  await expect(page.locator('#manifest-status')).toHaveText('2 device builds available');
  for(const selector of ['.setup-desktop [data-download="order-phone"]','.phone-download']){
    const card=page.locator(selector);
    await expect(card.locator('[data-version]')).toHaveText('v'+item.version);
    await expect(card.locator('.download-link')).toHaveAttribute('href',new URL(baseURL!).pathname+'downloads/'+item.latest);
    await expect(card.locator('[data-checksum]')).toHaveText(digest);
    await expect(card.locator('.repo-link')).toHaveAttribute('href','https://github.com/tanzir71/mise/blob/main/downloads/'+item.file);
  }
  await expect(page.locator('#android-install')).toContainText('four verification groups');
  await expect(page.locator('#android-install')).toContainText('Android notification access covers all apps');
  await expect(page.locator('.phone-steps')).toContainText('Choose shop apps');
  await expect(page.locator('#main')).not.toContainText('Install anyway');
  await page.setViewportSize({width:390,height:844});
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('.phone-download .download-link').click()]);
  expect(download.suggestedFilename()).toBe('mise-order-phone.apk');
  expect(readFileSync(await download.path()).equals(file)).toBe(true);
});

for(const width of [360,390,768,1024,1440]) test(`installed device previews have usable downloads at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:width===390?844:960});
  await page.goto('setup/');
  const card=page.locator(width<768?'.phone-download':'.setup-desktop [data-download="order-phone"]');
  await expect(card.locator('.download-link')).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await info.attach('setup',{body:await page.screenshot({fullPage:true,animations:'disabled'}),contentType:'image/png'});
  await card.locator('.checksum summary').click();
  await expect(card.locator('[data-checksum]')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
});

test('two-item manifest produces stable download URLs and copyable checksums', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/downloads/manifest.json', route => route.fulfill({ json: fixture }));
  await page.goto('setup/');
  await expect(page.locator('#manifest-status')).toHaveText('2 device builds available');
  await expect(page.locator('[data-download="extension"] .download-link')).toHaveAttribute('href', `${new URL(baseURL!).pathname}downloads/latest/mise-extension.zip`);
  await expect(page.locator('.setup-desktop [data-download="order-phone"] .download-link')).toHaveAttribute('href', `${new URL(baseURL!).pathname}downloads/latest/mise-order-phone.apk`);
  await page.locator('[data-download="extension"] .checksum summary').click();
  await page.locator('[data-download="extension"]').getByRole('button', { name: 'Copy checksum' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('a'.repeat(64));
  await expect(page.locator('.setup-desktop [data-download="order-phone"] .download-meta')).toContainText('Android 8.0+');
  await page.getByRole('button', { name: 'Copy prompt for your agent' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Deploy my own copy of Mise');
});

test('manifest failure is recoverable and clipboard failure has a manual fallback', async ({ page }) => {
  let calls = 0;
  await page.route('**/downloads/manifest.json', route => ++calls === 1 ? route.abort() : route.fulfill({ json: fixture }));
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied'); } } }));
  await page.goto('setup/');
  await expect(page.locator('#manifest-status')).toContainText('Couldn’t check');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#manifest-status')).toHaveText('2 device builds available');
  await page.getByRole('button', { name: 'Copy prompt for your agent' }).click();
  await expect(page.locator('#copy-fallback')).toBeVisible();
  await expect(page.locator('#copy-text')).toHaveValue(/Deploy my own copy/);
});

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`setup fits ${width}px including long checksums`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/downloads/manifest.json', route => route.fulfill({ json: fixture }));
    await page.goto('setup/');
    if (width < 768) await page.locator('.setup-all-devices > summary').click();
    await expect(page.locator('#manifest-status')).toHaveText('2 device builds available');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.CAPTURE_SCREENSHOTS && [390, 1440].includes(width)) await page.screenshot({ path: `docs/screenshots/setup-sample-${width}.png`, fullPage: true });
  });
}

test('phone shows the five-step guide and a real manifest download, with all-device guides reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/downloads/manifest.json', route => route.fulfill({ json: fixture }));
  await page.goto('setup/');
  await expect(page.getByRole('heading', { name: 'Set up the order phone', exact: true })).toBeVisible();
  await expect(page.locator('.phone-steps > li')).toHaveCount(5);
  await expect(page.locator('.phone-download .download-link')).toBeVisible();
  await expect(page.locator('.setup-all-devices')).not.toHaveAttribute('open');
  await page.locator('.phone-self-host a').click();
  await expect(page.locator('.setup-all-devices')).toHaveAttribute('open');
  await expect(page.getByRole('heading', { name: 'Run your own copy on Vercel', exact: true })).toBeInViewport();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations).toEqual([]);
});

test('setup is accessible and the self-hosting links are valid', async ({ page, request, baseURL }) => {
  await page.route('**/downloads/manifest.json', route => route.fulfill({ json: {updatedAt:null,items:[]} }));
  await page.goto('setup/');
  await expect(page.locator('#manifest-status')).toContainText('later version');
  const href = await page.getByRole('link', { name: 'Deploy to Vercel' }).getAttribute('href');
  expect(new URL(href!).searchParams.get('repository-url')).toBe('https://github.com/tanzir71/mise');
  expect((await request.get(`${baseURL}docs/deploy-own-vercel.md`)).ok()).toBeTruthy();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, reason: n.failureSummary })) }))).toEqual([]);
});
