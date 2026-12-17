import fs from 'node:fs';
import path from 'node:path';
import { getAlertRecipients, getMailConfig, sendAlertEmail } from './mailer.mjs';

export function isAlertingConfigured(env = process.env) {
  return Boolean(getMailConfig(env) && getAlertRecipients(env).length > 0);
}

export function loadAlertState(filePath) {
  if (!filePath) return {};
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveAlertState(filePath, state) {
  if (!filePath) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch (error) {
    console.error(
      'Не удалось сохранить состояние алертов:',
      error instanceof Error ? error.message : error,
    );
  }
}

export async function sendAlert({ subject, text, env = process.env }) {
  if (!isAlertingConfigured(env)) return { sent: false, reason: 'Алертинг по почте не настроен' };
  return sendAlertEmail({ subject, text, env });
}
