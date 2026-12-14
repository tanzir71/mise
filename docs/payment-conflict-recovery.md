# Native payment conflict recovery

M41 remains in progress. The native backend can now review and explicitly withdraw an original approval whose complete source has already been retained and staged. A withdrawal is a separate nonfinancial outcome. It never pretends that the original payment was accepted, sends a replacement command, or reverses local money on the strength of a response alone.

The app's review controls, canonical withdrawal reconciliation, complete withdrawal backups, historical registration and scope recovery are still required. The payment and cloud-sync previews remain off. This backend increment does not complete the user-facing conflict flow.

## Original approval and current review

The authenticated `native-payment-conflict` function accepts the exact original invocation, retained copy locator and request hash. It checks the actual live phone session, current member role and outlet before reading the body and again in the private transaction. User-editable JWT metadata supplies no role authority. Public SQL entry points are invokers; only narrowly scoped private functions can read the private forced-RLS tables. Neither anonymous nor service-role clients have execute access to these review entry points or direct table access.

Preparation binds a random one-use review token to the full current server snapshot and the original retained source. The token expires after one minute. A repeated preparation rotates it; it does not refresh an old decision silently. The response contains checked current metadata and whether the original command still compares successfully, without returning the complete private snapshot or literal customer text. There are at most 100 active review tickets per authenticated account.

Withdrawal requires explicit confirmation of that exact review. A changed snapshot, token, source, session or role prevents it. The transaction creates a durable original withdrawal receipt and deletes outstanding native write tickets under the same original-command lock used by financial writes. Late preparations and already-prepared finishes cannot record the withdrawn command. If payment acceptance wins first, review returns that actual accepted receipt and creates no withdrawal. Retrying a lost withdrawal response recovers the original immutable result.

Retained source copies remain intact. Existing financial functions, session guards, genuine payment receipts and original local journal rows retain their existing meaning. A backend response alone does not remove the local optimistic payment, change its marker, install a cursor, or make the shop Synced. Canonical and product integration must independently prove those operations before they can be enabled.

## Installation configuration and verification

Each installation supplies its own backend URL, publishable key, exact allowed origins and verified phone account. The function uses the original caller JWT and needs no additional service key, provider account or maintainer phone number. The existing private environment template contains empty values. No hosted migration, function deployment or provider setup is part of this increment.

The [verification record](payment-conflict-recovery-verification.json) records the exact qualified source and local results. Tests use production handlers and all actual migrations over PostgreSQL roles in PGlite, with an actual SDK at the controlled Auth boundary and genuine retained source-copy staging. Both commit orders and delayed finish are checked. PGlite serializes its transactions; these tests do not claim independent concurrent PostgreSQL sessions or hosted acceptance. Private-table policies, grants, bounded reviews, role/session revocation and rollback are checked locally. Hosted advisors remain outside the current deployment hold.

The 24 new conflict cases pass. The 107-case existing regression passed 106 initially; its security inventory expected four private definers, while the new boundaries bring that count to six. The check still requires the original four, separately requires the new two and checks all six for hardening. The complete 46-case backend file then passes, with every original corpus and deadline retained. Together these qualify 131 distinct cases. New conflict cases use smaller complete originals; the full 5,000-charge, million-code-unit and image withdrawal-to-canonical-to-backup path remains part of unfinished M41 acceptance.

No layout, tokens or marketing assets change. The existing browser regressions check payment review, ordinary sync, undo, accessibility, offline work and responsive layouts. They do not establish acceptance of the unfinished withdrawal interface or a new Figma frame.

Both production builds and all 29 selected browser cases per hosting path pass, with one worker, no automatic retries, no skipped cases and no flaky results. Lint, strict types and all 270 export checks also pass. The verification record retains the initial failure and complete corrected-file recheck.

GitHub Actions, Pages publication, hosted backend changes, provider commissioning, CI uploads and release tags remain held. No milestone is ticked by this backend increment.
