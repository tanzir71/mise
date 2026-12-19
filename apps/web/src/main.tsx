import { VisitorMessage } from './VisitorMessage';
import {interfaceLanguage,prepareInterface,ui} from './interface-language';
import { CustomerLinksContext,PublicOrdersContext,CustomerCheckoutContext,CustomerKhataContext } from './customer-links-context';
import React, { lazy, Suspense } from 'react';
import {StaffTeamContext,StaffGroupContext} from './staff-context';
import {OwnerTasksContext} from './owner-tasks-context';
import {StartServiceContext} from './start-service-context';
import {ActivityContext,OperatorContext,AgentSetupContext,BuiltinChecksContext} from './activity-context';
import {LiveStoreContext} from './live-store-context';
import {OcrContext,VisionContext} from './ocr-context';
import {PaymentTextContext} from './payment-text-context';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import '@mise/ui/tokens.css';
import './style.css';
import './app-install';
import '@mise/ui/fonts.css';
import '@mise/ui/primitives.css';
import { flagEnabled } from '@mise/core/flags';
import { GuestsContext,HandoffContext,PerformanceContext,PlanningContext,ShopDispatchContext } from './handoff-context';

const WhatsNew = lazy(() => import('./WhatsNew'));

const StaffLinkView=lazy(()=>import('./StaffLinkView').then(module=>({default:module.StaffLinkView})));
const CustomerLinkView=lazy(()=>import('./CustomerLinkView').then(module=>({default:module.CustomerLinkView})));
const customerPath=location.pathname.startsWith(import.meta.env.BASE_URL)&&/^(?:[tk]|me)(?:\/|$)/i.test(location.pathname.slice(import.meta.env.BASE_URL.length));
const Gallery = lazy(() => import('./Gallery').then(module => ({ default: module.Gallery })));
// The normal workspace boundary is inside LocalApp. A failed import happens
// before it mounts, so keep the recovery UI in the entry bundle.
function StartupRecovery() {
  return <main className="coming-soon startup-recovery">
    <h1>{ui("Mise couldn’t open this screen.")}</h1>
    <p role="alert">{ui("A file needed to open Mise is unavailable. Reconnect and reload. Keep this browser’s site data so your saved work stays on this device.")}</p>
    <button type="button" className="button button-primary" onClick={() => location.reload()}>{ui("Reload")}</button>
  </main>;
}
function ownerScreen<Props extends object>(load: () => Promise<React.ComponentType<Props>>) {
  return lazy(async (): Promise<{default: React.ComponentType<Props>}> => {
    try { return {default: await load()}; }
    catch { return {default: StartupRecovery}; }
  });
}
const LocalApp = ownerScreen(() => import('./LocalApp').then(module => module.LocalApp));
const SharedScreen=lazy(()=>import('./SharedScreen').then(module=>({default:module.SharedScreen})));
const ScreenProfileGuard = ownerScreen(() => import('./ScreenProfileGuard').then(module => module.ScreenProfileGuard));
const OwnerTaskRecovery=lazy(()=>import('./OwnerTaskRecovery').then(module=>({default:module.OwnerTaskRecovery})));
const UrgentInboxCleanup=lazy(()=>import('./UrgentInboxCleanup').then(module=>({default:module.UrgentInboxCleanup})));
const DeskNotificationCleanup=lazy(()=>import('./DeskNotificationCleanup').then(module=>({default:module.DeskNotificationCleanup})));
let screenSetupHash='',screenLinkBlocked=false;
if((location.pathname===import.meta.env.BASE_URL+'screen'||location.pathname.startsWith(import.meta.env.BASE_URL+'screen/'))&&location.hash){
  const original=location.hash;try{history.replaceState(history.state,'',location.pathname+location.search);screenSetupHash=original;}catch{screenLinkBlocked=true;}
}

