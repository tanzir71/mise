/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { LocalStore } from './data/local-store';
import { captureDatabaseInbox } from './data/inbox';
import { receiveSharedRequest } from './data/share-target';
import { claimOwnerClient, ownerWorkerRequest } from './pwa-control-worker';
import {DeskCache} from './data/desk-cache';
import {deskPushSource} from './data/desk-browser-push';
import {createNotificationWorker} from './notification-worker';
import {ocrAssetForUrl,verifiedOcrAsset} from './ocr/assets';

declare const self:ServiceWorkerGlobalScope & {__WB_MANIFEST:(string|{url:string;revision?:string|null})[]};
const base=new URL(self.registration.scope).pathname;
async function deskWork(work:(worker:ReturnType<typeof createNotificationWorker>)=>Promise<void>){
 const native=new LocalStore(`mise-local:${base}`),cache=new DeskCache(base);
 try{const worker=createNotificationWorker({origin:self.location.origin,base,native,cache,source:async()=>{const subscription=await self.registration.pushManager.getSubscription();return subscription?deskPushSource(subscription):null;},show:(title,options)=>self.registration.showNotification(title,options),notifications:()=>self.registration.getNotifications(),windows:()=>self.clients.matchAll({type:'window',includeUncontrolled:false}),open:url=>self.clients.openWindow(url)});await work(worker);}finally{native.close();cache.close();}
}
self.addEventListener('push',event=>{let data:unknown;try{data=event.data?.json();}catch{return;}event.waitUntil(deskWork(worker=>worker.push(data)).catch(()=>{/* Inbox remains the manual fallback. */}));});
self.addEventListener('notificationclick',event=>{event.waitUntil(deskWork(worker=>worker.click(event.notification)).catch(()=>{event.notification.close();}));});
clientsClaim();cleanupOutdatedCaches();precacheAndRoute(self.__WB_MANIFEST);
registerRoute(({url})=>!!ocrAssetForUrl(url,base,self.location.origin),async({url})=>{
 try{return await verifiedOcrAsset(ocrAssetForUrl(url,base,self.location.origin)!,base,self.location.origin);}
 catch{return new Response('On-device reader unavailable. Enter the saved image details by hand.',{status:503,headers:{'Content-Type':'text/plain'}});}
});
registerRoute(new NavigationRoute(createHandlerBoundToURL(`${base}index.html`),{denylist:[new RegExp('^'+base.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'[so](?:/|$)')]}));
registerRoute(({url,request})=>url.origin===self.location.origin&&url.pathname===`${base}inbox/receive`&&request.mode==='navigate'&&request.destination==='document',async({request})=>{
  const store=new LocalStore(`mise-local:${base}`);
  try{return await receiveSharedRequest(request,base,input=>captureDatabaseInbox(store,input));}finally{store.close();}
},'POST');
// Updating an open form still requires the owner's explicit Reload action.
self.addEventListener('message',event=>{
  if (!event.source || !('id' in event.source)) return;
  const id = event.source.id, origin = self.location.origin;
  switch (event.data?.type) {
    case 'MISE_CLAIM_CLIENT':
      event.waitUntil(claimOwnerClient(self.clients,id,origin,base));
      break;
    case 'SKIP_WAITING':
      event.waitUntil(ownerWorkerRequest(self.clients,id,origin,base,() => self.skipWaiting(),'update'));
      break;
    case 'MISE_DESK_RECHECK':
      event.waitUntil(ownerWorkerRequest(self.clients,id,origin,base,() => deskWork(worker=>worker.recheck())));
      break;
  }
});
