# Start listening on an Android shop phone

Use a dedicated shop phone. A shop owner or assigned manager decides which channels a phone can use. The operator chooses the individual apps on that phone. Listening starts off, including after an upgrade from the queue preview.

## Set up a test installation

1. Configure [your shop’s receiver](order-phone-delivery.md#configure-a-test-installation) and [pair the phone](order-phone-pairing.md). Use the current `captures` and `device-access` functions on the shop’s own HTTPS backend. The receiver defaults to off.
2. In **Start service**, choose **Choose apps**. Select only the apps intended for this shop. WhatsApp and WhatsApp Business are separate. The missed-call option uses the current default dialer. For [staff reports](staff-group.md), choose **Staff group** separately and confirm its app and exact group name.
3. Choose **Review notification access**. Android’s [notification listener permission](https://developer.android.com/reference/android/service/notification/NotificationListenerService) covers notifications across apps. Grant it only if this device is suitable for shop use. Mise checks the Android profile, app selection and pairing before reading the content of new alerts. It does not scan existing notifications.
4. Allow the service notice and return to Mise. Use **Review** beside Battery saver to check the [Android battery settings](https://developer.android.com/training/monitoring-device-state/doze-standby). A power restriction can interrupt delivery. If the ringer is silent, **Turn on** opens sound settings.
5. Choose **Start listening**. Review the selected apps, shop address and data handling before confirming. Mise checks the receiver using the paired phone and channel names. No customer message is needed for this check. If it fails, check the backend setting, internet connection and manager approval.
6. Confirm the ongoing Android notice is present. Check **Mise heartbeat** and the manager’s [Start service](start-service.md) view. Use **Check** to request an immediate update.

## While listening

The ongoing service checks the phone connection, access, delivery and queue. A manager request can ask for a report. Only someone using the phone can enable a new selection. On a connected phone the service attempts a status report every 30 seconds and after new alerts. Unselected channels stay stopped. Permission, battery and sound issues need attention on the phone.

After a restart, Android can resume an explicitly enabled session when the phone is unlocked and both permissions are still available. Android can delay app startup or restrict background services. If the notice is missing, open Mise, check permissions and start again. Never assume the phone caught every alert. Check the original apps and enter missed work by hand.

**Pause listening** in the notice or app stops new reads and delivery. It keeps unconfirmed alerts encrypted on the phone. A request already in flight may still reach the receiver. Only apps selected again can send their waiting alerts. Review the [queue limits and filters](order-phone-alerts.md). For a full queue, check the original apps before resuming.

To retire the phone, check pending work, pause, remove notification access in Android settings, disconnect locally and revoke the device in Mise. Disconnecting erases the local connection and pending alerts. It cannot erase existing shop records. A lost device should be revoked from the manager’s screen immediately.

## Verification boundary

The [verification record](order-phone-listening-verification.json) covers an isolated Android emulator, synthetic notifications, a local HTTP and SQL shop, browser checks, permission prompts and the visible service. It does not establish timing on a physical phone or compatibility with every vendor’s notifications. See [staff check-in](order-phone-staff.md) for the separate PIN flow. The [preview APK](order-phone-preview.md) is available directly from the repository.
