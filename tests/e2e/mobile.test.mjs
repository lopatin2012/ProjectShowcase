import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createProject,
  launchBrowser,
  login,
  runWithRetry,
  startPreviewServer,
  watchPageErrors,
} from './helpers.mjs';

test('UI mobile: board, detail, filters, popovers and modal fit 390x844', {
  timeout: 240_000,
}, async () => {
  await runWithRetry(async () => {
    const server = await startPreviewServer();
    const browser = await launchBrowser();
    const errors = [];
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 768 },
        locale: 'ru-RU',
      });
      const page = await context.newPage();
      watchPageErrors(page, errors);
      await page.goto(server.url, { waitUntil: 'networkidle' });
      await page.locator('#login').waitFor();
      await login(page, 'admin', 'admin');
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await createProject(page, {
        name: 'Мобильный проект с длинным названием для проверки переноса',
        newDirectionName: 'Мобильные направления',
        customer: 'Заказчик',
      });

      await page.setViewportSize({ width: 390, height: 844 });
      const noOverflow = () =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      assert.equal(await noOverflow(), true, 'mobile project detail has no horizontal overflow');

      // Notifications panel fits the narrow viewport.
      await page.locator('.notifications-menu__trigger').click();
      const notificationsPanel = page.locator('.notifications-panel');
      await notificationsPanel.waitFor();
      const panelBox = await notificationsPanel.boundingBox();
      assert.ok(panelBox);
      assert.ok(panelBox.x >= 0 && panelBox.x + panelBox.width <= 390 + 1);
      await page.locator('.notifications-menu__trigger').click();
      await notificationsPanel.waitFor({ state: 'detached' });

      // Edit modal and date picker fit the narrow viewport.
      await page.getByRole('button', { name: 'Изменить', exact: true }).click();
      const modal = page.locator('.modal--project');
      await modal.waitFor();
      const modalBox = await modal.boundingBox();
      assert.ok(modalBox);
      assert.ok(modalBox.x >= 0 && modalBox.x + modalBox.width <= 390 + 1);
      assert.equal(await noOverflow(), true, 'mobile project modal has no horizontal overflow');
      await modal.locator('#project-start').click();
      const datePopover = modal.locator('.date-picker__popover');
      await datePopover.waitFor();
      const dateBox = await datePopover.boundingBox();
      assert.ok(dateBox);
      assert.ok(dateBox.x >= 0 && dateBox.x + dateBox.width <= 390 + 1);
      await datePopover.locator('.date-picker__title-button').click();
      const monthGrid = datePopover.locator('.date-picker__month-grid');
      await monthGrid.waitFor();
      const monthBox = await monthGrid.boundingBox();
      assert.ok(monthBox);
      assert.ok(monthBox.x >= 0 && monthBox.x + monthBox.width <= 390 + 1);
      await page.keyboard.press('Escape');
      await datePopover.waitFor({ state: 'detached' });
      await modal.getByRole('button', { name: 'Отмена' }).click();
      await modal.waitFor({ state: 'detached' });

      // Back to board: filter popover stays inside the viewport and above tiles.
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();
      assert.equal(await noOverflow(), true, 'mobile board has no horizontal overflow');
      await page.locator('#board-direction').click();
      const filterPopover = page.locator('.multi-select__popover');
      await filterPopover.waitFor();
      const filterBox = await filterPopover.boundingBox();
      assert.ok(filterBox);
      assert.ok(filterBox.x >= 0 && filterBox.x + filterBox.width <= 390 + 1);
      const filterOnTop = await filterPopover.evaluate((popover) => {
        const rect = popover.getBoundingClientRect();
        const top = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 10);
        return Boolean(top?.closest('.multi-select__popover'));
      });
      assert.equal(filterOnTop, true);
      await page.keyboard.press('Escape');

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
