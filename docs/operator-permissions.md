# Operator permissions

An owner or assigned manager can choose what an operator may do at one outlet. The preview is off by default. This milestone adds permission checks and review. Connecting an agent and dispatching actions are separate milestones.

## Try the preview

1. Use an installation with the repository migrations applied. Configure that installation’s backend and verified phone access through Sync setup. Keep service credentials in its private server environment.
2. Open `app/operator?flags=operatorControl` relative to the installation root. This also enables activity history and Inbox decisions. On a new outlet, every task starts at Watch and the operator is paused.
3. Choose a mode for each task. Set the spending limit per action, total refund limit per order, maximum discount percentage and quiet hours. Equal times disable quiet hours. The server uses the outlet’s time zone and accepts a window across midnight.
4. Save permissions, then resume when ready. A change to saved permissions releases pending holds. A stale browser must refresh before it can overwrite someone else’s settings.
5. Open **Who’s handling** to review current work. An order or a shared chat also shows its own hold. Use **Take over** on one record or **Take over now** for all active work. **Pause agent** prevents new requests as well.

| Mode | What the server permits |
| --- | --- |
| Watch | Observation only. The server rejects commands. |
| Ask | One Inbox question with the exact text, recipient or record, revision and applicable amount. A person can choose Allow or No. They can undo the choice until the request closes. |
| Alone | A request within the same limits can proceed without a question. |

Quiet hours block all task types. New orders, order progress, stock and matching recorded payments each have a separate control. The per-action cap covers orders, payment matches, supplier drafts, courier fees, refunds and discounts. A zero cap blocks positive amounts. Order quantities and money in minor units use integers. Stock allows up to three decimal places. A chat order must match the available catalogue price. An order must already be paid for a refund. Existing discounts count toward the discount percentage. Cancelling paid orders and changing prices are outside the allowed command set.

## What happens to an approval

The server accepts proposals only from the installation’s trusted service for an active agent assigned to that outlet. Staff and customer messages are literal data. A proposal has a 15-minute lifetime. Its ID, actor, outlet, task, target revision, exact command and policy version stay together. The server prevents simultaneous holds on the same record.

A person’s change to an order or chat releases the hold when the change reaches the server. Taking over also prevents the same revision from being immediately reclaimed during the original hold. Changes made offline become visible to the server after sync. Local history stays available offline. Permission changes and approvals require a verified connection.

The service endpoint can propose work. Its response conveys no reusable execution authority. A future trusted command handler must call `private.operator_action` with consumption enabled inside the transaction that applies the exact returned command. The server locks and checks the current source, assignment, policy, limits, time and decision again. A rollback restores the reservation. Browser accounts and the service role cannot call the consumption helper directly. External delivery needs its own idempotent dispatch and compensation path.

## Verification

[Local evidence](operator-permissions-verification.json) records the tested files and builds. The isolated PostgreSQL fixture applies the real migrations with synthetic identities. Browser tests use the app with that database on both hosting paths. Screenshots at 360, 390, 768, 1024 and 1440 pixels use the mobile Manager Operator and desktop Operator exports as references. The view shows real permissions and holds. Agent connection, service metrics and routines depend on later milestones.

No hosted database, phone provider, credentials, release, workflow or Pages deployment is needed for these tests.
