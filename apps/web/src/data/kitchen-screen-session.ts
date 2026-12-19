import {parseScreenJournalRecord, type ScreenJournalRecord} from '@mise/core/device-screen-state';
import {parseStaffDeviceAccess} from '@mise/core/device-access';
import type {KitchenReadStatus} from '@mise/core/kitchen-read-status';
import {kitchenReadyPath, newKitchenId, prepareKitchenAction, type KitchenActionKind} from '@mise/core/kitchen';
import {appendKitchenTap,beginKitchenTapClose,finishKitchenTapClose,finishKitchenTap,kitchenTapAcknowledges, receiveKitchenChanges, receiveKitchenPage, sameKitchenSession, type KitchenScreenState,type KitchenTap} from '@mise/core/kitchen-screen';
import {retainedKitchenTap,type KitchenCloseIntent} from '@mise/core/kitchen-recovery';
import type {KitchenTicket} from '@mise/core/kitchen-tickets';
import {assertCommandReceipt,assertLiveCommandReceipt} from './command-request';
import {assertBlankScreenProfile, ScreenStorageError, type ScreenJournal} from './device-screen-journal';
import {createDeviceScreenRemote, DeviceScreenRequestError} from './device-screen-remote';

export function createKitchenScreenSession(journal: ScreenJournal, input: ScreenJournalRecord,
  deps: {blank?: () => Promise<void>; send?: typeof fetch; changed?: (state: KitchenScreenState) => void; now?: () => number} = {}) {
  const original = parseScreenJournalRecord(input);
  if (original.state.phase !== 'signed-in') throw new ScreenStorageError('changed');
  const {credential, session} = original.state, blank = deps.blank ?? assertBlankScreenProfile, now = deps.now ?? Date.now;
  let disposed = false, pulling = false, delivering = false, recovering=false, denied=false,denialEpoch=0,local: Promise<unknown> = Promise.resolve();
  const controller = new AbortController();
  const current = () => {if (disposed) throw new ScreenStorageError('changed');};
  const expected = {device: credential.device, session};
  const api = createDeviceScreenRemote({connection: credential.connection, requestId: credential.device.id, token: credential.token}, current, deps.send ?? fetch);
  async function verify() {current(); await blank(); current(); await journal.assertCurrent(original); current();}
  async function read() {await verify(); const saved = await journal.readKitchen(original); current(); return saved;}
  async function readStatus(){await verify();const value=await journal.readKitchenReadStatus(original);current();return value;}
  async function requireRead(){const status=await readStatus();if(denied||status?.denied)throw new DeviceScreenRequestError('auth');return status;}
  async function blockRead(){
    current();denied=true;denialEpoch++;
    // Queue this negative fact immediately. Opening personal recovery may
    // dispose the view, but must not cancel a denial already observed here.
    // The native transaction still compares the complete original PIN record.
    await journal.denyKitchenRead(original);
  }
  type ReadFence={observed:KitchenReadStatus|null;clear:boolean;epoch:number};
  async function actionFence():Promise<ReadFence>{
    const epoch=denialEpoch,observed=await requireRead();
    if(epoch!==denialEpoch)throw new DeviceScreenRequestError('auth');
    return {observed,clear:false,epoch};
  }
  async function onActionDenied(error:unknown):Promise<never>{
    if(error instanceof DeviceScreenRequestError&&error.kind==='auth'){
      try{await blockRead();}catch{/* Denial still applies to this screen if storage is full. */}
    }
    throw error;
  }
  function actor(state: KitchenScreenState) {return parseStaffDeviceAccess(state.access, expected);}
  function edit(change: (state: KitchenScreenState | null) => KitchenScreenState, proof?: object,fence?:ReadFence) {
    const saving = local.catch(() => {}).then(async () => {
      // A sibling tab can append while HTTP is in flight. Reload and merge the
      // complete queue; never replace it with an earlier network snapshot.
      for (let attempt = 0; attempt < 4; attempt++) {
        const before = await read(), next = change(before);
        try {
          if(fence?.clear){if(!proof)throw new DeviceScreenRequestError('review');assertLiveCommandReceipt(proof);}
          const saved = await journal.replaceKitchen(original, before, next, {signal: controller.signal,readFence:fence?{...fence,authorization:proof}:undefined, assertCurrent: () => {current();if(fence&&fence.epoch!==denialEpoch)throw new DeviceScreenRequestError('auth'); if (proof) assertCommandReceipt(proof);}});
          if(fence?.clear)denied=false;
          current(); deps.changed?.(saved); return saved;
        } catch (error) {
          if(fence){const status=await readStatus();if(fence.epoch!==denialEpoch||JSON.stringify(status)!==JSON.stringify(fence.observed)){
            if(denied||status?.denied)throw new DeviceScreenRequestError('auth');throw new ScreenStorageError('changed');
          }}
          if (!(error instanceof ScreenStorageError) || error.kind !== 'changed' || attempt === 3) throw error;
          await verify();
        }
      }
      throw new ScreenStorageError('changed');
    });
    local = saving;
    return saving;
  }
  async function recoverOriginal(original:KitchenTap,intent:KitchenCloseIntent|null=null){
    const fence=await actionFence();
    const outcome=await api.recoverKitchenTap(credential.device,session,retainedKitchenTap(original),intent,controller.signal).catch(onActionDenied);
    await verify();
    if(outcome.outcome==='pending'){const state=await read();await requireRead();return state;}
    return edit(latest=>{
      if(!latest)throw new ScreenStorageError('changed');
      return outcome.receipt?finishKitchenTap(latest,original,outcome.receipt,newKitchenId()):
        finishKitchenTapClose(latest,original,outcome.closure!,newKitchenId());
    },outcome,fence);
  }
  return {
    async load() {
      await requireRead();
      const state = await read();
      await requireRead();
      if (!state) return null;
      // Another staff member's saved preparation screen is not shown before
      // a fresh authorized read. Their original pending taps remain retained.
      try {actor(state);} catch {return null;}
      return state;
    },
    async pull() {
      if (pulling) return;
      pulling = true;
      try {
        await verify();
        for (;;) {
          const observed=await readStatus(),epoch=denialEpoch;
          const state = await read();
          let same = false;
          if (state) try {actor(state); same = true;} catch {/* Fresh read below. */}
          if (!same || state!.cursor === null) {
            const after = same ? state!.after : null, page = await api.tickets(credential.device, session, after, controller.signal);
            await verify();
            const saved = await edit(latest => {
              if (!same) {
                if (latest && (latest.access.deviceId !== page.access.deviceId || latest.access.businessId !== page.access.businessId || latest.access.outletId !== page.access.outletId)) throw new ScreenStorageError('changed');
                const retained = latest ? {...latest, access: page.access, at: page.at, tickets: [], after: null, bootstrapWatermark: null, cursor: null, until: null} : null;
                return receiveKitchenPage(retained, page, newKitchenId());
              }
              if (!latest || latest.cursor !== null || JSON.stringify(latest.after) !== JSON.stringify(after)) throw new ScreenStorageError('changed');
              return receiveKitchenPage(latest, page, newKitchenId());
            }, page,{observed,clear:true,epoch});
            if (saved.cursor === null) continue;
          } else {
            const page = await api.ticketChanges(credential.device, session, state!.cursor!, state!.until, controller.signal);
            await verify();
            const saved = await edit(latest => {
              if (!latest || latest.cursor !== state!.cursor || latest.until !== state!.until) throw new ScreenStorageError('changed');
              return receiveKitchenChanges(latest, page, newKitchenId());
            }, page,{observed,clear:true,epoch});
            if (saved.until === null) return;
          }
        }
      } catch(error){if(error instanceof DeviceScreenRequestError&&error.kind==='auth'){try{await blockRead();}catch{/* Memory denial remains authoritative for this controller if persistence fails. */}}throw error;}
      finally {pulling = false;}
    },
    async tap(inputTicket: KitchenTicket, kind: KitchenActionKind) {
      // Capture the displayed ticket and gesture clock before ANY asynchronous
      // profile/cache work. Changed preparation content needs review; the
      // known Got it may advance while this original Ready gesture is saved.
      const source = structuredClone(inputTicket), occurredAt = now();
      const observed=await requireRead(),epoch=denialEpoch;
      const before = await read();
      if (!before) throw new DeviceScreenRequestError('review');
      const access = actor(before);
      if (access.expiresAt <= occurredAt || !access.permissions.includes(kind === 'kitchen.acknowledge' ? 'orders.acknowledge' : 'orders.ready')) throw new DeviceScreenRequestError('auth');
      const pendingAck = before.taps.find(tap => kitchenTapAcknowledges(before,source,tap));
      const parent = source.acknowledgement?.id ?? pendingAck?.action.id ?? null;
      if (kind === 'kitchen.ready' && (!source.priced || !parent || !kitchenReadyPath(source)?.length)) throw new DeviceScreenRequestError('review');
      const action = await prepareKitchenAction(source, kind, kind === 'kitchen.ready' ? parent : null, occurredAt);
      return edit(latest => {
        if (!latest || !sameKitchenSession(latest.access, access)) throw new ScreenStorageError('changed');
        return appendKitchenTap(latest, source, action, newKitchenId());
      },undefined,{observed,clear:false,epoch});
    },
    async recoverTap(inputTap:KitchenTap){return recoverOriginal(structuredClone(inputTap));},
    async closeTap(inputTap:KitchenTap){
      // The retained source, reviewer and gesture time are captured before
      // asynchronous profile work. Persist the request before any HTTP write.
      const original=structuredClone(inputTap),occurredAt=now(),id=newKitchenId(occurredAt),fence=await actionFence(),before=await read();
      if(!before)throw new DeviceScreenRequestError('review');
      const access=actor(before);
      if(access.memberId!==original.access.memberId&&(access.expiresAt<=occurredAt||!access.permissions.includes(original.action.type==='kitchen.acknowledge'?'orders.acknowledge':'orders.ready')))throw new DeviceScreenRequestError('auth');
      const saved=await edit(latest=>{
        if(!latest)throw new ScreenStorageError('changed');
        return beginKitchenTapClose(latest,original,{id,access,occurredAt},newKitchenId());
      },undefined,fence);
      return saved;
    },
    async recover(){
      if(recovering)return;recovering=true;
      try{
        const state=await read();if(!state)return;
        const access=actor(state);if(access.expiresAt<=now())throw new DeviceScreenRequestError('auth');
        for(const tap of state.taps){
          const canAct=access.permissions.includes(tap.action.type==='kitchen.acknowledge'?'orders.acknowledge':'orders.ready');
          if(tap.receipt||tap.closure||canAct&&sameKitchenSession(tap.access,access)&&!tap.review&&!tap.closeIntents?.length)continue;
          const canClose=access.memberId===tap.access.memberId||canAct;
          const intent=canClose?tap.closeIntents?.find(intent=>sameKitchenSession(intent.access,access))??null:null;
          // A previous reviewer's missing reply is looked up, never sent as
          // the newly signed-in member. A fresh close needs their own click.
          const fence=await actionFence();
          try{await recoverOriginal(tap,intent);}
          catch(error){
            if(!(error instanceof DeviceScreenRequestError)||error.kind!=='review')throw error;
            await edit(latest=>{if(!latest)throw new ScreenStorageError('changed');return finishKitchenTap(latest,tap,null,newKitchenId());},undefined,fence);
          }
        }
      }finally{recovering=false;}
    },
    async deliver() {
      if (delivering) return;
      delivering = true;
      try {
        for (;;) {
          const state = await read();
          const fence = await actionFence();
          if (!state) return;
          let access;
          try {access = actor(state);} catch {return;}
          if (access.expiresAt <= now()) throw new DeviceScreenRequestError('auth');
          const next = state.taps.find(tap => !tap.receipt && !tap.review && !tap.closure && !tap.closeIntents?.length && sameKitchenSession(tap.access, access) &&
            access.permissions.includes(tap.action.type==='kitchen.acknowledge'?'orders.acknowledge':'orders.ready') &&
            (tap.action.type === 'kitchen.acknowledge' || tap.source.acknowledgement?.id === tap.action.parentAckId ||
              state.taps.some(parent => parent.action.id === tap.action.parentAckId && parent.receipt?.type === 'kitchen.acknowledge')));
          if (!next) return;
          try {
            const receipt = await api.kitchenAction(credential.device, session, next.access, next.action, controller.signal).catch(onActionDenied);
            await verify();
            await edit(latest => {
              if (!latest) throw new ScreenStorageError('changed');
              return finishKitchenTap(latest, next, receipt, newKitchenId());
            }, receipt, fence);
          } catch (error) {
            if (!(error instanceof DeviceScreenRequestError) || error.kind !== 'review') throw error;
            await verify();
            await edit(latest => {
              if (!latest) throw new ScreenStorageError('changed');
              return finishKitchenTap(latest, next, null, newKitchenId());
            }, undefined, fence);
          }
        }
      } finally {delivering = false;}
    },
    blockRead,
    dispose() {disposed = true; controller.abort();},
  };
}
