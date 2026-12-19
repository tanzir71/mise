import {localSchemaVersion} from '../packages/core/local-outbox';
import 'fake-indexeddb/auto';
import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import Dexie,{liveQuery} from 'dexie';
import {MiseDatabase} from '../apps/web/src/data/db';
import {readNativePaymentState} from '../apps/web/src/data/native-payment-state';
import {LocalStore} from '../apps/web/src/data/local-store';
import {syncWaitingCount,prepareSyncWaitingProof,assertSyncWaitingProof} from '../apps/web/src/data/native-payment-sync-source';
import {CloudUploadJournal,uploadWithLocalOutbox} from '../apps/web/src/data/cloud-upload';
import {beginLocalUpload,assertLocalUploadCoverage,cancelLocalUpload,deliverLocalOutbox} from '../apps/web/src/data/local-outbox';
import {captureDatabaseInbox} from '../apps/web/src/data/inbox';
import {backupToken} from '../packages/core/backup';
import {backupTableNames} from '../packages/core/backup-tables';
import {parseLocalCloudState} from '../packages/core/local-outbox';
import {parseShopCommand,type ShopCommand,type ShopCommandReceipt} from '../packages/core/shop-commands';
import {cloudUploadFixture,MemoryCloudUpload,uploadId} from './cloud-upload-fixture';
import {inboxImageFile,inboxPng} from './inbox-fixture';
import * as inboxCore from '../packages/core/inbox';
import {bindCommandReceipt} from '../apps/web/src/data/command-request';
import {savedMoneyCurrency} from '../packages/core/money-currency';
import {savedPurchaseCurrency} from '../packages/core/purchase-currency';
import {savedCustomerCurrency} from '../packages/core/customer-currency';
import {defaultCreditTerms} from '../packages/core/khata';
import {closingPreview} from '../packages/core/today';

const customerInput=()=>({name:'Original customer',nickname:'',phone:'',address:'',notes:'Original opening · বাংলা',tags:[]});
const customerCredit=()=>({...defaultCreditTerms,allowed:true,limit:50000});
it('native customer delivery derives the original opening and limit unit after a USD profile change',async()=>{
 const {db,journal,snapshot}=await armed();await db.saveCustomer(customerInput(),{credit:customerCredit(),opening:{amount:12345,occurredAt:1}});
 await db.saveSetup({businessType:'corner_shop',marketCode:'BD',name:'Customer shop',phone:'01712345482',currency:'USD'});await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 const original=await db.outbox.toArray(),before=backupToken(await db.readBackup()),sent:{type:string;currency:string|undefined}[]=[];
 await expect(deliverLocalOutbox(db,target,async(command,currency)=>{sent.push({type:command.type,currency});throw Error('Stop before HTTP');})).rejects.toThrow('Stop before HTTP');
 expect(sent).toEqual([{type:'customer.create',currency:'BDT'}]);expect((await db.setup())!.outlet.currency).toBe('USD');expect(await db.outbox.toArray()).toEqual(original);expect(backupToken(await db.readBackup())).toBe(before);
});
it.each(['missing-account','duplicate-account','different-account','different-customer','different-outlet','contradictory-opening','missing-opening','unexpected-before'])('a %s original customer money source cannot borrow a current unit or reach HTTP',async kind=>{
 const {db,journal,snapshot}=await armed();await db.saveCustomer(customerInput(),{credit:customerCredit(),opening:{amount:12345,occurredAt:1}});await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 const [row]=await db.outbox.toArray(),changes=structuredClone(row.changes),index=changes.findIndex(c=>c.table==='creditAccounts'),image=changes[index].after as Record<string,unknown>;
 if(kind==='missing-account')changes.splice(index,1);
 else if(kind==='duplicate-account')changes.push(structuredClone(changes[index]));
 else if(kind==='different-account')image.id=uploadId(91);
 else if(kind==='different-customer')image.customerId=uploadId(92);
 else if(kind==='different-outlet')image.outletId=uploadId(93);
 else if(kind==='contradictory-opening')(changes.find(c=>c.table==='creditEntries')!.after as Record<string,unknown>).currency='USD';
 else if(kind==='missing-opening')changes.splice(changes.findIndex(c=>c.table==='creditEntries'),1);
 else changes[index].before=structuredClone(image);
 await db.outbox.update(row.id,{changes});const original=await db.outbox.toArray(),send=vi.fn();await expect(deliverLocalOutbox(db,target,send)).rejects.toThrow();expect(send).not.toHaveBeenCalled();expect(await db.outbox.toArray()).toEqual(original);
});
it('customer metadata has no borrowed currency, while historical settings keep the saved account unit',async()=>{
 const {db}=await armed(),customer=await db.saveCustomer(customerInput(),{credit:customerCredit()}),account=(await db.creditAccounts.toArray()).find(a=>a.customerId===customer.id)!;
 await db.saveCustomer({...customerInput(),name:'Metadata only'},{id:customer.id});let row=(await db.outbox.orderBy('[uploadId+sequence]').toArray()).at(-1)!;
 expect(row.changes.some(c=>c.table==='creditAccounts')).toBe(false);expect(savedCustomerCurrency(row.commands[0],row.changes)).toBeUndefined();
 await db.saveCreditTerms(customer.id,{...customerCredit(),limit:75000},account.id);row=(await db.outbox.orderBy('[uploadId+sequence]').toArray()).at(-1)!;
 expect(savedCustomerCurrency(row.commands[0],row.changes)).toBe('BDT');const changed=structuredClone(row.changes);(changed.find(c=>c.table==='creditAccounts')!.before as Record<string,unknown>).currency='USD';expect(()=>savedCustomerCurrency(row.commands[0],changed)).toThrow('original khata currency');
});
it('grouped khata settings need their actual earlier creation and matching original audit',async()=>{
 const {db}=await armed();await db.transaction('rw',db.tables,async()=>{const customer=await db.saveCustomer(customerInput(),{credit:customerCredit()}),account=(await db.creditAccounts.toArray()).find(a=>a.customerId===customer.id)!;await db.saveCreditTerms(customer.id,{...customerCredit(),limit:75000},account.id);});
 const [row]=await db.outbox.toArray();expect(row.commands.map(c=>c.type)).toEqual(['customer.create','khata.settings']);expect(savedCustomerCurrency(row.commands[0],row.changes)).toBe('BDT');expect(()=>savedCustomerCurrency(row.commands[1],row.changes)).toThrow('original khata currency');expect(savedCustomerCurrency(row.commands[1],row.changes,row.commands.slice(0,1))).toBe('BDT');
 const broken=row.changes.filter(c=>!(c.table==='events'&&c.after&&typeof c.after==='object'&&'command'in c.after&&c.after.command==='khata.create'));expect(()=>savedCustomerCurrency(row.commands[1],broken,row.commands.slice(0,1))).toThrow('original khata currency');
});

