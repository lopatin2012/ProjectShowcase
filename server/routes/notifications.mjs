import { httpError, readJsonBody, sendJson } from '../http.mjs';
import { NOTIFICATION_TYPE_IDS, mapNotificationRow } from '../notifications.mjs';

export function NotificationsRoutes(ctx) {
  const {
    statements,
    nowIso,
    bumpRevision,
    getRevisions,
    writeAudit,
    requireAuth,
    loadNotificationsForUser,
    getNotificationPreferences,
    saveNotificationPreferences,
  } = ctx;
  return async function handleNotificationsRoutes(req, res, url, method, pathname) {
    if (pathname === '/api/notifications' && method === 'GET') {
      const auth = requireAuth(req);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const notifications = loadNotificationsForUser(auth.user.id, limit, offset);
      const total = statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0;
      const unreadCount = statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0;
      sendJson(res, 200, {
        notifications,
        unreadCount,
        total,
        limit,
        offset,
        revision: getRevisions(),
      });
      return;
    }

    if (pathname === '/api/notifications/preferences' && method === 'GET') {
      const auth = requireAuth(req);
      sendJson(res, 200, {
        preferences: getNotificationPreferences(auth.user.id),
        availableTypes: NOTIFICATION_TYPE_IDS,
      });
      return;
    }

    if (pathname === '/api/notifications/preferences' && method === 'PATCH') {
      const auth = requireAuth(req);
      const body = await readJsonBody(req);
      const preferences = saveNotificationPreferences(auth.user.id, body);
      writeAudit(req, {
        actor: auth.user,
        action: 'notification.preferences_updated',
        entityType: 'user',
        entityId: auth.user.id,
        entityName: auth.user.login,
        summary: `Обновлены настройки уведомлений: ${auth.user.login}`,
        details: preferences,
      });
      sendJson(res, 200, {
        preferences,
        availableTypes: NOTIFICATION_TYPE_IDS,
      });
      return;
    }

    if (pathname === '/api/notifications/read-all' && method === 'POST') {
      const auth = requireAuth(req);
      const result = statements.markAllNotificationsRead.run(nowIso(), auth.user.id);
      if ((result?.changes ?? 0) > 0) bumpRevision('notifications_revision');
      sendJson(res, 200, {
        ok: true,
        unreadCount: 0,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    if (pathname === '/api/notifications/clear-read' && method === 'POST') {
      const auth = requireAuth(req);
      const result = statements.deleteReadNotifications.run(auth.user.id);
      const removed = result?.changes ?? 0;
      if (removed > 0) bumpRevision('notifications_revision');
      sendJson(res, 200, {
        ok: true,
        removed,
        unreadCount: statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    const notificationReadMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (notificationReadMatch && method === 'POST') {
      const auth = requireAuth(req);
      const notificationId = decodeURIComponent(notificationReadMatch[1]);
      const row = statements.getNotification.get(notificationId);
      if (!row || row.user_id !== auth.user.id) {
        throw httpError(404, 'Уведомление не найдено');
      }
      if (!row.read_at) {
        statements.markNotificationRead.run(nowIso(), notificationId, auth.user.id);
        bumpRevision('notifications_revision');
      }
      const updated = statements.getNotification.get(notificationId);
      const unreadCount = statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0;
      sendJson(res, 200, {
        notification: mapNotificationRow(updated),
        unreadCount,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }

    const notificationDeleteMatch = pathname.match(/^\/api\/notifications\/([^/]+)$/);
    if (notificationDeleteMatch && method === 'DELETE') {
      const auth = requireAuth(req);
      const notificationId = decodeURIComponent(notificationDeleteMatch[1]);
      const result = statements.deleteNotification.run(notificationId, auth.user.id);
      if ((result?.changes ?? 0) === 0) {
        throw httpError(404, 'Уведомление не найдено');
      }
      bumpRevision('notifications_revision');
      sendJson(res, 200, {
        ok: true,
        unreadCount: statements.countUnreadNotifications.get(auth.user.id)?.count ?? 0,
        total: statements.countNotificationsByUser.get(auth.user.id)?.count ?? 0,
        revision: getRevisions(),
      });
      return;
    }
    return false;
  };
}