const base = import.meta.env.DEV ? (import.meta.env.VITE_LANDING_ORIGIN || `http://127.0.0.1:4321${import.meta.env.BASE_URL.replace(/app\/$/, '')}`) : import.meta.env.BASE_URL.replace(/app\/$/, '');
const markUrl = `${import.meta.env.BASE_URL}mise-mark.svg`;
let storedFlags = '';
try { if(!customerPath)storedFlags = localStorage.getItem('mise.flags') || ''; } catch { /* The gallery remains opt-in without storage. */ }
const showGallery = flagEnabled('uiGallery', location.search, storedFlags);
const showLocalApp = flagEnabled('localApp', location.search, storedFlags);
const showCounter = flagEnabled('counter', location.search, storedFlags);
const showKhata = flagEnabled('khata', location.search, storedFlags);
const showOrders = flagEnabled('orders', location.search, storedFlags);
const showStock = flagEnabled('stock', location.search, storedFlags);
const showToday = flagEnabled('today', location.search, storedFlags);
const showExports = flagEnabled('exports', location.search, storedFlags);
const showPwa = flagEnabled('pwa', location.search, storedFlags);
const showShopLinks = flagEnabled('shopLinks', location.search, storedFlags);
const showPasteOrders = flagEnabled('pasteOrders', location.search, storedFlags);
const showQrPosters = flagEnabled('qrPosters', location.search, storedFlags);
const showPerformance=flagEnabled('performance',location.search,storedFlags);
const showGuests=!customerPath&&flagEnabled('guests',location.search,storedFlags);
const showPlan=!customerPath&&flagEnabled('planning',location.search,storedFlags);
const showShopDispatch=!customerPath&&flagEnabled('shopDispatch',location.search,storedFlags);
const showHandoffs = flagEnabled('handOffs', location.search, storedFlags);
const showShareTarget=flagEnabled('shareTarget',location.search,storedFlags);
const showOcr=flagEnabled('ocr',location.search,storedFlags);
const showVision=showOcr&&!customerPath&&flagEnabled('visionRead',location.search,storedFlags);
const showPaymentText=flagEnabled('paymentText',location.search,storedFlags);
const showCustomerLinks=flagEnabled('customerLinks',location.search,storedFlags);
const showCustomerKhata=flagEnabled('customerKhata',location.search,storedFlags);
const showPublicOrders=flagEnabled('publicOrders',location.search,storedFlags);
const showStaffTeam=flagEnabled('staffTeam',location.search,storedFlags);
const showStaffGroup=showStaffTeam&&flagEnabled('staffGroup',location.search,storedFlags);
const AgentConsole=lazy(()=>import('./AgentConsole'));
const showAgentConsole=!customerPath&&flagEnabled('agentConsole',location.search,storedFlags);
const showAgentSetup=!customerPath&&flagEnabled('agentSetup',location.search,storedFlags);
const showChecks=!customerPath&&flagEnabled('builtinChecks',location.search,storedFlags);
const showOperator=showChecks||showAgentSetup||(!customerPath&&flagEnabled('operatorControl',location.search,storedFlags));
const showOwnerTasks=showOperator||flagEnabled('ownerTasks',location.search,storedFlags);
const showActivity=showOperator||flagEnabled('activityLog',location.search,storedFlags);
if(showActivity&&!customerPath)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(storedFlags||'{}'),activityLog:true}));}catch{/* The preview still works for this visit. */}
const showLiveStore=flagEnabled('liveStore',location.search,storedFlags);
const showCloudSync=flagEnabled('cloudSync',location.search,storedFlags);
const showKitchenScreen=flagEnabled('kitchenScreen',location.search,storedFlags);
const showKitchenAlarms=flagEnabled('kitchenAlarms',location.search,storedFlags);
const showStartService=!customerPath&&flagEnabled('startService',location.search,storedFlags);
const showDeviceAccess=showStartService||showStaffTeam||showKitchenScreen||flagEnabled('deviceAccess',location.search,storedFlags);
const showCloudSetup=showVision||(!customerPath&&(showCustomerLinks||showCustomerKhata||showPublicOrders||showStaffTeam||showLiveStore||showOwnerTasks))||showKitchenAlarms||showDeviceAccess||showCloudSync||flagEnabled('cloudSetup',location.search,storedFlags);
const phoneVisit=location.pathname===import.meta.env.BASE_URL+'screen/check-in'||screenSetupHash.startsWith('#mise-check-in=');
if(showCloudSetup&&!customerPath&&!phoneVisit)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(storedFlags||'{}'),cloudSetup:true,...(showCustomerLinks?{customerLinks:true}:{}),...(showPublicOrders?{publicOrders:true}:{}),...(showCustomerKhata?{customerKhata:true}:{}),...(showStaffTeam?{staffTeam:true}:{}),...(showStaffGroup?{staffGroup:true}:{}),...(showStartService?{startService:true}:{}),...(showLiveStore?{liveStore:true}:{}),...(showOperator?{operatorControl:true}:{}),...(showAgentSetup?{agentSetup:true}:{}),...(showChecks?{builtinChecks:true}:{}),...(showActivity?{activityLog:true}:{}),...(showOwnerTasks?{ownerTasks:true}:{}),...(showDeviceAccess?{deviceAccess:true}:{}),...(showCloudSync?{cloudSync:true}:{}),...(showKitchenScreen?{kitchenScreen:true}:{}),...(showKitchenAlarms?{kitchenAlarms:true}:{})}));}catch{/* The current visit retains its explicit opt-in. */}
if(showShareTarget&&!customerPath){
  const manifest=document.querySelector<HTMLLinkElement>('link[rel=manifest]');if(manifest)manifest.href=`${import.meta.env.BASE_URL}manifest-share.webmanifest`;
  try{const flags=JSON.parse(localStorage.getItem('mise.flags')||'{}');localStorage.setItem('mise.flags',JSON.stringify({...flags,shareTarget:true}));}catch{/* The incoming share URL retains the opt-in when storage is unavailable. */}
}