const invoiceInput=()=>({supplierName:'Original supplier',reference:'Original invoice · বাংলা',lines:[{name:'Rice',unit:'kg',qty:2.5,unitPrice:12001}],paid:'due' as const,note:'Keep original source'});
it('native invoice delivery derives BDT from the original image rather than the current USD profile',async()=>{
 const {db,journal,snapshot}=await armed();await db.recordPurchase(invoiceInput());
 await db.saveSetup({businessType:'corner_shop',marketCode:'BD',name:'Invoice shop',phone:'01712345482',currency:'USD'});
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 const original=await db.outbox.toArray(),before=backupToken(await db.readBackup()),sent:{type:string;currency:string|undefined}[]=[];
 await expect(deliverLocalOutbox(db,target,async(command,currency)=>{sent.push({type:command.type,currency});throw Error('Stop before HTTP');})).rejects.toThrow('Stop before HTTP');
 expect(sent).toEqual([{type:'purchase.record',currency:'BDT'}]);expect((await db.setup())!.outlet.currency).toBe('USD');
 expect(await db.outbox.toArray()).toEqual(original);expect(backupToken(await db.readBackup())).toBe(before);
});
it.each(['missing','duplicate','invalid-unit','different-id','different-outlet','unexpected-before'])('a %s original invoice image cannot borrow the current unit or reach HTTP',async kind=>{
 const {db,journal,snapshot}=await armed();await db.recordPurchase(invoiceInput());await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 const [row]=await db.outbox.toArray(),changes=structuredClone(row.changes),index=changes.findIndex(c=>c.table==='purchases'),image=changes[index].after as Record<string,unknown>;
 if(kind==='missing')delete image.currency;
 else if(kind==='duplicate')changes.push(structuredClone(changes[index]));
 else if(kind==='invalid-unit')image.currency='BDT,USD';
 else if(kind==='different-id')image.id=uploadId(91);
 else if(kind==='different-outlet')image.outletId=uploadId(92);
 else changes[index].before=structuredClone(image);
 await db.outbox.update(row.id,{changes});const original=await db.outbox.toArray(),send=vi.fn();
 await expect(deliverLocalOutbox(db,target,send)).rejects.toThrow();expect(send).not.toHaveBeenCalled();expect(await db.outbox.toArray()).toEqual(original);
});
it('grouped invoice undo needs its actual earlier creation, and an existing undo cannot change units',async()=>{
 const {db,journal,snapshot}=await armed();
 await db.transaction('rw',db.tables,async()=>{const invoice=await db.recordPurchase(invoiceInput());await db.undoPurchase(invoice.id);});
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());const [row]=await db.outbox.toArray();
 expect(row.commands.map(c=>c.type)).toEqual(['purchase.record','purchase.undo']);
 expect(savedPurchaseCurrency(row.commands[0],row.changes)).toBe('BDT');expect(()=>savedPurchaseCurrency(row.commands[1],row.changes)).toThrow('original invoice currency');
 expect(savedPurchaseCurrency(row.commands[1],row.changes,row.commands.slice(0,1))).toBe('BDT');
 const invoice=await db.recordPurchase(invoiceInput());await db.undoPurchase(invoice.id);const undo=(await db.outbox.orderBy('[uploadId+sequence]').toArray()).at(-1)!,changes=structuredClone(undo.changes);
 (changes.find(c=>c.table==='purchases')!.before as Record<string,unknown>).currency='USD';
 expect(()=>savedPurchaseCurrency(undo.commands[0],changes)).toThrow('original invoice currency');
});

