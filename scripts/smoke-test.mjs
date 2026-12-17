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

async function login(loginName, password, remember = false) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: loginName, password, remember }),
  });
  return response;
}

async function request(pathname, init = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, init);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { response, text, data };
}

function jsonHeaders(cookie) {
  return {
    'Content-Type': 'application/json',
    ...(cookie ? { Cookie: cookie } : {}),
  };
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
  assert.equal((await request('/api/bootstrap')).response.status, 401);
  assert.equal((await request('/api/projects')).response.status, 401);
  assert.equal((await request('/api/users')).response.status, 401);
  assert.equal(
    (
      await request('/api/projects', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ name: 'x' }),
      })
    ).response.status,
    401,
  );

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
  assert.equal('password' in adminPayload.account, false);

  const me = await request('/api/auth/me', { headers: { Cookie: adminCookie } });
  assert.equal(me.response.status, 200);
  assert.equal(me.data.session.role, 'admin');

  // Admin: bootstrap empty state, granular create/update + version conflict.
  const bootstrap = await request('/api/bootstrap', { headers: { Cookie: adminCookie } });
  assert.equal(bootstrap.response.status, 200);
  assert.deepEqual(bootstrap.data.projects, []);
  assert.deepEqual(bootstrap.data.directions, []);
  assert.equal(bootstrap.data.revision.projects, 0);

  const createdDirection = await request('/api/directions', {
    method: 'POST',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({ name: 'Разработка', colorId: 'blue' }),
  });
  assert.equal(createdDirection.response.status, 201);
  const direction = createdDirection.data.direction;
  assert.equal(direction.version, 1);

  const createdProject = await request('/api/projects', {
    method: 'POST',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({
      name: 'Smoke test project',
      categoryId: direction.id,
      description: '',
      startDate: '2026-01-01',
      endDate: null,
      importance: 5,
      ownerId: 'admin',
      customer: '',
      memberIds: ['admin'],
    }),
  });
  assert.equal(createdProject.response.status, 201);
  const project = createdProject.data.project;
  assert.equal(project.version, 1);
  assert.equal(project.tasks.length, 0);

  const invalidProjects = await request('/api/projects', {
    method: 'POST',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({ name: '' }),
  });
  assert.equal(invalidProjects.response.status, 400);

  const patchedProject = await request(`/api/projects/${encodeURIComponent(project.id)}`, {
    method: 'PATCH',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({
      expectedVersion: 1,
      patch: {
        name: 'Smoke test project (updated)',
        categoryId: direction.id,
        description: '',
        startDate: '2026-01-01',
        endDate: null,
        importance: 5,
        ownerId: 'admin',
        customer: 'Заказчик',
        memberIds: ['admin'],
      },
    }),
  });
  assert.equal(patchedProject.response.status, 200);
  assert.equal(patchedProject.data.project.version, 2);
  assert.equal(patchedProject.data.project.name, 'Smoke test project (updated)');

  // Stale version is rejected with 409 and current project payload.
  const conflict = await request(`/api/projects/${encodeURIComponent(project.id)}`, {
    method: 'PATCH',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({
      expectedVersion: 1,
      patch: { name: 'Stale write' },
    }),
  });
  assert.equal(conflict.response.status, 409);
  assert.equal(conflict.data.code, 'VERSION_CONFLICT');
  assert.equal(conflict.data.currentProject.version, 2);

  // Granular task endpoint + atomic overdue reschedule task.
  const createdTask = await request(
    `/api/projects/${encodeURIComponent(project.id)}/tasks`,
    {
      method: 'POST',
      headers: jsonHeaders(adminCookie),
      body: JSON.stringify({
        expectedVersion: 2,
        parentTaskId: null,
        task: {
          title: 'Просроченная задача',
          description: '',
          baseCost: 3,
          startDate: '2026-01-01',
          endDate: '2026-01-10',
          completed: false,
          assigneeIds: ['admin'],
        },
      }),
    },
  );
  assert.equal(createdTask.response.status, 201);
  const taskProject = createdTask.data.project;
  assert.equal(taskProject.version, 3);
  const taskId = taskProject.tasks[0].id;
  assert.equal(taskProject.tasks[0].creatorId, 'admin');

  const movedTask = await request(
    `/api/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      headers: jsonHeaders(adminCookie),
      body: JSON.stringify({
        expectedVersion: 3,
        patch: {
          title: 'Просроченная задача',
          description: '',
          baseCost: 3,
          startDate: '2026-01-01',
          endDate: '2026-12-31',
          completed: false,
          assigneeIds: ['admin'],
        },
      }),
    },
  );
  assert.equal(movedTask.response.status, 200);
  assert.equal(movedTask.data.project.version, 4);
  assert.ok(movedTask.data.project.tasks.some((task) => task.title === 'Перенос даты завершения'));

  // Admin creates a user; response and user list never include password fields.
  const createUser = await request('/api/users', {
    method: 'POST',
    headers: jsonHeaders(adminCookie),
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
  assert.equal('password' in createUser.data.user, false);
  assert.equal('password_hash' in createUser.data.user, false);
  const createdUserId = createUser.data.user.id;

  const shortPasswordUser = await request('/api/users', {
    method: 'POST',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({
      login: 'shortpass',
      password: 'short',
      role: 'developer',
      lastName: 'Короткий',
      firstName: 'Пароль',
      middleName: '',
      avatar: null,
    }),
  });
  assert.equal(shortPasswordUser.response.status, 400);

  const usersList = await request('/api/users', { headers: { Cookie: adminCookie } });
  assert.equal(usersList.response.status, 200);
  assert.equal(usersList.data.users.length, 1);
  assert.equal('password' in usersList.data.users[0], false);

  // Regular user: cannot access admin endpoints, cannot edit others' projects.
  const userLogin = await login('smokeuser', 'smokepass');
  assert.equal(userLogin.status, 200);
  const userCookie = cookieFrom(userLogin);
  const forbiddenUsers = await request('/api/users', { headers: { Cookie: userCookie } });
  assert.equal(forbiddenUsers.response.status, 403);

  const forbiddenWrite = await request(
    `/api/projects/${encodeURIComponent(project.id)}`,
    {
      method: 'PATCH',
      headers: jsonHeaders(userCookie),
      body: JSON.stringify({
        expectedVersion: 4,
        patch: { name: 'Hijacked project' },
      }),
    },
  );
  assert.equal(forbiddenWrite.response.status, 403);

  // Full backup is admin-only; ordinary users get 403.
  const forbiddenBackup = await fetch(`${baseUrl}/api/admin/backup`, {
    headers: { Cookie: userCookie },
  });
  assert.equal(forbiddenBackup.status, 403);
  await forbiddenBackup.arrayBuffer();

  const backupResponse = await fetch(`${baseUrl}/api/admin/backup`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(backupResponse.status, 200);
  assert.match(backupResponse.headers.get('content-disposition') || '', /\.sqlite/);
  const backupBuffer = Buffer.from(await backupResponse.arrayBuffer());
  assert.equal(backupBuffer.subarray(0, 16).toString('latin1'), 'SQLite format 3\u0000');

  // Admin reset user password (min 8 chars), old sessions revoked.
  const resetPassword = await request(
    `/api/users/${encodeURIComponent(createdUserId)}`,
    {
      method: 'PATCH',
      headers: jsonHeaders(adminCookie),
      body: JSON.stringify({
        lastName: 'Тестов',
        firstName: 'Пользователь',
        middleName: '',
        avatar: null,
        role: 'developer',
        password: 'resetpass1',
      }),
    },
  );
  assert.equal(resetPassword.response.status, 200);
  assert.equal(resetPassword.data.passwordChanged, true);
  assert.equal((await request('/api/accounts', { headers: { Cookie: userCookie } })).response.status, 401);
  assert.equal((await login('smokeuser', 'smokepass')).status, 401);

  const afterReset = await login('smokeuser', 'resetpass1');
  assert.equal(afterReset.status, 200);
  const resetUserCookie = cookieFrom(afterReset);
  const shortNewPassword = await request('/api/auth/change-password', {
    method: 'POST',
    headers: jsonHeaders(resetUserCookie),
    body: JSON.stringify({ currentPassword: 'resetpass1', newPassword: 'short' }),
  });
  assert.equal(shortNewPassword.response.status, 400);

  const selfChange = await request('/api/auth/change-password', {
    method: 'POST',
    headers: jsonHeaders(resetUserCookie),
    body: JSON.stringify({ currentPassword: 'resetpass1', newPassword: 'changedpass1' }),
  });
  assert.equal(selfChange.response.status, 200);
  assert.equal((await login('smokeuser', 'resetpass1')).status, 401);
  assert.equal((await login('smokeuser', 'changedpass1')).status, 200);

  // Restore replaces everything from backup and keeps the current admin session.
  const extraProject = await request('/api/projects', {
    method: 'POST',
    headers: jsonHeaders(adminCookie),
    body: JSON.stringify({
      name: 'After backup',
      categoryId: direction.id,
      description: '',
      startDate: '2026-01-01',
      endDate: null,
      importance: 5,
      ownerId: 'admin',
      customer: '',
      memberIds: ['admin'],
    }),
  });
  assert.equal(extraProject.response.status, 201);

  const invalidRestore = await fetch(`${baseUrl}/api/admin/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: adminCookie },
    body: Buffer.from('not a sqlite database'),
  });
  assert.equal(invalidRestore.status, 400);
  await invalidRestore.arrayBuffer();

  const restoreResponse = await fetch(`${baseUrl}/api/admin/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: adminCookie },
    body: backupBuffer,
  });
  assert.equal(restoreResponse.status, 200);
  const restoreJson = await restoreResponse.json();
  assert.equal(restoreJson.ok, true);

  const afterRestore = await request('/api/bootstrap', { headers: { Cookie: adminCookie } });
  assert.equal(afterRestore.response.status, 200);
  assert.equal(
    afterRestore.data.projects.some((item) => item.name === 'After backup'),
    false,
  );
  const restoredProject = afterRestore.data.projects.find((item) => item.id === project.id);
  assert.ok(restoredProject);
  assert.equal(restoredProject.version, 4);
  assert.ok(restoredProject.tasks.some((task) => task.title === 'Перенос даты завершения'));

  // Restart server: sessions, versions and normalized SQLite data survive.
  await stopServer(server.child);
  server = startServer();
  await waitForHealth(server);

  const persisted = await request('/api/bootstrap', { headers: { Cookie: adminCookie } });
  assert.equal(persisted.response.status, 200);
  const persistedProject = persisted.data.projects.find((item) => item.id === project.id);
  assert.ok(persistedProject);
  assert.equal(persistedProject.version, 4);
  assert.equal(persistedProject.name, 'Smoke test project (updated)');
  assert.ok(persistedProject.tasks.some((task) => task.title === 'Перенос даты завершения'));
  assert.equal(persisted.data.directions.length, 1);

  const meAfterRestart = await request('/api/auth/me', { headers: { Cookie: adminCookie } });
  assert.equal(JSON.parse(meAfterRestart.text).session.role, 'admin');

  console.log('Smoke test passed: auth, RBAC, granular API, version conflicts, validation, security headers and SQLite persistence.');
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
