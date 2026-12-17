import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.MIGRATION_TEST_PORT || 4194);
const baseUrl = `http://127.0.0.1:${port}`;
const dbPath = path.join(os.tmpdir(), `showcase-migration-${process.pid}-${Date.now()}.sqlite`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function seedLegacyDatabase() {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const insert = db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)');
  const now = new Date().toISOString();
  const projects = [
    {
      id: 'legacy-project',
      name: 'Старый проект',
      categoryId: 'legacy-direction',
      description: '',
      startDate: '2026-01-01',
      endDate: null,
      importance: 7,
      ownerId: 'user-ivan',
      completed: false,
      customer: '',
      memberIds: ['admin', 'user-ivan'],
      createdAt: now,
      tasks: [
        {
          id: 'legacy-task',
          title: 'Старая задача',
          description: '',
          baseCost: 4,
          startDate: '2026-01-02',
          endDate: '2026-12-31',
          completed: false,
          creatorId: 'admin',
          assigneeIds: ['user-ivan'],
          assigneeId: 'user-ivan',
          createdAt: now,
          children: [],
        },
      ],
    },
  ];
  insert.run(
    'project-showcase:credentials:v1',
    JSON.stringify({ login: 'admin', password: 'legacy-pass' }),
    now,
  );
  insert.run(
    'project-showcase:admin-profile:v1',
    JSON.stringify({ lastName: 'Админ', firstName: 'Главный', middleName: '', avatar: null }),
    now,
  );
  insert.run(
    'project-showcase:users:v1',
    JSON.stringify([
      {
        id: 'user-ivan',
        login: 'ivan',
        password: 'ivanpass',
        role: 'developer',
        lastName: 'Иванов',
        firstName: 'Иван',
        middleName: '',
        avatar: null,
        createdAt: now,
      },
    ]),
    now,
  );
  insert.run('project-showcase:projects:v1', JSON.stringify(projects), now);
  insert.run(
    'project-showcase:directions:v1',
    JSON.stringify([
      { id: 'legacy-direction', name: 'Разработка', colorId: 'blue', createdAt: now },
    ]),
    now,
  );
  db.close();
}

function startServer() {
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', SHOWCASE_DB_PATH: dbPath },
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
    if (server.child.exitCode !== null) throw new Error(`Server exited early:\n${server.output()}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        await response.text();
        return;
      }
    } catch {
      // still starting
    }
    await sleep(150);
  }
  throw new Error(`Server did not become healthy:\n${server.output()}`);
}

async function post(pathname, body, headers = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { response, text };
}

seedLegacyDatabase();
const server = startServer();

try {
  await waitForHealth(server);

  // Legacy admin password and legacy user password are migrated to scrypt hashes.
  const adminLogin = await post('/api/auth/login', { login: 'admin', password: 'legacy-pass' });
  assert.equal(adminLogin.response.status, 200);
  const adminCookie = adminLogin.response.headers.get('set-cookie').split(';')[0];
  const adminJson = JSON.parse(adminLogin.text);
  assert.equal(adminJson.account.lastName, 'Админ');

  const userLogin = await post('/api/auth/login', { login: 'ivan', password: 'ivanpass' });
  assert.equal(userLogin.response.status, 200);
  assert.equal(JSON.parse(userLogin.text).session.role, 'developer');

  const bootstrap = await fetch(`${baseUrl}/api/bootstrap`, { headers: { Cookie: adminCookie } });
  assert.equal(bootstrap.status, 200);
  const data = await bootstrap.json();
  assert.equal(data.projects.length, 1);
  assert.equal(data.projects[0].name, 'Старый проект');
  assert.equal(data.projects[0].ownerId, 'user-ivan');
  assert.equal(data.projects[0].version, 1);
  assert.equal(data.projects[0].tasks[0].title, 'Старая задача');
  assert.equal(data.projects[0].tasks[0].assigneeIds[0], 'user-ivan');
  assert.equal(data.directions[0].name, 'Разработка');
  assert.equal(data.revision.projects, 1);

  // Rate limiting: sixth failed attempt is blocked.
  for (let i = 0; i < 5; i += 1) {
    const attempt = await post('/api/auth/login', { login: 'ghost', password: 'wrong' });
    assert.equal(attempt.response.status, 401);
  }
  const blocked = await post('/api/auth/login', { login: 'ghost', password: 'wrong' });
  assert.equal(blocked.response.status, 429);
  assert.match(blocked.text, /Слишком много попыток/);

  await stopServer(server.child);

  const db = new DatabaseSync(dbPath);
  const stateKeys = db
    .prepare('SELECT key FROM app_state ORDER BY key')
    .all()
    .map((row) => row.key);
  assert.deepEqual(stateKeys, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM projects').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM tasks').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM project_members').get().c, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM task_assignees').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM directions').get().c, 1);
  const users = db
    .prepare('SELECT login, password_hash, is_admin FROM users ORDER BY is_admin DESC')
    .all();
  assert.equal(users.length, 2);
  assert.equal(users[0].login, 'admin');
  assert.equal(users[0].is_admin, 1);
  for (const user of users) {
    assert.match(user.password_hash, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    assert.equal(user.password_hash.includes('legacy-pass'), false);
    assert.equal(user.password_hash.includes('ivanpass'), false);
  }
  db.close();

  console.log(
    'Migration test passed: legacy plaintext users/credentials migrated, legacy keys removed, rate limit works.',
  );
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
