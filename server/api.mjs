import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  ASSIGNABLE_ROLES,
  DEFAULT_ADMIN_LOGIN,
  DEFAULT_ADMIN_PASSWORD,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isAssignableRole,
  MIN_PASSWORD_LENGTH,
  normalizeLogin,
  normalizeProfileInput,
  parseCookies,
  sanitizeAvatar,
  serializeLogoutCookie,
  serializeSessionCookie,
  SESSION_COOKIE,
  validateLoginValue,
  validateProfile,
  verifyPassword,
} from './security.mjs';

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
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SESSION_MS = 24 * 60 * 60 * 1000;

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
  const endDate = raw.endDate === null || raw.endDate === undefined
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

/* ── Authorization helpers ─────────────────────────────────────── */

function flattenTasks(tasks, map = new Map(), parentId = null) {
  for (const task of tasks) {
    map.set(task.id, { task, parentId });
    flattenTasks(task.children ?? [], map, task.id);
  }
  return map;
}

function projectMetadataSignature(project) {
  return JSON.stringify({
    id: project.id,
    name: project.name,
    categoryId: project.categoryId,
    description: project.description,
    startDate: project.startDate,
    endDate: project.endDate,
    importance: project.importance,
    ownerId: project.ownerId,
    completed: project.completed,
    customer: project.customer,
    memberIds: project.memberIds,
    createdAt: project.createdAt,
  });
}

function assertAssigneesInMembers(project, task) {
  if (!Array.isArray(task.assigneeIds)) return;
  for (const id of task.assigneeIds) {
    if (!project.memberIds.includes(id)) {
      throw httpError(403, 'Исполнитель должен быть участником проекта');
    }
  }
}

function authorizeProjectsChange(oldProjects, newProjects, user) {
  const isAdmin = user.is_admin === 1 || user.role === 'admin';
  if (isAdmin) return;

  const oldMap = new Map(oldProjects.map((project) => [project.id, project]));
  const newMap = new Map(newProjects.map((project) => [project.id, project]));

  for (const [id, oldProject] of oldMap) {
    if (!newMap.has(id) && oldProject.ownerId !== user.id) {
      throw httpError(403, 'Удалить проект может только владелец или администратор');
    }
  }

  for (const [id, newProject] of newMap) {
    const oldProject = oldMap.get(id);
    if (!oldProject) {
      if (newProject.ownerId !== user.id) {
        throw httpError(403, 'Назначить владельцем проекта другого пользователя может только администратор');
      }
      if (!newProject.memberIds.includes(user.id)) {
        throw httpError(403, 'Создатель должен быть участником проекта');
      }
      if (newProject.completed) {
        throw httpError(403, 'Завершить проект может только владелец или администратор');
      }
      const tasks = flattenTasks(newProject.tasks);
      for (const { task } of tasks.values()) {
        if (task.creatorId && task.creatorId !== user.id) {
          throw httpError(403, 'Нельзя создать задачу от имени другого пользователя');
        }
        assertAssigneesInMembers(newProject, task);
      }
      continue;
    }

    const ownerBefore = oldProject.ownerId;
    const ownerAfter = newProject.ownerId;
    const metadataChanged = projectMetadataSignature(oldProject) !== projectMetadataSignature(newProject);

    if (metadataChanged) {
      if (ownerBefore !== user.id) {
        throw httpError(403, 'Редактировать проект может только владелец или администратор');
      }
      if (ownerAfter !== ownerBefore) {
        throw httpError(403, 'Сменить владельца проекта может только администратор');
      }
      if (!newProject.memberIds.includes(newProject.ownerId)) {
        throw httpError(403, 'Владелец проекта должен быть его участником');
      }
      if (oldProject.completed && !newProject.completed) {
        throw httpError(403, 'Вернуть проект в работу может только администратор');
      }
    }

    const oldTasks = flattenTasks(oldProject.tasks);
    const newTasks = flattenTasks(newProject.tasks);
    const isOwner = ownerBefore === user.id;

    for (const [taskId, oldEntry] of oldTasks) {
      const newEntry = newTasks.get(taskId);
      if (!newEntry) {
        if (!isOwner && oldEntry.task.creatorId !== user.id) {
          throw httpError(403, 'Удалить задачу может её владелец, владелец проекта или администратор');
        }
        continue;
      }
      const oldSig = `${oldEntry.parentId ?? ''}|${JSON.stringify({ ...oldEntry.task, children: undefined })}`;
      const newSig = `${newEntry.parentId ?? ''}|${JSON.stringify({ ...newEntry.task, children: undefined })}`;
      if (oldSig !== newSig) {
        if (!isOwner && oldEntry.task.creatorId !== user.id) {
          throw httpError(403, 'Редактировать задачу может её владелец, владелец проекта или администратор');
        }
        if (newEntry.task.creatorId !== oldEntry.task.creatorId) {
          throw httpError(403, 'Сменить владельца задачи может только администратор');
        }
        assertAssigneesInMembers(newProject, newEntry.task);
      }
    }

    for (const [taskId, newEntry] of newTasks) {
      if (oldTasks.has(taskId)) continue;
      const addedByOwner = isOwner;
      const addedByCreator = newEntry.task.creatorId === user.id && newProject.memberIds.includes(user.id);
      if (!addedByOwner && !addedByCreator) {
        throw httpError(403, 'Добавлять задачи могут участники проекта, владелец или администратор');
      }
      assertAssigneesInMembers(newProject, newEntry.task);
    }
  }
}

