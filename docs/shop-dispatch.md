# Confirm shop orders before packing

For an online shop, open `app/orders?flags=shopDispatch` on your installation. This device remembers the preview. **All orders** opens the original board, including search, scheduled work, cancellations and refunds. Other business types keep that board.

1. Create an order, choose delivery and set a price. In **New**, choose **Move to confirm**.
2. In **To confirm**, review the price, address and delivery history. Choose **Call** or **Send request**. Selecting several orders creates a list to review one buyer at a time. No request is sent in the background.
3. Open WhatsApp or copy the message. Mark it sent only after you finish. A saved contact attempt leaves the order and payment pending. If the order changes in another tab, reopen the current order before sharing.
4. After the buyer agrees, choose **Confirm**. In **To pack**, choose **Mark packed** once the parcel is ready. Use the order detail for later status changes and undo. A pickup skips the courier.

## What the return count means

Mise checks earlier completed deliveries from this outlet, first by the order’s saved customer ID. Orders without a customer ID use an exact phone match. Without either, no history is inferred. The warning appears on pending cash-on-delivery orders with at least two returns among the buyer’s last three completed outcomes, even if only two outcomes exist. The count is local to the available records. It never blocks a sale.

For a flagged Bangladesh order in taka, **Ask for advance** starts with the delivery fee if present. Enter the shop’s own bKash receiving number, review the amount and destination, then share the request in the shop’s selected message languages. Only use a number customers may see. Like other customer messages, this text can appear in contact history, backups and configured sync. Confirm receipt separately. Sending this message never posts a payment or reduces the amount due.

## Export and privacy

**Export** saves the selected orders, or the current stage if nothing is selected. The CSV includes names. Phone numbers and delivery addresses are omitted unless you select them. Mise logs the export details. Only share it with someone authorized to handle these orders. This is a general order list. Use [courier booking](courier-booking.md) to fill a merchant CSV and record consignment IDs.

The [local verification record](shop-dispatch-verification.json) covers both base paths, the phone and desktop order designs, offline progression, stale requests and the manual paths. It uses test buyers. No real calls, external messages, payments, deployments or workflow runs are required.
