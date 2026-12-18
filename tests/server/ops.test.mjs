import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createUser, startApiServer } from '../helpers/api-server.mjs';
import { startFakeSmtp } from '../helpers/fake-smtp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const SMTP_ENV_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_TLS_REJECT_UNAUTHORIZED',
  'SMTP_REQUIRE_TLS',
  'ALERT_EMAIL_TO',
  'EMAIL_RETRY_BACKOFF_SECONDS',
];

function saveEnv(keys) {
  const saved = {};
  for (const key of keys) saved[key] = process.env[key];
  return () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
}

test('history cleanup removes old notifications, outbox, audit, sessions and login attempts', async () => {
  const api = await startApiServer();
  try {
    await api.login('admin', 'admin');
    const oldIso = '2020-01-01T00:00:00.000Z';
    const insertNotification = api.db.prepare(
      'INSERT INTO notifications (id, user_id, type, title, message, project_id, task_id, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertNotification.run('notif-old', 'admin', 'info', 'Старое', '', '', '', '', oldIso);
    insertNotification.run(
      'notif-fresh',
      'admin',
      'info',
      'Свежее',
      '',
      '',
      '',
      '',
      new Date().toISOString(),
    );
    const insertOutbox = api.db.prepare(
      'INSERT INTO email_outbox (id, to_email, subject, text, created_at, sent_at, attempts, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertOutbox.run('mail-old-sent', 'a@example.com', 'old', 'x', oldIso, oldIso, 1, '');
    insertOutbox.run('mail-old-failed', 'a@example.com', 'old', 'x', oldIso, null, 5, 'err');
    insertOutbox.run(
      'mail-fresh',
      'a@example.com',
      'new',
      'x',
      new Date().toISOString(),
      null,
      0,
      '',
    );
    api.db
      .prepare('INSERT INTO audit_log (created_at, action, summary) VALUES (?, ?, ?)')
      .run(oldIso, 'test.old', 'Старая запись');
    api.db
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, remember, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('expired-hash', 'admin', 0, oldIso, oldIso);
    api.db
      .prepare('INSERT INTO login_attempts (attempt_key, attempts, reset_at) VALUES (?, ?, ?)')
      .run('old-attempt', 1, oldIso);

    api.middleware.cleanupHistory();

    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE id = 'notif-old'").get().c,
      0,
    );
    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE id = 'notif-fresh'").get().c,
      1,
    );
    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM email_outbox WHERE id = 'mail-old-sent'").get().c,
      0,
    );
    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM email_outbox WHERE id = 'mail-old-failed'").get().c,
      0,
    );
    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM email_outbox WHERE id = 'mail-fresh'").get().c,
      1,
    );
    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'test.old'").get().c,
      0,
    );
    assert.ok(
      api.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'auth.login'").get().c >=
        1,
    );
    assert.equal(
      api.db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE token_hash = 'expired-hash'").get()
        .c,
      0,
    );
    assert.equal(
      api.db
        .prepare("SELECT COUNT(*) AS c FROM login_attempts WHERE attempt_key = 'old-attempt'")
        .get().c,
      0,
    );
  } finally {
    await api.close();
  }
});

