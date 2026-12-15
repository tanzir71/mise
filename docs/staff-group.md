# Staff group reports

An owner or assigned manager can review incoming reports in **Team → Staff group**. Use [Android preview 9](order-phone-preview.md) or later with the matching receiver and web app. Each shop sets up its own connections. Listening starts off.

| An incoming message | Suggested review |
| --- | --- |
| আমি চলে এসেছি | Confirm that this staff member arrived. |
| 15 min late, traffic | Review a 15-minute delay. |
| আমার দেরি হচ্ছে | Review a delay with no estimate. |
| chicken প্রায় শেষ | Review the matching chicken item in this outlet. |
| Is the dinner roster ready? | Ignore. |

The [classifier](../packages/core/staff-group.ts) returns only the suggestion type and, when applicable, minutes or a stock item ID. It skips questions, instructions and ambiguous stock names. It accepts a stock item only when its name, local name or alias matches one active item at this outlet. It cannot change attendance, adjust stock, send a reply or save the original message.

## Configure one outlet

1. On your own backend, apply the migrations through [staff group review](../supabase/migrations/20261215203500_staff_group_review.sql) and deploy the matching `captures` function. Set `MISE_PHONE_ALERTS_ENABLED` and `MISE_STAFF_GROUP_ENABLED` to `true` in its private environment. Leaving either setting empty refuses staff reports. No credentials go in this repository.
2. Enable `staffTeam` and `staffGroup` in that installation. Open **Team → Staff group → Set up group**. Select WhatsApp or WhatsApp Business and enter the exact, unique group name. A group title is a filter. It does not prove who wrote a message.
3. In **Members**, edit each participating team member. Enter their own WhatsApp number and enable **Message in the staff group**. The receiver matches only one active, opted-in member in the outlet. It ignores ambiguous numbers and display names.
4. Approve a compatible order phone with the separate **Staff group** channel. Confirm the same app and group on the phone. Regular WhatsApp order capture alone cannot send staff reports. If you change or stop the group, check earlier reports by hand and dismiss them.

## On the dedicated order phone

1. In **Start service → Choose apps**, select **Staff group**. Choose the messaging app, then enter the exact group title used in Team. You can leave both direct-message channels off.
2. Review Android access and the ongoing notice. Check the selected group and destination, then choose **Start listening**. The receiver must confirm the same group before listening starts.
3. Test with a participating member. If no report arrives, check the group title, notification previews, assigned channel and member number. Use **Check-in** or **Stock** to enter anything missed.

Mise reads the newest incoming text in a matching Android group notification. It skips attachments, summaries, self replies and messages without a sender phone URI such as `tel:+…`. A number shown only as a display name is insufficient. Some WhatsApp versions or privacy settings omit this information. Use a unique title because two groups with the same name in the same app cannot be distinguished by title.

A possible report waits encrypted on the device until the receiver acknowledges it. Pausing stops delivery. Before switching to another group, resume the same group to send waiting reports or use **Review queued staff reports** while paused. Check them manually before choosing **Discard reports**. This removes unsent staff reports only. Customer alerts stay in the queue.

## Review or dismiss

The oldest 40 pending reports appear first. The page refreshes while visible and keeps the last 20 decisions. **Refresh reports** checks immediately. Confirming an arrival writes one group check-in at the message time. A delay becomes a note in the group history. Low stock opens a task in the Inbox to check the quantity. The stock count stays unchanged. Dismissing a report closes it without making any of those changes.

If a response is lost, **Retry same decision** sends the original decision ID. If another manager acted first, or the phone, membership, attendance or stock changed, refresh and check by hand. For a missed notification, use **Check-in** or **Stock**.

For an outgoing reminder, choose English or Bangla, edit the HandOff draft, then share or copy it. Check the destination in WhatsApp before sending. Only tap **I sent it** after posting. Copying a draft leaves it unconfirmed.

## Receiver boundary

The phone checks `staff-group-status` and submits `staff-group-message` to the shop’s authenticated capture endpoint. The app and exact title form a SHA-256 fingerprint, with one zero byte between their UTF-8 values. The delivery key hashes the zero-separated fields `staff-group`, group fingerprint, E.164 sender, message time in milliseconds and text. The same observation from two devices has the same key. It never grants attendance or inventory access.

The receiver checks the fingerprint and sender, rejects sensitive text and classifies a single statement. Only the matched member, report details, timestamps, device, prior state and deduplication key go into the review queue. The response does not reveal whether the sender matched. No original chat is saved in this queue.

## Local verification

[Android verification](staff-group-phone-verification.json) covers the upgrade, encrypted queue, consent, synthetic group notifications and Android requests through the local receiver. [Manager verification results](staff-group-review-verification.json) cover the local receiver, database roles, manager decisions, browser layouts and HandOff. The [receiver tests](../tests/staff-group-receiver.test.ts) and [browser tests](../tests/e2e/staff-group.spec.ts) use synthetic phone requests and isolated PostgreSQL. They do not use a live WhatsApp group or a hosted shop.

Run `pnpm test tests/staff-group.test.ts`. The [40 labeled messages](../tests/staff-group.test.ts) include eight arrivals, eight delays, eight stock reports and 16 messages to ignore. The tests check the full result for every message and require at least 90% precision in each suggestion category. They also cover archived stock, duplicate aliases, other outlets, hidden characters and embedded commands. These synthetic examples do not measure accuracy on live shop messages.
