export const ADMIN_LOGIN = 'admin';
export const DEFAULT_ADMIN_PASSWORD = 'admin';
export const ADMIN_ACCOUNT_ID = 'admin';

const CREDENTIALS_KEY = 'project-showcase:credentials:v1';
const ADMIN_PROFILE_KEY = 'project-showcase:admin-profile:v1';
const USERS_KEY = 'project-showcase:users:v1';
const SESSION_KEY = 'project-showcase:session:v1';
const REMEMBERED_LOGIN_KEY = 'project-showcase:remembered-login';
const MAX_NAME_LENGTH = 60;
const MAX_AVATAR_DATA_LENGTH = 2_500_000;

export type UserRole = 'admin' | 'developer' | 'engineer' | 'shift';
export type AssignableRole = Exclude<UserRole, 'admin'>;

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Администратор',
  developer: 'Разработчик',
  engineer: 'Инженер',
  shift: 'Сменный',
};

export const ASSIGNABLE_ROLES: readonly AssignableRole[] = ['developer', 'engineer', 'shift'];

export interface AdminCredentials {
  login: string;
  password: string;
}

export interface ProfileInput {
  lastName: string;
  firstName: string;
  middleName: string;
  avatar: string | null;
}

export interface UserRecord extends ProfileInput {
  id: string;
  login: string;
  password: string;
  role: AssignableRole;
  createdAt: string;
}

/** Lightweight account info safe for UI lists, project teams and task assignment (no passwords). */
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
    // Storage can be unavailable (private mode, quota). Auth still works in memory.
  }
}

function removeStorage(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Ignore unavailable storage.
  }
}

