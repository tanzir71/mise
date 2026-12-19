# Mise feature handover

## What is ready to review

The 20 applicable milestones that still have open acceptance boxes have code paths in this checkout. They await integrated verification. The 21st open item, M66, is conditional. No required feature has a documented PWA limitation that calls for a native wrapper. The Android order phone is a separate companion.

On a build of this source, open **Choose features on this device** at setup or under **More → Business and outlet** as the owner. [Feature choices](feature-choices.md) apply to one browser. They leave service permission, device pairing and spending decisions with the installation. The published site and packaged downloads can be earlier versions.

## Where to find each workflow

| Milestone | Start here | What happens next |
| --- | --- | --- |
| M22–24 | [Print a poster](m22-delivery.md), [hand off a message](m23-delivery.md) or [share to the installed app](m24-delivery.md) | Export a card, record a sent message or classify a saved item in the Inbox. The manual forms also work without Android sharing. |
| M30–31 | [Set up a connection](m30-auth-interface.md) and [review a first upload](m30-upload-review.md), or [join an existing outlet](m31-join-runtime.md) | [Sync](m31-sync-runtime.md) sends queued work and reads updates. Use [action review](m31-action-reviews.md) for conflicting edits and [outlet recovery](m31-scope-recovery.md) for changed access. See the payment limits below. |
| M32–33 | [Enable online orders](public-order-admission.md), [review prices and swaps](order-checkout.md) and [pair the kitchen](m32-kitchen-screen.md) | Customers can follow [order estimates](order-estimates.md). Kitchen staff acknowledge tickets and mark them ready. [Alarms](m32-kitchen-alarms.md) cover unacknowledged tickets. |
| M34–35 | [Set up the team and staff links](staff-attendance.md) and [customer khata](customer-khata.md) | Record attendance on the board or by hand. Customers can inspect an entry, ask for time or open a configured payment app. |
| M36–37 | [Open Live](live-store.md) and the [task Inbox](owner-tasks.md) | Compare authorized outlets, check channel health and respond to tasks. [Urgent alerts](urgent-inbox-ui.md) require separate opt-in. |
| M40, M47 | [Review a photo](image-capture.md) with [on-device reading](on-device-ocr.md) | Edit each line or enter it by hand. Prescription lines require confirmation. [Online reading](vision-read.md) requires explicit setup and a spending limit. |
| M41 | [Review payment text](payment-review.md) and [compare the original evidence](payment-inspection.md) | Match a receipt or record new money separately. [Pending approvals](payment-native-owner-queue.md) and [restored references](restored-payments.md) have different controls. |
| M42–45 | [Start service](start-service.md), [connect portal orders](portal-delivery.md) and [pair the order phone](order-phone-pairing.md) | [Check for missing portal orders](portal-checks.md). [Phone alerts](order-phone-delivery.md) support callbacks, WhatsApp order review and payment checks. Keep manual entry available. |
| M60 | [Choose variants](shop-variants.md), [confirm COD](shop-dispatch.md) and [book a courier](courier-booking.md) | Fill forms with the [extension](courier-extension.md) or use the merchant CSV. Bring back IDs, [update the customer](shop-tracking.md), [reconcile payouts](courier-payouts.md) and [handle returns](shop-returns.md). |
| M65 | [Choose a market](market-guide.md) and [switch languages](interface-language.md) | The shop interface and customer links have independent language choices. Shop text, original evidence and provider references stay as recorded. Technical diagnostics and browser controls may remain in English. |

## Which path keeps the shop’s payment history?

- **First upload of an offline Phase 1 shop** uses the original upload preview. The local copy remains the working shop.
- **Another device for a live outlet** joins that outlet with its own authorized account. Review unresolved approvals on the original device first. A changed role requires a fresh authorized read of the original records.
- **An offline shop with existing payment history** can move using a [complete private copy](owner-archives.md) or a local JSON backup. This is a snapshot. Restoring it does not start live sync or transfer an approval. A local shop with that history cannot start a new live outlet through the first-upload flow.
- **A restored payment** can be found offline by its reference or ID. The original operator can compare its recorded outcome on the connected shop and link the reference after a match. An unknown result needs manual comparison. Never post the amount again to recover a reference.

## Delivery state

[Configure services](configure-services.md) on each installation’s own infrastructure. Connected recovery and private copies require the migrations for the [restored payment register](../supabase/migrations/20261219091138_restored_payment_register.sql) and [owner archives](../supabase/migrations/20261219092152_owner_shop_archives.sql). Adding those files to the repository does not change a hosted database.

The [roadmap](../handover/docs/03-roadmap.md#current-delivery-plan) separates implementation from hardening, testing and release. The milestone notes record earlier work and verification at the time of each change. No new acceptance, release or deployment is implied by this handover.
