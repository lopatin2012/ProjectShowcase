import {
  MIN_PASSWORD_LENGTH,
  SESSION_COOKIE,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  normalizeLogin,
  normalizeProfileInput,
  parseCookies,
  serializeLogoutCookie,
  serializeSessionCookie,
  validateProfile,
  verifyPassword,
} from '../security.mjs';
import { httpError, isSecureRequest, readJsonBody, sendJson } from '../http.mjs';
import { isDefaultAdminPassword, publicAccount, sessionPayload } from '../serializers.mjs';

const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SESSION_MS = 24 * 60 * 60 * 1000;

export function AuthRoutes(ctx) {
  const {
    statements,
    nowIso,
    writeAudit,
    userDisplayName,
    roleOf,
    checkLoginRateLimit,
    registerFailedLogin,
    getAuth,
    requireAuth,
    proxyConfig,
  } = ctx;
  return async function handleAuthRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const login = normalizeLogin(body.login);
      const password = typeof body.password === 'string' ? body.password : '';
      const remember = Boolean(body.remember);
      if (!login || !password) throw httpError(401, 'Неверный логин или пароль');
      const loginLower = login.toLowerCase();
      let rateLimit;
      try {
        rateLimit = checkLoginRateLimit(req, loginLower);
      } catch (error) {
        if (error?.status === 429) {
          writeAudit(req, {
            actorLogin: loginLower,
            action: 'auth.login_blocked',
            entityType: 'auth',
            summary: `Вход заблокирован из-за превышения попыток: «${loginLower}»`,
          });
        }
        throw error;
      }
      const user = statements.getUserByLoginLower.get(loginLower);
      const passwordOk = Boolean(user) && verifyPassword(password, user.password_hash);
      if (!user || !passwordOk) {
        registerFailedLogin(rateLimit.login);
        registerFailedLogin(rateLimit.ip);
        writeAudit(req, {
          actorLogin: loginLower,
          action: 'auth.login_failed',
          entityType: 'auth',
          summary: `Неудачная попытка входа: «${loginLower}»`,
        });
        throw httpError(401, 'Неверный логин или пароль');
      }
      statements.deleteAttempt.run(rateLimit.login.key);
      writeAudit(req, {
        actor: user,
        action: 'auth.login',
        entityType: 'auth',
        entityId: user.id,
        entityName: user.login,
        summary: `Вход в систему: ${userDisplayName(user)} (${user.login})`,
        details: { remember, role: roleOf(user) },
      });
      const token = generateSessionToken();
      const expiresAt = new Date(
        Date.now() + (remember ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SESSION_MS),
      ).toISOString();
      statements.insertSession.run(
        hashSessionToken(token),
        user.id,
        remember ? 1 : 0,
        expiresAt,
        nowIso(),
      );
      const cookie = serializeSessionCookie(token, {
        remember,
        secure: isSecureRequest(req, proxyConfig),
      });
      sendJson(
        res,
        200,
        {
          session: sessionPayload(user),
          account: publicAccount(user, { includeEmail: true }),
          isDefaultAdminPassword: isDefaultAdminPassword(user),
        },
        { 'Set-Cookie': cookie },
      );
      return;
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const auth = getAuth(req);
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE];
      if (token) statements.deleteSession.run(hashSessionToken(token));
      if (auth) {
        writeAudit(req, {
          actor: auth.user,
          action: 'auth.logout',
          entityType: 'auth',
          entityId: auth.user.id,
          entityName: auth.user.login,
          summary: `Выход из системы: ${userDisplayName(auth.user)} (${auth.user.login})`,
        });
      }
      sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': serializeLogoutCookie(isSecureRequest(req, proxyConfig)) },
      );
      return;
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = getAuth(req);
      if (!auth) {
        sendJson(res, 200, { session: null, account: null });
        return;
      }
      sendJson(res, 200, {
        session: sessionPayload(auth.user),
        account: publicAccount(auth.user, { includeEmail: true }),
        isDefaultAdminPassword: isDefaultAdminPassword(auth.user),
      });
      return;
    }

    if (pathname === '/api/auth/change-password' && method === 'POST') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (!verifyPassword(currentPassword, auth.user.password_hash)) {
        throw httpError(400, 'Неверный текущий пароль');
      }
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        throw httpError(
          400,
          `Новый пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`,
        );
      }
      if (newPassword === currentPassword) {
        throw httpError(400, 'Новый пароль должен отличаться от текущего');
      }
      statements.updateUserPassword.run(hashPassword(newPassword), auth.user.id);
      statements.deleteOtherUserSessions.run(auth.user.id, auth.tokenHash);
      writeAudit(req, {
        actor: auth.user,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: auth.user.id,
        entityName: auth.user.login,
        summary: `Пользователь сменил пароль: ${auth.user.login}`,
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/auth/profile' && method === 'PATCH') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const profile = normalizeProfileInput(body);
      const profileError = validateProfile(profile);
      if (profileError) throw httpError(400, profileError);
      statements.updateUserProfile.run(
        profile.lastName,
        profile.firstName,
        profile.middleName,
        profile.email,
        profile.avatar,
        auth.user.id,
      );
      const updated = statements.getUserById.get(auth.user.id);
      writeAudit(req, {
        actor: updated,
        action: 'auth.profile_updated',
        entityType: 'user',
        entityId: updated.id,
        entityName: updated.login,
        summary: `Профиль обновлён: ${userDisplayName(updated)} (${updated.login})`,
        details: { email: updated.email || '' },
      });
      sendJson(res, 200, { account: publicAccount(updated, { includeEmail: true }) });
      return;
    }
    return false;
  };
}
