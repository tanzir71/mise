import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  startCustomerLinkService,
  installCustomerLinks,
} from '../fixtures/install-customer-links.mjs';
let service: Awaited<ReturnType<typeof startCustomerLinkService>>;
test.describe.configure({ timeout: 90000 });
test.beforeAll(async () => {
  service = await startCustomerLinkService({
    ownerTasks: true,
    liveStore: true,
  });
});
test.beforeEach(async () => {
  await service.reset();
});
test.afterAll(async () => {
  await service?.close();
});
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
async function open(page: Page, role: 1 | 2 = 1) {
  await page.goto('app/?flags=agentSetup');
  await installCustomerLinks(page);
  await page.evaluate(
    (v) => window.miseCustomerLinkTest.initialize(v),
    service.config(role),
  );
  await page.goto('app/operator?flags=agentSetup');
  await button(page, 'Resume agent').click();
  await expect(button(page, 'Pause agent')).toBeEnabled();
  await service.enrollTestAgent();
  await page.getByRole('link', { name: 'Connect an agent' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Agent key', exact: true }),
  ).toBeVisible();
}
async function save(page: Page) {
  await page.getByLabel('Opens', { exact: true }).fill('21:00');
  await page.getByLabel('Closes', { exact: true }).fill('02:00');
  await page.getByLabel('Alert managers', { exact: false }).check();
  await button(page, 'Save monitoring').click();
  await expect(button(page, 'Run test cycle')).toBeEnabled();
  await button(page, 'Run test cycle').click();
  await expect(page.getByText('Test in progress')).toBeVisible();
}
test('connects the assigned agent, tests the shift and shows the five steps at five widths', async ({
  page,
}, info) => {
  await open(page);
  await page
    .getByLabel('Connector address')
    .fill('https://shop.example.invalid/mcp');
  await save(page);
  await expect(button(page, 'Copy test prompt')).toBeVisible();
  await service.checkTestAgent();
  await button(page, 'Refresh status').click();
  await expect(page.getByText('Test passed')).toBeVisible();
  await expect(page.getByText('Waiting for server checks')).toBeVisible();
  await page.getByRole('button', { name: /^Scheduled check-ins/ }).click();
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo({ top: 0, behavior: 'instant' });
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
    // Expand the screenshot viewport after the 900px interaction and axe checks.
    // Fixed navigation then sits at the foot of the full-page comparison.
    const height = await page.evaluate(
      () => document.documentElement.scrollHeight,
    );
    await page.setViewportSize({ width, height });
    await info.attach('agent-setup-' + width, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });
  }
  await page.reload();
  await expect(page.getByText('Test passed')).toBeVisible();
  await page.getByText(/Agent and opening hours/).click();
  await expect(page.getByLabel('Closes', { exact: true })).toHaveValue('02:00');
});
test('protects connector commands and offers manual copy and PC handoff for Codex and browser-only setup', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await open(page);
  await button(page, 'Codex').click();
  const address = page.getByLabel('Connector address');
  await address.fill('https://shop.example.invalid/mcp?token=example');
  await expect(button(page, 'Copy both lines')).toBeDisabled();
  await address.fill('https://shop.example.invalid/mcp');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error();
        },
      },
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        document.body.dataset.shared = data.text;
      },
    });
  });
  await button(page, 'Copy both lines').click();
  const lines =
    'codex mcp add mise --url https://shop.example.invalid/mcp\ncodex mcp login mise';
  await expect(page.getByLabel('Copy manually')).toHaveValue(lines);
  await button(page, 'Send Codex setup to the PC').click();
  await expect(page.locator('body')).toHaveAttribute('data-shared', lines);
  await button(page, 'Other').click();
  await expect(page.getByText(/Add a remote Streamable HTTP/)).toBeVisible();
  await button(page, 'Browser only').click();
  await expect(button(page, 'Copy console link')).toBeEnabled();
  const path = new URL(
    'agent?flags=agentConsole',
    page.url().split('settings/')[0],
  ).href;
  await expect(page.getByText(path, { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Use the Mise connector\. Call ping/),
  ).toHaveCount(0);
  await page.getByRole('button', { name: /^Trigger link/ }).click();
  await expect(page.getByText(/Save the private trigger URL/)).toBeVisible();
});
test('reports a missed test and clears live status offline or after access is revoked', async ({
  page,
  context,
}) => {
  await open(page, 2);
  await save(page);
  await service.expireAgentTest();
  await button(page, 'Refresh status').click();
  await expect(page.getByText('Test failed')).toBeVisible();
  await expect(
    page.getByText(/Missing check-in.*Missing task list/),
  ).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/Offline\. Reconnect/)).toBeVisible();
  await expect(page.getByText('Shop operator', { exact: true })).toHaveCount(0);
  await service.liveRevoke(2);
  await context.setOffline(false);
  await expect(page.getByText('Shop operator', { exact: true })).toHaveCount(0);
  await expect(
    page.getByText(
      /Could not verify this outlet|sign-in changed|access changed/i,
    ),
  ).toBeVisible();
});
test('leaves agent setup off in a fresh installation', async ({ page }) => {
  await page.goto('app/settings/operator');
  await expect(page.getByText('Choose the agent')).toHaveCount(0);
});
