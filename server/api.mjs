import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ADMIN_LOGIN,
  DEFAULT_ADMIN_PASSWORD,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isAssignableRole,
  MIN_PASSWORD_LENGTH,
  normalizeEmail,
  normalizeLogin,
  normalizeProfileInput,
  parseCookies,
  SESSION_COOKIE,
  sanitizeAvatar,
  serializeLogoutCookie,
  serializeSessionCookie,
  validateLoginValue,
  validateProfile,
  verifyPassword,
} from './security.mjs';
import { sendAlert } from './alerting.mjs';
import {
  getAlertRecipients,
  getMailConfig,
  isMailConfigured,
  parseRecipients,
  sendMail,
} from './mailer.mjs';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SERVER_DIR, '..');

const LEGACY_KEYS = {
  credentials: 'project-showcase:credentials:v1',
  adminProfile: 'project-showcase:admin-profile:v1',
  users: 'project-showcase:users:v1',
  projects: 'project-showcase:projects:v1',
  directions: 'project-showcase:directions:v1',
};

const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_LOGIN_IP_ATTEMPTS = 25;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SESSION_MS = 24 * 60 * 60 * 1000;
const AUDIT_LOG_LIMIT = 10000;
const NOTIFICATIONS_LIMIT = 100;
const EMAIL_OUTBOX_MAX_ATTEMPTS = 5;
const EMAIL_OUTBOX_INTERVAL_MS = 10000;
const DEFAULT_NOTIFICATION_RETENTION_DAYS = 90;
const DEFAULT_EMAIL_OUTBOX_RETENTION_DAYS = 30;
const DEFAULT_AUDIT_RETENTION_DAYS = 365;
const DEFAULT_HISTORY_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_EMAIL_RETRY_BACKOFF_SECONDS = [60, 300, 900, 3600];

const ROLE_CAPABILITIES = {
  developer: { createProject: true, deleteProject: true, createDirection: true, deleteTask: true },
  engineer: { createProject: true, deleteProject: false, createDirection: false, deleteTask: true },
  shift: { createProject: false, deleteProject: false, createDirection: false, deleteTask: false },
};

const ROLE_LABELS_SERVER = {
  admin: 'Администратор',
  developer: 'Разработчик',
  engineer: 'Инженер',
  shift: 'Сменный',
};