function createValidBackupFile(filePath) {
  const db = new DatabaseSync(filePath);
  try {
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, is_admin INTEGER NOT NULL DEFAULT 0);
      INSERT INTO users (id, is_admin) VALUES ('admin', 1);
      CREATE TABLE projects (id TEXT PRIMARY KEY);
      CREATE TABLE project_members (project_id TEXT, user_id TEXT);
      CREATE TABLE tasks (id TEXT PRIMARY KEY);
      CREATE TABLE task_assignees (task_id TEXT, user_id TEXT);
      CREATE TABLE directions (id TEXT PRIMARY KEY);
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);
    `);
  } finally {
    db.close();
  }
}

test('backup age check script reports fresh, stale, missing and corrupted backups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-backup-age-'));
  const script = path.join(ROOT, 'scripts', 'check-backup-age.mjs');
  const statePath = path.join(dir, 'alert-state.json');
  const run = () =>
    spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        BACKUP_DIR: dir,
        BACKUP_FILE_PREFIX: 'backup',
        BACKUP_MAX_AGE_HOURS: '36',
        ALERT_STATE_FILE: statePath,
        SMTP_HOST: '',
        ALERT_EMAIL_TO: '',
      },
    });
  try {
    const backupFile = path.join(dir, 'backup-fresh.sqlite');
    createValidBackupFile(backupFile);
    const fresh = run();
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.match(fresh.stdout, /OK backup backup-fresh\.sqlite/);
    assert.match(fresh.stdout, /целостность подтверждена/);

    const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
    fs.utimesSync(backupFile, oldTime, oldTime);
    const stale = run();
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /устарела/);

    fs.rmSync(backupFile);
    const missing = run();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /не найдены/);

    fs.writeFileSync(backupFile, 'not a sqlite database');
    const corrupted = run();
    assert.equal(corrupted.status, 1);
    assert.match(corrupted.stderr, /повреждена/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup script verifies integrity and copies backup to offsite directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-backup-script-'));
  const sourceDb = path.join(dir, 'source.sqlite');
  const backupDir = path.join(dir, 'backups');
  const offsiteDir = path.join(dir, 'offsite');
  try {
    const db = new DatabaseSync(sourceDb);
    try {
      db.exec("CREATE TABLE t (value TEXT); INSERT INTO t VALUES ('ok');");
    } finally {
      db.close();
    }
    const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'backup-db.mjs')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        SHOWCASE_DB_PATH: sourceDb,
        SHOWCASE_BACKUP_DIR: backupDir,
        BACKUP_OFFSITE_DIR: offsiteDir,
        BACKUP_RETENTION_DAYS: '30',
        SMTP_HOST: '',
        ALERT_EMAIL_TO: '',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /создана и проверена/);
    assert.match(result.stdout, /offsite:/);
    const localFiles = fs.readdirSync(backupDir).filter((file) => file.endsWith('.sqlite'));
    const offsiteFiles = fs.readdirSync(offsiteDir).filter((file) => file.endsWith('.sqlite'));
    assert.equal(localFiles.length, 1);
    assert.deepEqual(offsiteFiles, localFiles);
    const copy = new DatabaseSync(path.join(backupDir, localFiles[0]), { readOnly: true });
    try {
      const integrity = copy
        .prepare('PRAGMA integrity_check')
        .all()
        .map((row) => String(Object.values(row)[0]).toLowerCase());
      assert.deepEqual(integrity, ['ok']);
    } finally {
      copy.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-system script reports okay and size limit failure', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-system-'));
  const dbFile = path.join(dir, 'showcase.sqlite');
  const statePath = path.join(dir, 'alert-state.json');
  try {
    fs.writeFileSync(dbFile, Buffer.alloc(1024));
    const run = (maxMb) =>
      spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-system.mjs')], {
        encoding: 'utf8',
        env: {
          ...process.env,
          SHOWCASE_DB_PATH: dbFile,
          DB_MAX_SIZE_MB: String(maxMb),
          DISK_MIN_FREE_MB: '0',
          ALERT_STATE_FILE: statePath,
          SMTP_HOST: '',
          ALERT_EMAIL_TO: '',
        },
      });
    const ok = run(10);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /OK system/);

    fs.writeFileSync(dbFile, Buffer.alloc(2 * 1024 * 1024));
    const tooBig = run(1);
    assert.equal(tooBig.status, 1);
    assert.match(tooBig.stderr, /превышает лимит/);

    fs.rmSync(dbFile);
    const missing = run(10);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /не найдена/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function runNodeScript(scriptPath, env, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], { env });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
}

test('check-health script sends failure alert, respects cooldown and sends recovery', async () => {
  const smtp = await startFakeSmtp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-health-check-'));
  const statePath = path.join(dir, 'alert-state.json');
  let healthy = false;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/health' && healthy) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, storage: 'sqlite' }));
      return;
    }
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/health`;
  const env = {
    ...process.env,
    HEALTHCHECK_URL: url,
    HEALTHCHECK_TIMEOUT_MS: '2000',
    ALERT_EMAIL_TO: 'ops@example.com',
    ALERT_COOLDOWN_SECONDS: '900',
    ALERT_STATE_FILE: statePath,
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: 'false',
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'showcase@example.com',
    SMTP_REQUIRE_TLS: 'false',
  };
  const script = path.join(ROOT, 'scripts', 'check-health.mjs');
  try {
    const failed = await runNodeScript(script, env);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Health check failed/);
    const messagesAfterFailure = smtp.received.filter((item) => item.data).length;
    assert.equal(messagesAfterFailure, 1);
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8'))[url].failing, true);

    const duplicate = await runNodeScript(script, env);
    assert.equal(duplicate.status, 1);
    assert.equal(smtp.received.filter((item) => item.data).length, 1);

    healthy = true;
    const recovered = await runNodeScript(script, env);
    assert.equal(recovered.status, 0);
    assert.match(recovered.stdout, /OK /);
    assert.equal(smtp.received.filter((item) => item.data).length, 2);
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8'))[url].failing, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => smtp.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sqlite maintenance endpoint runs optimize/vacuum, respects schedule and audits', async () => {
  const api = await startApiServer();
  try {
    const admin = await api.login('admin', 'admin');
    await createUser(api, admin.cookie, { login: 'ivan', password: 'ivanpass1' });
    const ivanSession = await api.login('ivan', 'ivanpass1');

    const forbidden = await api.request('/api/admin/maintenance/sqlite', {
      method: 'POST',
      cookie: ivanSession.cookie,
      body: { vacuum: true },
    });
    assert.equal(forbidden.status, 403);

    const manual = await api.request('/api/admin/maintenance/sqlite', {
      method: 'POST',
      cookie: admin.cookie,
      body: { vacuum: true },
    });
    assert.equal(manual.status, 200);
    assert.equal(manual.data.result.optimized, true);
    assert.equal(manual.data.result.vacuumed, true);
    assert.equal(manual.data.result.error, null);
    assert.ok(manual.data.result.beforeBytes >= 0);
    assert.ok(manual.data.metrics.db.lastVacuumAt);

    const audit = await api.request('/api/audit?action=maintenance.sqlite', {
      cookie: admin.cookie,
    });
    assert.ok(audit.data.entries.length >= 1);
    assert.equal(audit.data.entries[0].actorLogin, 'admin');

    const automatic = api.middleware.runSqliteMaintenance();
    assert.equal(automatic.optimized, true);
    assert.equal(automatic.vacuumed, false);
    assert.equal(automatic.skippedVacuumReason, 'not_due');
  } finally {
    await api.close();
  }
});

