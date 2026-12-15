# Staff check-in on the order phone

The Android preview opens **My shift** in the shop phone’s browser. Staff can check in with listening paused or while the phone receives alerts. No notification permission, personal phone number or SMS account is needed for a staff PIN.

## Set up this phone once

1. Use the shop’s own HTTPS installation with the [shared screen](staff-device-screen.md) and [attendance service](staff-device-attendance.md) configured. Enable the `staffTeam` preview and the installation’s staff device endpoint. In Team, enable order phone attendance for each person. The owner sets their individual four-digit PIN under Shared screens.
2. [Pair the Android app](order-phone-pairing.md) as an order phone. On the same phone, pair a separate, blank browser profile as a shared screen for the correct outlet. Use the owner’s setup link or six-digit code and compare the verification groups before approving. Keep the owner’s own workspace on a different device.
3. On the paired browser’s PIN page, check the screen and outlet. Choose **Copy order phone address**. If the clipboard is unavailable, select and copy the entire address. Close the setup tab.
4. In Android, choose **I’m here**, paste that address and choose **Check address**. Confirm the exact HTTPS app address with the manager before saving. Never paste a backend address, pairing invitation or key here.

## At the start of a shift

Choose **I’m here** and then **Open My shift**. If the wrong browser opens, choose **Copy link** and paste it in the browser the manager approved. Check the outlet. If someone is still signed in, finish their sign-out first. This leaves their actual shift unchanged.

Select your name, enter your PIN and check your current status. Tap **I’m here** in My shift to record an arrival. Wait for **On duty**. **Who’s here** shows the outlet roster. Sign out before handing over the phone. **Mark done** only dismisses the Android window.

If the connection drops after a tap, use **Check saved tap** in My shift. After leaving the page, open it again from Android and sign in as yourself. An earlier unconfirmed tap stays available for review. Ask the manager to check Team before adding attendance by hand.

## Change or retire the phone

A different browser, replacement pairing, changed connection or moved website needs a fresh address. Use **Change address** to replace or remove it. The phone stores this setting separately from its encrypted alert queue. Disconnecting clears both. Revoke both the phone and shared screen in Mise when retiring the device.

## Privacy and verification

The address contains an app URL and a comparison value. Each launch includes a fresh visit ID and a comparison fragment. The browser removes the fragment from its address bar before rendering. No staff name, PIN, account ID, device token, backend URL or key appears in the launch link. The comparisons help detect a wrong screen. The backend separately verifies both device and staff access.

The [local verification record](order-phone-staff-verification.json) covers a debug-signed update on an Android emulator and a separate Chromium run against an isolated shop. The emulator intercepts the browser intent. Browser checks use the same link format and real attendance transactions with synthetic staff. The [debug-signed preview](order-phone-preview.md) is available from the repository. Physical phone testing remains open.
