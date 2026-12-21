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

async function auditAccessibility(page, screen) {
  const issues = await page.evaluate(() => {
    const problems = [];
    const isVisible = (element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.display !== 'none';
    };
    const isAriaHidden = (element) => Boolean(element.closest('[aria-hidden="true"]'));
    const textOf = (element) => (element?.textContent || '').replace(/\s+/g, ' ').trim();
    const accessibleName = (element) => {
      const ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel?.trim()) return ariaLabel.trim();
      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => textOf(document.getElementById(id)))
          .filter(Boolean)
          .join(' ');
        if (text) return text;
      }
      if (element.id) {
        const label = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
        if (label && textOf(label)) return textOf(label);
      }
      const wrappingLabel = element.closest('label');
      if (wrappingLabel && textOf(wrappingLabel)) return textOf(wrappingLabel);
      const title = element.getAttribute('title');
      if (title?.trim()) return title.trim();
      if (element.tagName === 'IMG' && element.getAttribute('alt')?.trim()) {
        return element.getAttribute('alt').trim();
      }
      const text = textOf(element);
      if (text) return text;
      const imageAlt = element.querySelector('img[alt]')?.getAttribute('alt');
      if (imageAlt?.trim()) return imageAlt.trim();
      return '';
    };

    if (document.documentElement.lang !== 'ru') {
      problems.push('html[lang] должен быть "ru"');
    }

    const selector = 'button, a[href], input:not([type="hidden"]), select, textarea';
    for (const element of document.querySelectorAll(selector)) {
      if (isAriaHidden(element) || !isVisible(element)) continue;
      if (element.disabled) continue;
      if (!accessibleName(element)) {
        problems.push(
          `Нет доступного имени: ${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${element.className ? `.${String(element.className).split(' ').join('.')}` : ''}`,
        );
      }
    }

    for (const image of document.querySelectorAll('img')) {
      if (!image.hasAttribute('alt')) {
        problems.push(`img без alt: ${image.getAttribute('src')?.slice(0, 50) || '(no src)'}`);
      }
    }

    const seenIds = new Set();
    for (const element of document.querySelectorAll('[id]')) {
      if (seenIds.has(element.id)) problems.push(`Дублирующийся id: ${element.id}`);
      seenIds.add(element.id);
    }

    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (!isVisible(dialog)) continue;
      if (dialog.getAttribute('aria-modal') === 'true') {
        const label = accessibleName(dialog);
        if (!label) problems.push('Модальное окно без доступного имени');
      }
    }

    return problems;
  });
  assert.deepEqual(issues, [], `${screen}: проблемы доступности:\n${issues.join('\n')}`);
}

test('UI accessibility: names, labels, duplicate ids and modal focus on key screens', {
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
      await auditAccessibility(page, 'Экран входа');

      await login(page, 'admin', 'admin');
      await page.locator('.workspace-shell').waitFor({ timeout: 15_000 });
      await auditAccessibility(page, 'Пустая витрина');

      await createProject(page, {
        name: 'Доступный проект',
        newDirectionName: 'Доступность',
        customer: 'Заказчик',
      });
      await auditAccessibility(page, 'Страница проекта');

      // Project edit modal: focus moves inside the dialog and stays within it.
      await page.getByRole('button', { name: 'Изменить', exact: true }).click();
      const modal = page.locator('.modal--project');
      await modal.waitFor();
      await page.waitForFunction(() => {
        const dialog = document.querySelector('.modal--project');
        return dialog?.contains(document.activeElement);
      });
      assert.equal(await modal.getAttribute('aria-modal'), 'true');
      await auditAccessibility(page, 'Модалка редактирования проекта');

      // Date picker popover and month/year grids.
      await modal.locator('#project-start').click();
      const datePopover = modal.locator('.date-picker__popover');
      await datePopover.waitFor();
      await auditAccessibility(page, 'Календарь');
      await datePopover.locator('.date-picker__title-button').click();
      await datePopover.locator('.date-picker__month-grid').waitFor();
      await auditAccessibility(page, 'Выбор месяца');
      await datePopover.locator('.date-picker__title-button').click();
      await datePopover.locator('.date-picker__year-grid').waitFor();
      await auditAccessibility(page, 'Выбор года');
      await page.keyboard.press('Escape');
      await datePopover.waitFor({ state: 'detached' });
      await modal.getByRole('button', { name: 'Отмена' }).click();
      await modal.waitFor({ state: 'detached' });

      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();
      await auditAccessibility(page, 'Витрина с проектом');

      await page.getByRole('button', { name: 'Мои проекты и задачи', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Мои проекты и задачи', level: 1 })
        .waitFor({ timeout: 15_000 });
      await auditAccessibility(page, 'Личный кабинет');
      await page.locator('.back-button').click();
      await page.locator('.project-board').waitFor();

      // Multi-select filter popover.
      await page.locator('#board-direction').click();
      await page.locator('.multi-select__popover').waitFor();
      await auditAccessibility(page, 'Фильтр направлений');
      await page.keyboard.press('Escape');

      // Notifications panel and its settings.
      await page.locator('.notifications-menu__trigger').click();
      await page.locator('.notifications-panel').waitFor();
      await auditAccessibility(page, 'Панель уведомлений');
      await page.locator('.notifications-menu__icon-button').click();
      await page.locator('.notifications-settings').waitFor();
      await auditAccessibility(page, 'Настройки уведомлений');
      await page.locator('.notifications-menu__trigger').click();
      await page.locator('.notifications-panel').waitFor({ state: 'detached' });

      // Admin panel with lazy chunk and opened role matrix.
      await page.getByRole('button', { name: 'Админка' }).click();
      await page.getByRole('heading', { name: 'Админка', level: 1 }).waitFor({ timeout: 15_000 });
      await page.locator('.role-matrix summary').click();
      await page.locator('.role-matrix__table').waitFor();
      await auditAccessibility(page, 'Админка');

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
