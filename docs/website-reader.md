# Teach Mise Capture a website

A shop can teach its paired PC to read a new order board. The extension reads the order number, customer name and total from repeated cards. Check the preview and copy one order at a time. The reader never submits an order or creates a sale.

## Teach once

1. [Install the Chrome preview and pair this PC](extension-preview.md). Keep sign-in and any codes on your shop’s own website.
2. Open one tab showing the order list. Open **Mise Capture → Teach a website** and paste the exact HTTPS orders address. Select the currency. Use an order page without private parameters. A numbered page such as `?page=2` is supported.
3. Choose **Point to fields** and allow Chrome access to that site. On one card, click the **order number**, **customer name**, then **total**. Press Escape to cancel. Select plain, visible text. The three fields must share one card.
4. Check every preview against the site. Choose **Confirm sample**. In the same tab, open the next page, then choose **Test next page**. Confirm three separate page loads, each with at least one new order number. For a board that updates in place, reload when new orders arrive.
5. Name the source and choose **Save source**. The default is manual. To refresh while you work, select **Read automatically**. With the section open and the orders tab visible, it checks when you open the section and every 60 seconds. Allow site access when Chrome asks.

## Read and review

Choose **Read orders** to refresh by hand. Compare the values and choose **Copy order**. If the clipboard is unavailable, select the text in **Copy by hand**. Paste into the Mise Inbox, check for an existing reference and add the missing items and delivery details before saving.

One taught source can be saved per paired PC. Choose **Remove website** to clear it before teaching another source. Pausing closes the reader. Disconnecting removes the saved layout. The PC checks its pairing before each read. Teaching and reading require connectivity to the shop’s own service.

## Privacy and limits

Chrome grants access by site. Mise narrows the reader to the exact HTTPS host and order-list path. A board must use an orders, deliveries, bookings, dispatch or parcels path. The extension rejects sign-in, account and payment routes, password fields, interactive controls and duplicate or unreadable order numbers. Use a separate host from the shop backend, setup or built-in order portals.

The recipe contains field positions, a board address, a source name, the currency and a refresh preference. Sample names, totals and order numbers stay in the open panel during review. The reader does not upload the order cards, send the recipe to other shops or enable automatic imports.

The supported layout has up to 200 repeated cards or table rows with the same structure and three separate text fields. Only the currently rendered page is read. If a site changes, a different column may still look valid. Always review the values. If anything is unclear, enter the order by hand and teach the site again.

[Local verification](website-reader-verification.json) uses a synthetic six-card board in a temporary Chromium profile. No merchant login or customer record is needed.
