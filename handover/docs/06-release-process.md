# 06 · Delivery and release process

Follow the [current delivery plan](03-roadmap.md#current-delivery-plan). The feature pass and [both hardening blocks](10-hardening.md#schedule) are complete in source. [Integrated testing](#testing) is in progress. Keep [local results](../../docs/integration-testing.md) separate from publication.

## Feature development

- Work from the first missing user action in the [feature queue](03-roadmap.md#feature-queue). Use the phase specs, Figma exports and latest implementation notes. Keep working across phases while earlier verification is pending.
- Build the complete path through UI, storage and any integration. Include required permissions, money rules, data preservation, manual fallback and offline behaviour from the start. Fix defects that block another feature.
- Put unfinished UI behind default-off flags in `packages/core/flags.ts`. Retain opt-in previews through `?flags=a,b` or `localStorage['mise.flags']`. Keep schema changes with their Dexie upgrade functions and SQL migrations in `supabase/migrations`.
- Each installation configures its hosting, backend, providers, accounts and phone numbers. Keep privileged settings on its private backend. Do not provision the maintainer’s services for development.
- Commit and push directly to `main` without PRs or sign-off. Keep the local credential hooks and `pnpm check:secrets --history --artifacts` before push. Keep GitHub Actions and all deployments stopped.
- Update the roadmap, documentation and changelog. Record new decisions in [Decisions](../DECISIONS.md). List deferred checks beside the relevant work and move on. Preserve existing evidence. Defer writing and running tests, routine build checks and general hardening.

## Hardening

Work through [two 24-hour blocks](10-hardening.md#schedule). Record changes, actual hours and outstanding risks at hours 24 and 48. Keep any unfinished work open. Address these areas across the complete product.

- Durability and recovery across upgrades, offline edits, backups, sync conflicts, retries and interrupted payments.
- Access boundaries across roles, outlets, customer links and devices, including lost permissions, private data and agent actions.
- Device reliability, service failures, resource use, accessibility, performance, responsive layouts and consistency with the design references.

## Testing

After hardening, add missing coverage and run the integrated checks locally. Keep existing coverage and the original acceptance thresholds. Record the commit, result and evidence for each milestone. Fix failures and rerun affected checks. An unavailable installation, account or device leaves its check pending.

- [ ] Run `pnpm lint`, `pnpm typecheck` and `pnpm test`. Include upgrades from previous Dexie fixtures and database policy and isolation checks.
- [ ] Build and run `pnpm e2e` under both `BASE_PATH=/` and `BASE_PATH=/mise/`. Include fresh installs, upgrades, offline sale, order and khata entry, reload, CSV export and JSON restore.
- [ ] Exercise sync and conflict handling across devices, signed-in roles, public links, timed alerts, payment reconciliation, undo and provider failures. Use installation-owned configuration only.
- [ ] Check the handoff links, copy fallback and manual completion. Cover A5 printing and scanning, Android shares, OCR fixtures, extension recipes, courier forms, phone notifications, reboot and device upgrades.
- [ ] Run `node handover/scripts/export-figma.mjs --check` and `pnpm qa:visual`. Compare the specified frames at 360, 390, 768, 1024 and 1440 px. Check Bangla and ৳ rendering, WCAG 2.2 AA, console errors and Lighthouse targets. Resolve all critical axe violations.
- [ ] Review every applicable acceptance criterion using [the review prompt](../prompts/03-review.md). Link the local report and three key screenshots for changed screens. Keep private evidence local. Tick milestones only when the stated criteria pass, including publication where required.

## Publication on hold

Do not trigger workflows, deploy services, publish downloads, push tags or create releases. A push to `main` records source progress only. The published Pages site can remain behind.

If publication is authorized later, follow the [distribution guide](08-distribution.md) for the unpacked extension and debug-signed APK. Retain the phase version targets, release notes from the changelog and three to six screenshots. Record the actual published commit and live URL. CI and artifact uploads require GitHub Actions to be separately enabled by the owner.
