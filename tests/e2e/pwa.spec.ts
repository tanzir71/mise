import {test,expect,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {flags,setup,device,controlled,cash} from './helpers/pwa';

async function offerInstall(page:Page,outcome:'accepted'|'dismissed',reject=false){return page.evaluate(({outcome,reject})=>{const event=new Event('beforeinstallprompt',{cancelable:true}),state=window as unknown as {installCalls?:number};Object.assign(event,{prompt:async()=>{state.installCalls=(state.installCalls||0)+1;if(reject)throw new Error('Unavailable');},userChoice:Promise.resolve({outcome})});window.dispatchEvent(event);return event.defaultPrevented;},{outcome,reject});}
async function accessible(page:Page){expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);}

test('a deferred install prompt is invoked once, cancellation retains the manual steps',async({page,context})=>{
  await flags(context);await page.goto('app/');await page.locator('.onboarding-install>summary').click();expect(await offerInstall(page,'dismissed')).toBe(true);await page.getByRole('button',{name:'Install on this device',exact:true}).evaluate((button:HTMLButtonElement)=>{button.click();button.click();});await expect(page.locator('.onboarding-install [role=status]')).toContainText('install later');expect(await page.evaluate(()=>(window as unknown as {installCalls:number}).installCalls)).toBe(1);await expect(page.locator('.onboarding-install ol')).toContainText('Chrome or Edge');await expect(page.getByRole('button',{name:'Install on this device',exact:true})).not.toBeVisible();
});
test('accepted prompts wait for appinstalled, and unavailable prompts keep a browser fallback',async({page,context})=>{
  await flags(context);await setup(page);await device(page);await offerInstall(page,'accepted',true);await page.getByRole('button',{name:'Install on this device',exact:true}).click();await expect(page.locator('.pwa-install [role=status]')).toContainText('browser’s install');await offerInstall(page,'accepted');await page.getByRole('button',{name:'Install on this device',exact:true}).click();await expect(page.locator('.pwa-install [role=status]')).toContainText('Installation requested');await expect(page.getByText('Installed on this device',{exact:true})).not.toBeVisible();await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));await expect(page.getByText('Installed on this device',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Install on this device',exact:true})).not.toBeVisible();
});
test('iPhone guidance offers installation before setup and explains moving an existing shop',async({page,context})=>{
  await flags(context);await context.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile Safari/604.1'}));await page.goto('app/');await page.locator('.onboarding-install>summary').click();await expect(page.locator('.onboarding-install')).toContainText('Add to Home Screen');await setup(page);await device(page);await expect(page.locator('.pwa-install')).toContainText('Safari home-screen app');await expect(page.locator('.pwa-install')).toContainText('Restore a backup');await expect(page.getByRole('button',{name:'Download JSON backup',exact:true})).toBeVisible();
});
test('standalone launch hides installation guidance without changing shop records',async({page,context})=>{
  await flags(context);await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{configurable:true,value:true}));await page.goto('app/');await expect(page.locator('.onboarding-install')).not.toBeVisible();await setup(page);await cash(page,'100');await device(page);await expect(page.getByText('Installed on this device',{exact:true})).toBeVisible();await page.goto('app/');await expect(page.locator('[data-metric=sales] strong')).toHaveText('৳100');
});
for(const outcome of ['granted','denied','error','unsupported'] as const)test(`storage ${outcome} keeps the real backup fallback and only requests protection on a tap`,async({page,context})=>{
  await flags(context);await context.addInitScript(outcome=>{if(outcome==='unsupported'){Object.defineProperty(navigator,'storage',{configurable:true,value:undefined});return;}Object.defineProperty(navigator.storage,'persisted',{configurable:true,value:async()=>false});Object.defineProperty(navigator.storage,'persist',{configurable:true,value:async()=>{const state=window as unknown as {persistCalls?:number};state.persistCalls=(state.persistCalls||0)+1;if(outcome==='error')throw new Error('Blocked');return outcome==='granted';}});},outcome);
  await setup(page);await cash(page,'100');await device(page);const storage=page.locator('.pwa-storage');expect(await page.evaluate(()=>(window as unknown as {persistCalls?:number}).persistCalls||0)).toBe(0);
  if(outcome==='unsupported'){await expect(storage).toContainText('does not offer storage protection');await expect(storage.getByRole('button',{name:'Keep local data',exact:true})).not.toBeVisible();}
  else{await storage.getByRole('button',{name:'Keep local data',exact:true}).click();await expect(storage.getByRole('status')).toContainText(outcome==='granted'?'agreed to keep':'JSON backup');expect(await page.evaluate(()=>(window as unknown as {persistCalls:number}).persistCalls)).toBe(1);if(outcome==='granted')await expect(storage.getByRole('button',{name:'Keep local data',exact:true})).toBeDisabled();}
  const pending=page.waitForEvent('download');await storage.getByRole('button',{name:'Download JSON backup',exact:true}).click();expect((await pending).suggestedFilename()).toMatch(/\.json$/);await page.goto('app/');await expect(page.locator('[data-metric=sales] strong')).toHaveText('৳100');
});
for(const width of [360,390,768,1024,1440])test(`installation, offline and backup controls fit and meet axe at ${width}px`,async({page,context})=>{
  await flags(context);await page.setViewportSize({width,height:1000});await page.goto('app/');await page.locator('.onboarding-install>summary').click();await accessible(page);await setup(page);await device(page);await controlled(page);await expect(page.locator('.pwa-offline')).toContainText('Ready offline');await accessible(page);await context.setOffline(true);await page.getByRole('button',{name:'Check for updates',exact:true}).click();await expect(page.locator('.pwa-offline [role=status]').last()).toContainText('Connect to the internet');
  if(width>=768){const boxes=await Promise.all(['.pwa-install','.pwa-offline'].map(selector=>page.locator(selector).boundingBox()));expect(Math.abs(boxes[0]!.height-boxes[1]!.height)).toBeLessThanOrEqual(1);}
});

