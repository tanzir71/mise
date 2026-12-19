# Update parcels from a courier report

Once a courier has issued a consignment ID, choose **Share tracking** on the parcel. Check its order number, carrier, reference and latest saved status. The message uses the shop’s customer languages. Open WhatsApp or copy the message and mark it sent after making contact. This logs an order message and leaves stock, payout and delivery status alone. A missing or reversed booking has no tracking action.

A Bangladesh online shop can use **Orders → Update tracking** after [booking a parcel](courier-booking.md). Work as an owner or manager in the [shop preview](shop-dispatch.md). Export a fresh status CSV from the shop's merchant account. No account password is needed in Mise.

1. Choose the same courier used at booking and select the file. Keep one row per consignment, with at most 200 rows, a header and a 2 MB file limit.
2. Check the consignment ID and status columns. Map each distinct label to **With courier**, **Delivered**, **Returning** or **Skip** for this report. Map uncertain labels to Skip. The label text is data and never triggers an action on its own.
3. Choose **Review tracking**. Check the proposed steps, including any move from Booked through With courier. Handoff deducts stock for linked product options. Previously completed orders and unrelated parcels stay unchanged.
4. Confirm the update. A changed order or booking stops the batch for a new review. If the courier reports a return, mark it **Returning** until someone at the shop actually sees it. Staff can then mark it returned in the order and [inspect the goods](shop-returns.md).

For a manual update, open the order and choose the next status. Check [payouts](courier-payouts.md) separately. Importing a report does not record a customer payment, refund or bank transfer.

[Local verification](shop-tracking-verification.json) uses sample reports. The current preview reads files selected by the shop. It does not poll carrier websites or keep a courier session.
