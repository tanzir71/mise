# Review a payment again after withdrawal

If you withdrew the original capture, open its saved message in the Inbox and choose **Review payment**. Check **I want to review a separate copy**, then choose **Open review copy**. Select **Payment** on the new item and check the amount, source and target before saving. Opening a copy records no money.

The original keeps its withdrawal record. The new Inbox item preserves the text, title, link, original time and image bytes, with new IDs for the item, images and audit entry. Opening the same review twice, even from two tabs, returns the same item. If the source or capture audit changed, the review stops. A failed write leaves no partial copy.

If you withdrew only the approval to record money, the accepted source remains available. Check the latest receipts and confirm again that the money arrived and has not been recorded. The new recording uses its own approval.

Connected reviews check the operator, outlet, connection and payment history before and after the write. After a complete offline restore, the review stays local. The backup cannot supply an account, sync position or permission to send.

## Local verification

The preceding [sync update](payment-withdrawal-controls.md) ran the complete suites. This follow-up targets the changed payment and Inbox flows. Lint, type checks and 250 unit tests across 12 files passed. Each hosting path passed 51 browser cases across seven files. The five screen widths per path covered accessibility, overflow, connected use and a separate restored browser. The visual reports use the M29 and Desktop 18 utility sheets. The handover has no dedicated replacement screen.

The first 360 px test expected the replacement capture to be the only item in the outgoing queue. Downloading the backup had already queued an export audit. The corrected test checks that the audit keeps its exact ID and that opening the copy twice adds just one capture for the new source. The offline restore must have no outgoing work, account binding or new financial request. See the [verification record](payment-replacement-verification.json).

M41 remains open for registration after restore, recovery after metadata or access changes, and final acceptance. The payment preview stays off by default. Each installation supplies its own connection, accounts and service settings.
