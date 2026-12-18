import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startPreviewServer() {
  const port = await getFreePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-e2e-'));
  const dbPath = path.join(dir, 'showcase.sqlite');
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', SHOWCASE_DB_PATH: dbPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early:\n${output}`);
    }
    try {
      const response = await fetch(`${url}api/health`);
      if (response.ok) {
        await response.text();
        break;
      }
    } catch {
      // still starting
    }
    await sleep(150);
  }
  if (Date.now() >= deadline) throw new Error(`Server did not start:\n${output}`);

  return {
    url,
    dbPath,
    async close() {
      if (child.exitCode === null) {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            child.kill('SIGKILL');
            resolve();
          }, 3000);
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
          child.kill('SIGTERM');
        });
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === 'win32' && 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    process.platform === 'win32' &&
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.platform === 'win32' &&
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

export async function launchBrowser() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error(
      'Chrome/Chromium не найден. Установите браузер или задайте переменную CHROME_PATH.',
    );
  }
  return chromium.launch({
    executablePath,
    headless: true,
    args: process.platform === 'linux' ? ['--no-sandbox'] : [],
  });
}

export async function runWithRetry(fn, attempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        console.error(
          `[e2e] попытка ${attempt}/${attempts} не удалась: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  throw lastError;
}

export function watchPageErrors(page, errors) {
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (
      /Failed to load resource: the server responded with a status of (400|401|403|409)/.test(
        message.text(),
      )
    ) {
      return;
    }
    errors.push(`console: ${message.text()}`);
  });
}

export async function login(page, loginName, password) {
  await page.locator('#login').fill(loginName);
  await page.locator('#password').fill(password);
  await page.locator('button[type="submit"]').click();
}

export async function logout(page) {
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.locator('.login-card').waitFor({ timeout: 15_000 });
}

export async function createUserInAdmin(
  page,
  { login: loginName, password, lastName, firstName, role = 'developer', email = '' },
) {
  await page.locator('#admin-user-last-name').fill(lastName);
  await page.locator('#admin-user-first-name').fill(firstName);
  if (email) await page.locator('#admin-user-email').fill(email);
  await page.locator('#admin-user-login').fill(loginName);
  await page.locator('#admin-user-password').fill(password);
  await page.locator('#admin-user-role').selectOption(role);
  const before = await page.locator('.users-list .user-row').count();
  await page.getByRole('button', { name: 'Создать пользователя' }).click();
  await page.waitForFunction(
    (count) => document.querySelectorAll('.users-list .user-row').length === count + 1,
    before,
  );
}

export async function createProject(
  page,
  { name, customer = '', ownerLabel = '', newDirectionName = '' },
) {
  await page.getByRole('button', { name: 'Добавить проект', exact: true }).first().click();
  const dialog = page.locator('.modal');
  await dialog.waitFor();
  await dialog.locator('#project-name').fill(name);
  if (customer) await dialog.locator('#project-customer').fill(customer);
  if (await dialog.locator('.direction-creator').count()) {
    await dialog.locator('#new-direction-name').fill(newDirectionName || 'Разработка');
    await dialog
      .locator('.direction-creator')
      .getByRole('button', { name: 'Добавить', exact: true })
      .click();
    await dialog.locator('.direction-creator').waitFor({ state: 'detached', timeout: 10_000 });
  } else {
    await dialog.locator('.category-chip').first().click();
  }
  if (ownerLabel) {
    const ownerValue = await dialog
      .locator('#project-owner option')
      .filter({ hasText: ownerLabel })
      .getAttribute('value');
    if (!ownerValue) throw new Error(`Владелец «${ownerLabel}» не найден`);
    await dialog.locator('#project-owner').selectOption(ownerValue);
  }
  await dialog.getByRole('button', { name: 'Создать проект' }).click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  await page.getByRole('heading', { name, level: 1 }).waitFor();
}
