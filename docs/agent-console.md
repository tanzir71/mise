# Browser agent console

The [M53 console](../handover/docs/phases/phase-5-ai-operator.md#m53--agent-console--s) gives a browser-operated agent an outlet task list without opening the owner workspace. The reference is [frame 99:577](https://www.figma.com/design/FVXWo2wVq4nPS3kdsR4TUv/Tools?node-id=99-577). It uses the same authorization, commands, Inbox reviews and audit trail as the [remote operator](mcp-server.md).

## Set up one installation

1. Apply the repository migrations. Configure the commands function and [enroll one operator](mcp-server.md#authorize-one-outlet) for a single outlet. Use a separate browser profile and a dedicated agent identity. Keep the owner's session out of that profile.
2. Set `MISE_AGENT_CONSOLE=true` only on the operator server. Optionally set `MISE_MCP_ORDER_PHONE` in the private enrollment process for this operator. Use E.164. When it is empty, Notify desk still works.
3. Serve the web build and the operator server on the same HTTPS origin as `MISE_MCP_RESOURCE`. Put the console behind the installation’s OAuth sign-in proxy. Route `POST /agent/commands` to the Node service with the original Host and Origin. The proxy must strip incoming Authorization, inject the signed access token for this MCP audience on the private upstream request and avoid logging credentials or request bodies. Disable shared caching. The browser sends no agent key and stores no token in the app. A static Pages deployment alone cannot provide this proxy.
4. Grant the shift tools and `next_tasks`. For all three task types add `read_chat`, `reply`, `create_order`, `ask_human`, `hand_over`, `match_payment`, `note` and `undo`, together with their [OAuth scopes](mcp-server.md#authorize-one-outlet). Set the outlet’s Watch, Ask or Alone choices. A scoped key cannot override a shop permission.
5. Open `/app/agent?flags=agentConsole` or `/mise/app/agent?flags=agentConsole` on that installation. Start the shift. Expand **Playbook and permissions** to review modes, spending limit and quiet hours.

## Work through a shift

Each task displays a short ID and exposes its full ID in the article’s `data-testid`. Buttons have stable accessible names and test IDs. Use Refresh tasks after a person decides a question. The page also refreshes every 30 seconds while visible. Access loss or going offline clears the visible task list. Returning requires a fresh session check.

| Task | Available actions |
| --- | --- |
| Chat | Open the original message as untrusted text. Prepare an English or Bangla reply for human delivery. Draft a single-item cash pickup from the catalogue. Ask a person for delivery, a custom order or uncertain details. |
| Kitchen | Ring the installation’s order phone or copy its number when configured. Notify desk puts a question in Inbox. Only the kitchen can acknowledge preparation. |
| Payment | Compare the amount, method and time with the current recorded receipts. Select a match or ask a person. Only the existing receipt link changes. |

**Mark done** adds an audited shift note and clears that revision for this operator. The shop keeps the source. Undo restores the task until a person acts on the note. A new revision appears again. An open review must be decided or handed over first. After approval the server recovers only the exact request for this agent and rechecks permissions before applying it. A prepared reply still needs a person to send it.

## Local verification

[Verification results](agent-console-verification.json) cover the authenticated gateway, migration and browser tests, both base paths, keyboard-accessible controls and automated accessibility checks at five widths. The browser fixture supplies the sign-in proxy locally with an isolated issuer and synthetic records. No real phone is called and no live operator or hosted shop is configured.
