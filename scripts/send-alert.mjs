import { sendAlert } from '../server/alerting.mjs';

const [subjectArg, ...textParts] = process.argv.slice(2);
const subject = String(subjectArg || '').trim();
if (!subject) {
  console.error('Использование: node scripts/send-alert.mjs "<тема>" ["<текст>"]');
  process.exit(1);
}
const text = textParts.join(' ').trim() || subject;
try {
  const result = await sendAlert({ subject, text });
  if (result.sent) {
    console.log(`Алерт отправлен: ${result.recipients?.join(', ') ?? ''}`);
  } else {
    console.log(`Алерт пропущен: ${result.reason ?? 'алертинг не настроен'}`);
  }
} catch (error) {
  console.error(
    `Не удалось отправить алерт: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