test('admin metrics endpoint is admin-only and access log emits JSON', async () => {
  const restoreEnv = saveEnv(['ACCESS_LOG']);
  process.env.ACCESS_LOG = 'true';
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  const api = await startApiServer();
  try {
    await api.request('/api/health');
    const admin = await api.login('admin', 'admin');
    const user = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
    });
    const userSession = await api.login('ivan', 'ivanpass1');
    const forbidden = await api.request('/api/admin/metrics', { cookie: userSession.cookie });
    assert.equal(forbidden.status, 403);
    const metricsResponse = await api.request('/api/admin/metrics', { cookie: admin.cookie });
    assert.equal(metricsResponse.status, 200);
    assert.ok(metricsResponse.data.metrics.http.requests >= 1);
    assert.ok(metricsResponse.data.metrics.db.users >= 2);
    assert.equal(typeof metricsResponse.data.metrics.memory.rssBytes, 'number');
    assert.equal(user.status, 201);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(
      logs.some((line) => {
        try {
          const parsed = JSON.parse(line);
          return parsed.type === 'access' && parsed.path === '/api/health';
        } catch {
          return false;
        }
      }),
      'JSON access log for /api/health',
    );
  } finally {
    console.log = originalLog;
    await api.close();
    restoreEnv();
  }
});

test('public health hides database path and accounts hide other users emails', async () => {
  const api = await startApiServer();
  try {
    const health = await fetch(`${api.baseUrl}/api/health`).then((response) => response.json());
    assert.equal(health.ok, true);
    assert.equal('path' in health, false);

    const admin = await api.login('admin', 'admin');
    const ivan = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
      email: 'ivan@example.com',
    });
    const petr = await createUser(api, admin.cookie, {
      login: 'petr',
      password: 'petrpass1',
      role: 'engineer',
      email: 'petr@example.com',
    });
    const ivanSession = await api.login('ivan', 'ivanpass1');
    const accounts = await api.request('/api/accounts', { cookie: ivanSession.cookie });
    assert.equal(accounts.status, 200);
    const self = accounts.data.accounts.find((account) => account.id === ivan.data.user.id);
    const other = accounts.data.accounts.find((account) => account.id === petr.data.user.id);
    assert.equal(self.email, 'ivan@example.com');
    assert.equal(other.email, '');

    const users = await api.request('/api/users', { cookie: admin.cookie });
    assert.equal(
      users.data.users.find((user) => user.id === petr.data.user.id).email,
      'petr@example.com',
    );
  } finally {
    await api.close();
  }
});

