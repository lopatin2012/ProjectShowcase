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

test('UI: project comments with attachment links and bulk task actions', {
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
        name: 'Проект обсуждений',
        newDirectionName: 'Комментарии',
      });

      // Comment with an attachment link.
      await page.locator('#project-comment-text').fill('Ссылка на техническое задание');
      await page.locator('#project-comment-url').fill('https://example.com/spec.pdf');
      await page.locator('#project-comment-attachment-name').fill('Техзадание.pdf');
      await page.getByRole('button', { name: 'Добавить комментарий' }).click();
      const comment = page
        .locator('.project-comment')
        .filter({ hasText: 'Ссылка на техническое задание' });
      await comment.waitFor({ timeout: 10_000 });
      const link = comment.locator('.project-comment__attachment');
      assert.equal(await link.getAttribute('href'), 'https://example.com/spec.pdf');
      assert.match(normalize(await link.textContent()), /Техзадание\.pdf/);
      await comment.locator('.project-comment__delete').click();
      await comment.waitFor({ state: 'detached' });

      // File attachment uploaded from the browser.
      await page.locator('#project-comment-text').fill('Файл с компьютера');
      await page.locator('#project-comment-file').setInputFiles({
        name: 'report.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('hello attachment'),
      });
      await page.getByRole('button', { name: 'Добавить комментарий' }).click();
      const fileComment = page.locator('.project-comment').filter({ hasText: 'Файл с компьютера' });
      await fileComment.waitFor({ timeout: 10_000 });
      const fileLink = fileComment.locator('.project-comment__attachment');
      assert.match(normalize(await fileLink.textContent()), /report\.txt/);
      const href = await fileLink.getAttribute('href');
      assert.match(href ?? '', /\/attachments\//);
      const downloaded = await page.evaluate(async (downloadPath) => {
        const response = await fetch(downloadPath);
        return { status: response.status, text: await response.text() };
      }, href);
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.text, 'hello attachment');
      await fileComment.locator('.project-comment__delete').click();
      await fileComment.waitFor({ state: 'detached' });

      // Two tasks for bulk operations.
      for (const title of ['Первая массовая задача', 'Вторая массовая задача']) {
        await page.getByRole('button', { name: 'Добавить задачу', exact: true }).first().click();
        const dialog = page.locator('.modal');
        await dialog.waitFor();
        await dialog.locator('#task-title').fill(title);
        await dialog.getByRole('button', { name: 'Добавить задачу', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
      }
      const firstCard = page.locator('.task-card').filter({ hasText: 'Первая массовая задача' });
      await firstCard.waitFor();
      const selectTask = async (title) => {
        await page.locator('.task-card').filter({ hasText: title }).locator('.task-select').click();
      };
      await selectTask('Первая массовая задача');
      await selectTask('Вторая массовая задача');
      const bulkBar = page.locator('.task-bulk-bar');
      await bulkBar.waitFor();
      assert.match(normalize(await bulkBar.textContent()), /Выбрано: 2/);
      await bulkBar.getByRole('button', { name: 'Завершить', exact: true }).click();
      await page.waitForFunction(() => {
        const cards = [...document.querySelectorAll('.task-card')];
        return (
          cards.length === 2 && cards.every((card) => card.classList.contains('task-card--done'))
        );
      });

      await selectTask('Первая массовая задача');
      await selectTask('Вторая массовая задача');
      await bulkBar.getByRole('button', { name: 'В корзину', exact: true }).click();
      const confirm = page.locator('.modal');
      await confirm.waitFor();
      await confirm.getByRole('button', { name: 'В корзину', exact: true }).click();
      await confirm.waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.querySelectorAll('.task-card').length === 0);

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