function authorizeDirectionsChange(oldDirections, newDirections, user) {
  const isAdmin = user.is_admin === 1 || user.role === 'admin';
  if (isAdmin) return;
  const oldMap = new Map(oldDirections.map((dir) => [dir.id, dir]));
  const newMap = new Map(newDirections.map((dir) => [dir.id, dir]));
  for (const [id] of oldMap) {
    if (!newMap.has(id)) throw httpError(403, 'Удалять направления может только администратор');
  }
  for (const [id, newDir] of newMap) {
    const oldDir = oldMap.get(id);
    if (!oldDir) continue; // Adding a new direction inline is allowed.
    if (JSON.stringify(oldDir) !== JSON.stringify(newDir)) {
      throw httpError(403, 'Изменять направления может только администратор');
    }
  }
}

/* ── Rate limiting ─────────────────────────────────────────────── */

function clientIp(req) {
  return req.socket?.remoteAddress || 'unknown';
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
  `);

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
      INSERT INTO users (id, login, login_lower, password_hash, role, last_name, first_name, middle_name, avatar, is_admin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateUserProfile: db.prepare(`
      UPDATE users SET last_name = ?, first_name = ?, middle_name = ?, avatar = ? WHERE id = ?
    `),
    updateUserAdmin: db.prepare(`
      UPDATE users SET role = ?, last_name = ?, first_name = ?, middle_name = ?, avatar = ? WHERE id = ?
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
    deleteOtherUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),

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
    countProjectsByCategory: db.prepare('SELECT COUNT(*) AS count FROM projects WHERE category_id = ?'),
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