function isAssignableRole(value: unknown): value is AssignableRole {
  return typeof value === 'string' && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

function createUserId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `user-${crypto.randomUUID()}`;
  }
  return `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizePersonName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
}

function sanitizeAvatar(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(value)) return null;
  if (value.length > MAX_AVATAR_DATA_LENGTH) return null;
  return value;
}

function normalizeProfile(raw: Partial<ProfileInput> | null | undefined): ProfileInput {
  return {
    lastName: normalizePersonName(typeof raw?.lastName === 'string' ? raw.lastName : ''),
    firstName: normalizePersonName(typeof raw?.firstName === 'string' ? raw.firstName : ''),
    middleName: normalizePersonName(typeof raw?.middleName === 'string' ? raw.middleName : ''),
    avatar: sanitizeAvatar(raw?.avatar),
  };
}

function validateProfile(profile: ProfileInput): string | null {
  if (!normalizePersonName(profile.lastName)) return 'Введите фамилию';
  if (!normalizePersonName(profile.firstName)) return 'Введите имя';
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

function sanitizeUser(raw: unknown): UserRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const candidate = raw as Partial<UserRecord>;
  const login = typeof candidate.login === 'string' ? candidate.login.trim() : '';
  if (!login || typeof candidate.password !== 'string' || candidate.password.length === 0) {
    return null;
  }
  if (!isAssignableRole(candidate.role)) return null;

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : createUserId(),
    login,
    password: candidate.password,
    role: candidate.role,
    ...normalizeProfile(candidate),
    createdAt:
      typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
  };
}

export function getUsers(): UserRecord[] {
  const raw = readStorage(window.localStorage, USERS_KEY);
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const users: UserRecord[] = [];
    const seenLogins = new Set<string>();
    for (const item of parsed) {
      const sanitized = sanitizeUser(item);
      if (!sanitized) continue;
      const key = sanitized.login.toLowerCase();
      if (seenLogins.has(key)) continue;
      seenLogins.add(key);
      users.push(sanitized);
    }
    return users;
  } catch {
    return [];
  }
}

function saveUsers(users: readonly UserRecord[]): void {
  writeStorage(window.localStorage, USERS_KEY, JSON.stringify(users));
}

export function getAdminProfile(): ProfileInput {
  const raw = readStorage(window.localStorage, ADMIN_PROFILE_KEY);
  if (!raw) return normalizeProfile(null);
  try {
    const parsed = JSON.parse(raw) as Partial<ProfileInput>;
    return normalizeProfile(parsed);
  } catch {
    return normalizeProfile(null);
  }
}

function saveAdminProfile(profile: ProfileInput): void {
  writeStorage(window.localStorage, ADMIN_PROFILE_KEY, JSON.stringify(profile));
}

/** All accounts in the system: the administrator first, then created users. */
export function getAccounts(): AccountOption[] {
  const admin = getCredentials();
  return [
    {
      id: ADMIN_ACCOUNT_ID,
      login: admin.login,
      role: 'admin',
      ...getAdminProfile(),
    },
    ...getUsers().map((user) => ({
      id: user.id,
      login: user.login,
      role: user.role,
      lastName: user.lastName,
      firstName: user.firstName,
      middleName: user.middleName,
      avatar: user.avatar,
    })),
  ];
}

export function getCredentials(): AdminCredentials {
  const raw = readStorage(window.localStorage, CREDENTIALS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<AdminCredentials>;
      if (
        typeof parsed.login === 'string' &&
        typeof parsed.password === 'string' &&
        parsed.login.trim().length > 0 &&
        parsed.password.length > 0
      ) {
        return { login: parsed.login, password: parsed.password };
      }
    } catch {
      // Corrupted entry: fall back to default credentials.
    }
  }
  return { login: ADMIN_LOGIN, password: DEFAULT_ADMIN_PASSWORD };
}

export function isDefaultAdminCredentials(): boolean {
  const credentials = getCredentials();
  return credentials.login === ADMIN_LOGIN && credentials.password === DEFAULT_ADMIN_PASSWORD;
}

/** Checks the login/password pair against the administrator and created users. */
export function authenticate(login: string, password: string): Session | null {
  const normalized = login.trim().toLowerCase();
  if (!normalized) return null;

  const credentials = getCredentials();
  if (normalized === credentials.login.trim().toLowerCase() && password === credentials.password) {
    return { login: credentials.login, role: 'admin' };
  }

  const user = getUsers().find((item) => item.login.toLowerCase() === normalized);
  if (user && password === user.password) {
    return { login: user.login, role: user.role, userId: user.id };
  }

  return null;
}

export interface PasswordUpdateResult {
  ok: boolean;
  error?: string;
}

export function updateAdminPassword(
  currentPassword: string,
  newPassword: string,
): PasswordUpdateResult {
  const credentials = getCredentials();

  if (currentPassword !== credentials.password) {
    return { ok: false, error: 'Неверный текущий пароль' };
  }

  if (newPassword.length < 4) {
    return { ok: false, error: 'Новый пароль должен содержать минимум 4 символа' };
  }

  if (newPassword === currentPassword) {
    return { ok: false, error: 'Новый пароль должен отличаться от текущего' };
  }

  writeStorage(
    window.localStorage,
    CREDENTIALS_KEY,
    JSON.stringify({ ...credentials, password: newPassword }),
  );

  return { ok: true };
}

export interface CreateUserInput extends ProfileInput {
  login: string;
  password: string;
  role: UserRole;
}

export interface UpdateUserInput extends ProfileInput {
  role: UserRole;
}

export interface UserMutationResult {
  ok: boolean;
  error?: string;
  user?: UserRecord;
}

/** Creates a non-admin account. Intended to be called from the admin panel only. */
export function createUser(input: CreateUserInput): UserMutationResult {
  const profile = normalizeProfile(input);
  const profileError = validateProfile(profile);
  if (profileError) return { ok: false, error: profileError };

  const login = input.login.trim();

  if (!login) {
    return { ok: false, error: 'Введите логин' };
  }
  if (/\s/.test(login)) {
    return { ok: false, error: 'Логин не должен содержать пробелы' };
  }
  if (login.length < 3 || login.length > 32) {
    return { ok: false, error: 'Логин должен содержать от 3 до 32 символов' };
  }
  if (!input.password) {
    return { ok: false, error: 'Введите пароль' };
  }
  if (input.password.length < 4) {
    return { ok: false, error: 'Пароль должен содержать минимум 4 символа' };
  }
  if (!isAssignableRole(input.role)) {
    return { ok: false, error: 'Выберите роль пользователя' };
  }

  const normalized = login.toLowerCase();
  const adminLogin = getCredentials().login.trim().toLowerCase();
  const existingUsers = getUsers();

  if (
    normalized === adminLogin ||
    existingUsers.some((user) => user.login.toLowerCase() === normalized)
  ) {
    return { ok: false, error: 'Пользователь с таким логином уже существует' };
  }

  const user: UserRecord = {
    id: createUserId(),
    login,
    password: input.password,
    role: input.role,
    ...profile,
    createdAt: new Date().toISOString(),
  };

  saveUsers([...existingUsers, user]);
  return { ok: true, user };
}

/** Updates a created user's profile and role from the admin panel. */
export function updateUserByAdmin(userId: string, input: UpdateUserInput): UserMutationResult {
  const profile = normalizeProfile(input);
  const profileError = validateProfile(profile);
  if (profileError) return { ok: false, error: profileError };
  if (!isAssignableRole(input.role)) {
    return { ok: false, error: 'Выберите роль пользователя' };
  }

  const users = getUsers();
  const existing = users.find((user) => user.id === userId);
  if (!existing) return { ok: false, error: 'Пользователь не найден' };

  const updated: UserRecord = { ...existing, ...profile, role: input.role };
  saveUsers(users.map((user) => (user.id === userId ? updated : user)));
  return { ok: true, user: updated };
}

/** Updates the current user's own profile (names and avatar). */
export function updateAccountProfile(accountId: string, profile: ProfileInput): UserMutationResult {
  const nextProfile = normalizeProfile(profile);
  const profileError = validateProfile(nextProfile);
  if (profileError) return { ok: false, error: profileError };

  if (accountId === ADMIN_ACCOUNT_ID) {
    saveAdminProfile(nextProfile);
    return { ok: true };
  }

  const users = getUsers();
  const existing = users.find((user) => user.id === accountId);
  if (!existing) return { ok: false, error: 'Пользователь не найден' };

  const updated: UserRecord = { ...existing, ...nextProfile };
  saveUsers(users.map((user) => (user.id === accountId ? updated : user)));
  return { ok: true, user: updated };
}

export function deleteUser(userId: string): boolean {
  const users = getUsers();
  const next = users.filter((user) => user.id !== userId);
  if (next.length === users.length) return false;
  saveUsers(next);
  return true;
}

function resolveSession(login: string): Session | null {
  const normalized = login.trim().toLowerCase();
  if (!normalized) return null;

  const credentials = getCredentials();
  if (normalized === credentials.login.trim().toLowerCase()) {
    return { login: credentials.login, role: 'admin' };
  }

  const user = getUsers().find((item) => item.login.toLowerCase() === normalized);
  if (user) {
    return { login: user.login, role: user.role, userId: user.id };
  }

  return null;
}

export function readSession(): Session | null {
  const storages = [window.sessionStorage, window.localStorage];

  for (const storage of storages) {
    const raw = readStorage(storage, SESSION_KEY);
    if (!raw) continue;

    try {
      const parsed = JSON.parse(raw) as Partial<Session>;
      if (typeof parsed.login === 'string') {
        const session = resolveSession(parsed.login);
        if (session) return session;
      }
    } catch {
      // Broken session payload — remove and continue.
    }

    removeStorage(storage, SESSION_KEY);
  }

  return null;
}

export function saveSession(session: Session, remember: boolean): void {
  const payload = JSON.stringify(session);
  const target = remember ? window.localStorage : window.sessionStorage;
  const other = remember ? window.sessionStorage : window.localStorage;

  writeStorage(target, SESSION_KEY, payload);
  removeStorage(other, SESSION_KEY);
}

export function clearSession(): void {
  removeStorage(window.localStorage, SESSION_KEY);
  removeStorage(window.sessionStorage, SESSION_KEY);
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
