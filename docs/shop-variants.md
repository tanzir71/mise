# Products by colour and size

Turn on the [online shop preview](shop-dispatch.md) and open **Products** as the shop owner or manager. **Stock** still opens the regular count, supplier and history tools. Existing catalogue items and stock counts stay separate until a shop adds an option.

## Add a product option

Choose **Add**, enter the product name, category, colour or size, unit price, opening physical count and low threshold. Use the same product name for each option. Choose unique combinations such as Cotton kurti, Black, M and Cotton kurti, Black, L. Each creates one catalogue entry and one stock record in pieces. Select that catalogue entry when entering the order. Free-text lines never reserve an option based on a similar name.

**Available** is the physical count minus units held by orders. For example, if five medium kurtis are on the shelf and three are held, two are available. Low and sold-out filters use this figure. Open the product to check each colour and size, then select a number to review the physical count.

## How an order affects stock

| Order step | Stock effect |
| --- | --- |
| New or awaiting confirmation | No reservation |
| Confirmed, packed or booked | Hold the selected pieces. A confirmed edit replaces its own hold. |
| Cancelled before handoff | Release the hold |
| With courier or collected directly | Deduct the pieces once and release the hold |
| Delivered by courier | No second deduction |
| Returning | Keep the goods out of stock |
| Returned | [Inspect the return](shop-returns.md) and confirm restocking or record a write-off |

Mise checks the latest holds again before confirming or dispatching. When a stock count falls below existing commitments, a negative availability shows the shortfall. Check the physical quantity and affected orders. Use the order to reverse a dispatch while the corresponding stock undo is still available. Later physical counts and the stock undo window still apply.

A variant keeps its original name and piece unit for stock history. Change price or availability in Catalogue. Finish open orders and mark the option unavailable before archiving its stock. The current preview handles sales recorded through the shop order flow. A separate counter sale or an external storefront has no automatic inventory connection.

[Local checks](shop-variants-verification.json) use test orders, an offline browser and the local pending sync queue. Devices disconnected from one another cannot see each other’s new holds until synchronization. The shop should use one dispatch device when offline.
