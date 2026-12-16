import {ui,bangla} from './interface-language';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@mise/ui/primitives.tsx';
import { marketPacks } from '@mise/core/packs';
import { CreditLimitError, type OverLimitConfirmation } from '@mise/core/khata';
import { formatMoney, moneyInputValue, parseMoney } from '@mise/core/money';
import type { Order, PaymentMethod, SetupSnapshot } from '@mise/core/models';
import { db } from './data/db';
import { errorText, useKhata } from './khata-data';
import { CreditTermsForm } from './KhataForms';

export function OrderMoneySheet({order,setup,refund = false,onDone}: {order:Order;setup:SetupSnapshot;refund?:boolean;onDone:() => void}) {
  const {data,rows,byAccount} = useKhata(setup), account = rows.find(row => row.account.customerId === order.customer.id && row.account.currency === order.currency), customer = data?.customers.find(person => person.id === order.customer.id);
  const [method,setMethod] = useState(order.payment.method === 'wallet' ? order.payment.wallet || 'cash' : refund ? 'cash' : order.payment.method);
  const [amount,setAmount] = useState(() => moneyInputValue(refund ? order.payment.cancellation?.refundDue || 0 : order.total || 0,order.currency)), [given,setGiven] = useState(''), [note,setNote] = useState('');
  const [confirmation,setConfirmation] = useState<OverLimitConfirmation|null>(null), [editing,setEditing] = useState(false), [saving,setSaving] = useState(false), [error,setError] = useState(''), busy = useRef(false);
  const historic = (account ? byAccount.get(account.account.id) || [] : []).filter(entry => entry.type === 'payment' && entry.methodName && !['Cash','Card'].includes(entry.methodName)).map(entry => entry.methodName!);
  const wallets = [...new Set([...marketPacks[setup.business.marketCode]['pay/wallets'].filter(wallet => wallet !== 'Cash'),...(order.payment.wallet ? [order.payment.wallet] : []),...historic])];
  const kind = ['cash','card','credit'].includes(method) ? method as PaymentMethod|'credit' : 'wallet';
  async function save(event:FormEvent) {
    event.preventDefault();if (busy.current) return;busy.current = true;setSaving(true);setError('');
    try {
      if (refund) {
        const value = parseMoney(amount,order.currency);if (value === null) throw new Error(ui("Enter a valid refund amount."));
        if (kind === 'credit') throw new Error(ui("Choose how the money was actually returned."));
        await db.refundOrder(order.id,{amount:value,method:kind,wallet:kind === 'wallet' ? method : undefined,note},order.revision);
      } else {
        const value = given.trim() ? parseMoney(given,order.currency) : undefined;if (value === null) throw new Error(ui("Enter a valid cash amount given."));
        await db.settleOrder(order.id,{method:kind,wallet:kind === 'wallet' ? method : undefined,accountId:account?.account.id,confirmation:confirmation || undefined,...(kind === 'cash' && value !== undefined ? {given:value} : {})},order.revision);
      }
      onDone();
    } catch (error) {
      if (error instanceof CreditLimitError) {setConfirmation({balance:error.balance,limit:error.limit});setError(bangla ? `নতুন বাকি ${formatMoney(error.proposed,order.currency)}। সীমা ${formatMoney(error.limit,order.currency)} ছাড়িয়েছে। রাজি থাকলেই তবুও বাকি দিন বাছুন।` : `New balance ${formatMoney(error.proposed,order.currency)} exceeds the limit ${formatMoney(error.limit,order.currency)}. Confirm Give anyway only if you agree.`);}
      else {setError(errorText(error));setConfirmation(null);}
    } finally {busy.current = false;setSaving(false);}
  }
  if (editing && customer) return <><Button kind="ghost" onClick={() => setEditing(false)}>{ui("Back to payment")}</Button><CreditTermsForm setup={setup} customer={customer} account={account?.account} onSaved={() => {setEditing(false);setConfirmation(null);}} /></>;
  return <form className="khata-form" onSubmit={event => void save(event)}><p>{order.number} · {order.customer.name}</p><p>{refund ? ui("Record money you have actually returned. Mise does not transfer money for you.") : bangla ? `টাকা পেয়ে থাকলে নিশ্চিত করুন অথবা ${formatMoney(order.total || 0,order.currency)} ক্রেতার খাতায় যোগ করুন।` : `Confirm the payment you received, or add ${formatMoney(order.total || 0,order.currency)} to the customer’s khata.`}</p><fieldset className="khata-fieldset" disabled={saving}><legend className="sr-only">{refund ? ui("Refund details") : ui("Payment details")}</legend>
    {refund ? <label>{ui("Refund amount (")}{order.currency})<input required inputMode="decimal" aria-label={`${ui("Refund amount (")}${order.currency})`} value={amount} onChange={event => setAmount(event.target.value)} /><small>{ui("Remaining owed")} {formatMoney(order.payment.cancellation?.refundDue || 0,order.currency)}{ui(". Partial refunds are allowed.")}</small></label> : <p className="order-payment-total">{ui("Total")} {formatMoney(order.total || 0,order.currency)}</p>}
    <label>{refund ? ui("Returned by") : ui("Payment method")}<select aria-label={refund ? ui("Returned by") : ui("Payment method")} value={method} onChange={event => {setMethod(event.target.value);setConfirmation(null);}}><option value="cash">{ui("Cash")}</option>{wallets.map(wallet => <option key={wallet} value={wallet}>{wallet}</option>)}<option value="card">{ui("Card")}</option>{!refund ? <option value="credit">{ui("Khata / Credit")}</option> : null}</select></label>
    {!refund && kind === 'cash' ? <label>{ui("Cash given (optional)")}<input inputMode="decimal" value={given} onChange={event => setGiven(event.target.value)} /></label> : null}
    {!refund && kind === 'credit' ? <><p>{account ? `${formatMoney(account.balance,order.currency)} ${ui("due · limit")} ${formatMoney(account.account.limit,order.currency)}` : ui("Choose a saved customer through Change order before using khata.")}</p>{customer && customer.archivedAt === undefined ? <Button type="button" kind="secondary" onClick={() => setEditing(true)}>{account?.account.allowed ? ui("Change credit settings") : ui("Set credit limit")}</Button> : null}</> : null}
    {refund ? <label>{ui("Refund note (optional)")}<textarea maxLength={1000} rows={2} value={note} onChange={event => setNote(event.target.value)} /></label> : null}</fieldset>
    {error ? <p role="alert" className="form-error">{error}</p> : null}<footer className="sheet-actions"><Button type="submit" disabled={saving || (!refund && kind === 'credit' && !account?.account.allowed)}>{saving ? ui("Saving…") : refund ? ui("Record refund") : confirmation ? ui("Give anyway") : kind === 'credit' ? ui("Add to khata") : ui("Record payment received")}</Button></footer></form>;
}
