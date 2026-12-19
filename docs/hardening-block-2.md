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

**Commerce and operator controls** · About 11 minutes · [Milestone and source](https://github.com/tanzir71/mise/milestone/5)

- Booking, payout, variant and return writes retain the values that were reviewed before the database transaction starts. An edited form cannot change a pending write. Ordinary notes and stock adjustments reject the structured text reserved for these workflows.
- Reversing dispatch requires the original stock movements for each option in the correct quantity. Reopen a restocked return in Money so the order and its stock history change together. Stock history directs the operator to the original action.
- The browser console retains an interrupted request in memory when hidden or disconnected. The same agent, outlet and shift can retry it explicitly after a refresh. A changed assignment drops the pending request. Several matching receipts prompt a comparison without highlighting a first choice.
- The MCP client checks request IDs on completed and held actions, rejects interrupted or oversized responses and rechecks access. The approval endpoint checks the original action ID before execution. Customer text stays in the task data. Existing permission, spending, human review, audit and undo checks still apply.

**Local evidence** — 60 commerce cases and 71 operator cases passed across 17 files. The checks included simultaneous payout imports, lost stock history, partial delivery corrections, competing reservations, a return and its reversal, approved and altered replies, shift changes, receipt identity, spending limits, scheduled checks and audit recovery.

**Still to verify** — Exercise real courier forms and statements. Interrupt a browser approval, switch shifts and compare receipts and audit history across two devices. Closing the tab discards an in-memory retry. Check the original task and audit history before starting another request.
