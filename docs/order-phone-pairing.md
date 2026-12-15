# Pair an Android order phone

This developer preview connects a phone to the shop and lets a manager check its identity. Pairing leaves all channels stopped. The phone operator chooses apps and grants access separately. Check the original apps and use **Save an order by hand** whenever delivery is uncertain.

## Connect a test phone

1. Use a shop-controlled installation with [device access configured](configure-services.md#shop-pcs-and-order-phones). Open the web app with `?flags=startService`. The installation supplies its own HTTPS backend and publishable key. Provider credentials stay on the server.
2. As the owner or assigned manager, choose **More → Manage devices → Shop PCs and order phones**. Choose **Order phone**, give it a name and select its channels. Generate the ten-minute invitation.
3. In the [Android debug build](../apps/order-phone/README.md), choose **Scan pairing QR**. The camera reads the QR on the phone. If the camera is unavailable, choose **Enter code by hand** and enter the shop’s HTTPS address, publishable key and the 64-character code under the QR. Keep the invitation private.
4. Compare the full shop address with the installation’s settings. Choose **Request pairing** only when they match. On the manager’s device choose **Check requests**. Compare all four groups on the two screens before approving. Cancel any unfamiliar request.
5. On the phone choose **Check approval**. If a reply is lost, retry on this screen. The stored request keeps the same identity. After approval, **Check** beside Mise heartbeat sends a manual status report. To test a manager request, choose [Start service](start-service.md) and then check the phone within 90 seconds. Follow the [listening guide](order-phone-listening.md) to enable selected apps.

## Remove access

Use **Revoke access** on the manager’s device, especially for a lost phone. The next rejected check clears the saved connection. **Disconnect this phone** removes access locally. It cannot revoke a copy elsewhere. A new connection requires a new invitation.

The phone creates a random device token and encrypts it with an Android Keystore key. Its private file is excluded from backup and transfer. The saved invitation is discarded on approval. The app rejects cleartext connections, redirects and unexpected reply fields. It never asks for a personal account, SMS provider password or server key.

## What the checks cover

The [verification record](order-phone-pairing-verification.json) distinguishes local Kotlin tests, a local HTTP and SQL shop, Android emulator checks and web regressions. The synthetic QR check uses the camera decoder with padded rows. The emulator uses manual entry and synthetic devices. No live QR scan, real alert, hosted shop or physical Android device is covered. M11 guides the Start service screen. M05 covers the separate staff check-in work.

The [listening checks](order-phone-listening-verification.json) cover newer service and queue behavior. The [Android preview](order-phone-preview.md) is available from the repository. The phone cannot settle a payment or read call audio.