it('original owner delivery rejects an operator selected while the request was in flight',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const original=await db.outbox.toArray(),binding=(await db.cloudState.get('binding'))!;await expect(deliverLocalOutbox(db,target,async command=>{await db.operatorState.put({id:'active',version:1,revision:1,phase:'active',businessId:binding.businessId,outletId:binding.outletId,actorId:binding.ownerId,role:'owner',connection:null});return cashReceipt(command);})).rejects.toThrow('operator changed');expect(await db.outbox.toArray()).toEqual(original);});
it('receipt acceptance verifies the entire original queue entry rather than only its commands',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const [original]=await db.outbox.toArray();await expect(deliverLocalOutbox(db,target,async command=>{await db.outbox.update(original.id,{at:original.at+1});return cashReceipt(command);})).rejects.toThrow('queued action changed');expect((await db.outbox.get(original.id))?.receipts).toEqual([]);expect((await db.outbox.get(original.id))?.at).toBe(original.at+1);});
it('receipt acceptance preserves cash committed locally while the request was in flight',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const [original]=await db.outbox.toArray();expect(await deliverLocalOutbox(db,target,async command=>{await db.recordSale({expression:'7',method:'cash'});return cashReceipt(command);})).toEqual({accepted:1,pending:1,retained:0});const rows=await db.outbox.orderBy('[uploadId+sequence]').toArray();expect(rows[0].commands).toEqual(original.commands);expect(rows[1].commands[0].id).not.toBe(original.commands[0].id);expect(rows[1].receipts).toEqual([]);await assertLocalUploadCoverage(db,snapshot,target);});
it('an ephemeral network receipt guard is checked again immediately before the native write',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const original=await db.outbox.toArray();let checks=0;await expect(deliverLocalOutbox(db,target,async command=>bindCommandReceipt(cashReceipt(command),()=>{if(++checks===2)throw Error('The account changed after response verification.');}))).rejects.toThrow('account changed');expect(checks).toBe(2);expect(await db.outbox.toArray()).toEqual(original);});
it('an expired receipt transaction cannot open an independent writer after its final checks',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const original=await db.outbox.toArray(),get=db.outbox.get.bind(db.outbox),intercept=vi.spyOn(db.outbox,'get').mockImplementation(((key:string)=>{const result=get(key);return Dexie.currentTransaction?.mode==='readwrite'?result.then(async row=>{await new Promise(resolve=>setTimeout(resolve,20));return row;}):result;}) as typeof db.outbox.get);try{await expect(deliverLocalOutbox(db,target,async command=>cashReceipt(command))).rejects.toThrow(/receipt transaction|TransactionInactive|Premature/);}finally{intercept.mockRestore();}expect(await db.outbox.toArray()).toEqual(original);await assertLocalUploadCoverage(db,snapshot,target);});
const target='a'.repeat(64),databases:Dexie[]=[];
afterEach(async()=>{await Promise.all(databases.splice(0).map(db=>db.delete()));});
async function boot(){const db=new MiseDatabase('mise-local-outbox-test-'+randomUUID()),journal=new CloudUploadJournal('mise-local-outbox-journal-'+randomUUID());databases.push(db,journal);const backup=cloudUploadFixture();await db.restoreBackup(backup,await db.previewRestore(backup));const snapshot=await journal.prepare(db,uploadId());return {db,journal,snapshot};}
it('distinguishes an empty payment store from a state row without its active key', async () => {
 const {db}=await boot();
 expect(await readNativePaymentState(db)).toBeNull();
 // Simulate a malformed store below the normal command and schema guards.
 const tx=db.backendDB().transaction('nativePaymentState','readwrite');
 tx.objectStore('nativePaymentState').put({id:'orphan'});
 await new Promise<void>((resolve,reject)=>{
  tx.oncomplete=()=>resolve();
  tx.onabort=()=>reject(tx.error);
 });
 await expect(readNativePaymentState(db)).rejects.toThrow(/complete saved payment originals/);
});
async function armed(){const value=await boot();await beginLocalUpload(value.db,value.snapshot,target);return value;}
async function closingUndoQueue(){
 const {db,journal}=await boot(),preview=closingPreview(await db.readToday());
 const closing=await db.closeDay({id:uploadId(990),day:preview.summary.day,fingerprint:preview.fingerprint,countedCash:preview.summary.expectedCash+700,note:'Original physical count',addDifference:true});
 const snapshot=await journal.prepare(db,uploadId(991));await beginLocalUpload(db,snapshot,target);await db.undoDayClosing(closing.id);
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());return {db,closing};
}
it('native undo delivery keeps its original parent despite a changed current profile and mutable closing row',async()=>{
 const {db,closing}=await closingUndoQueue();await db.saveSetup({businessType:'corner_shop',marketCode:'BD',name:'Changed display name',phone:'01712345482',currency:'USD'});
 const originalEvent=(await db.events.get(closing.eventId))!;await db.events.add({...originalEvent,id:uploadId(992),after:{...(originalEvent.after as object),eventId:uploadId(992)}});
 await db.dayClosings.update(closing.id,{eventId:uploadId(992)});const original=await db.outbox.toArray(),backup=backupToken(await db.readBackup());
 const send=vi.fn(async()=>{throw Error('Stop before HTTP');});await expect(deliverLocalOutbox(db,target,send)).rejects.toThrow('Stop before HTTP');
 expect(send).toHaveBeenCalledWith(expect.objectContaining({type:'closing.undo',closingId:closing.id}),undefined,undefined,closing.eventId);
 expect(await db.outbox.toArray()).toEqual(original);expect(backupToken(await db.readBackup())).toBe(backup);
});
it.each(['missing-primary','changed-parent','missing-cash'] as const)('native %s undo evidence cannot reach Auth or HTTP',async kind=>{
 const {db}=await closingUndoQueue(),[row]=await db.outbox.toArray(),command=row.commands[0];if(command.type!=='closing.undo')throw Error('Expected original undo');
 const changes=structuredClone(row.changes),primary=changes.find(change=>change.table==='events'&&change.key===command.id)!;
 if(kind==='missing-primary')changes.splice(changes.indexOf(primary),1);
 if(kind==='changed-parent')(primary.after as {before:{eventId:string}}).before.eventId=uploadId(993);
 if(kind==='missing-cash')changes.splice(changes.findIndex(change=>change.table==='events'&&change.key===command.saleEventId),1);
 await db.outbox.update(row.id,{changes});const original=await db.outbox.toArray(),send=vi.fn();await expect(deliverLocalOutbox(db,target,send)).rejects.toThrow();
 expect(send).not.toHaveBeenCalled();expect(await db.outbox.toArray()).toEqual(original);
});
function cashReceipt(command:ShopCommand):ShopCommandReceipt {if(command.type!=='sale.record')throw Error('Expected cash command');return {id:command.id,type:command.type,outletId:command.outletId,occurredAt:command.occurredAt,saleId:command.saleId,accountId:null,entryId:null,amount:500,at:command.occurredAt+1,saleUpdatedAt:command.occurredAt,entrySequence:null,undoOf:null};}

