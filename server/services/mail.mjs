import { randomUUID } from 'node:crypto';
import { sendAlert } from '../alerting.mjs';
import { renderDigestEmail } from '../emailTemplates.mjs';
import { getAlertRecipients, getMailConfig, isMailConfigured, sendMail } from '../mailer.mjs';
import { parseRetryBackoffSeconds } from '../notifications.mjs';

export function createMailService({
  statements,
  nowIso,
  bumpRevision,
  writeAudit,
  EMAIL_OUTBOX_MAX_ATTEMPTS,
  EMAIL_OUTBOX_INTERVAL_MS,
}) {
  const emailRetryBackoffSeconds = parseRetryBackoffSeconds(
    process.env.EMAIL_RETRY_BACKOFF_SECONDS,
  );

  function getOutboxRetryDelayMs(attemptsAfterFailure) {
    const index = Math.min(
      Math.max(attemptsAfterFailure - 1, 0),
      emailRetryBackoffSeconds.length - 1,
    );
    return (emailRetryBackoffSeconds[index] ?? 60) * 1000;
  }

  function createAdminAlertNotification(title, message) {
    const admins = statements.listAdminUsers.all();
    if (admins.length === 0) return 0;
    const createdAt = nowIso();
    for (const admin of admins) {
      statements.insertNotification.run(
        `notification-${randomUUID()}`,
        admin.id,
        'alert',
        title,
        message,
        '',
        '',
        'system',
        createdAt,
      );
    }
    bumpRevision('notifications_revision');
    return admins.length;
  }

  function notifyAdminsAboutOutboxFailure(item, errorMessage, attempts) {
    const admins = statements.listAdminUsers.all();
    if (admins.length === 0) return;
    const title = 'Письмо не отправлено';
    const message = `Не удалось отправить письмо на ${item.to_email} («${item.subject}») после ${attempts} попыток: ${errorMessage.slice(0, 200)}`;
    createAdminAlertNotification(title, message);
    writeAudit(null, {
      actorLogin: 'system',
      action: 'mail.outbox_failed',
      entityType: 'mail',
      entityId: item.id,
      entityName: item.to_email,
      summary: `Письмо не отправлено после ${attempts} попыток: ${item.to_email}`,
      details: {
        outboxId: item.id,
        to: item.to_email,
        subject: item.subject,
        attempts,
        error: errorMessage,
      },
    });
    void sendAlert({
      subject: 'Письмо не отправлено',
      text: [
        'Очередь писем «Витрины проектов» исчерпала попытки отправки.',
        `Получатель: ${item.to_email}`,
        `Тема: ${item.subject}`,
        `Попыток: ${attempts}`,
        `Ошибка: ${errorMessage}`,
        `Время: ${new Date().toISOString()}`,
      ].join('\n'),
    })
      .then((result) => {
        if (result.sent) console.error('Алерт о письме отправлен по почте.');
      })
      .catch((alertError) => {
        console.error(
          `Не удалось отправить алерт о письме: ${alertError instanceof Error ? alertError.message : String(alertError)}`,
        );
      });
  }

  let outboxBusy = false;
  async function processEmailOutbox() {
    if (outboxBusy || !isMailConfigured()) return;
    outboxBusy = true;
    try {
      const pending = statements.listPendingOutbox.all(EMAIL_OUTBOX_MAX_ATTEMPTS, nowIso());
      for (const item of pending) {
        try {
          await sendMail({
            to: item.to_email,
            subject: item.subject,
            text: item.text,
            html: item.html || '',
          });
          statements.markOutboxSent.run(nowIso(), item.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const attemptsAfterFailure = (Number(item.attempts) || 0) + 1;
          const finalFailed = attemptsAfterFailure >= EMAIL_OUTBOX_MAX_ATTEMPTS;
          const nextAttemptAt = finalFailed
            ? ''
            : new Date(Date.now() + getOutboxRetryDelayMs(attemptsAfterFailure)).toISOString();
          statements.markOutboxFailed.run(message.slice(0, 500), nextAttemptAt, item.id);
          console.error(
            `[mail] не удалось отправить письмо на ${item.to_email} (попытка ${attemptsAfterFailure}/${EMAIL_OUTBOX_MAX_ATTEMPTS}): ${message}`,
          );
          if (finalFailed) {
            notifyAdminsAboutOutboxFailure(item, message, attemptsAfterFailure);
          }
        }
      }
    } finally {
      outboxBusy = false;
    }
  }

  function processEmailDigests() {
    if (!isMailConfigured()) return 0;
    const appUrl = String(process.env.APP_URL || '')
      .trim()
      .replace(/\/+$/, '');
    let queued = 0;
    for (const row of statements.listDigestUserIds.all()) {
      const user = statements.getUserById.get(row.user_id);
      if (!user?.email) continue;
      const items = statements.listDigestItemsByUser.all(row.user_id);
      if (items.length === 0) continue;
      const digest = renderDigestEmail({
        items: items.map((item) => ({
          title: item.title,
          message: item.message,
          createdAt: item.created_at,
        })),
        appUrl,
      });
      const createdAt = nowIso();
      statements.insertOutbox.run(
        `mail-${randomUUID()}`,
        user.email,
        `[Витрина проектов] ${digest.subject}`,
        digest.text,
        digest.html,
        createdAt,
      );
      statements.deleteDigestItemsByUser.run(row.user_id);
      queued += 1;
    }
    return queued;
  }

  function getMailDiagnostics() {
    const config = getMailConfig();
    const recent = statements.listRecentOutbox.all(15).map((row) => ({
      id: row.id,
      to: row.to_email,
      subject: row.subject,
      createdAt: row.created_at,
      sentAt: row.sent_at ?? null,
      attempts: row.attempts,
      lastError: row.last_error ?? '',
      nextAttemptAt: row.next_attempt_at ?? '',
      status: row.sent_at
        ? 'sent'
        : row.attempts >= EMAIL_OUTBOX_MAX_ATTEMPTS
          ? 'failed'
          : 'pending',
    }));
    return {
      configured: Boolean(config),
      host: config?.host ?? '',
      port: config?.port ?? null,
      secure: config?.secure ?? false,
      from: config?.from ?? '',
      user: config?.user ?? '',
      rejectUnauthorized: config?.rejectUnauthorized ?? true,
      requireTls: config?.requireTls ?? true,
      alertRecipients: getAlertRecipients(),
      appUrl: String(process.env.APP_URL || ''),
      outboxIntervalSeconds: EMAIL_OUTBOX_INTERVAL_MS / 1000,
      outbox: {
        pending: statements.countPendingOutbox.get(EMAIL_OUTBOX_MAX_ATTEMPTS)?.count ?? 0,
        failed: statements.countFailedOutbox.get(EMAIL_OUTBOX_MAX_ATTEMPTS)?.count ?? 0,
        sent: statements.countSentOutbox.get()?.count ?? 0,
        digestQueued: statements.countDigestItems.get()?.count ?? 0,
        items: recent,
      },
    };
  }

  return {
    processEmailOutbox,
    processEmailDigests,
    createAdminAlertNotification,
    getMailDiagnostics,
  };
}
