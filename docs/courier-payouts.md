# Check what a courier paid

A Bangladesh online shop can turn on the [shop preview](shop-dispatch.md) and open **Money** from **More** or the desktop sidebar. Owners and managers can review a payout offline. Each installation supplies its own statement and merchant account. Mise never needs a courier password for this step.

## Match a statement

1. [Save the courier ID](courier-booking.md) at booking. Record the amount the courier should collect after any verified advance and enter the quoted fee. Mark each parcel delivered or returned when the shop confirms the outcome.
2. Choose **Import payout**, select the courier and enter the date and the reference on the payout. Use a distinct reference for each statement from that courier.
3. Select a UTF-8 CSV with a header and up to 500 parcels, no larger than 2 MB. Check the ID and net payout columns. If available, map the total deductions and cash collected as well. Use taka, with up to two decimal places. Keep leading zeroes on IDs. A negative net amount records a deduction.
4. Choose **Review parcels**. An unknown ID, unfinished order, duplicate or previously recorded parcel blocks the whole import. Correct the source or the mapping and review again. The app checks the order versions again when you choose **Record payout**.

For example, a courier collected ৳195 and quoted a fee of ৳20. The shop expects ৳175. This row shows a ৳20 shortfall.

```csv
Consignment ID,Net Payout,Fees,COD
PT-01,155,20,195
```

## Resolve a difference

Open a statement to see the parcel breakdown. Mise compares the recorded cash due and quote with the net amount, stated collection and fees. A returned parcel has zero expected collection. Its quoted fee is an estimate, so check the courier’s actual return charges. A missing quote always requires review. A dash means the statement lacks information for a total.

**Copy claim message** prepares the consignment, reference, date and amounts for the shop to send. Buyer contact details stay out of the draft. If clipboard access fails, select the text by hand. **Accept difference** closes the alert after review. No claim is sent automatically.

**Remove from statement** asks for confirmation and removes that parcel from totals. To correct a whole statement, remove all its parcels before reusing the reference. Undoing a delivery or return invalidates its review. Reconcile again after recording the correct outcome.

## What is kept

The original file stays on the device and is discarded from the form when closed. Each saved review, acceptance and withdrawal is an order note included in JSON backups and the existing sync queue when configured. Staff with order history access can read those notes. Keep credentials and private buyer details out of references. The review changes no sale, payment or stock balance. **Cash with couriers** counts delivered parcels that have a booking and no current statement. Monthly figures use the outlet’s local date.

[Local verification](courier-payout-verification.json) covers synthetic files, offline reload, clipboard denial, backup restore and pending sync commands. No live courier login or bank transfer is involved.
