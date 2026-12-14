import {
  parsePaymentOriginalRetention,
  type PaymentOriginalRetention,
} from './native-payment-originals';
import {
  parsePaymentOriginalActionRef,
  type PaymentOriginalActionRef,
} from './payment-originals';
import { literalToken } from './literal-token';
import {
  parseNativePaymentInvocation,
  paymentInvocationHash,
} from './payment-invocations';

export interface NativePaymentWithdrawalReceipt {
  format: 'mise-native-payment-withdrawal';
  version: 1;
  id: string;
  commandId: string;
  businessId: string;
  outletId: string;
  actorId: string;
  requestHash: string;
  paymentHash: string;
  ref: PaymentOriginalActionRef;
  retention: PaymentOriginalRetention;
  reviewHash: string;
  at: number;
}
export function parseNativePaymentWithdrawalAction(
  invocationInput: unknown,
  receiptInput: unknown,
) {
  const invocation = parseNativePaymentInvocation(invocationInput),
    receipt = parseNativePaymentWithdrawal(receiptInput),
    c = invocation.command;
  if (
    receipt.commandId !== c.id ||
    receipt.id === c.inboxId ||
    receipt.businessId !== c.businessId ||
    receipt.outletId !== c.outletId ||
    receipt.actorId !== c.actorId ||
    receipt.requestHash !== paymentInvocationHash(invocation) ||
    receipt.paymentHash !== invocation.paymentHash ||
    receipt.ref.paymentId !== c.paymentId ||
    receipt.ref.revision !== c.revision + 1
  )
    throw Error('Keep the exact withdrawn invocation and original source.');
  return { invocation, receipt };
}
/** Structural historical evidence only. Invocation membership, actual retained
 * bytes and current financial data are checked independently by canonical reads. */
export function parseNativePaymentWithdrawal(
  value: unknown,
): NativePaymentWithdrawalReceipt {
  const v = value as NativePaymentWithdrawalReceipt;
  const fail = () => {
    throw Error(
      'Keep the complete original payment withdrawal and retained source.',
    );
  };
  if (
    !v ||
    typeof v !== 'object' ||
    Object.getPrototypeOf(v) !== Object.prototype ||
    Object.keys(v).sort().join(',') !==
      'actorId,at,businessId,commandId,format,id,outletId,paymentHash,ref,requestHash,retention,reviewHash,version' ||
    v.format !== 'mise-native-payment-withdrawal' ||
    v.version !== 1 ||
    ![v.id, v.commandId, v.businessId, v.outletId, v.actorId].every(
      (x) => typeof x === 'string' && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(x),
    ) ||
    v.id === v.commandId ||
    ![v.requestHash, v.paymentHash, v.reviewHash].every(
      (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x),
    ) ||
    !Number.isSafeInteger(v.at) ||
    v.at < 0 ||
    v.at > 253402300799999 ||
    new TextEncoder().encode(literalToken(v)).length > 8192
  )
    fail();
  const ref = parsePaymentOriginalActionRef(v.ref),
    retention = parsePaymentOriginalRetention(v.retention),
    c = retention.copy;
  if (
    ref.eventId !== v.commandId ||
    ref.paymentId === v.id ||
    c.businessId !== v.businessId ||
    c.outletId !== v.outletId ||
    c.actorId !== v.actorId ||
    v.at < retention.retainedAt
  )
    fail();
  return structuredClone({ ...v, ref, retention });
}
