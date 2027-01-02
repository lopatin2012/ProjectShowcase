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

const normalize = (text) =>
  (text ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

test('UI layout regression: no horizontal overflow, project modal fits 1366x768, mobile board', {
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

      // Avatar upload works under the standalone CSP (data: URL, not blob:).
      await page.locator('.app-header__user').click();
      const profile = page.locator('.modal');
      await profile.waitFor();
      assert.equal(
        await profile.evaluate((element) => getComputedStyle(element).animationName),
        'dialogLiftIn',
      );
      await profile.locator('#profile-avatar').setInputFiles({
        name: 'avatar.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      });
      await profile.getByRole('button', { name: 'Изменить фото' }).waitFor({ timeout: 10_000 });
      assert.equal(await profile.locator('.avatar-editor .form-error').count(), 0);
      await profile.getByRole('button', { name: 'Отмена' }).click();
      await profile.waitFor({ state: 'detached' });

      await createProject(page, {
        name: 'Проверка раскладки',
        newDirectionName: 'Разработка',
      });

      const noOverflow = async () =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      assert.equal(await noOverflow(), true, 'desktop page has no horizontal overflow');

      // Project modal fits into 1366x768.
      await page.getByRole('button', { name: 'Изменить', exact: true }).click();
      const modal = page.locator('.modal--project');
      await modal.waitFor();
      const box = await modal.boundingBox();
      assert.ok(box);
      assert.ok(box.y >= 0, `modal top ${box.y} is inside viewport`);
      assert.ok(box.y + box.height <= 768, `modal bottom ${box.y + box.height} fits 768px`);

      // Date picker: title opens month selector, year title opens year selector.
      await modal.locator('#project-start').click();
      const datePopover = modal.locator('.date-picker__popover');
      await datePopover.waitFor();
      const currentYear = await page.evaluate(() => new Date().getFullYear());
      const targetYear = currentYear - 1;
      await datePopover.locator('.date-picker__title-button').click();
      await datePopover.locator('.date-picker__month-grid').waitFor();
      assert.match(
        await datePopover.locator('.date-picker__title').textContent(),
        new RegExp(String(currentYear)),
      );
      await datePopover.locator('.date-picker__title-button').click();
      await datePopover.locator('.date-picker__year-grid').waitFor();
      await datePopover.locator(`.date-picker__year[data-year="${targetYear}"]`).click();
      await datePopover.locator('.date-picker__month-grid').waitFor();
      await datePopover.locator('.date-picker__month[data-month="3"]').click();
      await datePopover.locator('.date-picker__grid').waitFor();
      assert.match(
        normalize(await datePopover.locator('.date-picker__title').textContent()),
        new RegExp(`Март ${targetYear}`),
      );
      await datePopover.locator(`.date-picker__day[data-date="${targetYear}-03-15"]`).click();
      await datePopover.waitFor({ state: 'detached' });
      assert.match(
        normalize(await modal.locator('#project-start').textContent()),
        new RegExp(`15\\.03\\.${targetYear}`),
      );

      await modal.getByRole('button', { name: 'Отмена' }).click();
      await modal.waitFor({ state: 'detached' });

      // Board filters work without breaking desktop layout.
      await page.getByRole('button', { name: 'Все проекты' }).click();
      await page.locator('.project-board').waitFor();
      await page.locator('#board-search').waitFor();
      assert.equal(await noOverflow(), true);

      // Mobile viewport: board and filters fit without horizontal scroll.
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await noOverflow(), true, 'mobile board has no horizontal overflow');
      await page.locator('#board-search').waitFor();
      await page.locator('#board-search').fill('несуществующий-проект');
      await page.locator('.showcase-empty').waitFor();
      await page
        .locator('.showcase-empty')
        .getByRole('button', { name: 'Сбросить фильтры' })
        .click();
      await page.locator('.showcase-group').first().waitFor();

      await context.close();

      // При включённом в системе reduced-motion окна всё равно проявляются плавно (без смещения).
      const reducedContext = await browser.newContext({
        viewport: { width: 1366, height: 768 },
        locale: 'ru-RU',
        reducedMotion: 'reduce',
      });
      const reducedPage = await reducedContext.newPage();
      watchPageErrors(reducedPage, errors);
      await reducedPage.goto(server.url, { waitUntil: 'networkidle' });
      await reducedPage.locator('#login').waitFor();
      await login(reducedPage, 'admin', 'admin');
      await reducedPage.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await reducedPage.locator('.app-header__user').click();
      const reducedModal = reducedPage.locator('.modal');
      await reducedModal.waitFor();
      const reducedStyle = await reducedModal.evaluate((element) => {
        const style = getComputedStyle(element);
        return { name: style.animationName, duration: style.animationDuration };
      });
      assert.equal(reducedStyle.name, 'softFadeIn');
      assert.notEqual(reducedStyle.duration, '0s');
      await reducedModal.getByRole('button', { name: 'Отмена' }).click();
      await reducedModal.waitFor({ state: 'detached' });

      // Выпадающий фильтр в reduced-motion не должен уходить под плитки витрины.
      await reducedPage.locator('#board-direction').click();
      const reducedPopover = reducedPage.locator('.multi-select__popover');
      await reducedPopover.waitFor();
      const popoverOnTop = await reducedPopover.evaluate((popover) => {
        const rect = popover.getBoundingClientRect();
        const topElement = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 12);
        return Boolean(topElement?.closest('.multi-select__popover'));
      });
      assert.equal(popoverOnTop, true, 'filter popover stays above showcase tiles');
      await reducedContext.close();

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
