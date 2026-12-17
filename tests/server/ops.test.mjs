import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  'ALERT_EMAIL_TO',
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

test('backup age check script reports fresh, stale and missing backups', () => {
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
    fs.writeFileSync(backupFile, 'sqlite');
    const fresh = run();
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.match(fresh.stdout, /OK backup backup-fresh\.sqlite/);

    const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
    fs.utimesSync(backupFile, oldTime, oldTime);
    const stale = run();
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /устарела/);

    fs.rmSync(backupFile);
    const missing = run();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /не найдены/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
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
