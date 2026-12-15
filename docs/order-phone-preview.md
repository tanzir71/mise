# Install the Android order phone preview

[Download Mise Order Phone for Android 8 or later](https://github.com/tanzir71/mise/raw/refs/heads/main/downloads/latest/mise-order-phone.apk) · [Versioned APK](../downloads/0.5.0-preview.9/mise-order-phone-0.5.0-preview.9.apk) · [SHA-256](../downloads/0.5.0-preview.9/SHA256SUMS.txt)

Use a dedicated test phone. This is a local developer build signed with Mise’s public debug key. Anyone with that key can sign another file. Check the source and the exact checksum before installing. The [local verification](staff-group-phone-verification.json) covers a synthetic shop and Android emulator. Timing with a real wallet and behaviour on a physical phone remain unverified.

## Install and pair

1. Download the APK. Check the SHA-256 against the trusted versioned checksum above. On Windows, use `Get-FileHash .\mise-order-phone.apk`. On macOS or Linux, use `shasum -a 256 mise-order-phone.apk`.
2. For a verified file, allow installs from that browser if Android asks, then turn this setting off again after the install. If Android warns about safety or the checksum differs, stop and verify the source. A cable install uses `adb install -r mise-order-phone.apk`.
3. Use the matching web app from this checkout, the installation’s own HTTPS backend and [the shop receiver](order-phone-delivery.md). Follow [pairing](order-phone-pairing.md) and compare every verification group. No hosted account or backend address comes in the APK.
4. [Choose apps and start listening](order-phone-listening.md). Android notification access is broad. Mise checks both the approved channels and app selection. Watch for the ongoing service notice. Review anything missing in the original apps. Never treat an alert as proof of payment.
5. To use [staff check-in](order-phone-staff.md), approve the browser separately and give each member their own PIN. Check-in works with listening paused.
6. For [staff reports](staff-group.md), approve **Staff group** separately. Select the exact app and group name in both Mise and the phone. Review all arrivals, delays and low-stock reports in Team.

## Update safely

For [optional daily checks](order-phone-updates.md), open **Updates** in Start service and enter your shop’s HTTPS Setup address. You can also compare the installed version with the [manifest](../downloads/manifest.json) manually. Verify the new checksum and install over the current app. Keep the old installation until you have checked all waiting alerts. Clearing app data or uninstalling erases local access and the queue. A separate browser pairing remains until removed or revoked.

This download comes directly from the repository. GitHub Actions and the Pages deployment remain stopped. The older public Pages site does not provide this build or its corresponding web features.
