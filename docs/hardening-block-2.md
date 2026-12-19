# Block 2 · Keep everyday work reliable

[Hardening schedule](../handover/docs/10-hardening.md) · [Block 1](hardening-block-1.md) · [Integrated testing](../handover/docs/06-release-process.md#testing)

These notes cover source changes and focused local checks. Times are approximate active minutes and exclude unattended waits for the push guards.

## H04

**Device and service interruptions** · About 7 minutes · [Milestone](https://github.com/tanzir71/mise/milestone/4) · [c6c182e](https://github.com/tanzir71/mise/commit/c6c182e)

- A kitchen screen checks access while saving a tap, closing it, receiving the reply and recovering a prior request. A denial in another tab prevents a late reply from reopening the board. The original tap stays available for recovery after sign-in.
- The browser checks notification permission again inside the subscription lock. It keeps the previous endpoint if permission disappears during lookup and releases an unregistered replacement if access changes. Expired endpoints no longer count as active. Inbox stays available.
- Portal imports verify the PC, assignment and recipe across batches. Repeated capture IDs, queue IDs or order numbers stop confirmation. Check the queue before entering orders by hand. A report ages from the start of the check, including time spent asleep. A clock rollback requires a new report.
- Online image reading checks the saved image and operator again before showing the quote or returning the result. Consent, the outlet budget, on-device reading and individual prescription checks remain in place. Cancelling a sent request can still consume the quoted amount.
- Reviewed the phone’s encrypted queue, paused app selection, receipt matching and restart path. A missing reply keeps the same alert for retry. Check the original apps if permission is blocked or the service reports a gap.

**Local evidence** — 255 cases passed in 21 files covering kitchen actions and recovery, browser notifications, portal imports, service reports, the phone receiver, OCR, image capture and online reading limits. Checks used fixtures, including local database transactions.

**Still to verify** — Restart a paired Android phone with pending alerts, interrupt a real merchant import, change browser notification permission and test device sleep. Verify the manual path after the online reader reaches its cap. No installed device package was updated or published.

## H05

**Commerce and operator controls** · About 11 minutes · [Milestone](https://github.com/tanzir71/mise/milestone/5) · [148a2e5](https://github.com/tanzir71/mise/commit/148a2e5)

- Booking, payout, variant and return writes retain the values that were reviewed before the database transaction starts. An edited form cannot change a pending write. Ordinary notes and stock adjustments reject the structured text reserved for these workflows.
- Reversing dispatch requires the original stock movements for each option in the correct quantity. Reopen a restocked return in Money so the order and its stock history change together. Stock history directs the operator to the original action.
- The browser console retains an interrupted request in memory when hidden or disconnected. The same agent, outlet and shift can retry it explicitly after a refresh. A changed assignment drops the pending request. Several matching receipts prompt a comparison without highlighting a first choice.
- The MCP client checks request IDs on completed and held actions, rejects interrupted or oversized responses and rechecks access. The approval endpoint checks the original action ID before execution. Customer text stays in the task data. Existing permission, spending, human review, audit and undo checks still apply.

**Local evidence** — 60 commerce cases and 71 operator cases passed across 17 files. The checks included simultaneous payout imports, lost stock history, partial delivery corrections, competing reservations, a return and its reversal, approved and altered replies, shift changes, receipt identity, spending limits, scheduled checks and audit recovery.

**Still to verify** — Exercise real courier forms and statements. Interrupt a browser approval, switch shifts and compare receipts and audit history across two devices. Closing the tab discards an in-memory retry. Check the original task and audit history before starting another request.

## H06

**Performance, accessibility and language** · About 22 minutes · [Milestone and source](https://github.com/tanzir71/mise/milestone/6)

- Catalogue and counter search still cover every matching item. The first 80 appear immediately. Enter or Space on **Show more items** moves focus to the next item, even when the button disappears. Clearing the search resets the list. The counter builds the picker only when opened.
- Stock history indexes corrections, latest counts, names and items once per update. A write still checks current inventory. Daily totals skip dates far outside the local day and use the shop timezone for the final decision. The counter and stock screens pause their clocks in the background and refresh on return.
- A preview belongs to a single image. Changing the selection clears the old link immediately. When decoding fails the user can enter details by hand and keep the original download if the browser supplied a file URL.
- The app checks which page requested a worker update. Customer ledgers and paired screens retain their own Reload buttons. A stalled activation stops listening after 15 seconds, keeping the current form available for retry.
- English starts without parsing the Bangla dictionary. The service worker still caches it. On a failed download the screen uses English for that visit and retries the saved preference on the next launch. In the local root build the entry script fell from 856 KB to 209 KB minified (200 KB to 69 KB gzipped). The offline cache still includes both languages.
- Ledger dates include the year in both languages. Long labels and balances can wrap on narrow screens. Names containing replacement characters such as `$&` appear literally in delete confirmations.

**Local evidence** — 159 cases passed in 14 files. Synthetic histories included a 10,000-item catalogue, older cash sales spanning a clock change, reversed physical counts and year boundaries in two shop timezones. The market checks covered lakh grouping, decimal input and minor-unit precision.

**Browser evidence** — Production builds passed under `/` and `/mise/`, including image budgets and the generated-file scan. Chromium passed 10 checks on the root build and 28 on the project build. They covered keyboard paging, searching beyond the first page, offline editing and language changes, a missing translation file, a worker update with two tabs, and a customer ledger question. On the project build the landing page, catalogue, counter and invoice review fit all five reference widths. Automated accessibility checks passed on the sampled views.

**Still to verify** — Time a large restored shop on low-memory phones. The first view limits elements rendered, while full catalogue records still reside in memory for search. Check screen reader announcements and keyboard order in English and Bangla, including long names and the final page of results. Verify offline reopening after browser storage eviction and update recovery on installed devices.

## Block 2 checkpoint

H04–H06 are complete in source. Block 2 used about 40 active minutes of its 24-hour allowance. Both blocks together used about 69 active minutes. No known source blocker needs the shared reserve. The estimate excludes integrated verification and any fixes it uncovers.

The focused checks for H04–H06 covered 545 distinct cases in 52 files. Repository lint and type checks passed. The test data came from local fixtures. No personal project, provider, verification number or live customer account was needed.

**Integrated testing order**

1. Interrupt a payment or order write, revoke access on the other device, then reconnect. Check saved receipts, inventory, balances and audit history before retrying.
2. Repeat portal imports, courier statements, returns and approvals. Include a terminal that sleeps mid-operation, an original image, and a customer message containing a command.
3. Check the installed Android app and unpacked extension with real permissions. Exercise push delivery and on-device reading with the installation’s chosen services. Record the manual fallback for each unavailable service.
4. Compare both hosting paths at 360, 390, 768, 1024 and 1440 px with the exported designs. Include slow connections, first use, a warm offline start and a failed upgrade.

The original M-series acceptance records remain unchanged. Device packages, hosted verification, releases, Pages and GitHub Actions remain on hold.
