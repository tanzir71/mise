# Built-in checks

Mise can flag a problem even when the operator is paused or no agent has been connected. Open `app/operator?flags=builtinChecks` on your installation, sign in as an assigned owner or manager, and look for **Routines and triggers**. Each outlet starts with all twelve follow-up rules off.

Turn on the checks you want, set their thresholds and choose **Save checks**. Use your outlet currency for cash and khata amounts. Mise stores money as integer minor units. **Refresh checks** reads the latest saved settings and open counts. Open the Inbox to review the underlying task. A person can mark a check fixed, reopen it or undo a decision. Existing alarm, receipt and portal tasks keep their original actions.

## What each check watches

| Check | Trigger and threshold |
| --- | --- |
| Kitchen | An open kitchen alarm. Set a delay for displaying the follow-up, starting at zero. The kitchen alarm service keeps its own acknowledgement timer and delivery settings. |
| Missing portal order | A portal comparison recovered a missing draft. Choose how many minutes the review can remain open before it appears here. The extension owns portal access and scan frequency. |
| Rider | A delivery has stayed ready or booked for the configured time, initially 10 minutes. |
| Payment | An observed payment still needs a match. Choose a delay from receipt of the original task. The check never posts money. |
| Cash | A saved, unvoided count exceeds expected cash by at least the chosen amount after subtracting walk-in sales already recorded for that gap. |
| COD buyer | A new unpaid cash delivery for a buyer with at least two returns among the last three completed or returned deliveries. Adjust the return threshold from one to three. Matching uses a customer ID when available, otherwise the recorded phone. |
| Stock | Available quantity falls below the chosen percentage of a nonzero target. The task suggests how much to order in full packs. |
| Dinner coverage | Fewer staff than needed have usual shifts covering tomorrow’s dinner time. Set the headcount and the time in the outlet’s time zone. |
| Missed check-in | A current usual shift has passed its grace period without a recorded arrival. An arrival up to one hour early counts. Overnight shifts use the start day. |
| Drifting regular | At least three completed orders for the same saved customer, with no completed order for the chosen interval, initially 30 days. |
| Payday | The account has khata reminders enabled, today is the saved reminder day and the balance reaches the chosen minimum. A shorter month uses its last day. |
| Channel health | A paired extension reports a continuous portal sign-out for the chosen interval, or an existing [agent monitor](agent-setup.md) alert is open. Agent silence retains its independent 15-minute setting. |

Opening a task never places a supplier order, sends a message or changes cash, credit, stock, staff attendance or an order. The desk can check the source and act manually. Kitchen alarms, recovered drafts, unmatched receipts and agent alerts keep one original task. Disabling a follow-up leaves those services and already raised tasks intact.

## Set up scheduled checks

1. Apply the migrations on your own backend. Record changes queue a check for the affected outlet at transaction end. A sweep also handles time passing without new events.
2. Build with `pnpm --filter @mise/mcp build`. Run the checks command in its own server process. The MCP listener, operator account and AI provider are optional.
3. In a private scheduler environment use the [empty template](../services/mcp/monitor.env.example). Set `MISE_BUILTIN_CHECKS_ENABLED=true`, `SUPABASE_URL` to the installation’s HTTPS API origin and `MISE_SERVICE_API_KEY` to its private service key. Leave unrelated settings empty or off. Keep the privileged key out of the browser, connector process, repository and build output.
4. Configure your scheduler to run `pnpm --filter @mise/mcp checks` every minute. The command returns aggregate created and failed counts and exits unsuccessfully if an outlet fails. It schedules nothing by itself. A failing event check leaves the shop’s original action intact for a later sweep. Monitor the exit status and latest scan time. Without this job, time-based conditions may wait until a relevant record changes.

The engine keeps a resolved check quiet during the same condition. A new occurrence after recovery can open a new task. An unresolved task is reused when the condition recurs. The job uses outlet-scoped records and server time. A stale settings revision requires a refresh. No job or project is supplied by the Mise maintainer.

## Local evidence

[Verification](builtin-checks-verification.json) covers each rule, local PostgreSQL transactions, changes to the source record, timed checks, the server command, task resolution, permissions and responsive controls. The Operator references are desktop frame `93:2` and phone frame `106:1153`. The phone frame has no dedicated rules panel. The app stacks the same controls beneath the existing Operator settings. The test shop uses synthetic activity and thresholds.
