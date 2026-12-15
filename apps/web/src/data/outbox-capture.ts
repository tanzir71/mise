import Dexie,{type Transaction} from 'dexie';
import {assertShopAudit,requiredShopEvents} from '@mise/core/command-audit';
import type {DBCore,DBCoreMutateRequest,DBCoreTable,DBCoreTransaction} from 'dexie';
import {backupTableNames,type BackupTable} from '@mise/core/backup-tables';
import {nativePaymentWriteTables} from '@mise/core/native-payment-outbox';
import type {LocalRowChange} from '@mise/core/local-outbox';
import {localSyncTableNames,parseLocalCloudState,type LocalCloudState,type LocalOutboxEntry} from '@mise/core/local-outbox';
import {newInboxId} from '@mise/core/inbox';
import {parseShopCommand,type ShopCommand} from '@mise/core/shop-commands';
import {localOperatorTableNames} from '@mise/core/operators';
import {canonicalWritesFor,hasCanonicalWrites,nativeRowHash} from './canonical-writes';
import {syncDownloadToken} from '@mise/core/sync-download';
import {ReconciliationError} from '@mise/core/sync-materialize';

interface Capture {state:LocalCloudState;entry:LocalOutboxEntry;changes:Map<string,LocalOutboxEntry['changes'][number]>;persist:Promise<void>;inserted?:boolean}
const intents=new WeakMap<Transaction,readonly ShopCommand[]>();
interface NativeWritingCapture {
 commandId:string; changes:Map<string,LocalRowChange>;
 group?:{id:string;index:number}; marker?:Capture;
}
const nativeIntents=new WeakMap<Transaction,NativeWritingCapture>();
const nativeMetadataProjectors=new WeakMap<Dexie,(trans:DBCoreTransaction,capture:NativeWritingCapture,changes:readonly LocalRowChange[])=>Promise<void>>();
function currentNativeIntent():NativeWritingCapture|undefined {for(let tx:Transaction|undefined=Dexie.currentTransaction;tx;tx=tx.parent){const value=nativeIntents.get(tx);if(value)return value;}return undefined;}
/** Captures actual native writes in their existing transaction. The command is
 * supplied by the checked native executor; row changes never infer an intent. */
export async function withNativeOutboxCapture<T>(db:Dexie,commandId:string,write:()=>Promise<T>,metadata:readonly LocalRowChange[]=[]){
 metadata=structuredClone([...metadata]);
 const tx=Dexie.currentTransaction;
 if(!tx||tx.db!==db||tx.mode!=='readwrite'||hasCanonicalWrites(tx)||currentNativeIntent()||currentIntent())throw Error('Keep native payment writes in their own checked transaction.');
 const captured:NativeWritingCapture={commandId,changes:new Map()};nativeIntents.set(tx,captured);
 try{
  const result=await write();
  if(metadata.length){
   const project=nativeMetadataProjectors.get(db);if(!project)throw Error('Keep the native metadata in its actual transaction.');
   await project(tx.idbtrans as DBCoreTransaction,captured,metadata);
  }
  if(!captured.group||!captured.changes.size)throw Error('Keep every actual native payment row.');
  return {result,group:captured.group,changes:[...captured.changes.values()],marker:captured.marker?{state:structuredClone(captured.marker.state),entry:structuredClone(captured.marker.entry)}:null};
 }catch(error){try{tx.abort();}catch{/* A caught quota/companion failure must still roll all money back. */}throw error;}
 finally{nativeIntents.delete(tx);}
}

