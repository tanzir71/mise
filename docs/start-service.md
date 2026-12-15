# Start service and device health

Use **More → Start service** to check whether an outlet can receive orders. A green check needs a recent report from the device. Pairing it, requesting a start or sending a reminder cannot turn that check green.

This M42 preview is off by default. On a test installation, apply the service screen, start service and service pairing migrations in order. Install the matching `device-access` function, [configure the installation’s own connection and allowed origins](configure-services.md#shop-pcs-and-order-phones) and sign in through Sync setup. Open the app with `?flags=startService`. The page works at `/app/start` under the installation’s chosen base path.

## Before opening

1. Choose the shop and outlet as its owner or assigned manager. Open **Manage devices**. Pair kitchen and counter screens using their setup links and staff PINs. Use the separate **Shop PCs and order phones** panel for the Chrome and Android clients.
2. Give each PC or phone a name and select the channels it may report. A PC uses a six-digit code. A phone uses a locally drawn QR with the public connection settings and a one-time invitation. Each invitation expires after ten minutes.
3. Choose **Check requests** and compare all four verification groups on both devices before approving a request. Cancel an unfamiliar request. **Revoke access** stops a lost device from checking in again. Pairing expires after 90 days.
4. Return to **Start service**. A request asks the enrolled PC to open its selected portal tabs and the enrolled Android phone to report. Wait for each device to respond. If a portal needs sign-in, complete it on the shop PC. Keep credentials and verification codes there.

The PC and Android clients are separate milestones. This preview includes their pairing, command and health interfaces. A web browser alone cannot open a remote PC’s tabs or read notifications from other apps. **Listen on this phone** explains the Android requirement. **Save an order by hand** opens the local Inbox, even with an empty checklist. Review the saved source before creating an order.

## Reading the checklist

- A kitchen screen reports after a successful ticket check. It reports sound separately. A counter verifies staff access first. A hidden screen attempts to report that it has stopped.
- The visible manager page refreshes every ten seconds. Reports expire after 90 seconds, including time spent waiting for the network. A disconnect clears readiness. Revoked devices disappear on the next check. An invalid staff session cannot keep a screen ready.
- A device problem creates a task for that device. Its channels stay visible. Once the device is healthy, any remaining channel problems have their own tasks. **Ask the desk** prepares a message to copy. **I sent it** leaves readiness unchanged. The ten-minute reminder works while this page stays open.
- Each start records one audit event and a fixed list of recipients. An explicit retry keeps the original request and event IDs. Refresh and reconnect only read status. A later pairing cannot receive an earlier request. Commands expire after 90 seconds.

## Local checks

The [verification record](start-service-verification.json) lists the tested files and both hosting paths. Tests use synthetic devices, local HTTP and the real database functions in an isolated local database. The pairing tests decode the QR, verify the comparison step and check revocation. The checklist tests include an assigned manager, a lost start reply, a stopped connection, a sign-in task and manual Inbox capture.

The supplied M30 and Desktop 16 exports guide the manager view. The kitchen pairing export guides the comparison step. M11 describes the separate Android screen. The manager sees enrolled devices and supported channels only. Printer, agent and automatic-start controls are outside this preview.

Physical PC and phone checks, live vendor sessions and Android notifications remain open. The local checks do not establish hosted delivery or commissioning.
