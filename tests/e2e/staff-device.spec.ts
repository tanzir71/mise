import {expect,test,type Page} from '@playwright/test';
import {createHash} from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import {installStaffDevice,startStaffDeviceService} from '../fixtures/install-staff-device.mjs';
import type {startStaffDeviceService as Factory} from '../fixtures/staff-device-service';
let service:Awaited<ReturnType<typeof Factory>>;
test.beforeAll(async()=>{service=await startStaffDeviceService();});test.afterAll(async()=>{await service?.close();});
async function signIn(page:Page,name='Karim Uddin'){
 await page.getByRole('combobox',{name:'Your name',exact:true}).selectOption({label:name});await page.getByLabel('Four-digit PIN',{exact:true}).fill('0042');await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Open my shift',exact:true})).toBeVisible();
}
async function boot(page:Page,signed=false){const source=await service.prepare(signed);await page.goto('app/screen/attendance?flags=staffTeam,kitchenScreen');await installStaffDevice(page);await page.evaluate(source=>window.miseStaffDeviceTest.initialize(source),source);await page.reload();if(!signed)await signIn(page);else await expect(page.getByRole('button',{name:'Open my shift',exact:true})).toBeVisible();await installStaffDevice(page);return source;}
async function mine(page:Page){await page.getByRole('button',{name:'My shift',exact:true}).click();await expect(page.getByRole('heading',{name:'Karim Uddin · Kitchen',exact:true})).toBeVisible();}

async function phoneLink(page:Page,signed=false) {
 const source=await service.prepare(signed);
 if(!('credential' in source))throw Error('Missing test enrollment');
 await page.goto('app/screen/check-in?flags=staffTeam');
 await expect(page.getByRole('heading',{name:'Open the paired browser'})).toBeVisible();
 await installStaffDevice(page);
 await page.evaluate(value=>window.miseStaffDeviceTest.initialize(value),source);
 const site=new URL('../',page.url()).href, {device,connection}=source.credential;
 const digest=(...parts:string[])=>createHash('sha256').update(parts.join('\0')).digest('hex');
 const screen=digest('mise-screen-v1',site,device.id,device.outletId);
 const visit='0'.repeat(26);
 return site+'screen/check-in?flags=staffTeam&visit='+visit+'#mise-check-in='+
   digest('mise-check-in-v1',visit,screen,connection.apiUrl,connection.publishableKey);
}

