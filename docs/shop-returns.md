# Inspect a return

Open **Money** in the [Bangladesh shop preview](shop-dispatch.md) as the owner or manager. Until a parcel arrives, **On the way** opens the original order. Mark it returned after the shop receives it.

Mise lists the items from the order, skipping unavailable lines. Inspect each line separately. Each decision covers the full quantity on that line. For a mixed or partial return, check the actual units in Products before recording a correction.

- **Restock** adds the returned quantity to an active stock item in this outlet. Choose an item with the same unit. A [linked variant](shop-variants.md) can only return to its original stock item. Confirm that all units on the line are safe to sell and excluded from the current physical count. If the shop already counted them, leave the receipt unconfirmed. An old order may have no matching product. Create the stock item first with the count before this receipt.
- **Write off** records why a line cannot go back on sale. It leaves the current count unchanged. This avoids deducting the same goods a second time.
- **Reviewed items** shows the result. **Reopen** reverses a write-off or uses the stock history’s undo for a receipt. Undo requires enough remaining stock, no later physical count and a receipt less than 24 hours old. If undo is unavailable, count the actual stock again in Products.

The app checks the order and stock revisions when saving. A receipt and its order note use the same local transaction and travel together in the pending sync queue when configured. Backup restore keeps the stock movement and the review history. These decisions never move money. Use the order for refunds and [courier payouts](courier-payouts.md) for collection discrepancies.

[Verification](shop-returns-verification.json) uses local orders and inventory. No merchant account is needed.
