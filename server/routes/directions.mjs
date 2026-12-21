import { randomUUID } from 'node:crypto';
import { httpError, readJsonBody, sendJson } from '../http.mjs';
import { isPlainObject, sanitizeDirectionServer } from '../validation.mjs';

export function DirectionsRoutes(ctx) {
  const {
    statements,
    nowIso,
    withTransaction,
    bumpRevision,
    getRevisions,
    loadDirections,
    writeAudit,
    requireAuth,
    requireAdmin,
    hasCapability,
    requireExpectedVersion,
  } = ctx;
  return async function handleDirectionsRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/directions' && method === 'GET') {
      requireAuth(req);
      sendJson(res, 200, { directions: loadDirections(), revision: getRevisions() });
      return;
    }

    if (pathname === '/api/directions' && method === 'POST') {
      const auth = requireAuth(req);
      if (!hasCapability(auth.user, 'createDirection')) {
        throw httpError(403, 'Создавать направления могут администратор и разработчик');
      }
      const body = await readJsonBody(req);
      const direction = sanitizeDirectionServer({
        id: `direction-${randomUUID()}`,
        name: body.name,
        colorId: body.colorId,
        createdAt: nowIso(),
      });
      const duplicate = loadDirections().some(
        (item) => item.name.toLowerCase() === direction.name.toLowerCase(),
      );
      if (duplicate) throw httpError(400, 'Такое направление уже есть');
      let created;
      withTransaction(() => {
        statements.insertDirection.run(
          direction.id,
          direction.name,
          direction.colorId,
          direction.createdAt,
          1,
          nowIso(),
        );
        bumpRevision('directions_revision');
        writeAudit(req, {
          actor: auth.user,
          action: 'direction.created',
          entityType: 'direction',
          entityId: direction.id,
          entityName: direction.name,
          summary: `Создано направление «${direction.name}»`,
          details: { colorId: direction.colorId },
        });
        created = { ...direction, version: 1 };
      });
      sendJson(res, 201, { direction: created, revision: getRevisions() });
      return;
    }

    const directionMatch = pathname.match(/^\/api\/directions\/([^/]+)$/);
    if (directionMatch && (method === 'PATCH' || method === 'DELETE')) {
      const auth = requireAdmin(req);
      const directionId = decodeURIComponent(directionMatch[1]);
      const row = statements.getDirectionRow.get(directionId);
      if (!row) throw httpError(404, 'Направление не найдено');
      const existing = {
        id: row.id,
        name: row.name,
        colorId: row.color_id,
        createdAt: row.created_at,
        version: row.version,
      };
      const body = await readJsonBody(req);
      requireExpectedVersion(body.expectedVersion, existing.version, {
        currentDirection: existing,
      });

      if (method === 'DELETE') {
        const usage = statements.countProjectsByCategory.get(directionId)?.count ?? 0;
        if (usage > 0) {
          throw httpError(409, 'Нельзя удалить направление, к которому привязаны проекты');
        }
        withTransaction(() => {
          statements.deleteDirection.run(directionId);
          bumpRevision('directions_revision');
          writeAudit(req, {
            actor: auth.user,
            action: 'direction.deleted',
            entityType: 'direction',
            entityId: existing.id,
            entityName: existing.name,
            summary: `Удалено направление «${existing.name}»`,
          });
        });
        sendJson(res, 200, { ok: true, revision: getRevisions() });
        return;
      }

      const patch = isPlainObject(body.patch) ? body.patch : {};
      const updatedData = sanitizeDirectionServer({
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
      });
      const duplicate = loadDirections().some(
        (item) =>
          item.id !== existing.id && item.name.toLowerCase() === updatedData.name.toLowerCase(),
      );
      if (duplicate) throw httpError(400, 'Такое направление уже есть');
      let updated;
      withTransaction(() => {
        statements.updateDirection.run(
          updatedData.name,
          updatedData.colorId,
          existing.version + 1,
          nowIso(),
          existing.id,
        );
        bumpRevision('directions_revision');
        writeAudit(req, {
          actor: auth.user,
          action: 'direction.updated',
          entityType: 'direction',
          entityId: existing.id,
          entityName: updatedData.name,
          summary: `Изменено направление «${existing.name}» → «${updatedData.name}»`,
          details: {
            nameBefore: existing.name,
            nameAfter: updatedData.name,
            colorBefore: existing.colorId,
            colorAfter: updatedData.colorId,
          },
        });
        updated = { ...updatedData, version: existing.version + 1 };
      });
      sendJson(res, 200, { direction: updated, revision: getRevisions() });
      return;
    }
    return false;
  };
}
