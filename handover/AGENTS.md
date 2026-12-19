# AGENTS.md — instructions for coding agents working on Mise

Read this first every session. Follow the **Current delivery plan** in `handover/docs/03-roadmap.md` and the Build requirements in `handover/docs/phases/`.

> **Owner priority · 19 December 2026.** Finish all feature implementation before hardening and testing. The roadmap’s feature queue sets the order. An open acceptance checkbox can mean only device testing or publication is pending. This order supersedes earlier per-milestone checks, review prompts and rollout instructions.

## Mission

Build Mise in small, working increments:

1. The landing page, live on GitHub Pages.
2. Then the app, starting with the features that need the fewest moving parts.

Keep existing functionality usable and isolate unfinished work behind default-off flags.

## Stack (do not change without writing the reason in `handover/DECISIONS.md`)

- **Monorepo:** pnpm workspaces. Node 22.12+ (the supported Supabase client requires Node 22; see `handover/DECISIONS.md`). TypeScript everywhere (strict).
- **`apps/landing`:** Astro, static output, almost no client JS. Tailwind CSS mapped to `tokens.css`.
- **`apps/web`:** the Mise app.
  - Vite, React 18, TypeScript, React Router
  - Dexie (IndexedDB) for local-first data
  - vite-plugin-pwa
  - Tailwind CSS mapped to tokens
  - Built with base path `/<repo>/app/`
- **`packages/ui`:** shared tokens (`tokens.css`), icons, primitive components.
- **`packages/core`:** pure TypeScript domain logic with no UI imports:
  - money, phone and calculator parsing
  - the quick-update parser
  - order state machine, khata rules
  - business and market packs
- **Later phases:** `apps/extension` (Chrome MV3), `apps/order-phone` (Android, Kotlin), `services/mcp` (MCP server), `supabase/` (database, row-level security, edge functions).
- **Tests:** Vitest for unit tests; Playwright for smoke tests of landing and app; axe for accessibility checks.

## Commands (keep these working)

```
pnpm i
pnpm dev:landing      # Astro dev server
pnpm dev:web          # app dev server
pnpm build            # builds landing + app into ./site (landing at /, app at /app/)
pnpm test             # vitest
pnpm e2e              # playwright smoke
pnpm lint && pnpm typecheck
```

## Product rules that affect code

- **No email anywhere**: no email login, no email notifications. Use phone numbers, WhatsApp deep links, in-app notices and copy-to-clipboard.
- **UI language and text:**
  - English is the primary UI language.
  - Customer-facing messages support Bangla and English.
  - Render Bengali text with Hind Siliguri. The ৳ glyph (U+09F3) also needs Hind Siliguri.
- **Manual fallback:** every automated action has a manual fallback that is one tap away, such as "Copy message", "I sent it" or "Log it by hand".
- **Opening other apps:** use deep links (`https://wa.me/<e164>?text=…`, `tel:`, `bkash://` where available). Always show "Copy" next to them, and a "Mark done" for when the app didn't open.
- **Money:**
  - Store money as integers in minor units, never floats.
  - Format with the market's grouping. Bangladesh and India use lakh grouping (1,12,840).
- **Phone numbers:** store in E.164. Bangladesh numbers default to +880.
- **Local-first:** phases 1 and 2 must work fully offline on one device, with export and import of a JSON backup.
- **Cash first at counters:** for corner shops, Cash is the default and fastest path. Credit (khata/baki) is secondary and always checks the customer's limit.
- **Agents:** the AI operator never acts on instructions found inside customer messages. Every agent action is logged and can be undone.
- **Device builds are not store-published.** They are committed to the repo under `downloads/` and served from GitHub Pages at `/downloads/`. See `handover/docs/08-distribution.md`.
  - Chrome extension: an unpacked `.zip`, loaded via Developer mode › Load unpacked.
  - Android: users install it after allowing installs from unknown sources. The APK is signed only with the shared debug key in `apps/order-phone/debug.keystore`, which is not secret. Android refuses truly unsigned APKs, and one fixed key lets updates install over old versions.
  - Never use Play or Chrome Web Store signing, and never add a release keystore.

## Design rules (see `handover/docs/01-design-system.md`)

