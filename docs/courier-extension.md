# Fill a courier form with Mise Capture

This preview works with a merchant CSV from a [packed order](courier-booking.md) and the [paired Chrome extension](extension-preview.md). Each installation uses its own approved shop PC, backend, browser profile and courier accounts. Sign in directly on the merchant website. Do not put passwords, sign-in codes, access links or keys in the CSV or panel.

## Fill the rows

1. In Mise, prepare one merchant CSV for a single carrier. Review the headings, invoice numbers, addresses, weights and amounts to collect. Keep the file private.
2. In Chrome, open the bulk entry page for that carrier. Make sure one visible table has one empty row for each parcel. Leave only one matching tab open in that window.
3. Expand **Book courier parcels** in Mise Capture. Choose the same carrier and load the CSV. Enter the exact HTTPS bulk form address without query parameters or a fragment.
4. Choose **Fill the form** and grant access to the selected site. The extension checks the paired PC with the installation backend and looks for matching columns. It leaves existing, different field values alone. If the page changes during filling, check every field manually.
5. **Review the merchant page yourself before submitting.** Check the recipient, phone, address, weight and collection amount for every row. Only the merchant page submits an order.

## Bring IDs back to Mise

1. Keep the same file selected. After submitting, open the results table with invoice numbers and consignment or tracking IDs. Enter its exact page address and choose **Read consignment IDs**.
2. Download the matched IDs. They are keyed by carrier and invoice. This file contains no recipient names, phone numbers or addresses.
3. In the same shop’s booking sheet, choose **Import IDs from Mise Capture**. Select the file, review each order and choose **Save bookings**. The import cannot overwrite a different ID already entered by hand. Check duplicate or missing rows on the merchant panel.

## When to switch to manual entry

Use **Copy details** in the shop or upload its merchant CSV directly if a site uses a custom grid, an iframe, incompatible headings, a different portal host, or a URL with a sign-in token. Paste issued IDs into the booking sheet and confirm them there. If a booking might already have gone through, check the courier first to avoid a duplicate shipment.

The extension recognizes matching native HTML tables on supported HTTPS merchant hosts for Pathao Courier, Steadfast and RedX. It matches the saved CSV headings to visible columns. It checks merchant order IDs, invoices or order numbers against the appropriate results column and rejects ambiguous matches. It does not infer an invoice by row position. The result reader receives only order numbers and heading information. It has no need for recipient values.

Closing the courier section clears its working copy. Remove the downloaded files from shared computers when finished. Chrome controls site access. A grant already active before this operation stays in place.

[Local verification](courier-extension-verification.json) exercises three simulated merchant pages and the unpacked build, including a conflict in the final field and reordered results. These fixtures cannot establish compatibility with a specific live merchant account. Before routine use, compare one filled order and its issued ID with the current site by hand. No live order was submitted during verification.
