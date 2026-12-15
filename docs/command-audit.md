# Shop command audit

A local shop command and its history are saved in one transaction. If the record is missing, already exists or describes a different command or outlet, the transaction fails. The shop’s previous data and the queue for other devices stay unchanged. A batch of stock movements also needs a separate event for each stock item.

Each primary event identifies the action, actor, outlet and time and records the values before and after the action. A creation or deletion can have a null side. The [registry](../packages/core/command-audit.ts) is checked against the complete `ShopCommand` type. Some commands use the action chosen by the person, such as marking a reply sent, undoing that mark or cancelling an order.

## Review recent activity

The `activityLog` preview is off by default. On the shop’s own installation, open `app/?flags=activityLog` and choose **More → Operator**. The feed shows the selected outlet’s local history, newest first. An owner or manager can review it offline. Select **Show earlier activity** for another 30 rows.

To review the last hour on a connected installation, enable `app/?flags=liveStore,activityLog` and open **Live → Last hour → Review activity**. Live checks outlet access again before an undo. A remote row needs a matching local event and a current connection. If either is missing, the row stays read-only. Corrections go through the existing local commands and follow the shop’s normal sync process.

Choose **Undo** to review the proposed correction. Choose **Cancel** or press Escape to keep the original. **Confirm undo** checks the selected operator, outlet, connection, original event and current records again. A second tap, a changed record or an expired time limit cannot apply the old review. **Not undoable** means there is no valid inverse here. For a payment linked to a notification or a photographed supplier invoice, open the original in Inbox so related records stay together.

The feed names the person, Mise or the agent responsible for each entry. It shows short descriptions and omits message bodies, phone numbers and payment references. Operator permissions, limits and agent connections are separate later milestones.

## What undo changes

Undo records another action. The original stays in history. The domain rules still determine whether an action is eligible, including deadlines, later edits and payment status.

| Action | Effect checked by the audit test |
| --- | --- |
| Order status | Restores the previous status and links the change to its original event. |
| Order payment or refund | Restores the pending state or the refund due. The sale or refund event links the reversal to the original financial record. |
| Stock movement | Restores the earlier quantity through a new movement. |
| Khata payment | Restores the balance through a reversing entry. |
| Reply marked sent | Restores the local draft and its previous status. It cannot recall a message delivered in another app. |

## Coverage

The [integration test](../tests/command-audit.test.ts) runs the shop’s database handlers against an isolated IndexedDB implementation. It checks persisted events against the original queue entries. Catalogue availability undo goes through the sync replay projection and its database record decoder. The set of observed commands must match every registry key. Failure tests also cover offline batches, a damaged second event, a reused identifier and a clean retry.

[Command checks](command-audit-verification.json) cover the current shop command registry. Separate server and device operations have their own audit paths. [Activity checks](activity-verification.json) exercise the shared feed, original record checks and undo on this device. The browser fixtures use isolated local data. No hosted backend, agent or external messaging account is required for these tests.