if(showOcr&&!customerPath)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(localStorage.getItem('mise.flags')||'{}'),ocr:true,...(showVision?{visionRead:true}:{})}));}catch{/* This visit keeps its explicit opt-in. */}

if(showPaymentText&&!customerPath)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(localStorage.getItem('mise.flags')||'{}'),paymentText:true}));}catch{/* This visit retains its explicit opt-in. */}

if(showPerformance&&!customerPath)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(localStorage.getItem('mise.flags')||'{}'),performance:true}));}catch{/* Keep this explicit visit. */}
if(showGuests)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(localStorage.getItem('mise.flags')||'{}'),guests:true}));}catch{/* Keep this explicit visit. */}
if(showPlan)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(localStorage.getItem('mise.flags')||'{}'),planning:true}));}catch{/* Keep this explicit visit. */}
if(showShopDispatch)try{localStorage.setItem('mise.flags',JSON.stringify({...JSON.parse(localStorage.getItem('mise.flags')||'{}'),shopDispatch:true}));}catch{/* This visit keeps its explicit opt-in. */}

function ComingSoon() {
  return <main className="coming-soon"><a href={`${base}bd/`} className="wordmark"><img src={markUrl} width="36" height="36" alt="" />mise</a><p className="eyebrow">{ui("A CALMER SHIFT IS COMING")}</p><h1>{ui("Your next shift,")}<br />{ui("a little more in order.")}</h1><p>{ui("The Mise app is coming soon. We’re starting with a useful, offline app for your counter, orders, stock and khata.")}</p><p>{ui("No account is needed yet. The product pages preview the full roadmap.")}</p><div className="actions"><a className="button button-primary" href={`${base}bd/`}>{ui("Explore Mise →")}</a><a className="button button-secondary" href={`${base}setup/`}>{ui("Setup and downloads")}</a></div><Link to="/whats-new">{ui("What’s new")}</Link></main>;
}

function ScreenUnavailable(){return <main className="coming-soon"><h1>{ui("Shared screen setup is unavailable.")}</h1><p>{ui("Open the complete setup link from the owner to continue.")}</p><Link to="/">{ui("Back to Mise")}</Link></main>;}

