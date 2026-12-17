import fs from 'node:fs';
import path from 'node:path';
import {
  isAlertingConfigured,
  loadAlertState,
  saveAlertState,
  sendAlert,
} from '../server/alerting.mjs';

const backupDir = path.resolve(
  process.env.BACKUP_DIR || process.env.SHOWCASE_BACKUP_DIR || 'data/backups',
);
const prefix = process.env.BACKUP_FILE_PREFIX || 'backup';
const maxAgeHours = Math.max(1, Number(process.env.BACKUP_MAX_AGE_HOURS || 36));
const cooldownMs = Math.max(0, Number(process.env.ALERT_COOLDOWN_SECONDS || 900)) * 1000;
const statePath = path.resolve(process.env.ALERT_STATE_FILE || 'data/alert-state.json');
const alertingEnabled = isAlertingConfigured();
const stateKey = `backup-age:${backupDir}`;
const state = loadAlertState(statePath);
const entry = state[stateKey] && typeof state[stateKey] === 'object' ? state[stateKey] : {};
let stateChanged = false;

function findLatestBackup() {
  if (!fs.existsSync(backupDir)) return null;
  let latest = null;
  for (const file of fs.readdirSync(backupDir)) {
    if (!file.startsWith(`${prefix}-`) || !file.endsWith('.sqlite')) continue;
    const filePath = path.join(backupDir, file);
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) continue;
      if (!latest || stat.mtimeMs > latest.mtimeMs) {
        latest = { file, filePath, mtimeMs: stat.mtimeMs, size: stat.size };
      }
    } catch {
      // ignore unreadable files
    }
  }
  return latest;
}

const latest = findLatestBackup();
const now = Date.now();
let errorMessage = '';

if (!latest) {
  errorMessage = `Резервные копии не найдены в ${backupDir} (шаблон ${prefix}-*.sqlite)`;
} else {
  const ageHours = (now - latest.mtimeMs) / (60 * 60 * 1000);
  if (ageHours > maxAgeHours) {
    errorMessage = `Последняя резервная копия устарела: ${latest.file} (возраст ${ageHours.toFixed(1)} ч, допустимо ${maxAgeHours} ч)`;
  } else {
    console.log(
      `OK backup ${latest.file} (возраст ${ageHours.toFixed(1)} ч, размер ${latest.size} байт)`,
    );
  }
}

if (errorMessage) {
  console.error(`Backup check failed for ${backupDir}: ${errorMessage}`);
  if (alertingEnabled) {
    const lastAlertAt = entry.lastAlertAt ? Date.parse(entry.lastAlertAt) : 0;
    const canAlert = !lastAlertAt || now - lastAlertAt >= cooldownMs;
    if (canAlert) {
      try {
        const result = await sendAlert({
          subject: 'Проблема с резервными копиями базы данных',
          text: [
            'Проверка свежести резервных копий «Витрины проектов» не прошла.',
            `Каталог копий: ${backupDir}`,
            `Шаблон файлов: ${prefix}-*.sqlite`,
            `Максимальный возраст: ${maxAgeHours} ч`,
            `Проблема: ${errorMessage}`,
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
} else if (entry.failing) {
  if (alertingEnabled) {
    try {
      const result = await sendAlert({
        subject: 'Резервные копии базы данных в порядке',
        text: [
          'Резервные копии «Витрины проектов» снова свежие.',
          `Каталог копий: ${backupDir}`,
          latest ? `Последняя копия: ${latest.file}` : '',
          `Время: ${new Date().toISOString()}`,
        ]
          .filter(Boolean)
          .join('\n'),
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

if (stateChanged && (alertingEnabled || (statePath && Object.keys(state).length > 0))) {
  state[stateKey] = entry;
  saveAlertState(statePath, state);
}