function publicAccount(user) {
  return {
    id: user.id,
    login: user.login,
    role: user.is_admin === 1 ? 'admin' : user.role,
    lastName: user.last_name ?? '',
    firstName: user.first_name ?? '',
    middleName: user.middle_name ?? '',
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

function isSecureRequest(req) {
  if (req.socket?.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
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

  const isAdmin = (user) => user.is_admin === 1 || user.role === 'admin';
  const todayIso = () => toLocalIsoDate();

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
          insertAssignees(task.id, task.assigneeIds.filter((id) => id !== userId));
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

  function checkLoginRateLimit(req, loginLower) {
    const key = `${clientIp(req)}|${loginLower}`;
    const row = statements.getAttempt.get(key);
    const now = Date.now();
    if (!row) return { key, row: null };
    if (new Date(row.reset_at).getTime() <= now) {
      statements.deleteAttempt.run(key);
      return { key, row: null };
    }
    if (row.attempts >= MAX_LOGIN_ATTEMPTS) {
      const retryAfter = Math.max(1, Math.ceil((new Date(row.reset_at).getTime() - now) / 1000));
      throw Object.assign(
        httpError(429, `Слишком много попыток входа. Попробуйте через ${Math.ceil(retryAfter / 60)} мин.`),
        { retryAfter },
      );
    }
    return { key, row };
  }

  function registerFailedLogin(key, row) {
    const attempts = (row?.attempts ?? 0) + 1;
    const resetAt = row
      ? row.reset_at
      : new Date(Date.now() + LOGIN_WINDOW_MS).toISOString();
    statements.upsertAttempt.run(key, attempts, resetAt);
  }

  async function handleApi(req, res, url) {
    const method = (req.method || 'GET').toUpperCase();
    const pathname = url.pathname;

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, { ok: true, storage: 'sqlite', path: dbPathLabel });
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
      const { key, row } = checkLoginRateLimit(req, loginLower);
      const user = statements.getUserByLoginLower.get(loginLower);
      const passwordOk = Boolean(user) && verifyPassword(password, user.password_hash);
      if (!user || !passwordOk) {
        registerFailedLogin(key, row);
        throw httpError(401, 'Неверный логин или пароль');
      }
      statements.deleteAttempt.run(key);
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
        secure: isSecureRequest(req),
      });
      sendJson(
        res,
        200,
        {
          session: sessionPayload(user),
          account: publicAccount(user),
          isDefaultAdminPassword: isDefaultAdminPassword(user),
        },
        { 'Set-Cookie': cookie },
      );
      return;
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE];
      if (token) statements.deleteSession.run(hashSessionToken(token));
      sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': serializeLogoutCookie(isSecureRequest(req)) },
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
        account: publicAccount(auth.user),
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
        profile.avatar,
        auth.user.id,
      );
      const updated = statements.getUserById.get(auth.user.id);
      sendJson(res, 200, { account: publicAccount(updated) });
      return;
    }

    /* ── Accounts / users ─────────────────────────────────────── */
    if (pathname === '/api/accounts' && method === 'GET') {
      requireAuth(req);
      const users = statements.listUsers.all();
      sendJson(res, 200, { accounts: users.map((user) => publicAccount(user)) });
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
      requireAdmin(req);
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
      statements.insertUser.run(
        id,
        login,
        login.toLowerCase(),
        hashPassword(password),
        body.role,
        profile.lastName,
        profile.firstName,
        profile.middleName,
        profile.avatar,
        0,
        createdAt,
      );
      const created = statements.getUserById.get(id);
      sendJson(res, 201, { user: publicUser(created) });
      return;
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && method === 'PATCH') {
      requireAdmin(req);
      const userId = decodeURIComponent(userMatch[1]);
      if (userId === 'admin') throw httpError(400, 'Профиль администратора меняется в личном профиле');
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
      withTransaction(() => {
        statements.updateUserAdmin.run(
          body.role,
          profile.lastName,
          profile.firstName,
          profile.middleName,
          profile.avatar,
          userId,
        );
        if (newPassword) {
          statements.updateUserPassword.run(hashPassword(newPassword), userId);
          statements.deleteUserSessions.run(userId);
        }
      });
      const updated = statements.getUserById.get(userId);
      sendJson(res, 200, { user: publicUser(updated), passwordChanged: Boolean(newPassword) });
      return;
    }

    if (userMatch && method === 'DELETE') {
      requireAdmin(req);
      const userId = decodeURIComponent(userMatch[1]);
      if (userId === 'admin') throw httpError(400, 'Нельзя удалить администратора');
      const existing = statements.getUserById.get(userId);
      if (!existing || existing.is_admin === 1) throw httpError(404, 'Пользователь не найден');
      statements.deleteUser.run(userId);
      statements.deleteUserSessions.run(userId);
      const projects = cleanupProjectsForDeletedUser(userId);
      sendJson(res, 200, { ok: true, projects });
      return;
    }

    /* ── Full database backup / restore (admin only) ──────────── */
    if (pathname === '/api/admin/backup' && method === 'GET') {
      requireAdmin(req);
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
        users: ['id', 'login', 'login_lower', 'password_hash', 'role', 'last_name', 'first_name', 'middle_name', 'avatar', 'is_admin', 'created_at'],
        projects: ['id', 'name', 'category_id', 'description', 'start_date', 'end_date', 'importance', 'owner_id', 'completed', 'customer', 'created_at', 'version', 'updated_at'],
        project_members: ['project_id', 'user_id', 'position'],
        tasks: ['id', 'project_id', 'parent_id', 'position', 'title', 'description', 'base_cost', 'start_date', 'end_date', 'completed', 'creator_id', 'created_at', 'version', 'updated_at'],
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
              probe.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name),
            );
            if (present.size === 0 || columns.some((column) => !present.has(column))) {
              throw httpError(400, 'Файл не является резервной копией этой версии приложения');
            }
          }
          const adminRow = probe
            .prepare("SELECT id FROM users WHERE id = 'admin' AND is_admin = 1")
            .get();
          if (!adminRow) throw httpError(400, 'В резервной копии нет учётной записи администратора');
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
              statements.setMeta.run('normalized_v1', '1');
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
      requireAuth(req);
      sendJson(res, 200, {
        projects: loadAllProjects(),
        directions: loadDirections(),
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
          throw httpError(403, 'Назначить владельцем проекта другого пользователя может только администратор');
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
        [auth.user.last_name, auth.user.first_name].filter(Boolean).join(' ') ||
        auth.user.login;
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
        throw httpError(403, 'Добавлять задачи могут участники проекта, владелец или администратор');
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
        existingTask.creatorId === auth.user.id;
      if (!canEdit) {
        throw httpError(403, 'Редактировать задачу может её владелец, владелец проекта или администратор');
      }

      if (method === 'DELETE') {
        let updated;
        withTransaction(() => {
          statements.deleteTaskRow.run(taskId, projectId);
          bumpProjectVersion(projectId);
          bumpRevision('projects_revision');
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
      let updated;
      withTransaction(() => {
        updated = updateTaskRecord(projectId, existingTask, task, { autoRescheduleTask });
        bumpRevision('projects_revision');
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
        withTransaction(() => {
          deleteProjectRecord(projectId);
          bumpRevision('projects_revision');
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
      const wasOverdue =
        !existing.completed && existing.endDate && existing.endDate < today;
      let autoRescheduleTask = null;
      if (wasOverdue && project.endDate !== existing.endDate && project.endDate) {
        autoRescheduleTask = makeRescheduleTask(
          `Проект «${existing.name}»: дата завершения перенесена с ${formatDateIso(existing.endDate)} на ${formatDateIso(project.endDate)}.`,
          project.endDate,
          project,
          auth.user.id,
        );
      }
      let updated;
      withTransaction(() => {
        updated = updateProjectRecord(existing, project, { autoRescheduleTask });
        bumpRevision('projects_revision');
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
      requireAuth(req);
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
          item.id !== existing.id &&
          item.name.toLowerCase() === updatedData.name.toLowerCase(),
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
        updated = { ...updatedData, version: existing.version + 1 };
      });
      sendJson(res, 200, { direction: updated, revision: getRevisions() });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }

  const dbPathLabel = resolveDbPath(options.dbPath);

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
      const headers = {};
      if (status === 429 && error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      sendJson(res, status, {
        error: error instanceof Error ? error.message : 'Server error',
        ...(error?.extra && typeof error.extra === 'object' ? error.extra : {}),
      }, headers);
    }
  };

  middleware.close = () => db.close();
  middleware.db = db;
  return middleware;
}
