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

async function request(pathname, init) {
  const response = await fetch(`${baseUrl}${pathname}`, init);
  const text = await response.text();
  return { response, text };
}

let server = startServer();

try {
  await waitForHealth(server);

  // Static SPA is served from dist/.
  const index = await request('/');
  assert.equal(index.response.status, 200);
  assert.match(index.text, /<div id="root"><\/div>/);
  const assetMatch = index.text.match(/(?:src|href)="(\/assets\/[^"]+)"/);
  assert.ok(assetMatch, 'index.html references a built asset');
  const asset = await request(assetMatch[1]);
  assert.equal(asset.response.status, 200);
  assert.ok(asset.text.length > 0);

  // API starts with an empty state and persists collection writes.
  const initial = await request('/api/state');
  assert.equal(initial.response.status, 200);
  const initialValues = JSON.parse(initial.text).values;
  assert.equal(initialValues['project-showcase:projects:v1'], null);

  const sampleProjects = JSON.stringify([
    { id: 'smoke-project', name: 'Smoke test project', categoryId: 'd1', description: '', startDate: '2026-01-01', endDate: null, importance: 5, memberIds: [], createdAt: '2026-01-01T00:00:00.000Z', tasks: [] },
  ]);
  const put = await request('/api/storage/project-showcase%3Aprojects%3Av1', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: sampleProjects }),
  });
  assert.equal(put.response.status, 200);

  const badKey = await request('/api/storage/not-allowed', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'x' }),
  });
  assert.equal(badKey.response.status, 400);

  await stopServer(server.child);
  server = startServer();
  await waitForHealth(server);

  const persisted = await request('/api/state');
  const persistedValues = JSON.parse(persisted.text).values;
  assert.equal(persistedValues['project-showcase:projects:v1'], sampleProjects);

  console.log('Smoke test passed: static build, API, SQLite persistence across restart.');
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
