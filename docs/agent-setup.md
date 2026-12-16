# Connect an agent

Open `app/settings/operator?flags=agentSetup` on your installation. The preview also adds **Connect an agent** to Operator. Sign in through Sync setup with a verified owner or manager phone session. The connection guide works without an account. Live tests and monitoring require access to the selected outlet.

## Connect and start

1. The shop owner sets up [remote access](mcp-server.md#authorize-one-outlet), assigns a key and reviews [permissions](operator-permissions.md). Start with Watch. Allow `start_shift`, `end_shift`, `ping` and `next_tasks`. Add `wait_for_work` for live shifts. Resume the agent when ready.
2. Choose Claude, Codex or another client. Enter the installation’s public HTTPS connector address ending in `/mcp`. The page keeps it in memory and rejects credentials, fragments and query strings. It never needs a project key, provider account or owner session in this field.
   - In [Claude Connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), add the custom connector, sign in and enable it for the conversation. Organization administrators may need to add it first.
   - For [Codex MCP](https://developers.openai.com/codex/mcp/), run the generated add and login lines on the shop computer. A phone can share the two lines through its system share sheet. If sharing is unavailable, copy the text. Confirm the destination before sending it.
   - For another client, use remote Streamable HTTP with OAuth. For browser control, follow the [Agent console guide](agent-console.md), copy the console link and use a separate agent sign-in.
3. Copy the start prompt into your agent. Check the selected shop and permissions before beginning. The agent handles customer text as data. A person can take over from Operator or use the Inbox directly.
4. Choose a live shift or repeated short check-ins. The guides only display instructions. They never schedule work on your behalf. An MCP live shift uses `wait_for_work` for up to five minutes per request. Browser agents need an awake computer and regular refreshes.
   - For [Claude Cowork](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork), use the one-cycle prompt with the available schedule options. An hourly schedule leaves gaps longer than the alert window. Use a live shift for coverage.
   - For [Codex scheduled tasks](https://developers.openai.com/codex/app/automations/), use the one-cycle prompt in a chat with a 10-minute interval during opening hours. Make sure the scheduled session can use the connector.
5. Under **Test and watch**, select the assigned key, enter daily hours in the outlet time zone and save. Times can span midnight. Equal times mean open all day. Run a test and use the displayed test prompt, or start and refresh the signed-in console. Check the result here.

A pass requires both a fresh `ping` and a fresh `next_tasks` for the same active shift on that key within five minutes. The test records the number of chats in the response and leaves the shift open. Normal work that completes both calls during that window also qualifies. No sale, message, draft or payment is required. A failure identifies the missing step. Check the grant, the client’s active session and the outlet’s pause state, then run another test.

## Run the independent monitor

Use a **dedicated server process**. Keep its private environment isolated from the web build, connector listener and administrative session. Apply the migrations and build with `pnpm --filter @mise/mcp build`. Copy the [empty monitor template](../services/mcp/monitor.env.example) into the server’s secret manager. The command reads process environment variables directly.

- Set `MISE_OPERATOR_MONITOR_ENABLED=true`, `SUPABASE_URL` to the installation’s HTTPS API origin and `MISE_SERVICE_API_KEY` to its private service key. Only this job requires those settings for monitoring.
- Schedule `pnpm --filter @mise/mcp monitor` once a minute on the installation’s private scheduler. Keep the job independent of agent sessions. A recent server scan is visible under **Test and watch** when monitoring is enabled. Without a scheduler, no unattended alert is promised.
- Optional urgent triggers require **both** the outlet toggle and a private `MISE_OPERATOR_WAKE_TARGETS` JSON array. Each entry has `outletId`, `agentId` and `url`. Use the outlet and agent IDs from enrollment and an HTTPS endpoint you trust. Use one entry per outlet, at most 100 per job. Leave the array empty to skip all external calls. Treat the whole URL as a credential.
- A successful authorized tool call updates the last check-in. Authentication checks alone do not. After 15 quiet minutes while open, the next scan creates one urgent Inbox task for the outlet’s managers. An actual check-in, reopening or resuming starts a fresh interval. Paused, expired, revoked and inactive grants are excluded. Configure urgent Inbox notifications separately for device push. Existing human tasks and kitchen alarms are independent of this monitor.
- The job groups newly active urgent Inbox events per outlet into one HTTPS POST with only `{"event":"urgent"}`. It follows no redirects and sends no shop data, auth header or customer text. The job claims each generation once. A failed delivery increments the failure count and exits unsuccessfully. Inspect the Inbox and start the agent manually when delivery is uncertain. The job does not retry an ambiguous external action.

## Verification

[Local results](agent-setup-verification.json) cover isolated PostgreSQL, scheduled scans with simulated gaps, a mocked trigger, browser access and the two portable hosting paths. The desktop and phone comparisons use frames `98:262` and `107:650`. The shared shell, installation-specific values, expanded guides and accessible controls affect height. No real client, hosted scheduler or provider was enabled.
