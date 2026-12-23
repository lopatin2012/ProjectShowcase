import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

const normalize = (text) =>
  (text ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

test('UI: login, default password warning, project lifecycle, owner permissions and password change', {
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
        acceptDownloads: true,
      });
      const page = await context.newPage();
      watchPageErrors(page, errors);
      await page.goto(server.url, { waitUntil: 'networkidle' });
      await page.locator('#login').waitFor();
      await login(page, 'admin', 'admin');
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await page.locator('.db-banner--warning').waitFor({ timeout: 5_000 });

      // Admin creates user Ivan.
      await page.getByRole('button', { name: 'Админка' }).click();
      await page.getByRole('heading', { name: 'Админка', level: 1 }).waitFor();
      await page.locator('.users-list .user-row').first().waitFor({ timeout: 10_000 });
      await createUserInAdmin(page, {
        login: 'ivan',
        password: 'ivanpass1',
        lastName: 'Иванов',
        firstName: 'Иван',
      });

      // Admin creates a project owned by Ivan.
      await page.getByRole('button', { name: 'К проектам', exact: true }).click();
      await createProject(page, {
        name: 'Проект для проверки',
        customer: 'Департамент продаж',
        ownerLabel: 'Иванов Иван',
        newDirectionName: 'Разработка',
      });
      assert.match(
        normalize(await page.locator('.project-hero__customer').textContent()),
        /Заказчик: Департамент продаж/,
      );
      await page.locator('.project-complete-button').click();
      await page.waitForFunction(() =>
        document.querySelector('.project-status')?.textContent?.includes('Завершено'),
      );
      await page.locator('.project-reopen-button').click();
      await page.waitForFunction(() =>
        document.querySelector('.project-status')?.textContent?.includes('В работе'),
      );
      const reopenTaskCard = page
        .locator('.task-card')
        .filter({ hasText: 'Возврат проекта в работу' });
      await reopenTaskCard.waitFor();
      await reopenTaskCard.locator('.task-tag--status').filter({ hasText: 'Завершено' }).waitFor();
      assert.equal(await reopenTaskCard.locator('.task-action--complete').count(), 0);
      assert.equal(await reopenTaskCard.locator('.icon-action').count(), 0);
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(os.tmpdir(), 'e2e-project.png') });
      await logout(page);

      // Ivan signs in, has no Admin button, edits project and completes own task.
      await page.locator('#login').fill('ivan');
      await page.locator('#password').fill('ivanpass1');
      await page.locator('button[type="submit"]').click();
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      assert.equal(await page.getByRole('button', { name: 'Админка' }).count(), 0);
      await page.locator('.showcase-tile').filter({ hasText: 'Проект для проверки' }).click();
      await page.getByRole('heading', { name: 'Проект для проверки', level: 1 }).waitFor();
      assert.equal(await page.locator('.project-complete-button').count(), 1);

      await page.getByRole('button', { name: 'Добавить задачу', exact: true }).first().click();
      const taskDialog = page.locator('.modal');
      await taskDialog.waitFor();
      await taskDialog.locator('#task-title').fill('Задача Ивана');
      await taskDialog.locator('#task-assignee').selectOption({ index: 1 });
      await taskDialog.getByRole('button', { name: 'Добавить задачу', exact: true }).click();
      await taskDialog.waitFor({ state: 'detached' });
      const taskCard = page.locator('.task-card').filter({ hasText: 'Задача Ивана' });
      await taskCard.waitFor();
      await taskCard.locator('.task-action--complete').click();
      await taskCard
        .locator('.task-tag--status')
        .filter({ hasText: 'Завершено' })
        .waitFor({ timeout: 10_000 });

      // Ivan changes own password in ProfileModal.
      await page.locator('.app-header__user').click();
      const profile = page.locator('.modal');
      await profile.waitFor();
      await profile.locator('#profile-current-password').fill('ivanpass1');
      await profile.locator('#profile-new-password').fill('ivanpass2');
      await profile.locator('#profile-confirm-password').fill('ivanpass2');
      await profile.getByRole('button', { name: 'Изменить пароль' }).click();
      await profile.locator('.form-success-banner').waitFor({ timeout: 10_000 });
      await profile.getByRole('button', { name: 'Отмена' }).click();
      await profile.waitFor({ state: 'detached' });
      await logout(page);

      await page.locator('#login').fill('ivan');
      await page.locator('#password').fill('ivanpass1');
      await page.locator('button[type="submit"]').click();
      await page.locator('#login-form-error').waitFor({ timeout: 12_000 });
      await page.locator('#login').fill('ivan');
      await page.locator('#password').fill('ivanpass2');
      await page.locator('button[type="submit"]').click();
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});

