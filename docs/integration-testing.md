# Integrated testing

[Checklist](../handover/docs/06-release-process.md#testing) · [Roadmap](../handover/docs/03-roadmap.md#current-delivery-plan) · [Hardening log](hardening-block-2.md)

## Handover check

Reviewed [922984a](https://github.com/tanzir71/mise/commit/922984a) on 19 December 2026. All 49 milestone IDs in the seven phase specifications match the [roadmap](../handover/docs/03-roadmap.md). The review located implementation entry points for 48 milestones and found no disconnected React screens in the web source. M66 remains conditional on a documented PWA limitation.

- Phase R is tagged `v0.1.1`. All 270 Figma exports were present. Both regions passed the marketing and image checks with 23 product pictures and 88 KB of eager AVIF per page.
- The local build resolved 311 internal file references across nine entry pages. The Android APK and extension ZIP matched the sizes and SHA-256 digests in the [manifest](../downloads/manifest.json) at their versioned and latest paths.
- The [feature guide](feature-status.md) covers the 20 implemented milestones awaiting acceptance. Device permissions, real provider connections and release checks still require separate verification.

The full local test run stopped before completion. It reported timeouts and unconfirmed results on large payment and inventory histories. In particular, the 1,000-line stock submission and review took about 50 and 57 seconds against a 45-second limit. The focused results below apply only to the scenarios listed. No hosted services or published downloads changed during this check.

## First pass · 19 December 2026

The first run started at [c33e2a0](https://github.com/tanzir71/mise/commit/c33e2a0). Runs use isolated browser profiles, local database fixtures and synthetic installation accounts. Results below cover the named scenarios. Publication and verification on physical devices remain separate.

| Milestone | Evidence | Remaining work |
| --- | --- | --- |
| M18 · Offline use | A failed workspace import left the screen blank on an offline reload. Regression tests evicted a cached script after a ৳27.50 sale. The recovery screen now offers Reload. Both the workspace and profile-check cases retained the sale through reconnect and a second offline start. | Verify on installed devices under real storage pressure. |
| M31 · Sync | All eight cases in `sync-cycle.spec.ts` and `sync-concurrent-intents.spec.ts` passed on both paths. Two browser profiles converged after offline edits. Conflicting money and attached images stayed in review. A lost reply, interrupted local write and account switch preserved the original commands and receipts. | Exercise the installation’s own auth and realtime service, including revocation during reconnect. |
| M41 · Payment originals | Thirteen focused cases in `native-original-copies.test.ts` covered partial responses, corrupted data, lost replies, a new empty journal and operator changes. Six server tests checked bounded progress, cancellation, a stalled request and revoked access. | Finish scale checks, all widths and a configured installation. |

### Results after changes

- Lint and type checks passed. Production builds for both paths passed their generated-file scans. All 270 design exports were present.
- All 131 focused unit and database cases passed across eight files, including the 18 outlet recovery tests on rerun. These include an upgrade with the original receipt intact, premature transaction closure, an unexpected staging write and a payment store with a misplaced record.
- In Chromium at 390 px on both `/` and `/mise/`, the approval case checked one sale, an offline reload, a saved undo and a confirmed empty queue. Both withdrawal cases passed, including restoring a pending backup without sending any financial commands and reopening an unchecked review offline.
- Six cache eviction tests passed on each hosting path. They checked both missing entry points, 360, 390, 768, 1024 and 1440 px, English and Bangla, keyboard reload, horizontal overflow and axe. Each retained the sale after a second offline load.

### Outlet access

A previously installed payment archive blocked the ordinary review entry point. A lower-level read could also return the working shop with no active review. A fresh session from the original installation now opens the supported review. Its pending review must match the original shop, account, snapshot and operator revision. Recovery reads the originals again. It rejects a missing or changed review. The test preserved the sale and payment, reopened a complete backup, and found no new queue entries. The previous regression test for altered stored bytes and a mismatched sign-in also passed.

All three outlet recovery scenarios passed in Chromium on `/mise/`. They covered two browser profiles, a lost activation response, a phone account change and a fresh review by the original account. The phone-switch test previously expected an old Apply button after sign-out. It now checks that switching accounts removes the previous consent and that the replacement account cannot resume the review. The checks on cash, images, backup, queue, access history and final delivery remain in place.

### Visual evidence

The focused `pnpm qa:visual qa/configs/m18.json qa/configs/m31-sync.json qa/configs/m41-payment-review.json` run generated 29 comparisons on `/mise/` with no horizontal overflow. The configs use related exported screens where a dedicated frame is unavailable. Pixel differences ranged from 5.19% to 19.51%. They are informational. The largest difference is the payment consent area, which shows the amount, a confirmation checkbox and the action buttons.

Local files from this run include the [comparison report](../qa/report.html), [Bangla recovery](../qa/screens/m18-recovery-LocalApp-390.png), [sync setup](../qa/screens/m31-sync-controls-phone-screen-390.png) and [payment receipt](../qa/screens/m41-payment-original-phone-sheet-390.png). Generate the browser screenshots and report locally. These files stay outside version control.

## How to repeat the checks

Use `pnpm build` with the selected `BASE_PATH`. Keep the same value when running the matching browser checks. Run one preview at a time on port 4321.

- `pnpm e2e tests/e2e/startup-recovery.spec.ts --workers=1` checks keyboard recovery, accessibility, saved balances and a second offline load.
- `pnpm e2e tests/e2e/scope-recovery.spec.ts --workers=1` checks changes of access and the original-account recovery path.
- `pnpm e2e tests/e2e/sync-cycle.spec.ts tests/e2e/sync-concurrent-intents.spec.ts --workers=1` exercises the local HTTP and SQL fixtures.
- `pnpm e2e tests/e2e/native-payment-reconciliation.spec.ts tests/e2e/native-payment-withdrawal.spec.ts --workers=1 --grep 390px` exercises the three narrow-screen payment paths. Remove the filter for all five widths.

## Failures under investigation

- The kitchen migration fixture reached 2,000 of 5,004 orders at about 96 seconds and exceeded its 120-second setup deadline. The migration assertion did not run.
- The payment backend fixture exceeded its 30-second setup allowance. The archive test reached export of all 5,000 charges and the complete note, then exceeded its 180-second deadline before proving cold restore and undo.
- Three tests for original readback exceeded deadlines during the full run. Each passed in the focused rerun. Five payment-link cases and the previous reader’s cleanup also exceeded deadlines. The full 5,000-charge controller delivery succeeded, but the separate feed test reported an unconfirmed change before reaching feed verification. Preserve the original IDs on retry. The large payment history, installation and withdrawal tests likewise returned an unconfirmed change. The withdrawal sync run requested sign-in before it could confirm retirement. The successful controller result alone does not confirm the feed.
- The first root run of the two-browser conflict and cash sync cases timed out. Four dependent cases did not run. On rerun all 14 root checks for offline startup and sync passed, including those six cases. The 17-case project run passed in one invocation.
- Eight scope recovery checks missed their five-second deadlines on the first focused run. The entire file passed on rerun with the same limits.
- The full test run started before these fixes. Its results help identify failures and cannot certify the final revision.

Keep the dataset sizes, time limits and acceptance criteria unchanged. Preserve private reports and traces outside version control.