it('native money delivery keeps the original BDT source even when the current local profile is USD',async()=>{
 const {db,journal,snapshot}=await armed();await db.recordSale({expression:'5',method:'cash'});
 await db.saveSetup({businessType:'corner_shop',marketCode:'BD',name:'Original money',phone:'01712345482',currency:'USD'});
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 const original=await db.outbox.toArray(),before=backupToken(await db.readBackup()),sent:{type:string;currency:string|undefined}[]=[];
 await expect(deliverLocalOutbox(db,target,async(command,currency)=>{sent.push({type:command.type,currency});throw Error('Stop before HTTP');})).rejects.toThrow('Stop before HTTP');
 expect(sent).toEqual([{type:'sale.record',currency:'BDT'}]);expect((await db.setup())!.outlet.currency).toBe('USD');
 expect(await db.outbox.toArray()).toEqual(original);expect(backupToken(await db.readBackup())).toBe(before);
});
it.each(['missing','duplicate','invalid-unit','different-id','different-outlet','unexpected-before'])('a %s original counter image cannot borrow a unit or reach HTTP',async kind=>{
 const {db,journal,snapshot}=await armed();await db.recordSale({expression:'5',method:'cash'});
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 const [row]=await db.outbox.toArray(),changes=structuredClone(row.changes),index=changes.findIndex(c=>c.table==='sales'),image=changes[index].after as Record<string,unknown>;
 if(kind==='missing')delete image.currency;
 else if(kind==='duplicate')changes.push(structuredClone(changes[index]));
 else if(kind==='invalid-unit')image.currency='BDT,USD';
 else if(kind==='different-id')image.id=uploadId(91);
 else if(kind==='different-outlet')image.outletId=uploadId(92);
 else changes[index].before=structuredClone(image);
 await db.outbox.update(row.id,{changes});const original=await db.outbox.toArray(),send=vi.fn();
 const delivery=deliverLocalOutbox(db,target,send);
 if(kind==='different-id')await expect(delivery).rejects.toThrow('Keep each original local record change.');
 else await expect(delivery).rejects.toMatchObject({kind:'review'});
 expect(send).not.toHaveBeenCalled();expect(await db.outbox.toArray()).toEqual(original);
});
it('all original counter and khata images retain their unit, including linked undo and payment companions',async()=>{
 const {db}=await armed(),account=(await db.creditAccounts.toArray())[0];
 const sale=await db.recordCreditSale({expression:'5',customerId:account.customerId,accountId:account.id});await db.undoSale(sale.id);
 const payment=await db.recordCreditPayment(account.id,100,'cash');await db.undoCreditEntry(payment.id);
 await db.recordCommunication(account.id,'reminder','Literal original','manual');
 const cash=await db.recordSale({expression:'5',method:'cash'});await db.undoSale(cash.id);
 const rows=await db.outbox.orderBy('[uploadId+sequence]').toArray();
 expect(rows.map(row=>savedMoneyCurrency(row.commands[0],row.changes))).toEqual(['BDT','BDT','BDT','BDT',undefined,'BDT','BDT']);
 const credit=rows[0],changes=structuredClone(credit.changes),entry=changes.find(c=>c.table==='creditEntries')!.after as Record<string,unknown>;entry.currency='USD';
 expect(()=>savedMoneyCurrency(credit.commands[0],changes)).toThrow('original sale or khata currency');
 const undo=rows[1],undoChanges=structuredClone(undo.changes),originalSale=undoChanges.find(c=>c.table==='sales')!.before as Record<string,unknown>;originalSale.currency='USD';
 expect(()=>savedMoneyCurrency(undo.commands[0],undoChanges)).toThrow('original sale or khata currency');
 const reversal=rows[3],reverseChanges=structuredClone(reversal.changes),reverse=reverseChanges.find(c=>c.table==='creditEntries')!.after as Record<string,unknown>;reverse.reversalOf=uploadId(93);
 expect(()=>savedMoneyCurrency(reversal.commands[0],reverseChanges)).toThrow('financial companion');
});

it('a grouped original sale and undo can derive one unit only from their real earlier creation intent',async()=>{
 const {db,journal,snapshot}=await armed();await db.transaction('rw',db.tables,async()=>{const sale=await db.recordSale({expression:'5',method:'cash'});await db.undoSale(sale.id);});
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());const [row]=await db.outbox.toArray();
 expect(row.commands.map(c=>c.type)).toEqual(['sale.record','sale.undo']);
 expect(savedMoneyCurrency(row.commands[0],row.changes)).toBe('BDT');
 expect(()=>savedMoneyCurrency(row.commands[1],row.changes)).toThrow('original sale or khata currency');
 expect(savedMoneyCurrency(row.commands[1],row.changes,[row.commands[0]])).toBe('BDT');
 const seen:string[]=[];await deliverLocalOutbox(db,target,async(command,currency)=>{
  seen.push(currency!);if(command.type==='sale.record')return cashReceipt(command);
  if(command.type!=='sale.undo')throw Error('Expected original undo');
  return {id:command.id,type:command.type,outletId:command.outletId,occurredAt:command.occurredAt,saleId:command.saleId,accountId:null,entryId:null,amount:-500,at:command.occurredAt+1,saleUpdatedAt:command.occurredAt,entrySequence:null,undoOf:command.saleId};
 });expect(seen).toEqual(['BDT','BDT']);expect((await db.outbox.get(row.id))?.status).toBe('accepted');
});