test('UI: admin backup download/restore and concurrent edit conflict notice', {
  timeout: 240_000,
}, async () => {
  await runWithRetry(async () => {
    const server = await startPreviewServer();
    const browser = await launchBrowser();
    const errors = [];
    try {
      const ctxA = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'ru-RU',
        acceptDownloads: true,
      });
      const ctxB = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'ru-RU',
      });
      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      watchPageErrors(pageA, errors);
      watchPageErrors(pageB, errors);
      await Promise.all([
        pageA.goto(server.url, { waitUntil: 'networkidle' }),
        pageB.goto(server.url, { waitUntil: 'networkidle' }),
      ]);
      await Promise.all([pageA.locator('#login').waitFor(), pageB.locator('#login').waitFor()]);
      await login(pageA, 'admin', 'admin');
      await login(pageB, 'admin', 'admin');
      await Promise.all([
        pageA.locator('.workspace-shell').waitFor({ timeout: 15_000 }),
        pageB.locator('.workspace-shell').waitFor({ timeout: 15_000 }),
      ]);

      // A creates a project; B receives it via focus-triggered sync.
      await createProject(pageA, { name: 'Проект синхронизации', newDirectionName: 'Разработка' });
      await pageB.evaluate(() => window.dispatchEvent(new Event('focus')));
      await pageB
        .locator('.showcase-tile')
        .filter({ hasText: 'Проект синхронизации' })
        .waitFor({ timeout: 10_000 });
      await pageB.locator('.showcase-tile').filter({ hasText: 'Проект синхронизации' }).click();
      await pageB.getByRole('heading', { name: 'Проект синхронизации', level: 1 }).waitFor();

      // B opens edit modal; A changes customer; B's stale save shows conflict notice and refreshes data.
      await pageB.getByRole('button', { name: 'Изменить', exact: true }).click();
      const dialogB = pageB.locator('.modal');
      await dialogB.waitFor();
      await pageA.getByRole('button', { name: 'Изменить', exact: true }).click();
      const dialogA = pageA.locator('.modal');
      await dialogA.waitFor();
      await dialogA.locator('#project-customer').fill('Заказчик A');
      const filledCustomer = await dialogA.locator('#project-customer').inputValue();
      await dialogA.getByRole('button', { name: 'Сохранить изменения' }).click();
      await dialogA.waitFor({ state: 'detached' });
      try {
        await pageA
          .locator('.project-hero__customer')
          .filter({ hasText: 'Заказчик A' })
          .waitFor({ timeout: 10_000 });
      } catch (error) {
        const body = await pageA.locator('body').innerText();
        const banners = await pageA.locator('.db-banner').allTextContents();
        const apiProjects = await pageA.evaluate(async () => {
          const response = await fetch('/api/projects', { credentials: 'same-origin' });
          return response.json();
        });
        console.log('DEBUG_PAGE_A_START');
        console.log(
          JSON.stringify({
            filledCustomer,
            banners,
            apiProjects: apiProjects?.projects?.map((project) => ({
              id: project.id,
              name: project.name,
              customer: project.customer,
              version: project.version,
            })),
            body: body.slice(0, 2000),
          }),
        );
        console.log('DEBUG_PAGE_A_END');
        throw error;
      }

      await dialogB.locator('#project-customer').fill('Заказчик B');
      await dialogB.getByRole('button', { name: 'Сохранить изменения' }).click();
      await dialogB.waitFor({ state: 'detached', timeout: 10_000 });
      await pageB
        .locator('.db-banner')
        .filter({ hasText: 'Проект изменён другим пользователем' })
        .waitFor({ timeout: 5_000 });
      await pageB
        .locator('.project-hero__customer')
        .filter({ hasText: 'Заказчик A' })
        .waitFor({ timeout: 15_000 });
      assert.match(
        normalize(await pageB.locator('.project-hero__customer').textContent()),
        /Заказчик A/,
      );

      // Admin backup download, extra project, restore via UI.
      await pageA.getByRole('button', { name: 'Все проекты' }).click();
      await pageA.getByRole('button', { name: 'Админка' }).click();
      await pageA.getByRole('heading', { name: 'Админка', level: 1 }).waitFor();
      await pageA.locator('.users-list .user-row').first().waitFor({ timeout: 10_000 });
      const [download] = await Promise.all([
        pageA.waitForEvent('download'),
        pageA.getByRole('button', { name: 'Скачать резервную копию базы' }).click(),
      ]);
      const backupPath = path.join(os.tmpdir(), `showcase-e2e-backup-${Date.now()}.sqlite`);
      await download.saveAs(backupPath);
      assert.equal(
        fs.readFileSync(backupPath).subarray(0, 16).toString('latin1'),
        'SQLite format 3\u0000',
      );

      await pageA.getByRole('button', { name: 'К проектам', exact: true }).click();
      await createProject(pageA, { name: 'Проект после бэкапа' });
      await pageA.getByRole('button', { name: 'Все проекты' }).click();
      await pageA.getByRole('button', { name: 'Админка' }).click();
      await pageA.getByRole('heading', { name: 'Админка', level: 1 }).waitFor();
      await pageA.locator('#admin-restore-file').setInputFiles(backupPath);
      await pageA.getByRole('button', { name: 'Восстановить из копии' }).click();
      const confirm = pageA.locator('.modal');
      await confirm.waitFor();
      await confirm.getByRole('button', { name: 'Восстановить базу' }).click();
      await confirm.waitFor({ state: 'detached', timeout: 15_000 });
      await pageA
        .locator('.form-success-banner')
        .filter({ hasText: 'База данных восстановлена' })
        .waitFor({ timeout: 15_000 });
      fs.rmSync(backupPath, { force: true });

      await pageA.getByRole('button', { name: 'К проектам', exact: true }).click();
      await pageA
        .locator('.showcase-tile')
        .filter({ hasText: 'Проект синхронизации' })
        .waitFor({ timeout: 10_000 });
      assert.equal(
        await pageA.locator('.showcase-tile').filter({ hasText: 'Проект после бэкапа' }).count(),
        0,
      );
      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await ctxA.close();
      await ctxB.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
