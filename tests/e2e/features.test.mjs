import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createProject,
  createUserInAdmin,
  launchBrowser,
  login,
  logout,
  runWithRetry,
  startPreviewServer,
  watchPageErrors,
} from './helpers.mjs';

test('UI: notifications bell, audit log and role matrix in admin', {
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

      await page.getByRole('button', { name: 'Админка' }).click();
      await page.getByRole('heading', { name: 'Админка', level: 1 }).waitFor();
      await page.locator('.users-list .user-row').first().waitFor({ timeout: 10_000 });

      // Mail diagnostics panel is available (SMTP is not configured in tests).
      await page.getByRole('heading', { name: 'Диагностика почты', level: 2 }).waitFor();
      await page.locator('.mail-facts').waitFor({ timeout: 10_000 });
      assert.match(await page.locator('.mail-facts').textContent(), /Не настроен/);
      assert.equal(await page.locator('#admin-mail-test-to').count(), 1);
      assert.equal(
        await page.getByRole('button', { name: 'Отправить тестовое письмо' }).isDisabled(),
        true,
      );

      // Role matrix is available in the users panel.
      await page.locator('.role-matrix summary').click();
      await page.locator('.role-matrix__table').waitFor();
      const roleMatrixText = await page.locator('.role-matrix__table').textContent();
      assert.match(roleMatrixText, /Нач\. подразд\./);
      assert.match(roleMatrixText, /Рук\. направления/);
      assert.match(roleMatrixText, /Создать проектДаДаДаДаДа—/);

      await createUserInAdmin(page, {
        login: 'ivan',
        password: 'ivanpass1',
        lastName: 'Иванов',
        firstName: 'Иван',
        email: 'ivan@example.com',
      });

      await page.getByRole('button', { name: 'К проектам', exact: true }).click();
      await createProject(page, {
        name: 'Проект уведомлений',
        ownerLabel: 'Иванов Иван',
        newDirectionName: 'Разработка',
      });

      // Audit log shows recorded actions and supports filtering.
      await page.getByRole('button', { name: 'Все проекты' }).click();
      await page.getByRole('button', { name: 'Админка' }).click();
      await page.getByRole('heading', { name: 'Админка', level: 1 }).waitFor();
      await page.locator('.audit-list .audit-row').first().waitFor({ timeout: 10_000 });
      const auditText = await page.locator('.audit-list').textContent();
      assert.match(auditText, /Создан проект/);
      assert.match(auditText, /Создан пользователь/);
      await page.locator('#audit-actor').waitFor();
      await page.locator('#audit-period').waitFor();
      await page.getByRole('button', { name: 'Экспорт CSV' }).waitFor();
      await page.getByRole('button', { name: 'Экспорт JSON' }).waitFor();
      const detailsToggle = page.locator('.audit-row__details-toggle').first();
      await detailsToggle.waitFor();
      await detailsToggle.click();
      await page.locator('.audit-row__details').first().waitFor();
      await page.locator('#audit-action').selectOption('project.created');
      await page.getByRole('button', { name: 'Применить' }).click();
      await page.waitForFunction(() => {
        const rows = document.querySelectorAll('.audit-list .audit-row');
        if (rows.length === 0) return false;
        return [...rows].every((row) => row.textContent?.includes('Создание проекта'));
      });
      await logout(page);

      // Ivan receives welcome and new-project notifications.
      await page.locator('#login').fill('ivan');
      await page.locator('#password').fill('ivanpass1');
      await page.locator('button[type="submit"]').click();
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      assert.match(await page.title(), /^\(\d+\) Витрина проектов/);
      const bell = page.locator('.notifications-menu__trigger');
      await bell.waitFor();
      assert.match((await bell.getAttribute('aria-label')) ?? '', /непрочитанных/);
      await page.locator('.notifications-menu__badge').waitFor();
      await bell.click();
      await page.locator('.notifications-panel').waitFor();
      await page.getByRole('button', { name: 'Только непрочитанные' }).waitFor();
      await page.getByRole('button', { name: 'Настройки уведомлений' }).click();
      await page.locator('.notifications-settings').waitFor();
      await page.locator('.notifications-settings').getByText('Показывать в интерфейсе').waitFor();
      await page.getByRole('button', { name: 'Настройки уведомлений' }).click();
      const notificationsText = await page.locator('.notifications-list').textContent();
      assert.match(notificationsText, /Добро пожаловать/);
      assert.match(notificationsText, /Новый проект/);

      // Opening a notification marks it read and opens the project.
      await page.locator('.notification-item__open').filter({ hasText: 'Новый проект' }).click();
      await page.locator('.notifications-panel').waitFor({ state: 'detached' });
      await page.getByRole('heading', { name: 'Проект уведомлений', level: 1 }).waitFor();
      await bell.click();
      await page.getByRole('button', { name: 'Прочитать все' }).click();
      await page.locator('.notifications-menu__badge').waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.title === 'Витрина проектов');
      await bell.click();

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
