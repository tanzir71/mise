import {ui,productLabel,bangla} from './interface-language';
import {useEffect,useRef,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {useVisionEnabled} from './ocr-context';
import {VisionReview} from './VisionReview';
import type {VisionOffer} from './data/vision-read';
import {Link,useLocation,useNavigate} from 'react-router-dom';
import {Button,Card} from '@mise/ui/primitives.tsx';
import type {SetupSnapshot,Order} from '@mise/core/models';
import {parsePastedOrder,pastedOrderInput} from '@mise/core/paste-order';
import {syncDownloadToken} from '@mise/core/sync-download';
import type {OcrRead} from '@mise/core/ocr';
import {ocrLineNeedsReview,ocrWarning} from '@mise/core/ocr';
import type {OrderInput} from '@mise/core/orders';
import {db} from './data/db';
import {captureBindingToken} from './data/inbox';
import {openSavedImage,savedImageReceipt,savedImageText,recordImageText,recordImageOrder,type CaptureDestination,type SavedImageReview,type ImageReceipt} from './data/image-capture';
import {readImageOnDevice} from './ocr/worker';
import {ocrAssets,type OcrProgress} from './ocr/assets';
import {OrderPricing,type OrderPriceDraft} from './OrderPricing';
import {OrderForm} from './OrderForm';
import {ImageInvoice} from './ImageInvoice';
import {errorText} from './khata-data';
import cameraAsset from './assets/capture/camera.svg';
import warningAsset from './assets/capture/warning.svg';
import './image-capture.css';

import {CaptureHeader,CapturePhoto,type ImageMode} from './CaptureSource';
type OrderStage='text'|'price'|'details';
const modes:{id:ImageMode;label:string}[]=[{id:'invoice',label:ui("Supplier invoice")},{id:'list',label:ui("Handwritten list")},{id:'prescription',label:ui("Prescription")},{id:'screenshot',label:ui("Screenshot / text")}];
function useCaptureFrame(setup:SetupSnapshot){
 return useLiveQuery(async()=>{try{return await db.transaction('r',db.tables,async()=>{const current=await db.setup();if(!current||current.business.id!==setup.business.id||current.outlet.id!==setup.outlet.id||current.owner.id!==setup.owner.id)throw new Error(ui("The selected outlet or member changed. Reopen this image from Inbox."));const destination:CaptureDestination={businessId:current.business.id,outletId:current.outlet.id,actorId:current.owner.id,selectionToken:syncDownloadToken(await db.operatorState.get('active')??null),bindingToken:captureBindingToken(await db.cloudState.get('binding'))};return {setup:current,destination,key:syncDownloadToken({destination,current})};});}catch(error){return {error:errorText(error)};}},[setup.business.id,setup.outlet.id,setup.owner.id]);
}
function ErrorPanel({message}:{message:string}){return <Card className="app-panel"><h1>{ui("Open the original image")}</h1><p role="alert">{message}</p><Link to="/inbox" className="button button-primary">{ui("Open Inbox")}</Link><Link to="/">{ui("Today on this device")}</Link></Card>;}
export function ImageCapture({setup,mode}:{setup:SetupSnapshot;mode:ImageMode}){
 const frame=useCaptureFrame(setup),navigate=useNavigate(),[file,setFile]=useState<File>(),[error,setError]=useState(''),[saving,setSaving]=useState(false),busy=useRef(false),alive=useRef(true),latest=useRef('');
 latest.current=frame&&'key'in frame?frame.key??'':'';useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function capture(){if(busy.current||!file||!frame||!('destination'in frame)||!frame.destination)return;busy.current=true;setSaving(true);setError('');const key=latest.current;try{const item=await db.captureInbox({title:file.name,files:[file]},frame.destination);if(alive.current&&key===latest.current)navigate(`/inbox/${item.id}/image/${item.images[0].id}/${mode}`,{state:{readImage:item.images[0].id,actor:frame.setup!.owner.id,outlet:frame.setup!.outlet.id}});}catch(error){if(alive.current)setError(errorText(error));}finally{busy.current=false;if(alive.current)setSaving(false);}}
 if(frame&&'error'in frame&&frame.error)return <ErrorPanel message={frame.error}/>;
 return <section className="capture-page"><CaptureHeader mode={mode}/><div className="capture-content"><CapturePhoto blob={file} caption={file?ui("Ready to save the original"):ui("Your image stays in this installation")}/><Card className="capture-entry"><h2>{mode==='invoice'?ui("Photograph the invoice"):ui("Choose the original image")}</h2><p>{ui("Save the original in Inbox, then read and check its editable details.")}</p><label>{ui("Choose image")}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={saving} onChange={event=>{setFile(event.target.files?.[0]);setError('');}}/></label><p>{ui("JPEG, PNG or WebP, up to 5 MB. The first read downloads about")} {Math.ceil(ocrAssets.files.reduce((sum,file)=>sum+file.bytes,0)/1024/1024)} {ui("MB of reader files from this app. Images are read on this device.")}</p>{error?<p role="alert" className="form-error">{error}</p>:null}</Card></div><footer className="capture-actions"><Button disabled={!file||saving||!frame} onClick={()=>void capture()}><img src={cameraAsset} alt=""/>{saving?ui("Saving original…"):ui("Save image and read")}</Button><Link className="button button-ghost" to="/inbox/new">{ui("Enter text by hand")}</Link></footer></section>;
}
export function SavedImageCapture({setup,itemId,imageId,mode}:{setup:SetupSnapshot;itemId:string;imageId:string;mode:ImageMode}){
 const frame=useCaptureFrame(setup);if(frame&&'error'in frame&&frame.error)return <ErrorPanel message={frame.error}/>;if(!frame||!('destination'in frame)||!frame.destination||!frame.setup)return <p aria-busy="true">{ui("Opening the original image…")}</p>;
 return <OpenedImage key={frame.key+itemId+imageId+mode} setup={frame.setup} destination={frame.destination} itemId={itemId} imageId={imageId} mode={mode}/>;
}
function OpenedImage({setup,destination,itemId,imageId,mode}:{setup:SetupSnapshot;destination:CaptureDestination;itemId:string;imageId:string;mode:ImageMode}){
 const [openedDestination]=useState(()=>structuredClone(destination)),navigate=useNavigate();
 const [review,setReview]=useState<SavedImageReview>(),[read,setRead]=useState<OcrRead>(),[progress,setProgress]=useState<OcrProgress>(),[reading,setReading]=useState(false),[error,setError]=useState(''),[receipt,setReceipt]=useState<ImageReceipt|null>(null),[textItem,setTextItem]=useState<string>(),[manual,setManual]=useState(false),[attempt,setAttempt]=useState(0),[orderStage,setOrderStage]=useState<OrderStage>('text'),controller=useRef<AbortController>(),alive=useRef(true),started=useRef(false),location=useLocation();
 useEffect(()=>{alive.current=true;let active=true;void openSavedImage(db,itemId,imageId,openedDestination).then(async original=>{const [saved,text]=await Promise.all([savedImageReceipt(db,original),savedImageText(db,original)]);if(active){setReview(original);setReceipt(saved);setTextItem(text?.id);}}).catch(error=>{if(active)setError(errorText(error));});return()=>{active=false;alive.current=false;controller.current?.abort();};},[itemId,imageId,openedDestination]);
 const online=useVisionEnabled();
 const [notice,setNotice]=useState(''),[sending,setSending]=useState(false);
 async function recognize(offer?:VisionOffer){
  if(!review||review.archived||controller.current)return;
  const current=new AbortController();controller.current=current;
  setReading(true);setProgress(undefined);setError('');setNotice('');setSending(!!offer);
  const valid=()=>alive.current&&!current.signal.aborted&&current===controller.current;
  try{
   let result:OcrRead|undefined;
   if(offer){
    try{
     result=await offer.read(current.signal);
     if(valid())setNotice(bangla?offer.quote.provider+' অনলাইনে পড়েছে। আসল ছবির সঙ্গে প্রতিটি লাইন মেলান।':'Online read from '+offer.quote.provider+'. Check every line against the original.');
    }catch{
     if(!valid())return;
     setSending(false);
     const keep=read||manual;
     setNotice(ui("Online reading failed. The attempt may count toward the monthly limit.")+' '+(keep?ui("Your current draft is unchanged."):ui("Using the on-device reader.")));
     if(keep)return;
    }
   }
   result??=await readImageOnDevice(review.image.blob,{signal:current.signal,onProgress:value=>{if(valid())setProgress(value);}});
   if(valid()){
    setRead(result);setManual(false);setOrderStage('text');setAttempt(value=>value+1);
    if(!result.text.trim())setError(ui("No readable text was found. Check the saved original and enter the details by hand."));
   }
  }catch(error){if(valid())setError(errorText(error));}
  finally{if(controller.current===current)controller.current=undefined;if(alive.current){setSending(false);setReading(false);}}
 }
 useEffect(()=>{const state=location.state as {readImage?:string;actor?:string;outlet?:string}|null;if(review&&!receipt&&!review.archived&&!started.current&&state?.readImage===imageId&&state.actor===setup.owner.id&&state.outlet===setup.outlet.id){started.current=true;navigate(location.pathname+location.search+location.hash,{replace:true,state:null});void recognize();}},[review,receipt]);
 function hand(){controller.current?.abort();setManual(true);setError('');if(sending)setNotice(ui("Online reading stopped. The attempt may count toward the monthly limit."));}
 if(!review)return error?<ErrorPanel message={error}/>:<p aria-busy="true">{ui("Checking the saved original…")}</p>;
 if(mode!=='screenshot'&&receipt?.kind==='order')return <section className="capture-page"><CaptureHeader mode={mode} title={ui("Order created")}/><div className="capture-content"><CapturePhoto review={review}/><Card className="capture-entry"><h2>{receipt.order.number}</h2><p>{ui("The original image is kept in Inbox. Payment is")} {receipt.order.payment.status==='pending'?ui("still pending"):productLabel(receipt.order.payment.status)}{ui("; opening this receipt creates no new order.")}</p><Link className="button button-primary" to={`/orders/${receipt.order.id}`}>{ui("Open order")}</Link><Link to={`/inbox/${itemId}`}>{ui("Open original in Inbox")}</Link></Card></div></section>;
 if(mode!=='screenshot'&&receipt?.kind==='invoice')return <ImageInvoice key="saved" setup={setup} review={review} read={read} initialReceipt={receipt}/>;
 const vision=online&&!review.archived&&!receipt&&orderStage==='text'?<VisionReview key={'reader-'+attempt} review={review} busy={reading} draft={!!read||manual} start={offer=>void recognize(offer)}/>:null;
 const message=notice?<p className="vision-status" role="status">{notice}</p>:null;
 const status=sending?ui("Reading online…"):progress?.stage==='download'?(bangla?'পড়ার ফাইল রাখা হচ্ছে · ':'Saving reader files · ')+Math.round(progress.progress*100)+'%':progress?.stage==='load'?ui("Opening the reader…"):(bangla?'ছবি পড়া হচ্ছে · ':'Reading image · ')+Math.round((progress?.progress??0)*100)+'%';
 if(mode==='invoice'&&(read||manual)&&!review.archived)return <ImageInvoice key={attempt} setup={setup} review={review} read={read} disabled={reading} onRecorded={value=>{controller.current?.abort();setReceipt(value);}} tools={<>{message}{vision}<details className="capture-read-tools"><summary>{ui("Original text and reader controls")}</summary><div className="capture-read-controls"><Button kind="secondary" disabled={reading} onClick={()=>void recognize()}>{ui("Replace draft from image")}</Button><Button kind="ghost" onClick={hand}>{reading?ui("Stop and enter by hand"):ui("Enter by hand")}</Button>{reading?<p role="status">{status}</p>:null}</div><p>{ui("Reading again replaces unsaved draft edits. The original image stays in Inbox.")}</p>{error?<p role="alert" className="form-error">{error}</p>:null}{read?<RawRead read={read}/>:null}<nav aria-label={ui("Image review type")}>{modes.filter(value=>value.id!=='invoice').map(value=><Link key={value.id} to={`/inbox/${itemId}/image/${imageId}/${value.id}`}>{value.label}</Link>)}</nav></details></>}/>;
 return <section className={`capture-page${orderStage!=='text'&&mode!=='invoice'?' capture-order-active':''}`} data-node-id={mode==='invoice'?'106:484':undefined}><CaptureHeader mode={mode}/><div className="capture-content"><CapturePhoto review={review} caption={reading?status:ui("Original saved on this device")}/><div className="capture-read-controls"><Button disabled={reading||review.archived} onClick={()=>void recognize()}>{read?ui("Read again"):ui("Read on this device")}</Button><Button kind="secondary" onClick={hand}>{reading?ui("Stop and enter by hand"):ui("Enter by hand")}</Button>{reading?<p role="status">{status}</p>:null}</div>{message}{vision}{error?<p role="alert" className="form-error">{error}</p>:null}{review.archived?<Card className="capture-entry"><p>{ui("This source is archived. Reopen it in Inbox before recording details.")}</p><Link to={`/inbox/${itemId}`}>{ui("Open source")}</Link></Card>:null}<div className="capture-mode-links" aria-label={ui("Image review type")}>{modes.map(value=><Link key={value.id} aria-current={value.id===mode?'page':undefined} to={`/inbox/${itemId}/image/${imageId}/${value.id}`}>{value.label}</Link>)}</div>{read?<RawRead read={read}/>:null}{(read||manual)&&!review.archived?(mode==='invoice'?<ImageInvoice key={attempt} embedded setup={setup} review={review} read={read}/>:<ImageTextReview key={attempt} setup={setup} review={review} read={read} mode={mode} textItem={textItem} onSaved={order=>setReceipt({kind:'order',order,original:order})} onTextSaved={id=>setTextItem(id)} stage={orderStage} onStage={setOrderStage}/>):<p className="capture-help">{ui("The original is kept before reading. You can always enter its details by hand.")}</p>}<Link to={`/inbox/${itemId}`}>{ui("Back to original in Inbox")}</Link><Link className="capture-retake" to={`/inbox/capture/${mode}`}><img src={cameraAsset} alt=""/>{ui("Choose another image")}</Link></div></section>;
}
function RawRead({read}:{read:OcrRead}){const [message,setMessage]=useState('');async function copy(){try{await navigator.clipboard.writeText(read.text);setMessage(ui("Full reader text copied."));}catch{setMessage(ui("Copy did not open. Select the full text below and copy it."));}}function download(){const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,read},null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='mise-image-read.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}return <details className="capture-raw"><summary>{ui("Original reader text and confidence")}</summary><p>{ui("Reading proposes text. It never records a sale, payment or stock change.")}</p><textarea aria-label={ui("Full original reader text")} rows={6} readOnly value={read.text}/><div><Button kind="secondary" onClick={()=>void copy()}>{ui("Copy full text")}</Button><Button kind="ghost" onClick={download}>{ui("Save full read")}</Button></div>{message?<p role="status">{message}</p>:null}<ul>{read.lines.map((line,index)=><li key={index}><span dir="auto">{line.text}</span><small>{line.confidence===null?ui("Confidence unknown"):Math.round(line.confidence)+(bangla?'% নির্ভরতা':'% confidence')}</small>{ocrLineNeedsReview(line)?<span className="capture-warning"><img src={warningAsset} alt=""/>{ocrWarning}</span>:null}</li>)}</ul></details>;}
function ImageTextReview({setup,review,read,mode,textItem,onSaved,onTextSaved,stage,onStage}:{setup:SetupSnapshot;review:SavedImageReview;read?:OcrRead;mode:ImageMode;textItem?:string;onSaved:(order:Order)=>void;onTextSaved:(id:string)=>void;stage:OrderStage;onStage:(stage:OrderStage)=>void}){
 const [text,setText]=useState(read?.text??''),[title,setTitle]=useState(review.title),[error,setError]=useState(''),[saving,setSaving]=useState(false),[draft,setDraft]=useState<OrderInput>(),[price,setPrice]=useState<OrderPriceDraft>(),busy=useRef(false);
 const setStage=onStage;
 function prepare(){setError('');try{const parsed=parsePastedOrder(text,setup.business.marketCode),input={...pastedOrderInput(parsed),source:'other' as const,sourceText:text,payment:{method:'cash' as const}};setDraft(input);setPrice({currency:setup.outlet.currency,deliveryFee:input.deliveryFee,discount:input.discount,sourceText:text,customerName:input.name,lines:input.lines.map(line=>({...line,id:crypto.randomUUID(),note:line.note??'',unavailable:line.unavailable??false,lineTotal:null})),reviewNotes:[...parsed.warnings,ui("Check every name, strength or note, quantity and price against the original. Every final line needs your confirmation; this request stays unpaid.")]});setStage(input.lines.length?'price':'details');}catch(error){setError(errorText(error));}}
 async function saveText(){if(busy.current)return;busy.current=true;setSaving(true);setError('');try{const item=await recordImageText(db,review,{title,text});onTextSaved(item.id);}catch(error){setError(errorText(error));}finally{busy.current=false;setSaving(false);}}
 if(stage==='price'&&price)return <OrderPricing draft={price} sourceImage={review.image.blob} onBack={()=>setStage('text')} onReviewed={lines=>{setDraft(before=>before?{...before,lines:lines.map(({name,unit,qty,unitPrice,note,unavailable,substitution,itemId})=>({name,unit,qty,unitPrice,note,unavailable,substitution,itemId}))}:before);setStage('details');}}/>;
 if(stage==='details'&&draft)return <><details className="capture-form-source" open><summary>{ui("Original image for your line checks")}</summary><CapturePhoto review={review}/></details><OrderForm setup={setup} initial={draft} reviewNotes={[ui("Compare each final line with the original image. Check prescriptions yourself; the reader does not decide what to sell.")]} saveCaptured={async(input,confirmed)=>(await recordImageOrder(db,review,input,confirmed)).order} onSaved={onSaved} onCancel={()=>setStage('text')}/></>;
 return <Card className="capture-text-editor"><h2>{mode==='prescription'?ui("Check the prescription text"):mode==='list'?ui("Check the list"):ui("Check the screenshot text")}</h2><p>{ui("Everything below is editable. Unclear quantities need your correction. The original image stays above.")}</p><label>{ui("Editable image text")}<textarea rows={8} value={text} onChange={event=>setText(event.target.value)}/></label>{mode==='screenshot'?<label>{ui("Inbox title")}<input maxLength={200} value={title} onChange={event=>setTitle(event.target.value)}/></label>:null}{read?.lines.some(ocrLineNeedsReview)?<p className="capture-warning"><img src={warningAsset} alt=""/>{ocrWarning}</p>:null}{error?<p role="alert" className="form-error">{error}</p>:null}<div className="capture-inline-actions">{mode==='screenshot'?<Button disabled={saving||!text.trim()} onClick={()=>void saveText()}>{saving?ui("Saving text…"):ui("Save checked text to Inbox")}</Button>:<Button disabled={!text.trim()} onClick={prepare}>{ui("Review order lines")}</Button>}{textItem?<Link className="button button-secondary" to={`/inbox/${textItem}`}>{ui("Open saved image text")}</Link>:null}</div><p>{ui("Up to 12,000 characters including the source reference. Longer reads stay available in full above; edit the draft deliberately rather than losing text.")}</p></Card>;
}
