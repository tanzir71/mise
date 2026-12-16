import {ui} from './interface-language';
import { useState } from 'react';
import { Modal } from '@mise/ui/Modal.tsx';
import { Button } from '@mise/ui/primitives.tsx';
import { handoffParts } from '@mise/core/handoff-parts';
import type { HandoffDraft } from '@mise/core/handoff';
import { HandOff } from './HandOff';

interface Props {title:string;draft:Omit<HandoffDraft,'part'|'parts'>;onClose:()=>void;readOnly?:boolean}
export function MessageHandoff(props:Props){return <MessageSequence key={JSON.stringify(props.draft)} {...props}/>;}
function MessageSequence({title,draft,onClose,readOnly=false}:Props){
  const [split]=useState(()=>{try{return {parts:handoffParts(draft.text),error:''};}catch(error){return {parts:[],error:error instanceof Error?error.message:ui("Shorten this message before sharing.")};}}),[index,setIndex]=useState(0);
  return <Modal open title={title} variant="sheet" className="message-handoff" closeLabel={ui("Close message")} onClose={onClose}>{split.error?<p role="alert" className="form-error">{split.error}</p>:<>{split.parts.length>1?<><p>{ui("Part")} {index+1} {ui("of")} {split.parts.length}{ui(". Review and send each part separately.")}</p><nav className="handoff-parts" aria-label={ui("Message parts")}><Button type="button" kind="secondary" disabled={index===0} onClick={()=>setIndex(index-1)}>{ui("View previous part")}</Button><Button type="button" kind="secondary" disabled={index+1===split.parts.length} onClick={()=>setIndex(index+1)}>{ui("View next part")}</Button></nav></>:null}<HandOff draft={{...draft,text:split.parts[index],part:index+1,parts:split.parts.length}} readOnly={readOnly} confirmLabel={split.parts.length>1?ui("I sent this part"):ui("I sent it")} doneLabel={index+1<split.parts.length?ui("Next part"):ui("Done")} onComplete={()=>{if(index+1<split.parts.length)setIndex(index+1);else onClose();}}/></>}</Modal>;
}
