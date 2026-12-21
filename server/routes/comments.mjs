import { randomUUID } from 'node:crypto';
import { httpError, readJsonBody, sendJson } from '../http.mjs';

function mapComment(row, author) {
  return {
    id: row.id,
    projectId: row.project_id,
    authorId: row.author_id,
    authorName: author
      ? [author.last_name, author.first_name].filter(Boolean).join(' ') || author.login
      : 'Пользователь',
    authorLogin: author?.login ?? '',
    text: row.text,
    attachmentUrl: row.attachment_url || '',
    attachmentName: row.attachment_name || '',
    createdAt: row.created_at,
  };
}

function sanitizeAttachmentUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, 500);
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    throw httpError(400, 'Ссылка на вложение должна начинаться с http:// или https://');
  }
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
    return trimmed;
  } catch {
    throw httpError(400, 'Некорректная ссылка на вложение');
  }
}

export function CommentsRoutes(ctx) {
  const {
    statements,
    nowIso,
    getProject,
    requireAuth,
    isAdmin,
    hasCapability,
    createNotifications,
    writeAudit,
  } = ctx;
  return async function handleCommentsRoutes(req, res, _url, method, pathname) {
    if (pathname === '/api/projects') return false;
    const listMatch = pathname.match(/^\/api\/projects\/([^/]+)\/comments$/);
    if (listMatch && method === 'GET') {
      requireAuth(req);
      const projectId = decodeURIComponent(listMatch[1]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const comments = statements.listProjectComments
        .all(projectId)
        .map((row) => mapComment(row, statements.getUserById.get(row.author_id)));
      sendJson(res, 200, { comments });
      return;
    }

    if (listMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(listMatch[1]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const body = await readJsonBody(req);
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
      if (!text) throw httpError(400, 'Введите текст комментария');
      const attachmentUrl = sanitizeAttachmentUrl(body.attachmentUrl);
      const attachmentName = attachmentUrl
        ? typeof body.attachmentName === 'string'
          ? body.attachmentName.trim().slice(0, 120)
          : ''
        : '';
      const id = `comment-${randomUUID()}`;
      const createdAt = nowIso();
      statements.insertProjectComment.run(
        id,
        projectId,
        auth.user.id,
        text,
        attachmentUrl,
        attachmentName,
        createdAt,
      );
      createNotifications({
        recipientIds: [project.ownerId, ...project.memberIds],
        type: 'project',
        title: 'Новый комментарий к проекту',
        message: `Проект «${project.name}»: ${text.slice(0, 160)}${text.length > 160 ? '…' : ''}`,
        projectId,
        actorId: auth.user.id,
      });
      writeAudit(req, {
        actor: auth.user,
        action: 'project.comment_added',
        entityType: 'project',
        entityId: projectId,
        entityName: project.name,
        summary: `Комментарий к проекту «${project.name}»`,
        details: { commentId: id, hasAttachment: Boolean(attachmentUrl) },
      });
      const row = statements.getProjectComment.get(id, projectId);
      sendJson(res, 201, {
        comment: mapComment(row, statements.getUserById.get(auth.user.id)),
      });
      return;
    }

    const itemMatch = pathname.match(/^\/api\/projects\/([^/]+)\/comments\/([^/]+)$/);
    if (itemMatch && method === 'DELETE') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(itemMatch[1]);
      const commentId = decodeURIComponent(itemMatch[2]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const row = statements.getProjectComment.get(commentId, projectId);
      if (!row) throw httpError(404, 'Комментарий не найден');
      if (
        row.author_id !== auth.user.id &&
        !isAdmin(auth.user) &&
        !hasCapability(auth.user, 'manageAnyProject')
      ) {
        throw httpError(403, 'Удалить комментарий может его автор или администратор');
      }
      statements.deleteProjectComment.run(commentId, projectId);
      writeAudit(req, {
        actor: auth.user,
        action: 'project.comment_deleted',
        entityType: 'project',
        entityId: projectId,
        entityName: project.name,
        summary: `Удалён комментарий к проекту «${project.name}»`,
        details: { commentId },
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    return false;
  };
}
