import type { BusinessType, MarketCode, MessageLanguage } from './packs';
import type {ParsedPaymentText} from './payments';
export interface Entity { id: string; createdAt: number; updatedAt: number }
export interface Business extends Entity { name: string; businessType: BusinessType; marketCode: MarketCode; languages: ('en' | 'bn')[] }
export interface Outlet extends Entity { businessId: string; name: string; address: string; timezone: string; currency: string; shopLink?: string; creditMessaging?: CreditMessaging; orderWarningMinutes?: number }
export const memberRoles=['owner','manager','staff','kitchen','rider','agent'] as const;
export type MemberRole=typeof memberRoles[number];
export interface Member extends Entity { businessId: string; outletIds: string[]; name: string; phone?: string; role: MemberRole; active: boolean }
export interface Category extends Entity { outletId: string; name: string; sort: number }
export interface Item extends Entity { outletId: string; name: string; nameLocal: string; categoryId: string; price: number; unit: string; available: boolean; isSample: boolean; oftenBought?: boolean }
/** `owner` is the legacy field name for the selected operator, including a manager. */
export interface SetupSnapshot { business: Business; outlet: Outlet; owner: Member }
export interface AuditEvent { id: string; outletId: string; customerId?: string; orderId?: string; orderRevision?: number; stockItemId?:string; stockRevision?:number; supplierId?:string; closingId?:string; handoffId?:string; handoffRevision?:number; handoffTopic?:string; inboxId?:string; inboxRevision?:number; paymentId?:string; paymentRevision?:number; actor: { type: 'member' | 'system' | 'agent'; id: string }; command: string; before: unknown; after: unknown; at: number; undoOf?: string }
export interface SetupInput { businessType: BusinessType; marketCode: MarketCode; name: string; phone: string; outletName?: string; address?: string; language?: MessageLanguage; timezone?: string; currency?: string }
export interface SetupCommand { snapshot: SetupSnapshot; items: Item[]; categories: Category[]; event: AuditEvent }
export type PaymentMethod = 'cash' | 'wallet' | 'card';
export interface PaymentCheckedFields {amount:number;currency:string;method:PaymentMethod;methodName:string;reference:string;referenceScope?:string;fromPhone?:string;receivedAt:number}
export interface PaymentPosting {
  note:string;
  eventId:string;at:number;money:PaymentCheckedFields;
  target:{kind:'order'|'credit'|'counter';id:string;fingerprint:string};
  receipt:{kind:'sale'|'credit';id:string;fingerprint:string;eventIds:string[]};
  undo?:{eventId:string;at:number;eventIds:string[];fingerprint:string;mode:'performed'|'already-undone'};
}
/** A saved observation of incoming money. Association alone never posts money. */
export interface Payment extends Entity, PaymentCheckedFields {
  outletId:string;inboxId:string;revision:number;createdBy:string;eventId:string;
  source:'manual'|'sms'|'notification';original:{title:string;text:string;url:string;createdAt:number};parsed:ParsedPaymentText;
  referenceKey?:string;matchKey?:string;postings?:PaymentPosting[];
  association?:{kind:'order'|'sale'|'credit';id:string;fingerprint:string;at:number;eventId:string};
  voidedAt?:number;
}
export type SaleMethod = PaymentMethod | 'credit';
export interface SaleLine { itemId?: string; name: string; unit: string; unitPrice: number; qty: number; lineTotal: number }
export interface Sale extends Entity { outletId: string; orderId?:string; orderNumber?:string; closingId?:string; deliveryFee?:number; discount?:number; expression: string; amount: number; currency: string; method: SaleMethod; methodName: string; given?: number; change?: number; who: string; customerId?: string; creditAccountId?: string; items: SaleLine[]; shopName: string; shopLink?: string; timezone: string; createdBy: string; eventId: string; voidedAt?: number; voidReason?:'undo'|'order-cancel' }
export interface Customer extends Entity { businessId: string; name: string; nickname: string; phone?: string; address: string; notes: string; tags: string[]; consent: { savedAt: number; source: 'manual' }; archivedAt?: number }
export type ReminderTone = 'gentle' | 'direct';
export interface CreditReminder { enabled: boolean; dayOfMonth: number; tone: ReminderTone; channel: 'whatsapp' }
export interface CreditAccount extends Entity { customerId: string; outletId: string; currency: string; allowed: boolean; limit: number; reminder: CreditReminder }
export interface CreditEntry extends Entity { accountId: string; customerId: string; outletId: string; currency: string; sequence: number; type: 'charge' | 'payment' | 'adjustment' | 'reminder' | 'refund'; amount: number; note: string; createdBy: string; eventId: string; saleId?: string; orderId?:string; refundId?:string; returnsChargeId?:string; methodName?: string; occurredAt?: number; reversalOf?: string; purpose?: 'reminder' | 'receipt' | 'call'; overLimit?: { balance: number; limit: number } }
export interface CreditMessaging { paymentNote: string; templates: Record<ReminderTone, { en: string; bn: string }> }
export type OrderSource = 'phone'|'walk_in'|'table'|'paste'|'other'|'foodpanda'|'pathao';
export type OrderType = 'delivery'|'pickup'|'dine_in';
export type OrderStatus = 'new'|'confirmed'|'kitchen_seen'|'cooking'|'ready'|'out'|'delivered'|'to_confirm'|'packed'|'booked'|'with_courier'|'returning'|'returned'|'ordered'|'making'|'ready_called'|'collected'|'requested'|'priced'|'accepted'|'packing'|'delivering'|'done'|'cancelled';
export interface OrderLine { id:string; itemId?:string; name:string; unit:string; qty:number; unitPrice:number|null; lineTotal:number|null; note:string; unavailable:boolean; substitution?:{from:string;accepted:boolean;acceptedAt?:number} }
export interface OrderPayment { method:PaymentMethod|'credit'; wallet?:string; status:'pending'|'paid'|'credited'; saleId?:string; at?:number; cancellation?:{creditEntryId?:string;refundTotal:number;refundDue:number} }
export interface Order extends Entity {
  outletId:string; businessType:BusinessType; sequence:number; number:string; revision:number; source:OrderSource; sourceText:string;
  customer:{id?:string;name:string;phone?:string}; type:OrderType; status:OrderStatus; statusChangedAt:number; statusEventId:string;
  lines:OrderLine[]; subtotal:number; deliveryFee:number; discount:number; total:number|null; currency:string; timezone:string;
  address:string; table:string; scheduledFor?:number; payment:OrderPayment; handledBy:string; createdBy:string; eventId:string;
}
export interface OrderNote extends Entity { orderId:string; outletId:string; revision:number; text:string; createdBy:string; eventId:string }
export interface OrderCommunication extends Entity { orderId:string; outletId:string; revision:number; purpose:'quote'|'message'|'call'; channel:'whatsapp'|'manual'|'call'; text:string; createdBy:string; eventId:string }
export interface OrderRefund extends Entity { orderId:string; saleId:string; outletId:string; customerId?:string; accountId?:string; amount:number; currency:string; method:PaymentMethod; methodName:string; note:string; createdBy:string; eventId:string; creditEntryId?:string; voidedAt?:number }
export interface Supplier extends Entity { outletId:string;revision:number;name:string;phone?:string;note:string;archivedAt?:number;eventId:string }
export interface StockItem extends Entity { outletId:string;revision:number;name:string;nameLocal:string;activeKey?:string;unit:string;category:string;aliases:string[];onHand:number;target:number;packSize:number;lowAt:number;supplierId?:string;archivedAt?:number;lastCountedAt?:number;eventId:string }
export type StockReason = 'used'|'received'|'count'|'waste'|'undo';
export interface StockMove extends Entity { outletId:string;stockItemId:string;revision:number;name:string;unit:string;before:number;after:number;delta:number;reason:StockReason;source:'manual'|'quick_update'|'count';note:string;createdBy:string;eventId:string;countBatchId?:string;undoOf?:string }
export interface SupplierMessage extends Entity { outletId:string;supplierId?:string;supplierName:string;phone?:string;text:string;channel:'whatsapp'|'manual';stockItemIds:string[];part:number;parts:number;createdBy:string;eventId:string;voidedAt?:number }
export interface DaySummary {
  day:string;timezone:string;currency:string;shopName:string;outletName:string;
  sales:number;saleCount:number;orderCount:number;creditGiven:number;creditCollected:number;
  cashSales:number;cashCollections:number;cashRefunds:number;expectedCash:number;
  split:{method:SaleMethod;amount:number;count:number}[];completedOrders:number;averageTimeMs:number|null;
  waitingOrders:number;lowStock:number;dueReminders:number;
}
export interface DayClosing extends Entity {
  outletId:string;activeKey?:string;day:string;timezone:string;currency:string;summary:DaySummary;
  countedCash:number;expectedCash:number;difference:number;addedWalkIn:number;addedSaleId?:string;note:string;
  previewFingerprint:string;createdBy:string;createdByName:string;eventId:string;voidedAt?:number;
}
export interface PurchaseLine {stockItemId?:string;name:string;unit:string;qty:number;unitPrice:number;lineTotal:number}
export interface Purchase extends Entity {
  outletId:string;supplierId?:string;supplierName:string;reference:string;lines:PurchaseLine[];total:number;currency:string;timezone:string;
  paid:PaymentMethod|'due';methodName:string;note:string;photoRef?:string;createdBy:string;eventId:string;voidedAt?:number;
}
