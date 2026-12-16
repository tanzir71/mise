import type {CloudConnection} from '@mise/core/cloud-connection';
import {createServiceDesk} from './service-desk';
import {parseLivePage,type LiveScope,type LivePeriod} from '@mise/core/live-store';
import {parseOperatorPage,type OperatorChange} from '@mise/core/operator-policy';
import {parseMonitorPage,type MonitorChange} from '@mise/core/agent-setup';
import {parseCheckPage,parseCheckSettings,type CheckSettings} from '@mise/core/builtin-checks';
import {createChecksRequest,createMonitorRequest,createOperatorRequest,createLiveStoreRequest,bindCommandReceipt,CommandRequestError,type CommandAccount} from './command-request';
export function createLiveStoreSession(config:CloudConnection,account:CommandAccount,scope:LiveScope,deps:{assertScope:()=>Promise<void>;assertAccount:()=>void;send?:typeof fetch}){
 const request=createLiveStoreRequest(config,account,deps.send??fetch),controller=new AbortController();let active=true;
 const current=()=>{if(!active)throw new CommandRequestError('auth');deps.assertAccount();};
 async function local(){current();await deps.assertScope();current();}
 const service=createServiceDesk(config,account,scope,{local,current,signal:controller.signal,send:deps.send??fetch});
 const checksRequest=createChecksRequest(config,account,deps.send??fetch);
 async function checks(change?:{revision:number;settings:CheckSettings}){
  await local();
  const response=await checksRequest(JSON.stringify({p_outlet_id:scope.anchorId,p_revision:change?.revision??0,p_settings:change?parseCheckSettings(change.settings):null}),{'Content-Type':'application/json'},20000,controller.signal);
  await local();response.guard();
  const page=parseCheckPage(response.value,scope);
  current();return bindCommandReceipt(page,()=>{current();response.guard();});
 }
 const monitorRequest=createMonitorRequest(config,account,deps.send??fetch);
 async function monitor(change:MonitorChange={action:'read',revision:0,value:null}){
  await local();
  const response=await monitorRequest(JSON.stringify({p_outlet_id:scope.anchorId,p_action:change.action,p_revision:change.revision,p_value:change.value}),{'Content-Type':'application/json'},20000,controller.signal);
  await local();response.guard();
  const page=parseMonitorPage(response.value,scope);
  current();return bindCommandReceipt(page,()=>{current();response.guard();});
 }
 const operatorRequest=createOperatorRequest(config,account,deps.send??fetch);
 async function operator(change:OperatorChange={action:'read',revision:0,value:null}){
  await local();
  const response=await operatorRequest(JSON.stringify({p_outlet_id:scope.anchorId,p_action:change.action,p_revision:change.revision,p_value:change.value}),{'Content-Type':'application/json'},20000,controller.signal);
  await local();response.guard();
  const page=parseOperatorPage(response.value,scope);
  current();return bindCommandReceipt(page,()=>{current();response.guard();});
 }
 return {service,operator,monitor,checks,stop(){active=false;controller.abort();},assertScope:local,async read(outletId=scope.anchorId,allOutlets=false,period:LivePeriod='today',after:string|null=null,signal?:AbortSignal){
  if(!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(outletId)||typeof allOutlets!=='boolean'||!['today','week','month'].includes(period)||after!==null&&!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(after)||!allOutlets&&after!==null||allOutlets&&scope.actorRole!=='owner')throw new CommandRequestError('review');
  await local();const response=await request(JSON.stringify({p_outlet_id:scope.anchorId,p_all_outlets:allOutlets,p_period:period,p_after_outlet:after,p_view_outlet_id:allOutlets?scope.anchorId:outletId}),{'Content-Type':'application/json'},20000,signal?AbortSignal.any([signal,controller.signal]):controller.signal);
  await local();response.guard();let page;try{page=parseLivePage(response.value,scope,{allOutlets,period,after,outletId:allOutlets?scope.anchorId:outletId});}catch{throw new CommandRequestError('review');}current();return bindCommandReceipt(page,()=>{current();response.guard();});
 }};
}
export type LiveStoreSession=ReturnType<typeof createLiveStoreSession>;