test('outbox retries with backoff and alerts admin after final failure', async () => {
  const restoreEnv = saveEnv(SMTP_ENV_KEYS);
  const api = await startApiServer();
  try {
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = '1';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_FROM = 'showcase@example.com';
    process.env.SMTP_REQUIRE_TLS = 'false';
    process.env.EMAIL_RETRY_BACKOFF_SECONDS = '60,300,900,3600';
    const admin = await api.login('admin', 'admin');
    const created = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
      email: 'ivan@example.com',
    });
    assert.equal(created.status, 201);
    const table = api.db.prepare('SELECT * FROM email_outbox WHERE sent_at IS NULL').get();
    assert.ok(table);
    await api.middleware.processEmailOutbox();
    let row = api.db.prepare('SELECT * FROM email_outbox WHERE id = ?').get(table.id);
    assert.equal(row.attempts, 1);
    assert.ok(row.next_attempt_at);
    assert.ok(Date.parse(row.next_attempt_at) > Date.now());
    for (let index = 0; index < 4; index += 1) {
      api.db.prepare("UPDATE email_outbox SET next_attempt_at = '' WHERE id = ?").run(table.id);
      await api.middleware.processEmailOutbox();
      row = api.db.prepare('SELECT * FROM email_outbox WHERE id = ?').get(table.id);
    }
    assert.equal(row.attempts, 5);
    assert.equal(row.next_attempt_at, '');
    const notifications = api.db
      .prepare(
        "SELECT COUNT(*) AS c FROM notifications WHERE user_id = 'admin' AND title = 'Письмо не отправлено'",
      )
      .get().c;
    assert.equal(notifications, 1);
    const audit = await api.request('/api/audit?action=mail.outbox_failed', {
      cookie: admin.cookie,
    });
    assert.ok(audit.data.entries.length >= 1);
  } finally {
    await api.close();
    restoreEnv();
  }
});

test('TRUST_PROXY controls forwarded proto and forwarded-for handling', async () => {
  const restoreEnv = saveEnv(['TRUST_PROXY']);
  try {
    delete process.env.TRUST_PROXY;
    const untrusted = await startApiServer();
    try {
      const response = await untrusted.request('/api/auth/login', {
        method: 'POST',
        body: { login: 'admin', password: 'admin' },
        headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.5' },
      });
      assert.equal(response.status, 200);
      assert.doesNotMatch(response.response.headers.get('set-cookie') || '', /;\s*Secure/i);
    } finally {
      await untrusted.close();
    }

    process.env.TRUST_PROXY = '127.0.0.1';
    const trusted = await startApiServer();
    try {
      const secureLogin = await trusted.request('/api/auth/login', {
        method: 'POST',
        body: { login: 'admin', password: 'admin' },
        headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.1' },
      });
      assert.equal(secureLogin.status, 200);
      assert.match(secureLogin.response.headers.get('set-cookie') || '', /;\s*Secure/i);

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const failed = await trusted.request('/api/auth/login', {
          method: 'POST',
          body: { login: 'admin', password: 'wrong' },
          headers: { 'X-Forwarded-For': '203.0.113.10' },
        });
        assert.equal(failed.status, 401);
      }
      const blocked = await trusted.request('/api/auth/login', {
        method: 'POST',
        body: { login: 'admin', password: 'wrong' },
        headers: { 'X-Forwarded-For': '203.0.113.10' },
      });
      assert.equal(blocked.status, 429);
      const otherIp = await trusted.request('/api/auth/login', {
        method: 'POST',
        body: { login: 'admin', password: 'wrong' },
        headers: { 'X-Forwarded-For': '203.0.113.11' },
      });
      assert.equal(otherIp.status, 401);
    } finally {
      await trusted.close();
    }

    process.env.TRUST_PROXY = '10.0.0.1';
    const otherProxy = await startApiServer();
    try {
      const response = await otherProxy.request('/api/auth/login', {
        method: 'POST',
        body: { login: 'admin', password: 'admin' },
        headers: { 'X-Forwarded-Proto': 'https' },
      });
      assert.equal(response.status, 200);
      assert.doesNotMatch(response.response.headers.get('set-cookie') || '', /;\s*Secure/i);
    } finally {
      await otherProxy.close();
    }
  } finally {
    restoreEnv();
  }
});

