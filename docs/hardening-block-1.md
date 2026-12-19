# Block 1 · Protect shop records and money

[Schedule and completion criteria](../handover/docs/10-hardening.md) · [Integrated checks](../handover/docs/06-release-process.md#testing)

The time log measures active implementation and focused local checks. It excludes unattended time waiting for the push guards. Source completion leaves product acceptance open.

## H01

**Access and privacy** · About 7 minutes of active work · [Milestone](https://github.com/tanzir71/mise/milestone/1) · [8698a80](https://github.com/tanzir71/mise/commit/8698a80)

- Sign-in verification checks the session again after the network response. Account changes invalidate earlier authority and cannot move an action to the next account. A denied command check clears the matching signed-in view. A temporary network failure keeps the local original available.
- Operator review follows the full selected identity, role and connection. Changing operator or role replaces the shop and desk views. A shared screen drops displayed access when hidden and checks again when visible.
- Expanded khata history continues to check access. A changed first page resets pagination. Losing access clears the customer details, wallet and copy fallback. A denied order link drops the previous checkout. Staff links discard cached shifts on denial while retaining their own check-in requests for inspection and closure.
- Reviewed the backup table list, device requests and operator service logging. Auth storage stays separate from shop exports. Auth requests omit referrers. The existing credential guards still cover history and generated output.
- Removed a duplicate missed-call branch that blocked TypeScript compilation.

**Local evidence** — Root TypeScript compilation passed. The five focused suites for phone sign-in, device sessions, public reads, khata and staff sessions passed 86 cases. New checks cover session removal during verification and reopening a revoked staff link.

**Still to verify** — Change roles and outlets during live work, revoke an expanded ledger in a second browser and remove a shared device. Check browser navigation, clipboard fallback and expired sessions with installation-owned settings. No hosted access or publishing was used.

## H02

**Offline data and backup recovery** · About 5 minutes of active work · [Milestone](https://github.com/tanzir71/mise/milestone/2) · [04cacae](https://github.com/tanzir71/mise/commit/04cacae)

- The restore transaction checks for an active join, sync or unresolved payment delivery. An empty-device restore checks for unassigned shares, queued work, operator selection and shop records again before writing. A cancelled transfer or a changed account at the end rolls back the entire replacement.
- Both import paths read bounded, strict UTF-8. A malformed JSON error no longer includes a fragment of the shop. Selecting another file clears the previous confirmation. Storage errors explain how to keep the original and retry.
- Private archive requests have time and size limits. The transfer checks part numbers and completion before resuming. Identity, file size, digest and the complete backup still have to match before a restore. The original Dexie upgrade path and payment evidence formats remain unchanged.

**Local evidence** — Root TypeScript compilation and 21 focused checks passed. The cases cover upgrade, quota failure, late cancellation, unsent images, outlet join and payment restore. A local PostgreSQL fixture applied the repository migrations and exercised two accounts, lost upload replies, duplicate upload, incomplete and damaged copies, complete restoration and revoked sessions.

**Still to verify** — Use real browser storage pressure, device upgrades, a large transfer with intermittent connectivity and a signed-in account change during the final write. Retain the source JSON until the restored records are checked.

## H03

**Sync and payment integrity** · About 17 minutes of active work · [Milestone and source commit](https://github.com/tanzir71/mise/milestone/3)

- After cancellation, the next reviewed upload checks the original queue before contacting the outlet. When the outlet accepts the new snapshot, the device saves its receipt and moves the cancelled rows into local history together. A failed write leaves the queue intact for retry. [Upload recovery](m30-outbox-boundary.md)
- Both sync displays check the signed-in account, connection, role, outlet and original upload or join. Missing commands, incomplete receipts and changes during a check prevent confirmation. The same verification applies when the visible queue is empty.
- Linking a restored reference requires a matching outcome checked in the same account session. A copied result, a changed local record or a different sign-in cannot authorize the link. If the reply is lost, another lookup finds the original reference. [Payment recovery](restored-payments.md)

**Local evidence** — 319 cases passed across 13 files. These include upgrading a version 34 shop with a cancelled upload, running out of space on the second archive write, retrying a lost sale or payment reply, joining an outlet, changing access and checking payment matches, withdrawals and undo. The local PostgreSQL suite exercised 5,000 original charges and a million-character note across three collections, retries and reversals. A lost reference reply left the original payment and sale counts unchanged.

**Still to verify** — Interrupt two devices during edits, change a role and reconnect after losing a payment reply. Compare outstanding work, original receipts, balances and undo history. An older queue whose cancellation cannot be established stays on the original device for review. Keep a complete backup. A private copy of an offline shop with payments remains a point-in-time transfer and cannot start a new live outlet.

## Block 1 checkpoint

H01–H03 are complete in source. About 29 minutes of active work were recorded against the 24-hour allowance. The remaining time carries forward. Block 2 keeps its planned 7 hours for H04, 5 for H05 and 8 for H06. The shared 4-hour reserve is unused.

Repository lint and type checks passed. Across the focused local runs, 426 distinct tests passed in 22 files, counting each repeated suite once. These runs used local fixtures and synthetic accounts. Integrated browser, device, accessibility and hosted acceptance checks remain scheduled after H04–H06. Product acceptance boxes and publication remain unchanged.