const DIRECTION_COLOR_IDS = new Set([
  'blue',
  'sky',
  'navy',
  'teal',
  'lime',
  'olive',
  'orange',
  'amber',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function resolveDbPath(explicitPath) {
  const configured = explicitPath || process.env.SHOWCASE_DB_PATH;
  if (configured) return path.resolve(configured);
  return path.join(PROJECT_ROOT, 'data', 'showcase.sqlite');
}

function httpError(status, message, extra = null) {
  return Object.assign(new Error(message), { status, extra });
}

function toLocalIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/* ── Server-side validation / sanitizing ───────────────────────── */

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredString(value, maxLength, fieldName) {
  if (typeof value !== 'string') throw httpError(400, `Некорректное поле: ${fieldName}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    throw httpError(400, `Некорректное поле: ${fieldName}`);
  }
  return trimmed;
}

function optionalString(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function isValidIsoDate(value) {
  return typeof value === 'string' && ISO_DATE_RE.test(value);
}

function uniqueStringIds(value, maxItems = 500) {
  if (!Array.isArray(value)) return [];
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || id.length > 120 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= maxItems) break;
  }
  return ids;
}

function sanitizeTaskServer(raw, depth = 0) {
  if (!isPlainObject(raw) || depth > 40) throw httpError(400, 'Некорректная задача');
  const title = requiredString(raw.title, 300, 'task.title');
  const id = requiredString(raw.id, 120, 'task.id');
  const startDate = isValidIsoDate(raw.startDate) ? raw.startDate : null;
  const endDate = isValidIsoDate(raw.endDate) ? raw.endDate : null;
  if (!startDate || !endDate) throw httpError(400, 'Некорректные даты задачи');
  const baseCost = Number(raw.baseCost);
  if (!Number.isFinite(baseCost)) throw httpError(400, 'Некорректная стоимость задачи');
  const assigneeIds = uniqueStringIds(raw.assigneeIds ?? (raw.assigneeId ? [raw.assigneeId] : []));
  const childrenRaw = Array.isArray(raw.children) ? raw.children : [];
  if (childrenRaw.length > 500) throw httpError(400, 'Слишком много подзадач');
  const children = childrenRaw.map((child) => sanitizeTaskServer(child, depth + 1));
  return {
    id,
    title,
    description: optionalString(raw.description, 2000),
    baseCost: Math.min(10, Math.max(1, Math.round(baseCost))),
    startDate,
    // biome-ignore lint/complexity/useMathMinMax: ISO date strings compare lexicographically
    endDate: endDate < startDate ? startDate : endDate,
    completed: Boolean(raw.completed),
    creatorId:
      typeof raw.creatorId === 'string' && raw.creatorId.trim()
        ? raw.creatorId.trim().slice(0, 120)
        : null,
    assigneeIds,
    assigneeId: assigneeIds[0] ?? null,
    createdAt: optionalString(raw.createdAt, 80) || new Date().toISOString(),
    children,
  };
}

function sanitizeProjectServer(raw) {
  if (!isPlainObject(raw)) throw httpError(400, 'Некорректный проект');
  const id = requiredString(raw.id, 120, 'project.id');
  const name = requiredString(raw.name, 200, 'project.name');
  const categoryId = typeof raw.categoryId === 'string' ? raw.categoryId.trim().slice(0, 120) : '';
  const startDate = isValidIsoDate(raw.startDate) ? raw.startDate : null;
  const endDate =
    raw.endDate === null || raw.endDate === undefined
      ? null
      : isValidIsoDate(raw.endDate)
        ? raw.endDate
        : null;
  if (!startDate) throw httpError(400, 'Некорректная дата начала проекта');
  const importance = Number(raw.importance);
  if (!Number.isFinite(importance) || importance < 1 || importance > 10) {
    throw httpError(400, 'Некорректная важность проекта');
  }
  const memberIds = uniqueStringIds(raw.memberIds);
  const ownerId =
    typeof raw.ownerId === 'string' && raw.ownerId.trim()
      ? raw.ownerId.trim().slice(0, 120)
      : (memberIds[0] ?? 'admin');
  const tasksRaw = Array.isArray(raw.tasks) ? raw.tasks : [];
  if (tasksRaw.length > 1000) throw httpError(400, 'Слишком много задач');
  const tasks = tasksRaw.map((task) => sanitizeTaskServer(task));
  return {
    id,
    name,
    categoryId,
    description: optionalString(raw.description, 2000),
    startDate,
    endDate,
    importance: Math.round(importance * 10) / 10,
    ownerId,
    completed: Boolean(raw.completed),
    customer: optionalString(raw.customer, 160),
    memberIds,
    createdAt: optionalString(raw.createdAt, 80) || new Date().toISOString(),
    tasks,
  };
}

function sanitizeProjectsPayload(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw httpError(400, 'Некорректный JSON проектов');
  }
  if (!Array.isArray(parsed)) throw httpError(400, 'Проекты должны быть массивом');
  if (parsed.length > 2000) throw httpError(400, 'Слишком много проектов');
  const projects = parsed.map((project) => sanitizeProjectServer(project));
  const ids = new Set();
  for (const project of projects) {
    if (ids.has(project.id)) throw httpError(400, 'Дублирующийся id проекта');
    ids.add(project.id);
  }
  return projects;
}

function sanitizeDirectionServer(raw) {
  if (!isPlainObject(raw)) throw httpError(400, 'Некорректное направление');
  const id = requiredString(raw.id, 120, 'direction.id');
  const name = requiredString(raw.name, 80, 'direction.name');
  if (!DIRECTION_COLOR_IDS.has(raw.colorId)) throw httpError(400, 'Некорректный цвет направления');
  return {
    id,
    name,
    colorId: raw.colorId,
    createdAt: optionalString(raw.createdAt, 80) || new Date().toISOString(),
  };
}

function sanitizeDirectionsPayload(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw httpError(400, 'Некорректный JSON направлений');
  }
  if (!Array.isArray(parsed)) throw httpError(400, 'Направления должны быть массивом');
  if (parsed.length > 500) throw httpError(400, 'Слишком много направлений');
  const directions = parsed.map((direction) => sanitizeDirectionServer(direction));
  const ids = new Set();
  for (const direction of directions) {
    if (ids.has(direction.id)) throw httpError(400, 'Дублирующийся id направления');
    ids.add(direction.id);
  }
  return directions;
}

function assertAssigneesInMembers(project, task) {
  if (!Array.isArray(task.assigneeIds)) return;
  for (const id of task.assigneeIds) {
    if (!project.memberIds.includes(id)) {
      throw httpError(403, 'Исполнитель должен быть участником проекта');
    }
  }
}

/* ── Proxy trust & client IP ───────────────────────────────────── */

function normalizeIp(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (isIP(mapped) === 4) return mapped;
  }
  return lower;
}

function ipv4ToNumber(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    result = (result << 8) | value;
  }
  return result >>> 0;
}

function parseProxyEntry(entry) {
  const value = String(entry || '').trim();
  if (!value) return null;
  const [rawIp, rawPrefix] = value.split('/');
  const ip = normalizeIp(rawIp);
  if (!ip) return null;
  if (rawPrefix !== undefined) {
    const prefix = Number(rawPrefix);
    if (isIP(ip) === 4 && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
      const size = prefix === 0 ? 0 : 0xffffffff << (32 - prefix);
      return { version: 4, network: (ipv4ToNumber(ip) & size) >>> 0, mask: size >>> 0 };
    }
    if (isIP(ip) === 6 && Number.isInteger(prefix) && prefix === 128) {
      return { version: 6, ip };
    }
    return null;
  }
  if (isIP(ip) === 4) {
    return { version: 4, network: ipv4ToNumber(ip), mask: 0xffffffff };
  }
  if (isIP(ip) === 6) return { version: 6, ip };
  return null;
}

function parseTrustProxyConfig(rawValue = process.env.TRUST_PROXY) {
  const raw = String(rawValue || '').trim();
  if (!raw) return { all: false, entries: [] };
  if (['1', 'true', 'yes', 'on', 'all', '*'].includes(raw.toLowerCase())) {
    return { all: true, entries: [] };
  }
  const entries = raw
    .split(',')
    .map((item) => parseProxyEntry(item))
    .filter(Boolean);
  return { all: false, entries };
}

function isTrustedProxy(req, proxyConfig) {
  if (proxyConfig.all) return true;
  const remote = normalizeIp(req.socket?.remoteAddress);
  if (!remote) return false;
  const version = isIP(remote);
  return proxyConfig.entries.some((entry) => {
    if (entry.version === 4 && version === 4) {
      return (ipv4ToNumber(remote) & entry.mask) >>> 0 === entry.network;
    }
    return entry.version === 6 && version === 6 && remote === entry.ip;
  });
}

function clientIp(req, proxyConfig = { all: false, entries: [] }) {
  const remote = normalizeIp(req.socket?.remoteAddress) || 'unknown';
  if (!isTrustedProxy(req, proxyConfig)) return remote;
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((item) => normalizeIp(item))
    .find((item) => item && isIP(item));
  return forwarded || remote;
}

/* ── Database & HTTP API ───────────────────────────────────────── */

function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS app_state (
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
      muted_types TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_dedupe (
      user_id TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, dedupe_key)
    );
  `);

  const userColumns = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .map((row) => row.name);
  if (!userColumns.includes('email')) {
    db.exec("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  }
  const outboxColumns = db
    .prepare('PRAGMA table_info(email_outbox)')
    .all()
    .map((row) => row.name);
  if (!outboxColumns.includes('next_attempt_at')) {
    db.exec("ALTER TABLE email_outbox ADD COLUMN next_attempt_at TEXT NOT NULL DEFAULT ''");
  }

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
      INSERT INTO notification_preferences (user_id, in_app, email, muted_types, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        in_app = excluded.in_app,
        email = excluded.email,
        muted_types = excluded.muted_types,
        updated_at = excluded.updated_at
    `),
    insertNotificationDedupe: db.prepare(`
      INSERT OR IGNORE INTO notification_dedupe (user_id, dedupe_key, created_at)
      VALUES (?, ?, ?)
    `),
    deleteOldNotificationDedupe: db.prepare('DELETE FROM notification_dedupe WHERE created_at < ?'),

    insertOutbox: db.prepare(`
      INSERT INTO email_outbox (id, to_email, subject, text, created_at)
      VALUES (?, ?, ?, ?, ?)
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
    listProjectRows: db.prepare('SELECT * FROM projects ORDER BY created_at DESC, id DESC'),
    countProjectsByCategory: db.prepare(
      'SELECT COUNT(*) AS count FROM projects WHERE category_id = ?',
    ),
    deleteProjectMembers: db.prepare('DELETE FROM project_members WHERE project_id = ?'),
    insertProjectMember: db.prepare(
      'INSERT INTO project_members (project_id, user_id, position) VALUES (?, ?, ?)',
    ),
    listAllProjectMembers: db.prepare(
      'SELECT project_id, user_id FROM project_members ORDER BY project_id, position ASC',
    ),

    insertTaskRow: db.prepare(`
      INSERT INTO tasks (id, project_id, parent_id, position, title, description, base_cost, start_date, end_date, completed, creator_id, created_at, version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateTaskRow: db.prepare(`
      UPDATE tasks
      SET title = ?, description = ?, base_cost = ?, start_date = ?, end_date = ?,
          completed = ?, creator_id = ?, version = ?, updated_at = ?
      WHERE id = ? AND project_id = ?
    `),
    deleteTaskRow: db.prepare('DELETE FROM tasks WHERE id = ? AND project_id = ?'),
    listAllTaskRows: db.prepare(
      'SELECT * FROM tasks ORDER BY project_id, parent_id, position ASC, created_at ASC',
    ),
    listProjectTaskRows: db.prepare(
      'SELECT * FROM tasks WHERE project_id = ? ORDER BY parent_id, position ASC, created_at ASC',
    ),
    getTaskRow: db.prepare('SELECT * FROM tasks WHERE id = ? AND project_id = ?'),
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

  return { db, statements, nowIso };
}

function publicAccount(user, { includeEmail = false } = {}) {
  return {
    id: user.id,
    login: user.login,
    role: user.is_admin === 1 ? 'admin' : user.role,
    lastName: user.last_name ?? '',
    firstName: user.first_name ?? '',
    middleName: user.middle_name ?? '',
    email: includeEmail ? (user.email ?? '') : '',
    avatar: user.avatar ?? null,
  };
}

function publicUser(user) {
  return {
    id: user.id,
    login: user.login,
    role: user.role,
    lastName: user.last_name ?? '',
    firstName: user.first_name ?? '',
    middleName: user.middle_name ?? '',
    email: user.email ?? '',
    avatar: user.avatar ?? null,
    createdAt: user.created_at,
  };
}

function sessionPayload(user) {
  if (user.is_admin === 1) return { login: user.login, role: 'admin' };
  return { login: user.login, role: user.role, userId: user.id };
}

function isDefaultAdminPassword(user) {
  return (
    user.is_admin === 1 &&
    user.login === DEFAULT_ADMIN_LOGIN &&
    verifyPassword(DEFAULT_ADMIN_PASSWORD, user.password_hash)
  );
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(body);
}

function readBodyBuffer(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(httpError(413, 'Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readBody(req) {
  const buffer = await readBodyBuffer(req, MAX_BODY_BYTES);
  return buffer.toString('utf8');
}

async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Invalid JSON body');
  }
}

function isSecureRequest(req, proxyConfig = { all: false, entries: [] }) {
  if (req.socket?.encrypted) return true;
  if (!isTrustedProxy(req, proxyConfig)) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

function assertSameOrigin(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const origin = req.headers.origin;
  if (!origin) return;
  try {
    const originHost = new URL(origin).host;
    if (originHost !== req.headers.host) throw httpError(403, 'Cross-origin request blocked');
  } catch (error) {
    if (error?.status === 403) throw error;
    throw httpError(403, 'Cross-origin request blocked');
  }
}

/**
 * Connect middleware that serves authenticated persistence and auth API.
 */
export function createApiMiddleware(options = {}) {
  const { db, statements, nowIso } = openDatabase(resolveDbPath(options.dbPath));

  const proxyConfig = parseTrustProxyConfig();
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

  function parseAuditDetails(raw) {
    try {
      const parsed = JSON.parse(raw || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function mapAuditRow(row) {
    return {
      id: row.id,
      createdAt: row.created_at,
      actorId: row.actor_id,
      actorLogin: row.actor_login,
      actorName: row.actor_name,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      entityName: row.entity_name,
      summary: row.summary,
      details: parseAuditDetails(row.details),
      ip: row.ip,
    };
  }

  function mapNotificationRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      message: row.message,
      projectId: row.project_id ?? '',
      taskId: row.task_id ?? '',
      actorId: row.actor_id ?? '',
      createdAt: row.created_at,
      readAt: row.read_at ?? null,
    };
  }

  const NOTIFICATION_TYPE_IDS = ['project', 'task', 'account', 'welcome', 'reminder'];

  function loadNotificationsForUser(userId, limit = NOTIFICATIONS_LIMIT, offset = 0) {
    const safeLimit = Math.min(
      Math.max(1, Number(limit) || NOTIFICATIONS_LIMIT),
      NOTIFICATIONS_LIMIT,
    );
    const safeOffset = Math.max(0, Number(offset) || 0);
    return statements.listNotificationsByUser
      .all(userId, safeLimit, safeOffset)
      .map(mapNotificationRow);
  }

  function getNotificationPreferences(userId) {
    const row = statements.getNotificationPreferences.get(userId);
    return {
      inApp: row ? row.in_app === 1 : true,
      email: row ? row.email === 1 : true,
      mutedTypes: row
        ? String(row.muted_types || '')
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        : [],
    };
  }

  function saveNotificationPreferences(userId, input) {
    const current = getNotificationPreferences(userId);
    const inApp = typeof input.inApp === 'boolean' ? input.inApp : current.inApp;
    const email = typeof input.email === 'boolean' ? input.email : current.email;
    const muted = Array.isArray(input.mutedTypes)
      ? input.mutedTypes.filter((type) => NOTIFICATION_TYPE_IDS.includes(type))
      : current.mutedTypes;
    const mutedTypes = [...new Set(muted)];
    statements.upsertNotificationPreferences.run(
      userId,
      inApp ? 1 : 0,
      email ? 1 : 0,
      mutedTypes.join(','),
      nowIso(),
    );
    return { inApp, email, mutedTypes };
  }

  function createNotifications({
    recipientIds,
    type = 'info',
    title,
    message = '',
    projectId = '',
    taskId = '',
    actorId = '',
    dedupeKey = '',
  }) {
    const recipients = [
      ...new Set(
        (Array.isArray(recipientIds) ? recipientIds : []).filter(
          (id) => typeof id === 'string' && id && id !== actorId,
        ),
      ),
    ];
    if (recipients.length === 0) return 0;
    const mailEnabled = isMailConfigured();
    const appUrl = String(process.env.APP_URL || '')
      .trim()
      .replace(/\/+$/, '');
    let created = 0;
    for (const userId of recipients) {
      const user = statements.getUserById.get(userId);
      if (!user) continue;
      const createdAt = nowIso();
      if (dedupeKey) {
        const dedupeResult = statements.insertNotificationDedupe.run(userId, dedupeKey, createdAt);
        if ((dedupeResult?.changes ?? 0) === 0) continue;
      }
      const isAlert = type === 'alert';
      const preferences = isAlert
        ? { inApp: true, email: false, mutedTypes: [] }
        : getNotificationPreferences(userId);
      if (preferences.mutedTypes.includes(type)) continue;
      if (!preferences.inApp && !preferences.email) continue;
      if (preferences.inApp) {
        statements.insertNotification.run(
          `notification-${randomUUID()}`,
          userId,
          type,
          title,
          message,
          projectId,
          taskId,
          actorId,
          createdAt,
        );
        created += 1;
      }
      if (mailEnabled && preferences.email && user.email) {
        const text = [message, appUrl ? `Открыть витрину: ${appUrl}` : '']
          .filter(Boolean)
          .join('\n\n');
        statements.insertOutbox.run(
          `mail-${randomUUID()}`,
          user.email,
          `[Витрина проектов] ${title}`,
          text,
          createdAt,
        );
      }
    }
    if (created > 0) bumpRevision('notifications_revision');
    return created;
  }

  function generateDeadlineReminders(now = new Date()) {
    const today = toLocalIsoDate(now);
    const tomorrowDate = new Date(now);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = toLocalIsoDate(tomorrowDate);
    let created = 0;
    const createReminder = (options) => {
      created += createNotifications({
        ...options,
        type: 'reminder',
        actorId: 'system',
      });
    };
    for (const project of loadAllProjects()) {
      if (!project.completed && project.endDate) {
        const recipients = [project.ownerId, ...project.memberIds];
        if (project.endDate < today) {
          createReminder({
            recipientIds: recipients,
            title: 'Проект просрочен',
            message: `Проект «${project.name}» просрочен: срок был ${formatDateIso(project.endDate)}.`,
            projectId: project.id,
            dedupeKey: `project-overdue:${project.id}:${today}`,
          });
        } else if (project.endDate === today) {
          createReminder({
            recipientIds: recipients,
            title: 'Срок проекта сегодня',
            message: `Проект «${project.name}» должен быть завершён сегодня.`,
            projectId: project.id,
            dedupeKey: `project-due:${project.id}:${project.endDate}`,
          });
        } else if (project.endDate === tomorrow) {
          createReminder({
            recipientIds: recipients,
            title: 'Срок проекта завтра',
            message: `Проект «${project.name}» должен быть завершён завтра.`,
            projectId: project.id,
            dedupeKey: `project-due:${project.id}:${project.endDate}`,
          });
        }
      }
      const visitTasks = (tasks) => {
        for (const task of tasks) {
          if (!task.completed) {
            const assignees = (task.assigneeIds ?? []).filter(Boolean);
            const baseRecipients = [...assignees, task.creatorId].filter(Boolean);
            const recipients = baseRecipients.length > 0 ? baseRecipients : [project.ownerId];
            if (task.endDate < today) {
              createReminder({
                recipientIds: recipients,
                title: 'Задача просрочена',
                message: `Задача «${task.title}» в проекте «${project.name}» просрочена: срок был ${formatDateIso(task.endDate)}.`,
                projectId: project.id,
                taskId: task.id,
                dedupeKey: `task-overdue:${task.id}:${today}`,
              });
            } else if (task.endDate === today) {
              createReminder({
                recipientIds: recipients,
                title: 'Срок задачи сегодня',
                message: `Задача «${task.title}» в проекте «${project.name}» должна быть завершена сегодня.`,
                projectId: project.id,
                taskId: task.id,
                dedupeKey: `task-due:${task.id}:${task.endDate}`,
              });
            } else if (task.endDate === tomorrow) {
              createReminder({
                recipientIds: recipients,
                title: 'Срок задачи завтра',
                message: `Задача «${task.title}» в проекте «${project.name}» должна быть завершена завтра.`,
                projectId: project.id,
                taskId: task.id,
                dedupeKey: `task-due:${task.id}:${task.endDate}`,
              });
            }
          }
          visitTasks(task.children ?? []);
        }
      };
      visitTasks(project.tasks);
    }
    return created;
  }

  function parseRetryBackoffSeconds(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return DEFAULT_EMAIL_RETRY_BACKOFF_SECONDS;
    }
    const parsed = String(raw)
      .split(',')
      .map((item) => Number(item.trim()))
      .filter((value) => Number.isFinite(value) && value > 0);
    return parsed.length > 0 ? parsed : DEFAULT_EMAIL_RETRY_BACKOFF_SECONDS;
  }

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

  function notifyAdminsAboutOutboxFailure(item, errorMessage, attempts) {
    const admins = statements.listAdminUsers.all();
    if (admins.length === 0) return;
    const createdAt = nowIso();
    const title = 'Письмо не отправлено';
    const message = `Не удалось отправить письмо на ${item.to_email} («${item.subject}») после ${attempts} попыток: ${errorMessage.slice(0, 200)}`;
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
          await sendMail({ to: item.to_email, subject: item.subject, text: item.text });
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

  const outboxTimer = setInterval(() => {
    void processEmailOutbox();
  }, EMAIL_OUTBOX_INTERVAL_MS);
  outboxTimer.unref?.();

  function envNumber(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  }

  const notificationRetentionDays = envNumber(
    'NOTIFICATION_RETENTION_DAYS',
    DEFAULT_NOTIFICATION_RETENTION_DAYS,
  );
  const emailOutboxRetentionDays = envNumber(
    'EMAIL_OUTBOX_RETENTION_DAYS',
    DEFAULT_EMAIL_OUTBOX_RETENTION_DAYS,
  );
  const auditRetentionDays = envNumber('AUDIT_RETENTION_DAYS', DEFAULT_AUDIT_RETENTION_DAYS);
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
    }
    if (auditRetentionDays > 0) {
      statements.deleteOldAudit.run(cutoff(auditRetentionDays));
    }
  }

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
        items: recent,
      },
    };
  }

  function normalizeAuditDateBound(raw, endOfDay) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
  }

  function buildAuditFilter(url) {
    const action = (url.searchParams.get('action') || '').trim();
    const query = (url.searchParams.get('q') || '').trim().slice(0, 120);
    const actor = (url.searchParams.get('actor') || '').trim().slice(0, 120);
    const from = normalizeAuditDateBound(url.searchParams.get('from'), false);
    const to = normalizeAuditDateBound(url.searchParams.get('to'), true);
    const where = [];
    const params = [];
    if (action) {
      where.push('action = ?');
      params.push(action);
    }
    if (query) {
      const like = `%${query}%`;
      where.push(
        '(summary LIKE ? OR actor_login LIKE ? OR actor_name LIKE ? OR entity_name LIKE ?)',
      );
      params.push(like, like, like, like);
    }
    if (actor) {
      const like = `%${actor}%`;
      where.push('(actor_login LIKE ? OR actor_name LIKE ?)');
      params.push(like, like);
    }
    if (from) {
      where.push('created_at >= ?');
      params.push(from);
    }
    if (to) {
      where.push('created_at <= ?');
      params.push(to);
    }
    return { whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
  }

  function csvCell(value) {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function withTransaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function getRevisionValue(key) {
    const row = statements.getMeta.get(key);
    return row ? Number(row.value) || 0 : 0;
  }

  function bumpRevision(key) {
    const next = getRevisionValue(key) + 1;
    statements.setMeta.run(key, String(next));
    return next;
  }

  function getRevisions() {
    return {
      projects: getRevisionValue('projects_revision'),
      directions: getRevisionValue('directions_revision'),
      notifications: getRevisionValue('notifications_revision'),
    };
  }

  function loadDirections() {
    return statements.listDirectionRows.all().map((row) => ({
      id: row.id,
      name: row.name,
      colorId: row.color_id,
      createdAt: row.created_at,
      version: row.version,
    }));
  }

  function loadAllProjects() {
    const projectRows = statements.listProjectRows.all();
    const memberRows = statements.listAllProjectMembers.all();
    const taskRows = statements.listAllTaskRows.all();
    const assigneeRows = statements.listAllTaskAssignees.all();

    const membersByProject = new Map();
    for (const row of memberRows) {
      if (!membersByProject.has(row.project_id)) membersByProject.set(row.project_id, []);
      membersByProject.get(row.project_id).push(row.user_id);
    }
    const assigneesByTask = new Map();
    for (const row of assigneeRows) {
      if (!assigneesByTask.has(row.task_id)) assigneesByTask.set(row.task_id, []);
      assigneesByTask.get(row.task_id).push(row.user_id);
    }
    const tasksByProject = new Map();
    for (const row of taskRows) {
      if (!tasksByProject.has(row.project_id)) tasksByProject.set(row.project_id, []);
      tasksByProject.get(row.project_id).push(row);
    }

    return projectRows.map((row) => {
      const assigneeMap = new Map();
      const rows = tasksByProject.get(row.id) ?? [];
      for (const taskRow of rows) {
        const assigneeIds = assigneesByTask.get(taskRow.id) ?? [];
        assigneeMap.set(taskRow.id, {
          node: {
            id: taskRow.id,
            title: taskRow.title,
            description: taskRow.description,
            baseCost: taskRow.base_cost,
            startDate: taskRow.start_date,
            endDate: taskRow.end_date,
            completed: taskRow.completed === 1,
            creatorId: taskRow.creator_id ?? null,
            assigneeIds,
            assigneeId: assigneeIds[0] ?? null,
            createdAt: taskRow.created_at,
            version: taskRow.version,
            children: [],
          },
          parentId: taskRow.parent_id ?? null,
        });
      }
      const roots = [];
      for (const row of rows) {
        const entry = assigneeMap.get(row.id);
        if (entry.parentId && assigneeMap.has(entry.parentId)) {
          assigneeMap.get(entry.parentId).node.children.push(entry.node);
        } else {
          roots.push(entry.node);
        }
      }
      return {
        id: row.id,
        name: row.name,
        categoryId: row.category_id,
        description: row.description,
        startDate: row.start_date,
        endDate: row.end_date ?? null,
        importance: row.importance,
        ownerId: row.owner_id,
        completed: row.completed === 1,
        customer: row.customer ?? '',
        memberIds: membersByProject.get(row.id) ?? [],
        createdAt: row.created_at,
        version: row.version,
        tasks: roots,
      };
    });
  }

  function getProject(projectId) {
    return loadAllProjects().find((project) => project.id === projectId) ?? null;
  }

  function insertMembers(projectId, memberIds) {
    statements.deleteProjectMembers.run(projectId);
    memberIds.forEach((userId, index) => {
      statements.insertProjectMember.run(projectId, userId, index);
    });
  }

  function insertAssignees(taskId, assigneeIds) {
    statements.deleteTaskAssignees.run(taskId);
    assigneeIds.forEach((userId, index) => {
      statements.insertTaskAssignee.run(taskId, userId, index);
    });
  }

  function insertTaskTree(projectId, tasks, parentId = null, now = nowIso()) {
    tasks.forEach((task, index) => {
      statements.insertTaskRow.run(
        task.id,
        projectId,
        parentId,
        index,
        task.title,
        task.description,
        task.baseCost,
        task.startDate,
        task.endDate,
        task.completed ? 1 : 0,
        task.creatorId,
        task.createdAt,
        1,
        now,
      );
      insertAssignees(task.id, task.assigneeIds ?? []);
      insertTaskTree(projectId, task.children ?? [], task.id, now);
    });
  }

  function insertProjectRecord(project) {
    const now = nowIso();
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
    insertMembers(project.id, project.memberIds);
    insertTaskTree(project.id, project.tasks ?? [], null, now);
    return getProject(project.id);
  }

  function updateProjectRecord(
    existing,
    project,
    { autoRescheduleTask = null, completedOverride = undefined } = {},
  ) {
    const now = nowIso();
    const nextVersion = existing.version + 1;
    const completed = completedOverride ?? existing.completed;
    statements.updateProject.run(
      project.name,
      project.categoryId,
      project.description,
      project.startDate,
      project.endDate,
      project.importance,
      project.ownerId,
      completed ? 1 : 0,
      project.customer ?? '',
      nextVersion,
      now,
      existing.id,
    );
    if (JSON.stringify(existing.memberIds) !== JSON.stringify(project.memberIds)) {
      insertMembers(existing.id, project.memberIds);
      const removed = existing.memberIds.filter((id) => !project.memberIds.includes(id));
      if (removed.length > 0) {
        const removedSet = new Set(removed);
        const flatten = (tasks) => {
          for (const task of tasks) {
            const nextAssignees = task.assigneeIds.filter((id) => !removedSet.has(id));
            if (nextAssignees.length !== task.assigneeIds.length) {
              insertAssignees(task.id, nextAssignees);
            }
            flatten(task.children);
          }
        };
        flatten(loadAllProjects().find((p) => p.id === existing.id)?.tasks ?? []);
      }
    }
    if (autoRescheduleTask) {
      const maxRow = statements.maxTaskPosition.get(existing.id, null);
      const position = (maxRow?.max_position ?? -1) + 1;
      statements.insertTaskRow.run(
        autoRescheduleTask.id,
        existing.id,
        null,
        position,
        autoRescheduleTask.title,
        autoRescheduleTask.description,
        autoRescheduleTask.baseCost,
        autoRescheduleTask.startDate,
        autoRescheduleTask.endDate,
        0,
        autoRescheduleTask.creatorId,
        autoRescheduleTask.createdAt,
        1,
        now,
      );
      insertAssignees(autoRescheduleTask.id, autoRescheduleTask.assigneeIds);
    }
    return getProject(existing.id);
  }

  function deleteProjectRecord(projectId) {
    statements.deleteProject.run(projectId);
  }

  function updateTaskRecord(projectId, existingTask, task, { autoRescheduleTask = null } = {}) {
    const now = nowIso();
    statements.updateTaskRow.run(
      task.title,
      task.description,
      task.baseCost,
      task.startDate,
      task.endDate,
      task.completed ? 1 : 0,
      task.creatorId,
      existingTask.version + 1,
      now,
      existingTask.id,
      projectId,
    );
    insertAssignees(existingTask.id, task.assigneeIds ?? []);
    const projectRow = statements.getProjectRow.get(projectId);
    if (projectRow) {
      statements.updateProject.run(
        projectRow.name,
        projectRow.category_id,
        projectRow.description,
        projectRow.start_date,
        projectRow.end_date,
        projectRow.importance,
        projectRow.owner_id,
        projectRow.completed,
        projectRow.customer,
        projectRow.version + 1,
        now,
        projectId,
      );
    }
    if (autoRescheduleTask) {
      const maxRow = statements.maxTaskPosition.get(projectId, null);
      const position = (maxRow?.max_position ?? -1) + 1;
      statements.insertTaskRow.run(
        autoRescheduleTask.id,
        projectId,
        null,
        position,
        autoRescheduleTask.title,
        autoRescheduleTask.description,
        autoRescheduleTask.baseCost,
        autoRescheduleTask.startDate,
        autoRescheduleTask.endDate,
        0,
        autoRescheduleTask.creatorId,
        autoRescheduleTask.createdAt,
        1,
        now,
      );
      insertAssignees(autoRescheduleTask.id, autoRescheduleTask.assigneeIds);
    }
    return getProject(projectId);
  }

  function bumpProjectVersion(projectId) {
    const row = statements.getProjectRow.get(projectId);
    if (!row) return;
    statements.updateProject.run(
      row.name,
      row.category_id,
      row.description,
      row.start_date,
      row.end_date,
      row.importance,
      row.owner_id,
      row.completed,
      row.customer,
      row.version + 1,
      nowIso(),
      projectId,
    );
  }

  function makeRescheduleTask(description, newEndDate, project, creatorId) {
    const today = todayIso();
    const assigneeId = project.memberIds.includes(project.ownerId)
      ? project.ownerId
      : project.memberIds.includes(creatorId)
        ? creatorId
        : null;
    return {
      id: `task-${randomUUID()}`,
      title: 'Перенос даты завершения',
      description,
      baseCost: 5,
      startDate: today,
      // biome-ignore lint/complexity/useMathMinMax: ISO date strings compare lexicographically
      endDate: newEndDate >= today ? newEndDate : today,
      completed: false,
      creatorId,
      assigneeIds: assigneeId ? [assigneeId] : [],
      assigneeId,
      createdAt: nowIso(),
      children: [],
    };
  }

  function formatDateIso(isoDate) {
    const [year, month, day] = isoDate.split('-');
    return `${day}.${month}.${year}`;
  }

  function requireExpectedVersion(expectedVersion, actualVersion, conflictPayload) {
    if (!Number.isInteger(Number(expectedVersion))) {
      throw httpError(400, 'Не передана версия объекта');
    }
    if (Number(expectedVersion) !== actualVersion) {
      throw httpError(
        409,
        'Данные уже изменены другим пользователем. Обновите страницу и повторите действие.',
        { code: 'VERSION_CONFLICT', ...conflictPayload },
      );
    }
  }

  function flattenProjectTasks(tasks, map = new Map(), parentId = null) {
    for (const task of tasks) {
      map.set(task.id, { task, parentId });
      flattenProjectTasks(task.children ?? [], map, task.id);
    }
    return map;
  }

  function cleanupProjectsForDeletedUser(userId) {
    const projects = loadAllProjects();
    let changed = false;
    withTransaction(() => {
      for (const project of projects) {
        const wasMember = project.memberIds.includes(userId);
        const ownerChanged = project.ownerId === userId;
        const assignedTaskIds = [];
        const visit = (tasks) => {
          for (const task of tasks) {
            if (task.assigneeIds.includes(userId)) assignedTaskIds.push(task);
            visit(task.children);
          }
        };
        visit(project.tasks);
        if (!wasMember && !ownerChanged && assignedTaskIds.length === 0) continue;
        changed = true;
        const nextMemberIds = wasMember
          ? project.memberIds.filter((id) => id !== userId)
          : project.memberIds;
        const nextOwnerId = ownerChanged ? (nextMemberIds[0] ?? 'admin') : project.ownerId;
        if (wasMember) insertMembers(project.id, nextMemberIds);
        for (const task of assignedTaskIds) {
          insertAssignees(
            task.id,
            task.assigneeIds.filter((id) => id !== userId),
          );
        }
        statements.updateProject.run(
          project.name,
          project.categoryId,
          project.description,
          project.startDate,
          project.endDate,
          project.importance,
          nextOwnerId,
          project.completed ? 1 : 0,
          project.customer ?? '',
          project.version + 1,
          nowIso(),
          project.id,
        );
      }
      if (changed) bumpRevision('projects_revision');
    });
    return loadAllProjects();
  }

  function getAuth(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    const sessionRow = statements.getSession.get(tokenHash);
    if (!sessionRow) return null;
    if (new Date(sessionRow.expires_at).getTime() <= Date.now()) {
      statements.deleteSession.run(tokenHash);
      return null;
    }
    const user = statements.getUserById.get(sessionRow.user_id);
    if (!user) {
      statements.deleteSession.run(tokenHash);
      return null;
    }
    return { user, tokenHash, remember: sessionRow.remember === 1 };
  }

  function requireAuth(req) {
    const auth = getAuth(req);
    if (!auth) throw httpError(401, 'Требуется авторизация');
    return auth;
  }

  function requireAdmin(req) {
    const auth = requireAuth(req);
    if (auth.user.is_admin !== 1 && auth.user.role !== 'admin') {
      throw httpError(403, 'Доступно только администратору');
    }
    return auth;
  }

  function getAttemptState(key) {
    const row = statements.getAttempt.get(key);
    const now = Date.now();
    if (!row) return { key, row: null, now };
    if (new Date(row.reset_at).getTime() <= now) {
      statements.deleteAttempt.run(key);
      return { key, row: null, now };
    }
    return { key, row, now };
  }

  function assertAttemptLimit(state, maxAttempts, messagePrefix) {
    if (!state.row || state.row.attempts < maxAttempts) return;
    const retryAfter = Math.max(
      1,
      Math.ceil((new Date(state.row.reset_at).getTime() - state.now) / 1000),
    );
    throw Object.assign(
      httpError(429, `${messagePrefix} Попробуйте через ${Math.ceil(retryAfter / 60)} мин.`),
      { retryAfter },
    );
  }

  function checkLoginRateLimit(req, loginLower) {
    const ip = clientIp(req, proxyConfig);
    const loginState = getAttemptState(`${ip}|${loginLower}`);
    const ipState = getAttemptState(`ip-limit|${ip}`);
    assertAttemptLimit(loginState, MAX_LOGIN_ATTEMPTS, 'Слишком много попыток входа.');
    assertAttemptLimit(
      ipState,
      MAX_LOGIN_IP_ATTEMPTS,
      'Слишком много неудачных попыток входа с этого IP.',
    );
    return { login: loginState, ip: ipState };
  }

  function registerFailedLogin(state) {
    const attempts = (state.row?.attempts ?? 0) + 1;
    const resetAt = state.row
      ? state.row.reset_at
      : new Date(Date.now() + LOGIN_WINDOW_MS).toISOString();
    statements.upsertAttempt.run(state.key, attempts, resetAt);
  }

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

    /* ── Auth ─────────────────────────────────────────────────── */
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const login = normalizeLogin(body.login);
      const password = typeof body.password === 'string' ? body.password : '';
      const remember = Boolean(body.remember);
      if (!login || !password) throw httpError(401, 'Неверный логин или пароль');
      const loginLower = login.toLowerCase();
      let rateLimit;
      try {
        rateLimit = checkLoginRateLimit(req, loginLower);
      } catch (error) {
        if (error?.status === 429) {
          writeAudit(req, {
            actorLogin: loginLower,
            action: 'auth.login_blocked',
            entityType: 'auth',
            summary: `Вход заблокирован из-за превышения попыток: «${loginLower}»`,
          });
        }
        throw error;
      }
      const user = statements.getUserByLoginLower.get(loginLower);
      const passwordOk = Boolean(user) && verifyPassword(password, user.password_hash);
      if (!user || !passwordOk) {
        registerFailedLogin(rateLimit.login);
        registerFailedLogin(rateLimit.ip);
        writeAudit(req, {
          actorLogin: loginLower,
          action: 'auth.login_failed',
          entityType: 'auth',
          summary: `Неудачная попытка входа: «${loginLower}»`,
        });
        throw httpError(401, 'Неверный логин или пароль');
      }
      statements.deleteAttempt.run(rateLimit.login.key);
      writeAudit(req, {
        actor: user,
        action: 'auth.login',
        entityType: 'auth',
        entityId: user.id,
        entityName: user.login,
        summary: `Вход в систему: ${userDisplayName(user)} (${user.login})`,
        details: { remember, role: roleOf(user) },
      });
      const token = generateSessionToken();
      const expiresAt = new Date(
        Date.now() + (remember ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SESSION_MS),
      ).toISOString();
      statements.insertSession.run(
        hashSessionToken(token),
        user.id,
        remember ? 1 : 0,
        expiresAt,
        nowIso(),
      );
      const cookie = serializeSessionCookie(token, {
        remember,
        secure: isSecureRequest(req, proxyConfig),
      });
      sendJson(
        res,
        200,
        {
          session: sessionPayload(user),
          account: publicAccount(user, { includeEmail: true }),
          isDefaultAdminPassword: isDefaultAdminPassword(user),
        },
        { 'Set-Cookie': cookie },
      );
      return;
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const auth = getAuth(req);
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE];
      if (token) statements.deleteSession.run(hashSessionToken(token));
      if (auth) {
        writeAudit(req, {
          actor: auth.user,
          action: 'auth.logout',
          entityType: 'auth',
          entityId: auth.user.id,
          entityName: auth.user.login,
          summary: `Выход из системы: ${userDisplayName(auth.user)} (${auth.user.login})`,
        });
      }
      sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': serializeLogoutCookie(isSecureRequest(req, proxyConfig)) },
      );
      return;
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = getAuth(req);
      if (!auth) {
        sendJson(res, 200, { session: null, account: null });
        return;
      }
      sendJson(res, 200, {
        session: sessionPayload(auth.user),
        account: publicAccount(auth.user, { includeEmail: true }),
        isDefaultAdminPassword: isDefaultAdminPassword(auth.user),
      });
      return;
    }

    if (pathname === '/api/auth/change-password' && method === 'POST') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (!verifyPassword(currentPassword, auth.user.password_hash)) {
        throw httpError(400, 'Неверный текущий пароль');
      }
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        throw httpError(
          400,
          `Новый пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`,
        );
      }
      if (newPassword === currentPassword) {
        throw httpError(400, 'Новый пароль должен отличаться от текущего');
      }
      statements.updateUserPassword.run(hashPassword(newPassword), auth.user.id);
      statements.deleteOtherUserSessions.run(auth.user.id, auth.tokenHash);
      writeAudit(req, {
        actor: auth.user,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: auth.user.id,
        entityName: auth.user.login,
        summary: `Пользователь сменил пароль: ${auth.user.login}`,
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/auth/profile' && method === 'PATCH') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const profile = normalizeProfileInput(body);
      const profileError = validateProfile(profile);
      if (profileError) throw httpError(400, profileError);
      statements.updateUserProfile.run(
        profile.lastName,
        profile.firstName,
        profile.middleName,
        profile.email,
        profile.avatar,
        auth.user.id,
      );
      const updated = statements.getUserById.get(auth.user.id);
      writeAudit(req, {
        actor: updated,
        action: 'auth.profile_updated',
        entityType: 'user',
        entityId: updated.id,
        entityName: updated.login,
        summary: `Профиль обновлён: ${userDisplayName(updated)} (${updated.login})`,
        details: { email: updated.email || '' },
      });
      sendJson(res, 200, { account: publicAccount(updated, { includeEmail: true }) });
      return;
    }

    /* ── Accounts / users ─────────────────────────────────────── */
    if (pathname === '/api/accounts' && method === 'GET') {
      const auth = requireAuth(req);
      const users = statements.listUsers.all();
      sendJson(res, 200, {
        accounts: users.map((user) =>
          publicAccount(user, { includeEmail: user.id === auth.user.id }),
        ),
      });
      return;
    }

    if (pathname === '/api/users' && method === 'GET') {
      requireAdmin(req);
      const admin = statements.getUserById.get('admin');
      const users = statements.listCreatedUsers.all().map((user) => publicUser(user));
      sendJson(res, 200, {
        users,
        admin: {
          login: admin?.login ?? DEFAULT_ADMIN_LOGIN,
          isDefaultPassword: Boolean(admin) && isDefaultAdminPassword(admin),
        },
      });
      return;
    }

    if (pathname === '/api/users' && method === 'POST') {
      const auth = requireAdmin(req);
      const body = await readJsonBody(req);
      const profile = normalizeProfileInput(body);
      const profileError = validateProfile(profile);
      if (profileError) throw httpError(400, profileError);
      const login = normalizeLogin(body.login);
      const loginError = validateLoginValue(login);
      if (loginError) throw httpError(400, loginError);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password) throw httpError(400, 'Введите пароль');
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw httpError(400, `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`);
      }
      if (!isAssignableRole(body.role)) throw httpError(400, 'Выберите роль пользователя');
      if (statements.getUserByLoginLower.get(login.toLowerCase())) {
        throw httpError(400, 'Пользователь с таким логином уже существует');
      }
      const id = `user-${randomUUID()}`;
      const createdAt = nowIso();
      let created;
      withTransaction(() => {
        statements.insertUser.run(
          id,
          login,
          login.toLowerCase(),
          hashPassword(password),
          body.role,
          profile.lastName,
          profile.firstName,
          profile.middleName,
          profile.email,
          profile.avatar,
          0,
          createdAt,
        );
        created = statements.getUserById.get(id);
        createNotifications({
          recipientIds: [id],
          type: 'welcome',
          title: 'Добро пожаловать в Витрину проектов',
          message: `Для вас создана учётная запись с логином «${login}». Заполните профиль и смените пароль при необходимости.`,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'user.created',
          entityType: 'user',
          entityId: id,
          entityName: login,
          summary: `Создан пользователь «${login}» (${ROLE_LABELS_SERVER[body.role] ?? body.role})`,
          details: { role: body.role, email: profile.email },
        });
      });
      sendJson(res, 201, { user: publicUser(created) });
      return;
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && method === 'PATCH') {
      const auth = requireAdmin(req);
      const userId = decodeURIComponent(userMatch[1]);
      if (userId === 'admin')
        throw httpError(400, 'Профиль администратора меняется в личном профиле');
      const existing = statements.getUserById.get(userId);
      if (!existing || existing.is_admin === 1) throw httpError(404, 'Пользователь не найден');
      const body = await readJsonBody(req);
      const profile = normalizeProfileInput(body);
      const profileError = validateProfile(profile);
      if (profileError) throw httpError(400, profileError);
      if (!isAssignableRole(body.role)) throw httpError(400, 'Выберите роль пользователя');
      const newPassword = typeof body.password === 'string' ? body.password : '';
      if (newPassword && newPassword.length < MIN_PASSWORD_LENGTH) {
        throw httpError(400, `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`);
      }
      const roleChanged = existing.role !== body.role;
      withTransaction(() => {
        statements.updateUserAdmin.run(
          body.role,
          profile.lastName,
          profile.firstName,
          profile.middleName,
          profile.email,
          profile.avatar,
          userId,
        );
        if (newPassword) {
          statements.updateUserPassword.run(hashPassword(newPassword), userId);
          statements.deleteUserSessions.run(userId);
        }
        if (newPassword || roleChanged) {
          const parts = [];
          if (newPassword) parts.push('пароль сброшен администратором');
          if (roleChanged) {
            parts.push(
              `роль изменена: ${ROLE_LABELS_SERVER[existing.role] ?? existing.role} → ${ROLE_LABELS_SERVER[body.role] ?? body.role}`,
            );
          }
          createNotifications({
            recipientIds: [userId],
            type: 'account',
            title: 'Изменения в учётной записи',
            message: `Администратор обновил вашу учётную запись: ${parts.join('; ')}.`,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: newPassword ? 'user.password_reset' : 'user.updated',
          entityType: 'user',
          entityId: userId,
          entityName: existing.login,
          summary: newPassword
            ? `Сброшен пароль пользователя «${existing.login}»`
            : `Изменён пользователь «${existing.login}»`,
          details: {
            roleBefore: existing.role,
            roleAfter: body.role,
            email: profile.email,
            passwordReset: Boolean(newPassword),
          },
        });
      });
      const updated = statements.getUserById.get(userId);
      sendJson(res, 200, { user: publicUser(updated), passwordChanged: Boolean(newPassword) });
      return;
    }

    if (userMatch && method === 'DELETE') {
      const auth = requireAdmin(req);
      const userId = decodeURIComponent(userMatch[1]);
      if (userId === 'admin') throw httpError(400, 'Нельзя удалить администратора');
      const existing = statements.getUserById.get(userId);
      if (!existing || existing.is_admin === 1) throw httpError(404, 'Пользователь не найден');
      statements.deleteUser.run(userId);
      statements.deleteUserSessions.run(userId);
      statements.deleteUserNotifications.run(userId);
      const projects = cleanupProjectsForDeletedUser(userId);
      writeAudit(req, {
        actor: auth.user,
        action: 'user.deleted',
        entityType: 'user',
        entityId: userId,
        entityName: existing.login,
        summary: `Удалён пользователь «${existing.login}» (${userDisplayName(existing)})`,
        details: { role: existing.role },
      });
      sendJson(res, 200, { ok: true, projects });
      return;
    }

    /* ── Notifications (current user) ─────────────────────────── */
    if (pathname === '/api/notifications' && method === 'GET') {
      const auth = requireAuth(req);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const notifications = loadNotificationsForUser(auth.user.id, limit, offset);
      const total = statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0;
      const unreadCount = statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0;
      sendJson(res, 200, {
        notifications,
        unreadCount,
        total,
        limit,
        offset,
        revision: getRevisions(),
      });
      return;
    }

    if (pathname === '/api/notifications/preferences' && method === 'GET') {
      const auth = requireAuth(req);
      sendJson(res, 200, {
        preferences: getNotificationPreferences(auth.user.id),
        availableTypes: NOTIFICATION_TYPE_IDS,
      });
      return;
    }

    if (pathname === '/api/notifications/preferences' && method === 'PATCH') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const preferences = saveNotificationPreferences(auth.user.id, body);
      writeAudit(req, {
        actor: auth.user,
        action: 'notification.preferences_updated',
        entityType: 'user',
        entityId: auth.user.id,
        entityName: auth.user.login,
        summary: `Обновлены настройки уведомлений: ${auth.user.login}`,
        details: preferences,
      });
      sendJson(res, 200, {
        preferences,
        availableTypes: NOTIFICATION_TYPE_IDS,
      });
      return;
    }

    if (pathname === '/api/notifications/read-all' && method === 'POST') {
      const auth = requireAuth(req);
      const result = statements.markAllNotificationsRead.run(nowIso(), auth.user.id);
      if ((result?.changes ?? 0) > 0) bumpRevision('notifications_revision');
      sendJson(res, 200, {
        ok: true,
        unreadCount: 0,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    if (pathname === '/api/notifications/clear-read' && method === 'POST') {
      const auth = requireAuth(req);
      const result = statements.deleteReadNotifications.run(auth.user.id);
      const removed = result?.changes ?? 0;
      if (removed > 0) bumpRevision('notifications_revision');
      sendJson(res, 200, {
        ok: true,
        removed,
        unreadCount: statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    const notificationReadMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (notificationReadMatch && method === 'POST') {
      const auth = requireAuth(req);
      const notificationId = decodeURIComponent(notificationReadMatch[1]);
      const row = statements.getNotification.get(notificationId);
      if (!row || row.user_id !== auth.user.id) {
        throw httpError(404, 'Уведомление не найдено');
      }
      if (!row.read_at) {
        statements.markNotificationRead.run(nowIso(), notificationId, auth.user.id);
        bumpRevision('notifications_revision');
      }
      const updated = statements.getNotification.get(notificationId);
      const unreadCount = statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0;
      sendJson(res, 200, {
        notification: mapNotificationRow(updated),
        unreadCount,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    const notificationDeleteMatch = pathname.match(/^\/api\/notifications\/([^/]+)$/);
    if (notificationDeleteMatch && method === 'DELETE') {
      const auth = requireAuth(req);
      const notificationId = decodeURIComponent(notificationDeleteMatch[1]);
      const result = statements.deleteNotification.run(notificationId, auth.user.id);
      if ((result?.changes ?? 0) === 0) {
        throw httpError(404, 'Уведомление не найдено');
      }
      bumpRevision('notifications_revision');
      sendJson(res, 200, {
        ok: true,
        unreadCount: statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    /* ── Audit log (admin only) ───────────────────────────────── */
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

    /* ── Full database backup / restore (admin only) ──────────── */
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
          }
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
                DELETE FROM users;
              `);
              db.prepare('DELETE FROM sessions WHERE token_hash <> ?').run(auth.tokenHash);
              const columnList = (columns) => columns.join(', ');
              for (const [table, columns] of Object.entries(requiredColumns)) {
                db.exec(
                  `INSERT INTO ${table} (${columnList(columns)}) SELECT ${columnList(columns)} FROM restore_db.${table}`,
                );
              }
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

    /* ── Projects, tasks & directions (normalized storage) ────── */
    if (pathname === '/api/bootstrap' && method === 'GET') {
      const auth = requireAuth(req);
      sendJson(res, 200, {
        projects: loadAllProjects(),
        directions: loadDirections(),
        notifications: loadNotificationsForUser(auth.user.id, NOTIFICATIONS_LIMIT, 0),
        notificationsTotal: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    if (pathname === '/api/revision' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, { revision: getRevisions() });
      return;
    }

    if (pathname === '/api/projects' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, { projects: loadAllProjects(), revision: getRevisions() });
      return;
    }

    if (pathname === '/api/projects' && method === 'POST') {
      const auth = requireAuth(req);
      if (!hasCapability(auth.user, 'createProject')) {
        throw httpError(403, 'Создавать проекты могут администратор, разработчик и инженер');
      }
      const body = await readJsonBody(req);
      const raw = {
        ...body,
        id: `project-${randomUUID()}`,
        ownerId: body.ownerId || auth.user.id,
        completed: false,
        createdAt: nowIso(),
        tasks: [],
      };
      const project = sanitizeProjectServer(raw);
      if (!isAdmin(auth.user)) {
        if (project.ownerId !== auth.user.id) {
          throw httpError(
            403,
            'Назначить владельцем проекта другого пользователя может только администратор',
          );
        }
        if (!project.memberIds.includes(auth.user.id)) {
          throw httpError(403, 'Создатель должен быть участником проекта');
        }
      }
      if (!project.memberIds.includes(project.ownerId)) {
        throw httpError(400, 'Владелец проекта должен быть его участником');
      }
      let created;
      withTransaction(() => {
        created = insertProjectRecord(project);
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [project.ownerId, ...project.memberIds],
          type: 'project',
          title: 'Новый проект',
          message: `Вы добавлены в проект «${project.name}».`,
          projectId: created.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.created',
          entityType: 'project',
          entityId: created.id,
          entityName: created.name,
          summary: `Создан проект «${created.name}»`,
          details: {
            ownerId: created.ownerId,
            importance: created.importance,
            startDate: created.startDate,
            endDate: created.endDate,
          },
        });
      });
      sendJson(res, 201, { project: created, revision: getRevisions() });
      return;
    }

    const projectCompleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/complete$/);
    if (projectCompleteMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectCompleteMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      if (!isAdmin(auth.user) && existing.ownerId !== auth.user.id) {
        throw httpError(403, 'Завершить проект может только владелец или администратор');
      }
      if (existing.completed) {
        sendJson(res, 200, { project: existing, revision: getRevisions() });
        return;
      }
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(
          existing,
          { ...existing, endDate: todayIso() },
          { completedOverride: true },
        );
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [existing.ownerId, ...existing.memberIds],
          type: 'project',
          title: 'Проект завершён',
          message: `Проект «${existing.name}» завершён.`,
          projectId: existing.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.completed',
          entityType: 'project',
          entityId: existing.id,
          entityName: existing.name,
          summary: `Проект «${existing.name}» завершён`,
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    const projectReopenMatch = pathname.match(/^\/api\/projects\/([^/]+)\/reopen$/);
    if (projectReopenMatch && method === 'POST') {
      const auth = requireAdmin(req);
      const projectId = decodeURIComponent(projectReopenMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      if (!existing.completed) {
        sendJson(res, 200, { project: existing, revision: getRevisions() });
        return;
      }
      const today = todayIso();
      const nextEndDate = existing.endDate && existing.endDate > today ? existing.endDate : today;
      const assigneeId = existing.memberIds.includes(existing.ownerId)
        ? existing.ownerId
        : existing.memberIds.includes(auth.user.id)
          ? auth.user.id
          : null;
      const adminName =
        [auth.user.last_name, auth.user.first_name].filter(Boolean).join(' ') || auth.user.login;
      const reopenTask = {
        id: `task-${randomUUID()}`,
        title: 'Возврат проекта в работу',
        description: `Проект «${existing.name}» возвращён в работу администратором ${adminName} ${formatDateIso(today)}.`,
        baseCost: 5,
        startDate: today,
        endDate: nextEndDate,
        completed: false,
        creatorId: auth.user.id,
        assigneeIds: assigneeId ? [assigneeId] : [],
        assigneeId,
        createdAt: nowIso(),
        children: [],
      };
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(
          existing,
          { ...existing, endDate: nextEndDate },
          { completedOverride: false, autoRescheduleTask: reopenTask },
        );
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: [existing.ownerId, ...existing.memberIds],
          type: 'project',
          title: 'Проект возвращён в работу',
          message: `Проект «${existing.name}» возвращён в работу.`,
          projectId: existing.id,
          actorId: auth.user.id,
        });
        createNotifications({
          recipientIds: reopenTask.assigneeIds,
          type: 'task',
          title: 'Вам назначена задача',
          message: `Проект «${existing.name}»: задача «${reopenTask.title}».`,
          projectId: existing.id,
          taskId: reopenTask.id,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'project.reopened',
          entityType: 'project',
          entityId: existing.id,
          entityName: existing.name,
          summary: `Проект «${existing.name}» возвращён в работу`,
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    const projectTasksMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tasks$/);
    if (projectTasksMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectTasksMatch[1]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, project.version, { currentProject: project });
      if (
        !isAdmin(auth.user) &&
        project.ownerId !== auth.user.id &&
        !project.memberIds.includes(auth.user.id)
      ) {
        throw httpError(
          403,
          'Добавлять задачи могут участники проекта, владелец или администратор',
        );
      }
      const rawTask = {
        ...(body.task ?? {}),
        id: `task-${randomUUID()}`,
        creatorId: auth.user.id,
        completed: Boolean(body.task?.completed),
        createdAt: nowIso(),
        children: [],
      };
      const task = sanitizeTaskServer(rawTask);
      assertAssigneesInMembers(project, task);
      const parentTaskId = body.parentTaskId ?? null;
      if (parentTaskId) {
        const tasksMap = flattenProjectTasks(project.tasks);
        if (!tasksMap.has(parentTaskId)) throw httpError(400, 'Родительская задача не найдена');
      }
      let updated;
      withTransaction(() => {
        const maxRow = statements.maxTaskPosition.get(projectId, parentTaskId);
        const position = (maxRow?.max_position ?? -1) + 1;
        statements.insertTaskRow.run(
          task.id,
          projectId,
          parentTaskId,
          position,
          task.title,
          task.description,
          task.baseCost,
          task.startDate,
          task.endDate,
          task.completed ? 1 : 0,
          task.creatorId,
          task.createdAt,
          1,
          nowIso(),
        );
        insertAssignees(task.id, task.assigneeIds);
        bumpProjectVersion(projectId);
        bumpRevision('projects_revision');
        createNotifications({
          recipientIds: task.assigneeIds,
          type: 'task',
          title: 'Вам назначена задача',
          message: `Проект «${project.name}»: задача «${task.title}».`,
          projectId,
          taskId: task.id,
          actorId: auth.user.id,
        });
        if (project.ownerId !== auth.user.id && !task.assigneeIds.includes(project.ownerId)) {
          createNotifications({
            recipientIds: [project.ownerId],
            type: 'task',
            title: 'Новая задача в проекте',
            message: `В проекте «${project.name}» создана задача «${task.title}».`,
            projectId,
            taskId: task.id,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: 'task.created',
          entityType: 'task',
          entityId: task.id,
          entityName: task.title,
          summary: `Создана задача «${task.title}» в проекте «${project.name}»`,
          details: {
            projectId,
            parentTaskId,
            assigneeIds: task.assigneeIds,
            baseCost: task.baseCost,
            endDate: task.endDate,
          },
        });
        updated = getProject(projectId);
      });
      sendJson(res, 201, { project: updated, revision: getRevisions() });
      return;
    }

    const taskMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tasks\/([^/]+)$/);
    if (taskMatch && (method === 'PATCH' || method === 'DELETE')) {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(taskMatch[1]);
      const taskId = decodeURIComponent(taskMatch[2]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, project.version, { currentProject: project });
      const existingTask = flattenProjectTasks(project.tasks).get(taskId)?.task ?? null;
      if (!existingTask) throw httpError(404, 'Задача не найдена');
      const canEdit =
        isAdmin(auth.user) ||
        project.ownerId === auth.user.id ||
        existingTask.creatorId === auth.user.id ||
        existingTask.assigneeIds.includes(auth.user.id);
      if (!canEdit) {
        throw httpError(
          403,
          'Редактировать задачу может её владелец, исполнитель, владелец проекта или администратор',
        );
      }

      if (method === 'DELETE') {
        if (!hasCapability(auth.user, 'deleteTask')) {
          throw httpError(
            403,
            'Удалять задачи могут администратор, разработчик, инженер или владелец проекта',
          );
        }
        const canDelete =
          isAdmin(auth.user) ||
          project.ownerId === auth.user.id ||
          existingTask.creatorId === auth.user.id;
        if (!canDelete) {
          throw httpError(
            403,
            'Удалить задачу может её владелец, владелец проекта или администратор',
          );
        }
        let updated;
        withTransaction(() => {
          statements.deleteTaskRow.run(taskId, projectId);
          bumpProjectVersion(projectId);
          bumpRevision('projects_revision');
          createNotifications({
            recipientIds: [existingTask.creatorId, ...existingTask.assigneeIds].filter(Boolean),
            type: 'task',
            title: 'Задача удалена',
            message: `В проекте «${project.name}» удалена задача «${existingTask.title}».`,
            projectId,
            actorId: auth.user.id,
          });
          writeAudit(req, {
            actor: auth.user,
            action: 'task.deleted',
            entityType: 'task',
            entityId: existingTask.id,
            entityName: existingTask.title,
            summary: `Удалена задача «${existingTask.title}» в проекте «${project.name}»`,
            details: { projectId, assigneeIds: existingTask.assigneeIds },
          });
          updated = getProject(projectId);
        });
        sendJson(res, 200, { project: updated, revision: getRevisions() });
        return;
      }

      const patch = isPlainObject(body.patch) ? body.patch : {};
      const mergedRaw = {
        ...existingTask,
        ...patch,
        id: existingTask.id,
        creatorId: existingTask.creatorId,
        children: [],
      };
      const task = sanitizeTaskServer(mergedRaw);
      assertAssigneesInMembers(project, task);
      if (!isAdmin(auth.user) && task.creatorId !== existingTask.creatorId) {
        throw httpError(403, 'Сменить владельца задачи может только администратор');
      }
      const today = todayIso();
      const wasOverdue =
        !existingTask.completed && existingTask.endDate && existingTask.endDate < today;
      let autoRescheduleTask = null;
      if (wasOverdue && task.endDate !== existingTask.endDate) {
        autoRescheduleTask = makeRescheduleTask(
          `Задача «${existingTask.title}» в проекте «${project.name}»: срок перенесён с ${formatDateIso(existingTask.endDate)} на ${formatDateIso(task.endDate)}.`,
          task.endDate,
          project,
          auth.user.id,
        );
      }
      const addedAssignees = task.assigneeIds.filter(
        (id) => !existingTask.assigneeIds.includes(id),
      );
      const completedChanged = task.completed !== existingTask.completed;
      const deadlineChanged = task.endDate !== existingTask.endDate;
      const changedFields = Object.keys(patch).filter(
        (key) => JSON.stringify(patch[key]) !== JSON.stringify(existingTask[key]),
      );
      let updated;
      withTransaction(() => {
        updated = updateTaskRecord(projectId, existingTask, task, { autoRescheduleTask });
        bumpRevision('projects_revision');
        if (addedAssignees.length > 0) {
          createNotifications({
            recipientIds: addedAssignees,
            type: 'task',
            title: 'Вам назначена задача',
            message: `Проект «${project.name}»: задача «${task.title}».`,
            projectId,
            taskId: task.id,
            actorId: auth.user.id,
          });
        }
        if (completedChanged || deadlineChanged) {
          createNotifications({
            recipientIds: [
              existingTask.creatorId,
              project.ownerId,
              ...existingTask.assigneeIds,
            ].filter(Boolean),
            type: 'task',
            title: completedChanged
              ? task.completed
                ? 'Задача завершена'
                : 'Задача возобновлена'
              : 'Изменён срок задачи',
            message: completedChanged
              ? `Проект «${project.name}»: задача «${task.title}» ${task.completed ? 'завершена' : 'возобновлена'}.`
              : `Проект «${project.name}»: у задачи «${task.title}» новый срок — ${formatDateIso(task.endDate)}.`,
            projectId,
            taskId: task.id,
            actorId: auth.user.id,
          });
        }
        if (autoRescheduleTask) {
          createNotifications({
            recipientIds: autoRescheduleTask.assigneeIds,
            type: 'task',
            title: 'Вам назначена задача',
            message: `Проект «${project.name}»: задача «${autoRescheduleTask.title}».`,
            projectId,
            taskId: autoRescheduleTask.id,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: 'task.updated',
          entityType: 'task',
          entityId: existingTask.id,
          entityName: task.title,
          summary: `Изменена задача «${existingTask.title}» в проекте «${project.name}»`,
          details: {
            projectId,
            changedFields,
            completed: task.completed,
            endDate: task.endDate,
            assigneeIds: task.assigneeIds,
          },
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (projectMatch && (method === 'PATCH' || method === 'DELETE')) {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(projectMatch[1]);
      const existing = getProject(projectId);
      if (!existing) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, { currentProject: existing });
      const isOwner = existing.ownerId === auth.user.id;
      if (!isAdmin(auth.user) && !isOwner) {
        throw httpError(403, 'Редактировать проект может только владелец или администратор');
      }

      if (method === 'DELETE') {
        if (!hasCapability(auth.user, 'deleteProject')) {
          throw httpError(403, 'Удалять проекты могут администратор и разработчик');
        }
        withTransaction(() => {
          deleteProjectRecord(projectId);
          bumpRevision('projects_revision');
          createNotifications({
            recipientIds: [existing.ownerId, ...existing.memberIds],
            type: 'project',
            title: 'Проект удалён',
            message: `Проект «${existing.name}» удалён.`,
            actorId: auth.user.id,
          });
          writeAudit(req, {
            actor: auth.user,
            action: 'project.deleted',
            entityType: 'project',
            entityId: existing.id,
            entityName: existing.name,
            summary: `Удалён проект «${existing.name}»`,
            details: { ownerId: existing.ownerId, tasks: existing.tasks.length },
          });
        });
        sendJson(res, 200, { ok: true, revision: getRevisions() });
        return;
      }

      const patch = isPlainObject(body.patch) ? body.patch : {};
      const mergedRaw = {
        ...existing,
        ...patch,
        id: existing.id,
        completed: existing.completed,
        createdAt: existing.createdAt,
        tasks: existing.tasks,
      };
      const project = sanitizeProjectServer(mergedRaw);
      if (!isAdmin(auth.user) && project.ownerId !== existing.ownerId) {
        throw httpError(403, 'Сменить владельца проекта может только администратор');
      }
      if (!project.memberIds.includes(project.ownerId)) {
        throw httpError(400, 'Владелец проекта должен быть его участником');
      }
      const today = todayIso();
      const wasOverdue = !existing.completed && existing.endDate && existing.endDate < today;
      let autoRescheduleTask = null;
      if (wasOverdue && project.endDate !== existing.endDate && project.endDate) {
        autoRescheduleTask = makeRescheduleTask(
          `Проект «${existing.name}»: дата завершения перенесена с ${formatDateIso(existing.endDate)} на ${formatDateIso(project.endDate)}.`,
          project.endDate,
          project,
          auth.user.id,
        );
      }
      const addedMembers = project.memberIds.filter((id) => !existing.memberIds.includes(id));
      const ownerChanged = project.ownerId !== existing.ownerId;
      const changedFields = Object.keys(patch).filter(
        (key) => JSON.stringify(patch[key]) !== JSON.stringify(existing[key]),
      );
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(existing, project, { autoRescheduleTask });
        bumpRevision('projects_revision');
        if (addedMembers.length > 0) {
          createNotifications({
            recipientIds: addedMembers,
            type: 'project',
            title: 'Вас добавили в проект',
            message: `Вы добавлены в команду проекта «${project.name}».`,
            projectId: existing.id,
            actorId: auth.user.id,
          });
        }
        if (ownerChanged) {
          createNotifications({
            recipientIds: [project.ownerId],
            type: 'project',
            title: 'Вы назначены владельцем проекта',
            message: `Вы назначены владельцем проекта «${project.name}».`,
            projectId: existing.id,
            actorId: auth.user.id,
          });
        }
        if (autoRescheduleTask) {
          createNotifications({
            recipientIds: autoRescheduleTask.assigneeIds,
            type: 'task',
            title: 'Вам назначена задача',
            message: `Проект «${project.name}»: задача «${autoRescheduleTask.title}».`,
            projectId: existing.id,
            taskId: autoRescheduleTask.id,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: 'project.updated',
          entityType: 'project',
          entityId: existing.id,
          entityName: project.name,
          summary: `Изменён проект «${project.name}»`,
          details: {
            changedFields,
            ownerId: project.ownerId,
            importance: project.importance,
            startDate: project.startDate,
            endDate: project.endDate,
            memberIds: project.memberIds,
          },
        });
      });
      sendJson(res, 200, { project: updated, revision: getRevisions() });
      return;
    }

    if (pathname === '/api/directions' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, { directions: loadDirections(), revision: getRevisions() });
      return;
    }

    if (pathname === '/api/directions' && method === 'POST') {
      const auth = requireAuth(req);
      if (!hasCapability(auth.user, 'createDirection')) {
        throw httpError(403, 'Создавать направления могут администратор и разработчик');
      }
      const body = await readJsonBody(req);
      const direction = sanitizeDirectionServer({
        id: `direction-${randomUUID()}`,
        name: body.name,
        colorId: body.colorId,
        createdAt: nowIso(),
      });
      const duplicate = loadDirections().some(
        (item) => item.name.toLowerCase() === direction.name.toLowerCase(),
      );
      if (duplicate) throw httpError(400, 'Такое направление уже есть');
      let created;
      withTransaction(() => {
        statements.insertDirection.run(
          direction.id,
          direction.name,
          direction.colorId,
          direction.createdAt,
          1,
          nowIso(),
        );
        bumpRevision('directions_revision');
        writeAudit(req, {
          actor: auth.user,
          action: 'direction.created',
          entityType: 'direction',
          entityId: direction.id,
          entityName: direction.name,
          summary: `Создано направление «${direction.name}»`,
          details: { colorId: direction.colorId },
        });
        created = { ...direction, version: 1 };
      });
      sendJson(res, 201, { direction: created, revision: getRevisions() });
      return;
    }

    const directionMatch = pathname.match(/^\/api\/directions\/([^/]+)$/);
    if (directionMatch && (method === 'PATCH' || method === 'DELETE')) {
      const auth = requireAdmin(req);
      const directionId = decodeURIComponent(directionMatch[1]);
      const row = statements.getDirectionRow.get(directionId);
      if (!row) throw httpError(404, 'Направление не найдено');
      const existing = {
        id: row.id,
        name: row.name,
        colorId: row.color_id,
        createdAt: row.created_at,
        version: row.version,
      };
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, {
        currentDirection: existing,
      });

      if (method === 'DELETE') {
        const usage = statements.countProjectsByCategory.get(directionId)?.count ?? 0;
        if (usage > 0) {
          throw httpError(409, 'Нельзя удалить направление, к которому привязаны проекты');
        }
        withTransaction(() => {
          statements.deleteDirection.run(directionId);
          bumpRevision('directions_revision');
          writeAudit(req, {
            actor: auth.user,
            action: 'direction.deleted',
            entityType: 'direction',
            entityId: existing.id,
            entityName: existing.name,
            summary: `Удалено направление «${existing.name}»`,
          });
        });
        sendJson(res, 200, { ok: true, revision: getRevisions() });
        return;
      }

      const patch = isPlainObject(body.patch) ? body.patch : {};
      const updatedData = sanitizeDirectionServer({
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
      });
      const duplicate = loadDirections().some(
        (item) =>
          item.id !== existing.id && item.name.toLowerCase() === updatedData.name.toLowerCase(),
      );
      if (duplicate) throw httpError(400, 'Такое направление уже есть');
      let updated;
      withTransaction(() => {
        statements.updateDirection.run(
          updatedData.name,
          updatedData.colorId,
          existing.version + 1,
          nowIso(),
          existing.id,
        );
        bumpRevision('directions_revision');
        writeAudit(req, {
          actor: auth.user,
          action: 'direction.updated',
          entityType: 'direction',
          entityId: existing.id,
          entityName: updatedData.name,
          summary: `Изменено направление «${existing.name}» → «${updatedData.name}»`,
          details: {
            nameBefore: existing.name,
            nameAfter: updatedData.name,
            colorBefore: existing.colorId,
            colorAfter: updatedData.colorId,
          },
        });
        updated = { ...updatedData, version: existing.version + 1 };
      });
      sendJson(res, 200, { direction: updated, revision: getRevisions() });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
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
    try {
      await handleApi(req, res, url);
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500;
      if (status >= 500) {
        console.error(`[api] ${req.method} ${req.url}:`, error);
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
    db.close();
  };
  middleware.db = db;
  middleware.cleanupHistory = cleanupHistory;
  middleware.processEmailOutbox = processEmailOutbox;
  middleware.generateDeadlineReminders = generateDeadlineReminders;
  return middleware;
}
