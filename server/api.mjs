import { sendAlert } from './alerting.mjs';
import { openDatabase, resolveDbPath } from './database.mjs';
import {
  assertSameOrigin,
  clientIp,
  parseTrustProxyConfig,
  sendJson,
  toLocalIsoDate,
} from './http.mjs';
import { ROLE_CAPABILITIES } from './roles.mjs';
import { AdminRoutes } from './routes/admin.mjs';
import { AuthRoutes } from './routes/auth.mjs';
import { BackupRoutes } from './routes/backup.mjs';
import { CommentsRoutes } from './routes/comments.mjs';
import { DirectionsRoutes } from './routes/directions.mjs';
import { NotificationsRoutes } from './routes/notifications.mjs';
import { ProjectsRoutes } from './routes/projects.mjs';
import { FilterPresetsRoutes } from './routes/filter-presets.mjs';
import { TasksRoutes } from './routes/tasks.mjs';
import { TrashRoutes } from './routes/trash.mjs';
import { UsersRoutes } from './routes/users.mjs';
import { createAuthService } from './services/auth.mjs';
import { createMailService } from './services/mail.mjs';
import { createMaintenanceService, envNumber } from './services/maintenance.mjs';
import { createNotificationService, NOTIFICATIONS_LIMIT } from './services/notifications.mjs';
import { createProjectStore } from './services/projects.mjs';
import { createReportsService } from './services/reports.mjs';
import { createStateService } from './services/state.mjs';

const AUDIT_LOG_LIMIT = 10000;
const EMAIL_OUTBOX_MAX_ATTEMPTS = 5;
const EMAIL_OUTBOX_INTERVAL_MS = 10000;
const DEFAULT_NOTIFICATION_RETENTION_DAYS = 90;
const DEFAULT_EMAIL_OUTBOX_RETENTION_DAYS = 30;
const DEFAULT_AUDIT_RETENTION_DAYS = 365;
const DEFAULT_HISTORY_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_TRASH_RETENTION_DAYS = 30;

/**
 * Connect middleware that serves authenticated persistence and auth API.
 * Маршруты и сервисы вынесены в server/routes и server/services.
 */
