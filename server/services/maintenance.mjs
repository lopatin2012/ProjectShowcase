import fs from 'node:fs';
import path from 'node:path';

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export { envNumber };

export function createMaintenanceService({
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
}) {
  const notificationRetentionDays = envNumber(
    'NOTIFICATION_RETENTION_DAYS',
    DEFAULT_NOTIFICATION_RETENTION_DAYS,
  );
  const emailOutboxRetentionDays = envNumber(
    'EMAIL_OUTBOX_RETENTION_DAYS',
    DEFAULT_EMAIL_OUTBOX_RETENTION_DAYS,
  );
  const auditRetentionDays = envNumber('AUDIT_RETENTION_DAYS', DEFAULT_AUDIT_RETENTION_DAYS);
  const trashRetentionDays = envNumber('TRASH_RETENTION_DAYS', DEFAULT_TRASH_RETENTION_DAYS ?? 30);
  const historyCleanupIntervalMs = Math.max(
    1000,
    envNumber('HISTORY_CLEANUP_INTERVAL_MS', DEFAULT_HISTORY_CLEANUP_INTERVAL_MS),
  );

  function cleanupHistory(now = new Date()) {
    const nowMs = now.getTime();
    const cutoff = (days) => new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
    const nowIsoValue = now.toISOString();
    statements.deleteExpiredSessions.run(nowIsoValue);
    statements.deleteExpiredLoginAttempts.run(nowIsoValue);
    statements.deleteOrphanNotifications.run();
    statements.deleteOldNotificationDedupe.run(cutoff(30));
    if (notificationRetentionDays > 0) {
      statements.deleteOldNotifications.run(cutoff(notificationRetentionDays));
    }
    if (emailOutboxRetentionDays > 0) {
      statements.deleteOldSentOutbox.run(cutoff(emailOutboxRetentionDays));
      statements.deleteOldFailedOutbox.run(
        EMAIL_OUTBOX_MAX_ATTEMPTS,
        cutoff(emailOutboxRetentionDays),
      );
      statements.deleteOldDigestItems.run(cutoff(emailOutboxRetentionDays));
    }
    if (auditRetentionDays > 0) {
      statements.deleteOldAudit.run(cutoff(auditRetentionDays));
    }
    if (trashRetentionDays > 0) {
      statements.purgeDeletedTasksBefore.run(cutoff(trashRetentionDays));
      statements.purgeDeletedProjectsBefore.run(cutoff(trashRetentionDays));
    }
    statements.deleteOrphanProjectAttachments.run(cutoff(1));
  }

  function runSqliteMaintenance({ forceVacuum = false, actor = null, req = null } = {}) {
    const fileSize = (filePath) => {
      try {
        return fs.statSync(filePath).size;
      } catch {
        return 0;
      }
    };
    const startedAt = new Date();
    const beforeBytes = fileSize(dbPath) + fileSize(`${dbPath}-wal`) + fileSize(`${dbPath}-shm`);
    let freelistPages = 0;
    let pageCount = 0;
    try {
      freelistPages = Number(db.prepare('PRAGMA freelist_count').get()?.freelist_count ?? 0);
      pageCount = Number(db.prepare('PRAGMA page_count').get()?.page_count ?? 0);
    } catch {
      // statistics are best-effort
    }
    const freeRatio = pageCount > 0 ? freelistPages / pageCount : 0;
    const vacuumIntervalDays = envNumber('SQLITE_VACUUM_INTERVAL_DAYS', 7);
    const minFreeRatio = envNumber('SQLITE_VACUUM_MIN_FREE_RATIO', 0.15);
    const lastVacuumAt = statements.getMeta.get('sqlite_last_vacuum_at')?.value ?? '';
    const lastVacuumMs = lastVacuumAt ? Date.parse(lastVacuumAt) : 0;
    const vacuumIntervalMs = vacuumIntervalDays * 24 * 60 * 60 * 1000;
    const vacuumDue =
      forceVacuum ||
      !lastVacuumMs ||
      !Number.isFinite(lastVacuumMs) ||
      startedAt.getTime() - lastVacuumMs >= vacuumIntervalMs;
    const shouldVacuum = forceVacuum || (vacuumDue && freeRatio >= minFreeRatio);
    let optimized = false;
    let vacuumed = false;
    let errorMessage = null;
    try {
      db.exec('PRAGMA optimize;');
      optimized = true;
    } catch (error) {
      errorMessage = `PRAGMA optimize: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`[sqlite] ${errorMessage}`);
    }
    if (shouldVacuum) {
      try {
        db.exec('VACUUM;');
        vacuumed = true;
        try {
          db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch {
          // checkpoint is best-effort
        }
        statements.setMeta.run('sqlite_last_vacuum_at', startedAt.toISOString());
      } catch (error) {
        errorMessage = `VACUUM: ${error instanceof Error ? error.message : String(error)}`;
        console.error(`[sqlite] ${errorMessage}`);
      }
    }
    const afterBytes = fileSize(dbPath) + fileSize(`${dbPath}-wal`) + fileSize(`${dbPath}-shm`);
    const result = {
      time: startedAt.toISOString(),
      optimized,
      vacuumed,
      skippedVacuumReason: shouldVacuum ? null : vacuumDue ? 'low_fragmentation' : 'not_due',
      freeRatio: Math.round(freeRatio * 1000) / 1000,
      freelistPages,
      pageCount,
      beforeBytes,
      afterBytes,
      error: errorMessage,
    };
    try {
      writeAudit(req, {
        actor,
        actorLogin: actor ? actor.login : 'system',
        action: errorMessage ? 'maintenance.sqlite_failed' : 'maintenance.sqlite',
        entityType: 'database',
        entityId: 'sqlite',
        entityName: 'SQLite',
        summary: errorMessage
          ? `Ошибка обслуживания SQLite: ${errorMessage}`
          : `${actor ? 'Ручное' : 'Плановое'} обслуживание SQLite: optimize=${optimized ? 'да' : 'нет'}, vacuum=${vacuumed ? 'да' : 'нет'}`,
        details: result,
      });
    } catch {
      // maintenance result is more important than audit logging
    }
    console.log(
      `[sqlite] optimize=${optimized} vacuum=${vacuumed} skipped=${result.skippedVacuumReason ?? '-'} freeRatio=${result.freeRatio} bytes=${beforeBytes}->${afterBytes}`,
    );
    return result;
  }

  function getSystemMetrics() {
    const fileSize = (filePath) => {
      try {
        return fs.statSync(filePath).size;
      } catch {
        return 0;
      }
    };
    const dbSizeBytes = fileSize(dbPath);
    const walSizeBytes = fileSize(`${dbPath}-wal`);
    const shmSizeBytes = fileSize(`${dbPath}-shm`);
    let diskFreeBytes = null;
    try {
      const stats = fs.statfsSync(path.dirname(dbPath));
      diskFreeBytes = Number(stats.bavail) * Number(stats.bsize);
    } catch {
      diskFreeBytes = null;
    }
    const count = (table) => {
      try {
        return db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
      } catch {
        return 0;
      }
    };
    const memory = process.memoryUsage();
    return {
      time: nowIso(),
      uptimeSeconds: Math.round(process.uptime()),
      node: process.version,
      memory: {
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
      },
      db: {
        path: dbPath,
        schemaVersion,
        sizeBytes: dbSizeBytes + walSizeBytes + shmSizeBytes,
        walSizeBytes,
        diskFreeBytes,
        projects: count('projects'),
        tasks: count('tasks'),
        users: count('users'),
        notifications: count('notifications'),
        auditLog: count('audit_log'),
        outboxPending: statements.countPendingOutbox.get(EMAIL_OUTBOX_MAX_ATTEMPTS)?.count ?? 0,
        outboxFailed: statements.countFailedOutbox.get(EMAIL_OUTBOX_MAX_ATTEMPTS)?.count ?? 0,
        lastVacuumAt: statements.getMeta.get('sqlite_last_vacuum_at')?.value ?? null,
      },
      http: {
        requests: metrics.requests,
        errors4xx: metrics.errors4xx,
        errors5xx: metrics.errors5xx,
        lastError: metrics.lastError,
      },
    };
  }

  return {
    cleanupHistory,
    runSqliteMaintenance,
    getSystemMetrics,
    historyCleanupIntervalMs,
  };
}