test('mail diagnostics: admin status, test email, outbox retry and audit', async () => {
  const restoreEnv = saveEnv(SMTP_ENV_KEYS);
  const smtp = await startFakeSmtp();
  const api = await startApiServer();
  try {
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(smtp.port);
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'mailer';
    process.env.SMTP_PASS = 'secret';
    process.env.SMTP_FROM = 'showcase@example.com';
    process.env.SMTP_TLS_REJECT_UNAUTHORIZED = 'true';
    process.env.SMTP_REQUIRE_TLS = 'false';
    process.env.ALERT_EMAIL_TO = 'ops@example.com';

    const admin = await api.login('admin', 'admin');
    const created = await createUser(api, admin.cookie, {
      login: 'ivan',
      password: 'ivanpass1',
      email: 'ivan@example.com',
    });
    assert.equal(created.status, 201);
    const userSession = await api.login('ivan', 'ivanpass1');

    assert.equal(
      (await api.request('/api/admin/mail/status', { cookie: userSession.cookie })).status,
      403,
    );
    const forbiddenTest = await api.request('/api/admin/mail/test', {
      method: 'POST',
      cookie: userSession.cookie,
      body: { to: 'test@example.com' },
    });
    assert.equal(forbiddenTest.status, 403);

    const status = await api.request('/api/admin/mail/status', { cookie: admin.cookie });
    assert.equal(status.status, 200);
    assert.equal(status.data.mail.configured, true);
    assert.equal(status.data.mail.host, '127.0.0.1');
    assert.equal(status.data.mail.port, smtp.port);
    assert.equal(status.data.mail.from, 'showcase@example.com');
    assert.deepEqual(status.data.mail.alertRecipients, ['ops@example.com']);
    assert.ok(status.data.mail.outbox.pending >= 1);
    assert.ok(
      status.data.mail.outbox.items.some((item) => item.subject.includes('Добро пожаловать')),
    );

    const sent = await api.request('/api/admin/mail/test', {
      method: 'POST',
      cookie: admin.cookie,
      body: { to: 'test@example.com' },
    });
    assert.equal(sent.status, 200);
    assert.equal(sent.data.ok, true);
    assert.ok(smtp.received.some((item) => item.to?.includes('test@example.com')));

    const invalid = await api.request('/api/admin/mail/test', {
      method: 'POST',
      cookie: admin.cookie,
      body: { to: 'not-an-email' },
    });
    assert.equal(invalid.status, 400);

    const retry = await api.request('/api/admin/mail/retry', {
      method: 'POST',
      cookie: admin.cookie,
    });
    assert.equal(retry.status, 200);
    assert.ok(retry.data.reset >= 1);

    const audit = await api.request('/api/audit?action=mail.test_sent', { cookie: admin.cookie });
    assert.ok(audit.data.entries.length >= 1);
  } finally {
    await api.close();
    await new Promise((resolve) => smtp.server.close(resolve));
    restoreEnv();
  }
});

test('mail diagnostics reports SMTP not configured and rejects test send', async () => {
  const restoreEnv = saveEnv(SMTP_ENV_KEYS);
  const api = await startApiServer();
  try {
    delete process.env.SMTP_HOST;
    delete process.env.ALERT_EMAIL_TO;
    const admin = await api.login('admin', 'admin');
    const status = await api.request('/api/admin/mail/status', { cookie: admin.cookie });
    assert.equal(status.status, 200);
    assert.equal(status.data.mail.configured, false);
    const sent = await api.request('/api/admin/mail/test', {
      method: 'POST',
      cookie: admin.cookie,
      body: { to: 'test@example.com' },
    });
    assert.equal(sent.status, 400);
    assert.match(sent.data.error, /SMTP не настроен/);
  } finally {
    await api.close();
    restoreEnv();
  }
});
