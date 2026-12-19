import { visitorLanguage } from './VisitorMessage';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {Button,Card} from '@mise/ui/primitives.tsx';
import {formatMoney} from '@mise/core/money';
import {decodeCustomerViewer} from '@mise/core/customer-link-url';
import type {KhataEntry,KhataView} from '@mise/core/customer-khata';
import {createCustomerKhataSession,KhataVisitError,type CustomerKhataSession,type KhataOriginal} from './data/customer-khata-session';
import {useAppUpdate} from './app-update';
import './customer-khata.css';
const asset=import.meta.env.BASE_URL+'khata-customer-assets/';
const words={en:{title:'Your khata',due:'due',credit:'credit',clear:'All settled',entries:'Every entry',tap:'Tap one to ask about it',time:'Ask for more time',pay:'Pay with ',copy:'Copy number',check:'Check now',more:'More entries',question:'Question this entry',send:'Send request',cancel:'Cancel',message:'Message for the shop',saved:'Saved original request',pending:'This request is unconfirmed. Check it before sending another.',created:'The shop received this request. They will review it.',closed:'This unfinished request was closed.',inspect:'Check saved request',retry:'Retry original request',close:'Close unfinished request',manual:'Copy request for the shop',copied:'Copied. Send it in your original chat or tell the shop in person.',select:'Select and copy the text below.',copyText:'Text for manual copy',done:'I told the shop',payment:'The shop must record the payment. Opening a wallet does not mark this khata paid.',noWallet:'The shop has not configured a receiving account for this currency. Ask how to pay in your original chat.',privacy:'The shop sees the same entries. Ask here if something looks wrong.',unknown:'Recorded by the shop',by:'written by',empty:'No entries recorded.',unavailable:'This khata could not be checked.',moreTime:'Please allow me a little more time to pay my khata.',askEntry:'I have a question about this khata entry.',checked:'Checked',last:'Last checked'},bn:{title:'আপনার খাতা',due:'বাকি',credit:'অগ্রিম',clear:'সব পরিশোধিত',entries:'সব লেনদেন',tap:'জানতে একটি লেনদেন চাপুন',time:'আরও সময় চাই',pay:'পরিশোধ করুন · ',copy:'নম্বর কপি',check:'আবার দেখুন',more:'আরও লেনদেন',question:'এই লেনদেন নিয়ে প্রশ্ন',send:'অনুরোধ পাঠান',cancel:'বাতিল',message:'দোকানের জন্য বার্তা',saved:'সংরক্ষিত মূল অনুরোধ',pending:'অনুরোধ নিশ্চিত হয়নি। আরেকটি পাঠানোর আগে যাচাই করুন।',created:'দোকান অনুরোধটি পেয়েছে। তারা পর্যালোচনা করবে।',closed:'অসমাপ্ত অনুরোধটি বন্ধ হয়েছে।',inspect:'সংরক্ষিত অনুরোধ দেখুন',retry:'মূল অনুরোধ আবার পাঠান',close:'অসমাপ্ত অনুরোধ বন্ধ',manual:'দোকানের জন্য বার্তা কপি',copied:'কপি হয়েছে। আগের চ্যাটে পাঠান বা সরাসরি জানান।',select:'নিচের লেখাটি নির্বাচন করে কপি করুন।',copyText:'হাতে কপি করার লেখা',done:'দোকানকে জানিয়েছি',payment:'দোকানকে পেমেন্ট লিখতে হবে। ওয়ালেট খুললে বাকি পরিশোধিত হয় না।',noWallet:'এই মুদ্রার জন্য দোকানের পেমেন্ট নম্বর নেই। আগের চ্যাটে কীভাবে দেবেন জিজ্ঞেস করুন।',privacy:'দোকানও একই লেনদেন দেখে। ভুল মনে হলে এখানে জিজ্ঞেস করুন।',unknown:'দোকান লিখেছে',by:'লিখেছেন',empty:'কোনো লেনদেন নেই।',unavailable:'খাতাটি যাচাই করা যায়নি।',moreTime:'আমার খাতার বাকি পরিশোধ করতে আরও কিছু সময় দিন।',askEntry:'এই খাতার লেনদেনটি নিয়ে আমার প্রশ্ন আছে।',checked:'যাচাই হয়েছে',last:'সর্বশেষ যাচাই'}};
export function CustomerKhataView(){
 const route=useLocation(),[language,setLanguage]=useState(visitorLanguage),[view,setView]=useState<KhataView|null>(null),[entries,setEntries]=useState<KhataEntry[]>([]),[original,setOriginal]=useState<KhataOriginal|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[manual,setManual]=useState(''),[draft,setDraft]=useState<{kind:'more-time'|'question';entryId:string|null;message:string}|null>(null),[wallet,setWallet]=useState<{id:string;phone:string;url:string;name:string}|null>(null),[updateReady,applyUpdate]=useAppUpdate();
 const session=useRef<CustomerKhataSession|null>(null),active=useRef(true),working=useRef(false),expanded=useRef(false),next=useRef<number|null>(null),reload=useRef<()=>Promise<void>>(async()=>{}),field=useRef<HTMLTextAreaElement>(null),[storageReady,setStorageReady]=useState(true),[connected,setConnected]=useState(false);
 const viewVersion=useRef(0);
 const w=words[language],date=(at:number,zone:string)=>new Intl.DateTimeFormat(language==='bn'?'bn-BD':'en-GB',{timeZone:zone,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(at),money=(n:number,c:string)=>formatMoney(n,c);
 useEffect(()=>{active.current=true;let live=true,reader:CustomerKhataSession|null=null,reading=false,retryAt=0;expanded.current=false;
  // Keep validating the link even when the customer has expanded older pages.
  // Reuse the tail only while this is still the same first page and account.
  let firstPage = '';
  async function read(more=false){
    if(!live||!reader||reading||working.current||Date.now()<retryAt||document.visibilityState==='hidden')return;
    reading=true;
    const version=viewVersion.current;
    try{
      const v=await reader.read(more?next.current??0:0);
      if(!live||working.current||version!==viewVersion.current)return;
      const page=JSON.stringify([v.linkId,v.accountId,v.entries,v.next]);
      setView(v);
      setWallet(old=>old&&v.balance>0&&v.wallets.some(w=>JSON.stringify(w)===JSON.stringify(old))?old:v.balance>0?v.wallets[0]??null:null);
      setConnected(true);setError('');setStorageReady(reader.storageReady);
      if(more){
        setEntries(old=>[...old,...v.entries.filter(e=>!old.some(p=>p.id===e.id))]);
        next.current=v.next;
      }else if(!expanded.current||firstPage!==page){
        firstPage=page;
        expanded.current=false;
        next.current=v.next;
        setEntries(v.entries);
      }
    }catch(e){
      if(live&&(version===viewVersion.current||e instanceof KhataVisitError&&e.kind==='missing')){
        firstPage='';expanded.current=false;next.current=null;
        clearView(e);
        if(e instanceof KhataVisitError&&e.kind==='limited')retryAt=Date.now()+e.retryAfter*1000;
      }
    }finally{reading=false;}
  }
  reload.current=()=>{expanded.current=false;return read();};loadMore.current=()=>read(true);
  void(async()=>{const source=decodeCustomerViewer(location.pathname,route.hash,import.meta.env.BASE_URL);if(!source||source.kind!=='khata')throw Error(words.en.unavailable);reader=await createCustomerKhataSession(source,{storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)}});if(!live){reader.stop();return;}session.current=reader;try{setOriginal(reader.saved().actions.at(-1)??null);setStorageReady(reader.storageReady);}catch{setStorageReady(false);}await read();})().catch(e=>{if(live)setError(e instanceof Error?e.message:words.en.unavailable);});
  const wake=()=>void read(),timer=setInterval(wake,10000);window.addEventListener('pageshow',wake);window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);
  return()=>{live=false;active.current=false;reader?.stop();session.current=null;clearInterval(timer);window.removeEventListener('pageshow',wake);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);};
 },[route.pathname,route.hash]);
 const loadMore=useRef<()=>Promise<void>>(async()=>{});
 useEffect(()=>{if(manual){field.current?.focus();field.current?.select();}},[manual]);
 const copy=useCallback(async(text:string)=>{const version=viewVersion.current;setManual('');try{await navigator.clipboard.writeText(text);if(active.current&&version===viewVersion.current)setNotice(words[language].copied);}catch{if(active.current&&version===viewVersion.current){setManual(text);setNotice(words[language].select);}}},[language]);
 function clearView(e:unknown){
   viewVersion.current++;
   setError(e instanceof KhataVisitError?e.kind:'unavailable');
   setConnected(false);setView(null);setEntries([]);setWallet(null);setManual('');setNotice('');
   if(e instanceof KhataVisitError&&e.kind==='missing')setDraft(null);
 }
 async function work(run:(value:CustomerKhataSession)=>Promise<void>){const s=session.current;if(!s||working.current)return;viewVersion.current++;working.current=true;setBusy(true);setError('');try{await run(s);}catch(e){if(active.current&&session.current===s){clearView(e);}}finally{if(active.current&&session.current===s){try{setOriginal(s.saved().actions.at(-1)??null);setStorageReady(s.storageReady);}catch{setStorageReady(false);}setBusy(false);}working.current=false;}}
 async function send(id:string,operation:'submit'|'inspect'|'close'){await work(async s=>{const r=await s.call(id,operation);if(active.current&&session.current===s)setNotice(r.state==='created'?w.created:r.state==='closed'?w.closed:w.pending);});}
 async function submit(){if(!draft)return;const proposal={...draft};await work(async s=>{const i=await s.prepare(proposal.kind,proposal.entryId,proposal.message);if(active.current&&session.current===s){setOriginal(s.saved().actions.at(-1)??null);setDraft(null);}const r=await s.call(i.id,'submit');if(active.current&&session.current===s)setNotice(r.state==='created'?w.created:w.pending);});}
 async function openWallet(id:string){setWallet(null);await work(async s=>{const current=await s.read();if(!active.current||session.current!==s)return;setView(current);setEntries(current.entries);next.current=current.next;expanded.current=false;const chosen=current.wallets.find(w=>w.id===id);if(!chosen||current.balance<=0)throw Error(w.noWallet);setWallet(chosen);location.assign(chosen.url);});}
 const unfinished=!!original&&(!original.outcome||original.outcome.state==='pending');
 const names=language==='bn'?{charge:'বাকি যোগ',payment:'পরিশোধ',adjustment:'সংশোধন',refund:'ফেরত',reminder:'মনে করানো'}:{charge:'Added to khata',payment:'Payment',adjustment:'Adjustment',refund:'Refund',reminder:'Reminder'};
 return <main className="customer-khata" lang={language==='bn'?'bn':'en'}>
  <header><div className="customer-khata-brand" aria-hidden="true">{view?.shopName.split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join('')||'M'}</div><div><h1>{view?.shopName||w.title}</h1><p>{view?.outletName}</p></div><div className="customer-khata-languages" role="group" aria-label={language==='bn'?'ভাষা':'Language'}><button type="button" lang="en" aria-pressed={language==='en'} onClick={()=>setLanguage('en')}>EN</button><button type="button" lang="bn" aria-pressed={language==='bn'} onClick={()=>setLanguage('bn')}>বাংলা</button></div></header>
  <div className="customer-khata-check"><small>{connected?w.checked:w.last}{view?' '+date(view.serverAt,view.timeZone):''}</small><Button kind="ghost" disabled={busy} onClick={()=>void reload.current()}>{w.check}</Button></div>
  {updateReady?<Button kind="secondary" onClick={applyUpdate}>{language==='bn'?'হালনাগাদ পেতে আবার লোড করুন':'Reload for update'}</Button>:null}
  {view?<><Card className="customer-khata-balance"><p>{w.title}</p><h2>{view.balance===0?w.clear:<>{money(Math.abs(view.balance),view.currency)} {view.balance<0?w.credit:w.due}</>}</h2><p>{view.customerName}</p><div className="customer-khata-actions">{view.balance>0?view.wallets.map(row=><Button key={row.id} disabled={busy} onClick={()=>void openWallet(row.id)}><img src={asset+'wallet.svg'} width="14" height="14" alt=""/>{w.pay+row.name}</Button>):null}<Button kind="secondary" disabled={busy||unfinished} onClick={()=>setDraft({kind:'more-time',entryId:null,message:w.moreTime})}><img src={asset+'clock.svg'} width="14" height="14" alt=""/>{w.time}</Button></div></Card>
   {!view.wallets.length&&view.balance>0?<p className="customer-khata-hint">{w.noWallet}</p>:null}
   {wallet?<section className="customer-khata-wallet" aria-label={wallet.name}><p>{wallet.name} · {wallet.phone}<br/>{w.payment}</p><Button kind="ghost" aria-label={w.copy} onClick={()=>void copy(wallet.phone)}><img src={asset+'copy.svg'} width="16" height="16" alt=""/></Button><Button kind="secondary" onClick={()=>setNotice(w.payment)}>{w.done}</Button></section>:null}
   <section className="customer-khata-entries"><div className="customer-khata-section-title"><h2>{w.entries}</h2><p>{w.tap}</p></div><Card>{entries.length?entries.map(row=><button key={row.id} className="customer-khata-entry" disabled={busy||unfinished} onClick={()=>setDraft({kind:'question',entryId:row.id,message:w.askEntry+'\n'+(row.note||names[row.type])+' · '+date(row.at,view.timeZone)})}><span className="customer-khata-receipt"><img src={asset+'receipt.svg'} width="18" height="18" alt=""/></span><span><strong>{row.note||names[row.type]}</strong><small>{date(row.at,view.timeZone)} · {row.by?w.by+' '+row.by:w.unknown}{row.method?' · '+row.method:''}{row.orderNumber?' · '+row.orderNumber:''}</small></span><span>{row.type==='reminder'?'—':(row.delta<0?'−':'')+money(Math.abs(row.type==='refund'?row.amount:row.delta),view.currency)}</span></button>):<p>{w.empty}</p>}</Card>{next.current!==null?<Button kind="secondary" disabled={busy} onClick={()=>{expanded.current=true;void loadMore.current();}}>{w.more}</Button>:null}</section><p className="customer-khata-hint">{w.privacy}</p>
  </>:<Card><h2>{w.unavailable}</h2><p>{w.noWallet}</p><Button kind="secondary" onClick={()=>void copy(w.moreTime)}>{w.manual}</Button></Card>}
  {draft?<Card className="customer-khata-draft"><h2>{draft.kind==='question'?w.question:w.time}</h2><label>{w.message}<textarea aria-label={w.message} maxLength={2000} rows={4} value={draft.message} onChange={e=>setDraft({...draft,message:e.target.value})}/></label><div><Button disabled={busy||!draft.message.trim()||!storageReady||!session.current?.canPrepare} onClick={()=>void submit()}>{w.send}</Button><Button kind="secondary" onClick={()=>void copy(draft.message)}>{w.manual}</Button><Button kind="secondary" disabled={busy} onClick={()=>setDraft(null)}>{w.cancel}</Button></div></Card>:null}
  {original?<Card className="customer-khata-original" aria-label={language==='bn'?'খাতার সংরক্ষিত মূল অনুরোধ':'Saved original khata request'}><h2>{w.saved}</h2><p>{original.outcome?.state==='created'?w.created:original.outcome?.state==='closed'?w.closed:w.pending}</p><p>{original.intent.message}</p><small>{original.intent.id}</small><div><Button kind="secondary" disabled={busy} onClick={()=>void send(original.intent.id,'inspect')}>{w.inspect}</Button>{unfinished&&!original.closeRequested?<Button kind="secondary" disabled={busy} onClick={()=>void send(original.intent.id,'submit')}>{w.retry}</Button>:null}{unfinished?<Button kind="secondary" disabled={busy} onClick={()=>void send(original.intent.id,'close')}>{w.close}</Button>:null}<Button kind="secondary" onClick={()=>void copy(original.intent.message+'\n'+original.intent.id)}>{w.manual}</Button></div></Card>:null}
  {error?<p role="alert">{error==='missing'?w.unavailable:w.pending}</p>:null}<p role="status">{notice}</p>{manual?<label>{w.copyText}<textarea aria-label={w.copyText} ref={field} rows={5} readOnly value={manual} onFocus={e=>e.target.select()}/></label>:null}
 </main>;
}
