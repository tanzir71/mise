# Withdrawn payment originals in sync and backup

M41 remains in progress. The shared native snapshot can retain an explicitly withdrawn approval, its exact invocation and complete original bytes as separate nonfinancial history. Accepted payment metadata and independently current money keep their existing meaning. The payment and sync previews remain off.

The app still needs the SDK-bound withdrawal controls, durable pending observations, shared-queue disposition coverage and canonical retirement of optimistic effects. A receipt alone does not remove local money, clear an original marker, confirm a cursor or approve a replacement. Historical registration, metadata-removal recovery, scope recovery and full M41 acceptance remain open.

## Scope and evidence

The `native_payment_withdrawals` stream is keyed by the original command, with the immutable withdrawal review ID retained inside its literal receipt. Capture and upgrade backfill emit the exact invocation and nonfinancial result without executing money. Stream writes and the withdrawal commit share one transaction. A failed feed write rolls the closure back; removal emits a tombstone that canonical reconstruction treats as an explicit metadata failure.

Canonical reading checks the request hash, original before/after effects, exact retained copy and complete source graph. Withdrawn effects are historical attempted effects; they do not become accepted payment events, accepted financial receipts or current ledger entries. Multiple dispositions can share the same complete source copy. A withdrawn capture can exist without an accepted Payment at all.

The original-copy endpoint adds withdrawal inspection and bounded byte reads. These require the actual current reader's verified phone session, current role and selected outlet. The source keeps its originating actor, including after the origin Auth account and personal copy pool are deleted. Every current inspection runs before cached source bytes are reused. Private tables remain inaccessible directly; public SQL entry points are authenticated invokers. The existing shared read budget and byte-part checks remain.

The complete format-3 graph carries these records and their full copies alongside independently current money. Parsing and cold restore revalidate the originals. They restore historical data, with no outgoing commands, connection binding, SDK account or confirmed cursor. The structural encoding stays the same; an older reader rejects the unknown native record rather than dropping it. A restored accepted payment keeps its accepted revision and does not acquire a withdrawn posting from the original graph.

A withdrawn original command ID also remains reserved when working locally from restored history. Reusing a deterministic capture ID is rejected before a new mutation. A replacement needs an explicitly reviewed new source and identity; the retained original is preserved.

## Qualification and remaining work

The complete 5,000-charge, million-code-unit and original-image case verifies actual SDK/copy/native withdrawal, canonical reading, complete backup, fresh parsing and cold restore. Current backend and restored ledgers retain exactly 5,000 charges while the original device preserves its pending attempted collection. The source and image survive unchanged, and restore creates no send authority. The original 600-second case and 10-second cleanup limits remain; the corrected full run finishes in 305 seconds. The first attempt stopped at a new test using image metadata as encoded bytes; the validator and corpus were unchanged when that test was corrected to use the actual saved backup bytes.

The targeted unit scopes qualify 203 distinct cases, including the complete canonical recheck and working-write safeguards. The [verification record](payment-withdrawal-history-verification.json) records the exact source, initial failures, corrections, complete rechecks, both builds and selected browser results. This is not a new whole-suite qualification.

The first two root browser runs exposed a test waiting for the opening sync window rather than the completed download. The wait now matches the actual final page, original request ID/index and nonempty cursor before checking the UI. The 90-second case deadline, 5-second UI assertion, response wait timeout and all money, queue, source, offline and AA checks remain. Initial reports are retained in the verification record.

Tests use production HTTP handlers and migrations with controlled Auth/Storage boundaries over PostgreSQL roles in PGlite. PGlite serializes transactions; no independent concurrent PostgreSQL sessions, hosted acceptance or new withdrawal-interface acceptance is claimed.

Every installation configures its own backend, hosting, accounts, keys and phone numbers. These reads use the existing original-caller connection and need no new service credential or provider account. GitHub Actions, publication, hosted backend changes, provider commissioning, CI uploads and release tags remain held. No milestone is ticked by this increment.
