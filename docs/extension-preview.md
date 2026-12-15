# Mise Capture for a shop PC

This Chrome preview opens the shop’s selected order boards, shows their current contents and reports sign-in or layout problems to the manager. **Orders still need manual entry.** Check the original on the vendor site, choose **Copy** beside the order and paste it into the Mise Inbox. Check for an existing order with the same reference before saving.

## Install the local preview

1. Use the shop’s own Chrome profile. From the repository root run `pnpm --filter @mise/extension build`. Extract `apps/extension/mise-extension-preview.zip` to a stable folder on that PC. The extracted folder contains `manifest.json` at its root.
2. In Chrome 120 or later, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked** and choose that folder. Open Mise Capture from the toolbar. Under **Installation settings**, copy its origin.
3. The installer adds that exact origin to the shop backend’s private `MISE_EXTENSION_ORIGINS`. Follow [Configure services](configure-services.md#shop-pcs-and-order-phones) and [Portal layouts](portal-recipes.md) for the migrations, function and private recipes. Leave unverified layouts empty. Moving the extension folder can change the origin.
4. In the [Start service preview](start-service.md), the owner or assigned manager chooses the outlet and creates a **Shop PC** code for the required channels. Enter the shop backend URL, its publishable key and the six digits in the extension. Allow access to that backend. Keep provider credentials and privileged keys on the server.
5. Choose **Check requests** in Mise, compare all four groups on both screens, then approve the matching PC. Choose **Check approval** in the extension. The approved connection replaces the one-time code.
6. For each assigned channel, enter its exact HTTPS orders page and allow that site in Chrome. Chrome grants access by host. The installed reader also checks the full approved board address against the private recipe. Sign in directly on the vendor site.

## Use the panel

**Start service** on the manager’s device requests the paired PC to open its boards. The PC checks about every 30 seconds while Chrome is running. Chrome may delay checks during sleep. A request expires after 90 seconds. **Check portals** opens or checks the boards immediately. If a tab has moved to another page, the reader leaves it there.

The boards share a **Mise · portals** tab group. Chrome removes pinned tabs from groups, so Mise asks Chrome to keep its grouped tabs in memory. **Pause** stops reading, clears the preview and releases that request for the matching boards. **Resume** checks them again. Expand a channel to remove its address.

The panel shows quantities, line totals, the portal amount and any difference. An unavailable or incomplete board needs manual checking. The manager can see a sign-in or layout task. Even a successful preview leaves automatic delivery marked stopped until the shop can receive orders.

The PC stores its enrollment in extension-local storage restricted to trusted extension contexts. Order previews stay in browser session storage and disappear from view after 90 seconds without a fresh report. A failed report clears the previews. **Device settings → Disconnect this PC** removes the local connection. Also use **Revoke access** in Mise. Revocation blocks the next service request and the PC then clears the local connection. It cannot recall copied text or close a vendor session.

## Verification and release status

The [local verification record](extension-preview-verification.json) covers the unpacked archive, pairing, a real browser alarm, grouped tabs, synthetic orders, a lost report, sign-in and layout tasks, pause, resume and revocation. The clean archive starts with no granted sites. A separate temporary Chromium profile grants only the three local test hosts to exercise the connected flow without interacting with native permission prompts.

The desktop capture and kitchen pairing exports guide the two views. The preview uses explicit setup and manual copying. The reference’s imported-order state requires working delivery. No live portal, real customer, hosted installation or physical device was used. Test native consent and the [live shop checklist](portal-recipes.md#live-shop-checklist) before release. The public downloads manifest remains unchanged.
