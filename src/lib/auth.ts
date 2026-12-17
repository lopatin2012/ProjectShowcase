export const ADMIN_LOGIN = 'admin';
export const ADMIN_ACCOUNT_ID = 'admin';

const REMEMBERED_LOGIN_KEY = 'project-showcase:remembered-login';
const MAX_NAME_LENGTH = 60;
const MAX_EMAIL_LENGTH = 120;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type UserRole = 'admin' | 'developer' | 'engineer' | 'shift';
export type AssignableRole = Exclude<UserRole, 'admin'>;

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Администратор',
  developer: 'Разработчик',
  engineer: 'Инженер',
  shift: 'Сменный',
};

export const ASSIGNABLE_ROLES: readonly AssignableRole[] = ['developer', 'engineer', 'shift'];

export interface ProfileInput {
  lastName: string;
  firstName: string;
  middleName: string;
  email: string;
  avatar: string | null;
}

/** User record for admin UI (never includes password). */
export interface UserRecord extends ProfileInput {
  id: string;
  login: string;
  role: AssignableRole;
  createdAt: string;
}

/** Lightweight account info safe for UI lists, project teams and task assignment. */
export interface AccountOption extends ProfileInput {
  id: string;
  login: string;
  role: UserRole;
}

export interface Session {
  login: string;
  role: UserRole;
  /** Present for accounts created by the administrator. */
  userId?: string;
}

export interface AdminInfo {
  login: string;
  isDefaultPassword: boolean;
}

export interface PasswordUpdateResult {
  ok: boolean;
  error?: string;
}

export interface UserMutationResult {
  ok: boolean;
  error?: string;
  user?: UserRecord;
}

export interface ProfileMutationResult {
  ok: boolean;
  error?: string;
  account?: AccountOption;
}

export interface UserDeleteResult {
  ok: boolean;
  error?: string;
  projects?: unknown;
}

export type LoginResult =
  | {
      ok: true;
      session: Session;
      account: AccountOption;
      isDefaultAdminPassword: boolean;
    }
  | { ok: false; error: string };

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте подключение к сети.', 0);
  }
  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === 'object' &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Ошибка сервера (${response.status})`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export function normalizePersonName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase().slice(0, MAX_EMAIL_LENGTH);
}

export function validateEmail(value: string): string | null {
  const email = normalizeEmail(value);
  if (!email) return null;
  if (!EMAIL_RE.test(email)) return 'Некорректный email';
  return null;
}

export function getAccountFullName(
  account: Pick<AccountOption, 'lastName' | 'firstName' | 'middleName'>,
): string {
  return [account.lastName, account.firstName, account.middleName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
}

export function getAccountDisplayName(
  account: Pick<AccountOption, 'login' | 'lastName' | 'firstName' | 'middleName'>,
): string {
  return getAccountFullName(account) || account.login;
}

export function getAccountInitials(
  account: Pick<AccountOption, 'login' | 'lastName' | 'firstName'>,
): string {
  const last = account.lastName.trim();
  const first = account.firstName.trim();
  const initials = `${last ? last[0] : ''}${first ? first[0] : ''}`.toUpperCase();
  return initials || account.login.slice(0, 2).toUpperCase();
}

/* ── Server API ─────────────────────────────────────────────────── */

export async function authenticate(
  login: string,
  password: string,
  remember: boolean,
): Promise<LoginResult> {
  try {
    const data = await apiRequest<{
      session: Session;
      account: AccountOption;
      isDefaultAdminPassword: boolean;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login, password, remember }),
    });
    return {
      ok: true,
      session: data.session,
      account: data.account,
      isDefaultAdminPassword: Boolean(data.isDefaultAdminPassword),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Не удалось войти' };
  }
}

export async function fetchCurrentAuth(): Promise<{
  session: Session;
  account: AccountOption;
  isDefaultAdminPassword: boolean;
} | null> {
  try {
    const data = await apiRequest<{
      session: Session | null;
      account: AccountOption | null;
      isDefaultAdminPassword?: boolean;
    }>('/api/auth/me', { cache: 'no-store' });
    if (!data.session || !data.account) return null;
    return {
      session: data.session,
      account: data.account,
      isDefaultAdminPassword: Boolean(data.isDefaultAdminPassword),
    };
  } catch {
    return null;
  }
}

export async function logoutRequest(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Clearing local state must succeed even if the server is unreachable.
  }
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<PasswordUpdateResult> {
  try {
    await apiRequest('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Не удалось изменить пароль',
    };
  }
}

export async function updateAccountProfile(profile: ProfileInput): Promise<ProfileMutationResult> {
  try {
    const data = await apiRequest<{ account: AccountOption }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(profile),
    });
    return { ok: true, account: data.account };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Не удалось сохранить профиль',
    };
  }
}

export async function fetchAccounts(): Promise<AccountOption[]> {
  try {
    const data = await apiRequest<{ accounts: AccountOption[] }>('/api/accounts', {
      cache: 'no-store',
    });
    return data.accounts;
  } catch {
    return [];
  }
}

export async function fetchUsers(): Promise<{ users: UserRecord[]; admin: AdminInfo }> {
  const data = await apiRequest<{ users: UserRecord[]; admin: AdminInfo }>('/api/users', {
    cache: 'no-store',
  });
  return data;
}

export interface CreateUserInput extends ProfileInput {
  login: string;
  password: string;
  role: UserRole;
}

export interface UpdateUserInput extends ProfileInput {
  role: UserRole;
  /** Optional new password set by administrator (minimum 8 characters). */
  password?: string;
}

export async function createUser(input: CreateUserInput): Promise<UserMutationResult> {
  try {
    const data = await apiRequest<{ user: UserRecord }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return { ok: true, user: data.user };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Не удалось создать пользователя',
    };
  }
}

export async function updateUserByAdmin(
  userId: string,
  input: UpdateUserInput,
): Promise<UserMutationResult> {
  try {
    const data = await apiRequest<{ user: UserRecord }>(
      `/api/users/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
    return { ok: true, user: data.user };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Не удалось изменить пользователя',
    };
  }
}

export async function deleteUser(userId: string): Promise<UserDeleteResult> {
  try {
    const data = await apiRequest<{ ok: boolean; projects?: unknown }>(
      `/api/users/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
    return { ok: true, projects: data.projects };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Не удалось удалить пользователя',
    };
  }
}

/* ── Local UI preferences (not credentials) ─────────────────────── */

function readStorage(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // ignore unavailable storage
  }
}

function removeStorage(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // ignore unavailable storage
  }
}

export function readRememberedLogin(): string {
  return readStorage(window.localStorage, REMEMBERED_LOGIN_KEY) ?? '';
}

export function writeRememberedLogin(login: string): void {
  writeStorage(window.localStorage, REMEMBERED_LOGIN_KEY, login);
}

export function clearRememberedLogin(): void {
  removeStorage(window.localStorage, REMEMBERED_LOGIN_KEY);
}
