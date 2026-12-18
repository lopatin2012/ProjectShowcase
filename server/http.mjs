import { isIP } from 'node:net';

export const MAX_BODY_BYTES = 32 * 1024 * 1024;

export function httpError(status, message, extra = null) {
  return Object.assign(new Error(message), { status, extra });
}

export function toLocalIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeIp(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (isIP(mapped) === 4) return mapped;
  }
  return lower;
}

function ipv4ToNumber(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    result = (result << 8) | value;
  }
  return result >>> 0;
}

function parseProxyEntry(entry) {
  const value = String(entry || '').trim();
  if (!value) return null;
  const [rawIp, rawPrefix] = value.split('/');
  const ip = normalizeIp(rawIp);
  if (!ip) return null;
  if (rawPrefix !== undefined) {
    const prefix = Number(rawPrefix);
    if (isIP(ip) === 4 && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
      const size = prefix === 0 ? 0 : 0xffffffff << (32 - prefix);
      return { version: 4, network: (ipv4ToNumber(ip) & size) >>> 0, mask: size >>> 0 };
    }
    if (isIP(ip) === 6 && Number.isInteger(prefix) && prefix === 128) {
      return { version: 6, ip };
    }
    return null;
  }
  if (isIP(ip) === 4) {
    return { version: 4, network: ipv4ToNumber(ip), mask: 0xffffffff };
  }
  if (isIP(ip) === 6) return { version: 6, ip };
  return null;
}

export function parseTrustProxyConfig(rawValue = process.env.TRUST_PROXY) {
  const raw = String(rawValue || '').trim();
  if (!raw) return { all: false, entries: [] };
  if (['1', 'true', 'yes', 'on', 'all', '*'].includes(raw.toLowerCase())) {
    return { all: true, entries: [] };
  }
  const entries = raw
    .split(',')
    .map((item) => parseProxyEntry(item))
    .filter(Boolean);
  return { all: false, entries };
}

function isTrustedProxy(req, proxyConfig) {
  if (proxyConfig.all) return true;
  const remote = normalizeIp(req.socket?.remoteAddress);
  if (!remote) return false;
  const version = isIP(remote);
  return proxyConfig.entries.some((entry) => {
    if (entry.version === 4 && version === 4) {
      return (ipv4ToNumber(remote) & entry.mask) >>> 0 === entry.network;
    }
    return entry.version === 6 && version === 6 && remote === entry.ip;
  });
}

export function clientIp(req, proxyConfig = { all: false, entries: [] }) {
  const remote = normalizeIp(req.socket?.remoteAddress) || 'unknown';
  if (!isTrustedProxy(req, proxyConfig)) return remote;
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((item) => normalizeIp(item))
    .find((item) => item && isIP(item));
  return forwarded || remote;
}

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(body);
}

export function readBodyBuffer(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(httpError(413, 'Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readBody(req) {
  const buffer = await readBodyBuffer(req, MAX_BODY_BYTES);
  return buffer.toString('utf8');
}

export async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Invalid JSON body');
  }
}

export function isSecureRequest(req, proxyConfig = { all: false, entries: [] }) {
  if (req.socket?.encrypted) return true;
  if (!isTrustedProxy(req, proxyConfig)) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

export function assertSameOrigin(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const origin = req.headers.origin;
  if (!origin) return;
  try {
    const originHost = new URL(origin).host;
    if (originHost !== req.headers.host) throw httpError(403, 'Cross-origin request blocked');
  } catch (error) {
    if (error?.status === 403) throw error;
    throw httpError(403, 'Cross-origin request blocked');
  }
}
