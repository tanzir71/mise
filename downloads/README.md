# Mise device downloads

## Android preview

1. [Download Mise Order Phone](https://github.com/tanzir71/mise/raw/refs/heads/main/downloads/latest/mise-order-phone.apk) on a dedicated Android 8 or newer test phone. Check its exact [SHA-256](0.5.0-preview.9/SHA256SUMS.txt) before installing. The shared debug key is public.
2. Follow the [install and pairing guide](../docs/order-phone-preview.md). The shop provides its own backend, permissions and staff setup. Listening starts off. Review new alerts in the original apps.
3. [Version 0.5.0-preview.9](0.5.0-preview.9/mise-order-phone-0.5.0-preview.9.apk) is a locally built preview tested on an emulator. [Check for updates](../docs/order-phone-updates.md) manually or daily. Install over the existing copy to keep its data.

## Chrome preview

1. [Download Mise Capture](https://github.com/tanzir71/mise/raw/refs/heads/main/downloads/latest/mise-extension.zip). Compare its SHA-256 with the extension entry in [the manifest](manifest.json). On Windows run `Get-FileHash .\mise-extension.zip`.
2. Extract the ZIP. In Chrome 120 or later, go to `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`.
3. Follow the [shop PC setup guide](../docs/extension-preview.md). Each shop supplies its own connection and portal settings. Imports start off. Validate the shop’s layouts before enabling them.

The [versioned archive](0.7.1-preview.1/mise-extension-0.7.1-preview.1.zip) and [checksums](0.7.1-preview.1/SHA256SUMS.txt) were generated locally. This preview includes [teaching a website](../docs/website-reader.md), [20-minute comparisons](../docs/portal-checks.md) and [merchant form filling and ID readback](../docs/courier-extension.md).
