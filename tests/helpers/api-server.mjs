import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiMiddleware } from '../../server/api.mjs';

export function toLocalIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(days, base = new Date()) {
  const date = new Date(base);
  date.setDate(date.getDate() + days);
  return toLocalIsoDate(date);
}

export async function startApiServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-test-'));
  const dbPath = path.join(dir, 'showcase.sqlite');
  const middleware = createApiMiddleware({ dbPath });
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 404;
      res.end('Not found');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
    const isBuffer = Buffer.isBuffer(body);
    const response = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined && !isBuffer ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: isBuffer ? body : JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { response, status: response.status, text, data };
  }

  async function login(loginName, password, remember = false) {
    const result = await request('/api/auth/login', {
      method: 'POST',
      body: { login: loginName, password, remember },
    });
    const cookie = result.response.headers.get('set-cookie')?.split(';')[0] ?? null;
    return { ...result, cookie };
  }

  async function close() {
    await new Promise((resolve) => server.close(resolve));
    middleware.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { baseUrl, dbPath, middleware, db: middleware.db, request, login, close };
}

export async function createUser(api, adminCookie, overrides = {}) {
  const result = await api.request('/api/users', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      login: 'ivan',
      password: 'ivanpass1',
      role: 'developer',
      lastName: 'Иванов',
      firstName: 'Иван',
      middleName: '',
      avatar: null,
      ...overrides,
    },
  });
  return result;
}

export async function createDirection(api, cookie, overrides = {}) {
  return api.request('/api/directions', {
    method: 'POST',
    cookie,
    body: { name: 'Разработка', colorId: 'blue', ...overrides },
  });
}
