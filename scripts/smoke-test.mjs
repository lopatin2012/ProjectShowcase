import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.SMOKE_PORT || 4193);
const baseUrl = `http://127.0.0.1:${port}`;
const dbPath = path.join(os.tmpdir(), `showcase-smoke-${process.pid}-${Date.now()}.sqlite`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startServer() {
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      SHOWCASE_DB_PATH: dbPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });

  return { child, output: () => output };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function waitForHealth(server) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new Error(`Server exited early:\n${server.output()}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        const payload = await response.json();
        assert.equal(payload.ok, true);
        assert.equal(payload.storage, 'sqlite');
        return;
      }
    } catch {
      // Server is still starting.
    }
    await sleep(150);
  }
  throw new Error(`Server did not become healthy:\n${server.output()}`);
}

function cookieFrom(response) {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'login sets session cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  return setCookie.split(';')[0];
}

async function login(login, password, remember = false) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password, remember }),
  });
  return response;
}

async function request(pathname, init = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, init);
  const text = await response.text();
  return { response, text };
}

let server = startServer();

try {
  await waitForHealth(server);

  // Static SPA is served from dist/ with security headers.
  const index = await request('/');
  assert.equal(index.response.status, 200);
  assert.match(index.text, /<div id="root"><\/div>/);
  assert.equal(index.response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(index.response.headers.get('x-frame-options'), 'DENY');
  assert.match(index.response.headers.get('content-security-policy') || '', /default-src 'self'/);
  const assetMatch = index.text.match(/(?:src|href)="(\/assets\/[^"]+)"/);
  assert.ok(assetMatch, 'index.html references a built asset');
  const asset = await request(assetMatch[1]);
  assert.equal(asset.response.status, 200);

  // Unauthenticated API access is rejected.
  const unauthState = await request('/api/state');
  assert.equal(unauthState.response.status, 401);
  const unauthUsers = await request('/api/users');
  assert.equal(unauthUsers.response.status, 401);
  const unauthStorage = await request('/api/storage/project-showcase%3Aprojects%3Av1', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: '[]' }),
  });
  assert.equal(unauthStorage.response.status, 401);

  // Wrong credentials are rejected.
  const badLogin = await login('admin', 'wrong-password');
  assert.equal(badLogin.status, 401);
  await badLogin.text();

  // Default admin login works and returns an HttpOnly cookie; password is never exposed.
  const adminLogin = await login('admin', 'admin', true);
  assert.equal(adminLogin.status, 200);
  const adminCookie = cookieFrom(adminLogin);
  const adminPayload = await adminLogin.json();
  assert.equal(adminPayload.session.role, 'admin');
  assert.equal(adminPayload.session.login, 'admin');
  assert.equal('password' in adminPayload.account, false);

  const me = await request('/api/auth/me', { headers: { Cookie: adminCookie } });
  assert.equal(me.response.status, 200);
  assert.equal(JSON.parse(me.text).session.role, 'admin');

  // Admin: empty state, validation, persistence.
  const initial = await request('/api/state', { headers: { Cookie: adminCookie } });
  assert.equal(initial.response.status, 200);
  const initialValues = JSON.parse(initial.text).values;
  assert.equal(initialValues['project-showcase:projects:v1'], null);

  const sampleProjects = JSON.stringify([
    {
      id: 'smoke-project',
      name: 'Smoke test project',
      categoryId: 'd1',
      description: '',
      startDate: '2026-01-01',
      endDate: null,
      importance: 5,
      ownerId: 'admin',
      completed: false,
      customer: '',
      memberIds: ['admin'],
      createdAt: '2026-01-01T00:00:00.000Z',
      tasks: [],
    },
  ]);
  const put = await request('/api/storage/project-showcase%3Aprojects%3Av1', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ value: sampleProjects }),
  });
  assert.equal(put.response.status, 200);

  const badKey = await request('/api/storage/project-showcase%3Ausers%3Av1', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ value: '[]' }),
  });
  assert.equal(badKey.response.status, 400);

  const invalidProjects = await request('/api/storage/project-showcase%3Aprojects%3Av1', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ value: JSON.stringify([{ id: 'x', name: '' }]) }),
  });
  assert.equal(invalidProjects.response.status, 400);

  // Admin creates a user; response and user list never include password fields.
  const createUser = await request('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      login: 'smokeuser',
      password: 'smokepass',
      role: 'developer',
      lastName: 'Тестов',
      firstName: 'Пользователь',
      middleName: '',
      avatar: null,
    }),
  });
  assert.equal(createUser.response.status, 201);
  const createdPayload = JSON.parse(createUser.text);
  assert.equal('password' in createdPayload.user, false);
  assert.equal('password_hash' in createdPayload.user, false);

  const usersList = await request('/api/users', { headers: { Cookie: adminCookie } });
  assert.equal(usersList.response.status, 200);
  const usersPayload = JSON.parse(usersList.text);
  assert.equal(usersPayload.users.length, 1);
  assert.equal('password' in usersPayload.users[0], false);

  // Regular user: cannot access admin endpoints, cannot assign self as owner of another's project or edit others' projects.
  const userLogin = await login('smokeuser', 'smokepass');
  assert.equal(userLogin.status, 200);
  const userCookie = cookieFrom(userLogin);
  const userPayload = await userLogin.json();
  assert.equal(userPayload.session.role, 'developer');
  assert.equal(userPayload.account.id, createdPayload.user.id);

  const forbiddenUsers = await request('/api/users', { headers: { Cookie: userCookie } });
  assert.equal(forbiddenUsers.response.status, 403);

  const hijackOwner = JSON.stringify([
    {
      id: 'smoke-project',
      name: 'Hijacked project',
      categoryId: 'd1',
      description: '',
      startDate: '2026-01-01',
      endDate: null,
      importance: 5,
      ownerId: 'admin',
      completed: false,
      customer: '',
      memberIds: ['admin'],
      createdAt: '2026-01-01T00:00:00.000Z',
      tasks: [],
    },
  ]);
  const forbiddenWrite = await request('/api/storage/project-showcase%3Aprojects%3Av1', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: userCookie },
    body: JSON.stringify({ value: hijackOwner }),
  });
  assert.equal(forbiddenWrite.response.status, 403);

  // Restart server: sessions and SQLite data survive.
  await stopServer(server.child);
  server = startServer();
  await waitForHealth(server);

  const persisted = await request('/api/state', { headers: { Cookie: adminCookie } });
  assert.equal(persisted.response.status, 200);
  const persistedValues = JSON.parse(persisted.text).values;
  assert.equal(persistedValues['project-showcase:projects:v1'], sampleProjects);

  const meAfterRestart = await request('/api/auth/me', { headers: { Cookie: adminCookie } });
  assert.equal(JSON.parse(meAfterRestart.text).session.role, 'admin');

  console.log('Smoke test passed: auth, RBAC, validation, security headers and SQLite persistence across restart.');
} finally {
  await stopServer(server.child);
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}
