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

test('UI: URL filter state, saved presets, project history and trash restore', {
  timeout: 240_000,
}, async () => {
  await runWithRetry(async () => {
    const server = await startPreviewServer();
    const browser = await launchBrowser();
    const errors = [];
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'ru-RU',
      });
      const page = await context.newPage();
      watchPageErrors(page, errors);
      await page.goto(server.url, { waitUntil: 'networkidle' });
      await page.locator('#login').waitFor();
      await login(page, 'admin', 'admin');
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });

      await createProject(page, {
        name: 'Фильтр-проект',
        newDirectionName: 'Продукты',
        customer: 'Заказчик',
      });
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();

      // Filters are synchronized with the URL.
      await page.locator('#board-search').fill('Фильтр');
      await page.locator('#board-period').selectOption('all');
      await page.locator('#board-status').click();
      await page.locator('.multi-select__option[data-value="active"]').click();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => {
        const params = new URLSearchParams(window.location.search);
        return (
          params.get('period') === 'all' &&
          params.get('q') === 'Фильтр' &&
          params.get('statuses') === 'active'
        );
      });

      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.project-board').waitFor({ timeout: 15_000 });
      assert.equal(await page.locator('#board-search').inputValue(), 'Фильтр');
      assert.equal(await page.locator('#board-period').inputValue(), 'all');
      assert.match(await page.locator('#board-status').textContent(), /В работе/);

      // Save preset, reset filters, apply preset and delete it.
      await page.getByRole('button', { name: 'Сохранить фильтр', exact: true }).click();
      const presetModal = page.locator('.modal');
      await presetModal.waitFor();
      await presetModal.locator('#filter-preset-name').fill('Мои фильтры');
      await presetModal.getByRole('button', { name: 'Сохранить фильтр', exact: true }).click();
      await presetModal.waitFor({ state: 'detached' });
      await page.waitForFunction(() => {
        const select = document.querySelector('#board-filter-presets');
        return select && [...select.options].some((option) => option.textContent === 'Мои фильтры');
      });
      assert.equal((await page.locator('#board-filter-presets').inputValue()) !== '', true);

      // Opening a project keeps the filter query in the URL and restores it on back.
      await page.locator('.showcase-tile').filter({ hasText: 'Фильтр-проект' }).click();
      await page.getByRole('heading', { name: 'Фильтр-проект', level: 1 }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'Фильтр');
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();
      await page.waitForFunction(() => document.querySelector('#board-search')?.value === 'Фильтр');
      assert.equal(await page.locator('#board-search').inputValue(), 'Фильтр');

      await page.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click();
      await page.waitForFunction(() => {
        const params = new URLSearchParams(window.location.search);
        return !params.get('q') && !params.get('statuses');
      });
      await page.locator('#board-filter-presets').selectOption({ label: 'Мои фильтры' });
      await page.waitForFunction(() => document.querySelector('#board-search')?.value === 'Фильтр');
      assert.equal(await page.locator('#board-search').inputValue(), 'Фильтр');
      await page.getByRole('button', { name: 'Удалить выбранный сохранённый фильтр' }).click();
      await page.waitForFunction(() => {
        const select = document.querySelector('#board-filter-presets');
        return select && select.options.length === 1;
      });
      await page.goto(server.url, { waitUntil: 'networkidle' });
      await page.locator('.project-board').waitFor();

      // Project history timeline shows project and task events.
      await createProject(page, {
        name: 'Проект истории',
        newDirectionName: 'История и корзина',
      });
      await page.getByRole('button', { name: 'Изменить', exact: true }).click();
      const editModal = page.locator('.modal--project');
      await editModal.waitFor();
      await editModal.locator('#project-name').fill('Проект истории (изменён)');
      await editModal.getByRole('button', { name: 'Сохранить изменения' }).click();
      await editModal.waitFor({ state: 'detached' });
      await page.getByRole('heading', { name: 'Проект истории (изменён)', level: 1 }).waitFor();

      await page.getByRole('button', { name: 'Добавить задачу', exact: true }).first().click();
      const taskModal = page.locator('.modal');
      await taskModal.waitFor();
      await taskModal.locator('#task-title').fill('Задача для истории');
      await taskModal.getByRole('button', { name: 'Добавить задачу', exact: true }).click();
      await taskModal.waitFor({ state: 'detached' });

      const historyToggle = page.locator('.project-history__toggle');
      await historyToggle.click();
      await page.locator('.project-history__item').first().waitFor();
      const historyText = await page.locator('.project-history__list').textContent();
      assert.match(historyText, /Изменён проект/);
      assert.match(historyText, /Создана задача/);
      assert.match(historyText, /Создан проект/);

      // Delete a task and the project, then restore both from admin trash.
      const taskCard = page.locator('.task-card').filter({ hasText: 'Задача для истории' });
      await taskCard.locator('.icon-action--danger').click();
      await page.getByRole('button', { name: 'Удалить задачу', exact: true }).click();
      await taskCard.waitFor({ state: 'detached' });

      await page.locator('.project-delete-button').click();
      await page.getByRole('button', { name: 'Удалить проект', exact: true }).click();
      await page.locator('.project-board').waitFor();
      assert.equal(
        await page.locator('.showcase-tile').filter({ hasText: 'Проект истории' }).count(),
        0,
      );

      await page.getByRole('button', { name: 'Админка' }).click();
      await page.getByRole('heading', { name: 'Админка', level: 1 }).waitFor({ timeout: 15_000 });
      await page.getByRole('heading', { name: 'Корзина', level: 2 }).waitFor();
      const restoreProject = page.getByRole('button', {
        name: 'Восстановить проект «Проект истории (изменён)»',
      });
      await restoreProject.waitFor();
      await restoreProject.click();
      const restoreTask = page.getByRole('button', {
        name: 'Восстановить задачу «Задача для истории»',
      });
      await restoreTask.waitFor({ timeout: 10_000 });
      await restoreTask.click();
      await restoreTask.waitFor({ state: 'detached', timeout: 10_000 });

      await page.getByRole('button', { name: 'К проектам', exact: true }).click();
      await page.locator('.project-board').waitFor();
      const restoredTile = page
        .locator('.showcase-tile')
        .filter({ hasText: 'Проект истории (изменён)' });
      await restoredTile.waitFor();
      await restoredTile.click();
      await page.getByRole('heading', { name: 'Проект истории (изменён)', level: 1 }).waitFor();
      await page.locator('.task-card').filter({ hasText: 'Задача для истории' }).waitFor();

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
