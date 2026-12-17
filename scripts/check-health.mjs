import path from 'node:path';
import {
  isAlertingConfigured,
  loadAlertState,
  saveAlertState,
  sendAlert,
} from '../server/alerting.mjs';

const url = process.env.HEALTHCHECK_URL || 'http://127.0.0.1:4173/api/health';
const timeoutMs = Number(process.env.HEALTHCHECK_TIMEOUT_MS || 5000);
const cooldownMs = Math.max(0, Number(process.env.ALERT_COOLDOWN_SECONDS || 900)) * 1000;
const statePath = path.resolve(process.env.ALERT_STATE_FILE || 'data/alert-state.json');
const alertingEnabled = isAlertingConfigured();
const state = loadAlertState(statePath);
const entry = state[url] && typeof state[url] === 'object' ? state[url] : {};
let stateChanged = false;

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), timeoutMs);
let errorMessage = '';
let payload = null;

try {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: controller.signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (payload && payload.ok === false) {
    throw new Error(`Health endpoint returned ok=false: ${text.slice(0, 200)}`);
  }
} catch (error) {
  errorMessage = error instanceof Error ? error.message : String(error);
} finally {
  clearTimeout(timer);
}

if (errorMessage) {
  console.error(`Health check failed for ${url}: ${errorMessage}`);
  if (alertingEnabled) {
    const lastAlertAt = entry.lastAlertAt ? Date.parse(entry.lastAlertAt) : 0;
    const canAlert = !lastAlertAt || Date.now() - lastAlertAt >= cooldownMs;
    if (canAlert) {
      try {
        const result = await sendAlert({
          subject: `Health check failed: ${url}`,
          text: [
            'Проверка доступности «Витрины проектов» не прошла.',
            `URL: ${url}`,
            `Ошибка: ${errorMessage}`,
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
  console.log(`OK ${url} (${payload?.storage ?? 'healthy'})`);
  if (entry.failing) {
    if (alertingEnabled) {
      try {
        const result = await sendAlert({
          subject: `Health check recovered: ${url}`,
          text: [
            'Доступность «Витрины проектов» восстановлена.',
            `URL: ${url}`,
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

if (stateChanged && (alertingEnabled || (statePath && Object.keys(state).length > 0))) {
  state[url] = entry;
  saveAlertState(statePath, state);
}
