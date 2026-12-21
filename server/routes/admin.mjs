import { buildAuditFilter, csvCell, mapAuditRow } from '../audit.mjs';
import { httpError, readJsonBody, sendJson } from '../http.mjs';
import { getAlertRecipients, getMailConfig, parseRecipients, sendMail } from '../mailer.mjs';

export function AdminRoutes(ctx) {
  const {
    db,
    statements,
    nowIso,
    todayIso,
    writeAudit,
    requireAdmin,
    getSystemMetrics,
    runSqliteMaintenance,
    getMailDiagnostics,
    processEmailOutbox,
  } = ctx;
  return async function handleAdminRoutes(req, res, url, method, pathname) {
    if (pathname === '/api/audit' && method === 'GET') {
      requireAdmin(req);
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const filter = buildAuditFilter(url);
      const total =
        db
          .prepare(`SELECT COUNT(*) AS count FROM audit_log ${filter.whereSql}`)
          .get(...filter.params)?.count ?? 0;
      const entries = db
        .prepare(`SELECT * FROM audit_log ${filter.whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
        .all(...filter.params, limit, offset)
        .map(mapAuditRow);
      const actions = db
        .prepare('SELECT DISTINCT action FROM audit_log ORDER BY action')
        .all()
        .map((row) => row.action);
      sendJson(res, 200, { entries, total, limit, offset, actions });
      return;
    }

    if (pathname === '/api/audit/export' && method === 'GET') {
      const auth = requireAdmin(req);
      const format = (url.searchParams.get('format') || 'csv').toLowerCase();
      if (format !== 'csv' && format !== 'json') {
        throw httpError(400, 'Формат экспорта должен быть csv или json');
      }
      const filter = buildAuditFilter(url);
      const entries = db
        .prepare(`SELECT * FROM audit_log ${filter.whereSql} ORDER BY id DESC LIMIT 10000`)
        .all(...filter.params)
        .map(mapAuditRow);
      writeAudit(req, {
        actor: auth.user,
        action: 'audit.exported',
        entityType: 'audit',
        entityName: format,
        summary: `Экспорт журнала аудита (${format.toUpperCase()}, записей: ${entries.length})`,
        details: { format, entries: entries.length },
      });
      const stamp = todayIso();
      res.statusCode = 200;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="showcase-audit-${stamp}.json"`);
        res.end(
          JSON.stringify(
            {
              exportedAt: nowIso(),
              total: entries.length,
              entries,
            },
            null,
            2,
          ),
        );
      } else {
        const header = [
          'createdAt',
          'actorLogin',
          'actorName',
          'action',
          'summary',
          'entityType',
          'entityId',
          'entityName',
          'ip',
          'details',
        ];
        const lines = [header.join(',')];
        for (const entry of entries) {
          lines.push(
            [
              entry.createdAt,
              entry.actorLogin,
              entry.actorName,
              entry.action,
              entry.summary,
              entry.entityType,
              entry.entityId,
              entry.entityName,
              entry.ip,
              JSON.stringify(entry.details ?? {}),
            ]
              .map(csvCell)
              .join(','),
          );
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="showcase-audit-${stamp}.csv"`);
        res.end(`\ufeff${lines.join('\r\n')}\r\n`);
      }
      return;
    }

    if (pathname === '/api/admin/metrics' && method === 'GET') {
      requireAdmin(req);
      sendJson(res, 200, { metrics: getSystemMetrics() });
      return;
    }

    if (pathname === '/api/admin/maintenance/sqlite' && method === 'POST') {
      const auth = requireAdmin(req);
      const body = await readJsonBody(req);
      const result = runSqliteMaintenance({
        forceVacuum: body?.vacuum === true,
        actor: auth.user,
        req,
      });
      sendJson(res, 200, { result, metrics: getSystemMetrics() });
      return;
    }

    /* ── Mail diagnostics (admin only) ────────────────────────── */
    if (pathname === '/api/admin/mail/status' && method === 'GET') {
      requireAdmin(req);
      sendJson(res, 200, { mail: getMailDiagnostics() });
      return;
    }

    if (pathname === '/api/admin/mail/test' && method === 'POST') {
      const auth = requireAdmin(req);
      const body = await readJsonBody(req);
      const requestedTo =
        typeof body.to === 'string' && body.to.trim()
          ? body.to
          : auth.user.email || getAlertRecipients()[0] || '';
      const recipients = parseRecipients(requestedTo);
      if (recipients.length === 0) {
        throw httpError(400, 'Укажите корректный email получателя');
      }
      if (!getMailConfig()) {
        throw httpError(400, 'SMTP не настроен: заполните SMTP_HOST и другие SMTP_* переменные');
      }
      try {
        await sendMail({
          to: recipients,
          subject: 'Проверка почты Витрины проектов',
          text: [
            'Это тестовое письмо из Витрины проектов.',
            'Если вы его получили, SMTP настроен корректно.',
            `Время: ${new Date().toISOString()}`,
          ].join('\n'),
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'mail.test_sent',
          entityType: 'mail',
          entityName: recipients.join(', '),
          summary: `Отправлено тестовое письмо: ${recipients.join(', ')}`,
          details: { recipients },
        });
        sendJson(res, 200, { ok: true, recipients });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        writeAudit(req, {
          actor: auth.user,
          action: 'mail.test_failed',
          entityType: 'mail',
          entityName: recipients.join(', '),
          summary: `Ошибка отправки тестового письма: ${message}`,
          details: { recipients, error: message },
        });
        throw httpError(502, `Не удалось отправить тестовое письмо: ${message}`);
      }
      return;
    }

    if (pathname === '/api/admin/mail/retry' && method === 'POST') {
      const auth = requireAdmin(req);
      const result = statements.resetOutboxAttempts.run();
      const reset = result?.changes ?? 0;
      if (reset > 0) {
        writeAudit(req, {
          actor: auth.user,
          action: 'mail.outbox_retried',
          entityType: 'mail',
          summary: `Очередь писем сброшена для повторной отправки (${reset})`,
          details: { reset },
        });
        const timer = setTimeout(() => {
          void processEmailOutbox();
        }, 50);
        timer.unref?.();
      }
      sendJson(res, 200, { ok: true, reset, mail: getMailDiagnostics() });
      return;
    }
    return false;
  };
}
