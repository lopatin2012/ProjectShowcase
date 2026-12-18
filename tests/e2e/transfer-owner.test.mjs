import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

test('UI: only project author sees and can use ownership transfer', {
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

      const seeded = await page.evaluate(async () => {
        const iso = (offset) => {
          const date = new Date();
          date.setDate(date.getDate() + offset);
          return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
            date.getDate(),
          ).padStart(2, '0')}`;
        };
        const post = async (url, body) => {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(`${url}: ${response.status} ${data?.error ?? ''}`);
          return data;
        };
        const createUser = async (login, lastName, firstName, role) => {
          const data = await post('/api/users', {
            login,
            password: 'password12',
            role,
            lastName,
            firstName,
            middleName: '',
            email: '',
            avatar: null,
          });
          return data.user.id;
        };
        const authorId = await createUser('projectauthor', 'Иванов', 'Иван', 'developer');
        const recipientId = await createUser('projectrecipient', 'Петров', 'Пётр', 'engineer');
        const direction = await post('/api/directions', {
          name: 'Направление передачи',
          colorId: 'teal',
        });
        const project = (
          await post('/api/projects', {
            name: 'Проект для передачи',
            categoryId: direction.direction.id,
            description: 'Проверка передачи прав владения.',
            startDate: iso(-5),
            endDate: null,
            importance: 5,
            ownerId: authorId,
            customer: '',
            memberIds: ['admin', authorId],
          })
        ).project;
        return { authorId, recipientId, projectId: project.id };
      });

      await page.reload({ waitUntil: 'networkidle' });
      const tile = page.locator('.showcase-tile').filter({ hasText: 'Проект для передачи' });
      await tile.waitFor({ timeout: 15_000 });

      // Admin is a member but not the author: the transfer button is hidden.
      await tile.click();
      await page.locator('.project-hero').waitFor();
      assert.equal(
        normalize(await page.locator('.project-owner .project-members__label').textContent()),
        'Автор',
      );
      assert.match(normalize(await page.locator('.project-owner').textContent()), /Иванов Иван/);
      assert.equal(await page.locator('.project-transfer-button').count(), 0);
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();
      await logout(page);

      // The author sees the transfer button and transfers ownership to a non-member.
      await page.locator('#login').fill('projectauthor');
      await page.locator('#password').fill('password12');
      await page.locator('button[type="submit"]').click();
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await tile.waitFor({ timeout: 15_000 });
      await tile.click();
      await page.locator('.project-hero').waitFor();
      const transferButton = page.locator('.project-transfer-button');
      await transferButton.waitFor();
      assert.match(normalize(await transferButton.textContent()), /Передать права/);
      await transferButton.click();

      const modal = page.locator('.modal');
      await modal.waitFor();
      assert.match(
        normalize(await modal.locator('.modal__title').textContent()),
        /Передать права владения/,
      );
      await modal.locator('#transfer-owner').selectOption(seeded.recipientId);
      assert.match(
        normalize(await modal.locator('.transfer-owner-selected').textContent()),
        /Петров Пётр/,
      );
      await modal.getByRole('button', { name: 'Передать права', exact: true }).click();
      await modal.waitFor({ state: 'detached', timeout: 10_000 });

      // Author label updates, the previous author loses the transfer button.
      await page.waitForFunction(() =>
        document.querySelector('.project-owner')?.textContent?.includes('Петров Пётр'),
      );
      assert.match(normalize(await page.locator('.project-owner').textContent()), /Петров Пётр/);
      assert.equal(await page.locator('.project-transfer-button').count(), 0);
      await page
        .locator('.db-banner')
        .filter({ hasText: 'Права автора проекта переданы' })
        .waitFor();
      await logout(page);

      // The new author sees the project as theirs and can transfer it further.
      await page.locator('#login').fill('projectrecipient');
      await page.locator('#password').fill('password12');
      await page.locator('button[type="submit"]').click();
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await tile.waitFor({ timeout: 15_000 });
      await tile.click();
      await page.locator('.project-hero').waitFor();
      assert.match(normalize(await page.locator('.project-owner').textContent()), /Петров Пётр/);
      await page.locator('.project-transfer-button').waitFor();

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
