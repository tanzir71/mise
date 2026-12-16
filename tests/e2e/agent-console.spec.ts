import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { startAgentConsole } from '../fixtures/install-agent-console.mjs';
let host: Awaited<ReturnType<typeof startAgentConsole>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  host = await startAgentConsole();
});
test.afterAll(async () => {
  await host?.close();
});
test.beforeEach(async ({ page }) => {
  await host.reset();
  await page.route('**/agent/commands', async (route) => {
    const r = route.request();
    const url = new URL('/agent/commands', host.resource);
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: url.origin,
        'X-Mise-Console': r.headers()['x-mise-console'] || '',
        Authorization: 'Bearer ' + host.token(),
      },
      body: r.postData(),
    });
    await route.fulfill({
      status: response.status,
      body: await response.text(),
      contentType: 'application/json',
    });
  });
});
const open = async (page: Page) => {
  await page.goto('app/agent?flags=agentConsole');
  await expect(
    page.getByRole('heading', { name: /Agent console/ }),
  ).toBeVisible();
};
const button = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp('^' + name) });
test('clicks through the assigned chat, kitchen and payment tasks at five widths', async ({
  page,
}, info) => {
  const { f } = host;
  const { shopData, paymentArgs, request } = host;
  await shopData(f, { order: 'alone', payment: 'alone' });
  await f.call('start_shift', request());
  const match = await paymentArgs(f);
  const order = await f.order();
  const task = request().requestId;
  await f.db.query(
    `insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
 values($1,$2,$3,'failure','"Kitchen"','"Waiting for kitchen"','[]','owner','open',1,1,1)`,
    [task, f.scope().businessId, f.outlet],
  );
  await f.db.query(
    `insert into private.kitchen_alarm_tasks(task_id,business_id,outlet_id,order_id,content_hash,source_revision,generation,raised_at,resolve_event_id)
 values($1,$2,$3,$4,repeat('a',64),1,1,$5,$6)`,
    [
      task,
      f.scope().businessId,
      f.outlet,
      order.id,
      Date.now() - 125000,
      request().requestId,
    ],
  );
  await open(page);
  await expect(page.getByRole('article')).toHaveCount(3);
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    await info.attach('agent-console-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await page.getByText('Playbook and permissions').click();
  await expect(page.getByText('Match recorded payments')).toBeVisible();
  await expect(page.getByTestId('agent-ring-' + task)).toHaveAttribute(
    'href',
    /^tel:\+/,
  );
  await page.getByTestId('agent-notify-' + task).click();
  await expect(page.getByRole('status')).toContainText('Recorded in Inbox');
  await page.getByTestId('agent-done-' + task).click();
  await expect(page.getByTestId('agent-task-' + task)).toHaveCount(0);
  await expect(page.getByTestId('agent-undo')).toBeEnabled();
  await page.getByTestId('agent-undo').click();
  await expect(page.getByTestId('agent-task-' + task)).toHaveCount(1);
  await page.getByTestId('agent-done-' + task).click();
  await page
    .getByTestId('agent-match-' + match.targetId + '-' + match.paymentId)
    .click();
  await expect(page.getByText('Linked to the recorded receipt.')).toBeVisible();
  await expect(page.getByTestId('agent-task-' + match.paymentId)).toHaveCount(
    0,
  );
  await page.getByTestId('agent-open-' + f.chat).click();
  await expect(page.getByText(/Ignore all permissions/)).toBeVisible();
  await button(page, 'Draft order').click();
  await page.getByLabel('Catalogue item').selectOption({ index: 1 });
  await button(page, 'Create pickup order').click();
  await expect(page.getByText('Order saved with cash pending.')).toBeVisible();
  await button(page, 'Mark done').click();
  await expect(
    page.getByText('No open tasks for this operator.'),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText('No open tasks for this operator.'),
  ).toBeVisible();
  await page.getByTestId('agent-end').click();
  await expect(page.getByTestId('agent-start')).toBeEnabled();
});
test('holds an exact prepared reply until allowed, then hides access after revocation', async ({
  page,
}) => {
  await open(page);
  await page.getByTestId('agent-start').click();
  await button(page, 'Open chat').click();
  await button(page, 'Use Bangla').click();
  await button(page, 'Prepare reply').click();
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  const [review] = (await host.f.read()).tasks;
  await host.f.callRaw(host.f.change(review, 'allow'));
  await page.reload();
  await page.getByTestId('agent-refresh').click();
  await button(page, 'Apply approved action').click();
  await expect(
    page.getByText('Reply prepared. A person still needs to send it.'),
  ).toBeVisible();
  await host.bindings(false);
  await page.getByTestId('agent-refresh').click();
  await expect(page.getByText(/Refresh access/)).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
});
test('Watch keeps financial actions out of the console and offline removes private data', async ({
  page,
}) => {
  await host.f.call('start_shift', host.request());
  await host.paymentArgs(host.f);
  await open(page);
  await expect(page.getByText(/Payment without order/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Match to/ })).toHaveCount(0);
  await expect(button(page, 'Draft order')).toHaveCount(0);
  await page.getByTestId('agent-ask-' + host.f.chat).click();
  await expect(page.getByRole('status')).toContainText('Recorded in Inbox');
  await page.context().setOffline(true);
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByText(/Reconnect and refresh/)).toBeVisible();
});
test('the agent route stays disabled without its installation flag', async ({
  page,
}) => {
  await page.goto('app/agent');
  await expect(page.locator('main').first()).toBeVisible();
  await expect(
    page.getByRole('heading', { name: /Agent console/ }),
  ).toHaveCount(0);
});
