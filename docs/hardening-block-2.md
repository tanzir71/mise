# Block 2 · Keep everyday work reliable

[Hardening schedule](../handover/docs/10-hardening.md) · [Block 1](hardening-block-1.md) · [Integrated testing](../handover/docs/06-release-process.md#testing)

These notes cover source changes and focused local checks. Times are approximate active minutes and exclude unattended waits for the push guards.

## H04

**Device and service interruptions** · About 7 minutes · [Milestone and source](https://github.com/tanzir71/mise/milestone/4)

- A kitchen screen checks access while saving a tap, closing it, receiving the reply and recovering a prior request. A denial in another tab prevents a late reply from reopening the board. The original tap stays available for recovery after sign-in.
- The browser checks notification permission again inside the subscription lock. It keeps the previous endpoint if permission disappears during lookup and releases an unregistered replacement if access changes. Expired endpoints no longer count as active. Inbox stays available.
- Portal imports verify the PC, assignment and recipe across batches. Repeated capture IDs, queue IDs or order numbers stop confirmation. Check the queue before entering orders by hand. A report ages from the start of the check, including time spent asleep. A clock rollback requires a new report.
- Online image reading checks the saved image and operator again before showing the quote or returning the result. Consent, the outlet budget, on-device reading and individual prescription checks remain in place. Cancelling a sent request can still consume the quoted amount.
- Reviewed the phone’s encrypted queue, paused app selection, receipt matching and restart path. A missing reply keeps the same alert for retry. Check the original apps if permission is blocked or the service reports a gap.

**Local evidence** — 255 cases passed in 21 files covering kitchen actions and recovery, browser notifications, portal imports, service reports, the phone receiver, OCR, image capture and online reading limits. Checks used fixtures, including local database transactions.

**Still to verify** — Restart a paired Android phone with pending alerts, interrupt a real merchant import, change browser notification permission and test device sleep. Verify the manual path after the online reader reaches its cap. No installed device package was updated or published.
