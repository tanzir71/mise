# Mise device downloads

## Chrome preview

1. [Download Mise Capture](https://github.com/tanzir71/mise/raw/refs/heads/main/downloads/latest/mise-extension.zip). Compare its SHA-256 with the extension entry in [the manifest](manifest.json). On Windows run `Get-FileHash .\mise-extension.zip`.
2. Extract the ZIP. In Chrome 120 or later, go to `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`.
3. Follow the [shop PC setup guide](../docs/extension-preview.md). Each shop supplies its own connection and portal settings. Imports start off. Validate the shop’s layouts before enabling them.

The [versioned archive](0.5.0-preview.3/mise-extension-0.5.0-preview.3.zip) and [checksums](0.5.0-preview.3/SHA256SUMS.txt) were generated locally. This preview includes [20-minute comparisons](../docs/portal-checks.md). The Android order phone is still in development.
