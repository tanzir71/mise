# Payment comparisons after accepted history

This records the earlier comparison checkpoint. [Accepted-history working writes](payment-working-writes.md) continue it through the existing review controls and complete pending backup/restore; M41 remains open.

M41 remains in progress. The payment comparison layer now reads checked accepted payment metadata alongside the actual current shop records. Accepted references and receipt associations remain reserved, and financial undo previews can find the original compact evidence after canonical installation or complete cold restore.

Current orders, sales, credit entries, accounts, customers, refunds and ordinary audits come from one database read transaction. Complete accepted payment metadata comes from the existing strict native archive reader in that same transaction. Historical financial snapshots never replace current money. Local and accepted histories stay separate for their existing validators, and every returned object belongs to the caller.

A changed setup, invalid accepted graph, conflicting event identity or duplicate local/accepted payment identity stops the comparison. The reader does not choose a higher revision, manufacture a receipt, change a queue marker, supply authentication or authorize money. Existing connected capability, source, selection and financial confirmation checks remain in place.

This is the comparison layer of the unfinished current-context working overlay. New accepted-history writes remain fenced. Completing that overlay still requires atomic local metadata changes, complete original sealing and backup retention, pending-intent reconciliation and explicit conflict review. Historical registration, metadata-removal/scope recovery and full product acceptance also remain required before M41 can be checked off. The payment and cloud-sync previews default off.

Controlled tests cover a real initial upload and canonical reconciliation, current counter reversal, accepted duplicate references and receipt reservations, changed source graph bytes, independent caller copies, and complete counter/order/khata cold restores. They use the existing SDK bridge, production HTTP handlers and PostgreSQL migrations, with no hosted changes or provider commissioning. Exact qualification is recorded in [the verification record](payment-working-context-verification.json).

Local qualification passes 126 affected cases, both portable builds, lint/strict types and 29 selected browser cases at each hosting base, with one browser worker and no retries. The complete original corpus also verifies the restored working context in 374 seconds against its unchanged 600-second deadline. The verification record distinguishes the final three-case synthetic-fixture-label recheck from the broader run; it does not claim a new full-suite invocation.

All hosting, backend, provider and phone configuration remains end-user owned. GitHub Actions, CI uploads, Pages publication, hosted changes, provider commissioning and release tags remain held. This increment changes no page layout and claims no new design acceptance.
