import { DEFAULT_ADMIN_LOGIN, DEFAULT_ADMIN_PASSWORD, verifyPassword } from './security.mjs';

export function publicAccount(user, { includeEmail = false } = {}) {
  return {
    id: user.id,
    login: user.login,
    role: user.is_admin === 1 ? 'admin' : user.role,
    lastName: user.last_name ?? '',
    firstName: user.first_name ?? '',
    middleName: user.middle_name ?? '',
    email: includeEmail ? (user.email ?? '') : '',
    avatar: user.avatar ?? null,
  };
}

export function publicUser(user) {
  return {
    id: user.id,
    login: user.login,
    role: user.role,
    lastName: user.last_name ?? '',
    firstName: user.first_name ?? '',
    middleName: user.middle_name ?? '',
    email: user.email ?? '',
    avatar: user.avatar ?? null,
    createdAt: user.created_at,
  };
}

export function sessionPayload(user) {
  if (user.is_admin === 1) return { login: user.login, role: 'admin' };
  return { login: user.login, role: user.role, userId: user.id };
}

export function isDefaultAdminPassword(user) {
  return (
    user.is_admin === 1 &&
    user.login === DEFAULT_ADMIN_LOGIN &&
    verifyPassword(DEFAULT_ADMIN_PASSWORD, user.password_hash)
  );
}
