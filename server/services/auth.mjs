import { SESSION_COOKIE, hashSessionToken, parseCookies } from '../security.mjs';
import { clientIp, httpError } from '../http.mjs';

const MAX_LOGIN_ATTEMPTS = 5;
const MAX_LOGIN_IP_ATTEMPTS = 25;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

export function createAuthService({ statements, proxyConfig }) {
  function getAuth(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    const sessionRow = statements.getSession.get(tokenHash);
    if (!sessionRow) return null;
    if (new Date(sessionRow.expires_at).getTime() <= Date.now()) {
      statements.deleteSession.run(tokenHash);
      return null;
    }
    const user = statements.getUserById.get(sessionRow.user_id);
    if (!user) {
      statements.deleteSession.run(tokenHash);
      return null;
    }
    return { user, tokenHash, remember: sessionRow.remember === 1 };
  }

  function requireAuth(req) {
    const auth = getAuth(req);
    if (!auth) throw httpError(401, 'Требуется авторизация');
    return auth;
  }

  function requireAdmin(req) {
    const auth = requireAuth(req);
    if (auth.user.is_admin !== 1 && auth.user.role !== 'admin') {
      throw httpError(403, 'Доступно только администратору');
    }
    return auth;
  }

  function getAttemptState(key) {
    const row = statements.getAttempt.get(key);
    const now = Date.now();
    if (!row) return { key, row: null, now };
    if (new Date(row.reset_at).getTime() <= now) {
      statements.deleteAttempt.run(key);
      return { key, row: null, now };
    }
    return { key, row, now };
  }

  function assertAttemptLimit(state, maxAttempts, messagePrefix) {
    if (!state.row || state.row.attempts < maxAttempts) return;
    const retryAfter = Math.max(
      1,
      Math.ceil((new Date(state.row.reset_at).getTime() - state.now) / 1000),
    );
    throw Object.assign(
      httpError(429, `${messagePrefix} Попробуйте через ${Math.ceil(retryAfter / 60)} мин.`),
      { retryAfter },
    );
  }

  function checkLoginRateLimit(req, loginLower) {
    const ip = clientIp(req, proxyConfig);
    const loginState = getAttemptState(`${ip}|${loginLower}`);
    const ipState = getAttemptState(`ip-limit|${ip}`);
    assertAttemptLimit(loginState, MAX_LOGIN_ATTEMPTS, 'Слишком много попыток входа.');
    assertAttemptLimit(
      ipState,
      MAX_LOGIN_IP_ATTEMPTS,
      'Слишком много неудачных попыток входа с этого IP.',
    );
    return { login: loginState, ip: ipState };
  }

  function registerFailedLogin(state) {
    const attempts = (state.row?.attempts ?? 0) + 1;
    const resetAt = state.row
      ? state.row.reset_at
      : new Date(Date.now() + LOGIN_WINDOW_MS).toISOString();
    statements.upsertAttempt.run(state.key, attempts, resetAt);
  }

  return {
    getAuth,
    requireAuth,
    requireAdmin,
    getAttemptState,
    assertAttemptLimit,
    checkLoginRateLimit,
    registerFailedLogin,
  };
}
