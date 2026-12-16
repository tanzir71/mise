import {ui} from './interface-language';
import {useMemo,useState} from 'react';
import {Button} from '@mise/ui/primitives.tsx';
import {formatMoney} from '@mise/core/money';
import type {ClosingCommand} from '@mise/core/closing-commands';
import type {ClosingReviewSource} from '@mise/core/closing-review-source';
import type {DayClosing} from '@mise/core/models';

export const closingActionName=(command:ClosingCommand)=>command.type==='closing.record'?ui("Saved cash count"):ui("Saved closing undo");
/** Display invisible code units literally; the complete original is copied. */
const displayText=(value:string)=>value.replace(/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/gu,char=>JSON.stringify(char).slice(1,-1));
function Literal({value}:{value:string}){
 const [expanded,setExpanded]=useState(false);
 if(value.length<=250)return <>{value?displayText(value):ui("None")}</>;
 return <details onToggle={event=>setExpanded(event.currentTarget.open)}><summary>{ui("Full saved text (")}{value.length.toLocaleString('en')} {ui("characters)")}</summary>{expanded?<pre className="order-review-source">{displayText(value)}</pre>:null}</details>;
}
export function ClosingTotals({summary}:{summary:DayClosing['summary']}){
 const money=(amount:number)=>formatMoney(amount,summary.currency);
 return <dl className="closing-review-fields">
  <div><dt>{ui("Day")}</dt><dd>{summary.day} · {summary.timezone}</dd></div>
  <div><dt>{ui("Recorded cash")}</dt><dd className="money">{money(summary.expectedCash)}</dd></div>
  <div><dt>{ui("Sales")}</dt><dd className="money">{money(summary.sales)}</dd></div>
  <div><dt>{ui("Cash receipts")}</dt><dd className="money">{money(summary.cashSales)}</dd></div>
  <div><dt>{ui("Cash khata collections")}</dt><dd className="money">{money(summary.cashCollections)}</dd></div>
  <div><dt>{ui("Cash refunds")}</dt><dd className="money">{money(summary.cashRefunds)}</dd></div>
 </dl>;
}
export function ClosingFacts({closing}:{closing:Omit<DayClosing,'updatedAt'>}){
 const money=(amount:number)=>formatMoney(amount,closing.currency);
 return <>
  <dl className="closing-review-fields">
   <div><dt>{ui("Counted day")}</dt><dd>{closing.day} · {closing.timezone}</dd></div>
   <div><dt>{ui("Currency")}</dt><dd>{closing.currency}</dd></div>
   <div><dt>{ui("Counted cash")}</dt><dd className="money">{money(closing.countedCash)}</dd></div>
   <div><dt>{ui("Recorded before closing")}</dt><dd className="money">{money(closing.expectedCash)}</dd></div>
   <div><dt>{ui("Difference")}</dt><dd className="money">{money(closing.difference)}</dd></div>
   <div><dt>{ui("Added as walk-in sales")}</dt><dd className="money">{money(closing.addedWalkIn)}</dd></div>
   <div><dt>{ui("Closing")}</dt><dd>{closing.voidedAt===undefined?ui("Saved"):ui("Undone")}</dd></div>
   <div><dt>{ui("Recorded by")}</dt><dd><Literal value={closing.createdByName}/></dd></div>
   <div><dt>{ui("Count time")}</dt><dd>{new Date(closing.createdAt).toLocaleString('en-GB',{timeZone:closing.timezone})}</dd></div>
   <div><dt>{ui("Note")}</dt><dd><Literal value={closing.note}/></dd></div>
  </dl>
  <details><summary>{ui("Saved day totals")}</summary><ClosingTotals summary={closing.summary}/></details>
 </>;
}
export function CopyClosingReview({source,command}:{source:ClosingReviewSource;command:ClosingCommand}){
 const [manual,setManual]=useState(false),[notice,setNotice]=useState(''),text=useMemo(()=>JSON.stringify({action:closingActionName(command),command,source},null,2),[source,command]);
 async function copy(){try{await navigator.clipboard.writeText(text);setManual(false);setNotice(ui("Saved closing details copied."));}catch{setManual(true);setNotice(ui("Select the saved details below to copy them."));}}
 return <><Button kind="secondary" onClick={()=>void copy()}>{ui("Copy saved closing details")}</Button>{notice?<p role="status">{notice}</p>:null}{manual?<label className="closing-review-copy">{ui("Saved closing details")}<textarea readOnly rows={6} value={text} onFocus={event=>event.currentTarget.select()}/></label>:null}</>;
}
