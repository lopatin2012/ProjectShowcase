import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createProject,
  launchBrowser,
  login,
  logout,
  runWithRetry,
  startPreviewServer,
  watchPageErrors,
} from './helpers.mjs';

test('UI routing: project/admin deep links, history navigation and lazy admin chunk', {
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
        name: 'Маршрутный проект',
        newDirectionName: 'Маршруты',
      });
      await page.waitForFunction(() => /^\/projects\/[^/]+$/.test(window.location.pathname));
      const projectUrl = page.url();

      // Deep link survives a full page reload.
      await page.reload({ waitUntil: 'networkidle' });
      await page
        .getByRole('heading', { name: 'Маршрутный проект', level: 1 })
        .waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, new URL(projectUrl).pathname);

      // Browser history: back to board, forward to project, back button updates URL.
      await page.goBack();
      await page.locator('.project-board').waitFor();
      assert.equal(new URL(page.url()).pathname, '/');
      await page.goForward();
      await page.getByRole('heading', { name: 'Маршрутный проект', level: 1 }).waitFor();
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();
      assert.equal(new URL(page.url()).pathname, '/');

      // Admin deep link loads the lazily loaded admin panel and returns to `/`.
      await page.goto(`${server.url}admin`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: 'Админка', level: 1 }).waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, '/admin');
      await page.getByRole('button', { name: 'К проектам', exact: true }).click();
      await page.locator('.project-board').waitFor();
      assert.equal(new URL(page.url()).pathname, '/');

      // Logged-out deep link opens the project right after login.
      await logout(page);
      await page.goto(projectUrl, { waitUntil: 'networkidle' });
      await page.locator('#login').waitFor();
      await login(page, 'admin', 'admin');
      await page
        .getByRole('heading', { name: 'Маршрутный проект', level: 1 })
        .waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, new URL(projectUrl).pathname);

      // Unknown client route falls back to the board.
      await page.goto(`${server.url}unknown-route`, { waitUntil: 'networkidle' });
      await page.locator('.project-board').waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, '/');

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