void prepareInterface().then(() => {
  if (!customerPath) document.documentElement.lang = interfaceLanguage;
  createRoot(document.getElementById('root')!).render(<React.StrictMode><PaymentTextContext.Provider value={showPaymentText&&!customerPath}><OcrContext.Provider value={showOcr&&!customerPath}><VisionContext.Provider value={showVision}><OwnerTasksContext.Provider value={showOwnerTasks&&!customerPath}><StartServiceContext.Provider value={showStartService}><BuiltinChecksContext.Provider value={showChecks}><AgentSetupContext.Provider value={showAgentSetup}><OperatorContext.Provider value={showOperator}><ActivityContext.Provider value={showActivity&&!customerPath}><LiveStoreContext.Provider value={showLiveStore&&!customerPath}><PerformanceContext.Provider value={showPerformance}><GuestsContext.Provider value={showGuests}><PlanningContext.Provider value={showPlan}><ShopDispatchContext.Provider value={showShopDispatch}><HandoffContext.Provider value={showHandoffs}><CustomerLinksContext.Provider value={showCustomerLinks&&!customerPath}><CustomerKhataContext.Provider value={showCustomerKhata}><PublicOrdersContext.Provider value={showPublicOrders&&!customerPath}><CustomerCheckoutContext.Provider value={showPublicOrders&&customerPath}><StaffTeamContext.Provider value={showStaffTeam&&!customerPath}><StaffGroupContext.Provider value={showStaffGroup&&!customerPath}><BrowserRouter basename={import.meta.env.BASE_URL}><Routes>{showAgentConsole?<Route path="/agent" element={<Suspense fallback={<main className="coming-soon" aria-busy="true">{ui("Opening agent console…")}</main>}><AgentConsole/></Suspense>}/>:null}{showOwnerTasks&&!customerPath?<Route path="/settings/tasks/recovery" element={<Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening saved task requests…")}</p></main>}><ScreenProfileGuard><OwnerTaskRecovery key="task"/></ScreenProfileGuard></Suspense>}/>:null}{showOwnerTasks&&!customerPath?<Route path="/settings/payments/recovery" element={<Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening saved payment requests…")}</p></main>}><ScreenProfileGuard><OwnerTaskRecovery key="payment" kind="payment"/></ScreenProfileGuard></Suspense>}/>:null}{showOwnerTasks&&!customerPath?<Route path="/settings/notifications/urgent-cleanup" element={<Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening original alert setups…")}</p></main>}><ScreenProfileGuard><UrgentInboxCleanup/></ScreenProfileGuard></Suspense>}/>:null}<Route path="/me/*" element={showStaffTeam?<Suspense fallback={<VisitorMessage kind="staff"/>}><StaffLinkView/></Suspense>:<VisitorMessage kind="invalidStaff"/>}/><Route path="/t/*" element={showCustomerLinks?<Suspense fallback={<VisitorMessage kind="customer"/>}><CustomerLinkView/></Suspense>:<VisitorMessage kind="invalidCustomer"/>}/><Route path="/k/*" element={showCustomerLinks?<Suspense fallback={<VisitorMessage kind="customer"/>}><CustomerLinkView/></Suspense>:<VisitorMessage kind="invalidCustomer"/>}/>{(showKitchenAlarms||showOwnerTasks)?<Route path="/settings/notifications/cleanup" element={<Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening saved notification setups…")}</p></main>}><ScreenProfileGuard><DeskNotificationCleanup/></ScreenProfileGuard></Suspense>}/>:null}<Route path="/screen/*" element={showDeviceAccess&&!screenLinkBlocked?<Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening screen setup…")}</p></main>}><SharedScreen setupHash={screenSetupHash} kitchenEnabled={showKitchenScreen} staffEnabled={showStaffTeam}/></Suspense>:<ScreenUnavailable/>}/><Route path="/whats-new" element={<Suspense fallback={<p aria-busy="true">{ui("Loading updates…")}</p>}><WhatsNew /></Suspense>} />{showGallery && <Route path="/_ui" element={<Suspense fallback={<p>{ui("Loading UI gallery…")}</p>}><Gallery /></Suspense>} />}<Route path="*" element={<Suspense fallback={<main className="coming-soon" aria-busy="true"><p>{ui("Opening Mise…")}</p></main>}><ScreenProfileGuard>{showLocalApp?<LocalApp kitchenAlarmsEnabled={showKitchenAlarms} deviceAccessEnabled={showDeviceAccess} counterEnabled={showCounter} khataEnabled={showKhata} ordersEnabled={showOrders} stockEnabled={showStock} todayEnabled={showToday} exportsEnabled={showExports} pwaEnabled={showPwa} shopLinksEnabled={showShopLinks} pasteOrdersEnabled={showPasteOrders} qrPostersEnabled={showQrPosters} shareTargetEnabled={showShareTarget} cloudSetupEnabled={showCloudSetup} cloudSyncEnabled={showCloudSync}/>:<ComingSoon/>}</ScreenProfileGuard></Suspense>} /></Routes></BrowserRouter></StaffGroupContext.Provider></StaffTeamContext.Provider></CustomerCheckoutContext.Provider></PublicOrdersContext.Provider></CustomerKhataContext.Provider></CustomerLinksContext.Provider></HandoffContext.Provider></ShopDispatchContext.Provider></PlanningContext.Provider></GuestsContext.Provider></PerformanceContext.Provider></LiveStoreContext.Provider></ActivityContext.Provider></OperatorContext.Provider></AgentSetupContext.Provider></BuiltinChecksContext.Provider></StartServiceContext.Provider></OwnerTasksContext.Provider></VisionContext.Provider></OcrContext.Provider></PaymentTextContext.Provider></React.StrictMode>);
});
