import fs from 'node:fs';
import path from 'node:path';
import {
  isAlertingConfigured,
  loadAlertState,
  saveAlertState,
  sendAlert,
} from '../server/alerting.mjs';

const dbPath = path.resolve(process.env.SHOWCASE_DB_PATH || 'data/showcase.sqlite');
const maxDbSizeMb = Math.max(1, Number(process.env.DB_MAX_SIZE_MB || 500));
const minDiskFreeMb = Math.max(0, Number(process.env.DISK_MIN_FREE_MB || 1024));
const diskPath = path.resolve(process.env.DISK_PATH || path.dirname(dbPath));
const cooldownMs = Math.max(0, Number(process.env.ALERT_COOLDOWN_SECONDS || 900)) * 1000;
const statePath = path.resolve(process.env.ALERT_STATE_FILE || 'data/alert-state.json');
const alertingEnabled = isAlertingConfigured();
const stateKey = `system:${dbPath}`;
const state = loadAlertState(statePath);
const entry = state[stateKey] && typeof state[stateKey] === 'object' ? state[stateKey] : {};
let stateChanged = false;

const sizeOf = (filePath) => {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
};

const problems = [];
if (!fs.existsSync(dbPath)) {
  problems.push(`База данных не найдена: ${dbPath}`);
} else {
  const dbSize = sizeOf(dbPath) + sizeOf(`${dbPath}-wal`) + sizeOf(`${dbPath}-shm`);
  const maxDbBytes = maxDbSizeMb * 1024 * 1024;
  if (dbSize > maxDbBytes) {
    problems.push(
      `Размер БД ${(dbSize / (1024 * 1024)).toFixed(1)} МБ превышает лимит ${maxDbSizeMb} МБ`,
    );
  }
}

let diskInfo = 'проверка диска недоступна';
if (minDiskFreeMb > 0) {
  try {
    const stats = fs.statfsSync(diskPath);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    const freeMb = freeBytes / (1024 * 1024);
    diskInfo = `свободно ${freeMb.toFixed(0)} МБ на ${diskPath}`;
    if (freeMb < minDiskFreeMb) {
      problems.push(
        `Мало свободного места на ${diskPath}: ${freeMb.toFixed(0)} МБ < ${minDiskFreeMb} МБ`,
      );
    }
  } catch (error) {
    diskInfo = `проверка диска недоступна: ${error instanceof Error ? error.message : String(error)}`;
  }
}

const now = Date.now();
if (problems.length > 0) {
  const errorMessage = problems.join('; ');
  console.error(`System check failed: ${errorMessage}`);
  if (alertingEnabled) {
    const lastAlertAt = entry.lastAlertAt ? Date.parse(entry.lastAlertAt) : 0;
    if (!lastAlertAt || now - lastAlertAt >= cooldownMs) {
      try {
        const result = await sendAlert({
          subject: 'Проблема с системными ресурсами',
          text: [
            'Проверка ресурсов «Витрины проектов» не прошла.',
            `База/каталог: ${dbPath}`,
            `Диск: ${diskInfo}`,
            `Проблемы: ${errorMessage}`,
            `Время: ${new Date().toISOString()}`,
          ].join('\n'),
        });
        if (result.sent) {
          console.error('Алерт отправлен по почте.');
          entry.lastAlertAt = new Date().toISOString();
          entry.failing = true;
          stateChanged = true;
        }
      } catch (alertError) {
        console.error(
          `Не удалось отправить алерт: ${alertError instanceof Error ? alertError.message : String(alertError)}`,
        );
      }
    }
  }
  if (!entry.failing) {
    entry.failing = true;
    stateChanged = true;
  }
  process.exitCode = 1;
} else {
  const dbSizeMb = (
    (sizeOf(dbPath) + sizeOf(`${dbPath}-wal`) + sizeOf(`${dbPath}-shm`)) /
    (1024 * 1024)
  ).toFixed(1);
  console.log(`OK system db=${dbSizeMb} МБ (лимит ${maxDbSizeMb} МБ), ${diskInfo}`);
  if (entry.failing) {
    if (alertingEnabled) {
      try {
        const result = await sendAlert({
          subject: 'Системные ресурсы в порядке',
          text: [
            'Проверка ресурсов «Витрины проектов» снова проходит.',
            `База/каталог: ${dbPath}`,
            `Диск: ${diskInfo}`,
            `Время: ${new Date().toISOString()}`,
          ].join('\n'),
        });
        if (result.sent) console.log('Письмо о восстановлении отправлено.');
      } catch (alertError) {
        console.error(
          `Не удалось отправить письмо о восстановлении: ${alertError instanceof Error ? alertError.message : String(alertError)}`,
        );
      }
    }
    entry.failing = false;
    entry.lastRecoveredAt = new Date().toISOString();
    stateChanged = true;
  }
}

if (stateChanged && (alertingEnabled || Object.keys(state).length > 0)) {
  state[stateKey] = entry;
  saveAlertState(statePath, state);
}
