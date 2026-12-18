import assert from 'node:assert/strict';
import test from 'node:test';
import { getAlertRecipients, getMailConfig, sendMail } from '../../server/mailer.mjs';
import { startFakeSmtp } from '../helpers/fake-smtp.mjs';

test('SMTP mailer sends UTF-8 email via AUTH PLAIN', async () => {
  const smtp = await startFakeSmtp();
  try {
    const env = {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: 'false',
      SMTP_USER: 'mailer',
      SMTP_PASS: 'secret',
      SMTP_FROM: 'showcase@example.com',
      SMTP_TLS_REJECT_UNAUTHORIZED: 'true',
      SMTP_REQUIRE_TLS: 'false',
      ALERT_EMAIL_TO: 'admin@example.com, ops@example.com',
    };
    const config = getMailConfig(env);
    assert.equal(config.port, smtp.port);
    assert.equal(config.secure, false);
    assert.equal(config.requireTls, false);
    assert.deepEqual(getAlertRecipients(env), ['admin@example.com', 'ops@example.com']);

    const result = await sendMail({
      to: ['user@example.com'],
      subject: 'Тестовое письмо',
      text: 'Привет! Проверка SMTP.',
      env,
    });
    assert.equal(result.ok, true);
    assert.ok(smtp.received.some((item) => item.from?.includes('showcase@example.com')));
    assert.ok(smtp.received.some((item) => item.to?.includes('user@example.com')));
    const messageEntry = smtp.received.find((item) => item.data);
    assert.ok(messageEntry);
    assert.match(messageEntry.data, /Subject: =\?UTF-8\?B\?/);
    const body = messageEntry.data.split('\r\n\r\n')[1].replace(/\r\n/g, '');
    assert.equal(Buffer.from(body, 'base64').toString('utf8'), 'Привет! Проверка SMTP.');
  } finally {
    await new Promise((resolve) => smtp.server.close(resolve));
  }
});

test('SMTP mailer sends multipart/alternative when HTML is provided', async () => {
  const smtp = await startFakeSmtp();
  try {
    const env = {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: 'false',
      SMTP_FROM: 'showcase@example.com',
      SMTP_REQUIRE_TLS: 'false',
    };
    const result = await sendMail({
      to: 'user@example.com',
      subject: 'HTML письмо',
      text: 'Текстовая версия',
      html: '<!doctype html><html><body><h1>Заголовок</h1></body></html>',
      env,
    });
    assert.equal(result.ok, true);
    const messageEntry = smtp.received.find((item) => item.data);
    assert.ok(messageEntry);
    assert.match(messageEntry.data, /Content-Type: multipart\/alternative; boundary=/);
    assert.match(messageEntry.data, /Content-Type: text\/html; charset=UTF-8/);
    const htmlMatch = messageEntry.data.match(
      /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/,
    );
    assert.ok(htmlMatch);
    const html = Buffer.from(htmlMatch[1].replace(/\r\n/g, ''), 'base64').toString('utf8');
    assert.match(html, /<h1>Заголовок<\/h1>/);
  } finally {
    await new Promise((resolve) => smtp.server.close(resolve));
  }
});

test('SMTP mailer requires TLS by default and rejects plaintext server', async () => {
  const smtp = await startFakeSmtp();
  try {
    const env = {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: 'false',
      SMTP_FROM: 'showcase@example.com',
    };
    const config = getMailConfig(env);
    assert.equal(config.requireTls, true);
    await assert.rejects(
      sendMail({
        to: ['user@example.com'],
        subject: 'Без TLS',
        text: 'Не должно уйти',
        env,
      }),
      /SMTP_REQUIRE_TLS=true/,
    );
    assert.equal(
      smtp.received.some((item) => item.to?.includes('user@example.com')),
      false,
    );
  } finally {
    await new Promise((resolve) => smtp.server.close(resolve));
  }
});
