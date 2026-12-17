import fs from 'node:fs';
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

/** Only projects and directions live in the generic app_state storage. */
export const PERSISTENT_KEYS = [
  'project-showcase:projects:v1',
  'project-showcase:directions:v1',
];

const PERSISTENT_KEY_SET = new Set(PERSISTENT_KEYS);
const PROJECTS_KEY = 'project-showcase:projects:v1';
const DIRECTIONS_KEY = 'project-showcase:directions:v1';

const LEGACY_KEYS = {
  credentials: 'project-showcase:credentials:v1',
  adminProfile: 'project-showcase:admin-profile:v1',
  users: 'project-showcase:users:v1',
};

const MAX_BODY_BYTES = 32 * 1024 * 1024;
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

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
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
    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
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
    for (const key of Object.values(LEGACY_KEYS)) {
      statements.deleteState.run(key);
    }
    statements.deleteExpiredSessions.run(new Date().toISOString());
  }

  migrateLegacyAuth();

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

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(httpError(413, 'Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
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

  function cleanupProjectsForDeletedUser(userId) {
    const row = statements.getState.get(PROJECTS_KEY);
    if (!row) return [];
    let projects;
    try {
      projects = sanitizeProjectsPayload(row.value);
    } catch {
      return [];
    }
    const clearTasks = (tasks) =>
      tasks.map((task) => {
        const nextAssigneeIds = task.assigneeIds.filter((id) => id !== userId);
        return {
          ...task,
          assigneeIds: nextAssigneeIds,
          assigneeId: nextAssigneeIds[0] ?? null,
          children: clearTasks(task.children),
        };
      });
    const nextProjects = projects.map((project) => {
      const wasMember = project.memberIds.includes(userId);
      const nextMemberIds = wasMember
        ? project.memberIds.filter((id) => id !== userId)
        : project.memberIds;
      const ownerChanged = project.ownerId === userId;
      if (!wasMember && !ownerChanged) return project;
      return {
        ...project,
        ownerId: ownerChanged ? (nextMemberIds[0] ?? 'admin') : project.ownerId,
        memberIds: nextMemberIds,
        tasks: clearTasks(project.tasks),
      };
    });
    statements.upsertState.run(PROJECTS_KEY, JSON.stringify(nextProjects), nowIso());
    return nextProjects;
  }

  function readProjectsSafe() {
    const row = statements.getState.get(PROJECTS_KEY);
    if (!row) return [];
    try {
      return sanitizeProjectsPayload(row.value);
    } catch {
      return [];
    }
  }

  function readDirectionsSafe() {
    const row = statements.getState.get(DIRECTIONS_KEY);
    if (!row) return [];
    try {
      return sanitizeDirectionsPayload(row.value);
    } catch {
      return [];
    }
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
        { session: sessionPayload(user), account: publicAccount(user) },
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
      if (newPassword.length < 4) {
        throw httpError(400, 'Новый пароль должен содержать минимум 4 символа');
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
          isDefaultPassword: Boolean(admin) &&
            admin.login === DEFAULT_ADMIN_LOGIN &&
            verifyPassword(DEFAULT_ADMIN_PASSWORD, admin.password_hash),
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
      if (password.length < 4) throw httpError(400, 'Пароль должен содержать минимум 4 символа');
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
      statements.updateUserAdmin.run(
        body.role,
        profile.lastName,
        profile.firstName,
        profile.middleName,
        profile.avatar,
        userId,
      );
      const updated = statements.getUserById.get(userId);
      sendJson(res, 200, { user: publicUser(updated) });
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

    /* ── Application collections ─────────────────────────────── */
    if (pathname === '/api/state') {
      const auth = requireAuth(req);
      if (method === 'GET') {
        const values = {};
        for (const key of PERSISTENT_KEYS) {
          const row = statements.getState.get(key);
          values[key] = row ? row.value : null;
        }
        sendJson(res, 200, { values });
        return;
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const values = isPlainObject(body) ? body.values : null;
        if (!isPlainObject(values)) throw httpError(400, 'Expected { values: object }');
        const updates = {};
        for (const [key, value] of Object.entries(values)) {
          if (!PERSISTENT_KEY_SET.has(key)) throw httpError(400, `Unknown key: ${key}`);
          if (value !== null && typeof value !== 'string') {
            throw httpError(400, `Value of ${key} must be a string or null`);
          }
          updates[key] = value;
        }
        const oldProjects = readProjectsSafe();
        const oldDirections = readDirectionsSafe();
        if (Object.prototype.hasOwnProperty.call(updates, PROJECTS_KEY)) {
          const newProjects = updates[PROJECTS_KEY] === null
            ? []
            : sanitizeProjectsPayload(updates[PROJECTS_KEY]);
          authorizeProjectsChange(oldProjects, newProjects, auth.user);
        }
        if (Object.prototype.hasOwnProperty.call(updates, DIRECTIONS_KEY)) {
          const newDirections = updates[DIRECTIONS_KEY] === null
            ? []
            : sanitizeDirectionsPayload(updates[DIRECTIONS_KEY]);
          authorizeDirectionsChange(oldDirections, newDirections, auth.user);
        }
        db.exec('BEGIN IMMEDIATE');
        try {
          const now = nowIso();
          for (const [key, value] of Object.entries(updates)) {
            if (typeof value === 'string') {
              const normalized = key === PROJECTS_KEY
                ? JSON.stringify(sanitizeProjectsPayload(value))
                : JSON.stringify(sanitizeDirectionsPayload(value));
              statements.upsertState.run(key, normalized, now);
            } else {
              statements.deleteState.run(key);
            }
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    if (pathname.startsWith('/api/storage/')) {
      const auth = requireAuth(req);
      const key = decodeURIComponent(pathname.slice('/api/storage/'.length));
      if (!PERSISTENT_KEY_SET.has(key)) throw httpError(400, 'Unknown storage key');
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        if (typeof body.value !== 'string') throw httpError(400, 'Expected { value: string }');
        if (key === PROJECTS_KEY) {
          const oldProjects = readProjectsSafe();
          const newProjects = sanitizeProjectsPayload(body.value);
          authorizeProjectsChange(oldProjects, newProjects, auth.user);
          statements.upsertState.run(key, JSON.stringify(newProjects), nowIso());
        } else {
          const oldDirections = readDirectionsSafe();
          const newDirections = sanitizeDirectionsPayload(body.value);
          authorizeDirectionsChange(oldDirections, newDirections, auth.user);
          statements.upsertState.run(key, JSON.stringify(newDirections), nowIso());
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (method === 'DELETE') {
        if (key === DIRECTIONS_KEY && auth.user.is_admin !== 1 && auth.user.role !== 'admin') {
          throw httpError(403, 'Удалять направления может только администратор');
        }
        if (key === PROJECTS_KEY) {
          authorizeProjectsChange(readProjectsSafe(), [], auth.user);
        }
        statements.deleteState.run(key);
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed' });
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
      }, headers);
    }
  };

  middleware.close = () => db.close();
  middleware.db = db;
  return middleware;
}
