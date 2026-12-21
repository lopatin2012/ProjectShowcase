import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  launchBrowser,
  login,
  runWithRetry,
  startPreviewServer,
  watchPageErrors,
} from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINES_PATH = path.join(ROOT, 'tests', 'e2e', 'visual-baselines.json');
const GRID_COLUMNS = 16;
const GRID_ROWS = 9;
const MEAN_DIFF_THRESHOLD = 10;
const STRONG_DIFF_THRESHOLD = 35;
const MAX_STRONG_DIFF_RATIO = 0.08;

async function captureSignature(page, pngBuffer) {
  return page.evaluate(
    async ({ dataUrl, columns, rows }) => {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = columns;
      canvas.height = rows;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, columns, rows);
      const pixels = context.getImageData(0, 0, columns, rows).data;
      const result = [];
      for (let index = 0; index < pixels.length; index += 4) {
        result.push(pixels[index], pixels[index + 1], pixels[index + 2]);
      }
      return result;
    },
    {
      dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
      columns: GRID_COLUMNS,
      rows: GRID_ROWS,
    },
  );
}

function compareSignatures(actual, expected) {
  if (actual.length !== expected.length) {
    return { meanDiff: Number.POSITIVE_INFINITY, strongDiffRatio: 1 };
  }
  let totalDiff = 0;
  let strongCount = 0;
  for (let index = 0; index < actual.length; index += 1) {
    const diff = Math.abs(actual[index] - expected[index]);
    totalDiff += diff;
    if (diff > STRONG_DIFF_THRESHOLD) strongCount += 1;
  }
  return {
    meanDiff: totalDiff / actual.length,
    strongDiffRatio: strongCount / actual.length,
  };
}

test('UI visual regression: board, project detail and project modal', {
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

      await page.evaluate(async () => {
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
        const direction = (
          await post('/api/directions', { name: 'Визуальный раздел', colorId: 'blue' })
        ).direction;
        const first = (
          await post('/api/projects', {
            name: 'Стабильный проект',
            categoryId: direction.id,
            description: 'Фиксированные данные для визуальной регрессии.',
            startDate: '2026-01-10',
            endDate: '2026-03-20',
            importance: 7,
            ownerId: 'admin',
            customer: 'Заказчик',
            memberIds: ['admin'],
          })
        ).project;
        await post(`/api/projects/${first.id}/tasks`, {
          expectedVersion: first.version,
          parentTaskId: null,
          task: {
            title: 'Проверить визуальный макет',
            description: 'Задача с фиксированными датами.',
            baseCost: 3,
            startDate: '2026-01-10',
            endDate: '2026-02-10',
            completed: true,
            assigneeIds: ['admin'],
          },
        });
        await post('/api/projects', {
          name: 'Второй проект',
          categoryId: direction.id,
          description: 'Второй блок для стабильной сетки.',
          startDate: '2026-02-01',
          endDate: '2026-04-15',
          importance: 5,
          ownerId: 'admin',
          customer: '',
          memberIds: ['admin'],
        });
      });

      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.showcase-tile').first().waitFor({ timeout: 15_000 });
      await page.addStyleTag({
        content:
          '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }',
      });
      await page.evaluate(() => document.fonts.ready);
      await page.locator('#board-period').selectOption('all');
      await page.waitForFunction(() => document.querySelectorAll('.showcase-tile').length === 2);
      await page.waitForTimeout(100);

      const signatures = {};
      signatures.board = await captureSignature(page, await page.screenshot({ type: 'png' }));

      await page.locator('.showcase-tile').filter({ hasText: 'Стабильный проект' }).click();
      await page.getByRole('heading', { name: 'Стабильный проект', level: 1 }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(100);
      signatures.detail = await captureSignature(page, await page.screenshot({ type: 'png' }));

      await page.getByRole('button', { name: 'Изменить', exact: true }).click();
      await page.locator('.modal--project').waitFor();
      await page.waitForTimeout(100);
      signatures.modal = await captureSignature(page, await page.screenshot({ type: 'png' }));

      const updating = process.env.UPDATE_VISUAL_BASELINES === '1';
      const baselines = fs.existsSync(BASELINES_PATH)
        ? JSON.parse(fs.readFileSync(BASELINES_PATH, 'utf8'))
        : {};
      if (updating) {
        for (const [name, signature] of Object.entries(signatures)) {
          baselines[name] = signature;
        }
        fs.writeFileSync(BASELINES_PATH, `${JSON.stringify(baselines, null, 2)}\n`, 'utf8');
      } else {
        for (const [name, signature] of Object.entries(signatures)) {
          assert.ok(
            baselines[name],
            `Нет визуального эталона «${name}». Запустите с UPDATE_VISUAL_BASELINES=1`,
          );
          const { meanDiff, strongDiffRatio } = compareSignatures(signature, baselines[name]);
          assert.ok(
            meanDiff <= MEAN_DIFF_THRESHOLD && strongDiffRatio <= MAX_STRONG_DIFF_RATIO,
            `Визуальная регрессия «${name}»: meanDiff=${meanDiff.toFixed(2)}, strongDiffRatio=${strongDiffRatio.toFixed(3)}`,
          );
        }
      }

      assert.deepEqual(errors, [], `no page errors: ${errors.join('\n')}`);
      await context.close();
    } finally {
      await browser.close();
      await server.close();
    }
  }, 2);
});
