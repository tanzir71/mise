# Plan people and prep

Open the app with `?flags=planning` as an owner or manager, then choose **More → Plan**. The preview stays enabled on that device. Use the same flag on a paired kitchen screen to show **Daily prep**. No hosted account is needed to plan locally.

## Read the day

Pick a date. A dot marks a day with a saved event. On a phone, select a coverage row or use **Choose another hour**. On a larger screen, select a bar in the hourly forecast. Each bar shows forecast orders. The line marks how many orders the scheduled staff can cover. Select **Adjust forecast** to set the shop’s orders per person per hour. The initial setting is six. Use this day’s local events or enter your own, select the hours and estimate the percentage change. The market pack supplies suggestions. The shop supplies dates and impact.

Mise averages four previous matching weekdays in the outlet’s time zone. A scheduled order uses its scheduled time. An unscheduled order uses its creation time. Cancellations and returns are excluded. If only two weekdays have records, the other two count as zero. The screen reports how many days contain orders. Check the estimate when records are incomplete. The forecast never falls below orders already booked for that hour.

**Need** rounds forecast orders up to whole people at the selected capacity. **Have** counts distinct assignments. When the Team preview is connected, usual shifts also count at the start of each hour, including the early hours of an overnight shift. An assignment and a usual shift for the same member count once. Assignment means planned coverage, without creating an attendance record.

## Cover a gap

Choose a short hour and **Ask in staff group**. Review the draft, choose the intended recipient in the share sheet or copy it. The shop marks the handoff done manually. **Assign** records a person and hours for that day. Use a current team member when available. For a manual name, use a distinct spelling for each person. Remove a manual assignment from the hour if plans change.

## Send prep

For each item and hour, Mise uses the larger of booked and forecast quantities. It then adds the hours and rounds whole pieces up once for the day. Check suggested item quantities and adjust them with **Edit prep**. Manual amounts remain in place until the shop selects **Use forecast instead**. Publishing snapshots those quantities for the outlet. Later edits need to be published again.

- **On this device**, choose **Send to kitchen → Publish prep**. The paired kitchen screen can open **Daily prep**.
- **On another device**, choose **Download published list** and transfer the JSON privately. In Daily prep, choose the file, check the day and quantities with the manager, then select **Use this prep list**. A transferred file is a manual copy, with no automatic updates.

Lists contain the outlet and business IDs, date, time zone, publication time, items, units and quantities. The kitchen checks the outlet and day and rejects old copies. A JSON file cannot establish who authored it, so confirm the source before accepting it. Staff names and customer contacts are omitted. The screen hides prep after read access ends.

Day plans and prep copies are local to this browser and installation. They are outside the standard shop backup and cloud order queue. Keep the published file for another device. [Local verification](plan-verification.json) uses synthetic orders and a paired kitchen fixture.