export function createApiMiddleware(options = {}) {
  const dbPath = resolveDbPath(options.dbPath);
  const { db, statements, nowIso, schemaVersion } = openDatabase(dbPath);

  const proxyConfig = parseTrustProxyConfig();
  const accessLogEnabled = ['1', 'true', 'yes', 'on'].includes(
    String(process.env.ACCESS_LOG || '').toLowerCase(),
  );
  const errorAlertCooldownMs =
    Math.max(0, Number(process.env.ERROR_ALERT_COOLDOWN_SECONDS || 900)) * 1000;
  const metrics = {
    startedAt: Date.now(),
    requests: 0,
    errors4xx: 0,
    errors5xx: 0,
    lastError: null,
  };
  let lastErrorAlertAt = 0;

  const isAdmin = (user) => user.is_admin === 1 || user.role === 'admin';
  const roleOf = (user) => (isAdmin(user) ? 'admin' : user.role);
  const hasCapability = (user, capability) => {
    if (isAdmin(user)) return true;
    return Boolean(ROLE_CAPABILITIES[user.role]?.[capability]);
  };
  const todayIso = () => toLocalIsoDate();

  function userDisplayName(user) {
    if (!user) return '';
    return (
      [user.last_name, user.first_name]
        .map((part) => (part ?? '').trim())
        .filter(Boolean)
        .join(' ') ||
      user.login ||
      user.id ||
      ''
    );
  }

  function writeAudit(req, entry) {
    const actor = entry.actor ?? null;
    const actorId = actor?.id ?? entry.actorId ?? '';
    const actorLogin = actor?.login ?? entry.actorLogin ?? '';
    const actorName = actor ? userDisplayName(actor) : (entry.actorName ?? '');
    statements.insertAudit.run(
      nowIso(),
      actorId,
      actorLogin,
      actorName,
      entry.action,
      entry.entityType ?? '',
      entry.entityId ?? '',
      entry.entityName ?? '',
      entry.summary ?? '',
      JSON.stringify(entry.details ?? {}),
      req ? clientIp(req, proxyConfig) : '',
    );
    statements.trimAudit.run(AUDIT_LOG_LIMIT);
  }

  const { withTransaction, getRevisionValue, bumpRevision, getRevisions } = createStateService({
    db,
    statements,
  });

  const projectStore = createProjectStore({
    statements,
    nowIso,
    todayIso,
    withTransaction,
    bumpRevision,
  });

  const notificationService = createNotificationService({
    statements,
    nowIso,
    bumpRevision,
    loadAllProjects: projectStore.loadAllProjects,
    formatDateIso: projectStore.formatDateIso,
  });

  const mailService = createMailService({
    statements,
    nowIso,
    bumpRevision,
    writeAudit,
    EMAIL_OUTBOX_MAX_ATTEMPTS,
    EMAIL_OUTBOX_INTERVAL_MS,
  });

  const maintenanceService = createMaintenanceService({
    db,
    dbPath,
    statements,
    nowIso,
    metrics,
    writeAudit,
    schemaVersion,
    EMAIL_OUTBOX_MAX_ATTEMPTS,
    DEFAULT_NOTIFICATION_RETENTION_DAYS,
    DEFAULT_EMAIL_OUTBOX_RETENTION_DAYS,
    DEFAULT_AUDIT_RETENTION_DAYS,
    DEFAULT_HISTORY_CLEANUP_INTERVAL_MS,
    DEFAULT_TRASH_RETENTION_DAYS,
  });

  const authService = createAuthService({ statements, proxyConfig });

  const reportsService = createReportsService({
    loadAllProjects: projectStore.loadAllProjects,
    writeAudit,
  });

  const ctx = {
    db,
    dbPath,
    statements,
    nowIso,
    schemaVersion,
    proxyConfig,
    metrics,
    isAdmin,
    roleOf,
    hasCapability,
    todayIso,
    userDisplayName,
    writeAudit,
    withTransaction,
    getRevisionValue,
    bumpRevision,
    getRevisions,
    ...projectStore,
    ...notificationService,
    ...mailService,
    ...maintenanceService,
    ...authService,
    EMAIL_OUTBOX_MAX_ATTEMPTS,
    EMAIL_OUTBOX_INTERVAL_MS,
    NOTIFICATIONS_LIMIT,
    TRASH_RETENTION_DAYS: envNumber('TRASH_RETENTION_DAYS', DEFAULT_TRASH_RETENTION_DAYS),
  };

  const { cleanupHistory, runSqliteMaintenance, getSystemMetrics, historyCleanupIntervalMs } =
    maintenanceService;
  const { processEmailOutbox, processEmailDigests, createAdminAlertNotification } = mailService;
  const { generateDeadlineReminders } = notificationService;
  const { getAuth } = authService;

  cleanupHistory();
  const historyCleanupTimer = setInterval(() => {
    try {
      cleanupHistory();
    } catch (error) {
      console.error('[cleanup] ошибка очистки истории:', error);
    }
  }, historyCleanupIntervalMs);
  historyCleanupTimer.unref?.();

  const reminderIntervalMs = Math.max(60 * 1000, envNumber('REMINDER_INTERVAL_MS', 60 * 60 * 1000));
  try {
    generateDeadlineReminders();
  } catch (error) {
    console.error('[reminders] ошибка генерации напоминаний:', error);
  }
  const reminderTimer = setInterval(() => {
    try {
      generateDeadlineReminders();
    } catch (error) {
      console.error('[reminders] ошибка генерации напоминаний:', error);
    }
  }, reminderIntervalMs);
  reminderTimer.unref?.();

  const outboxTimer = setInterval(() => {
    void processEmailOutbox();
  }, EMAIL_OUTBOX_INTERVAL_MS);
  outboxTimer.unref?.();

  const digestIntervalMs = Math.max(
    60 * 1000,
    envNumber('EMAIL_DIGEST_INTERVAL_MS', 30 * 60 * 1000),
  );
  const digestTimer = setInterval(() => {
    try {
      processEmailDigests();
    } catch (error) {
      console.error('[mail] ошибка формирования дайджеста:', error);
    }
  }, digestIntervalMs);
  digestTimer.unref?.();

  const sqliteMaintenanceIntervalMs = Math.max(
    5 * 60 * 1000,
    envNumber('SQLITE_MAINTENANCE_INTERVAL_MS', 24 * 60 * 60 * 1000),
  );
  const runMaintenanceSafely = () => {
    try {
      runSqliteMaintenance();
    } catch (error) {
      console.error('[sqlite] ошибка планового обслуживания:', error);
    }
  };
  const sqliteMaintenanceFirstTimer = setTimeout(runMaintenanceSafely, 60 * 1000);
  sqliteMaintenanceFirstTimer.unref?.();
  const sqliteMaintenanceTimer = setInterval(runMaintenanceSafely, sqliteMaintenanceIntervalMs);
  sqliteMaintenanceTimer.unref?.();

  const reportIntervalMs = Math.max(
    60 * 1000,
    envNumber('REPORT_INTERVAL_MS', 7 * 24 * 60 * 60 * 1000),
  );
  const reportTimer = setInterval(() => {
    void reportsService.sendPortfolioReport().catch((error) => {
      console.error('[report] ошибка отправки отчёта:', error);
    });
  }, reportIntervalMs);
  reportTimer.unref?.();

  const routeHandlers = [
    AuthRoutes(ctx),
    UsersRoutes(ctx),
    NotificationsRoutes(ctx),
    FilterPresetsRoutes(ctx),
    AdminRoutes(ctx),
    TrashRoutes(ctx),
    BackupRoutes(ctx),
    ProjectsRoutes(ctx),
    TasksRoutes(ctx),
    CommentsRoutes(ctx),
    DirectionsRoutes(ctx),
  ];

  async function handleApi(req, res, url) {
    const method = (req.method || 'GET').toUpperCase();
    const pathname = url.pathname;

    if (pathname === '/api/health' && method === 'GET') {
      try {
        statements.ping.get();
        sendJson(res, 200, {
          ok: true,
          storage: 'sqlite',
          uptimeSeconds: Math.round(process.uptime()),
          timestamp: nowIso(),
        });
      } catch {
        sendJson(res, 503, { ok: false, storage: 'sqlite', error: 'База данных недоступна' });
      }
      return;
    }

    assertSameOrigin(req);

    for (const handler of routeHandlers) {
      const result = await handler(req, res, url, method, pathname);
      if (result !== false) return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }

  function reportServerError(req, url, error, status) {
    const message = error instanceof Error ? error.message : String(error);
    metrics.lastError = {
      time: nowIso(),
      status,
      method: req.method,
      path: url.pathname,
      message: message.slice(0, 300),
    };
    try {
      createAdminAlertNotification(
        'Ошибка сервера',
        `${status} ${req.method} ${url.pathname}: ${message.slice(0, 200)}`,
      );
      writeAudit(null, {
        actorLogin: 'system',
        action: 'server.error',
        entityType: 'api',
        entityName: `${req.method} ${url.pathname}`,
        summary: `Ошибка сервера ${status}: ${req.method} ${url.pathname}`,
        details: {
          method: req.method,
          path: url.pathname,
          status,
          error: message.slice(0, 500),
        },
      });
    } catch {
      // alerting/audit must never mask the original server error
    }
    if (Date.now() - lastErrorAlertAt >= errorAlertCooldownMs) {
      lastErrorAlertAt = Date.now();
      void sendAlert({
        subject: `Ошибка сервера ${status}: ${req.method} ${url.pathname}`,
        text: [
          'В API «Витрины проектов» произошла ошибка 5xx.',
          `Метод: ${req.method}`,
          `Путь: ${url.pathname}`,
          `Статус: ${status}`,
          `Ошибка: ${message}`,
          `Время: ${new Date().toISOString()}`,
        ].join('\n'),
      }).catch((alertError) => {
        console.error(
          `Не удалось отправить алерт об ошибке сервера: ${alertError instanceof Error ? alertError.message : String(alertError)}`,
        );
      });
    }
  }

  const middleware = async (req, res, next) => {
    const rawUrl = req.url || '/';
    if (!rawUrl.startsWith('/api/')) {
      next();
      return;
    }
    let url;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Bad request' });
      return;
    }
    const startedAt = process.hrtime.bigint();
    res.once('finish', () => {
      const statusCode = res.statusCode;
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      metrics.requests += 1;
      if (statusCode >= 500) metrics.errors5xx += 1;
      else if (statusCode >= 400) metrics.errors4xx += 1;
      if (accessLogEnabled) {
        console.log(
          JSON.stringify({
            type: 'access',
            time: nowIso(),
            method: req.method,
            path: url.pathname,
            status: statusCode,
            durationMs: Math.round(durationMs * 10) / 10,
            ip: clientIp(req, proxyConfig),
          }),
        );
      }
    });
    try {
      await handleApi(req, res, url);
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500;
      if (status >= 500) {
        console.error(`[api] ${req.method} ${req.url}:`, error);
        reportServerError(req, url, error, status);
      }
      if (status === 403 || status === 400) {
        try {
          const auth = getAuth(req);
          const message = error instanceof Error ? error.message : String(error);
          writeAudit(req, {
            actor: auth?.user ?? null,
            actorLogin: auth?.user?.login ?? '',
            action: status === 403 ? 'security.access_denied' : 'validation.error',
            entityType: 'api',
            entityName: `${req.method} ${url.pathname}`,
            summary:
              status === 403
                ? `Доступ запрещён: ${req.method} ${url.pathname}`
                : `Ошибка валидации: ${req.method} ${url.pathname}`,
            details: {
              method: req.method,
              path: url.pathname,
              status,
              error: message.slice(0, 300),
            },
          });
        } catch {
          // audit logging must never mask the original API error
        }
      }
      const headers = {};
      if (status === 429 && error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      sendJson(
        res,
        status,
        {
          error: error instanceof Error ? error.message : 'Server error',
          ...(error?.extra && typeof error.extra === 'object' ? error.extra : {}),
        },
        headers,
      );
    }
  };

  middleware.close = () => {
    clearInterval(outboxTimer);
    clearInterval(historyCleanupTimer);
    clearInterval(reminderTimer);
    clearInterval(digestTimer);
    clearTimeout(sqliteMaintenanceFirstTimer);
    clearInterval(sqliteMaintenanceTimer);
    clearInterval(reportTimer);
    db.close();
  };
  middleware.db = db;
  middleware.cleanupHistory = cleanupHistory;
  middleware.processEmailOutbox = processEmailOutbox;
  middleware.processEmailDigests = processEmailDigests;
  middleware.generateDeadlineReminders = generateDeadlineReminders;
  middleware.metrics = getSystemMetrics;
  middleware.runSqliteMaintenance = runSqliteMaintenance;
  middleware.buildPortfolioReport = reportsService.buildPortfolioReport;
  middleware.sendPortfolioReport = reportsService.sendPortfolioReport;
  return middleware;
}
