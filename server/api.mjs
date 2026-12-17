import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SERVER_DIR, '..');

/** Keys of the collections that live in the shared SQLite database. */
export const PERSISTENT_KEYS = [
  'project-showcase:credentials:v1',
  'project-showcase:admin-profile:v1',
  'project-showcase:users:v1',
  'project-showcase:projects:v1',
  'project-showcase:directions:v1',
];

const PERSISTENT_KEY_SET = new Set(PERSISTENT_KEYS);
const MAX_BODY_BYTES = 32 * 1024 * 1024;

function resolveDbPath(explicitPath) {
  const configured = explicitPath || process.env.SHOWCASE_DB_PATH;
  if (configured) return path.resolve(configured);
  return path.join(PROJECT_ROOT, 'data', 'showcase.sqlite');
}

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
  `);

  const stmtReadAll = db.prepare('SELECT key, value FROM app_state');
  const stmtUpsert = db.prepare(`
    INSERT INTO app_state (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  const stmtDelete = db.prepare('DELETE FROM app_state WHERE key = ?');
  const stmtDeleteAll = db.prepare('DELETE FROM app_state');

  return {
    path: dbPath,
    readAll() {
      const values = {};
      for (const key of PERSISTENT_KEYS) values[key] = null;
      for (const row of stmtReadAll.all()) {
        if (PERSISTENT_KEY_SET.has(row.key)) values[row.key] = row.value;
      }
      return values;
    },
    replaceAll(values) {
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        stmtDeleteAll.run();
        for (const key of PERSISTENT_KEYS) {
          const value = values[key];
          if (typeof value === 'string') stmtUpsert.run(key, value, now);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    setValue(key, value) {
      stmtUpsert.run(key, value, new Date().toISOString());
    },
    deleteValue(key) {
      stmtDelete.run(key);
    },
    close() {
      db.close();
    },
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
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
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
  }
}

/**
 * Connect middleware that serves the shared persistence API:
 *   GET    /api/health
 *   GET    /api/state              -> { values: Record<key, string | null> }
 *   PUT    /api/state              -> { values: Record<key, string | null> } (full replace)
 *   PUT    /api/storage/:key       -> { value: string }
 *   DELETE /api/storage/:key
 */
export function createApiMiddleware(options = {}) {
  const db = openDatabase(resolveDbPath(options.dbPath));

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

    const method = (req.method || 'GET').toUpperCase();

    try {
      if (url.pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, storage: 'sqlite', path: db.path });
        return;
      }

      if (url.pathname === '/api/state') {
        if (method === 'GET') {
          sendJson(res, 200, { values: db.readAll() });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const values = body && typeof body === 'object' ? body.values : null;
          if (!values || typeof values !== 'object' || Array.isArray(values)) {
            sendJson(res, 400, { error: 'Expected { values: object }' });
            return;
          }
          for (const [key, value] of Object.entries(values)) {
            if (!PERSISTENT_KEY_SET.has(key)) {
              sendJson(res, 400, { error: `Unknown key: ${key}` });
              return;
            }
            if (value !== null && typeof value !== 'string') {
              sendJson(res, 400, { error: `Value of ${key} must be a string or null` });
              return;
            }
          }
          db.replaceAll(values);
          sendJson(res, 200, { ok: true });
          return;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }

      if (url.pathname.startsWith('/api/storage/')) {
        const key = decodeURIComponent(url.pathname.slice('/api/storage/'.length));
        if (!PERSISTENT_KEY_SET.has(key)) {
          sendJson(res, 400, { error: 'Unknown storage key' });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          if (!body || typeof body.value !== 'string') {
            sendJson(res, 400, { error: 'Expected { value: string }' });
            return;
          }
          db.setValue(key, body.value);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (method === 'DELETE') {
          db.deleteValue(key);
          sendJson(res, 200, { ok: true });
          return;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500;
      sendJson(res, status, { error: error instanceof Error ? error.message : 'Server error' });
    }
  };

  middleware.close = () => db.close();
  middleware.db = db;
  return middleware;
}
