import {ui,bangla} from './interface-language';
import {useEffect,useRef,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {Button,Card} from '@mise/ui/primitives.tsx';
import {MiseIcon} from '@mise/ui/MiseIcon.tsx';
import {defaultMarket} from '@mise/core/packs';
import {backupTableNames} from '@mise/core/backup-tables';
import {cloudConnectionStorageKey,readCloudConnection,saveCloudConnection,type CloudConnection} from '@mise/core/cloud-connection';
import {parseScopeRecoverySession} from '@mise/core/scope-recovery';
import {ConnectionForm,PhoneSignIn} from './CloudAuthForms';
import {db} from './data/db';
import {getPhoneAuth,forgetPhoneAuth,type PhoneAuth,type PhoneAuthState} from './data/phone-auth';
import {scopeRecoveryAuthScope,reviewScopeRecovery,applyReviewedScopeRecovery,activateScopeRecovery,pauseScopeRecovery,continueRecoveryOffline,scopeRecoveryProblem,type ScopeRecoveryOptions} from './data/cloud-scope-recovery';
import {readCanonicalState} from './data/cloud-canonical-state';
import type {ScopeRecoveryReview} from './data/cloud-scope-apply';
import {backupFile,downloadFile} from './data/export-files';
import './cloud-setup.css';

const initialAuth:PhoneAuthState={phase:'checking',phone:null,userId:null,message:'',busy:false,resendAt:0,persistent:true};
const labels:Record<string,string>={payments:ui("Payments"),businesses:ui("Businesses"),outlets:ui("Outlets"),members:ui("Members"),categories:ui("Categories"),items:ui("Items"),events:ui("History"),sales:ui("Sales"),customers:ui("Customers"),creditAccounts:ui("Credit accounts"),creditEntries:ui("Credit history"),orders:ui("Orders"),orderNotes:ui("Order notes"),orderCommunications:ui("Order messages"),orderRefunds:ui("Order refunds"),stockItems:ui("Stock items"),stockMoves:ui("Stock history"),suppliers:ui("Suppliers"),supplierMessages:ui("Supplier messages"),dayClosings:ui("Day closings"),purchases:ui("Purchases"),inboxItems:ui("Inbox sources")};
const messages={auth:ui("Verify the original phone account and connection for this outlet."),retry:ui("This step is unconfirmed. Your saved shop and downloaded changes are kept."),review:ui("Access or saved work changed. Review the current records again before continuing."),integrity:ui("The saved recovery evidence needs review. Keep your original shop copy and backup.")};

/** Shared by the normal sync controls and the locked-operator recovery screen. */
export function CloudRecovery({onBack,onRecovered}:{onBack?:()=>void;onRecovered?:()=>void}){
 const [config,setConfig]=useState<CloudConnection|null>(null),[loaded,setLoaded]=useState(false),[editing,setEditing]=useState(false),[manager,setManager]=useState<PhoneAuth|null>(null),[auth,setAuth]=useState(initialAuth),[online,setOnline]=useState(navigator.onLine),[working,setWorking]=useState<string|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[review,setReview]=useState<ScopeRecoveryReview|null>(null);
 const [authVersion,setAuthVersion]=useState(0);
 const mounted=useRef(false),task=useRef<AbortController|null>(null),base=import.meta.env.BASE_URL;
 const view=useLiveQuery(async()=>{
  const raw=await db.scopeRecoveries.get('active'),session=raw?parseScopeRecoverySession(raw):null,binding=await db.cloudState.get('binding');
  const [business,outlet,read,images]=await Promise.all([binding?db.businesses.get(binding.businessId):undefined,binding?db.outlets.get(binding.outletId):undefined,session?db.syncReads.get(session.readId):undefined,session?db.syncImages.where('readId').equals(session.readId).count():0]);
  return {session,binding,business,outlet,read,images,hasPayments:!!(await db.nativePaymentState.count())};
 });
 const session=view?.session,busy=working!==null||auth.busy,verified=auth.phase==='signed-in',admitted=session?.phase==='admitted',businessId=view?.binding?.businessId;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;task.current?.abort();};},[]);
 useEffect(()=>{
  const read=()=>{try{setConfig(readCloudConnection(localStorage));}catch{setError(messages.auth);}setLoaded(true);};
  const storage=(event:StorageEvent)=>{if(event.key===null||event.key===cloudConnectionStorageKey){task.current?.abort();setReview(null);read();}};
  const network=()=>{setOnline(navigator.onLine);if(!navigator.onLine)task.current?.abort();};
  read();window.addEventListener('storage',storage);window.addEventListener('online',network);window.addEventListener('offline',network);
  return()=>{window.removeEventListener('storage',storage);window.removeEventListener('online',network);window.removeEventListener('offline',network);};
 },[]);
 useEffect(()=>{
  let current=true,unsubscribe:(()=>void)|undefined;setManager(null);setAuth(initialAuth);
  if(config&&businessId)void scopeRecoveryAuthScope(db,config,base).then(scope=>getPhoneAuth(config,scope)).then(value=>{
   if(!current)return;setManager(value);const update=()=>{if(!current)return;const state=value.getSnapshot();setAuth(state);if(['signed-out','offline','closed'].includes(state.phase)){task.current?.abort();setReview(null);}};update();unsubscribe=value.subscribe(update);
  }).catch(()=>{if(current)setError(messages.auth);});
  return()=>{current=false;unsubscribe?.();};
 },[config,businessId,base,authVersion]);
 function options():ScopeRecoveryOptions {
  if(!config||!manager)throw Error(ui("Verify the original connection."));const original=config;
  return {config:original,base,auth:manager,connectionCurrent:()=>{try{return JSON.stringify(readCloudConnection(localStorage))===JSON.stringify(original);}catch{return false;}}};
 }
 async function run(name:string,action:(signal:AbortSignal)=>Promise<void>){
  if(task.current)return;const controller=new AbortController();task.current=controller;setWorking(name);setError('');setNotice('');
  try{await action(controller.signal);}catch(problem){if(mounted.current){setReview(null);setError(controller.signal.aborted?ui("Transfer stopped. Your saved shop and downloaded changes are kept."):messages[scopeRecoveryProblem(problem)]);}}
  finally{if(task.current===controller)task.current=null;if(mounted.current)setWorking(null);}
 }
 function check(forceNew=false){setReview(null);void run('review',async signal=>{const next=await reviewScopeRecovery(db,options(),forceNew,signal);if(mounted.current)setReview(next);});}
 function apply(){if(!review)return;void run('apply',async signal=>{await applyReviewedScopeRecovery(db,review,options(),signal);if(mounted.current){setNotice(ui("The connection is restored. Saved actions will sync with this outlet."));onRecovered?.();}});}
 function resume(){void run('activate',async signal=>{await activateScopeRecovery(db,options(),signal);if(mounted.current)onRecovered?.();});}
 async function pause(cancel=false){task.current?.abort();try{await pauseScopeRecovery(db,cancel);if(mounted.current){setReview(null);setNotice(cancel?ui("Review cancelled. Your saved shop and download are kept."):ui("Review paused. You can resume the saved download."));}}catch{if(mounted.current)setError(messages.review);}}
 function offline(){void run('offline',async()=>{await continueRecoveryOffline(db);if(mounted.current)onRecovered?.();});}
 function backup(original=false){void run('backup',async()=>{const canonical=original?await readCanonicalState(db):null,copy=canonical?.recoveries[0]?.admission.source.working??(await db.readCompleteBackup()).portable;downloadFile(backupFile(copy));if(mounted.current)setNotice(original?ui("The original saved shop copy is ready to keep."):ui("Your complete saved shop backup is ready."));});}
 async function save(value:CloudConnection){try{const saved=saveCloudConnection(localStorage,value);setConfig(saved);setEditing(false);setReview(null);setError('');}catch{setError(ui("Check the project URL and publishable key. Your saved shop is kept."));}}
 const status=working==='review'?ui("Checking access and downloading current records…"):working==='apply'?ui("Applying reviewed changes…"):working==='activate'?ui("Resuming sync…"):admitted?ui("The reviewed records are saved. Resume sync or continue offline."):session?.phase==='paused'?ui("Review paused. Your shop and download are kept."):session?.phase==='ready'?ui("The reviewed connection is saved."):view?.read?bangla ? `${view.read.pages}টি পাতা নামানো হয়েছে · ${view.images}টি মূল ছবি যাচাই হয়েছে` : `${view.read.pages} downloaded pages · ${view.images} original images verified`:ui("Check the current access for this outlet before applying changes.");
 return <section className="cloud-setup cloud-recovery" aria-labelledby="scope-recovery-title">
  <Card className="app-panel">
   <header><MiseIcon name="link" size={20}/><h2 id="scope-recovery-title">{ui("Review this outlet’s access")}</h2></header>
   <p>{ui("Your saved shop stays here while you check the connection. A complete original copy is kept when reviewed changes are applied.")}</p>
   {view?.outlet?<p>{view.business?.name}{view.outlet.name!==view.business?.name?' · '+view.outlet.name:''}</p>:null}
   <p role="status" aria-live="polite">{status}</p>
   {!loaded?<p aria-busy="true">{ui("Reading this device’s connection…")}</p>:!config||editing?<ConnectionForm config={config} saving={busy} onSave={save} onCancel={config?()=>setEditing(false):undefined}/>:<>
    <p className="cloud-preview-note">{ui("Use the original phone account for this outlet. Connection settings stay on this device.")}</p>
    {manager?<PhoneSignIn manager={manager} state={auth} market={view?.business?.marketCode??defaultMarket(Intl.DateTimeFormat().resolvedOptions().timeZone)} online={online} saving={busy} onSignOut={async()=>{setReview(null);await run('sign-out',async()=>{await forgetPhoneAuth();if(mounted.current)setAuthVersion(value=>value+1);});}}/>:<p aria-busy="true">{ui("Checking the original phone sign-in…")}</p>}
    <Button kind="ghost" disabled={busy} onClick={()=>setEditing(true)}>{ui("Review connection settings")}</Button>
   </>}
   {review?<>
    <h3>{ui("Saved here → After review")}</h3>
    {review.before.payments || review.after.payments ? <p>{bangla
      ? 'পেমেন্টের মূল রেকর্ড ও প্রত্যাহারের তথ্য নতুন অনুমতিতে আবার মিলিয়ে দেখা হবে। পর্যালোচনা চালালে কোনো টাকা আবার পাঠানো হবে না।'
      : 'The new access must cover the original payment records and withdrawals. Continuing will not resend money.'}</p>:null}
    <dl className="cloud-review-counts">{backupTableNames.map(table=><div key={table}><dt>{labels[table]}</dt><dd>{review.before[table].toLocaleString(bangla?'bn-BD':'en')} → {review.after[table].toLocaleString(bangla?'bn-BD':'en')}</dd></div>)}</dl>
    <p>{review.pending} {ui("saved")} {review.pending===1?ui("action stays"):ui("actions stay")} {ui("pending until confirmed by this outlet. History and complete original images are kept.")}</p>
   </>:null}
   {error?<p role="alert" className="form-error">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
   <footer>
    {admitted?<><Button disabled={busy||!online||!verified} onClick={resume}>{ui("Resume sync")}</Button><Button kind="secondary" disabled={busy} onClick={offline}>{ui("Continue offline")}</Button></>:review?<><Button disabled={busy||!online||!verified} onClick={apply}>{ui("Apply reviewed changes")}</Button><Button kind="secondary" disabled={busy||!online||!verified} onClick={()=>check()}>{ui("Review current records again")}</Button></>:<Button disabled={busy||!online||!verified||!config} onClick={()=>check(session?.phase==='ready'||session?.phase==='cancelled')}>{session&&['pending','paused'].includes(session.phase)?ui("Resume review"):ui("Check current access")}</Button>}
    {working==='review'?<Button kind="secondary" onClick={()=>void pause()}>{ui("Stop download")}</Button>:null}
    {session&&['pending','paused'].includes(session.phase)&&!busy?<><Button kind="ghost" onClick={()=>check(true)} disabled={!online||!verified}>{ui("Start a fresh review")}</Button><Button kind="ghost" onClick={()=>void pause(true)}>{ui("Cancel review")}</Button></>:null}
    {onBack&&!admitted?<Button kind="secondary" disabled={busy} onClick={onBack}>{ui("Back to the shop")}</Button>:null}
   </footer>
  </Card>
  {view?.hasPayments && <p>{bangla
    ? 'সম্পূর্ণ পেমেন্ট ইতিহাসের জন্য সংরক্ষিত দোকানের ব্যাকআপ ডাউনলোড করুন। আগের দোকানের সাধারণ কপিতে আলাদা পেমেন্ট প্রমাণ নেই।'
    : 'Download the saved shop backup for complete payment history. The earlier shop copy covers ordinary records only.'}</p>}
  <div className="cloud-backup-link"><Button kind="ghost" disabled={busy} onClick={()=>backup()}>{ui("Download saved shop backup")}</Button>{view?.binding?.recovery?<Button kind="ghost" disabled={busy} onClick={()=>backup(true)}>{ui("Download original shop copy")}</Button>:null}</div>
 </section>;
}
