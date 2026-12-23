import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MAX_BACKUP_BYTES } from '../../shared/api-contracts.ts';
import { httpError, readBodyBuffer, sendJson } from '../http.mjs';

export function BackupRoutes(ctx) {
  const {
    db,
    statements,
    withTransaction,
    requireAdmin,
    writeAudit,
    todayIso,
    getRevisionValue,
    getRevisions,
  } = ctx;
  return async function handleBackupRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/admin/backup' && method === 'GET') {
      const auth = requireAdmin(req);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-backup-'));
      const tmpFile = path.join(tmpDir, 'backup.sqlite');
      const cleanup = () => {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      };
      try {
        db.exec(`VACUUM INTO '${tmpFile.replace(/'/g, "''")}'`);
        const stat = fs.statSync(tmpFile);
        writeAudit(req, {
          actor: auth.user,
          action: 'backup.downloaded',
          entityType: 'database',
          entityName: `project-showcase-backup-${todayIso()}.sqlite`,
          summary: 'Скачана полная резервная копия базы данных',
          details: { size: stat.size },
        });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.sqlite3');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="project-showcase-backup-${todayIso()}.sqlite"`,
        );
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.on('close', cleanup);
        const stream = fs.createReadStream(tmpFile);
        stream.on('error', () => {
          cleanup();
          res.destroy();
        });
        stream.on('close', cleanup);
        stream.pipe(res);
        return;
      } catch (error) {
        cleanup();
        throw error;
      }
    }

    if (pathname === '/api/admin/restore' && method === 'POST') {
      const auth = requireAdmin(req);
      const buffer = await readBodyBuffer(req, MAX_BACKUP_BYTES);
      if (buffer.length < 16) {
        throw httpError(400, 'Файл резервной копии пуст или повреждён');
      }
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-restore-'));
      const tmpFile = path.join(tmpDir, 'restore.sqlite');
      let restoreColumns = {};
      let hasFilterPresetsTable = false;
      let hasProjectCommentsTable = false;
      let hasProjectAttachmentsTable = false;
      const optionalColumns = {
        users: ['email'],
        projects: ['deleted_at', 'deleted_by'],
        tasks: ['deleted_at', 'deleted_by', 'locked'],
      };
      const filterPresetColumns = ['id', 'user_id', 'name', 'filters', 'created_at', 'updated_at'];
      const projectCommentColumns = [
        'id',
        'project_id',
        'author_id',
        'text',
        'attachment_url',
        'attachment_name',
        'created_at',
        'attachment_id',
      ];
      const projectAttachmentColumns = [
        'id',
        'project_id',
        'comment_id',
        'uploaded_by',
        'file_name',
        'mime_type',
        'size',
        'data',
        'created_at',
      ];
      const requiredColumns = {
        users: [
          'id',
          'login',
          'login_lower',
          'password_hash',
          'role',
          'last_name',
          'first_name',
          'middle_name',
          'avatar',
          'is_admin',
          'created_at',
        ],
        projects: [
          'id',
          'name',
          'category_id',
          'description',
          'start_date',
          'end_date',
          'importance',
          'owner_id',
          'completed',
          'customer',
          'created_at',
          'version',
          'updated_at',
        ],
        project_members: ['project_id', 'user_id', 'position'],
        tasks: [
          'id',
          'project_id',
          'parent_id',
          'position',
          'title',
          'description',
          'base_cost',
          'start_date',
          'end_date',
          'completed',
          'creator_id',
          'created_at',
          'version',
          'updated_at',
        ],
        task_assignees: ['task_id', 'user_id', 'position'],
        directions: ['id', 'name', 'color_id', 'created_at', 'version', 'updated_at'],
        app_meta: ['key', 'value'],
      };
      try {
        fs.writeFileSync(tmpFile, buffer);
        let probe = null;
        try {
          try {
            probe = new DatabaseSync(tmpFile);
          } catch {
            throw httpError(400, 'Файл не является базой данных SQLite');
          }
          const integrity = probe
            .prepare('PRAGMA integrity_check')
            .all()
            .map((row) => String(Object.values(row)[0]).toLowerCase());
          if (integrity.length === 0 || integrity.some((value) => value !== 'ok')) {
            throw httpError(400, 'Файл резервной копии повреждён');
          }
          restoreColumns = {};
          for (const [table, columns] of Object.entries(requiredColumns)) {
            const present = new Set(
              probe
                .prepare(`PRAGMA table_info(${table})`)
                .all()
                .map((row) => row.name),
            );
            if (present.size === 0 || columns.some((column) => !present.has(column))) {
              throw httpError(400, 'Файл не является резервной копией этой версии приложения');
            }
            restoreColumns[table] = [
              ...columns,
              ...(optionalColumns[table] ?? []).filter((column) => present.has(column)),
            ];
          }
          const hasTable = (name) =>
            Boolean(
              probe
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
                .get(name),
            );
          hasFilterPresetsTable = hasTable('filter_presets');
          hasProjectCommentsTable = hasTable('project_comments');
          hasProjectAttachmentsTable = hasTable('project_attachments');
          const adminRow = probe
            .prepare("SELECT id FROM users WHERE id = 'admin' AND is_admin = 1")
            .get();
          if (!adminRow)
            throw httpError(400, 'В резервной копии нет учётной записи администратора');
        } catch (error) {
          if (error?.status) throw error;
          throw httpError(400, 'Файл не является базой данных SQLite или повреждён');
        } finally {
          try {
            probe?.close();
          } catch {
            // ignore close errors
          }
        }

        db.exec(`ATTACH DATABASE '${tmpFile.replace(/'/g, "''")}' AS restore_db`);
        try {
          try {
            withTransaction(() => {
              db.exec('PRAGMA defer_foreign_keys = ON');
              db.exec(`
                DELETE FROM task_assignees;
                DELETE FROM tasks;
                DELETE FROM project_members;
                DELETE FROM projects;
                DELETE FROM directions;
                DELETE FROM app_meta;
                DELETE FROM login_attempts;
                DELETE FROM notifications;
                DELETE FROM email_outbox;
                DELETE FROM email_digest_queue;
                DELETE FROM project_attachments;
                DELETE FROM project_comments;
                DELETE FROM filter_presets;
                DELETE FROM users;
              `);
              db.prepare('DELETE FROM sessions WHERE token_hash <> ?').run(auth.tokenHash);
              const columnList = (columns) => columns.join(', ');
              for (const [table, columns] of Object.entries(restoreColumns)) {
                db.exec(
                  `INSERT INTO ${table} (${columnList(columns)}) SELECT ${columnList(columns)} FROM restore_db.${table}`,
                );
              }
              const copyOptionalTable = (
                table,
                columnsToCopy,
                enabled,
                requiredColumnsList = columnsToCopy,
              ) => {
                if (!enabled) return;
                const present = new Set(
                  db
                    .prepare(`PRAGMA restore_db.table_info(${table})`)
                    .all()
                    .map((row) => row.name),
                );
                if (!requiredColumnsList.every((column) => present.has(column))) return;
                const columns = columnsToCopy.filter((column) => present.has(column));
                db.exec(
                  `INSERT INTO ${table} (${columnList(columns)}) SELECT ${columnList(columns)} FROM restore_db.${table}`,
                );
              };
              copyOptionalTable('filter_presets', filterPresetColumns, hasFilterPresetsTable);
              copyOptionalTable(
                'project_comments',
                projectCommentColumns,
                hasProjectCommentsTable,
                projectCommentColumns.slice(0, 7),
              );
              copyOptionalTable(
                'project_attachments',
                projectAttachmentColumns,
                hasProjectAttachmentsTable,
              );
              db.prepare(
                "UPDATE tasks SET locked = 1, completed = 1 WHERE title = 'Возврат проекта в работу'",
              ).run();
              const projectsRevision =
                (Number(statements.getMeta.get('projects_revision')?.value) || 0) + 1;
              const directionsRevision =
                (Number(statements.getMeta.get('directions_revision')?.value) || 0) + 1;
              statements.setMeta.run('projects_revision', String(projectsRevision));
              statements.setMeta.run('directions_revision', String(directionsRevision));
              statements.setMeta.run(
                'notifications_revision',
                String(getRevisionValue('notifications_revision') + 1),
              );
              statements.setMeta.run('normalized_v1', '1');
            });
            writeAudit(req, {
              actor: auth.user,
              action: 'backup.restored',
              entityType: 'database',
              entityName: 'restore.sqlite',
              summary: 'База данных восстановлена из резервной копии',
              details: { size: buffer.length },
            });
          } catch (error) {
            if (error?.status) throw error;
            throw httpError(
              400,
              'Не удалось восстановить базу: файл резервной копии несовместим или повреждён',
            );
          }
        } finally {
          try {
            db.exec('DETACH DATABASE restore_db');
          } catch {
            // ignore detach errors
          }
        }
        sendJson(res, 200, { ok: true, revision: getRevisions() });
        return;
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      }
    }
    return false;
  };
}
