# Mise Order Phone

Android 8.0 and later. [Get the debug-signed preview and verify the checksum](../../docs/order-phone-preview.md). Follow the [pairing guide](../../docs/order-phone-pairing.md) with a disposable test installation. [Choose apps and start listening](../../docs/order-phone-listening.md) only on a dedicated shop phone. The [offline queue](../../docs/order-phone-alerts.md) delivers selected alerts to the [shop receiver](../../docs/order-phone-delivery.md). Listening is off by default.

[Set up staff check-in](../../docs/order-phone-staff.md) in the phone’s paired browser. **I’m here** works with listening off. The browser checks each member’s PIN and outlet. The notification service never receives a staff PIN.

For [daily version checks](../../docs/order-phone-updates.md), choose **Updates** in Start service. The shop confirms its own public HTTPS Setup address. The app only checks the manifest and opens Setup on demand.

For [staff group reports](../../docs/staff-group.md), approve the separate **Staff group** channel. Match the messaging app and unique group title exactly. A direct-message selection never authorizes group delivery. Test the notification format on the intended phone before relying on it.

## Build and test

Install JDK 17, Android SDK platform 36 and its build tools. Set `ANDROID_HOME` locally. Run `pnpm install` in the repository root using the project’s supported Node version. The integration test uses Node and an isolated shop with generated data.

From `apps/order-phone` on Windows, run

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
```

On macOS or Linux, use `./gradlew` with the same tasks. The wrapper pins the [Gradle distribution checksum](https://gradle.org/release-checksums/). Find the local APK under `app/build/outputs/apk/debug/`. To exercise manual entry, encrypted storage, recreation and expiry, use `:app:connectedDebugAndroidTest` with only a blank test emulator connected.

For an update check, install the older debug build and the current test APK on a blank emulator. Run only `app.mise.orderphone.OrderPhoneDeviceTest#reloadsTheApprovedTestDeviceAfterUpdate` with the instrumentation argument `miseUpgrade=seed`. Install the newer debug build with `adb install -r` and run the same test with `miseUpgrade=verify`. The second step verifies the encrypted test identity and removes it. Never run these tests on an enrolled shop phone.

To check pending storage across an emulator reboot, run only `app.mise.orderphone.PhoneOutboxDeviceTest#queuedAlertSurvivesRestart` with `miseQueueRestart=seed` on a blank emulator. Restart that emulator without wiping its data, unlock it and repeat with `miseQueueRestart=verify`. The verification step checks the synthetic message and clears its test data. This checks storage recovery only. There is no boot receiver or active listener in this preview.

## Distribution and privacy

Only the debug variant is enabled. The repository’s shared `debug.keystore` uses the public Android debug alias `androiddebugkey` and standard store and key password `android`. It preserves update compatibility and provides no proof of who published an APK. Use only a trusted source and verify its checksum. Never put a release key, a shop connection, a private phone number or service credentials in this project.

The app requests camera permission only when scanning. Manual entry works without it. It stores its own encryption key in Android Keystore, independently of the build signature. See the [distribution plan](../../handover/docs/08-distribution.md) for the download and update flow.

The bundled Geist Regular and SemiBold files use the Latin 400 and 600 faces from the workspace’s Fontsource Geist package, converted to TrueType for Android. See the [font license](app/src/main/assets/geist-OFL.txt).
