import {
  parseNativePaymentOriginalLink,
  type NativePaymentOriginalLink,
} from './native-payment-originals';
import {
  parseNativePaymentWithdrawal,
  type NativePaymentWithdrawalReceipt,
} from './native-payment-withdrawal';
export type NativePaymentOriginalLocator =
  NativePaymentOriginalLink | NativePaymentWithdrawalReceipt;
export function parseNativePaymentOriginalLocator(
  value: unknown,
): NativePaymentOriginalLocator {
  return value &&
    typeof value === 'object' &&
    (value as { format?: unknown }).format === 'mise-native-payment-withdrawal'
    ? parseNativePaymentWithdrawal(value)
    : parseNativePaymentOriginalLink(value);
}
export const nativePaymentOriginalCommandId = (
  value: NativePaymentOriginalLocator,
) =>
  value.format === 'mise-native-payment-withdrawal'
    ? value.commandId
    : value.id;
