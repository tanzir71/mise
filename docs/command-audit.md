# Shop command audit

A local shop command and its history are saved in one transaction. If the record is missing, already exists or describes a different command or outlet, the transaction fails. The shop’s previous data and the queue for other devices stay unchanged. A batch of stock movements also needs a separate event for each stock item.

Each primary event identifies the action, actor, outlet and time and records the values before and after the action. A creation or deletion can have a null side. The [registry](../packages/core/command-audit.ts) is checked against the complete `ShopCommand` type. Some commands use the action chosen by the person, such as marking a reply sent, undoing that mark or cancelling an order.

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

[Local verification](command-audit-verification.json) covers the current shop command registry. Separate server and device operations have their own audit paths. M50 remains open for the shared activity feed, visible undo eligibility and integration with the operator controls. This increment adds no provider, credential, remote deployment or new setting.
