# Changelog

All notable changes are documented here. Milestone completion is recorded after verification.

## [Unreleased]

### Shop highlights

- Review a day’s sales, cash count and difference in Bangla. Copy the same figures and closing note even when offline.
- Check stock updates and pasted prices in Bangla before saving. Item names stay as you entered them.
- Choose the language for this device separately from the language of customer messages.

### Fixed

- [Offline startup](docs/integration-testing.md) offers a reload when a required workspace file is missing. Reconnecting restores the file without clearing the shop’s local data.
- [Payment review](docs/integration-testing.md) requests known parts of a saved approval together and checks the full original before proceeding. The server rechecks access at each verification step.
- A signed-in outlet can review settled payments with a fresh download. A missing or mismatched review cannot carry these payments into a new session.
- The header and settings share one sync status. Updating the header no longer reads the full outbox for each type of review. A misplaced payment record stops verification.

### Hardening

- [H06](docs/hardening-block-2.md#h06) keeps long catalogues searchable by keyboard, speeds up stock history, adds the year to customer balances and keeps the selected image and download together.
- [H05](docs/hardening-block-2.md#h05) protects payout and stock records from ordinary note entry, verifies dispatch reversals and checks the original operator request before resuming approval.
- [H04](docs/hardening-block-2.md#h04) preserves kitchen taps across access changes, detects interrupted portal imports and drops stale device and browser notification reports.
- [H03](docs/hardening-block-1.md#h03) keeps cancelled edits out of later deliveries, checks the original account and receipts before showing sync as complete, and requires a matching lookup before linking a restored payment.
- [H02](docs/hardening-block-1.md#h02) keeps existing work intact during interrupted restores and checks private backup parts before resuming a transfer.
- [H01](docs/hardening-block-1.md#h01) clears stale customer, staff and device views and binds pending phone verification to the original session.

### Added

- Planned [six hardening milestones](handover/docs/10-hardening.md) in two 24-hour blocks, with separate time for integrated testing after hardening.
- Search restored payments by reference or ID and compare the saved amount at the time of the action. Bangla guidance now covers courier imports, customer records, planning and payment review. The [feature handover](docs/feature-status.md) maps the remaining acceptance items to their controls.
- Carry settled payments and withdrawals through an outlet access change after reviewing the new scope and payment count.
- See device and channel reports in Live, turn a WhatsApp task into a reviewed order, call back from the Inbox and share a parcel’s tracking reference in the shop’s customer languages.
- Move a shop with payment history through a private account backup. Resume interrupted transfers and review the complete file before restoring to an empty device.
- Choose optional features in setup or owner settings. Bangla guidance now covers payment, stock, account and sync reviews.
- Read public link guidance in English or Bangla. Review restored payment actions against the connected shop and link matching references without resending payments.
- [Bangla installation guidance](docs/interface-language.md#installation-guidance) numbers the browser steps, separates the setup buttons and distinguishes a request from a confirmed installation.
- [Bangla release notes](docs/interface-language.md#release-notes) summarize changes for each shop and keep the full English change history available offline.
- [Bangla day summaries](docs/interface-language.md#day-summaries) use the saved amounts on screen and in the share preview, including manual copy when the clipboard is unavailable.
- [Bangla validation messages](docs/interface-language.md#validation-messages) keep catalogue and stock validation readable while preserving the original product name.
- [Bangla connection guidance](docs/interface-language.md#connection-guidance) explain how to connect a new shop or resume with the correct account.
- [Bangla staff and customer links](docs/interface-language.md#staff-and-customer-links) describe the current role, saved activity and customer controls in each visitor’s chosen language.
- [Bangla app navigation and supplier history](docs/interface-language.md#app-navigation-and-supplier-history) cover app loading and recovery states, archived suppliers, count conflicts and undone stock moves.
- [Bangla notification choices](docs/interface-language.md#notification-choices) keep browser permission separate from urgent Inbox alerts and let you turn off urgent alerts offline.
- [Bangla tasks and saved requests](docs/interface-language.md#tasks-and-saved-requests) preserve the original request and its decision when switching languages.
- [Bangla operator permissions and setup](docs/interface-language.md#operator-permissions-and-setup) keep approval choices and limits intact across language changes.
- [Bangla live store and service checks](docs/interface-language.md#live-store-and-service-checks) show sales by currency, device readiness, and recorded activity.
- [Bangla payment review](docs/interface-language.md#payment-review) keeps original messages, bank labels and receipt references intact across a language switch.
- [Bangla inbox and invoice capture](docs/interface-language.md#inbox-and-invoice-capture) cover shared text, images, manual invoice review and the reader controls.
- [Bangla online shop controls](docs/interface-language.md#online-shop) cover order confirmation, parcel booking, product options, returns and payouts. Enter stock counts in Bangla numerals.
- [Bangla shop settings](docs/interface-language.md#shop-links-and-posters) cover ordering links, QR posters, wallet settings and customer links.
- [Bangla kitchen and staff screens](docs/interface-language.md#kitchen-and-staff) cover preparation stages, saved actions, attendance and staff stock requests.
- [Bangla device setup](docs/interface-language.md#device-setup) covers installation, device access and shared-screen pairing.
- [Bangla team controls](docs/interface-language.md#team-and-performance) cover the duty board, member details, group reports and recorded activity.
- [Bangla planning and guests](docs/interface-language.md#planning-and-guests) adds forecasts, prep lists and guest preferences to the interface preview.
- [Bangla sync setup](docs/interface-language.md#connection-and-sync) covers the installation’s service connection, local review, sync state and recovery controls.
- [Bangla stock updates](docs/interface-language.md#stock-and-suppliers) accept Bangla quantities and units for reviewed changes and translate stock, supplier, export and backup controls.
- [Bangla order screens](docs/interface-language.md#orders-and-prices) cover taking a request, pricing each item, following progress and recording payments.
- [Bangla Khata and day closing](docs/interface-language.md#khata-and-day-closing) covers credit limits, collection methods, receipt handoffs and cash counts offline.
- [Bangla interface preview](docs/interface-language.md) adds a device language switch and translates setup, navigation, Today, counter and catalogue controls.
- [Market setup](docs/market-guide.md) previews local currency formats and services, keeps the shop’s Indonesian time zone, and supports Devanagari phone and money input.
- [Teach a website](docs/website-reader.md) lets a paired shop PC learn an order board from three reviewed samples and read future orders on that page.
- [Guests](docs/guests.md) groups orders by exact phone number, records contact choices and saves one-at-a-time win-back progress.
- [Performance](docs/performance.md) shows recorded activity by role, marks rush hours and checks staff permissions on each personal report.
- [Plan](docs/plan.md) estimates hourly demand from four matching weekdays, accounts for local events and helps managers assign cover and publish daily kitchen prep.
- Shops can [review a courier status report](docs/shop-tracking.md), map their own status labels and advance matching parcels together offline.
- Online shops can [count each product option](docs/shop-variants.md), see the pieces held by confirmed orders and deduct them once at handoff.
- Bangladesh shops can [inspect returned items](docs/shop-returns.md), restock each line or record a write-off and reopen a decision from Money.
- Shop owners and managers can [review courier payouts](docs/courier-payouts.md) offline, compare each parcel with the amount due and copy a claim for a discrepancy.
- [Mise Capture courier tools](docs/courier-extension.md) fill matching bulk tables for Pathao Courier, Steadfast and RedX and return issued IDs for review. The operator submits on the courier site.
- Shops in Bangladesh can [prepare courier files](docs/courier-booking.md), copy parcel details and record consignment IDs offline. General order exports now omit phone numbers and addresses by default.
- Online shops can preview [order stages and cash-on-delivery confirmation](docs/shop-dispatch.md), review prior returns and request a bKash advance. A contact attempt leaves the order pending until staff confirm it.
- Twelve opt-in [built-in checks](docs/builtin-checks.md) feed the Inbox from outlet records and scheduled sweeps. Managers can set local thresholds and review alerts without a connected agent. Existing kitchen, payment, portal and agent tasks keep their own resolution controls.
- [Connect an agent](docs/agent-setup.md) guides shops through Claude, Codex and browser setup. Owners and managers can test an assigned shift and enable a 15-minute Inbox alert during local opening hours. A separate server job can wake the agent for urgent events.
- The opt-in [browser agent console](docs/agent-console.md) shows chats, kitchen alerts, receipt candidates and the shop’s current rules. Agents can prepare replies, create pickup orders, notify the desk and mark one task revision done. Approved requests can be recovered after a reload.
- The [MCP server](docs/mcp-server.md) now exposes all 18 operator tools. Payment matching links an existing receipt and leaves balances unchanged. Supplier drafts and manual courier requests go to Inbox for a person to send.
- The [remote operator](docs/mcp-server.md) can turn chats into unpaid orders, confirm orders, advance fulfilment and adjust stock. Shops control each permission and can review or reverse changes. Existing installations start with order progress and stock in Watch.
- The opt-in [remote operator server](docs/mcp-server.md) supports OAuth sign-in, outlet-specific keys, shifts, bounded waiting, chat review, prepared replies, Inbox questions, handover and undo. Owners can revoke a connector without restarting the server.
- [Operator permissions](docs/operator-permissions.md) add Watch, Ask and Alone for each task. An owner or assigned manager can set outlet limits, review proposals in Inbox and take over a chat or order. The preview starts paused and requires an installation’s own backend.
- [Operator and Live activity](docs/command-audit.md) show who made each change and whether it can be undone. Owners and managers can review a correction before confirming it. The local feed works offline. Enable `activityLog` to try it.
- [Shop command history](docs/command-audit.md) now checks each local write against its audit record. If an event is missing or mismatched, the entire change rolls back, including its sync queue entry.
- [Optional online image reading](docs/vision-read.md) lets an owner or manager check the cost and remaining outlet budget before sharing one image. Failed reads fall back to the device or preserve an open draft. Each installation chooses its provider and limits.
- [Mise Order Phone 0.5.0-preview.9](docs/order-phone-preview.md) can listen for staff reports in one selected WhatsApp group. Direct orders have their own switch. A manager reviews every report before it can affect the shop.

- [Team → Staff group](docs/staff-group.md) lets managers confirm or dismiss arrivals, delay notes and low-stock reports. English and Bangla reminders use HandOff. The opt-in receiver requires a separately approved phone and a unique sender match.

- [Mise Order Phone 0.5.0-preview.8](docs/order-phone-updates.md) can check a shop’s own Setup page daily and show new Android versions. Checks start off. Operators can check manually or stop the schedule at any time. Installation always stays manual.

- The [Android order phone preview](docs/order-phone-preview.md) is available from the repository. Both Setup layouts show the signed APK, its SHA-256 and the installation requirements. The Chrome download stays available.

- Staff can open [My shift from the Android order phone](docs/order-phone-staff.md). Each person signs in with their own PIN and confirms the tap. The phone keeps listening during check-in. Managers can still record attendance by hand.

- The Android preview now lets a shop operator [choose apps and start listening](docs/order-phone-listening.md). The phone checks the shop receiver first, shows a persistent pause control and restores an enabled session after reboot. The physical-device test is pending.

- The [order phone receiver](docs/order-phone-delivery.md) now turns missed calls and WhatsApp messages into Inbox tasks. Incoming wallet alerts can suggest a recorded receipt for review. A repeated delivery keeps the first result. Each installation controls the receiver, which starts off.

- The Android preview now has an [encrypted offline queue](docs/order-phone-alerts.md) for selected shop alerts. Test notifications stay queued across interruptions until the matching receipt arrives. Live listening is still off.

- The [Android order phone](docs/order-phone-pairing.md) can pair with a shop by QR or manual entry. The manager approves the phone and can revoke it. This local preview checks the connection and reports that listening is stopped. Notification capture and a public APK are still pending.

- [Portal checks](docs/portal-checks.md) compare the selected boards with the queue every 20 minutes. Orders and Live show the last complete check. A missed order creates an unpaid draft and an Inbox task for review.

- The [Mise Capture preview](docs/extension-preview.md) now has a [Chrome download](downloads/README.md). Shops can opt into [portal order imports](docs/portal-delivery.md) after checking their layouts. A retry returns the original order number. A changed order needs review. Live vendor checks are still pending.

- A manager can open grouped order tabs on a paired PC. Staff can check totals, copy an order and pause the reader.

- Added [order readers for Foodpanda and Pathao Food](docs/portal-recipes.md) with saved examples. A paired PC can request only its assigned portal layouts. A missing field stops the read so staff can check orders by hand.

- Owners and assigned managers can [pair shop devices and check readiness](docs/start-service.md) in the optional Start service preview. Expired reports lose their green check. A sign-in problem creates a task, and staff can save an order by hand even before pairing any device.

- The payment preview now lets operators [review a withdrawn capture again](docs/payment-replacement.md). Reopening it returns the same separate Inbox copy. Each new payment still requires a fresh confirmation.

- Operators can [review and withdraw an original payment approval](docs/payment-withdrawal-controls.md) in the optional payment preview. A lost reply keeps the approval on hold so sync cannot record the payment again. Complete backups preserve the source and withdrawal history even before the first sync. Restoring a backup never authorizes an upload. M41 remains in progress and the preview is off by default.

- In progress: withdrawn payment approvals can travel as separate nonfinancial native history with their exact invocation and complete source. Authenticated readers preserve the origin actor, and complete backups/cold restore keep current money independent without restoring sends. Pending queue retirement, product controls, registration, scope recovery and full M41 acceptance remain open; previews and all installation/delivery holds remain. See [withdrawal history](docs/payment-withdrawal-history.md).

- In progress: authenticated native payment conflict review can explicitly withdraw an exact retained approval, prevent delayed financial execution and recover its original outcome after a lost reply. A competing accepted payment returns its genuine receipt. Canonical withdrawal reconciliation, complete backups, product controls, registration, scope recovery and full M41 acceptance remain open; previews stay off and all installation/delivery holds remain. See [payment conflict recovery](docs/payment-conflict-recovery.md).

- In progress: existing payment review can change accepted history through the actual configured SDK and continue locally after unbound cold restore. Atomic financial effects and pending metadata share their original queue; complete format-4 backups retain working facts, full original copies and observed receipts without restoring delivery authority. Conflict review, historical registration, scope recovery and full M41 acceptance remain open. Previews default off, configuration stays end-user owned and delivery holds remain. See [payment working writes](docs/payment-working-writes.md).

- In progress: payment comparisons now combine checked accepted metadata with actual current financial records, preserving reference and receipt reservations and original undo evidence after sync or complete restore. This adds the read context for the unfinished accepted-history working overlay; new writes, conflict review and full M41 acceptance remain open. Configuration stays end-user owned, previews default off and delivery holds remain. See [payment working context](docs/payment-working-context.md).

- In progress: installation-configured payment review can approve original native actions, and normal sync can verify their exact canonical outcomes before showing Synced. Retained markers and complete originals survive retries, interruption and failed canonical writes without replaying money or inventing legacy receipts. Accepted-history writes, registration, scope recovery and full M41 acceptance remain open; configuration stays end-user owned, previews default off and all delivery holds remain. See [original payment reconciliation](docs/payment-native-reconciliation.md).

- In progress: Sync settings can inspect original native payment approvals and explicitly continue their shared queue through the actual signed-in SDK, with honest uncertain/result states, exclusive paused-sync ownership and retained originals after cancellation or lost replies. Foreground retry keeps normal sync paused while it owns delivery; accepted-history writes, registration and full M41 acceptance remain open. All configuration stays end-user owned, previews default off and delivery holds remain. See [original payment queue controls](docs/payment-native-owner-queue.md).

- In progress: fresh connected devices retain accepted native payment originals alongside independently current money, continue ordinary cash sync and export both views in a complete JSON backup. Cold restore preserves source and financial history without restoring sends or account authority. Native writes, historical registration and full M41 acceptance remain open; previews and all delivery holds remain in place. Every installation owns its configuration. See [native payment installation](docs/payment-native-installation.md).

- In progress: M41 reconstructs native payment history from the actual shared snapshot and exact outlet-owned originals while keeping current money independent. Genuine receipt and undo identities, whole history, copy membership and current manager access are verified; reconstruction creates no financial or outgoing work. Local qualification passes; durable installation, historical registration and connected restore remain open. Installation configuration stays end-user owned and all delivery holds remain. See [native payment reads](docs/payment-native-canonical.md).

- In progress: M41 retains complete payment originals under the outlet before money and commits accepted source locators atomically with actual native outcomes. Current readers keep their own SDK identity while recovering an earlier actor’s exact evidence, including after uploader deletion. Local qualification passes; native canonical integration remains open, configuration stays end-user owned and all delivery holds remain. See [original payment links](docs/payment-original-links.md).

- In progress: M41 native payment observations, audit history and outcomes now download in the same committed snapshot as their financial rows, with strict scoped decoding, live-session checks, atomic capture and original retry recovery. Backfill preserves existing money, and old readers reject unfamiliar records. Complete canonical installation remains fenced; the preview and delivery holds stay unchanged and all configuration remains end-user owned. See [native payment feed](docs/payment-native-feed.md).

- In progress: M41 now delivers original connected payment actions through the actual SDK/copy/native backend path, retains immutable outcomes, and preserves global legacy/native ordering through lost replies and reloads. Sensitive writes bind the actual live Auth session; revoked sessions cannot finish payments. Historical money is never replayed. Canonical/feed and remaining integration stay open, the preview stays off, all configuration remains end-user owned and delivery holds remain. See [native payment delivery](docs/payment-native-delivery.md).

- In progress: M41 native payment writes now atomically retain the actual invocation and row changes, share the global connected queue order, and seal complete original source batches before future reconciliation. Quota, account and scope failures roll back the whole action; historical backup restore never manufactures outgoing payments. Native schema 31 adds one private journal store. Backend delivery/outcomes and canonical integration remain open; the preview and delivery holds stay unchanged. All installation configuration remains end-user owned. See [native payment queue](docs/payment-native-outbox.md).

- In progress: M41 original-copy delivery now binds the actual phone SDK account, end-user destination and native operator, with fresh verified HTTP responses, native read locks during private commits, immutable preparation retries and separate same-account historical recovery. Complete originals and offline preparation survive interruption; no financial sync fence or delivery hold is lifted. See [SDK-bound originals](docs/payment-original-copy-binding.md).

- In progress: M41 adds bounded authenticated transfer and complete readback/recovery of independent original archives, with immutable storage receipts, private native retry state and live Auth/session/role checks. Native archive writes stay atomic across bounded batches and late storage failure. Copies preserve complete text/images and grant no financial authority; native outbox and canonical integration remain fenced. Installation setup stays end-user owned, with all hosted/workflow/publication holds unchanged. See [private original copies](docs/payment-original-copies.md).

- In progress: M41 now retains complete independent local payment originals in shared native stores, and the existing backup controls export/restore them with an explicit version-two portable file. Legacy schema-13 files stay unchanged; stale reviews, corrupt graphs and quota failures preserve every native record. Original text/images remain complete, with no archive eviction. Connected outcome/outbox/upload work remains fenced; installation configuration stays end-user owned. See [retained payment originals](docs/payment-original-archive.md).

- In progress: M41 now has authenticated native payment admission, current-context execution and atomic private completion with genuine financial children and immutable retry receipts. Live role/phone/outlet checks, literal-source preservation, server-timed undo and audit-ID reservations protect the original invocation. The app outbox, archive transport and canonical/upload integration remain fenced. All installation configuration stays end-user owned; no hosted service or workflow is enabled. See [native payment backend](docs/payment-native-backend.md).

- In progress: M41 native payment actions now atomically retain their exact invocation, effective matching controls, financial confirmations and original identities through one shared native executor. Ordinary restore and independent originals retain those choices; older actions receive no invented consent. The connected backend/outcome/canonical adapter remains open and the preview stays off. All configuration remains end-user owned. See [native payment commands](docs/payment-native-commands.md).

- In progress: M41 can retain a complete validated original outlet/payment snapshot in shared immutable records and resolve exact original native financial actions. Radix buckets avoid repeating unchanged ledgers and imported notes across snapshots; malformed, cross-scope and self-rehashed invalid money evidence fail verification. This is groundwork for the full backend/outcome/canonical adapter, with no sync fence removed or hosted service changed. All configuration remains end-user owned. See [complete payment originals](docs/payment-original-basis.md).

- In progress: M41 payment receipts now show checked original order/customer/counter labels and actual detail links, retaining names after edits, link removal, undo and backup restore. Customer links select the original account currency. Complete financial/evidence checks still precede display; no money or schema changes. The full backend/canonical adapter remains open and the preview stays off. See [original target inspection](docs/payment-inspection.md).

- In progress: M41 reviews payment text in the actual Inbox sheet behind a default-off paymentText flag, with end-user source clocks, editable manual hints, current receipt/order matching, explicit new-money confirmation and original financial undo/recovery. The existing manual path remains one tap away. The full backend/canonical adapter and final acceptance remain required; workflows/publication stay held. See [payment review](docs/payment-review.md).

- In progress: M41 payment matches and financial history now share complete immutable snapshot evidence and retain checked ledger-prefix digests instead of copying whole ledgers and large labels into each revision. The reproduced 5,000-entry/million-character fixture now remains exportable, restorable and undoable; schema 13 imports schema-12 originals unchanged. Product review and full backend/canonical handling remain required in this same milestone. Configuration stays end-user owned and workflows/publication remain held. See [payment storage](docs/payment-storage.md).

- In progress: M41 can explicitly record checked received money against an actual unpaid order, customer khata or a new counter receipt, and undo that original recording with the existing financial rules. Atomic native transactions, stable action recovery, separate received/recorded times, bank/source reference labels and schema-12 backups retain the original financial evidence. Existing-receipt matching remains separate from money. Product review and the complete backend/canonical adapter are still required in M41; all configuration stays end-user owned and workflows/publication stay held. See [native payment recording](docs/payment-finance.md).

- The earlier M41 persistence increment added durable local Payment observations with complete saved text/parser context, checked fields, current-candidate association, original receipt recovery, metadata undo and ordinary backup/restore. Schema 11 preserves strict legacy imports and existing empty-payment upload fingerprints/wire format; nonempty native payments are retained until the same milestone's sync adapter is ready. At that checkpoint, product review and guarded financial posting remained required. All installation configuration stays end-user owned; workflows/publication remain held. See [native saved payments](docs/payment-capture.md).

- In progress: M41 now has on-device payment text extraction with complete raw/context retention, thirty synthetic incoming fixtures, conservative unknown-format amount hints, strict timezone/date handling and amount/time candidate planning from actual orders and receipts. All 5,378 unit tests, the final 95 parser/matcher cases, 58 browser cases per hosting path, both builds and final lint/types pass. It records no money. Native Payment persistence, guarded review, backup/retry/undo and full milestone acceptance remain required; configuration stays installation-owned and workflows/publication remain held. See [payment text groundwork](docs/payment-text.md).

- In progress: M40 image capture now saves the original before reading, supports editable invoice-to-stock/purchase review, list/prescription pricing with individual final-line checks, and separate screenshot text in Inbox. Native scope/source/revision guards, atomic local rollback, original receipt recovery, undo and ordinary backups preserve actual records. All 5,283 unit tests, 95 browser cases per hosting path and 30 visual comparisons pass. All configuration stays installation-owned; the preview defaults off and workflows/publication remain held. See [reviewed image flows](docs/image-capture.md).

- In progress: M40 now has an actual on-device English/Bangla worker, verified same-origin lazy engine downloads, offline recognition, cancellable initialization, complete source/confidence retention and conservative invoice proposals with integer-money checks. Fifteen fixed printed fixtures and separate Bangla coverage exercise the real engine. The image-to-review/recording flows and full M40 acceptance remain open; the preview defaults off and installation setup stays end-user owned. Workflows and publication remain held.

- In progress: staff stock history now supports verified private archives, atomic fingerprint retention and explicit removal of completed local copies. Reopening and actual own-receipt checks restore the exact original without changing quantities, preserve pending work/read denial and keep reviewed undo available. Full M34 remains open; all installation setup stays end-user owned, with services, workflows and publication held.

- In progress: the shared-screen stock interface connects actual PIN-scoped quantity pages to physical counts, typed/spoken previews, separate current comparison/confirmation, own undo and saved-request recovery. Complete imported text, offline closure and manual copy survive without owner financial access. Explicit archives and full M34 remain open. All configuration stays installation-owned; services, workflows and publication stay held.

- In progress: paired-screen stock originals now have a separate native journal, actual-page capture, explicit in-memory comparison/confirmation and own-request recovery after lost replies or later PINs. Offline closure, current read withdrawal, competing tabs and the version-four upgrade preserve complete source and existing enrollment/kitchen/attendance data. The shared-screen stock interface and full M34 remain open. Configuration stays end-user owned; services, workflows and publication remain held.

- In progress: paired-screen staff quantity requests now have verified separate current comparisons and confirmation, complete source retention, own-member receipts and undo, later-PIN inspection, and closure that fences late writes without inventing a count. Full 1,000-line batches and million-character literal labels survive canonical audits. The backend passed 37 managed rollback checks before and after schema application, with 518 unrelated definitions preserved. All 5,204 unit tests pass; both hosting paths have 116 passing browser cases, with one unchanged Pages initialization case passing on retry. The native stock journal/interface and full M34 remain required. Installation configuration stays end-user owned, with both new stock services disabled and undeployed and workflows/publication held.

- In progress: staff stock reads now use the actual outlet Team choice and enrolled-device PIN. Complete quantity-only pages preserve maximum imported literal labels, page by count and bytes, respect current denials and expiry, and exclude supplier contacts, customer data and money. The separate service remains undeployed and disabled by default, with installation-owned configuration. Reviewed quantity changes, original-request recovery, the stock interface and full M34 acceptance remain open; workflows/publication stay held.

- In progress: preparation screens retain known read denial across offline reloads while preserving own originals. Late authorized replies cannot erase a newer denial; only a fresh authorized read and atomic native page commit restore the ordinary board. Installation configuration stays end-user owned, with no new service or credential. Staff stock/performance paths and full M34 acceptance remain open; workflows/publication stay held.

- In progress: personal preparation recovery now remains reachable after all order access is removed. Own original tickets survive offline closure, later PIN sessions and lost replies without live-order or preparation authority. Eligible previous members can still use their own PIN on the same device, with empty current permissions. Configuration stays installation-owned; full M34 and stock/performance work remain open, with workflows/publication held.

- In progress: Team's Confirm orders choice now gates actual paired-screen Got it/Ready actions per outlet, including revocation after preparation. Explicit legacy denials remain effective. Current members retain inspection and closure of their own original requests without posting money or inventing permission. All setup stays end-user configured; stock/performance permission paths and full M34 acceptance remain open, with workflows/publication held.

- In progress: urgent Inbox controls now connect explicit consent, offline No, original-account recovery and the built service worker to current task and payment-source targets. Manual tasks have an explicit urgent choice. Invalid or outdated alerts cannot select another outlet, execute source text or post money. Each installation owns all setup; genuine provider/device commissioning, full M37 acceptance and publication remain held, with the preview off.

- In progress: urgent alert browser groundwork preserves separate original consent through offline withdrawal, lost replies, competing tabs and native outlet changes. A generic notification handler checks the actual browser and confirmed choice before presentation. The follow-up above connects its settings, recovery, worker and current targets. Every installation owns its configuration; flags stay off and workflows/publication remain held.

- In progress: urgent Inbox delivery has separate opt-in support from kitchen alerts and preserves original choices after lost replies or removed access. Alerts refer to actual current tasks. The follow-up above supplies native notification controls. Each installation owns all setup; genuine provider/device commissioning remains open, delivery stays off, and workflows/publication remain held.
- M37 native payment review preview: manual observations, actual backend receipt pages, explicit current matching, reasoned dismissal and metadata undo. Full source snapshots and exact original requests survive lost replies, offline closure and account/outlet changes. Personal recovery and verified archives retain pending originals. All configuration belongs to each installation; general urgent push and full M37 delivery remain open, with workflows/publication held.

- M37 payment-source groundwork preserves manually observed text as an urgent Inbox source, with explicit matching to an existing counter, order or khata receipt. Matching and undo change only the source association; a reversed receipt reopens review. Original-account receipts and delayed-request closure remain recoverable. The native preview above now supplies its interface and durable originals; general urgent push remains open, with installation-owned configuration and workflows/publication held.

- M37 personal task recovery preview: original-account access from unavailable outlets, isolated recovery sign-in and shop connection, offline full private copies, and verified completed archives that retain pending originals. Each installation supplies its own configuration. Native payment review is supplied above; general urgent push remains open, with workflows/publication held.

- In progress: the default-off Inbox and Questions preview records actual human choices, manual replies and undo, with complete source/copy controls and original-request recovery. The real Auth SDK can reopen the same journal offline and save closure before reconnecting; fresh server verification still protects every network result. Payment matching, personal recovery across unavailable outlets and general urgent notifications remain in development. All installation configuration stays end-user owned and publication remains held.
- In progress: the default-off Live store preview reads actual sales, orders, attendance, stock and literal owner tasks, with five-second visible updates and manual refresh. All outlets covers every business owned by the verified phone account, retains currencies separately and opens other outlets without changing the native operator. Manager access follows actual assignments; removed access clears private details. Installation configuration remains end-user owned, and workflows/publication remain held.
- In progress: the default-off customer khata preview shows the actual scoped balance, every entry with its recorder and time, and installation-owned wallet accounts. Requests for time and entry questions create literal owner tasks without changing money. Original requests, receipts and offline closure survive reloads and lost replies; revocation blocks fresh access. Configuration remains end-user owned, with empty receiving accounts and manual copy available. Public publication and full M35 acceptance remain held.

- In progress: shared-phone attendance now has a real outlet roster, own-PIN shift controls and a separate native original-action journal. Lost replies, offline closure, later PINs and member switching preserve scope and receipts. Owner setup supports explicitly opted-in riders and passes attendance preview flags through credential-free setup QR codes. All installation configuration remains end-user owned; staff task permission enforcement and full M34 stay open, with workflows and publication held.

- In progress: paired-screen attendance now has a service-only backend transaction bound to the actual device and PIN member, with original receipts, closure, current-method checks and bounded requests. Riders and kitchen members on counters receive only explicitly enabled own-attendance access. The installer owns all configuration; the HTTP endpoint defaults off and is not deployed. Shared-device attendance UI and task permission enforcement remain open.

- In progress: the default-off staff preview adds scoped member editing, a compact on-duty board, manual attendance with its actual recorder, and private English/Bangla shift links. Original changes and taps survive lost replies and offline closure; revocation blocks fresh access. Staff secrets are generated and saved locally before issuance, with only their hashes stored by the backend. Each installation supplies its own connection and service settings. Shared order-phone attendance and task permission enforcement remain unfinished; full M34 and publication stay open.

- In progress: corner-shop customers can review actual prices, explicitly accept or decline swaps, and choose cash, installation-owned wallets or separately permitted khata. Complete original choices and offline closure survive lost replies, concurrent tabs and failed tracker reads. Cash/wallet choices remain unpaid; granted credit creates one checked Core charge. Receiving accounts start empty and are rechecked before payment. Owner controls retain exact account/customer/order identity, and saved receipts do not override later payment facts. The preview stays off and publication stays held; full M33 and the remaining milestones stay open.

- In progress: the default-off `publicOrders` preview adds recorded shop arrival/ready ranges, honest delay notices and explicit withdrawal/undo. Server observation time and the first deadline survive later updates; offline original changes and closure are retained through reconnect and account changes. Estimate metadata has separate revisions and changes no order, preparation or money record. Installation settings remain end-user configured. Customer price/swap consent, payment choices and full M33 stay open; publication remains held.

- In progress: the default-off `publicOrders` preview connects owner-approved publications to account-free customer order submission and automatic tracking. Complete original requests survive lost replies and offline closure; live owner checks, metadata paging and revocation preserve original capabilities. The tracker shows its own recorded table, and a forged display label cannot select another table. A separate public ordering build preserves the existing WhatsApp page's 60 KB offline limit. Installation settings remain end-user configured. ETA/delay, price/swap acceptance, payment choices and full M33 remain open; publication stays held.

- In progress: public-order admission validates an owner-approved shop snapshot, rate limits and honeypot, then atomically creates one real Core order, system audit and original tracking link. Secret-bound retries and closure preserve the original source through lost responses; customer text cannot confirm payment or charge khata. Unknown delivery fees remain unpriced. The endpoint stays disabled by default, with all installation settings end-user configured. The customer submission interface and full M33 remain open; publication stays held.

- In progress: opt-in owner and assigned-manager controls issue, share, inspect and revoke scoped customer links, preserving original attempts across lost replies and reloads. Account-free English/Bangla customer pages read actual order status, prices and khata entries without owner credentials or local storage. Installation connections and contact details are end-user configured; full order submission, ETA, swaps, payment and customer-task flows remain open. Publication stays held.

- In progress: owners and assigned managers can inspect and close an original customer-link issuance attempt without recovering its secret. A durable closure revokes an issued link and blocks a delayed original request before replacement; original audit identities and retry receipts are preserved. The owner interface and full M30 acceptance remain open.

- In progress: customer order and khata capabilities gain a bounded, uncached HTTP read endpoint with installation-wide and per-link server budgets. Direct reader RPCs cannot bypass those limits. Original tokens, expiry, revocation, private projections and financial records are preserved; M30 stays open and customer pages remain gated.

- Each installation configures its own backend, phone provider and other optional services. Cloud setup links to a configuration guide included in the site build; privileged credentials stay in the installation backend. Blank server templates and provider readiness checks keep unconfigured services off while local work remains available.

- In progress: preparation screens load current tickets without paging through completed history. Cancelled orders retain the design's outlined Understood control until a real acknowledgement; offline taps, lost replies and undo/re-cancel preserve their original sources and receipts. M32 remains open and its flags stay off.

- In progress: one coordinated kitchen scheduler inspects due orders and starts eligible desk notifications without a second polling delay. Idle ticks enqueue no HTTP request. Private Vault references and a fixed Cron command keep runtime configuration out of job metadata; expiring, single-use signed requests keep reusable keys out of the platform queue. Failed inspections retain their original work with bounded retries, and fresh work can proceed independently. The managed scheduler passes isolated timing and recovery checks and is disabled afterward; real provider/device acceptance and full M32 delivery remain open.

- In progress: opt-in desk notification controls connect complete kitchen warnings to Inbox and the red order-queue indicator. Enable preserves the explicit browser gesture; offline Disable and earlier-setup cleanup retain original requests through reload and lost replies. Generic service-worker notices check the actual native desk and current browser capability before opening this installation’s Inbox. Share capture stays independently gated. Scheduling, provider/device commissioning and full M32 acceptance remain open; publication stays held.

### Fixed

- In progress: preparation screens and warnings stop at fulfilment handoff while retaining original history and offline taps. Scheduled warnings consistently use the later original creation/scheduled time; premature warnings resolve without a fabricated Got it. A released wake lock clears its visible On state and keeps manual controls available.

- The private kitchen scheduler now binds the original Vault secret references explicitly, avoiding a collision with Vault's encryption-key column. An isolated live run verifies the default two-minute alarm, actual Got it, disable/resume and transactional dispatch recovery without changing order money or registering notification recipients. Cleanup leaves no job enabled; full M32 acceptance remains open.

- A Ready gesture keeps its original ticket and acknowledgement parent when its own accepted Got it reaches the cache during the save. Changed preparation content, undone acknowledgements and unrelated newer revisions still require review; original receipts and money stay unchanged.

### Security

- In progress: private per-desk subscriptions and leased alarm delivery retain original recipients, cancel unsent work on actual Got it and recover lost results. An explicit withdrawal also blocks an older registration which arrives late. Exhaustive task pages and a private account-bound cache retain verified data through interrupted reads and storage failure. A separate operation journal preserves original retries, mutes notifications offline and prevents late results from undoing Disable or replacing a newer subscription. The original phone account can register or revoke only its own capability; runtime keys and browser encryption material stay out of public audit, metadata replies and the local journal. Local SQL, HTTP, crypto and packaged-runtime checks pass; desk controls, scheduling and hosted acceptance remain unfinished, with both new functions undeployed.

- In progress: server-owned kitchen alarms create audited Inbox tasks and cancel pending notifications on a genuine Got it. Configured or disabled warnings pass through the scoped reader and offline cache. Web Push request encryption, provider restrictions and deadlines are verified locally; subscriptions, scheduled delivery, desk Inbox/queue integration and hosted acceptance remain open. The new migration/worker are not deployed and kitchen flags stay off.

- An older unconfirmed kitchen tap can no longer defeat a newer owner status undo. An undone Got it remains historical proof, while Ready requires a current acknowledgement; undoing Ready keeps its still-current Got it. Original offline taps remain available for review, with prices and payments unchanged. Reserved alarm and VAPID values are covered by the credential guard before generation. M32 alarms/push and full acceptance remain open.

- Saved kitchen taps can be checked after a fresh staff PIN without changing the original actor or resending an earlier gesture. Explicit closure is journaled before delivery, recovers lost replies and prevents a late original request from preparing the order. Full original tickets remain available to copy; prices and payments stay unchanged. M32 alarms/push and final acceptance remain open, with the screen flag off and publication held.

- An opt-in shared preparation screen caches actual tickets and journals Got it/Ready taps before delivery. A device-authenticated private realtime relay wakes scoped reads without sending service credentials, customer details or money to the screen. Original sources and PIN sessions remain bound across offline reload and retries. Alarm/push and final M32 acceptance remain open; `kitchenScreen` stays off by default and publication stays held.

- Kitchen preparation has a device-scoped backend for Got it and Ready. Original tap identities, ticket content and acknowledgement parents survive retries; changed items require review, and prices, payments and customer details stay intact. Revoked devices, PIN sessions, assignments and permissions are checked again before a write. Full M32 acceptance remains unfinished; device access stays off by default.

- Shared screens keep device credentials in an isolated native journal, outside shop backups and owner Auth. Pairing requires the owner's complete verification comparison; PIN digits stay transient. Lost replies recover the original attempt, and revoked staff or managers lose access after a fresh server check. The new interface remains off by default.

- Saved closing undo stays bound to its original count creation event during delivery and canonical replay. A reviewed replacement cannot silently become the target of the old undo; the saved action remains available for explicit review.

- Offline customer contact and terms edits retain their existing khata identity after a shop currency change. Contact-only edits write no account or ledger entry; original-unit limits preserve other currency accounts. Scoped admission, fresh access checks and immutable source guards remain enforced.

- Offline customer opening balances and credit limits keep their original khata currency during delivery, canonical sync and outlet recovery. Existing historical-account settings remain valid; contact-only edits cannot silently create an account in a different unit.

- Offline supplier invoices keep their original currency during delivery, canonical sync and outlet recovery. A changed shop currency cannot reinterpret saved prices; historical invoice undo and genuine completed receipts retain their original unit.

- Git privacy checks now reject newly introduced deployment identifiers in reachable history, branch/tag names and historical filename aliases. Exact opaque fingerprints retain only the 22 documented old nonsecret findings; credentials always fail. Missing policy and shallow history fail closed. All 35 guard tests pass, including a permitted legacy-only push and a blocked later identifier.

- Rechecked source, staged files, fetched Git history and existing site output against private Supabase values: no credentials or current deployment details found. All 35 credential-guard tests pass; commit/push/build guards and GitHub secret scanning/push protection remain enabled. Older nonsecret project identifiers remain disclosed in the audit; GitHub workflows remain stopped.

### Added

- Opt-in shared-screen settings let owners and assigned managers create pairing codes, compare and approve a screen, and revoke it. Owners can set or clear staff PINs. The separate screen setup supports QR or manual entry, staff PIN sign-in and interrupted sign-in/sign-out recovery while preserving any owner records in the browser. M30/M31 and hosted acceptance remain open.

- Saved physical cash counts gain an opt-in comparison of the original count, current records and proposed cash effect. Explicit withdrawal or replacement preserves the physical amount, count time, day, currency and complete source. A token-free local journal recovers genuine outcomes after lost replies and offline reloads; changed cash parents require another review. Copy and JSON backup remain available. Cloud sync stays off by default.

- Saved customer and khata actions gain an opt-in comparison of original details, current records and the reviewed result. Explicit withdrawal or replacement preserves the original financial parents, opening amount and balance date. A token-free journal recovers genuine outcomes after lost replies, offline reloads and account changes; conflicting khatas are never silently retargeted. Copy and JSON backup remain available. Cloud sync stays off by default.

- Saved stock actions now have an opt-in comparison of original and current quantities, units, supplier selections and physical-count history. Explicit withdrawal or replacement retains the original source and recovers genuine outcomes after lost replies, offline reloads and account changes. Review tokens stay ephemeral; cloud sync remains off by default.

- Saved stock descriptions and archive choices now merge with the latest online item while preserving its current quantity, unit and physical-count history. Original edits stay intact; physical counts and undo retain their review rules. Cloud sync remains off by default.

- Stock quantity, target and supplier buttons include their displayed values in their accessible names.

- M31 saved invoice actions gain an opt-in comparison and explicit withdrawal or same-currency replacement. The original invoice identity, prices, quantities and undo clock stay intact; a token-free local journal retains deliberate choices and recovers genuine outcomes after interruption. Full cloud acceptance remains open and sync stays off by default.

- M31 opt-in counter and khata review compares the original amount/currency with current sale, customer, balance and limit. Explicit withdrawal or replacement preserves original financial identities and undo clocks; credit above the checked limit needs separate consent. A token-free native journal recovers genuine outcomes after lost replies and offline reload, and changed values require another choice. Confirmed history remains recoverable after the original account is restored, without reviving an old decision. Full milestone and hosted acceptance remain open; cloud sync stays off by default.

- M31 pending counter/khata and order projections now retain their original queue currency during canonical downloads and outlet-access recovery. A changed profile cannot reinterpret saved amounts or advance the accepted cursor; original sources, images and backup remain available. Covered historical money, same-currency replay and historical payments/undo remain valid. Cloud sync stays off by default.

- M31 counter sales and khata payments now assert their original saved currency outside unchanged commands. Missing or conflicting source stays local, new admission and commit-time profile races cannot reinterpret money, and historical account payments/undo plus actual completed receipts remain valid. Counter rejections no longer advertise order-only review. Non-order financial review/resolution remains unfinished; cloud sync stays off by default.

- M31 queued orders now carry their original saved currency separately from the unchanged command. A profile change or commit-time race retains mismatched orders for review; historical-currency payments remain valid, and actual completed receipts still replay before new admission checks. No currency is guessed from the device's current profile.

- M31 saved order actions now have an opt-in comparison and explicit apply/withdraw controls. The token-free review journal survives offline reload and lost replies, checks the actual server outcome before retrying, and shows current currency, customer, khata and payment/refund effects. Changed values require a fresh choice; original sources and financial identities remain intact. The sync header's visible queue count and accessible label now match; financial previews decode literal method labels once. Other financial families and hosted acceptance remain open.

- M31 order conflicts now have a current-value review protocol and distinct server-authorized withdrawal or replacement receipts. Replacement retains the original financial IDs and physical time; lost replies recover the actual outcome, and canonical audit proof is required before retiring the original projection. Native two-browser checks preserve later cash, full sources and images. Other financial families remain unfinished; cloud sync stays off by default.

- Sync now retains an account-bound observation of an exact rejected action, its original queue source and accepted receipt prefix. Reviews survive offline reload without changing money, source images or commands. A genuine later receipt confirms the observation atomically; the financial review interface remains unfinished, and cloud sync stays off by default.

- M31 setup and outlet joining now show the count of shares already saved on an empty device. A real offline service-worker capture survives one phone verification and manager admission, then can be explicitly claimed before the first canonical application; original images and offline cash converge without duplicate money or another upload. Cloud and share-target flags remain default off.

- M24 shares received with a locked operator stay unassigned on the device until an explicit outlet review. Original text, images and capture identities survive recovery, reload, competing claims and audit failure; unrelated typed work can sync without acknowledging or uploading the unassigned source. Default flags and remaining acceptance gates stay unchanged.

- M30 original owners can restore a lost phone sign-in after upload and before first download, without uploading again or replacing the working shop. Durable resumption preserves original receipts, queued cash and complete images; live account checks cover native selection and activation. Default cloud flags remain off and full M30/M31 acceptance stays open.

- M31 existing outlets can review changed server scope or role through the original phone account, with resumable full downloads, fresh command coverage, complete images and a retained original shop backup. Atomic admission preserves the original upload/join and queue; lost activation resumes without applying twice. The feature remains default off and full cloud acceptance stays open.

- M31 original concurrent notes and confirmed order communications now append against the current order, with server admission ordering for supplier and nonfinancial order edits. Inbox classification and archive changes preserve each other and original image bytes. Financial, source, undo and reviewed-closing guards remain strict; full cloud acceptance stays open.
- M31 tentative replay retains actions made more than five minutes after a frozen download, without inventing server admission times or changing commands and receipts. Actual server clock and expiry checks remain enforced.

- M31 fixed downloads now retain every currently typed pending action family through shared domain replay, including complete order/refund companions, reviewed closings, manual messages, original Inbox images and frozen shop links. Original commands and receipts stay intact; remaining concurrent revision merges and full cloud acceptance stay open.
- M31 automatic sync now uploads complete original Inbox image bytes after metadata acceptance, with original-account and source guards, idempotent lost-reply recovery and verified canonical upload checks. Portable backups retain and validate image-upload audits without changing manual sorting revisions.

- M31 new devices can explicitly join an allowed outlet through one phone verification. A durable original selection, resumable snapshot/images, guarded atomic admission and automatic sync preserve existing records, original downloads and receipts. Fresh access checks and cancellation retain manual recovery and JSON backups; cloud sync remains opt-in.

- M31 opt-in sync now connects the saved local upload, original queued actions, verified downloads and header status. Durable retries, pause/resume, original-account checks and insert-only outlet event hints preserve offline work through lost replies and reloads. Full cloud acceptance and remaining conflict families stay gated.

- M31 command delivery now stays bound to the original verified phone account and connection across HTTP and native receipt acceptance. Bounded Auth/response work, ephemeral session checks and original operator/source guards retain pending actions through account switches or transaction expiry; exact retries preserve cash without duplicates. Native convergence uses the actual phone client with an explicit local test verifier. Cloud controls and remaining M30/M31 acceptance stay gated.

- M31 original owner uploads can now enter canonical reconciliation without replacing their receipt or original source. Fixed-snapshot promotion proof, schema-18 source admissions, account-pinned reads and exact native write plans preserve pending cash/stock, later offline edits and images through retries, quota failure and revocation. An original owner and joined manager converge in native browser checks. Full cloud controls and remaining M30/M31 acceptance stay gated.

- M31 joined devices can now apply canonical downloads while retaining original offline cash, credit and stock intents. Exact native transactions preserve original queues and images, separate immutable join admission from the current base, and roll back on quota, stale scope or unexplained writes. Two native browsers converge through the SQL-backed HTTP services without duplicate money, stock or outgoing echoes. Schema 17 adds an internal application journal; original-upload adoption, other pending families, realtime and full cloud controls remain gated.

- M30/M31 can now join an existing outlet on an empty device through the internal sync engine. A complete canonical snapshot, original images, accepted cursor, actual operator and distinct join fence commit atomically without an upload receipt or outbox echo. Historical member references preserve owner-authored financial records without exposing unassigned staff contact details. Schema 16 retains existing uploads and queues; pending-work reconciliation and full cloud controls remain gated.

- Sync groundwork now preserves original saved actions, attachments and recovery evidence while checking which changes are already present online. Interrupted replies, offline reloads and conflicting receipts retain the original work. Full cloud sync remains in development and unavailable by default.

- M30 image downloads now retain fully verified original bytes beside their sealed metadata. Schema 14 adds an immutable internal image cache with exact per-image retries, offline verification and native transaction guards; existing shop data, operator selection, upload receipts and queued cash remain intact. The image boundary rejects anonymous phone accounts. Canonical application and full cloud controls remain gated.

- M30 explicit outlet/member selection now attributes local actions to the chosen owner or manager, retains real assignments, guards owner settings, and supports multi-outlet backup recovery. Schema 13 adds an internal operator table while portable backups stay unchanged. Fresh authenticated metadata discovery, bounded runtime RPC transport and durable sign-out/account locks prepare the canonical sync boundary; full cloud controls remain disabled.

- Credential guards now inspect Windows UTF-16 files in both byte orders, with or without a byte-order mark, including ZIP downloads. All 23 security tests pass, including a real rejected commit of a PowerShell credential file. Existing commit, push and build guards remain enabled; GitHub Actions remain stopped.

- M30 downloads now retain their original request, immutable pages and verified records in the shop's IndexedDB. Schema 12 preserves existing images, upload receipts and queued actions; portable backups remain unchanged. Cross-page fragments, complete hashes, exact retries and integrity seals support empty devices, offline reload, concurrent tabs and storage recovery without applying records or advancing an accepted cursor. Cloud controls remain gated.

- M30 durable download captures original scoped changes and tombstones in their source transactions. Fixed PostgreSQL snapshot windows, hashed fragments, bounded gzip responses and signed cursors retain large records and exact retries. Owner/manager access is checked before body reading and again on cached pages. The runtime transport remains separate from shop writes; canonical application and sync activation stay gated.

- Credential checks now compare the dedicated server cursor-signing key from private configuration, including staged files, history and generated output. No deployment value is added to source or public build variables.

- M30 canonical download groundwork now validates PostgreSQL snapshot cursors without losing 64-bit precision or skipping a transaction that commits late. A PostgreSQL oracle and overlapping read-only hosted transactions verify the primitive. Change-feed delivery, reconciliation and cloud activation remain gated.

- M30 legacy supplier sent records now queue their original message and audit identities before correction. Hosted saves bind the complete literal assertion, recheck owner/manager outlet access and preserve physical time without inventing hand-off history, sending messages or changing stock/money. Exact retries and lost correction replies retain their original ordering. Cloud activation remains gated.

- M30 generated shop links and undo now retain their original reviewed URL, publication identity and audit in the local queue. Hosted saves preserve frozen snapshots, log the URL replaced by last-write-wins, and use original occurrence time for delayed offline undo. Queue failures leave the form ready to retry; first-use compound transactions stay atomic. Cloud activation remains gated.

- M30 profile settings now join the local queue with their original audit identities. Saves retain owner outlet assignments, preserve timestamps through backwards device clocks and leave historical money/catalogue records intact. Hosted owner-only updates keep shop contact and Auth login phones separate. Cloud activation remains gated.

- M30 reminder wording and export preparation now join the local change queue with their original audit identities. A prepared JSON backup stays downloadable if its history cannot be saved. Importing another shop after a cancelled upload preserves previous recovery data and allows a new review. Cloud activation remains gated.

- M30 upload review recovery: refreshing counts preserves every original snapshot, and an active upload keeps its exact source through reload, concurrent tabs and lost acknowledgements. A durable selection survives backwards clocks; missing or damaged evidence offers read-only recovery. Stale chunk acknowledgements retain verified progress. Cloud controls remain gated.

- M30 catalogue queue: create, edit, availability, delete and guarded sample removal retain original outlet/item/category/audit IDs and occurrence times. Full-size paste keeps one atomic local transaction and ordered resumable item commands. Hosted preparation binds the complete normalized input, and older unplanned catalogue RPC grants are closed. Cloud controls remain off; credentials and actual deployment values stay outside source and static output.

- M30 Inbox queue: original manual and worker captures now retain typed commands with their literal sources, image IDs, creation times and complete manual sorting history. Full image hashes are computed before the writer opens; bytes remain local. Queue/audit failures roll back the whole action, and missing Web Crypto retains images for review without blocking local saving. Text-only recovery checks keep their backup reader inside the active transaction. Cloud controls remain off.

- M30 manual-message queue: preparation, Open/Copy/failure, explicit Sent and undo now retain typed commands with complete original history. Sent commits its credit, order or supplier companion in the same transaction and queue entry; supplier resends reuse the original confirmation. Failed queue/audit writes roll back the whole action, while Copy remains available when preparation cannot be saved. Supplier correction keeps its new audit ID. Cloud controls remain off.

- M30 order queue: creation/editing, compound save-and-pay, all four status flows and undo, notes/contact history, payments and corrections, cancellation/refunds and warning settings now save typed intents with their original local records and audits. Compound writes use one command and one occurrence time. Correcting an old receipt cannot undo a newer payment. Legacy payments missing their optional occurrence field remain locally undoable and retained for review; no remote time is invented. Cloud controls remain off.

- M30 local command adapters: customer profiles and khata settings, stock changes and physical-count batches, suppliers, full invoices and day closing now retain executable intents alongside their original local records and audits. Closing undo keeps its own companion audit IDs. Failed queue writes roll back the complete action. Catalogue, order, hand-off and Inbox adapters, reconciliation and the complete upload interface remain unfinished; cloud setup stays gated.

- M30 upload boundary: a same-database local queue retains every later shop write, including the share worker and narrow transactions, while an immutable reviewed snapshot uploads. Counter, credit, payment and manual communication intents retain their original record IDs and durable receipts. Unsupported writes remain local for review and stop ordered delivery. Confirmed staging cancellation preserves recovery history. Sync metadata stays out of JSON backups; full upload controls, remaining adapters and canonical reconciliation are still gated.

- M30 phone sign-in (behind `cloudSetup`): device-only runtime connection settings, official phone OTP/session refresh, verified-user checks, cross-tab sign-out and a saved local record-count review. Connection values and Auth tokens are excluded from shop backups and static builds. The production phone provider, initial upload activation and outbox remain unfinished; no SMS or cloud write starts automatically.

- M30 Inbox transactions: original source text, creation times and image metadata keep their device identities. Manual classification, archive and reopen retain complete history and reject stale reviews. Unchanged choices retain the source revision and an original-actor replay receipt. Capturing metadata leaves image bytes pending private upload and never records orders, money or stock. Cloud controls remain unavailable.

- M30 manual messages: preparation, Open/Copy/failure, explicit Sent and undo retain complete attempt history. Sent commits its credit, order or supplier communication together; supplier resends reuse the original confirmation and never receive stock or change debt. Cloud controls remain unavailable.
- M30 day closing: the complete reviewed Today snapshot, cash difference and optional walk-in receipt retain device IDs and commit with their audits. Same-day undo retains the original closing, reverses only its linked surplus receipt, and preserves later sales. Original occurrence days and live undo limits remain distinct; sync controls stay unavailable.
- M30 preparation: scoped access, original-image transfers, audited catalogue edits, customer/khata saves, counter receipts, khata payments, availability changes with undo and resumable reviewed uploads are prepared. Customer and financial commands retain device record IDs, and financial records retain their occurrence times. Rows, audits and receipts commit together. Sign-in, sync and cloud interfaces remain unavailable while the full milestone is in progress.
- M30 stock commands: item saves/archive/restore, relative movements, physical counts, atomic batches of up to 1,000 items and guarded undo retain device IDs and original movement times. Relative movements can merge across newer relative changes; a newer physical count requires review. Larger batches require an authenticated outlet check before their body is read.
- M30 supplier/invoice commands: supplier saves/archive/restore, complete 200-line priced invoices and ten-minute invoice undo share the local validation and retain device IDs. Recording an invoice leaves stock, counter sales and customer debt unchanged; receiving stock remains a separate reviewed action. Larger invoices require an authenticated outlet check before reading their body.
- M30 order identities: shared lifecycle commands accept stable device record and companion-audit IDs. Credit reversals keep their original charge/refund links; new order lines cannot reuse an existing line identity. Sync controls remain unavailable.
- M30 order transactions: scoped create/edit and compound save-and-pay, statuses/undo, notes/contact history, settlements, cancellation/refund correction and warning settings share the local domain. Complete 200-line orders use authorized body admission. Original IDs, linked money, audits and replay receipts commit together; credit-payment reversals retain explicit order/sale links. Sync controls remain unavailable.
- M24 interface (behind `shareTarget`): opt-in Android share manifest, bounded offline POST receiver, local Inbox with source-image previews and manual-add fallback, reversible sorting/archive, and editable order/payment/invoice/stock forms. The standard install remains unchanged while installed Android acceptance is pending.
- M24 storage foundation (behind `shareTarget`): local shared-text and image records, reversible manual classification/archive, atomic audit history, and byte-preserving JSON image backups. Schema 10 upgrades existing databases and imports schema-7/8/9 backups. Installed Android acceptance remains open.
- M23: a shared hand-off for receipts, reminders and calls, order quotes, supplier requests, summaries, shop links and customer messages. Reviewed text and explicit send progress resume offline; opening or copying leaves confirmation to the sender.
- M23 recovery: manual Copy remains available when storage or the clipboard fails, long messages keep every part, and customer requests retain form choices and photo reminders. Forget clears the customer’s local trail; backups retain owner message history.

- M22 (behind `qrPosters`): saved-link QR posters and counter cards, market scan copy, offline local fonts, PNG download/open and native PDF printing at A5 or counter-card size.
- M20: bounded public shop links, bilingual structured order messages, audited generation and ten-minute undo; Shop link settings with item selection, preview and copy/share fallbacks. The public customer page supports lists/menu choices, optional voice and photo preview, remembered details/last request, fulfilment/time and WhatsApp/Copy/manual completion, with a separate offline worker and a complete page budget below 60 KB.
- M21: paste English/Bangla customer requests into editable order drafts, with explicit count/unit suggestions, unsaved counter pricing, clipboard/manual fallbacks and owner-confirmed creation. Complete original requests survive order saves and JSON backup/restore; payment preferences never record money.

### Fixed

- First-time offline setup now finishes when you navigate while it is preparing. Your open cash calculation stays in place, and app updates still wait for your Reload action.

- Phone sign-in: the saved challenge and displayed resend cooldown now share one timestamp, preserving the exact cooldown across reloads.

- Supabase client compatibility: pin the official SDK and require Node 22.12+. Only owner-app pages allow runtime HTTPS API connections; public shop and marketing policies retain their restricted connections. Workflow templates are updated while GitHub Actions stays disabled.

- Supabase privacy: local commit, push, lint and production checks automatically compare private deployment values from clone-local Git configuration. Plain project/organization IDs and prefix-free PIN peppers are checked without committing configuration or printing values. An unavailable private input blocks the scan.

- Preserve required audit JSON nulls when reading SQL rows, so original message attempts and deletion snapshots reconstruct without losing their before/after fields.
- Decode escaped stock-name and closing-day keys without adding an extra layer of quotes; literal Bengali, NUL and surrogate data survive the cloud codec.
- Return expected catalogue conflicts promptly as HTTP 409, with bounded server retries for changed snapshots.
- Keep deployment credentials and project-specific operational details out of the repository; local lint now checks for accidentally committed secrets.
- Check for exposed credentials before local commits, pushes and production builds, including Git commit/tag messages and filenames; audit reports redact matched values.
- M23 recovery: immediate customer-detail saves cancel their older debounce so storage failure cannot overwrite the latest Copy/manual-selection notice.

## [0.2.0] - 2026-11-16

### Shop highlights

- Record sales, orders and credit offline. Check who paid and what is still due.
- Count stock, prepare supplier orders and save a backup of your shop on this device.

### Added

- M10: business and market packs, three-question setup, phone navigation, desktop sidebar, local settings and an audited IndexedDB workspace.
- M11: catalogue editing, local item names, exact prices, categories, availability, search and reviewed bulk paste.
- M12: cash-first counter, calculator keypad, given/change, optional customer/items, manually confirmed wallet/card payments, receipts, QR and sales-log undo.
- M13: customers and khata, balances and limits, explicit over-limit choices, payments/corrections, history, and bilingual reminder/receipt handoffs.
- M14: manual orders, queue/board, customer lookup and usual orders, typed-item pricing and swaps, fulfilment/status history, warnings, payment, cancellation and refunds.
- M15: stock targets and pack-rounded needs, reviewed quick updates, night counts, movement corrections, suppliers and bilingual order drafts.
- M16: record-derived Today totals and payment splits, waiting orders, low stock, due reminders, reviewed cash closing, saved summaries and same-day undo.
- M17: six datasets in CSV, Excel and PDF with dates/columns and masked phone fields; complete twenty-table JSON backup, reviewed atomic restore and native file sharing with download fallbacks.
- M18: installable manifest and original Mise icons, install guidance, offline relaunch, explicit updates, native storage-protection requests and direct backup/restore access.

### Fixed

- Credit tanziro.com in both regional landing footers.
- Explicit app updates reload only the requesting tab after its worker takes control, preserving another tab’s open form.

## [0.1.1] - 2026-11-15

### Shop highlights

- On a phone, swipe through a day at the shop and expand any step to see how it works.

### Refinement pass

- R0: supplied Figma exports and updated design requirements, a single `@figma` asset source, required-export checks in CI, and a manual Figma refresh workflow.
- R1: one Figma picture pipeline with AVIF / WebP / PNG at 1× and 2×, all drawn product previews removed, source and payload guards, and exported icons.
- R2: calm light navigation and hero for both regions, regular 56px desktop type, one exported phone, responsive reading order, and a light mobile menu with keyboard support.
- R3: full-size alternating detail images, six evenly spaced day screens with a phone scroll-snap row, and equal-height business cards aligned to the supplied exports.
- R4: regular section type, reference backgrounds and spacing, horizontal before/after cards, compact capture/check panels, a left-aligned CTA and a simpler footer; both gradients removed.
- R5: native phone disclosures for workflow steps and extra checks, two-column basics/business cards, compact phone spacing, 44px touch targets, and regional landing pages under 20,000px at 390px.
- R6: reference-based setup/downloads with four desktop device cards, a focused five-step phone guide, native guide disclosures, manifest-backed availability and checksum copying; new 1200×630 hero share images for both regions.
- R7: reusable section capture and Figma comparison reports with informational pixel differences, automatic config discovery for app milestones, CI artifact uploads and PR evidence requirements. Mobile Lighthouse: BD 95 / Intl 98 performance; accessibility, best practices and SEO 100.

## [0.1.0] - 2026-11-15

### Shop highlights

- Choose the Bangladesh or international site for a tour of Mise and instructions for setting up your devices.

### Added

- Original Mise handover, copy and brand assets.
- M00: pnpm monorepo, strict TypeScript, static Astro site and React app placeholder, portable build, CI and GitHub Pages deployment.
- M01: shared Astro and React primitives, Lucide icons, token-mapped Tailwind theme, self-hosted Geist / Geist Mono / Hind Siliguri, and an opt-in UI gallery.
- M02: complete Bangladesh product page using the supplied copy, twelve detailed workflows, responsive product previews, accessible mobile navigation, and About / Privacy pages.
- M03: international page from shared components, remembered region switcher, non-blocking region routing with configurable country lookup, and canonical / hreflang metadata.
- M04: regional social cards and screenshots, mobile Lighthouse targets, copy fallbacks, optional analytics hook (off), sitemap / robots, and a build-time content security policy.
- M05: setup and downloads guide, runtime manifest with validated checksums and stable download links, installation instructions, artifact publishing skeleton, and self-hosting guide / agent prompt.
