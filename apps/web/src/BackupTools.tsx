import {ui,bangla} from './interface-language';
import { useRef,useState,type ChangeEvent } from 'react';
import { Button } from '@mise/ui/primitives.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { backupCounts,type BackupPreview } from '@mise/core/backup';
import { MAX_BACKUP_BYTES,backupTableNames,type BackupTable } from '@mise/core/backup-tables';
import type { SetupSnapshot } from '@mise/core/models';
import { db } from './data/db';
import { readBackupText,backupFile,canShareFile,downloadFile,shareFile } from './data/export-files';
import { errorText } from './khata-data';
import './exports.css';

const tableLabels:Record<BackupTable,string> = {businesses:ui("Shops"),outlets:ui("Outlets"),members:ui("Members"),categories:ui("Categories"),items:ui("Catalogue items"),events:ui("Recorded actions"),sales:ui("Sales"),customers:ui("Customers"),creditAccounts:ui("Credit accounts"),creditEntries:ui("Credit entries"),orders:ui("Orders"),orderNotes:ui("Order notes"),orderCommunications:ui("Order contact records"),orderRefunds:ui("Refunds"),stockItems:ui("Stock items"),stockMoves:ui("Stock moves"),suppliers:ui("Suppliers"),supplierMessages:ui("Supplier contact records"),dayClosings:ui("Day summaries"),purchases:ui("Purchases"),inboxItems:ui("Shared inbox items"),payments:ui("Payment sources")};
export function BackupTools({setup,recovery=false}:{setup?:SetupSnapshot;recovery?:boolean}) {
  const [preview,setPreview] = useState<BackupPreview|null>(null),[text,setText] = useState(''),[filename,setFilename] = useState(''),[confirmed,setConfirmed] = useState(false),[saving,setSaving] = useState(false),[error,setError] = useState(''),[message,setMessage] = useState(''),[ready,setReady] = useState<File|null>(null),[backupFallback,setBackupFallback]=useState(false);
  const busy = useRef(false),fileInput = useRef<HTMLInputElement>(null);
  async function backup(share = false) {
    if (busy.current) return;busy.current=true;setSaving(true);setError('');setMessage('');setReady(null);setBackupFallback(false);
    let prepared:File|undefined,historySaved=false;
    try {
      const {current:snapshot,portable}=await db.readCompleteBackup(),file=backupFile(portable);
      prepared=file;setReady(file);
      if (setup) await db.recordPreparedExport({outletId:setup.outlet.id,actorId:setup.owner.id,format:'json',datasets:[],rows:Object.values(backupCounts(snapshot)).reduce((a,b)=>a+b,0),filename:file.name,capturedAt:snapshot.exportedAt,from:null,to:null,includePhones:true});
      historySaved=true;
      if (preview) {setConfirmed(false);setPreview(await db.previewRestore(text));}
      if (share) {const opened=await shareFile(file);if (opened) setMessage(ui("Backup handed to the share sheet."));}
      else {downloadFile(file);setMessage(ui("Backup download started. Keep the JSON file to restore your shop."));}
    }catch(error){if(prepared){setBackupFallback(true);setError(historySaved?ui("Your prepared backup is ready. Try downloading it below."):ui("Your backup is ready, but its history could not be saved. Download the prepared file below."));}else setError(errorText(error));}finally{busy.current=false;setSaving(false);}
  }
  function downloadPreparedBackup(){if(!ready||busy.current)return;try{downloadFile(ready);setError('');setMessage(ui("Prepared backup download started. Keep the JSON file to restore your shop."));}catch{setError(ui("The prepared file could not be downloaded. Try again."));}}
  const preparedBackup=ready&&backupFallback?<Button kind="secondary" disabled={saving} onClick={downloadPreparedBackup}>{ui("Download prepared backup")}</Button>:null;
  async function select(event:ChangeEvent<HTMLInputElement>) {
    const file=event.target.files?.[0];event.target.value='';if (!file || busy.current) return;
    busy.current=true;setSaving(true);setError('');setConfirmed(false);setMessage('');
    setPreview(null);setText('');setFilename('');
    try {
      if (file.size>MAX_BACKUP_BYTES) throw new Error(ui("Choose a backup smaller than 50 MB."));
      const contents=await readBackupText(file),review=await db.previewRestore(contents);setText(contents);setFilename(file.name);setPreview(review);
    }catch(error){setError(errorText(error));}finally{busy.current=false;setSaving(false);}
  }
  async function refresh() {
    if (busy.current) return;busy.current=true;setSaving(true);setConfirmed(false);setError('');
    try {setPreview(await db.previewRestore(text));}catch(error){setError(errorText(error));}finally{busy.current=false;setSaving(false);}
  }
  async function restore() {
    if (!preview || !confirmed || busy.current) return;busy.current=true;setSaving(true);setError('');
    try {await db.restoreBackup(text,preview);location.assign(import.meta.env.BASE_URL);}catch(error){
      setConfirmed(false);
      setError(error instanceof Error && error.name==='QuotaExceededError'
        ? ui('Storage is full. Your shop was not replaced. Keep the backup, free space and try again.')
        : errorText(error));
    }finally{busy.current=false;setSaving(false);}
  }
  return <div className="backup-tools"><p>{ui("A JSON backup keeps your complete shop, including history and full phone numbers. Reports and their date filters do not limit it.")}</p>{setup||recovery ? <div className="export-actions"><Button kind="secondary" disabled={saving} onClick={()=>void backup()}><MiseIcon name="download" size={16} />{ui("Download JSON backup")}</Button>{typeof navigator.share==='function' ? <Button kind="secondary" disabled={saving} onClick={()=>void backup(true)}>{ui("Share backup")}</Button> : null}</div> : null}<label className="button button-secondary backup-file-label"><MiseIcon name="database" size={16} />{ui("Choose JSON backup")}<input ref={fileInput} type="file" accept=".json,application/json" disabled={saving} onChange={event=>void select(event)} /></label>{saving && !preview ? <p role="status">{ui("Preparing backup…")}</p> : null}{!preview && error ? <p role="alert" className="form-error">{error}</p> : null}{!preview?preparedBackup:null}{!preview && message ? <p role="status">{message}</p> : null}{ready && canShareFile(ready) ? <Button kind="ghost" onClick={()=>void shareFile(ready).catch(error=>setError(errorText(error)))}>{ui("Share prepared backup")}</Button> : null}<Modal open={preview!==null} title={ui("Restore backup")} closeLabel={ui("Close restore preview")} variant="sheet" onClose={()=>{if (!busy.current) {setPreview(null);setError('');setConfirmed(false);}}}>{preview ? <div className="restore-preview"><p className="export-eyebrow">{filename}</p><h3>{preview.shopName}</h3><p>{preview.outletName} · {preview.currency} · {preview.timezone}</p><p>{ui("Backup from")} {new Intl.DateTimeFormat('en-GB',{timeZone:preview.timezone,dateStyle:'medium',timeStyle:'short'}).format(preview.exportedAt)}.</p><dl className="restore-counts"><div><dt>{ui("Orders")}</dt><dd>{preview.counts.orders}</dd></div><div><dt>{ui("Sales")}</dt><dd>{preview.counts.sales}</dd></div><div><dt>{ui("Customers")}</dt><dd>{preview.counts.customers}</dd></div></dl><details><summary>{ui("See all")} {preview.records} {ui("records")}</summary><dl className="restore-all-counts">{backupTableNames.map(name=><div key={name}><dt>{tableLabels[name]}</dt><dd>{preview.counts[name]}</dd></div>)}</dl></details><p>{preview.replacesShopName ? bangla ? `এই ব্রাউজারে ${preview.replacesShopName} ও এর সব তথ্য বদলে যাবে। বর্তমান তথ্য রাখতে চাইলে আগে ব্যাকআপ নামান।` : `This replaces ${preview.replacesShopName} and its data in this browser. Download a current backup first if you need to keep it.` : ui("This restores the shop on this browser. All records stay on this device.")}</p>{setup ? <Button kind="secondary" disabled={saving} onClick={()=>void backup()}>{ui("Download current backup")}</Button> : null}{message ? <p role="status">{message} {ui("Review and confirm the replacement below.")}</p> : null}<label className="export-checkbox"><input type="checkbox" checked={confirmed} disabled={saving} onChange={event=>setConfirmed(event.target.checked)} />{preview.replacesShopName ? ui("Replace data in this browser with this backup") : ui("Restore this shop on this browser")}</label>{error ? <><p role="alert" className="form-error">{error}</p><Button kind="secondary" disabled={saving} onClick={()=>void refresh()}>{ui("Review latest data")}</Button></> : null}{preparedBackup}<footer className="sheet-actions"><Button disabled={!confirmed || saving} onClick={()=>void restore()}>{saving ? ui("Restoring…") : ui("Restore this backup")}</Button></footer></div> : null}</Modal></div>;
}
export function RestorePage({onBack}:{onBack:()=>void}) {
  return <main className="onboarding"><section className="card onboarding-card"><h1>{ui("Restore your shop")}</h1><p>{ui("Choose a Mise JSON backup. You can review its shop and records before restoring.")}</p><BackupTools /><Button kind="ghost" onClick={onBack}>{ui("Back to setup")}</Button></section></main>;
}
