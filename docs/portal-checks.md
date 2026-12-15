# Check for missing portal orders

The shop PC compares its open portal orders with the outlet’s server queue. The first successful import establishes the starting list. After that, the PC checks again every 20 minutes while running. The normal reader keeps delivering orders between checks.

## Configure your installation

1. Finish [shop PC setup](extension-preview.md) and [order import setup](portal-delivery.md). Install the migrations through `20261215161000_portal_checks.sql`, the matching `captures` function and the current web app. Use the [Chrome preview](../downloads/README.md) from version `0.5.0-preview.3` onward. No additional account, credential or scheduled server job is required.
2. Sign in as the owner or an assigned manager. The optional `startService` preview provides the check in Orders. Enable `liveStore` for the selected outlet’s Live page, `ownerTasks` for the task Inbox and the installation’s sync preview to receive the orders. The All outlets view makes no combined claim.
3. Use **Start service** with the paired PC awake. The shop’s recipe must select the complete list of open orders. Check that no search, filter or collapsed section is hiding orders. A layout can only report what the vendor displays.

## Read the result

**Nothing missed** means every selected PC and board at this outlet has a current, complete comparison and a recent listening report. The time is the oldest of those comparisons in the outlet’s time zone. It describes the server queue. This device may still be syncing.

**Portal check incomplete** means at least one check is missing, incomplete or stale. Open **Check service** and inspect the boards. A comparison expires after 20 minutes. Device reports expire after 90 seconds. Chrome can delay alarms during sleep. Going offline clears the online result. A disconnected device can still record an order manually.

**A missing order was added as a draft** means the shop recovered an unpaid order during a scheduled comparison. The Inbox gets one check task per recovered order. If the order is still on its way to this device, choose **Sync to review**. Once it arrives, choose **Review draft**. Compare the original reference, items and prices before continuing. Advancing or cancelling the order closes its task. A retry keeps the same order and task.

## Check a shop PC

Use an authorized test outlet and test orders. Check both an empty board and a board with several orders. Confirm that signing out of one portal removes the successful result. Check the queue and the original portal before entering anything by hand. Verify recovery on the shop’s own equipment before relying on the preview.

The [local checks](portal-checks-verification.json) use synthetic boards, a local database and an unpacked development extension. The timer test advances the previous comparison time in a temporary browser profile. No production portal, hosted service or customer data was used.