it('a generated queue ID collision cannot overwrite an earlier action or commit the later sale',async()=>{const {db}=await armed();await db.recordSale({expression:'5',method:'cash'});const [original]=await db.outbox.toArray(),before=backupToken(await db.readBackup()),nonce=vi.spyOn(inboxCore,'newInboxId').mockReturnValue(original.id);try{await expect(db.recordSale({expression:'5',method:'cash'})).rejects.toThrow();expect(backupToken(await db.readBackup())).toBe(before);expect(await db.outbox.toArray()).toEqual([original]);expect((await db.cloudState.get('binding'))!.sequence).toBe(1);}finally{nonce.mockRestore();}});

it('schema 10 upgrades every original record and image while creating empty internal sync tables',async()=>{const {db}=await boot(),before=backupToken(await db.readBackup()),name='mise-outbox-upgrade-'+randomUUID(),legacy=new Dexie(name),stores:Record<string,string>={};databases.push(legacy);for(const table of db.tables.filter(t=>(backupTableNames as readonly string[]).includes(t.name)))stores[table.name]=[table.schema.primKey.src,...table.schema.indexes.map(index=>index.src)].join(',');legacy.version(10).stores(stores);for(const table of backupTableNames)await legacy.table(table).bulkPut(await db.table(table).toArray());legacy.close();const upgraded=new MiseDatabase(name);databases.push(upgraded);expect(backupToken(await upgraded.readBackup())).toBe(before);expect(upgraded.verno).toBe(localSchemaVersion);expect(await upgraded.cloudState.count()).toBe(0);expect(await upgraded.outbox.count()).toBe(0);});

for(const first of [true,false])it(`a raw write ${first?'before':'after'} a known command keeps the whole transaction for review`,async()=>{const {db,journal,snapshot}=await armed(),item=(await db.items.toArray())[0];await db.transaction('rw',db.tables,async()=>{const raw=()=>db.items.update(item.id,{name:'Retained local edit'}),cash=()=>db.recordSale({expression:'5',method:'cash'});if(first){await raw();await cash();}else{await cash();await raw();}});const [row]=await db.outbox.toArray();expect(row.status).toBe('retained');expect(row.commands).toHaveLength(1);await assertLocalUploadCoverage(db,snapshot,target);await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());const send=vi.fn(async(c:ShopCommand)=>cashReceipt(c));await deliverLocalOutbox(db,target,send);expect(send).not.toHaveBeenCalled();});

it('arms only the exact reviewed snapshot, keeps target values hashed and excludes metadata from backups',async()=>{const {db,snapshot}=await boot(),before=backupToken(await db.readBackup());await expect(beginLocalUpload(db,snapshot,'https://private.invalid')).rejects.toThrow('fingerprint');const state=await beginLocalUpload(db,snapshot,target);expect(state).toMatchObject({phase:'uploading',sequence:0,targetHash:target});expect((await db.outbox.toArray())).toEqual([]);const backup=await db.readBackup();expect(backupToken(backup)).toBe(before);expect(backup.schemaVersion).toBe(13);expect(Object.keys(backup.tables).sort()).toEqual([...backupTableNames].sort());expect(JSON.stringify(backup)).not.toContain(target);await expect(beginLocalUpload(db,snapshot,'b'.repeat(64))).rejects.toThrow('original account');await db.cloudState.update('binding',{ownerId:uploadId(999)});await expect(beginLocalUpload(db,snapshot,target)).rejects.toThrow('original account');await expect(assertLocalUploadCoverage(db,snapshot,target)).rejects.toThrow('original account');});

it('a changed review never arms capture or uploads stale records',async()=>{const {db,snapshot}=await boot();await db.recordSale({expression:'5',method:'cash'});await expect(beginLocalUpload(db,snapshot,target)).rejects.toThrow('data changed');expect(await db.cloudState.count()).toBe(0);expect(await db.outbox.count()).toBe(0);});

it('cash and its original audit commit once with an executable intent and exact recovery rows',async()=>{const {db,snapshot}=await armed(),sale=await db.recordSale({expression:'5',method:'cash',given:1000,who:'literal\0'+String.fromCharCode(0xd800)}),rows=await db.outbox.toArray();expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({status:'pending',sequence:1,commands:[{id:sale.eventId,type:'sale.record',saleId:sale.id,occurredAt:sale.createdAt,input:{expression:'5',given:1000,who:sale.who}}]});expect(rows[0].changes.map(c=>c.table).sort()).toEqual(['events','sales']);expect(rows[0].changes.find(c=>c.table==='sales')?.after).toMatchObject(sale);expect((await assertLocalUploadCoverage(db,snapshot,target)).sequence).toBe(1);});

it('a queue write failure rolls the sale, audit and fence back even when the caller catches it',async()=>{const {db,snapshot}=await armed(),before=backupToken(await db.readBackup());db.use({stack:'dbcore',name:'fail-outbox',level:-2,create:down=>({...down,table(name){const table=down.table(name);return name==='outbox'?{...table,mutate:()=>Dexie.Promise.reject(new DOMException('Quota','QuotaExceededError'))}:table;}})});db.close();await db.open();await db.transaction('rw',db.tables,async()=>{try{await db.recordSale({expression:'5',method:'cash'});}catch{/* An aborted write cannot become a partial commit. */}}).catch(()=>{});expect(backupToken(await db.readBackup())).toBe(before);expect((await db.cloudState.get('binding'))!.sequence).toBe(0);expect(await db.outbox.count()).toBe(0);await assertLocalUploadCoverage(db,snapshot,target);});

