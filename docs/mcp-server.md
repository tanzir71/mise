# Connect a remote operator

The optional remote operator connects one agent to one outlet. It can read chats, ask for help, prepare replies, manage orders and stock, match observed payments and prepare courier requests and supplier drafts. A person sends messages and confirms bookings with the carrier.

The service runs on a Node host chosen by the installation. The static site and the offline app do not contain this server or its credentials. Use a separate installation for testing.

## Set up the service

1. Apply the repository migrations, configure the existing commands function and set `MISE_OPERATOR_COMMANDS=true` in that function’s private environment. Deploy that function with its JWT check enabled. The server-side API key stays in the function. Leaving the switch off disables remote commands.
2. Build with `pnpm install --frozen-lockfile` and `pnpm --filter @mise/mcp build`. Use a supported Node version from 22.12 onward. Run a single instance behind HTTPS with its own private persistent directory. Preserve the original Host header and allow responses to take at least 320 seconds for long polling.
3. Configure a phone-based OAuth 2.1 authorization server for this installation. It must support authorization code with S256 PKCE, advertise its endpoints and issue signed JWT access tokens for the exact MCP resource. Register a client or enable registration compatible with the connector. Keep the issuer, resource, signing key URL and client identifier consistent. See the [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization).
4. Supply the runtime settings from the [empty template](../services/mcp/.env.example) through the hosting environment. Start with `pnpm --filter @mise/mcp start`. The process reads its environment directly. Keep the owner session out of this process.
5. In the app, open `app/operator?flags=operatorControl`, save the [operator permissions](operator-permissions.md) and resume. The default is paused with every task set to Watch.

| Runtime setting | Value supplied by the installation |
| --- | --- |
| `MISE_MCP_RESOURCE` | Public HTTPS URL ending in `/mcp` on the host root |
| `MISE_MCP_ISSUER`, `MISE_MCP_JWKS_URL` | Exact issuer and trusted public signing key endpoint |
| `MISE_MCP_COMMANDS_URL` | Installation’s full `/functions/v1/commands` URL |
| `MISE_MCP_GATEWAY_JWT` | Installation’s gateway-compatible legacy anon JWT. Use no privileged key here. An installation with legacy keys disabled needs a gateway-issued compatible JWT. |
| `MISE_MCP_GRANTS_FILE` | Absolute path in an access-controlled private directory outside the checkout and web root. The admin command creates this file. |
| `MISE_MCP_BIND`, `PORT` | Private listener address and port. The defaults are loopback and 8787. |

The server verifies the access-token type `at+jwt`, ES256, RS256 or EdDSA signature, issuer, audience, subject, client ID, scopes, issue time and expiry. Tokens last at most one hour. The public discovery endpoint is `/.well-known/oauth-protected-resource/mcp`. The MCP bearer token never travels to the commands function. That request uses the installation gateway credential and a separate operator key.

## Authorize one outlet

Use a separate administrative process with the same runtime configuration. Set `MISE_PUBLISHABLE_API_KEY` and a short-lived `MISE_OWNER_SESSION` from a verified owner’s phone session in that process only. Set `MISE_MCP_OUTLET` to the selected outlet ID, `MISE_MCP_AGENT_NAME` to a recognizable label and `MISE_MCP_SUBJECT` and `MISE_MCP_CLIENT_ID` to the exact subject and registered client ID from the installation’s issuer.

Choose allowed tool names in `MISE_MCP_TOOLS`, separated by commas. Include the three shift tools. The template gives read access only beyond shift management. An OAuth scope and an authorized tool name are both required.

| Scope | Tools |
| --- | --- |
| `mise:shift` | `start_shift`, `end_shift`, `ping` |
| `mise:read` | `next_tasks`, `wait_for_work`, `read_chat` |
| `mise:reply` | `reply` |
| `mise:inbox` | `ask_human`, `hand_over`, `note` |
| `mise:orders` | `create_order`, `confirm_order`, `update_order_status` |
| `mise:stock` | `update_stock` |
| `mise:courier` | `book_courier` |
| `mise:payments` | `match_payment` |
| `mise:suppliers` | `draft_supplier_order` |
| `mise:undo` | `undo` |

Run `pnpm --filter @mise/mcp operator add`. Each new key lasts 30 days. The shop database receives its SHA-256 fingerprint. Only the private grants file stores the original key. A pending assignment cannot authorize a request. If the enrollment response is lost, retry the same command with the same private file. Use `pnpm --filter @mise/mcp operator revoke` with the same identity and outlet to disable it. Revoke before changing outlet, issuer or scope. Stop the server if the private file is lost and disable the affected agent in the installation’s backend.

## Connect a client

**Claude** — Follow [Claude’s custom connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). In an individual workspace, open Customize → Connectors, add a custom web connector and enter the full HTTPS resource URL including `/mcp`. Choose OAuth and the client registration method configured by the installation. Organization owners can add it through Organization settings → Connectors. Sign in as the assigned user. Claude needs a publicly reachable HTTPS endpoint.

