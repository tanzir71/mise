# Send portal orders to the queue

Mise Capture can send orders from verified Foodpanda and Pathao Food boards to a Bangladesh outlet. Imports start off. An operator can always check the source and copy an order to the Inbox.

## Set up a test outlet

1. Use the shop’s private backend and an owner or assigned manager account. Follow [Start service](start-service.md), [pair the shop PC](extension-preview.md) and verify its [portal layouts](portal-recipes.md) with imports off. The included examples are synthetic.
2. Apply the migrations through `20261215153500_portal_order_delivery.sql`. Install matching versions of `device-access` and `captures`. The functions use the installation’s own private service key, approved extension origins and recipe settings. The backend switch `MISE_PORTAL_ORDERS_ENABLED` enables delivery only when set to `true`. Leave it blank for review alone.
3. On the paired PC, choose **Device settings → Enable order imports**. In the app’s optional `startService` preview, choose **Start service** for that outlet while Chrome is open. Confirm the intended sites and compare the order numbers on both screens. Changing a board turns imports off again.
4. Run the [live shop checks](portal-recipes.md#live-shop-checklist) before using customer data. Sign-in problems, incomplete layouts, an unconfirmed reply or a changed order require manual review. Pause the reader before changing settings.

## What reaches the queue

The shop receives the portal reference, customer label, status, item names, quantities and amounts in poisha. Each request checks the device, channel, layout revision and latest manager start. Even an empty board requires a fresh server reply. A successful read only covers the board as displayed at that time.

The server saves the original capture, editable order and creation event together. Sync delivers that order to the outlet. A retry from either paired PC returns the same order number for the same vendor reference at that outlet. A changed customer, amount or item prompts review and preserves the original. A portal status change alone never advances the shop order.

For scheduled comparisons in preview 3, apply the [portal checks migration](portal-checks.md) and install the matching app and function together. An older function cannot confirm a new comparison.

Imported orders start as pickup with payment pending. Confirm the handoff and payment separately. Importing creates no sale, cash movement, credit or stock deduction. An unexplained price difference leaves prices open. A line that cannot be divided exactly into unit prices also needs review. Check the vendor total and edit the prices before continuing.

## If a check fails

Check the existing queue first. Restore access, then choose **Check portals** to retry. If necessary, copy the order into the Inbox and save it by hand after checking the reference. Manual records do not have a verified portal identity, so check them before resuming automatic imports.

Use **Pause** for a break. Disable imports on the PC to return to preview mode. To stop server acceptance for all PCs on the installation, clear the backend switch. Revoke a retired PC in **Manage devices**.

The [local verification record](portal-delivery-verification.json) covers saved examples and a local database. Native permission prompts and real vendor layouts still need checks on a shop PC. The ZIP is available in the repository. GitHub Actions and hosted publishing remain stopped.