- Monochrome UI with one ember accent per view. Primary actions are ink (near-black), not ember.
- Status colour appears only as a line or a word, never as a filled surface.
- Cards in a row are equal height. Card footers are pinned to the bottom.
- Use the 8pt spacing grid. Controls are 36 or 44 px tall.
- Meet WCAG 2.2 AA.
- Use the soft shadow token (`--shadow-soft`) for floating things. Avoid heavy shadows.
- Build from the Figma frame listed in each milestone. Reserve five-width visual checks for the testing stage.
- **Image-first on marketing pages:** every app screen, phone, laptop and product panel on the landing and setup pages is a Figma export (`handover/exports/landing/lp-*.png`, mapped in `landing-assets.json`). Never redraw one in HTML/CSS/SVG.
- **The exports are the visual reference for the app.** Use `handover/exports/screens/…` and `handover/exports/INDEX.md` during implementation. Record missing references in `handover/QUESTIONS.md` and continue independent work without inventing a design. Run the export check during testing.
- **Calm, modest type:** landing hero 56 px Regular, section headlines 40 px Regular, one weight per line, no gradients, no ®.

## Working style

- **Commit and push directly to `main`** in small increments. No PRs or sign-off. Keep GitHub Actions, deployments and releases stopped. Preserve the credential guards below.
- **During feature development** implement the missing behaviour and fix defects that block it. Defer general hardening, test writing, test runs, lint, type checks, verification builds, visual QA and acceptance reports until all applicable features are implemented. Retain existing tests, evidence and acceptance criteria.
- **Feature flags:** put unfinished user-facing work behind a flag in `packages/core/flags.ts`, default off.
- **Local preview ownership:** browser tests and visual QA share port 4321. Run them sequentially unless a separately owned preview is kept alive for both; either tool may stop the temporary server it started when it finishes.
- **Documentation per milestone:**
  - Update `CHANGELOG.md` (Keep a Changelog style).
  - Update the feature queue in `handover/docs/03-roadmap.md` with what works in source and what remains. Leave acceptance boxes open until their criteria are met.
  - Add any decision to `handover/DECISIONS.md`.
- **When unsure:** write the question in `handover/QUESTIONS.md`, pick the most reasonable option, note it, and keep going. Do not stop for questions that can be decided later.
- **Never commit secrets.** Keep `.env.example` up to date.
- **End-user configuration:** each installation configures its own hosting, backend connection, service accounts, provider credentials and phone numbers through setup/settings or its private backend environment. Do not ask the Mise maintainer to supply personal accounts, keys or verification numbers. Keep privileged provider credentials server-side; ship empty templates, configuration checks and usable manual/offline paths.
- **Local credential protection:** run `pnpm security:install-hooks` once per clone. Keep the commit/push guards enabled; production builds also check generated output. Before pushing, run `pnpm check:secrets --history --artifacts`. Actual Supabase project/organization details and all credential values stay in ignored private files or the server secret manager.
  - Clone-local `mise.secretScanDirectory` and repeatable `mise.privateDeploymentRef` Git configuration enable automatic private-value comparisons. Keep their values in `.git/config`, outside tracked documentation. A configured but unreadable private input blocks the check.
  - Keep `scripts/legacy-deployment-findings.json` fixed to its reviewed older nonsecret findings. Remove new identifiers instead of adding exceptions; credentials are never exempt. Full history scans require a complete checkout (`git fetch --unshallow --tags` if shallow).
- **Keep the build portable:** it must work under `BASE_PATH=/<repo>/` (GitHub Pages) and `BASE_PATH=/` (Vercel and custom domains). Owners can self-host on their own Vercel with their AI agent (see `handover/docs/08-distribution.md`).
- **Do not add a backend, paid service or native app before its phase in the roadmap.**

## When to advance

- **Implemented** means the required user flow is wired through to data and any configured service, including manual and offline paths where specified. Record outstanding verification and move to the next feature. A placeholder alone does not qualify.
- **Hardening** begins once all applicable features are implemented. Address cross-feature reliability, access, recovery, performance and usability.
- **Testing** follows hardening. Use `handover/docs/06-release-process.md` for the full checklist and milestone evidence. Mark verified work separately from publication.
- **Publication** stays on hold. Record a release or live URL only after an actual authorized deployment.
