import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { getAlertRecipients, getMailConfig, sendMail } from '../../server/mailer.mjs';

function startFakeSmtp() {
  const received = [];
  const server = net.createServer((socket) => {
    socket.write('220 fake.smtp ESMTP\r\n');
    let buffer = '';
    let inData = false;
    let dataLines = [];
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index = buffer.indexOf('\r\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            received.push({ data: dataLines.join('\r\n') });
            dataLines = [];
            socket.write('250 2.0.0 queued\r\n');
          } else {
            dataLines.push(line);
          }
        } else {
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO')) {
            socket.write('250-fake.smtp\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write('235 2.7.0 authenticated\r\n');
          } else if (upper.startsWith('MAIL FROM')) {
            received.push({ from: line });
            socket.write('250 2.1.0 ok\r\n');
          } else if (upper.startsWith('RCPT TO')) {
            received.push({ to: line });
            socket.write('250 2.1.5 ok\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 go ahead\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 bye\r\n');
            socket.end();
          } else {
            socket.write('250 ok\r\n');
          }
        }
        index = buffer.indexOf('\r\n');
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, received });
    });
  });
}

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
      ALERT_EMAIL_TO: 'admin@example.com, ops@example.com',
    };
    const config = getMailConfig(env);
    assert.equal(config.port, smtp.port);
    assert.equal(config.secure, false);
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
