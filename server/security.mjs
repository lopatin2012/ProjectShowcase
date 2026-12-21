import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_ADMIN_LOGIN,
  MAX_AVATAR_DATA_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  SESSION_COOKIE,
} from '../shared/api-contracts.ts';

export {
  DEFAULT_ADMIN_LOGIN,
  MAX_AVATAR_DATA_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  SESSION_COOKIE,
};

export const DEFAULT_ADMIN_PASSWORD = 'admin';

import { ASSIGNABLE_ROLES } from './roles.mjs';

export { ASSIGNABLE_ROLES };

const SCRYPT_KEYLEN = 64;

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${key}`;
}

export function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const [scheme, salt, expectedHex] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !expectedHex) return false;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = scryptSync(password, salt, expected.length || SCRYPT_KEYLEN);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function generateSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function parseCookies(header) {
  const result = {};
  if (typeof header !== 'string' || !header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
}

export function serializeSessionCookie(token, { remember, secure }) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  if (remember) parts.push(`Max-Age=${30 * 24 * 60 * 60}`);
  return parts.join('; ');
}

export function serializeLogoutCookie(secure) {
  const parts = [`${SESSION_COOKIE}=`, 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function normalizePersonName(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
}

export function sanitizeAvatar(value) {
  if (typeof value !== 'string') return null;
  if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(value)) return null;
  if (value.length > MAX_AVATAR_DATA_LENGTH) return null;
  return value;
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase().slice(0, MAX_EMAIL_LENGTH);
}

export function validateEmail(email) {
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Некорректный email';
  return null;
}

export function normalizeProfileInput(raw) {
  return {
    lastName: normalizePersonName(raw?.lastName),
    firstName: normalizePersonName(raw?.firstName),
    middleName: normalizePersonName(raw?.middleName),
    email: normalizeEmail(raw?.email),
    avatar: sanitizeAvatar(raw?.avatar),
  };
}

export function validateProfile(profile) {
  if (!profile.lastName) return 'Введите фамилию';
  if (!profile.firstName) return 'Введите имя';
  const emailError = validateEmail(profile.email);
  if (emailError) return emailError;
  return null;
}

export function isAssignableRole(value) {
  return typeof value === 'string' && ASSIGNABLE_ROLES.includes(value);
}

export function normalizeLogin(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateLoginValue(login) {
  if (!login) return 'Введите логин';
  if (/\s/.test(login)) return 'Логин не должен содержать пробелы';
  if (login.length < 3 || login.length > 32) {
    return 'Логин должен содержать от 3 до 32 символов';
  }
  return null;
}
