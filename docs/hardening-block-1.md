# Block 1 · Protect shop records and money

[Schedule and completion criteria](../handover/docs/10-hardening.md) · [Integrated checks](../handover/docs/06-release-process.md#testing)

The time log measures active implementation and focused local checks. It excludes unattended time waiting for the push guards. Source completion leaves product acceptance open.

## H01

**Access and privacy** · About 7 minutes of active work · [Milestone](https://github.com/tanzir71/mise/milestone/1)

- Sign-in verification checks the session again after the network response. Account changes invalidate earlier authority and cannot move an action to the next account. A denied command check clears the matching signed-in view. A temporary network failure keeps the local original available.
- Operator review follows the full selected identity, role and connection. Changing operator or role replaces the shop and desk views. A shared screen drops displayed access when hidden and checks again when visible.
- Expanded khata history continues to check access. A changed first page resets pagination. Losing access clears the customer details, wallet and copy fallback. A denied order link drops the previous checkout. Staff links discard cached shifts on denial while retaining their own check-in requests for inspection and closure.
- Reviewed the backup table list, device requests and operator service logging. Auth storage stays separate from shop exports. Auth requests omit referrers. The existing credential guards still cover history and generated output.
- Removed a duplicate missed-call branch that blocked TypeScript compilation.

**Local evidence** — Root TypeScript compilation passed. The five focused suites for phone sign-in, device sessions, public reads, khata and staff sessions passed 86 cases. New checks cover session removal during verification and reopening a revoked staff link.

**Still to verify** — Change roles and outlets during live work, revoke an expanded ledger in a second browser and remove a shared device. Check browser navigation, clipboard fallback and expired sessions with installation-owned settings. No hosted access or publishing was used.

## H02

**Offline data and backup recovery** · About 5 minutes of active work · [Milestone](https://github.com/tanzir71/mise/milestone/2) · [H01 source](https://github.com/tanzir71/mise/commit/8698a80)

- The restore transaction checks for an active join, sync or unresolved payment delivery. An empty-device restore checks for unassigned shares, queued work, operator selection and shop records again before writing. A cancelled transfer or a changed account at the end rolls back the entire replacement.
- Both import paths read bounded, strict UTF-8. A malformed JSON error no longer includes a fragment of the shop. Selecting another file clears the previous confirmation. Storage errors explain how to keep the original and retry.
- Private archive requests have time and size limits. The transfer checks part numbers and completion before resuming. Identity, file size, digest and the complete backup still have to match before a restore. The original Dexie upgrade path and payment evidence formats remain unchanged.

**Local evidence** — Root TypeScript compilation and 21 focused checks passed. The cases cover upgrade, quota failure, late cancellation, unsent images, outlet join and payment restore. A local PostgreSQL fixture applied the repository migrations and exercised two accounts, lost upload replies, duplicate upload, incomplete and damaged copies, complete restoration and revoked sessions.

**Still to verify** — Use real browser storage pressure, device upgrades, a large transfer with intermittent connectivity and a signed-in account change during the final write. Retain the source JSON until the restored records are checked.
