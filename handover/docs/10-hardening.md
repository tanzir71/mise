# 10 · Hardening plan

**Two 24-hour blocks, 48 active hours in total.** The first pass starts from [the feature handover](../../docs/feature-status.md) at [ff6b299](https://github.com/tanzir71/mise/commit/ff6b2992012caf47e8fca7c01bb7b562fc31e32d). Follow the [GitHub milestones](https://github.com/tanzir71/mise/milestones) and the [Block 1](../../docs/hardening-block-1.md) and [Block 2](../../docs/hardening-block-2.md) work logs.

The estimates sum to **32–52 hours**, with a midpoint of **42 hours**. The schedule assigns 44 hours to specific work and holds four hours for overruns across either block. A high-end pass could take another four hours beyond the budget. The largest uncertainty is reconciling interrupted payments with offline edits and changed outlet access.

Hours measure active work from the start of H01. No calendar dates or automated runs are scheduled. Estimates assume one person or agent working through the existing implementation. They exclude new features, integrated testing, fixes discovered during that testing, waiting for hardware or accounts, and publication.

## Schedule

| Block | Elapsed hours | Budget | Work | Status |
| --- | ---: | ---: | --- | --- |
| 1 | 0–6 | 6 h | [H01 · Access and privacy](#h01) | [Source complete · ~7 min](../../docs/hardening-block-1.md#h01) |
| 1 | 6–12 | 6 h | [H02 · Offline data and backup recovery](#h02) | [Source complete · ~5 min](../../docs/hardening-block-1.md#h02) |
| 1 | 12–24 | 12 h | [H03 · Sync and payment integrity](#h03) | [Source complete · ~17 min](../../docs/hardening-block-1.md#h03) |
| 2 | 24–31 | 7 h | [H04 · Device and service interruptions](#h04) | [Source complete · ~7 min](../../docs/hardening-block-2.md#h04) |
| 2 | 31–36 | 5 h | [H05 · Commerce and operator controls](#h05) | [Source complete · ~11 min](../../docs/hardening-block-2.md#h05) |
| 2 | 36–44 | 8 h | [H06 · Performance, accessibility and language](#h06) | [Source complete · ~22 min](../../docs/hardening-block-2.md#h06) |
| 2 | 44–48 | 4 h | Shared reserve for unfinished work | Unused |

Use the time windows for planning. Carry unused time forward. If Block 1 overruns, address unresolved access, data loss or payment risks first in Block 2 and adjust the later windows. Count the shared reserve only once.

- [x] **Hour 24** — Reached the [Block 1 checkpoint](../../docs/hardening-block-1.md#block-1-checkpoint) early. H01–H03 used about 29 active minutes. The work log records commits, risks and the remaining budget.
- [x] **Hour 48** — Reached the [Block 2 checkpoint](../../docs/hardening-block-2.md#block-2-checkpoint) early. H04–H06 are complete in source. Continue with [integrated testing](06-release-process.md#testing).

## Block 1 · Protect shop records and money

### H01

**[Access and privacy](https://github.com/tanzir71/mise/milestone/1)** · M30, M33–37, M50–54 · Estimated 5–8 hours

Trace owner, manager, staff, public link and paired device access through sign-in, outlet changes and revocation. Review what stays in browser storage, exports, logs and configuration.

**Completion criteria**

Access changes invalidate stale views and pending privileged work. Public links expose only their intended record. Credentials and deployment details stay out of source and shared artifacts.

**Save for integrated testing**

Switch outlets while a request is pending. Revoke a customer link and remove a shared screen. Check that the prior session cannot read or update another shop.

[Device access](../../docs/m30-device-access.md) · [Customer links](../../docs/customer-links-delivery.md) · [Installation settings](../../docs/configure-services.md)

### H02

**[Offline data and backup recovery](https://github.com/tanzir71/mise/milestone/2)** · M10–18, M24, M30–31, M41 · Estimated 5–8 hours

Follow a local sale, khata entry and shared image through storage pressure, Dexie upgrades, interrupted imports and private archive transfers.

**Completion criteria**

An interrupted upgrade or restore preserves a recoverable shop. Incomplete archives cannot replace local data. A reviewed backup retains the shop’s images and payment history without granting approval.

**Save for integrated testing**

Interrupt an upload, exhaust local storage during import and restore on an empty device. Compare the original counts, images, payment evidence and unsent items.

[First upload](../../docs/m30-upload-review.md) · [Private copies](../../docs/owner-archives.md) · [Shared items](../../docs/m24-local-inbox.md)

### H03

**[Sync and payment integrity](https://github.com/tanzir71/mise/milestone/3)** · M12–14, M30–31, M41, M50 · Estimated 8–14 hours

Follow first upload, outlet join, offline conflicts and changed access. Trace each payment from capture through matching, confirmation, retry, withdrawal and undo.

**Completion criteria**

Retries preserve the original action identity. A missing receipt keeps the outcome unresolved. Restoring or linking a reference cannot post money again. Sync reports outstanding work until the outlet confirms it.

**Save for integrated testing**

Disconnect two devices during edits, lose a payment response and reconnect after a role change. Compare receipts, balances, undo history and outstanding commands. Include an offline shop with existing payments. Its private copy is a snapshot and cannot start a new live outlet.

[Sync](../../docs/m31-sync-runtime.md) · [Access recovery](../../docs/m31-scope-recovery.md) · [Restored payments](../../docs/restored-payments.md)

## Block 2 · Keep everyday work reliable

### H04

**[Device and service interruptions](https://github.com/tanzir71/mise/milestone/4)** · M22–24, M32, M37, M40, M42–47, M64 · Estimated 5–8 hours

Follow kitchen acknowledgements, push notifications, shared images, portal capture, OCR and Android alerts through lost connectivity, denied permissions and restarts.

**Completion criteria**

Interrupted work remains recoverable without duplicate tickets or orders. Stale reports are visible. Each failed integration offers a manual path. Prescription review and online reading limits remain in force.

**Save for integrated testing**

Restart the phone, deny push permission, interrupt a portal import and exhaust the online reader budget. Check the visible status, retry outcome and manual path for each.

[Kitchen alarms](../../docs/m32-kitchen-alarms.md) · [Order phone](../../docs/order-phone-delivery.md) · [Portal checks](../../docs/portal-checks.md) · [Vision](../../docs/vision-read.md)

### H05

**[Commerce and operator controls](https://github.com/tanzir71/mise/milestone/5)** · M50–55, M60–64 · Estimated 4–6 hours

Trace buyer confirmation, variant reservations, courier IDs, payouts and returns. Follow operator actions through the app, MCP and built-in checks, including approval, limits, audit and undo.

**Completion criteria**

Duplicate imports and retries do not repeat stock or payout changes. Ambiguous matches stay in review. Operator actions respect permissions, preserve an audit record and support undo. Customer text cannot authorize an action.

**Save for integrated testing**

Import a statement twice, reverse a return and interrupt an operator approval. Compare inventory, payment and audit history. Include a customer message that looks like a command.

[Dispatch](../../docs/shop-dispatch.md) · [Payouts](../../docs/courier-payouts.md) · [Operator setup](../../docs/agent-setup.md) · [Audit log](../../docs/command-audit.md)

### H06

**[Performance, accessibility and language](https://github.com/tanzir71/mise/milestone/6)** · M00–05, M10–24, M32–37, M60–65 · Estimated 5–8 hours

Review large catalogues, long histories, image handling, background work, offline loading and both hosting paths. Address keyboard focus, responsive layouts, Bangla text and market formats across public and shop screens.

**Completion criteria**

Known performance and accessibility blockers have fixes. Core controls have keyboard and small-screen paths. Amounts, dates, names and recovery messages retain meaning in both languages. Record the remaining checks for integrated testing.

**Save for integrated testing**

Exercise large shops under both base paths. Compare keyboard navigation, screen reader labels, offline recovery, Bangla text and currency at the five reference widths.

[Design system](01-design-system.md) · [Markets](../../docs/market-guide.md) · [Bangla](../../docs/interface-language.md) · [Testing checklist](06-release-process.md#testing)

## How to record completion

For each milestone, replace **Open** in the schedule with the actual hours and a link to the changes or review notes. Record the risks addressed, any remaining risks and checks deferred to testing. Close the matching GitHub milestone when its source work is complete. Leave the original M-series acceptance boxes unchanged until their criteria pass.

Start integrated testing after the hardening work is complete. Time alone never closes a milestone. Keep end-user configuration private, the local commit and push guards enabled, and GitHub Actions, deployments and releases stopped.