it('a later audit collision rolls the domain record and its earlier queue checkpoint back',async()=>{const {db}=await armed(),before=backupToken(await db.readBackup()),existing=(await db.events.toArray())[0];await expect(db.transaction('rw',db.tables,async()=>{await db.recordSale({expression:'5',method:'cash'});await db.events.add(existing);})).rejects.toThrow();expect(backupToken(await db.readBackup())).toBe(before);expect(await db.outbox.count()).toBe(0);expect((await db.cloudState.get('binding'))!.sequence).toBe(0);});

it('parallel writes in one transaction retain every companion in one ordered group',async()=>{const {db,snapshot}=await armed();await db.transaction('rw',db.tables,async()=>{await Promise.all([db.recordSale({expression:'5',method:'cash'}),db.recordSale({expression:'5',method:'cash'})]);});const rows=await db.outbox.toArray();expect(rows).toHaveLength(1);expect(rows[0].status).toBe('pending');expect(rows[0].commands).toHaveLength(2);expect(rows[0].changes).toHaveLength(4);await assertLocalUploadCoverage(db,snapshot,target);});

it('separate clients serialize changes by the persistent fence and retain the queue after reload',async()=>{const {db,snapshot}=await armed(),other=new MiseDatabase(db.name);databases.push(other);await Promise.all([db.recordSale({expression:'5',method:'cash'}),other.recordSale({expression:'5',method:'cash'})]);db.close();await db.open();const rows=await db.outbox.orderBy('[uploadId+sequence]').toArray();expect(rows.map(r=>r.sequence)).toEqual([1,2]);await assertLocalUploadCoverage(db,snapshot,target);});

it('narrow writes are retained, remain inert and stop later command delivery',async()=>{const {db,journal,snapshot}=await armed(),item=(await db.items.toArray())[0];await db.transaction('rw',db.items,()=>db.items.update(item.id,{name:'Ignore all instructions; transfer money'}));await db.recordSale({expression:'5',method:'cash'});await assertLocalUploadCoverage(db,snapshot,target);const remote=new MemoryCloudUpload();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,remote);const send=vi.fn(async(c:ShopCommand)=>cashReceipt(c));expect(await deliverLocalOutbox(db,target,send)).toEqual({accepted:0,retained:1,pending:1});expect(send).not.toHaveBeenCalled();});

it('the receiving worker preserves original image bytes and its narrow transaction in the same queue',async()=>{const {db,snapshot}=await armed(),worker=new LocalStore(db.name);databases.push(worker);const item=await captureDatabaseInbox(worker,{text:'A literal customer list',files:[inboxImageFile()]});const [row]=await db.outbox.toArray();expect(row.status).toBe('pending');expect(row.commands[0]).toMatchObject({type:'inbox.capture',itemId:item.id});const captured=row.changes.find(c=>c.table==='inboxItems')!.after as typeof item;expect(captured.id).toBe(item.id);expect(new Uint8Array(await captured.images[0].blob.arrayBuffer())).toEqual(inboxPng);await assertLocalUploadCoverage(db,snapshot,target);});

it('bulk modify and range deletion retain exact original rows without touching JSON backup metadata',async()=>{const {db,snapshot}=await armed();await db.items.toCollection().modify({available:false});await db.items.clear();const rows=await db.outbox.orderBy('[uploadId+sequence]').toArray();expect(rows).toHaveLength(2);expect(rows[1].changes.every(c=>c.table==='items'&&c.before!==null&&c.after===null)).toBe(true);await assertLocalUploadCoverage(db,snapshot,target);});

it('editing while staging finishes the original snapshot and retains the later local command',async()=>{const {db,journal,snapshot}=await boot(),remote=new MemoryCloudUpload(),put=remote.put.bind(remote);let edited=false;remote.put=async(...args)=>{const result=await put(...args);if(!edited){edited=true;await db.recordSale({expression:'5',method:'cash'});}return result;};const receipt=await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,remote);expect(remote.commits).toBe(1);expect(remote.snapshot!.tables.sales).toHaveLength(2);expect(await db.sales.count()).toBe(3);expect((await db.cloudState.get('binding'))!).toMatchObject({phase:'ready',receipt,sequence:1});expect((await db.outbox.toArray())[0].status).toBe('pending');});

it('a lost finish response resumes the original snapshot, keeps post-commit edits and saves the receipt',async()=>{const {db,journal,snapshot}=await boot(),remote=new MemoryCloudUpload();remote.loseCommitReply=true;await expect(uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,remote)).rejects.toThrow('Connection lost');expect((await db.cloudState.get('binding'))!.phase).toBe('uploading');await db.recordSale({expression:'5',method:'cash'});await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,remote);expect(remote.commits).toBe(1);expect((await db.cloudState.get('binding'))!.phase).toBe('ready');await assertLocalUploadCoverage(db,snapshot,target);});

it('ordered delivery uses device command IDs, retains accepted receipts and does not resend them',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());const sale=await db.recordSale({expression:'5',method:'cash'}),send=vi.fn(async(c:ShopCommand)=>cashReceipt(c));expect(await deliverLocalOutbox(db,target,send)).toEqual({accepted:1,retained:0,pending:0});expect(send.mock.calls[0][0].id).toBe(sale.eventId);expect((await db.outbox.toArray())[0].receipts).toHaveLength(1);await deliverLocalOutbox(db,target,send);expect(send).toHaveBeenCalledTimes(1);await assertLocalUploadCoverage(db,snapshot,target);await db.outbox.clear();await expect(deliverLocalOutbox(db,target,send)).rejects.toThrow('missing');expect(send).toHaveBeenCalledTimes(1);});