async function banglaInstallSteps(page: Page) {
  await page.goto('app/?flags=banglaUi');
  await page.getByRole('button', { name: 'বাংলায় দেখুন', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
  const guide = page.locator('.onboarding-install');
  await guide.locator('summary').click();
  await expect(guide.locator('summary')).toHaveText(
    'এই ডিভাইসে Mise ইনস্টল করুন',
  );
  return guide;
}

for (const [platform, instructions] of [
  [
    'iPhone',
    [
      'Safari-তে Mise খুলুন।',
      'Share খুলে Add to Home Screen বাছুন।',
      'Open as Web App দেখা গেলে চালু করে Add চাপুন।',
    ],
  ],
  [
    'Android',
    [
      'ব্রাউজারের মেনু খুলুন।',
      'Add to Home screen বা Install app বাছুন।',
      'Install নিশ্চিত করে হোম স্ক্রিনের আইকন থেকে Mise খুলুন।',
    ],
  ],
] as const)
  test(
    'Bangla installation guidance keeps the browser action names on ' +
      platform,
    async ({ page }) => {
      await page.addInitScript(
        (platform) =>
          Object.defineProperty(navigator, 'userAgent', {
            configurable: true,
            value: 'Mozilla/5.0 (' + platform + ')',
          }),
        platform,
      );
      const guide = await banglaInstallSteps(page);
      await expect(guide.locator('li')).toHaveText([...instructions]);
      await expect(guide.getByRole('button')).toHaveCount(0);
    },
  );

test('Bangla installation guidance follows the actual browser prompt and keeps manual steps offline', async ({
  page,
  context,
}, info) => {
  test.setTimeout(100000);
  page.setDefaultTimeout(15000);
  const guide = await banglaInstallSteps(page),
    install = page.getByRole('button', {
      name: 'এই ডিভাইসে ইনস্টল করুন',
      exact: true,
    });
  const steps = [
    'Chrome বা Edge-এ Mise খুলুন।',
    'ঠিকানার বারে ইনস্টল আইকন বা ব্রাউজারের মেনুতে Install app বাছুন।',
    'Install নিশ্চিত করে অ্যাপের আইকন থেকে Mise খুলুন।',
  ];
  await expect(guide.locator('li')).toHaveText(steps);
  expect(await offerInstall(page, 'dismissed')).toBe(true);
  await install.click();
  await expect(guide.getByRole('status')).toHaveText(
    'পরে ব্রাউজারের ইনস্টল অপশন থেকে ইনস্টল করতে পারবেন।',
  );
  await expect(install).toHaveCount(0);
  async function review(name: string) {
    for (const width of [360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
      if (name === 'bn-install-start') {
        const next = await page
          .locator('.onboarding-actions button[type=submit]')
          .boundingBox();
        const restore = await page
          .getByRole('button', { name: 'ব্যাকআপ ফিরিয়ে আনুন', exact: true })
          .boundingBox();
        if (!next || !restore)
          throw Error('Both setup actions must be visible.');
        expect(restore.y - next.y - next.height).toBeGreaterThanOrEqual(8);
      }
      await expect(
        page.locator(
          name === 'bn-install-start'
            ? '.onboarding-install ol'
            : '.pwa-install ol',
        ),
      ).toHaveCSS('list-style-type', 'decimal');
      await accessible(page);
      await info.attach(name + '-' + width, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
    }
  }
  await review('bn-install-start');
  await page.getByRole('radio', { name: /^মুদি দোকান/ }).check();
  const next = page.getByRole('button', { name: 'এগিয়ে যান', exact: true });
  await next.click();
  await page.getByRole('radio', { name: /^বাংলাদেশ/ }).check();
  await next.click();
  await page.getByLabel('দোকানের নাম', { exact: true }).fill('Install test');
  await page.getByLabel('ফোন নম্বর', { exact: true }).fill('০১৭১২৩৪৫৪৮২');
  await page.getByRole('button', { name: 'Mise খুলুন', exact: true }).click();
  await expect(page.locator('.today-page')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await controlled(page);
  await context.setOffline(true);
  await page.goto('app/settings/device');
  const panel = page.locator('.pwa-install'),
    status = panel.getByRole('status');
  await expect(panel.locator('li')).toHaveText(steps);
  await offerInstall(page, 'accepted', true);
  await install.click();
  await expect(status).toHaveText(
    'ব্রাউজারের Install বা Add to Home Screen অপশন ব্যবহার করুন।',
  );
  await expect(panel.locator('li')).toHaveText(steps);
  await review('bn-install-device');
  await offerInstall(page, 'accepted');
  await install.click();
  await expect(status).toHaveText(
    'ইনস্টলের অনুরোধ করা হয়েছে। ব্রাউজারে দেখানো ধাপগুলো শেষ করুন।',
  );
  await expect(panel.locator('.device-state')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(panel.locator('.device-state')).toHaveText(
    'এই ডিভাইসে ইনস্টল করা আছে',
  );
  await expect(status).toHaveText('এই ডিভাইসে Mise ইনস্টল হয়েছে।');
  await expect(panel.locator('li')).toHaveCount(0);
  await expect(install).toHaveCount(0);
});
