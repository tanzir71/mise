# Mise

**Every order, chat and payment, in one calm place.**

Mise is a workspace for the everyday work of a small business: taking orders, making sales, counting stock, keeping customer credit and closing the cash box. It is built for restaurants, corner shops, food stalls and online sellers whose business happens across a counter and a handful of chats.

Start on the phone or computer you already have. The app works offline after its first load, without an account. Your shop records stay in that browser, with exports and a complete backup you can take with you.

[**Open the app**](https://tanzir71.github.io/mise/app/) · [Bangladesh](https://tanzir71.github.io/mise/bd/) · [International](https://tanzir71.github.io/mise/intl/) · [Roadmap](handover/docs/03-roadmap.md)

![Mise Today dashboard showing sales, waiting orders, payment totals and low stock](docs/screenshots/readme-today-1440.png)

## Device previews

[Choose features on this device](docs/feature-choices.md) in setup or from **More → Business and outlet**. See the [feature guide](docs/feature-status.md) for the current workflows, the difference between a private backup and live sync, and what still needs verification.

[Download the Android order phone](https://github.com/tanzir71/mise/raw/refs/heads/main/downloads/latest/mise-order-phone.apk) · [Install the Chrome extension](docs/extension-preview.md) · [Verify the checksums](downloads/manifest.json)

Use the [Android setup guide](docs/order-phone-preview.md) with a dedicated test phone. Both previews use your own backend and start with listening or imports off. The repository includes newer features than the public Pages site.

[Teach Mise Capture a website](docs/website-reader.md) by pointing to the order number, name and total, then checking three sample pages.

[Choose a market](docs/market-guide.md) to preview the local currency, see common services and check phone and address formats.

[Switch the shop interface to Bangla](docs/interface-language.md) for setup and everyday counter work. The preview leaves customer message preferences alone.

## A whole shift, together

A customer sends a list on WhatsApp. Paste it into Mise, check the items and prices, and create the order. Record a walk-in sale at the counter, or put an agreed amount on a neighbour’s khata. Count what is running low, draft the supplier request and close the day against the cash actually in the box.

The work stays connected, and the next step stays visible.

| At the shop | What Mise helps you do |
| --- | --- |
| **Counter** | Add amounts like a calculator, record cash quickly, work out change and prepare a receipt. |
| **Orders** | Review pasted requests, enter prices, keep a queue and move each order through its stages. |
| **Khata / baki** | Keep customer balances and credit limits, record collections and prepare reminders. |
| **Stock** | Track what you have and need, review updates such as “used 2 kg chicken”, and do a night count. |
| **Today & closing** | See sales, waiting orders, low stock and credit activity; count the cash box and review differences. |
| **Customer links** | Share a menu or order page. Customers send a structured WhatsApp request in English or Bangla. |
| **Your records** | Export CSV, Excel or PDF reports, and download or restore a complete JSON backup. |

<table>
  <tr><th>Cash at the counter</th><th>Price a customer’s request</th></tr>
  <tr>
    <td><img src="docs/screenshots/readme-counter-390.png" width="360" alt="Mise counter calculating a sale and showing cash, wallet and credit choices"></td>
    <td><img src="docs/screenshots/readme-price-order-390.png" width="360" alt="Mise order pricing with editable item prices and a reviewed substitution"></td>
  </tr>
</table>

*Screenshots are from the working app, using sample shop data.*

## Bangladesh first, useful elsewhere

Mise understands the routines around **khata and baki**, Bangladesh phone numbers, taka and lakh grouping. Customer messages support Bangla and English, with local fonts for Bengali text. Market packs adapt currency, time zone, payment labels and business vocabulary for other markets.

The design stays calm: monochrome surfaces, clear amounts, visible status and controls made for fingers as well as a keyboard.

## Automation with a way back

Sending a message is a hand-off you control: open the other app, copy the message, or mark it done yourself. Opening WhatsApp does not pretend a message was sent. Financial actions need an explicit confirmation, and recorded history keeps corrections traceable.

The [Operator preview](docs/operator-permissions.md) lets a shop choose when an agent must ask for permission, how much it can spend and when it must stay quiet. A person can take over any held chat or order. The optional [remote MCP server](docs/mcp-server.md) can read chats, prepare replies for a person to send, turn chats into orders, record stock changes, match receipts and prepare courier and supplier requests. Each outlet chooses which actions need approval. The [browser console](docs/agent-console.md) gives an assigned agent a click-only task list for chats, kitchen warnings and payment matching. [Connect an agent](docs/agent-setup.md) walks a shop through setup, tests two live tool calls and lets a manager opt in to missed check-in alerts.

[Built-in checks](docs/builtin-checks.md) keep working when the agent is off. Choose which of twelve problems to watch at each outlet, from an overdue pickup or missed arrival to a cash surplus. Each alert leads back to the Inbox for review.

[Online shop orders](docs/shop-dispatch.md) let staff check a buyer’s previous deliveries, request confirmation and pack accepted orders. In the opt-in preview, a repeat return can prompt a bKash advance request. Staff review each message before sharing it. After packing, [prepare a courier CSV or copy the parcel details](docs/courier-booking.md) and save the returned tracking IDs. On a paired PC, [Mise Capture](docs/courier-extension.md) can fill matching bulk forms and return a file of IDs for staff to review. Owners and managers can [review a courier report](docs/shop-tracking.md) to update parcel status, then [match a payout statement](docs/courier-payouts.md) against those bookings and copy a claim for any shortfall. [Track colours and sizes](docs/shop-variants.md) to see how many pieces remain available after confirmed orders. [Review returned goods](docs/shop-returns.md) in the same place and put saleable units back into stock.

[Plan people and prep](docs/plan.md) from the last four matching weekdays and events you choose. Review hours that need cover, ask the team, assign a person and send a checked prep list to the kitchen.

[Review team performance](docs/performance.md) from recorded actions. Managers can inspect outlet results, and each enabled staff member can open only their own.

[Review guest groups](docs/guests.md) and prepare a personal message for each guest who agreed to offers.

## Where the build stands

[Block 1](docs/hardening-block-1.md) covered access, offline recovery, sync and payment integrity. [Block 2](docs/hardening-block-2.md) covered devices, commerce, performance, accessibility and language. The [six hardening milestones](https://github.com/tanzir71/mise/milestones?state=closed) are complete in source. [Integrated testing](handover/docs/06-release-process.md#testing) comes next. Publication remains on hold.

The landing pages and the app for one device are implemented, along with public shop links and paste-to-order review. The default-off [Inbox preview](docs/urgent-inbox-ui.md) adds human task controls, observed-payment review, explicit urgent alerts and original-account recovery; real provider/device commissioning remains open. Android sharing into a local Inbox and printable QR tools are staged behind feature flags while their device checks remain open.

Accounts, sync, kitchen/staff screens, automatic capture and AI operators are on the [milestone roadmap](handover/docs/03-roadmap.md). The [changelog](CHANGELOG.md) and delivery notes record the implementation and its verification.

Behind the default-off sync flag, [Sync setup](docs/m31-sync-runtime.md) supports reviewed local uploads and [joining an existing outlet on a new device](docs/m31-join-runtime.md) through one phone verification. [Pending domain actions and complete image delivery](docs/m31-pending-intents.md) preserve original commands, bytes and receipts through fixed downloads and retries. [Concurrent intents](docs/m31-concurrent-intents.md) merge original notes, supplier edits, manual messages and independent Inbox fields across offline devices. [Existing-outlet recovery](docs/m31-scope-recovery.md) retains the original shop and pending work while reviewing changed access. Original owners can [restore a lost sign-in before the first download](docs/m30-owner-resume.md) without uploading again. [Shares received while signed out](docs/m24-local-inbox.md) stay on the device until their outlet is explicitly reviewed; unrelated typed work can sync before they are assigned. Financial/review conflicts and genuine hosted authentication checks are still open.

[A share received before setup](docs/m31-join-share.md) stays visible through joining an outlet and can be claimed offline afterwards. Its original text and images survive the join; a native two-browser check verifies delivery alongside cash without duplicate records.

Real Supabase settings and credentials stay outside the repository and public build. [Privacy checks](docs/security.md) run before commits, pushes and builds, alongside GitHub secret scanning and push protection.

The [history guard](docs/security-history.md) permits only exact reviewed older nonsecret findings. New identifiers in commits, tags, branch names or historical filenames block the push even after current files have been cleaned.

Use [Choose features on this device](docs/feature-choices.md) in setup or owner settings to opt in to previews. Each shop configures its own connection and services.

The [delivery plan](handover/docs/03-roadmap.md#current-delivery-plan) tracks product acceptance separately from implementation. GitHub workflows are disabled at the owner’s request, so `main` can be ahead of the published Pages site.

The optional [customer checkout preview](docs/order-checkout.md) adds price and swap review, cash, shop-configured wallet accounts and explicitly allowed khata. Each installation owns its configuration; receiving accounts start empty and cash remains available. The preview stays off by default, with publication held.

## Run locally

Use **Node 22.12+** and **pnpm 10**; the repository pins its pnpm version.

```sh
git clone https://github.com/tanzir71/mise.git
cd mise
pnpm install --frozen-lockfile
pnpm dev:web
```

Open the app at **http://127.0.0.1:5173/app/**. In another terminal, run `pnpm dev:landing` for the landing site at **http://127.0.0.1:4321/**.

For a combined production preview:

```sh
pnpm build
pnpm preview
```

The static build is written to `site/`. The default base path is `/`; set `BASE_PATH=/mise/` when building for this GitHub Pages repository. Configuration is documented in [.env.example](.env.example). For your own deployment, see the [self-hosting guide](docs/deploy-own-vercel.md). Each installation configures its own backend, SMS and other services using the [service setup guide](docs/configure-services.md); privileged credentials stay in its backend.

Keep deployment values in ignored environment/private files or the server's secret manager. Only blank templates belong in Git. Run `pnpm security:install-hooks` once per clone to enable local commit and push protection. Commits scan source and staged files; pushes also scan reachable history and built output. Lint and production builds run the same redacting secret guard. For a full manual audit, run `pnpm check:secrets --history --artifacts`. See the [credential handling and audit notes](docs/security.md).

## Inside the repository

```text
apps/landing    Astro landing pages and setup/downloads site
apps/web        React app, PWA and customer shop pages
packages/core   TypeScript domain rules, parsers and market packs
packages/ui     Shared design tokens, fonts, icons and primitives
handover        Product brief, designs, copy and milestone specifications
```

Before browser checks, install Chromium with `pnpm exec playwright install chromium`. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and, after building, `pnpm e2e`. The visual comparison report is generated by `pnpm qa:visual` at `qa/report.html`.

Start with the [product brief](handover/docs/00-product-brief.md), [architecture](handover/docs/04-architecture.md) and [repository instructions](AGENTS.md) when working on a milestone.

---

Built by [tanziro.com](https://tanziro.com).
