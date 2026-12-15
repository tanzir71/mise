# Check for a new Android preview

Daily checks start off. Each shop chooses its own HTTPS Setup page. The phone can check for updates with listening paused and without notification access. You can also compare the installed version with the shop’s published downloads by hand.

## Turn on checks

1. [Pair the order phone](order-phone-pairing.md). In **Start service**, tap **Updates** next to the shop address.
2. Enter the public page ending in `/setup/`. Keep any hosting prefix, such as `/mise/setup/`. If the phone has a staff address, Mise suggests that site’s Setup page. Verify it before saving. Never enter the shop backend, a login link or a key.
3. Choose **Check address**, compare the entire address with the shop manager, then tap **Check daily**. Cancelling leaves the previous choice in place.
4. If you’re online, Mise checks now. Android schedules further checks when a network is available. After a restart or an app update, Mise restores a missing schedule from the phone’s saved choice. Opening the app on a later day can catch up on a missed check. Battery and network restrictions may delay background work.

## Install an update

**New version available** shows a newer Android build on Start service. Tap it to compare the installed and available versions. **Open Setup** goes to the address you confirmed. **Copy link** lets you open the same page manually. **Mark done** closes the window.

Use the [installation guide](order-phone-preview.md) to verify the published SHA-256 and install over the existing copy. The debug key is public. Download only from a trusted shop page. Mise never downloads an APK in the background or invokes the installer.

If a check fails, use **Updates → Check now** or open the shop’s Setup page yourself. A failed check keeps any previously discovered update visible. To move sites, choose **Change address**. **Stop daily checks** removes the schedule and its local record. Disconnecting the phone removes them too.

## What the phone sends

The checker sends a plain HTTPS GET for the installation’s `downloads/manifest.json`. It sends no shop API key, device token, alert, staff PIN or installed version. It refuses redirects, oversized files and unexpected download paths. It compares Android releases and numbered previews locally. A final release follows all previews with the same three version numbers.

The local address and result are encrypted separately from the alert queue. A reply to an earlier configuration cannot restore an old setting. The [Android scheduler](https://developer.android.com/reference/android/app/job/JobInfo.Builder) gets the network constraint and a daily interval. The address stays out of the job arguments.

The [verification record](order-phone-updates-verification.json) distinguishes controlled responses, emulator checks, repository builds and browser downloads. Physical phone timing and vendor-specific battery policies remain unverified.