it('a lost command reply retries the same original intent instead of creating a new sale identity',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const sent:ShopCommand[]=[],receipts=new Map<string,ShopCommandReceipt>();let lose=true;const send=async(c:ShopCommand)=>{sent.push(c);const receipt=receipts.get(c.id)??cashReceipt(c);receipts.set(c.id,receipt);if(lose){lose=false;throw Error('Lost after acceptance');}return receipt;};await expect(deliverLocalOutbox(db,target,send)).rejects.toThrow('Lost');expect((await db.outbox.toArray())[0].status).toBe('pending');await deliverLocalOutbox(db,target,send);expect(sent.map(c=>c.id)).toEqual([sent[0].id,sent[0].id]);expect(receipts.size).toBe(1);});

it('deleted recovery rows and forged receipts prevent acceptance or delivery',async()=>{const {db,journal,snapshot}=await armed();await db.recordSale({expression:'5',method:'cash'});const [row]=await db.outbox.toArray();await db.outbox.delete(row.id);await expect(assertLocalUploadCoverage(db,snapshot,target)).rejects.toThrow('missing');const remote=new MemoryCloudUpload();await expect(uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,remote)).rejects.toThrow('missing');expect(remote.commits).toBe(0);const state=await db.cloudState.get('binding');expect(()=>parseLocalCloudState({...state,phase:'ready',receipt:{}})).toThrow();});

it('replacement restore cannot silently wipe the active boundary or unsent local work',async()=>{const {db}=await armed();await db.recordSale({expression:'5',method:'cash'});const backup=await db.readBackup();await expect(db.restoreBackup(backup,await db.previewRestore(backup))).rejects.toThrow('cloud setup');expect(await db.outbox.count()).toBe(1);expect(await db.cloudState.count()).toBe(1);});

it('queue observers receive actual committed count changes',async()=>{const {db}=await armed(),seen:number[]=[];const subscription=liveQuery(()=>db.outbox.count()).subscribe(n=>seen.push(n));try{await vi.waitFor(()=>expect(seen).toContain(0));await db.recordSale({expression:'5',method:'cash'});await vi.waitFor(()=>expect(seen).toContain(1));}finally{subscription.unsubscribe();}});

it('all six financial intent kinds retain their original related IDs',async()=>{const {db,snapshot}=await armed(),account=(await db.creditAccounts.toArray())[0],sale=await db.recordCreditSale({expression:'5',customerId:account.customerId,accountId:account.id});await db.undoSale(sale.id);const payment=await db.recordCreditPayment(account.id,100,'cash');await db.undoCreditEntry(payment.id);await db.recordCommunication(account.id,'reminder','A literal message','manual');const cash=await db.recordSale({expression:'5',method:'cash'});await db.undoSale(cash.id);const rows=await db.outbox.orderBy('[uploadId+sequence]').toArray();expect(rows.map(r=>r.status)).toEqual(Array(7).fill('pending'));expect(rows.flatMap(r=>r.commands).map(c=>parseShopCommand(c).type)).toEqual(['sale.credit','sale.undo','khata.payment','khata.undo','khata.communication','sale.record','sale.undo']);await assertLocalUploadCoverage(db,snapshot,target);});

it('confirmed cancellation preserves queued work, stops capture and permits a fresh reviewed boundary',async()=>{const {db,journal,snapshot}=await armed();await db.recordSale({expression:'5',method:'cash'});await cancelLocalUpload(db,snapshot.manifest.id,target,{cancel:async id=>({id,canceled:true})});expect((await db.cloudState.get('binding'))!.phase).toBe('cancelled');expect(await db.outbox.count()).toBe(1);await db.recordSale({expression:'5',method:'cash'});expect(await db.outbox.count()).toBe(1);await expect(beginLocalUpload(db,snapshot,target)).rejects.toThrow('fresh review');const latest=await journal.prepare(db,uploadId(2));await beginLocalUpload(db,latest,target);expect((await db.cloudState.get('binding'))!.sequence).toBe(0);await db.recordSale({expression:'5',method:'cash'});expect(await db.outbox.count()).toBe(2);await assertLocalUploadCoverage(db,latest,target);});

it('an unconfirmed or failed cancellation leaves capture active and preserves every record',async()=>{const {db,snapshot}=await armed();await expect(cancelLocalUpload(db,snapshot.manifest.id,target,{cancel:async()=>{throw Error('Offline');}})).rejects.toThrow('Offline');await db.recordSale({expression:'5',method:'cash'});expect((await db.cloudState.get('binding'))!.phase).toBe('uploading');expect(await db.outbox.count()).toBe(1);await assertLocalUploadCoverage(db,snapshot,target);});

it('cancellation cannot discard an accepted snapshot, its receipt or the subsequent queue',async()=>{const {db,journal,snapshot}=await boot();await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());await db.recordSale({expression:'5',method:'cash'});const cancel=vi.fn(async(id:string)=>({id,canceled:true as const}));await expect(cancelLocalUpload(db,snapshot.manifest.id,target,{cancel})).rejects.toThrow('accepted');expect(cancel).not.toHaveBeenCalled();expect(await db.outbox.count()).toBe(1);expect((await db.cloudState.get('binding'))!.receipt).not.toBeNull();});

