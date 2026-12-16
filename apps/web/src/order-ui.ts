import { bangla, ui } from './interface-language';
import type { Order, OrderStatus } from '@mise/core/models';
import { orderStatusLabels, type OrderInput } from '@mise/core/orders';
import { formatMoney } from '@mise/core/money';

export function orderInput(order:Order):OrderInput {
  return {source:order.source,sourceText:order.sourceText,customerId:order.customer.id,name:order.customer.name,phone:order.customer.phone || '',type:order.type,address:order.address,table:order.table,scheduledFor:order.scheduledFor,lines:order.lines,deliveryFee:order.deliveryFee,discount:order.discount,payment:order.payment};
}
export const fulfilmentLabel = (order:Order) => order.type === 'dine_in' ? `${ui('Dine-in')} · ${order.table}` : order.type === 'pickup' ? ui('Pickup') : ui('Delivery');
export function paymentLabel(order:Order):string {
  const payment = order.payment, cancelled = payment.cancellation;
  if (cancelled) return cancelled.refundDue > 0 ? `${ui("Refund owed")} ${formatMoney(cancelled.refundDue,order.currency)}` : payment.method === 'credit' ? ui('Credit cancelled · no refund owed') : cancelled.refundTotal ? ui('Refund complete') : ui('No money owed');
  const name = payment.method === 'credit' ? ui('Khata') : payment.method === 'wallet' ? payment.wallet : payment.method === 'card' ? ui('Card') : ui('Cash');
  return `${name} · ${payment.status === 'pending' ? ui('pending') : payment.status === 'credited' ? ui('added to khata') : ui('paid')}`;
}
const banglaActions:Record<OrderStatus,string> = {
  new:'নতুন', confirmed:'নিশ্চিত করুন', kitchen_seen:'রান্নাঘর পেয়েছে', cooking:'রান্না শুরু করুন',
  ready:'প্রস্তুত হয়েছে', out:'রাইডারকে দিয়েছি', delivered:'পৌঁছে গেছে', to_confirm:'নিশ্চিত করা বাকি',
  packed:'প্যাক করেছি', booked:'বুক করেছি', with_courier:'কুরিয়ারে দিয়েছি', returning:'ফিরছে',
  returned:'ফেরত পেয়েছি', ordered:'অর্ডার নিয়েছি', making:'তৈরি শুরু করুন', ready_called:'ডেকে দিয়েছি',
  collected:'ক্রেতা নিয়েছেন', requested:'অনুরোধ পেয়েছি', priced:'দাম দিয়েছি', accepted:'গ্রহণ করুন',
  packing:'প্যাকিং শুরু করুন', delivering:'পাঠিয়েছি', done:'শেষ করুন', cancelled:'বাতিল করুন',
};
export const advanceLabel = (status:OrderStatus) => bangla ? banglaActions[status] : `Mark ${orderStatusLabels[status].toLowerCase()}`;
export function orderColumn(order:Order):number {
  if (['new','to_confirm','requested','priced','ordered'].includes(order.status)) return 0;
  if (['confirmed','kitchen_seen','cooking','making','accepted','packing'].includes(order.status)) return 1;
  if (['ready','ready_called','packed','booked'].includes(order.status)) return 2;
  return 3;
}
export function orderTone(status:OrderStatus):'neutral'|'warning'|'info'|'positive'|'negative' {
  return ['cancelled','returned'].includes(status) ? 'negative' : ['ready','ready_called','delivered','done','collected'].includes(status) ? 'positive' : ['new','requested','to_confirm','priced','ordered'].includes(status) ? 'warning' : 'info';
}
