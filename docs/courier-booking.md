# Book a parcel from a packed order

Open the [online shop preview](shop-dispatch.md) and choose **Book courier**. This manual flow supports packed deliveries in taka from Bangladesh online shops. A pickup skips the courier. The shop signs in to its own courier account separately.

## Prepare a shipment

1. Choose **Ship parcel**, or select several eligible orders and choose **Ship selected**. Choose Pathao Courier, Steadfast or RedX.
2. Check the name, mobile number and address for each order. Under **Advance, fee and parcel details**, enter the weight in kilograms, the quoted courier fee, the required delivery area fields and a short item note if needed. Use the carrier’s identifiers if it requires codes.
3. For an unpaid cash order, the proposed amount to collect is the total less any advance **already received and verified**. An advance request alone counts as zero. For a paid or fully credited order the courier collects zero. Resolve an outstanding wallet payment before preparing the parcel. Quoted fees are separate from the amount collected.
4. Choose **Copy details** to paste one parcel into the merchant panel. If the clipboard is blocked, select the text manually. For several orders, use the template steps below.
5. Review the amounts and submit in the merchant account. Paste each issued consignment ID beside its order and choose **Save bookings**. Only orders with IDs are saved. Clear the IDs before changing carriers. Unsaved inputs stay in the open sheet only.

### Prepare a courier file

Use a current sample from the shop’s merchant panel. [Pathao’s bulk order guide](https://help.pathao.com/place-bulk-order-or-multiple-orders/) describes where to find it. [Steadfast](https://www.steadfast.com.bd/index.php/business) and [RedX](https://blog.redx.com.bd/2022/06/30/how-to-send-parcels-with-redx/) also describe bulk delivery entry.

Select **Prepare CSV** and supply the template as a comma-separated UTF-8 file. Convert a workbook to CSV first. Mise uses the headings and their order, discarding any example rows. Review the proposed mappings. Assign an unfamiliar heading to a field, supply a common value or explicitly leave it blank. An order number, name, phone, address and cash amount are required once each. Weight can be exported in grams or kilograms. If a panel uses a different format, use **Copy details**.

The export contains customer data. Keep it private. A download records the filename, row count and export settings in activity. It never submits, books or pays for an order.

## Follow a parcel

The booked order shows its carrier and consignment ID. Open the order to update its status after checking with the carrier. Use **Undo last status** immediately after a mistaken booking to clear that ID from active tracking. This does not cancel a real booking at the courier. Contact the courier first if it needs to be cancelled.

A duplicate ID for the same carrier or a stale order stops the entire local save. Correct it before retrying. The booking and order note use the existing order history, offline queue and JSON backup. Neither the advance nor the courier fee posts a payment.

[Verification](courier-booking-verification.json) uses synthetic merchant templates and test parcels. The [Mise Capture preview](courier-extension.md) fills compatible merchant tables and reads issued IDs back by invoice. Once a parcel is delivered or returned, [check its payout](courier-payouts.md). When goods come back, [inspect the return](shop-returns.md) before adding saleable units to stock. To apply updates across parcels, [review a courier status report](shop-tracking.md).