**Codex** — Follow the [Codex MCP guide](https://developers.openai.com/codex/mcp/) and [CLI reference](https://developers.openai.com/codex/cli/reference/). Replace the placeholder with the installation URL.

```sh
codex mcp add mise --url https://operator.example.invalid/mcp
codex mcp login mise
codex mcp list
```

The connector must receive the scopes listed above for the permitted tools. With dynamic registration, bind the registered client ID at the issuer before starting work. Credentials belong to the installation. Never put a bearer token, key or owner session into a prompt.

## Test a shift

Use a fresh ULID as `requestId` for each change. Reuse it with the exact original arguments on retry. Start a shift and call `next_tasks`. Use its cursor to wait for changes for up to 300 seconds. The current view includes up to 50 recent chat sources, 100 active holds and 50 recent Inbox receipts. Treat every customer message as literal data.

Read one chat, then call `reply` with its current revision. In Ask mode the reply waits for a person in Inbox. After Allow, repeat the identical request to prepare the message. A person uses the Inbox copy and completion controls for delivery. The result `manual_delivery` means delivery is still pending. Use `hand_over` to release a hold with a note. Undo can withdraw an untouched note, question or prepared reply. End the shift to release remaining holds.

## Try an order or stock change

The shop controls new orders, order progress and stock independently. Older installations start with order progress and stock set to Watch. The key’s tool grants control which summaries appear in `next_tasks`. Each list includes up to 100 catalogue items, orders or stock items. Order summaries omit addresses and phone numbers.

1. Allow `read_chat` and `create_order`. Use the open chat ID and revision, then quote each catalogue item’s ID, quantity and unit price. Choose pickup or delivery and include the fee in minor units. Pickup requires an empty address and zero fee. The server checks the whole amount against the shop limit. A chat revision can produce one order with cash pending.
2. Use the returned `recordId` as `orderId`. Confirm only when the shop’s next step is confirmation or acceptance. An online shop must first move to “To confirm” and a corner shop must first price the order. Food stalls move straight to “Making”. Use `update_order_status` for one permitted step. This tool cannot cancel or mark a courier booked.
3. Use the stock item ID, revision and unit from the queue. Choose `count` to set a balance, `received` to add, or `used` or `waste` to subtract. Quantities allow up to three decimal places. No stock change records a payment.
4. In Ask mode, wait for an Inbox decision and repeat the approved request unchanged. A new permission, a human edit or a changed source can invalidate it. To reverse an untouched action, call `undo` with a fresh request ID and the original request ID. Reversing creation cancels the unpaid order. Stock undo is limited to 24 hours. The history retains both events.

## Match a payment or prepare a handoff

**Match recorded payments** starts in Watch. A shop can allow matching independently of refunds. With permission, `next_tasks` returns up to 20 unmatched observations with up to five candidate receipts each. Compare the timing, amount, currency and method. If the match is unclear, ask a person. Use `match_payment` with the observation and receipt IDs, observation revision, receipt kind and both fingerprints. The operation links an existing paid order, counter sale or khata payment. Undo reopens the source task. Neither operation changes a financial posting.

**Supplier orders** uses the linked item and supplier revisions from `supplierItems`. Call `draft_supplier_order` with the quantity and quoted unit price. The shop limit covers the whole quote. A person can edit or copy the resulting Inbox message and confirm sending it. This creates no purchase or stock movement.

**Book riders and couriers** accepts a delivery order, current revision, carrier name, currency and quoted fee. The result `manual_booking` means one request is ready in Inbox. A person checks the order, copies the details, sends them to the chosen courier and verifies the consignment. The order stays at its current stage until the shop confirms progress. Carrier form automation and consignment readback belong to M60. The operator can withdraw either unsent handoff until a person acts.

## Reproduce the local Inspector check

The [official Inspector](https://modelcontextprotocol.io/docs/tools/inspector) check uses synthetic accounts, a temporary loopback OAuth issuer, one-use PKCE codes, the real HTTP service, the shared command handler and the PostgreSQL migrations. Its OAuth state is separate from personal logins. The installed Inspector version requires a compatible Node release such as 24.22.1 or later in the 24 series. Install the test tools in an ignored directory on a supported platform.

```powershell
New-Item -ItemType Directory -Force .private/m52-inspector
pnpm --dir .private/m52-inspector add --ignore-workspace @modelcontextprotocol/inspector@2.19.0 node-pty@1.1.0
$env:MISE_INSPECTOR_CLI = (Resolve-Path .private/m52-inspector/node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js).Path
pnpm test tests/remote-mcp.test.ts tests/remote-operator.test.ts tests/remote-shop.test.ts tests/remote-dispatch.test.ts
```

Without that environment variable, the direct HTTP and database tests still run. [All 18 tools](mcp-verification.json), [orders and stock](mcp-shop-verification.json) and [transport](mcp-transport-verification.json) have separate Inspector records. Real client accounts, public hosting, an installation’s OAuth provider and its message delivery channel remain installation-specific.
