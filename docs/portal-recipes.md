# Read orders from a shop’s portal

The [local Chrome preview](extension-preview.md) uses these versioned portal settings on a paired shop PC. Reading stays inactive until an installation configures it and the extension runs.

## Configure an installation

1. Apply the portal recipe access migration after the [Start service migrations](start-service.md). Install the matching `device-access` function on the shop’s backend. Keep the exact allowed extension origins in the backend settings.
2. Pair the shop PC and approve only the portals it should read. The PC must have current permission for each portal. Revoking the PC stops the next recipe request.
3. Set `MISE_PORTAL_RECIPES` privately on that backend. Use a JSON array with at most one entry per portal. Leaving it blank keeps the readers off. The [Foodpanda example](../tests/fixtures/portals/foodpanda.json) and [Pathao Food example](../tests/fixtures/portals/pathao.json) use invented layouts and test domains. Use the shop’s verified board address and selectors for an actual installation.
4. Choose the same HTTPS board address on the receiving PC. Keep credentials, query strings, fragments, customer data and sign-in links out of the address. Sign in directly on the vendor site.
5. Increase the revision when the layout changes. The reader rejects an older layout or a change under the same revision. The installed parser handles BDT and accepts English and Bangla digits.

Each field uses one class, ID or data-attribute name. A board must have one listing area and either visible orders or an explicit empty message. Each order needs its reference, customer label, status, total and item rows. Each item needs a name, quantity and line total. Fields supply text only. The reader never executes instructions from a configuration or from order text.

## What the operator sees

The order record preserves the portal’s ID, status and each amount in poisha. The difference between the order total and line totals stays visible for review. The reader does not classify that difference as a fee or discount. Identical rows for one reference collapse within the same read. Conflicting rows or missing fields stop the read, so an incomplete list cannot silently appear complete.

A signed-out portal needs sign-in on the PC. An unrecognized layout needs manual review. Check new orders in the vendor portal and save them by hand in the Mise Inbox while the reader is unavailable. The Start service checklist has a separate repair task for a broken layout.

## Live shop checklist

Run this checklist with a test outlet and approved test orders after installing the [PC extension](extension-preview.md) and [capture delivery](portal-delivery.md). First verify the private layouts in preview mode. Only then enable imports for the test outlet.

- Confirm the selected outlet, approved channels, PC identity and board address. Verify the extension has access only to the intended sites.
- With the portal signed out, start service. Check that the manager sees a sign-in task and that no order is created.
- Sign in on the PC. Check an empty list, then compare one approved test order against its source. Verify the portal ID, items, quantities, customer, status, line totals and final amount.
- Reload the page and restart the PC client. Check that only one order exists for that source and reference at this outlet.
- In a test configuration, change one selector so it matches nothing. Check for a layout task and confirm the manual Inbox path works. Supply a corrected higher revision and verify the task clears on a fresh report.
- Revoke the PC and verify further reads and delivery stop. Remove the test configuration after the check.

## Evidence and limits

The saved pages are synthetic. The tests cover both examples, a real browser DOM, scoped database access and the checklist response to a failed report. The [side panel checks](extension-preview-verification.json) cover the unpacked client and start command. Live compatibility and durable order delivery still require separate verification.