/** Annotate the actual writes, never infer authority or a command from stored row changes. */
export async function withOutboxIntent<T>(db:Dexie,input:ShopCommand,write:()=>Promise<T>):Promise<T>{
 return withOutboxIntents(db,[input],write);
}
/** One atomic local group, with durable delivery progress for each original intent. */
export async function withOutboxIntents<T>(db:Dexie,inputs:readonly ShopCommand[],write:()=>Promise<T>):Promise<T>{
 const tx=Dexie.currentTransaction;if(!tx||tx.db!==db||tx.mode!=='readwrite')throw new Error('Queue the command in its local write transaction.');
 if(currentNativeIntent())throw new ReconciliationError('integrity');
 if(hasCanonicalWrites(tx))throw new ReconciliationError('integrity');
 const previous=intents.get(tx),commands=inputs.map(parseShopCommand);if(!commands.length||commands.length>1000||new Set(commands.map(command=>command.id)).size!==commands.length)throw new Error('Keep between one and 1,000 distinct original commands.');intents.set(tx,commands);
 try{
  // Check inside the same transaction even when this installation is offline.
  // A previous event cannot stand in for a new command or be overwritten.
  const events = tx.table('events');
  const required = commands.flatMap(requiredShopEvents);
  const ids = required.map(event => event.id);
  if (new Set(ids).size !== ids.length || await events.where(':id').anyOf(ids).count()) {
   throw new Error('Keep each original audit event. This command was already recorded.');
  }
  const result = await write();
  const saved = await events.bulkGet(ids);
  required.forEach((expected, index) => assertShopAudit(expected, saved[index]));
  return result;
 }catch(error){try{tx.abort();}catch{/* A failed financial command stays atomic even if its caller catches it. */}throw error;}finally{if(previous)intents.set(tx,previous);else intents.delete(tx);}
}
function currentIntent():readonly ShopCommand[]|undefined {for(let tx:Transaction|undefined=Dexie.currentTransaction;tx;tx=tx.parent){const commands=intents.get(tx);if(commands)return commands;}return undefined;}
/** All writes, including the receiving worker and narrow/raw transactions, share this fence. */
export function installOutboxCapture(db:Dexie):void {
 // Below user hooks (2), above observability (0): internal writes still notify readers.
 db.use({stack:'dbcore',name:'mise-local-outbox',level:1,create(down:DBCore){
  const enabled=localSyncTableNames.every(name=>down.schema.tables.some(t=>t.name===name));
  if(!enabled)return down;
  const states=down.table('cloudState'),outbox=down.table('outbox'),contexts=new WeakMap<DBCoreTransaction,Promise<Capture|null>>(),nativeGroups=new WeakMap<DBCoreTransaction,{id:string;next:number;bound:boolean}>();
  const keep=<T>(promise:Promise<T>)=>Dexie.Promise.resolve(promise);
  function context(trans:DBCoreTransaction):Promise<Capture|null>{
   let promise=contexts.get(trans);
   if(!promise){promise=keep(states.get({trans,key:'binding'})).then((value:unknown)=>{if(value===undefined)return null;const state=parseLocalCloudState(value);if(state.phase==='cancelled')return null;if(state.sequence===Number.MAX_SAFE_INTEGER)throw new Error('The local change queue is full. Keep a backup.');return {state,entry:{id:newInboxId(),version:1,uploadId:state.uploadId,businessId:state.businessId,outletId:state.outletId,sequence:state.sequence+1,at:Date.now(),status:'pending' as const,commands:[],receipts:[],changes:[]},changes:new Map(),persist:Dexie.Promise.resolve()};});contexts.set(trans,promise);}
   return promise;
  }
  function nativeGroup(trans:DBCoreTransaction,native:NativeWritingCapture,capture:Capture|null){
   let group=nativeGroups.get(trans);if(!group){group={id:native.commandId,next:0,bound:!!capture};nativeGroups.set(trans,group);}
   if(!native.group){if(group.next>=1000)throw Error('Keep a bounded native command group.');native.group={id:group.id,index:group.next++};}
   if(capture)native.marker=capture;
  }
  function persistCapture(trans:DBCoreTransaction,capture:Capture){
   capture.entry.changes=[...capture.changes.values()];
   const pending=keep(capture.persist).then(()=>keep(outbox.mutate({type:capture.inserted?'put':'add',trans,values:[structuredClone(capture.entry)]})).then(saved=>{
    if(saved.numFailures)throw new Error('The local change could not be queued.');
    capture.inserted=true;
    return keep(states.mutate({type:'put',trans,values:[{...capture.state,sequence:capture.entry.sequence}]})).then(updated=>{if(updated.numFailures)throw new Error('The local change fence could not be saved.');});
   }));capture.persist=pending;return pending;
  }
  // Only metadata emitted by the checked native executor is represented here.
  // Financial effects still pass through the ordinary table mutation capture.
  nativeMetadataProjectors.set(db,(trans,native,changes)=>keep(context(trans)).then(capture=>{
   if(capture?.entry.commands.length)throw Error('Keep native metadata separate from legacy command intents.');
   const keys=new Set<string>();
   for(const change of changes){
    const identity=change.table+'\0'+change.key,event=change.after as {command?:string}|null;
    if(keys.has(identity)||native.changes.has(identity)||change.after===null||
      (change.table!=='payments'&&(change.table!=='events'||change.before!==null||!event||
       !(event.command?.startsWith('payment.')||['source.payment-evidence','source.payment-invocation'].includes(event.command??'')))))
     throw Error('Project only the exact new native payment metadata.');
    keys.add(identity);
   }
   nativeGroup(trans,native,capture);
   for(const change of changes){
    const identity=change.table+'\0'+change.key;
    native.changes.set(identity,structuredClone(change));
    if(capture){
     const previous=capture.changes.get(identity);
     if(previous&&syncDownloadToken(previous.after)!==syncDownloadToken(change.before))throw Error('Keep the original native metadata transaction order.');
     capture.changes.set(identity,{...structuredClone(change),before:previous?previous.before:structuredClone(change.before)});
    }
   }
   if(capture){capture.entry.status='retained';return persistCapture(trans,capture);}
  }));
  function rows(table:DBCoreTable,request:DBCoreMutateRequest):Promise<{keys:string[];before:unknown[]}>{
   if(request.type==='deleteRange'){
    return keep(table.query({trans:request.trans,values:true,query:{index:table.schema.primaryKey,range:request.range}})).then(found=>({keys:found.result.map(value=>table.schema.primaryKey.extractKey!(value) as string),before:found.result}));
   }
   // Inbound primary-key requests can contain an empty keys array; use each row's id.
   const keys=(request.type==='delete'?request.keys:request.type==='put'&&request.updates?request.updates.keys:request.values.map((value,index)=>request.keys?.[index]??table.schema.primaryKey.extractKey!(value))) as string[];
   if(keys.some(key=>typeof key!=='string'))throw new Error('Use stable record identities while cloud setup is active.');
   return keep(table.getMany({trans:request.trans,keys})).then(before=>({keys,before}));
  }
  return {...down,transaction(stores,mode,options){
   let names=mode==='readwrite'&&stores.some(name=>(backupTableNames as readonly string[]).includes(name))?[...new Set([...stores,...localSyncTableNames])]:stores;
   if(stores.some(name=>['businesses','outlets','members'].includes(name)))names=[...new Set([...names,...localOperatorTableNames.filter(name=>down.schema.tables.some(t=>t.name===name))])];
   return down.transaction(names,mode,options);
  },table(name){
   const table=down.table(name),captured=(backupTableNames as readonly string[]).includes(name);
   return {...table,mutate(request){
    const intent=currentIntent(),native=currentNativeIntent();
    const canonical=canonicalWritesFor(request.trans);
    if(canonical)return keep((async()=>{
     if(intent||native||request.type==='deleteRange'||syncDownloadToken(await states.get({trans:request.trans,key:'binding'}))!==canonical.bindingToken)throw new ReconciliationError('integrity');
     const source=await rows(table,request);if(new Set(source.keys).size!==source.keys.length)throw new ReconciliationError('integrity');
     for(let n=0;n<source.keys.length;n++){const expected=canonical.writes.get(name+'\0'+source.keys[n]),step=expected?.steps[expected.used];if(!expected||!step||await Dexie.waitFor(nativeRowHash(source.before[n]??null))!==step.before)throw new ReconciliationError('integrity');}
     const response=await table.mutate(request);if(response.numFailures)throw new ReconciliationError('integrity');const after=await table.getMany({trans:request.trans,keys:source.keys});
     for(let n=0;n<source.keys.length;n++){const expected=canonical.writes.get(name+'\0'+source.keys[n])!,step=expected.steps[expected.used];if(!step||await Dexie.waitFor(nativeRowHash(after[n]??null))!==step.after)throw new ReconciliationError('integrity');expected.used++;}
     return response;
    })()).catch(error=>{try{request.trans.abort();}catch{/* Keep every reconciliation write atomic. */}throw error;});
    if(native&&!(nativePaymentWriteTables as readonly string[]).includes(name))return keep(Promise.reject(new Error('Keep native payment effects inside their exact domain tables.'))).catch(error=>{try{request.trans.abort();}catch{}throw error;});
    if(!captured)return table.mutate(request);
    // DBCore callbacks must retain Dexie's transaction zone across every continuation.
    return keep(context(request.trans)).then(capture=>{
     if(!capture&&!native)return table.mutate(request);
     if(native&&capture?.entry.commands.length||!native&&nativeGroups.get(request.trans)?.bound)throw Error('Do not mix native payment and legacy command intents in one transaction.');
     return keep(rows(table,request)).then(source=>keep(table.mutate(request)).then(response=>keep(table.getMany({trans:request.trans,keys:source.keys})).then(after=>{
     let changed=false;
     for(let index=0;index<source.keys.length;index++){
      if(request.type!=='deleteRange'&&response.failures[index])continue;
      const key=source.keys[index];if(source.before[index]===undefined&&after[index]===undefined)continue;
      changed=true;
      const identity=name+'\0'+key;
      if(native){
       nativeGroup(request.trans,native,capture);
       const previous=native.changes.get(identity);native.changes.set(identity,{table:name as BackupTable,key,before:previous?previous.before:structuredClone(source.before[index]??null),after:structuredClone(after[index]??null)});
      }
      if(capture){const previous=capture.changes.get(identity);capture.changes.set(identity,{table:name as BackupTable,key,before:previous?previous.before:structuredClone(source.before[index]??null),after:structuredClone(after[index]??null)});}
     }
     if(changed&&capture){
      if(!intent)capture.entry.status='retained';
      else for(const command of intent){const saved=capture.entry.commands.find(c=>c.id===command.id);if(saved&&JSON.stringify(saved)!==JSON.stringify(command))throw new Error('A queued action identity changed.');if('outletId'in command&&command.outletId!==capture.state.outletId)throw new Error('This queued action belongs to another outlet.');if(!saved)capture.entry.commands.push(command);}
      return persistCapture(request.trans,capture).then(()=>response);
     }
     return response;
     })));
    }).catch(error=>{try{request.trans.abort();}catch{/* Preserve the original failure after an automatic abort. */}throw error;});
   }};
  }};
 }});
}