for (const width of [360,390,768,1024,1440]) test(`order phone requires a new PIN and an explicit attendance tap at ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:width===390?844:960});
 const review=async(name:string)=>{
  await page.evaluate(()=>document.fonts.ready);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
  await info.attach(name,{body:await page.screenshot({animations:'disabled'}),contentType:'image/png'});
 };
 const url=await phoneLink(page),before=await service.inspect();
 await page.goto(url);
 await expect(page.getByRole('heading',{name:'Check in for your shift'})).toBeVisible();
 expect(new URL(page.url()).hash).toBe('');
 await review('phone-pin');
 await page.getByRole('combobox',{name:'Your name',exact:true}).selectOption({label:'Karim Uddin'});
 await page.getByLabel('Four-digit PIN',{exact:true}).fill('0042');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Karim Uddin · Kitchen'})).toBeVisible();
 await review('my-shift');
 expect(await service.inspect()).toEqual(before);
 await page.getByRole('button',{name:'I’m here',exact:true}).click();
 await expect(page.getByRole('heading',{name:'On duty',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Who’s here',exact:true}).click();
 await expect(page.locator('.staff-device-person').filter({hasText:'Karim Uddin'})).toContainText('On duty');
 await review('shift-board');
 await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 await expect(page.getByRole('heading',{name:'Use your own PIN'})).toBeVisible();
 await expect(page.getByText('Karim Uddin')).toHaveCount(0);
 await page.goto('app/screen/attendance?flags=staffTeam,kitchenScreen');
 await expect(page.getByRole('heading',{name:'Use your own PIN'})).toBeVisible();
 await expect(page.getByText('Karim Uddin')).toHaveCount(0);
 expect(await service.inspect()).toEqual({...before,checkIns:before.checkIns+1,originals:1});
});

test('wrong or scrubbed phone links never open inherited staff data or call the backend',async({page})=>{
 const url=await phoneLink(page,true),before=await service.inspect();
 const calls:string[]=[];
 page.on('request',request=>{if(request.url().startsWith(service.apiUrl+'/'))calls.push(request.method());});
 await page.goto(url.slice(0,-64)+'e'.repeat(64));
 await expect(page.getByRole('heading',{name:'Open the paired browser'})).toBeVisible();
 await expect(page.getByText('Karim Uddin')).toHaveCount(0);
 await expect(page.getByLabel('Four-digit PIN')).toHaveCount(0);
 await page.reload();
 await expect(page.getByRole('heading',{name:'Open the paired browser'})).toBeVisible();
 expect(calls).toEqual([]);
 expect(await service.inspect()).toEqual(before);
});

test('a matching phone still needs explicit sign-out before using another PIN',async({page})=>{
 const url=await phoneLink(page,true),before=await service.inspect();
 await page.goto(url);
 await expect(page.getByRole('heading',{name:'Use your own PIN'})).toBeVisible();
 await expect(page.getByText('Karim Uddin')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'My shift'})).toHaveCount(0);
 await page.getByRole('button',{name:'Sign out and use my PIN'}).click();
 await expect(page.getByRole('heading',{name:'Check in for your shift'})).toBeVisible();
 await expect(page.getByLabel('Four-digit PIN')).toHaveValue('');
 await page.getByRole('combobox',{name:'Your name',exact:true}).selectOption({label:'Jamal Mia'});
 await page.getByLabel('Four-digit PIN',{exact:true}).fill('0042');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Jamal Mia · Rider'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Karim Uddin · Kitchen'})).toHaveCount(0);
 expect(await service.inspect()).toEqual(before);
});

test('unpaired phone browsers offer shared screen setup and never ask for an owner account',async({page})=>{
 await page.goto('app/screen/check-in?flags=staffTeam');
 await expect(page.getByRole('link',{name:'Set up this screen'})).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('mise.flags'))).toBeNull();
 await expect(page.getByLabel('Four-digit PIN')).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Open the paired browser'})).toBeVisible();
 await page.getByRole('link',{name:'Set up this screen'}).click();
 await expect(page.getByRole('heading',{name:'Turn this device into a shared screen'})).toBeVisible();
});
test('shared attendance navigation opens personal preparation recovery independently of the board',async({page})=>{
 await boot(page);await page.getByRole('button',{name:'My saved taps',exact:true}).click();await expect(page.getByRole('heading',{name:'My saved taps',exact:true})).toBeVisible();await expect(page.getByText('No saved preparation taps for your PIN on this screen.',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Got it',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'My shift',exact:true}).click();await expect(page.getByRole('heading',{name:'Karim Uddin · Kitchen',exact:true})).toBeVisible();
});
test('own PIN, arrival and departure update the actual shared roster without an owner workspace or financial effects',async({page})=>{
 await boot(page);const before=await service.inspect();await mine(page);await page.getByRole('button',{name:'I’m here',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('This original tap was recorded.');await expect(page.getByRole('heading',{name:'On duty',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Who’s here',exact:true}).click();await expect(page.locator('.staff-device-person').filter({hasText:'Karim Uddin'})).toContainText('On duty');await mine(page);await page.getByRole('button',{name:'Leaving',exact:true}).click();await expect(page.getByRole('heading',{name:'Not on duty',exact:true})).toBeVisible();
 expect(await service.inspect()).toMatchObject({checkIns:before.checkIns+2,originals:2,financial:0});expect((await page.evaluate(()=>indexedDB.databases())).every(d=>!d.name?.startsWith('mise-local'))).toBe(true);
});
test('a lost reply recovers the exact original from native storage after a real reload',async({page})=>{
 await boot(page);await mine(page);service.loseNextSubmit();await page.getByRole('button',{name:'I’m here',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('unconfirmed');const original=(await page.evaluate(()=>window.miseStaffDeviceTest.inspect())).attendance!.actions.at(-1)!;
 await page.reload();await page.getByRole('button',{name:'My shift',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText(original.intent.id);await page.getByRole('button',{name:'Check saved tap',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('This original tap was recorded.');await installStaffDevice(page);expect((await page.evaluate(()=>window.miseStaffDeviceTest.inspect())).attendance!.actions.at(-1)!.intent).toEqual(original.intent);expect((await service.inspect()).originals).toBe(1);
});
test('offline closure survives reload and fences a delayed original without recording a departure',async({page,context})=>{
 await boot(page,true);await mine(page);const before=await service.inspect();await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));await context.setOffline(true);await page.getByRole('button',{name:'Leaving',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('unconfirmed');await page.getByRole('button',{name:'Close unfinished tap',exact:true}).click();
 await expect.poll(async()=>(await page.evaluate(()=>window.miseStaffDeviceTest.inspect())).attendance!.actions.at(-1)!.closeRequested).toBe(true);
 const original=(await page.evaluate(()=>window.miseStaffDeviceTest.inspect())).attendance!.actions.at(-1)!;await page.reload();await page.getByRole('button',{name:'My shift',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText(original.intent.id);await context.setOffline(false);await page.getByRole('button',{name:'Close unfinished tap',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('This unfinished tap was closed.');expect(await service.submitOriginal(original.intent)).toMatchObject({state:'closed'});expect((await service.inspect()).checkIns).toBe(before.checkIns);
});
test('a later PIN retains the old member’s original for inspection or closure, with no automatic resubmit',async({page,context})=>{
 await boot(page);await mine(page);await context.setOffline(true);await page.getByRole('button',{name:'I’m here',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('unconfirmed');const original=(await page.evaluate(()=>window.miseStaffDeviceTest.inspect())).attendance!.actions.at(-1)!;await context.setOffline(false);await page.getByRole('button',{name:'Sign out',exact:true}).click();await signIn(page);await mine(page);await expect(page.getByLabel('Saved original tap')).toContainText(original.intent.id);await expect(page.getByRole('button',{name:'Retry saved tap',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'Close unfinished tap',exact:true}).click();await expect(page.getByLabel('Saved original tap')).toContainText('This unfinished tap was closed.');
});
test('switching to a rider requires their PIN and exposes no former member original or kitchen work',async({page})=>{
 await boot(page);await page.getByRole('button',{name:'Sign in as Jamal Mia',exact:true}).click();await expect(page.getByRole('combobox',{name:'Your name',exact:true})).toHaveValue('00000000000000000000000104');await signIn(page,'Jamal Mia');await expect(page.getByRole('button',{name:'Kitchen',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'My shift',exact:true}).click();await expect(page.getByRole('heading',{name:'Jamal Mia · Rider',exact:true})).toBeVisible();await expect(page.getByLabel('Saved original tap')).toHaveCount(0);
});
test('actual manager attendance refreshes the roster while manual notes create no attendance',async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('blocked');}}}));await boot(page);const before=await service.inspect();await page.getByRole('button',{name:'Late',exact:true}).click();await expect(page.getByRole('textbox',{name:'Note for manual copy',exact:true})).toBeVisible();await expect(page.getByRole('textbox',{name:'Note for manual copy',exact:true})).toBeFocused();await page.getByRole('button',{name:'I told the manager',exact:true}).click();expect(await service.inspect()).toEqual(before);await service.manualArrival();await expect(page.locator('.staff-device-person').filter({hasText:'Jewel'})).toContainText('On duty');
});
for(const width of [360,390,768,1024,1440])test(`shared board and own shift fit ${width}px and meet AA`,async({page})=>{
 await page.setViewportSize({width,height:960});await boot(page,true);await page.evaluate(()=>document.fonts.ready);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
 const geometry=await page.locator('.staff-device-person .staff-device-presence img').first().evaluate(img=>({w:img.getBoundingClientRect().width,h:img.getBoundingClientRect().height}));expect(geometry).toEqual({w:12,h:12});await mine(page);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
});
