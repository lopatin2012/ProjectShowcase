import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_LOGIN,
  MIN_PASSWORD_LENGTH,
  hashPassword,
  isAssignableRole,
  normalizeLogin,
  normalizeProfileInput,
  validateLoginValue,
  validateProfile,
} from '../security.mjs';
import { httpError, readJsonBody, sendJson } from '../http.mjs';
import { ROLE_LABELS as ROLE_LABELS_SERVER, ROLES_DATA } from '../roles.mjs';
import { isDefaultAdminPassword, publicAccount, publicUser } from '../serializers.mjs';

export function UsersRoutes(ctx) {
  const {
    statements,
    nowIso,
    withTransaction,
    createNotifications,
    writeAudit,
    cleanupProjectsForDeletedUser,
    requireAuth,
    requireAdmin,
    userDisplayName,
  } = ctx;
  return async function handleUsersRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/roles' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, {
        roles: ROLES_DATA.roles,
        capabilities: ROLES_DATA.capabilities,
        matrix: ROLES_DATA.matrix,
      });
      return;
    }

    /* ── Accounts / users ─────────────────────────────────────── */
    if (pathname === '/api/accounts' && method === 'GET') {
      const auth = requireAuth(req);
      const users = statements.listUsers.all();
      sendJson(res, 200, {
        accounts: users.map((user) =>
          publicAccount(user, { includeEmail: user.id === auth.user.id }),
        ),
      });
      return;
    }

    if (pathname === '/api/users' && method === 'GET') {
      requireAdmin(req);
      const admin = statements.getUserById.get('admin');
      const users = statements.listCreatedUsers.all().map((user) => publicUser(user));
      sendJson(res, 200, {
        users,
        admin: {
          login: admin?.login ?? DEFAULT_ADMIN_LOGIN,
          isDefaultPassword: Boolean(admin) && isDefaultAdminPassword(admin),
        },
      });
      return;
    }

    if (pathname === '/api/users' && method === 'POST') {
      const auth = requireAdmin(req);
      const body = await readJsonBody(req);
      const profile = normalizeProfileInput(body);
      const profileError = validateProfile(profile);
      if (profileError) throw httpError(400, profileError);
      const login = normalizeLogin(body.login);
      const loginError = validateLoginValue(login);
      if (loginError) throw httpError(400, loginError);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password) throw httpError(400, 'Введите пароль');
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw httpError(400, `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`);
      }
      if (!isAssignableRole(body.role)) throw httpError(400, 'Выберите роль пользователя');
      if (statements.getUserByLoginLower.get(login.toLowerCase())) {
        throw httpError(400, 'Пользователь с таким логином уже существует');
      }
      const id = `user-${randomUUID()}`;
      const createdAt = nowIso();
      let created;
      withTransaction(() => {
        statements.insertUser.run(
          id,
          login,
          login.toLowerCase(),
          hashPassword(password),
          body.role,
          profile.lastName,
          profile.firstName,
          profile.middleName,
          profile.email,
          profile.avatar,
          0,
          createdAt,
        );
        created = statements.getUserById.get(id);
        createNotifications({
          recipientIds: [id],
          type: 'welcome',
          title: 'Добро пожаловать в Витрину проектов',
          message: `Для вас создана учётная запись с логином «${login}». Заполните профиль и смените пароль при необходимости.`,
          actorId: auth.user.id,
        });
        writeAudit(req, {
          actor: auth.user,
          action: 'user.created',
          entityType: 'user',
          entityId: id,
          entityName: login,
          summary: `Создан пользователь «${login}» (${ROLE_LABELS_SERVER[body.role] ?? body.role})`,
          details: { role: body.role, email: profile.email },
        });
      });
      sendJson(res, 201, { user: publicUser(created) });
      return;
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && method === 'PATCH') {
      const auth = requireAdmin(req);
      const userId = decodeURIComponent(userMatch[1]);
      if (userId === 'admin')
        throw httpError(400, 'Профиль администратора меняется в личном профиле');
      const existing = statements.getUserById.get(userId);
      if (!existing || existing.is_admin === 1) throw httpError(404, 'Пользователь не найден');
      const body = await readJsonBody(req);
      const profile = normalizeProfileInput(body);
      const profileError = validateProfile(profile);
      if (profileError) throw httpError(400, profileError);
      if (!isAssignableRole(body.role)) throw httpError(400, 'Выберите роль пользователя');
      const newPassword = typeof body.password === 'string' ? body.password : '';
      if (newPassword && newPassword.length < MIN_PASSWORD_LENGTH) {
        throw httpError(400, `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`);
      }
      const roleChanged = existing.role !== body.role;
      withTransaction(() => {
        statements.updateUserAdmin.run(
          body.role,
          profile.lastName,
          profile.firstName,
          profile.middleName,
          profile.email,
          profile.avatar,
          userId,
        );
        if (newPassword) {
          statements.updateUserPassword.run(hashPassword(newPassword), userId);
          statements.deleteUserSessions.run(userId);
        }
        if (newPassword || roleChanged) {
          const parts = [];
          if (newPassword) parts.push('пароль сброшен администратором');
          if (roleChanged) {
            parts.push(
              `роль изменена: ${ROLE_LABELS_SERVER[existing.role] ?? existing.role} → ${ROLE_LABELS_SERVER[body.role] ?? body.role}`,
            );
          }
          createNotifications({
            recipientIds: [userId],
            type: 'account',
            title: 'Изменения в учётной записи',
            message: `Администратор обновил вашу учётную запись: ${parts.join('; ')}.`,
            actorId: auth.user.id,
          });
        }
        writeAudit(req, {
          actor: auth.user,
          action: newPassword ? 'user.password_reset' : 'user.updated',
          entityType: 'user',
          entityId: userId,
          entityName: existing.login,
          summary: newPassword
            ? `Сброшен пароль пользователя «${existing.login}»`
            : `Изменён пользователь «${existing.login}»`,
          details: {
            roleBefore: existing.role,
            roleAfter: body.role,
            email: profile.email,
            passwordReset: Boolean(newPassword),
          },
        });
      });
      const updated = statements.getUserById.get(userId);
      sendJson(res, 200, { user: publicUser(updated), passwordChanged: Boolean(newPassword) });
      return;
    }

    if (userMatch && method === 'DELETE') {
      const auth = requireAdmin(req);
      const userId = decodeURIComponent(userMatch[1]);
      if (userId === 'admin') throw httpError(400, 'Нельзя удалить администратора');
      const existing = statements.getUserById.get(userId);
      if (!existing || existing.is_admin === 1) throw httpError(404, 'Пользователь не найден');
      statements.deleteUser.run(userId);
      statements.deleteUserSessions.run(userId);
      statements.deleteUserNotifications.run(userId);
      const projects = cleanupProjectsForDeletedUser(userId);
      writeAudit(req, {
        actor: auth.user,
        action: 'user.deleted',
        entityType: 'user',
        entityId: userId,
        entityName: existing.login,
        summary: `Удалён пользователь «${existing.login}» (${userDisplayName(existing)})`,
        details: { role: existing.role },
      });
      sendJson(res, 200, { ok: true, projects });
      return;
    }
    return false;
  };
}
