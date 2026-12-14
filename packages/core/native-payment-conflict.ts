import { literalToken } from './literal-token';
import {
  parseNativePaymentInvocation,
  paymentInvocationHash,
  nativePaymentSourceRef,
  type NativePaymentInvocation,
} from './payment-invocations';
import {
  parsePaymentOriginalActionRef,
  type PaymentOriginalActionRef,
} from './payment-originals';
import {
  parsePaymentOriginalRetention,
  type PaymentOriginalRetention,
} from './native-payment-originals';
import {
  parseNativePaymentBackendReceipt,
  readNativePaymentBackendContext,
  nativePaymentBackendMutation,
  type NativePaymentBackendReceipt,
} from './payment-backend';

export interface NativePaymentConflictRequest {
  id: string;
  invocation: NativePaymentInvocation;
  source: {
    copyId: string;
    ref: PaymentOriginalActionRef;
    requestHash: string;
    paymentHash: string;
  };
}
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
export interface NativePaymentConflictView {
  state: 'review';
  id: string;
  commandId: string;
  requestHash: string;
  token: string;
  snapshotHash: string;
  at: number;
  expiresAt: number;
  canRetryOriginal: boolean;
  sourceMatches: boolean;
  current: {
    payment: null | {
      id: string;
      revision: number;
      amount: number;
      currency: string;
      methodName: string;
      reference: string;
      voided: boolean;
    };
    source: null | { id: string; revision: number; archived: boolean };
  };
}
export type NativePaymentConflictResult =
  | NativePaymentConflictView
  | { state: 'withdrawn'; receipt: NativePaymentWithdrawalReceipt }
  | { state: 'applied'; receipt: NativePaymentBackendReceipt };
