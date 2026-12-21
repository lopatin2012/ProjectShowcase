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

test('UI: personal dashboard with my projects, my tasks and deadlines calendar', {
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
        const user = (
          await post('/api/users', {
            login: 'dashuser',
            password: 'password12',
            role: 'developer',
            lastName: 'Дашбордов',
            firstName: 'Дмитрий',
            middleName: '',
            email: '',
            avatar: null,
          })
        ).user;
        const direction = (await post('/api/directions', { name: 'Дашборд', colorId: 'orange' }))
          .direction;
        const project = (
          await post('/api/projects', {
            name: 'Проект дашборда',
            categoryId: direction.id,
            description: 'Проект для личного кабинета.',
            startDate: iso(-10),
            endDate: iso(20),
            importance: 6,
            ownerId: user.id,
            customer: '',
            memberIds: ['admin', user.id],
          })
        ).project;
        let version = project.version;
        const addTask = async (title, endOffset, assigneeIds) => {
          const result = await post(`/api/projects/${project.id}/tasks`, {
            expectedVersion: version,
            parentTaskId: null,
            task: {
              title,
              description: '',
              baseCost: 2,
              startDate: iso(-5),
              endDate: iso(endOffset),
              completed: false,
              assigneeIds,
            },
          });
          version = result.project.version;
        };
        const overdueDate = iso(-1);
        const soonDate = iso(2);
        await addTask('Просроченная задача дашборда', -1, [user.id]);
        await addTask('Срочная задача дашборда', 2, [user.id]);
        await addTask('Дальняя задача дашборда', 15, [user.id]);
        await addTask('Задача без исполнителя', 5, []);
        return { userId: user.id, overdueDate, soonDate, projectId: project.id };
      });
      assert.ok(seeded.projectId);
      await logout(page);

      await page.locator('#login').fill('dashuser');
      await page.locator('#password').fill('password12');
      await page.locator('button[type="submit"]').click();
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Мои проекты и задачи', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Мои проекты и задачи', level: 1 })
        .waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, '/dashboard');

      const mainText = normalize(await page.locator('.dashboard-main').textContent());
      assert.match(mainText, /Проект дашборда/);
      assert.match(mainText, /Просроченная задача дашборда/);
      assert.match(mainText, /Срочная задача дашборда/);
      assert.match(mainText, /Дальняя задача дашборда/);
      const sideText = normalize(await page.locator('.dashboard-side').textContent());
      assert.match(sideText, /Календарь сроков/);
      assert.match(sideText, /Задача без исполнителя/);

      // Calendar day selection and event click opens the project.
      const deadlineDay = page.locator(`.deadlines-calendar__day[data-date="${seeded.soonDate}"]`);
      await deadlineDay.click();
      const eventButton = page
        .locator('.deadline-event')
        .filter({ hasText: 'Срочная задача дашборда' });
      await eventButton.waitFor();
      await eventButton.click();
      await page
        .getByRole('heading', { name: 'Проект дашборда', level: 1 })
        .waitFor({ timeout: 15_000 });

      await page.goBack();
      await page
        .getByRole('heading', { name: 'Мои проекты и задачи', level: 1 })
        .waitFor({ timeout: 15_000 });

      // Dashboard is a deep link and back button returns to the board.
      await page.reload({ waitUntil: 'networkidle' });
      await page
        .getByRole('heading', { name: 'Мои проекты и задачи', level: 1 })
        .waitFor({ timeout: 15_000 });
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();
      assert.equal(new URL(page.url()).pathname, '/');

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
