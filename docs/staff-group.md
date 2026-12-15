# Staff group reports

Mise can recognize a short arrival, delay or low-stock report in the shared code. Reading a WhatsApp group and showing suggestions to managers are still in development. Shops can continue using the existing manual attendance and stock controls.

| An incoming message | Suggested review |
| --- | --- |
| আমি চলে এসেছি | Confirm that this staff member arrived. |
| 15 min late, traffic | Review a 15-minute delay. |
| আমার দেরি হচ্ছে | Review a delay with no estimate. |
| chicken প্রায় শেষ | Review the matching chicken item in this outlet. |
| Is the dinner roster ready? | Ignore. |

The [classifier](../packages/core/staff-group.ts) returns only the suggestion type and, when applicable, minutes or a stock item ID. It skips questions, instructions and ambiguous stock names. It accepts a stock item only when its name, local name or alias matches one active item at this outlet. It cannot change attendance, adjust stock, send a reply or save the original message.

The receiving workflow must verify the selected group, map the sender to the right outlet and show the manager what would change before recording anything. A group display name alone cannot identify a staff member. Outbound reminders will use HandOff so a person sends the message.

## Local verification

Run `pnpm test tests/staff-group.test.ts`. The [40 labeled messages](../tests/staff-group.test.ts) include eight arrivals, eight delays, eight stock reports and 16 messages to ignore. The tests check the full result for every message and require at least 90% precision in each suggestion category. They also cover archived stock, duplicate aliases, other outlets, hidden characters and embedded commands. These synthetic examples do not measure accuracy on live shop messages.
