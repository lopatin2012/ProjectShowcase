import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

test('UI: multi-select filters, full-width board and printable PDF report', {
  timeout: 240_000,
}, async () => {
  await runWithRetry(async () => {
    const server = await startPreviewServer();
    const browser = await launchBrowser();
    const errors = [];
    try {
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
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
          if (!response.ok) {
            throw new Error(`${url}: ${response.status} ${data?.error ?? ''}`);
          }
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
        const ivanId = await createUser('filterivan', 'Иванов', 'Иван', 'engineer');
        const petrId = await createUser('filterpetr', 'Петров', 'Пётр', 'developer');
        const dirA = await post('/api/directions', { name: 'Направление А', colorId: 'violet' });
        const dirB = await post('/api/directions', { name: 'Направление Б', colorId: 'emerald' });
        const dirAId = dirA.direction.id;
        const dirBId = dirB.direction.id;
        const members = ['admin', ivanId, petrId];
        const createProject = (overrides) =>
          post('/api/projects', {
            name: 'Проект',
            categoryId: dirAId,
            description: '',
            startDate: iso(-10),
            endDate: null,
            importance: 5,
            ownerId: 'admin',
            customer: '',
            memberIds: members,
            ...overrides,
          });
        const addTask = (project, title, assigneeId, startOffset, endOffset) =>
          post(`/api/projects/${project.id}/tasks`, {
            expectedVersion: project.version,
            parentTaskId: null,
            task: {
              title,
              description: `Описание задачи «${title}»`,
              baseCost: 3,
              startDate: iso(startOffset),
              endDate: iso(endOffset),
              completed: false,
              assigneeIds: [assigneeId],
            },
          });

        const p1 = (
          await createProject({
            name: 'Альфа активный',
            categoryId: dirAId,
            description: 'Активный проект для проверки фильтров.',
            customer: 'Заказчик Альфа',
          })
        ).project;
        await addTask(p1, 'Задача Ивана', ivanId, -2, 5);

        const p2 = (
          await createProject({
            name: 'Бета завершённый',
            categoryId: dirBId,
            description: 'Завершённый проект.',
            customer: 'Заказчик Бета',
          })
        ).project;
        const p2AfterFirstTask = await addTask(p2, 'Задача Ивана в Бете', ivanId, -5, 1);
        const p2AfterSecondTask = await post(`/api/projects/${p2.id}/tasks`, {
          expectedVersion: p2AfterFirstTask.project.version,
          parentTaskId: null,
          task: {
            title: 'Задача Петра в Бете',
            description: 'Завершённая задача Петра.',
            baseCost: 2,
            startDate: iso(-8),
            endDate: iso(-3),
            completed: true,
            assigneeIds: [petrId],
          },
        });
        await post(`/api/projects/${p2.id}/complete`, {
          expectedVersion: p2AfterSecondTask.project.version,
        });

        const p3 = (
          await createProject({
            name: 'Гамма просроченный',
            categoryId: dirAId,
            description: 'Просроченный проект.',
            customer: 'Заказчик Гамма',
            startDate: iso(-20),
            endDate: iso(-1),
          })
        ).project;
        await addTask(p3, 'Задача Петра', petrId, -6, -1);

        return { dirAId, dirBId, ivanId, petrId };
      });

      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.project-board').waitFor({ timeout: 15_000 });
      await page.locator('.showcase-tile').first().waitFor({ timeout: 15_000 });

      // Wide screens use the available width instead of a narrow centered column.
      const mainBox = await page.locator('.workspace-main').boundingBox();
      assert.ok(mainBox);
      assert.ok(
        mainBox.width >= 1850,
        `workspace-main should use full width, got ${mainBox.width}`,
      );
      const boardBox = await page.locator('.project-board').boundingBox();
      assert.ok(boardBox);
      assert.ok(boardBox.width >= 1780, `project-board should be wide, got ${boardBox.width}`);

      const tiles = page.locator('.showcase-tile');
      assert.equal(await tiles.count(), 3);

      // Overdue project tile has its own attention animation around the whole block.
      const overdueTile = tiles.filter({ hasText: 'Гамма просроченный' });
      assert.equal(await overdueTile.getAttribute('data-status'), 'overdue');
      const overdueTileStyles = await overdueTile.evaluate((element) => ({
        ringAnimation: getComputedStyle(element, '::before').animationName,
        ringContent: getComputedStyle(element, '::before').content,
        overlayAnimation: getComputedStyle(element.querySelector('.showcase-tile__face'), '::after')
          .animationName,
      }));
      assert.equal(overdueTileStyles.ringAnimation, 'overdueTileRingPulse');
      assert.notEqual(overdueTileStyles.ringContent, 'none');
      assert.equal(overdueTileStyles.overlayAnimation, 'overdueTileOverlayPulse');

      const selectOption = async (filterId, value) => {
        await page.locator(`#${filterId}`).click();
        await page.locator(`.multi-select__option[data-value="${value}"]`).click();
        await page.keyboard.press('Escape');
        await page.locator('.multi-select__popover').waitFor({ state: 'detached' });
      };

      // Directions: OR within the filter.
      await selectOption('board-direction', seeded.dirAId);
      await page.waitForFunction(() => document.querySelectorAll('.showcase-tile').length === 2);
      assert.match(await page.locator('#board-direction').textContent(), /Направление А/);
      await selectOption('board-direction', seeded.dirBId);
      await page.waitForFunction(() => document.querySelectorAll('.showcase-tile').length === 3);
      assert.match(await page.locator('#board-direction').textContent(), /Направления: 2/);

      // Statuses: OR within the filter.
      await selectOption('board-status', 'completed');
      await selectOption('board-status', 'overdue');
      await page.waitForFunction(() => document.querySelectorAll('.showcase-tile').length === 2);
      assert.match(await page.locator('#board-status').textContent(), /Статусы: 2/);
      const filteredNames = await tiles.allTextContents();
      assert.match(filteredNames.join(' '), /Бета завершённый/);
      assert.match(filteredNames.join(' '), /Гамма просроченный/);
      assert.doesNotMatch(filteredNames.join(' '), /Альфа активный/);

      // Assignees: OR within the filter.
      await selectOption('board-assignee', seeded.ivanId);
      await page.waitForFunction(() => document.querySelectorAll('.showcase-tile').length === 1);
      assert.match(await tiles.first().textContent(), /Бета завершённый/);
      await selectOption('board-assignee', seeded.petrId);
      await page.waitForFunction(() => document.querySelectorAll('.showcase-tile').length === 2);
      assert.match(await page.locator('#board-assignee').textContent(), /Исполнители: 2/);

      // Print report reflects the applied filters and is hidden on screen.
      const report = page.locator('.print-report');
      await report.waitFor({ state: 'attached' });
      assert.equal(await report.evaluate((element) => getComputedStyle(element).display), 'none');
      const filterText = normalize(await page.locator('.print-filters').textContent());
      assert.match(filterText, /Направления\s*Направление А, Направление Б/);
      assert.match(filterText, /Статусы\s*Завершено, Просрочено/);
      assert.match(filterText, /Исполнители задач\s*Иванов Иван, Петров Пётр/);
      const reportText = normalize(await report.textContent());
      assert.match(reportText, /Отчёт по портфелю проектов/);
      assert.match(reportText, /Бета завершённый/);
      assert.match(reportText, /Гамма просроченный/);
      assert.doesNotMatch(reportText, /Альфа активный/);
      assert.match(reportText, /Задачи выбранных исполнителей/);
      assert.match(reportText, /Задача Ивана в Бете/);
      assert.match(reportText, /Задача Петра/);
      assert.equal(await page.locator('.print-project').count(), 2);

      await page.evaluate(() => {
        window.__printCalls = 0;
        window.print = () => {
          window.__printCalls += 1;
        };
      });
      await page.getByRole('button', { name: 'Печать в PDF' }).click();
      assert.equal(await page.evaluate(() => window.__printCalls), 1);

      // Emulated print media shows only the report.
      await page.emulateMedia({ media: 'print' });
      assert.equal(await report.evaluate((element) => getComputedStyle(element).display), 'block');
      assert.equal(
        await page.locator('#root').evaluate((element) => getComputedStyle(element).display),
        'none',
      );
      await page.emulateMedia({ media: 'screen' });

      // Task filters inside a project also support multiple statuses/assignees.
      await tiles.filter({ hasText: 'Бета завершённый' }).click();
      await page.locator('.project-hero').waitFor();
      await page.locator('.task-card').first().waitFor();
      assert.equal(await page.locator('.task-card').count(), 2);

      await selectOption('task-status-filter', 'completed');
      await page.waitForFunction(() => document.querySelectorAll('.task-card').length === 1);
      assert.match(await page.locator('.task-card').textContent(), /Задача Петра в Бете/);
      await selectOption('task-status-filter', 'active');
      await page.waitForFunction(() => document.querySelectorAll('.task-card').length === 2);
      assert.match(await page.locator('#task-status-filter').textContent(), /Статусы: 2/);

      await selectOption('task-assignee-filter', seeded.ivanId);
      await page.waitForFunction(() => document.querySelectorAll('.task-card').length === 1);
      assert.match(await page.locator('.task-card').textContent(), /Задача Ивана в Бете/);
      await selectOption('task-assignee-filter', seeded.petrId);
      await page.waitForFunction(() => document.querySelectorAll('.task-card').length === 2);
      assert.match(await page.locator('#task-assignee-filter').textContent(), /Исполнители: 2/);

      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