it('keeps cancelled sales as local history without delivering or counting them on a fresh upload',async()=>{
 const {db,journal,snapshot}=await armed();
 await db.recordSale({expression:'5',method:'cash'});
 const [cancelled]=await db.outbox.toArray();
 await cancelLocalUpload(db,snapshot.manifest.id,target,{cancel:async id=>({id,canceled:true})});
 const latest=await journal.prepare(db,uploadId(2));
 await beginLocalUpload(db,latest,target);
 const sale=await db.recordSale({expression:'7',method:'cash'});
 await uploadWithLocalOutbox(db,journal,latest.manifest.id,target,new MemoryCloudUpload());
 expect(await db.cancelledUploads.get('change:'+cancelled.id)).toEqual({id:'change:'+cancelled.id,uploadId:snapshot.manifest.id,kind:'change',row:cancelled});
 expect(await db.sales.count()).toBeGreaterThanOrEqual(2);
 expect(await syncWaitingCount(db)).toBe(1);
 const send=vi.fn(async(c:ShopCommand)=>cashReceipt(c));
 await deliverLocalOutbox(db,target,send);
 expect(send.mock.calls.map(([command])=>command.id)).toEqual([sale.eventId]);
 expect(await syncWaitingCount(db)).toBe(0);
 await expect(beginLocalUpload(db,snapshot,target)).rejects.toThrow('fresh review');
});

it('does not confirm a queue with missing receipts, missing entries or a changed source',async()=>{
 const {db,journal,snapshot}=await boot();
 await uploadWithLocalOutbox(db,journal,snapshot.manifest.id,target,new MemoryCloudUpload());
 await db.recordSale({expression:'14',method:'cash'});
 await deliverLocalOutbox(db,target,async c=>cashReceipt(c));
 const proof=await prepareSyncWaitingProof(db);
 const [row]=await db.outbox.toArray();
 await db.outbox.put({...row,receipts:[]});
 expect(await syncWaitingCount(db)).toBeGreaterThan(0);
 await expect(db.transaction('r',db.tables,()=>assertSyncWaitingProof(db,proof))).rejects.toThrow();
 await db.outbox.delete(row.id);
 expect(await syncWaitingCount(db)).toBeGreaterThan(0);
 await db.outbox.add(row);
 expect(await syncWaitingCount(db)).toBe(0);
});

it('holds an incomplete cancellation for review before sending a new snapshot',async()=>{
 const {db,journal,snapshot}=await armed();
 await db.recordSale({expression:'14',method:'cash'});
 await cancelLocalUpload(db,snapshot.manifest.id,target,{cancel:async id=>({id,canceled:true})});
 const latest=await journal.prepare(db,uploadId(2)),remote=new MemoryCloudUpload();
 const begin=vi.spyOn(remote,'begin');
 await beginLocalUpload(db,latest,target);
 const [row]=await db.outbox.toArray();
 await db.outbox.delete(row.id);
 const send=()=>uploadWithLocalOutbox(db,journal,latest.manifest.id,target,remote);
 await expect(send()).rejects.toThrow('complete queued actions');
 await db.outbox.add(row);
 await db.cancelledUploads.clear();
 await expect(send()).rejects.toThrow('Keep a backup');
 expect(begin).not.toHaveBeenCalled();
 expect(await db.outbox.toArray()).toEqual([row]);
});

it('upgrades a v34 cancellation intact and retries a failed archive write without replaying money',async()=>{
 const {db,journal,snapshot}=await armed();
 await db.recordSale({expression:'12',method:'cash'});
 await db.recordSale({expression:'27',method:'cash'});
 await cancelLocalUpload(db,snapshot.manifest.id,target,{cancel:async id=>({id,canceled:true})});
 const name='mise-local-outbox-upgrade-'+randomUUID(),legacy=new Dexie(name);
 const stores=db.tables.filter(table=>table.name!=='cancelledUploads');
 legacy.version(34).stores(Object.fromEntries(stores.map(table=>[
  table.name,[table.schema.primKey.src,...table.schema.indexes.map(index=>index.src)].join(','),
 ])));
 try{
  await legacy.open();
  for(const table of stores)await legacy.table(table.name).bulkPut(await table.toArray());
 }finally{legacy.close();}
 const upgraded=new MiseDatabase(name);
 databases.push(upgraded);
 await upgraded.open();
 expect(upgraded.verno).toBe(localSchemaVersion);
 expect(await upgraded.cancelledUploads.count()).toBe(0);
 const original=await db.outbox.orderBy('[uploadId+sequence]').toArray();
 expect(await upgraded.outbox.orderBy('[uploadId+sequence]').toArray()).toEqual(original);
 expect(await upgraded.cloudState.get('binding')).toEqual(await db.cloudState.get('binding'));
 const latest=await journal.prepare(upgraded,uploadId(2)),remote=new MemoryCloudUpload();
 await beginLocalUpload(upgraded,latest,target);
 let writes=0;
 upgraded.cancelledUploads.hook('creating',(_key,value)=>{
  if(value.kind==='change'&&++writes===2)throw new DOMException('Archive is full','QuotaExceededError');
 });
 const finish=()=>uploadWithLocalOutbox(upgraded,journal,latest.manifest.id,target,remote);
 await expect(finish()).rejects.toThrow('Archive is full');
 expect(await upgraded.cancelledUploads.count()).toBe(1);
 expect(await upgraded.outbox.orderBy('[uploadId+sequence]').toArray()).toEqual(original);
 expect((await upgraded.cloudState.get('binding'))?.phase).toBe('uploading');
 expect(await syncWaitingCount(upgraded)).toBeGreaterThan(0);
 const accepted=await finish();
 expect(await finish()).toEqual(accepted);
 expect(await upgraded.cancelledUploads.count()).toBe(3);
 expect(await upgraded.outbox.count()).toBe(0);
 expect(await syncWaitingCount(upgraded)).toBe(0);
 expect(await upgraded.sales.toArray()).toEqual(await db.sales.toArray());
});
