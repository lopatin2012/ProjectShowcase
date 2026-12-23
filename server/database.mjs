import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ADMIN_LOGIN,
  DEFAULT_ADMIN_PASSWORD,
  hashPassword,
  isAssignableRole,
  normalizeEmail,
  normalizeLogin,
  normalizeProfileInput,
  sanitizeAvatar,
} from './security.mjs';
import {
  isPlainObject,
  sanitizeDirectionsPayload,
  sanitizeProjectsPayload,
} from './validation.mjs';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SERVER_DIR, '..');

const LEGACY_KEYS = {
  credentials: 'project-showcase:credentials:v1',
  adminProfile: 'project-showcase:admin-profile:v1',
  users: 'project-showcase:users:v1',
  projects: 'project-showcase:projects:v1',
  directions: 'project-showcase:directions:v1',
};

export function resolveDbPath(explicitPath) {
  const configured = explicitPath || process.env.SHOWCASE_DB_PATH;
  if (configured) return path.resolve(configured);
  return path.join(PROJECT_ROOT, 'data', 'showcase.sqlite');
}

export function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  function hasColumn(table, column) {
    return db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((row) => row.name === column);
  }

  function addColumnIfMissing(table, column, definition) {
    if (!hasColumn(table, column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  const migrations = [
    {
      version: 1,
      name: 'initial_schema',
      up: () =>
        db.exec(`CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category_id TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      end_date TEXT,
      importance REAL NOT NULL DEFAULT 5,
      owner_id TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      customer TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS project_members (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (project_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      base_cost INTEGER NOT NULL DEFAULT 5,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      creator_id TEXT,
      created_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_assignees (
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (task_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS directions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      login TEXT NOT NULL,
      login_lower TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      last_name TEXT NOT NULL DEFAULT '',
      first_name TEXT NOT NULL DEFAULT '',
      middle_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      avatar TEXT,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      remember INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      attempt_key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL,
      reset_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      actor_id TEXT NOT NULL DEFAULT '',
      actor_login TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      entity_name TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '{}',
      ip TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      title TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL DEFAULT '',
      task_id TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      text TEXT NOT NULL,
      html TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      next_attempt_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id TEXT PRIMARY KEY,
      in_app INTEGER NOT NULL DEFAULT 1,
      email INTEGER NOT NULL DEFAULT 1,
      digest INTEGER NOT NULL DEFAULT 0,
      muted_types TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_dedupe (
      user_id TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, dedupe_key)
    );
    CREATE TABLE IF NOT EXISTS email_digest_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
`),
    },
    {
      version: 2,
      name: 'users_email',
      up: () => addColumnIfMissing('users', 'email', "TEXT NOT NULL DEFAULT ''"),
    },
    {
      version: 3,
      name: 'email_outbox_retry_and_html',
      up: () => {
        addColumnIfMissing('email_outbox', 'next_attempt_at', "TEXT NOT NULL DEFAULT ''");
        addColumnIfMissing('email_outbox', 'html', "TEXT NOT NULL DEFAULT ''");
      },
    },
    {
      version: 4,
      name: 'notification_preferences_digest',
      up: () =>
        addColumnIfMissing('notification_preferences', 'digest', 'INTEGER NOT NULL DEFAULT 0'),
    },
    {
      version: 5,
      name: 'filter_presets',
      up: () =>
        db.exec(`
          CREATE TABLE IF NOT EXISTS filter_presets (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            name TEXT NOT NULL,
            filters TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_filter_presets_user
            ON filter_presets(user_id, created_at ASC);
        `),
    },
    {
      version: 6,
      name: 'soft_delete_projects_and_tasks',
      up: () => {
        addColumnIfMissing('projects', 'deleted_at', "TEXT NOT NULL DEFAULT ''");
        addColumnIfMissing('projects', 'deleted_by', "TEXT NOT NULL DEFAULT ''");
        addColumnIfMissing('tasks', 'deleted_at', "TEXT NOT NULL DEFAULT ''");
        addColumnIfMissing('tasks', 'deleted_by', "TEXT NOT NULL DEFAULT ''");
      },
    },
    {
      version: 7,
      name: 'project_comments',
      up: () =>
        db.exec(`
          CREATE TABLE IF NOT EXISTS project_comments (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            author_id TEXT NOT NULL,
            text TEXT NOT NULL,
            attachment_url TEXT NOT NULL DEFAULT '',
            attachment_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_project_comments_project
            ON project_comments(project_id, created_at ASC, id ASC);
        `),
    },
    {
      version: 8,
      name: 'project_attachments',
      up: () => {
        addColumnIfMissing('project_comments', 'attachment_id', "TEXT NOT NULL DEFAULT ''");
        db.exec(`
          CREATE TABLE IF NOT EXISTS project_attachments (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            comment_id TEXT NOT NULL DEFAULT '',
            uploaded_by TEXT NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size INTEGER NOT NULL,
            data BLOB NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_project_attachments_project
            ON project_attachments(project_id, created_at ASC);
          CREATE INDEX IF NOT EXISTS idx_project_attachments_comment
            ON project_attachments(comment_id);
        `);
      },
    },
    {
      version: 9,
      name: 'locked_reopen_tasks',
      up: () => {
        addColumnIfMissing('tasks', 'locked', 'INTEGER NOT NULL DEFAULT 0');
        db.prepare(
          "UPDATE tasks SET locked = 1, completed = 1 WHERE title = 'Возврат проекта в работу'",
        ).run();
      },
    },
  ];

  const appliedVersions = new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((row) => Number(row.version)),
  );
  const recordMigration = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );
  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up();
      recordMigration.run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const schemaVersion = migrations[migrations.length - 1].version;

  const statements = {
    getState: db.prepare('SELECT value FROM app_state WHERE key = ?'),
    getAllState: db.prepare('SELECT key, value FROM app_state'),
    upsertState: db.prepare(`
      INSERT INTO app_state (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `),
    deleteState: db.prepare('DELETE FROM app_state WHERE key = ?'),

    getUserById: db.prepare('SELECT * FROM users WHERE id = ?'),
    getUserByLoginLower: db.prepare('SELECT * FROM users WHERE login_lower = ?'),
    listUsers: db.prepare('SELECT * FROM users ORDER BY is_admin DESC, created_at ASC'),
    listCreatedUsers: db.prepare('SELECT * FROM users WHERE is_admin = 0 ORDER BY created_at ASC'),
    insertUser: db.prepare(`
      INSERT INTO users (id, login, login_lower, password_hash, role, last_name, first_name, middle_name, email, avatar, is_admin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateUserProfile: db.prepare(`
      UPDATE users SET last_name = ?, first_name = ?, middle_name = ?, email = ?, avatar = ? WHERE id = ?
    `),
    updateUserAdmin: db.prepare(`
      UPDATE users SET role = ?, last_name = ?, first_name = ?, middle_name = ?, email = ?, avatar = ? WHERE id = ?
    `),
    updateUserPassword: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),

    insertSession: db.prepare(`
      INSERT INTO sessions (token_hash, user_id, remember, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `),
    getSession: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    deleteOtherUserSessions: db.prepare(
      'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?',
    ),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    deleteExpiredLoginAttempts: db.prepare('DELETE FROM login_attempts WHERE reset_at <= ?'),

    getAttempt: db.prepare('SELECT * FROM login_attempts WHERE attempt_key = ?'),
    upsertAttempt: db.prepare(`
      INSERT INTO login_attempts (attempt_key, attempts, reset_at)
      VALUES (?, ?, ?)
      ON CONFLICT(attempt_key) DO UPDATE SET attempts = excluded.attempts, reset_at = excluded.reset_at
    `),
    deleteAttempt: db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?'),

    getMeta: db.prepare('SELECT value FROM app_meta WHERE key = ?'),
    setMeta: db.prepare(`
      INSERT INTO app_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `),

    listFilterPresetsByUser: db.prepare(`
      SELECT * FROM filter_presets WHERE user_id = ? ORDER BY created_at ASC, id ASC
    `),
    getFilterPreset: db.prepare('SELECT * FROM filter_presets WHERE id = ? AND user_id = ?'),
    insertFilterPreset: db.prepare(`
      INSERT INTO filter_presets (id, user_id, name, filters, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    deleteFilterPreset: db.prepare('DELETE FROM filter_presets WHERE id = ? AND user_id = ?'),
    countFilterPresetsByUser: db.prepare(
      'SELECT COUNT(*) AS count FROM filter_presets WHERE user_id = ?',
    ),
    listProjectComments: db.prepare(
      'SELECT * FROM project_comments WHERE project_id = ? ORDER BY created_at ASC, id ASC',
    ),
    getProjectComment: db.prepare('SELECT * FROM project_comments WHERE id = ? AND project_id = ?'),
    insertProjectComment: db.prepare(`
      INSERT INTO project_comments (id, project_id, author_id, text, attachment_url, attachment_name, attachment_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    deleteProjectComment: db.prepare(
      'DELETE FROM project_comments WHERE id = ? AND project_id = ?',
    ),
    insertProjectAttachment: db.prepare(`
      INSERT INTO project_attachments (id, project_id, comment_id, uploaded_by, file_name, mime_type, size, data, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    getProjectAttachmentById: db.prepare(
      'SELECT * FROM project_attachments WHERE id = ? AND project_id = ?',
    ),
    attachProjectAttachmentToComment: db.prepare(
      'UPDATE project_attachments SET comment_id = ? WHERE id = ? AND project_id = ?',
    ),
    deleteProjectAttachmentById: db.prepare(
      'DELETE FROM project_attachments WHERE id = ? AND project_id = ?',
    ),
    deleteAttachmentsByComment: db.prepare(
      'DELETE FROM project_attachments WHERE comment_id = ? AND project_id = ?',
    ),
    deleteOrphanProjectAttachments: db.prepare(
      "DELETE FROM project_attachments WHERE comment_id = '' AND created_at < ?",
    ),

    insertAudit: db.prepare(`
      INSERT INTO audit_log (created_at, actor_id, actor_login, actor_name, action, entity_type, entity_id, entity_name, summary, details, ip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    trimAudit: db.prepare(
      'DELETE FROM audit_log WHERE id <= COALESCE((SELECT MAX(id) FROM audit_log), 0) - ?',
    ),

    insertNotification: db.prepare(`
      INSERT INTO notifications (id, user_id, type, title, message, project_id, task_id, actor_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    listNotificationsByUser: db.prepare(`
      SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
    `),
    countNotificationsByUser: db.prepare(
      'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ?',
    ),
    getNotification: db.prepare('SELECT * FROM notifications WHERE id = ?'),
    markNotificationRead: db.prepare(
      'UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL',
    ),
    markAllNotificationsRead: db.prepare(
      'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
    ),
    countUnreadNotifications: db.prepare(
      'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL',
    ),
    deleteNotification: db.prepare('DELETE FROM notifications WHERE id = ? AND user_id = ?'),
    deleteReadNotifications: db.prepare(
      'DELETE FROM notifications WHERE user_id = ? AND read_at IS NOT NULL',
    ),
    deleteUserNotifications: db.prepare('DELETE FROM notifications WHERE user_id = ?'),
    deleteAllNotifications: db.prepare('DELETE FROM notifications'),
    deleteOldNotifications: db.prepare('DELETE FROM notifications WHERE created_at < ?'),
    deleteOrphanNotifications: db.prepare(
      'DELETE FROM notifications WHERE user_id NOT IN (SELECT id FROM users)',
    ),
    getNotificationPreferences: db.prepare(
      'SELECT * FROM notification_preferences WHERE user_id = ?',
    ),
    upsertNotificationPreferences: db.prepare(`
      INSERT INTO notification_preferences (user_id, in_app, email, digest, muted_types, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        in_app = excluded.in_app,
        email = excluded.email,
        digest = excluded.digest,
        muted_types = excluded.muted_types,
        updated_at = excluded.updated_at
    `),
    insertNotificationDedupe: db.prepare(`
      INSERT OR IGNORE INTO notification_dedupe (user_id, dedupe_key, created_at)
      VALUES (?, ?, ?)
    `),
    deleteOldNotificationDedupe: db.prepare('DELETE FROM notification_dedupe WHERE created_at < ?'),

    insertOutbox: db.prepare(`
      INSERT INTO email_outbox (id, to_email, subject, text, html, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    listPendingOutbox: db.prepare(`
      SELECT * FROM email_outbox
      WHERE sent_at IS NULL AND attempts < ? AND (next_attempt_at = '' OR next_attempt_at <= ?)
      ORDER BY created_at ASC
      LIMIT 10
    `),
    markOutboxSent: db.prepare(`
      UPDATE email_outbox
      SET sent_at = ?, attempts = attempts + 1, last_error = '', next_attempt_at = ''
      WHERE id = ?
    `),
    markOutboxFailed: db.prepare(`
      UPDATE email_outbox
      SET attempts = attempts + 1, last_error = ?, next_attempt_at = ?
      WHERE id = ?
    `),
    deleteAllOutbox: db.prepare('DELETE FROM email_outbox'),
    deleteOldSentOutbox: db.prepare(
      'DELETE FROM email_outbox WHERE sent_at IS NOT NULL AND sent_at < ?',
    ),
    deleteOldFailedOutbox: db.prepare(
      'DELETE FROM email_outbox WHERE sent_at IS NULL AND attempts >= ? AND created_at < ?',
    ),
    countPendingOutbox: db.prepare(
      'SELECT COUNT(*) AS count FROM email_outbox WHERE sent_at IS NULL AND attempts < ?',
    ),
    countFailedOutbox: db.prepare(
      'SELECT COUNT(*) AS count FROM email_outbox WHERE sent_at IS NULL AND attempts >= ?',
    ),
    countSentOutbox: db.prepare(
      'SELECT COUNT(*) AS count FROM email_outbox WHERE sent_at IS NOT NULL',
    ),
    listRecentOutbox: db.prepare('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT ?'),
    resetOutboxAttempts: db.prepare(`
      UPDATE email_outbox
      SET attempts = 0, last_error = '', next_attempt_at = ''
      WHERE sent_at IS NULL
    `),
    listAdminUsers: db.prepare(
      "SELECT id, login FROM users WHERE is_admin = 1 OR role = 'admin' ORDER BY created_at ASC",
    ),
    insertDigestItem: db.prepare(`
      INSERT INTO email_digest_queue (user_id, title, message, created_at)
      VALUES (?, ?, ?, ?)
    `),
    listDigestUserIds: db.prepare('SELECT DISTINCT user_id FROM email_digest_queue'),
    listDigestItemsByUser: db.prepare(
      'SELECT * FROM email_digest_queue WHERE user_id = ? ORDER BY id ASC',
    ),
    deleteDigestItemsByUser: db.prepare('DELETE FROM email_digest_queue WHERE user_id = ?'),
    countDigestItems: db.prepare('SELECT COUNT(*) AS count FROM email_digest_queue'),
    deleteOldDigestItems: db.prepare('DELETE FROM email_digest_queue WHERE created_at < ?'),
    deleteAllDigestItems: db.prepare('DELETE FROM email_digest_queue'),
    deleteOldAudit: db.prepare('DELETE FROM audit_log WHERE created_at < ?'),
    ping: db.prepare('SELECT 1 AS ok'),

    insertProject: db.prepare(`
      INSERT INTO projects (id, name, category_id, description, start_date, end_date, importance, owner_id, completed, customer, created_at, version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateProject: db.prepare(`
      UPDATE projects
      SET name = ?, category_id = ?, description = ?, start_date = ?, end_date = ?,
          importance = ?, owner_id = ?, completed = ?, customer = ?, version = ?, updated_at = ?
      WHERE id = ?
    `),
    deleteProject: db.prepare('DELETE FROM projects WHERE id = ?'),
    getProjectRow: db.prepare('SELECT * FROM projects WHERE id = ?'),
    getDeletedProjectRow: db.prepare("SELECT * FROM projects WHERE id = ? AND deleted_at != ''"),
    listProjectRows: db.prepare(
      "SELECT * FROM projects WHERE deleted_at = '' ORDER BY created_at DESC, id DESC",
    ),
    listDeletedProjectRows: db.prepare(
      "SELECT * FROM projects WHERE deleted_at != '' ORDER BY deleted_at DESC, id DESC",
    ),
    countProjectsByCategory: db.prepare(
      "SELECT COUNT(*) AS count FROM projects WHERE category_id = ? AND deleted_at = ''",
    ),
    softDeleteProjectRow: db.prepare(`
      UPDATE projects
      SET deleted_at = ?, deleted_by = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND deleted_at = ''
    `),
    restoreProjectRow: db.prepare(`
      UPDATE projects
      SET deleted_at = '', deleted_by = '', version = version + 1, updated_at = ?
      WHERE id = ? AND deleted_at != ''
    `),
    purgeDeletedProjectsBefore: db.prepare(
      "DELETE FROM projects WHERE deleted_at != '' AND deleted_at < ?",
    ),
    deleteProjectMembers: db.prepare('DELETE FROM project_members WHERE project_id = ?'),
    insertProjectMember: db.prepare(
      'INSERT INTO project_members (project_id, user_id, position) VALUES (?, ?, ?)',
    ),
    listAllProjectMembers: db.prepare(
      'SELECT project_id, user_id FROM project_members ORDER BY project_id, position ASC',
    ),

    insertTaskRow: db.prepare(`
      INSERT INTO tasks (id, project_id, parent_id, position, title, description, base_cost, start_date, end_date, completed, locked, creator_id, created_at, version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateTaskRow: db.prepare(`
      UPDATE tasks
      SET title = ?, description = ?, base_cost = ?, start_date = ?, end_date = ?,
          completed = ?, creator_id = ?, version = ?, updated_at = ?
      WHERE id = ? AND project_id = ?
    `),
    deleteTaskRow: db.prepare('DELETE FROM tasks WHERE id = ? AND project_id = ?'),
    listAllTaskRows: db.prepare(
      "SELECT * FROM tasks WHERE deleted_at = '' ORDER BY project_id, parent_id, position ASC, created_at ASC",
    ),
    listProjectTaskRows: db.prepare(
      "SELECT * FROM tasks WHERE project_id = ? AND deleted_at = '' ORDER BY parent_id, position ASC, created_at ASC",
    ),
    getTaskRow: db.prepare('SELECT * FROM tasks WHERE id = ? AND project_id = ?'),
    softDeleteTaskSubtree: db.prepare(`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM tasks WHERE id = ? AND project_id = ?
        UNION ALL
        SELECT child.id FROM tasks child
        JOIN tree ON child.parent_id = tree.id
        WHERE child.project_id = ?
      )
      UPDATE tasks
      SET deleted_at = ?, deleted_by = ?, version = version + 1, updated_at = ?
      WHERE id IN (SELECT id FROM tree)
    `),
    restoreTaskSubtree: db.prepare(`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM tasks WHERE id = ? AND project_id = ?
        UNION ALL
        SELECT child.id FROM tasks child
        JOIN tree ON child.parent_id = tree.id
        WHERE child.project_id = ?
      )
      UPDATE tasks
      SET deleted_at = '', deleted_by = '', version = version + 1, updated_at = ?
      WHERE id IN (SELECT id FROM tree)
    `),
    getDeletedTaskRow: db.prepare(`
      SELECT t.*, p.name AS project_name
      FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.id = ? AND t.deleted_at != '' AND p.deleted_at = ''
    `),
    listDeletedTaskRows: db.prepare(`
      SELECT t.*, p.name AS project_name
      FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.deleted_at != '' AND p.deleted_at = ''
        AND (
          t.parent_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM tasks parent
            WHERE parent.id = t.parent_id AND parent.deleted_at = t.deleted_at
          )
        )
      ORDER BY t.deleted_at DESC, t.id DESC
    `),
    purgeDeletedTasksBefore: db.prepare(
      "DELETE FROM tasks WHERE deleted_at != '' AND deleted_at < ?",
    ),
    maxTaskPosition: db.prepare(
      'SELECT COALESCE(MAX(position), -1) AS max_position FROM tasks WHERE project_id = ? AND parent_id IS ?',
    ),
    deleteTaskAssignees: db.prepare('DELETE FROM task_assignees WHERE task_id = ?'),
    insertTaskAssignee: db.prepare(
      'INSERT INTO task_assignees (task_id, user_id, position) VALUES (?, ?, ?)',
    ),
    listAllTaskAssignees: db.prepare(
      'SELECT task_id, user_id FROM task_assignees ORDER BY task_id, position ASC',
    ),

    insertDirection: db.prepare(`
      INSERT INTO directions (id, name, color_id, created_at, version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    updateDirection: db.prepare(
      'UPDATE directions SET name = ?, color_id = ?, version = ?, updated_at = ? WHERE id = ?',
    ),
    deleteDirection: db.prepare('DELETE FROM directions WHERE id = ?'),
    getDirectionRow: db.prepare('SELECT * FROM directions WHERE id = ?'),
    listDirectionRows: db.prepare('SELECT * FROM directions ORDER BY created_at ASC, id ASC'),
  };

  const nowIso = () => new Date().toISOString();

  function readLegacyJson(key) {
    const row = statements.getState.get(key);
    if (!row) return null;
    try {
      return JSON.parse(row.value);
    } catch {
      return null;
    }
  }

  function migrateLegacyAuth() {
    const adminExists = statements.getUserById.get('admin');
    if (!adminExists) {
      const credentials = readLegacyJson(LEGACY_KEYS.credentials);
      const adminProfile = readLegacyJson(LEGACY_KEYS.adminProfile) ?? {};
      const legacyUsers = readLegacyJson(LEGACY_KEYS.users);
      const adminLogin =
        typeof credentials?.login === 'string' && credentials.login.trim()
          ? credentials.login.trim()
          : DEFAULT_ADMIN_LOGIN;
      const adminPassword =
        typeof credentials?.password === 'string' && credentials.password
          ? credentials.password
          : DEFAULT_ADMIN_PASSWORD;
      const createdAt = nowIso();
      statements.insertUser.run(
        'admin',
        adminLogin,
        adminLogin.toLowerCase(),
        hashPassword(adminPassword),
        'admin',
        typeof adminProfile.lastName === 'string' ? adminProfile.lastName : '',
        typeof adminProfile.firstName === 'string' ? adminProfile.firstName : '',
        typeof adminProfile.middleName === 'string' ? adminProfile.middleName : '',
        normalizeEmail(adminProfile.email),
        sanitizeAvatar(adminProfile.avatar),
        1,
        createdAt,
      );
      if (Array.isArray(legacyUsers)) {
        for (const rawUser of legacyUsers) {
          if (!isPlainObject(rawUser)) continue;
          const login = normalizeLogin(rawUser.login);
          if (!login || typeof rawUser.password !== 'string' || !rawUser.password) continue;
          if (statements.getUserByLoginLower.get(login.toLowerCase())) continue;
          if (!isAssignableRole(rawUser.role)) continue;
          const profile = normalizeProfileInput(rawUser);
          const id =
            typeof rawUser.id === 'string' && rawUser.id.trim()
              ? rawUser.id.trim()
              : `user-${randomUUID()}`;
          statements.insertUser.run(
            id,
            login,
            login.toLowerCase(),
            hashPassword(rawUser.password),
            rawUser.role,
            profile.lastName,
            profile.firstName,
            profile.middleName,
            profile.email,
            profile.avatar,
            0,
            typeof rawUser.createdAt === 'string' ? rawUser.createdAt : createdAt,
          );
        }
      }
    }
    // Never keep legacy plaintext credentials/users in app_state.
    for (const key of [LEGACY_KEYS.credentials, LEGACY_KEYS.adminProfile, LEGACY_KEYS.users]) {
      statements.deleteState.run(key);
    }
    statements.deleteExpiredSessions.run(new Date().toISOString());
  }

  function migrateNormalizedData() {
    if (statements.getMeta.get('normalized_v1')) return;
    const now = nowIso();
    const projectsRow = statements.getState.get(LEGACY_KEYS.projects);
    const directionsRow = statements.getState.get(LEGACY_KEYS.directions);
    let projectsCount = 0;
    let directionsCount = 0;

    if (projectsRow) {
      let projects = [];
      try {
        projects = sanitizeProjectsPayload(projectsRow.value);
      } catch {
        projects = [];
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const project of projects) {
          statements.insertProject.run(
            project.id,
            project.name,
            project.categoryId,
            project.description,
            project.startDate,
            project.endDate,
            project.importance,
            project.ownerId,
            project.completed ? 1 : 0,
            project.customer ?? '',
            project.createdAt,
            1,
            now,
          );
          project.memberIds.forEach((userId, index) => {
            statements.insertProjectMember.run(project.id, userId, index);
          });
          const insertTaskTree = (tasks, parentId) => {
            tasks.forEach((task, index) => {
              statements.insertTaskRow.run(
                task.id,
                project.id,
                parentId,
                index,
                task.title,
                task.description,
                task.baseCost,
                task.startDate,
                task.endDate,
                task.completed ? 1 : 0,
                task.locked ? 1 : 0,
                task.creatorId,
                task.createdAt,
                1,
                now,
              );
              (task.assigneeIds ?? []).forEach((userId, position) => {
                statements.insertTaskAssignee.run(task.id, userId, position);
              });
              insertTaskTree(task.children ?? [], task.id);
            });
          };
          insertTaskTree(project.tasks ?? [], null);
          projectsCount += 1;
        }
        if (directionsRow) {
          let directions = [];
          try {
            directions = sanitizeDirectionsPayload(directionsRow.value);
          } catch {
            directions = [];
          }
          for (const direction of directions) {
            statements.insertDirection.run(
              direction.id,
              direction.name,
              direction.colorId,
              direction.createdAt,
              1,
              now,
            );
            directionsCount += 1;
          }
        }
        statements.setMeta.run('projects_revision', projectsCount > 0 ? '1' : '0');
        statements.setMeta.run('directions_revision', directionsCount > 0 ? '1' : '0');
        statements.setMeta.run('normalized_v1', '1');
        statements.deleteState.run(LEGACY_KEYS.projects);
        statements.deleteState.run(LEGACY_KEYS.directions);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } else {
      // Fresh database (or projects already empty): record migration and clean old keys.
      if (directionsRow) {
        try {
          const directions = sanitizeDirectionsPayload(directionsRow.value);
          for (const direction of directions) {
            statements.insertDirection.run(
              direction.id,
              direction.name,
              direction.colorId,
              direction.createdAt,
              1,
              now,
            );
            directionsCount += 1;
          }
        } catch {
          // ignore corrupt legacy directions
        }
      }
      statements.setMeta.run('projects_revision', '0');
      statements.setMeta.run('directions_revision', directionsCount > 0 ? '1' : '0');
      statements.setMeta.run('normalized_v1', '1');
      statements.deleteState.run(LEGACY_KEYS.projects);
      statements.deleteState.run(LEGACY_KEYS.directions);
    }
  }

  migrateLegacyAuth();
  migrateNormalizedData();

  return { db, statements, nowIso, schemaVersion };
}
