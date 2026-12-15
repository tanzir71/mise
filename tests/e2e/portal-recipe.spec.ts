import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { installPortalReader } from '../fixtures/portal-browser.mjs';
import foodpanda from '../fixtures/portals/foodpanda.json';
import pathao from '../fixtures/portals/pathao.json';
import { portalTarget } from '../../packages/core/portal-recipe';

for (const recipe of [foodpanda, pathao]) {
  test(
    recipe.source +
      ' reads the local board and stops on sign-out or incomplete rows',
    async ({ page }) => {
      const target = portalTarget({ source: recipe.source, url: recipe.url });
      const seen: string[] = [];
      await page.route('**/*', async (route) => {
        const url = route.request().url();
        seen.push(url);
        if (url !== target.url) return route.abort();
        await route.fulfill({
          contentType: 'text/html; charset=utf-8',
          path: resolve('tests/fixtures/portals/' + target.source + '.html'),
        });
      });
      await page.goto(target.url);
      await installPortalReader(page);
      const read = () =>
        page.evaluate(
          ({ target, recipe }) =>
            window.MisePortal.readPortal(
              document,
              location.href,
              target,
              recipe,
            ),
          { target, recipe },
        );
      const actual = await read();
      expect(actual.state).toBe('listening');
      expect(actual.orders.map((o) => [o.orderId, o.total])).toEqual(
        target.source === 'foodpanda'
          ? [
              ['FP-104', 86050],
              ['FP-105', 115000],
            ]
          : [['PN_204', 87550]],
      );
      await page
        .locator(recipe.selectors.board)
        .locator(recipe.selectors.item)
        .last()
        .evaluate((line) => line.setAttribute('style', 'display:none'));
      expect(await read()).toEqual({ state: 'recipe-broken', orders: [] });
      await page
        .locator(recipe.selectors.board)
        .locator(recipe.selectors.item)
        .last()
        .evaluate((line) => line.removeAttribute('style'));
      expect(await read()).toEqual(actual);
      await page.evaluate((source) => {
        const marker = document.createElement('form');
        if (source === 'foodpanda') marker.setAttribute('data-login', '');
        else marker.className = 'login-banner';
        document.body.append(marker);
      }, target.source);
      expect(await read()).toEqual({ state: 'signed-out', orders: [] });
      await page.evaluate(() => history.pushState(null, '', '/other'));
      expect(await read()).toEqual({ state: 'stopped', orders: [] });
      expect(seen).toEqual([target.url]);
    },
  );
}
