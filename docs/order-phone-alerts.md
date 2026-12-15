# Offline alerts on the order phone

The [paired phone](order-phone-pairing.md) includes an Android notification reader and an encrypted queue. **Listening starts off.** Follow the [listening guide](order-phone-listening.md) to choose apps, grant Android access and start delivery. If anything is missing, check the original app and record the order or payment by hand.

## Which alerts qualify

The filter checks the Android profile, the apps selected on the phone, the manager’s approved channels, the time of selection and the device expiry before reading extras. Nothing is selected initially. The Android app identifiers come from the official listings below. A package name alone cannot establish that a payment is genuine.

| Source | Data eligible for review |
| --- | --- |
| [WhatsApp](https://play.google.com/store/apps/details?id=com.whatsapp) and [WhatsApp Business](https://play.google.com/store/apps/details?id=com.whatsapp.w4b) | Each app has a separate choice. Read the newest incoming direct text and sender. Skip groups, self replies, attachments and notification summaries. |
| [bKash](https://play.google.com/store/apps/details?id=com.bKash.customerapp) and [Nagad](https://play.google.com/store/apps/details?id=com.konasl.nagad) | Keep a recognised incoming amount notice and remove the balance suffix. The shop reviews payments separately. |
| [Staff group](staff-group.md) | The newest text must come from the selected app and named group. Only a possible report with an explicit sender phone number enters the encrypted queue. |
| Current default phone app | Keep the displayed caller label from a missed-call notification. Ignore active calls and discard the body. Dialers without an identifiable missed-call category require manual entry. |

Messages are data. No text is executed or allowed to approve an action. The filter skips common verification, PIN and password notices, including Bangla examples. It cannot identify every sensitive message or every vendor format. Use a dedicated shop device.

## Offline behavior

The queue stores up to 100 pending alerts or 512 KiB, whichever comes first. At either limit it reports a full queue and retains the oldest unconfirmed item. Pausing an app stops new reads and delivery for that app. Re-enabling it makes its pending entries available again. Disconnecting the phone clears both encrypted files and their Keystore key.

Each request carries a fingerprint of the selected app, event time, title and text. Identical callbacks have the same fingerprint. A retry keeps it. A receipt must match the phone and fingerprint. Customer alerts require a valid capture ID and an accepted or existing status. Staff reports use a separate receipt that says only that the receiver got the message. A lost reply leaves the alert pending. Confirmed text is removed from the queue, which retains the last 256 confirmed fingerprints to handle repeated callbacks.

## Verification and limits

The [queue test record](order-phone-alerts-verification.json) covers synthetic Android notifications, encrypted storage, a lost reply and a simulated receiver. The [receiver tests](order-phone-delivery.md) exercise the shop database and Inbox. The [listening checks](order-phone-listening-verification.json) cover permission controls, pause and reboot on an emulator. Timing on a physical phone remains open.
