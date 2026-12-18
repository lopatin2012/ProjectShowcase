import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

function normalizeBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function getMailConfig(env = process.env) {
  const host = String(env.SMTP_HOST || '').trim();
  if (!host) return null;
  const secureFlag = normalizeBool(env.SMTP_SECURE, null);
  const port = Number(env.SMTP_PORT) || (secureFlag === true ? 465 : 587);
  const secure = secureFlag ?? port === 465;
  const from = String(env.SMTP_FROM || env.SMTP_USER || 'project-showcase@localhost').trim();
  return {
    host,
    port,
    secure,
    from,
    user: String(env.SMTP_USER || '').trim(),
    pass: String(env.SMTP_PASS || ''),
    rejectUnauthorized: normalizeBool(env.SMTP_TLS_REJECT_UNAUTHORIZED, true),
    requireTls: normalizeBool(env.SMTP_REQUIRE_TLS, true),
    timeoutMs: Math.max(1000, Number(env.SMTP_TIMEOUT_MS) || 15000),
  };
}

export function isMailConfigured(env = process.env) {
  return Boolean(getMailConfig(env));
}

export function getAlertRecipients(env = process.env) {
  return String(env.ALERT_EMAIL_TO || '')
    .split(/[,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseRecipients(to) {
  const list = Array.isArray(to) ? to : String(to || '').split(/[,;]+/);
  const recipients = list
    .map((item) => String(item).trim())
    .map((item) => item.match(/<([^>]+)>/)?.[1] ?? item)
    .filter((item) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(item));
  return [...new Set(recipients)];
}

function encodeHeader(value) {
  const safe = String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  if (/^[\x20-\x7E]*$/.test(safe)) return safe;
  return `=?UTF-8?B?${Buffer.from(safe, 'utf8').toString('base64')}?=`;
}

function wrapBase64(value, width = 76) {
  const encoded = Buffer.from(value, 'utf8').toString('base64');
  const lines = [];
  for (let index = 0; index < encoded.length; index += width) {
    lines.push(encoded.slice(index, index + width));
  }
  return lines.join('\r\n');
}

function buildMessage({ from, recipients, subject, text, html = '' }) {
  const senderEmail = from.match(/<([^>]+)>/)?.[1] ?? from;
  const domain = senderEmail.includes('@') ? senderEmail.split('@')[1] : 'localhost';
  const headers = [
    `From: ${encodeHeader(from)}`,
    `To: ${recipients.join(', ')}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
  ];
  if (html) {
    const boundary = `----=_showcase_${randomUUID().replaceAll('-', '')}`;
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(text ?? ''),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(html),
      `--${boundary}--`,
    ].join('\r\n');
  }
  const body = wrapBase64(text ?? '');
  return [
    ...headers,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

class SmtpSession {
  constructor(config) {
    this.config = config;
    this.socket = null;
    this.buffer = '';
    this.lines = [];
    this.replies = [];
    this.waiters = [];
    this.error = null;
    this.closed = false;
    this.handleData = (chunk) => this.onData(chunk);
    this.handleError = (error) => this.onError(error);
    this.handleClose = () => this.onClose();
    this.handleTimeout = () => {
      this.socket?.destroy(new Error('SMTP: превышено время ожидания'));
    };
  }

  attach(socket) {
    this.socket = socket;
    socket.setTimeout(this.config.timeoutMs);
    socket.on('timeout', this.handleTimeout);
    socket.on('data', this.handleData);
    socket.on('error', this.handleError);
    socket.on('close', this.handleClose);
  }

  detach() {
    if (!this.socket) return null;
    const socket = this.socket;
    socket.off('timeout', this.handleTimeout);
    socket.off('data', this.handleData);
    socket.off('error', this.handleError);
    socket.off('close', this.handleClose);
    socket.setTimeout(0);
    this.socket = null;
    return socket;
  }

  onData(chunk) {
    this.buffer += chunk.toString('utf8');
    let index = this.buffer.indexOf('\n');
    while (index !== -1) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      this.lines.push(line);
      if (/^\d{3} /.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), lines: this.lines };
        this.lines = [];
        if (this.waiters.length > 0) {
          this.waiters.shift().resolve(reply);
        } else {
          this.replies.push(reply);
        }
      }
      index = this.buffer.indexOf('\n');
    }
  }

  onError(error) {
    this.error = error;
    while (this.waiters.length > 0) {
      this.waiters.shift().reject(error);
    }
  }

  onClose() {
    this.closed = true;
    if (!this.error) this.error = new Error('SMTP: соединение закрыто сервером');
    while (this.waiters.length > 0) {
      this.waiters.shift().reject(this.error);
    }
  }

  readReply() {
    if (this.replies.length > 0) return Promise.resolve(this.replies.shift());
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  async command(line, expectedCodes) {
    if (!this.socket || this.socket.destroyed) throw new Error('SMTP: нет соединения');
    this.socket.write(`${line}\r\n`);
    const reply = await this.readReply();
    if (expectedCodes && !expectedCodes.includes(reply.code)) {
      throw new Error(`SMTP ${reply.code}: ${reply.lines.join(' ')}`.slice(0, 500));
    }
    return reply;
  }

  async upgradeToTls() {
    const raw = this.detach();
    if (!raw) throw new Error('SMTP: нет соединения для STARTTLS');
    const secured = tls.connect({
      socket: raw,
      servername: this.config.host,
      rejectUnauthorized: this.config.rejectUnauthorized,
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('SMTP: превышено время ожидания TLS')),
        this.config.timeoutMs,
      );
      secured.once('secureConnect', () => {
        clearTimeout(timer);
        resolve();
      });
      secured.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const next = new SmtpSession(this.config);
    next.attach(secured);
    return next;
  }

  close() {
    try {
      this.socket?.end();
    } catch {
      // ignore close errors
    }
    this.socket?.destroy();
    this.socket = null;
  }
}

function waitForConnection(session, socket, eventName) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('SMTP: превышено время ожидания подключения'));
    }, session.config.timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off(eventName, onReady);
      socket.off('error', onError);
    };
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    socket.once(eventName, onReady);
    socket.once('error', onError);
  });
}

function parseCapabilities(reply) {
  return reply.lines
    .slice(1)
    .map((line) => line.slice(4).trim().toUpperCase())
    .filter(Boolean);
}

export async function sendMail({ to, subject, text, html = '', from, env = process.env }) {
  const config = getMailConfig(env);
  if (!config) throw new Error('SMTP не настроен (не задан SMTP_HOST)');
  const recipients = parseRecipients(to);
  if (recipients.length === 0) throw new Error('Не указан корректный email получателя');
  const sender = String(from || config.from).trim();
  if (!parseRecipients(sender).length) throw new Error('Некорректный адрес отправителя SMTP_FROM');

  const socket = config.secure
    ? tls.connect({
        host: config.host,
        port: config.port,
        servername: config.host,
        rejectUnauthorized: config.rejectUnauthorized,
      })
    : net.connect({ host: config.host, port: config.port });
  let session = new SmtpSession(config);
  session.attach(socket);
  try {
    await waitForConnection(session, socket, config.secure ? 'secureConnect' : 'connect');
    const greeting = await session.readReply();
    if (greeting.code !== 220) {
      throw new Error(`SMTP ${greeting.code}: ${greeting.lines.join(' ')}`.slice(0, 500));
    }

    const clientName = 'project-showcase.local';
    let capabilities = parseCapabilities(await session.command(`EHLO ${clientName}`, [250]));
    let encrypted = config.secure;
    if (!encrypted && capabilities.some((item) => item.startsWith('STARTTLS'))) {
      await session.command('STARTTLS', [220]);
      session = await session.upgradeToTls();
      capabilities = parseCapabilities(await session.command(`EHLO ${clientName}`, [250]));
      encrypted = true;
    }
    if (config.requireTls && !encrypted) {
      throw new Error(
        'SMTP: сервер не поддерживает STARTTLS, а SMTP_REQUIRE_TLS=true (используйте TLS или явно разрешите SMTP_REQUIRE_TLS=false)',
      );
    }

    if (config.user) {
      const authLine = capabilities.find((item) => item.startsWith('AUTH')) || '';
      const mechanisms = authLine.replace(/^AUTH\s*/, '').split(/\s+/);
      if (mechanisms.includes('LOGIN') && !mechanisms.includes('PLAIN')) {
        await session.command('AUTH LOGIN', [334]);
        await session.command(Buffer.from(config.user, 'utf8').toString('base64'), [334]);
        await session.command(Buffer.from(config.pass, 'utf8').toString('base64'), [235]);
      } else {
        const token = Buffer.from(`\u0000${config.user}\u0000${config.pass}`, 'utf8').toString(
          'base64',
        );
        await session.command(`AUTH PLAIN ${token}`, [235]);
      }
    }

    const senderAddress = parseRecipients(sender)[0];
    await session.command(`MAIL FROM:<${senderAddress}>`, [250]);
    let accepted = 0;
    for (const recipient of recipients) {
      const reply = await session.command(`RCPT TO:<${recipient}>`, [250, 251]);
      if (reply.code === 250 || reply.code === 251) accepted += 1;
    }
    if (accepted === 0) throw new Error('SMTP: ни один получатель не принят');
    await session.command('DATA', [354]);
    const message = buildMessage({ from: sender, recipients, subject, text, html });
    const reply = await session.command(`${message}\r\n.`, [250]);
    if (reply.code !== 250) throw new Error(`SMTP ${reply.code}: ${reply.lines.join(' ')}`);
    try {
      await session.command('QUIT', [221]);
    } catch {
      // some servers close the connection immediately after accepting the message
    }
    return { ok: true, recipients };
  } finally {
    session.close();
    if (socket && !socket.destroyed) socket.destroy();
  }
}

export async function sendAlertEmail({ subject, text, env = process.env }) {
  const config = getMailConfig(env);
  const recipients = getAlertRecipients(env);
  if (!config) return { sent: false, reason: 'SMTP не настроен' };
  if (recipients.length === 0) return { sent: false, reason: 'ALERT_EMAIL_TO не задан' };
  await sendMail({
    to: recipients,
    subject: subject.startsWith('[Витрина проектов]') ? subject : `[Витрина проектов] ${subject}`,
    text,
    env,
  });
  return { sent: true, recipients };
}
