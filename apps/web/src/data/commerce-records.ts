// Distinguish interactive notes from structured records created by the
// reviewed shop workflows. The marker never enters an export or command.
export const commerceRecord = Symbol('reviewed commerce record');

export function checkCommerceText(text: string, origin?: typeof commerceRecord) {
  if (origin !== commerceRecord && /^Mise (?:payout|parcel|return|dispatch) · /.test(text.trimStart()))
    throw Error('Use the booking, payout or return review for this record.');
}
