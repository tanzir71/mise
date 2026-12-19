# Review alerts from the shop phone

A paired phone can send a selected alert to the shop’s private receiver after the operator [enables listening](order-phone-listening.md). Verify each transfer in the original app and enter missing orders and payments by hand.

## What reaches the Inbox

| Alert | What the operator can do |
| --- | --- |
| Missed call | Open **Call back**. A recognized phone number has **Call** and **Copy number** actions. Check the number against the original alert before calling. Mark the task fixed afterwards. |
| WhatsApp or WhatsApp Business | Read or copy the message. A likely order is labelled **Review WhatsApp order**. Choose **Review as order** to open the original text in paste review. Check quantities and prices before saving. The operator can still enter the order by hand. The original task stays separate until marked fixed. |
| Incoming bKash or Nagad payment in Bangladesh | Open **Review payment source**, compare the original message with recorded receipts and confirm a match only after checking it. Undo reverses the link. |
| Unclear wallet alert, unsupported market or conflicting transfer reference | Open **Check wallet alert by hand** and verify the transfer in the wallet. |

An alert cannot create an order, change stock, collect a debt or mark a sale paid. A wallet notification is evidence to check. Anyone who can control an approved phone could supply inaccurate text.

## Configure a test installation

1. Use an isolated shop and its own backend. Follow [Configure services](configure-services.md) to apply the migrations and install `device-access` and `captures`. Keep the service key in the backend secret manager. No maintainer project or provider account is required.
2. Leave `MISE_PHONE_ALERTS_ENABLED` empty to refuse phone alerts. Set it to `true` on that backend only when testing the receiver. The portal import setting is independent.
3. Enable the device pairing, Start service and owner Inbox previews for the test shop. [Pair a dedicated test phone](order-phone-pairing.md) and approve only the intended channels. The operator selects the apps on that phone and confirms the shop address. The current receiver accepts a content-free channel check before listening starts.
4. Use the [Android integration test](../apps/order-phone/README.md) to exercise the complete request format with a disposable local shop. The test generates its own identities and needs no credentials. The web checks use the same HTTP and database fixture.

## Delivery and privacy

The phone sends the app, time, display title, filtered text and a fingerprint over HTTPS. The receiver uses the approved phone to find the shop. It verifies the channel and the approving owner’s or manager’s current access when recording the alert. Revocation or loss of access stops new deliveries. It does not erase a shop’s existing records.

An alert can contain a customer name, phone number or payment reference. The outlet retains the filtered content for review. Keep access limited to authorised operators. Do not put original messages or device tokens in logs or support tickets. The receiver rejects common security codes and wallet balance text. No text filter can catch every private message.

A lost response leaves the alert in the [encrypted queue](order-phone-alerts.md). Retrying the same alert in that outlet returns its existing capture ID. A second notification with the same wallet reference, amount and sender points to the first payment. A changed amount or sender goes to manual review. The phone receives only a delivery receipt.

## Verification boundary

The [local checks](order-phone-delivery-verification.json) cover the Android protocol, database roles and transactions, and operator screens on both hosting paths. The recorded browser times measure a synthetic HTTP submission through to an open Inbox. They exclude Android notification pickup and a real shop network. See the [listening guide](order-phone-listening.md) for background recovery. The [staff check-in guide](order-phone-staff.md) covers attendance. [Install the preview APK](order-phone-preview.md) on a dedicated test device. Physical phone timing remains open.
