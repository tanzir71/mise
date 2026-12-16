# Performance

Open **Team → Performance** with `?flags=cloudSetup,staffTeam,performance`. This preview needs the installation’s own connected Team service. An owner or manager sees the current outlet’s report. A staff member can see their own activity from **My shift** when their manager enables **See their own performance**.

## Install and share

Apply the [performance migration](../supabase/migrations/20261216041000_recorded_performance.sql) after the existing Team migrations. Deploy matching versions of the public staff link and paired staff device handlers to the private backend. Keep provider credentials there. The repository includes no connection to a particular installation.

1. Edit the staff member in Team. Choose the appropriate attendance method and enable **See their own performance**.
2. With the performance preview open, copy the member’s current private link again. Send it privately. On a shared screen, enable the performance preview alongside the staff device flags and sign in with the member’s current PIN.
3. Open **My performance**. Staff links and devices use the member and outlet resolved during a fresh access check. The member cannot supply someone else’s ID. A denied preference, revoked link or ended PIN session blocks new reads.

An open personal report refreshes every 15 seconds and closes when the page is hidden or goes offline. The browser keeps results out of the attendance journal. An owner can export a JSON summary for the selected period. Treat the download as a private staff record.

## What the figures mean

Time periods are today, the last seven days and the last 28 days, including today in the outlet’s time zone. Only actions that have reached the installation’s database appear. One tap can cause several order transitions. Mise uses the actual kitchen receipt once and excludes its generated steps. Undone status changes are omitted.

| Measure | How it is calculated |
| --- | --- |
| Kitchen saw orders | Average time from entry into the preceding order stage to the recorded kitchen acknowledgement. A direct kitchen-seen or making tap also counts. |
| Ready on time | Share of timed pickup or dine-in orders marked ready by their scheduled time. Orders without a recorded deadline cannot supply this measure. |
| Order confirmations | Count of confirmations and average time from order creation to confirmed or accepted. |
| Delivery time | Average elapsed time from leaving the shop to the completion tap for an in-house delivery. Third-party courier parcels and marketplace riders are excluded. |
| On-time check-ins | First recorded arrival by the usual shift start. Overnight shifts carry into the next morning. Break returns do not create extra shifts. Earlier profiles are unavailable, so changing a profile starts a new attendance comparison. |

Each person’s panel shows the actions they recorded. Time averages and rates require 20 applicable actions or three shifts. A dash means the sample is too small. Missing data never becomes a zero score. The report marks an outlet hour as busy when at least three orders arrived and the hour reached twice the average of the outlet’s active hours in the last 28 days. Rush hours remain in the calculation.

A shared kitchen can reflect collective work. Use the context to discuss workload with the team. Performance records do not measure work done outside Mise.

[Local verification](performance-verification.json) uses a temporary database and synthetic accounts. It does not configure a live installation.