export interface NativePaymentWithdrawalDecision {
  id: string;
  commandId: string;
  requestHash: string;
  snapshotHash: string;
  token: string;
  confirmed: true;
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
const exact = (v: Record<string, unknown>, keys: string) =>
  Object.keys(v).sort().join(',') === keys.split(',').sort().join(',');
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(v);
const hash = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const integer = (v: unknown, min = 0): v is number =>
  typeof v === 'number' &&
  Number.isSafeInteger(v) &&
  v >= min &&
  v <= Number.MAX_SAFE_INTEGER;
const time = (v: unknown): v is number => integer(v) && v <= 253402300799999;
const token = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
function ensure(v: unknown): asserts v {
  if (!v)
    throw Error(
      'Keep the exact original payment, retained source and current conflict review.',
    );
}
export function parseNativePaymentConflictRequest(
  value: unknown,
): NativePaymentConflictRequest {
  ensure(object(value) && exact(value, 'id,invocation,source') && id(value.id));
  const invocation = parseNativePaymentInvocation(value.invocation),
    c = invocation.command,
    s = value.source;
  ensure(
    value.id !== c.id &&
      value.id !== c.paymentId &&
      value.id !== c.inboxId &&
      object(s) &&
      exact(s, 'copyId,ref,requestHash,paymentHash') &&
      id(s.copyId),
  );
  const ref = parsePaymentOriginalActionRef(s.ref);
  ensure(
    ref.eventId === c.id &&
      ref.paymentId === c.paymentId &&
      ref.revision === c.revision + 1 &&
      s.requestHash === paymentInvocationHash(invocation) &&
      s.paymentHash === invocation.paymentHash,
  );
  return structuredClone({
    id: value.id,
    invocation,
    source: {
      copyId: s.copyId,
      ref,
      requestHash: s.requestHash,
      paymentHash: s.paymentHash,
    },
  });
}
export function parseNativePaymentWithdrawalReceipt(
  value: unknown,
  input: NativePaymentConflictRequest,
): NativePaymentWithdrawalReceipt {
  const request = parseNativePaymentConflictRequest(input),
    c = request.invocation.command;
  ensure(
    object(value) &&
      exact(
        value,
        'format,version,id,commandId,businessId,outletId,actorId,requestHash,paymentHash,ref,retention,reviewHash,at',
      ) &&
      value.format === 'mise-native-payment-withdrawal' &&
      value.version === 1 &&
      id(value.id) &&
      value.id !== c.id &&
      value.id !== c.paymentId &&
      value.id !== c.inboxId &&
      value.commandId === c.id &&
      value.businessId === c.businessId &&
      value.outletId === c.outletId &&
      value.actorId === c.actorId &&
      value.requestHash === request.source.requestHash &&
      value.paymentHash === request.invocation.paymentHash &&
      hash(value.reviewHash) &&
      time(value.at),
  );
  const ref = parsePaymentOriginalActionRef(value.ref),
    retention = parsePaymentOriginalRetention(value.retention);
  ensure(
    literalToken(ref) === literalToken(request.source.ref) &&
      retention.copy.id === request.source.copyId &&
      retention.copy.businessId === c.businessId &&
      retention.copy.outletId === c.outletId &&
      retention.copy.actorId === c.actorId &&
      value.at >= retention.retainedAt,
  );
  return structuredClone({
    ...value,
    ref,
    retention,
  }) as unknown as NativePaymentWithdrawalReceipt;
}
export function parseNativePaymentWithdrawalDecision(
  value: unknown,
): NativePaymentWithdrawalDecision {
  ensure(
    object(value) &&
      exact(value, 'id,commandId,requestHash,snapshotHash,token,confirmed') &&
      id(value.id) &&
      id(value.commandId) &&
      value.id !== value.commandId &&
      hash(value.requestHash) &&
      hash(value.snapshotHash) &&
      token(value.token) &&
      value.confirmed === true,
  );
  return structuredClone(value) as unknown as NativePaymentWithdrawalDecision;
}
/** Checked presentation data. Neither a view nor an old withdrawal is a live
 * financial approval, account capability or replacement command. */
export function parseNativePaymentConflictResult(
  value: unknown,
  input: NativePaymentConflictRequest,
): NativePaymentConflictResult {
  const request = parseNativePaymentConflictRequest(input),
    c = request.invocation.command;
  ensure(object(value));
  if (value.state === 'withdrawn') {
    ensure(exact(value, 'state,receipt'));
    return {
      state: 'withdrawn',
      receipt: parseNativePaymentWithdrawalReceipt(value.receipt, request),
    };
  }
  if (value.state === 'applied') {
    ensure(exact(value, 'state,receipt'));
    const receipt = parseNativePaymentBackendReceipt(value.receipt, c);
    ensure(receipt.paymentHash === request.invocation.paymentHash);
    return { state: 'applied', receipt };
  }
  ensure(
    value.state === 'review' &&
      exact(
        value,
        'state,id,commandId,requestHash,token,snapshotHash,at,expiresAt,canRetryOriginal,sourceMatches,current',
      ) &&
      value.id === request.id &&
      value.commandId === c.id &&
      value.requestHash === request.source.requestHash &&
      token(value.token) &&
      hash(value.snapshotHash) &&
      time(value.at) &&
      time(value.expiresAt) &&
      value.expiresAt === value.at + 60000 &&
      typeof value.canRetryOriginal === 'boolean' &&
      typeof value.sourceMatches === 'boolean' &&
      object(value.current) &&
      exact(value.current, 'payment,source'),
  );
  const { payment, source } = value.current;
  ensure(!value.canRetryOriginal || (value.sourceMatches && source !== null));
  ensure(source !== null || !value.sourceMatches);
  if (payment !== null)
    ensure(
      object(payment) &&
        exact(
          payment,
          'id,revision,amount,currency,methodName,reference,voided',
        ) &&
        payment.id === c.paymentId &&
        integer(payment.revision, 1) &&
        integer(payment.amount, 1) &&
        typeof payment.currency === 'string' &&
        /^[A-Z]{3}$/.test(payment.currency) &&
        typeof payment.methodName === 'string' &&
        payment.methodName.length <= 120 &&
        typeof payment.reference === 'string' &&
        payment.reference.length <= 120 &&
        typeof payment.voided === 'boolean',
    );
  if (source !== null)
    ensure(
      object(source) &&
        exact(source, 'id,revision,archived') &&
        source.id === c.inboxId &&
        integer(source.revision, 1) &&
        typeof source.archived === 'boolean',
    );
  return structuredClone(value) as unknown as NativePaymentConflictView;
}
/** The SQL ticket binds the full current snapshot. The public review returns
 * bounded summaries; original literal text/images stay in the retained copy. */
export function nativePaymentConflictView(
  prepared: unknown,
  input: NativePaymentConflictRequest,
): NativePaymentConflictResult {
  const request = parseNativePaymentConflictRequest(input);
  ensure(object(prepared));
  if (prepared.state !== 'review')
    return parseNativePaymentConflictResult(prepared, request);
  const context = readNativePaymentBackendContext(prepared, request.invocation),
    payment = context.payments.find(
      (p) => p.id === request.invocation.command.paymentId,
    ),
    source = context.source;
  let canRetryOriginal = false;
  try {
    nativePaymentBackendMutation(prepared, request.invocation);
    canRetryOriginal = true;
  } catch {
    /* A current conflict is data; no new command is inferred. */
  }
  return parseNativePaymentConflictResult(
    {
      state: 'review',
      id: prepared.id,
      commandId: prepared.commandId,
      requestHash: prepared.requestHash,
      token: prepared.token,
      snapshotHash: prepared.snapshotHash,
      at: prepared.at,
      expiresAt: prepared.expiresAt,
      canRetryOriginal,
      sourceMatches:
        !!source &&
        literalToken(nativePaymentSourceRef(source)) ===
          literalToken(request.invocation.command.source),
      current: {
        payment: payment
          ? {
              id: payment.id,
              revision: payment.revision,
              amount: payment.amount,
              currency: payment.currency,
              methodName: payment.methodName,
              reference: payment.reference,
              voided: payment.voidedAt !== undefined,
            }
          : null,
        source: source
          ? {
              id: source.id,
              revision: source.revision,
              archived: source.archived,
            }
          : null,
      },
    },
    request,
  );
}
