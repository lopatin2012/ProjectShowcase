import { randomUUID } from 'node:crypto';
import { MAX_ATTACHMENT_BYTES } from '../../shared/api-contracts.ts';
import { httpError, readBodyBuffer, readJsonBody, sendJson } from '../http.mjs';

function sanitizeFileName(value) {
  const base = String(value || '')
    .replaceAll('\\', '/')
    .split('/')
    .pop()
    .replace(/[<>:"|?*]/g, '_')
    .split('')
    .map((character) => (character.charCodeAt(0) < 32 ? '_' : character))
    .join('')
    .trim()
    .slice(0, 200);
  return base || 'file';
}

function mapAttachment(row, projectId) {
  return {
    id: row.id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    size: Number(row.size) || 0,
    downloadUrl: `/api/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(row.id)}`,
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
    withTransaction,
    getProject,
    requireAuth,
    isAdmin,
    hasCapability,
    createNotifications,
    writeAudit,
  } = ctx;
  const maxAttachmentBytes = Math.min(
    100 * 1024 * 1024,
    Math.max(1024, Number(process.env.ATTACHMENT_MAX_BYTES) || MAX_ATTACHMENT_BYTES),
  );

  function mapComment(row, author) {
    const attachmentRow = row.attachment_id
      ? statements.getProjectAttachmentById.get(row.attachment_id, row.project_id)
      : null;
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
      attachment: attachmentRow ? mapAttachment(attachmentRow, row.project_id) : null,
      createdAt: row.created_at,
    };
  }

  return async function handleCommentsRoutes(req, res, url, method, pathname) {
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
      const attachmentId =
        typeof body.attachmentId === 'string' ? body.attachmentId.trim().slice(0, 120) : '';
      if (attachmentId) {
        const attachment = statements.getProjectAttachmentById.get(attachmentId, projectId);
        if (!attachment || attachment.uploaded_by !== auth.user.id || attachment.comment_id) {
          throw httpError(400, 'Вложение не найдено или уже использовано');
        }
      }
      const id = `comment-${randomUUID()}`;
      const createdAt = nowIso();
      withTransaction(() => {
        statements.insertProjectComment.run(
          id,
          projectId,
          auth.user.id,
          text,
          attachmentUrl,
          attachmentName,
          attachmentId,
          createdAt,
        );
        if (attachmentId) {
          statements.attachProjectAttachmentToComment.run(id, attachmentId, projectId);
        }
      });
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
        details: {
          commentId: id,
          hasAttachment: Boolean(attachmentUrl || attachmentId),
          hasFile: Boolean(attachmentId),
        },
      });
      const row = statements.getProjectComment.get(id, projectId);
      sendJson(res, 201, {
        comment: mapComment(row, statements.getUserById.get(auth.user.id)),
      });
      return;
    }

    const attachmentsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/attachments$/);
    if (attachmentsMatch && method === 'POST') {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(attachmentsMatch[1]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const buffer = await readBodyBuffer(req, maxAttachmentBytes);
      if (buffer.length === 0) throw httpError(400, 'Файл пустой');
      const fileName = sanitizeFileName(url.searchParams.get('name'));
      const rawMime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const mimeType = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(rawMime)
        ? rawMime.slice(0, 120)
        : 'application/octet-stream';
      const attachmentId = `attachment-${randomUUID()}`;
      const createdAt = nowIso();
      statements.insertProjectAttachment.run(
        attachmentId,
        projectId,
        '',
        auth.user.id,
        fileName,
        mimeType,
        buffer.length,
        buffer,
        createdAt,
      );
      const row = statements.getProjectAttachmentById.get(attachmentId, projectId);
      sendJson(res, 201, { attachment: mapAttachment(row, projectId) });
      return;
    }

    const attachmentMatch = pathname.match(/^\/api\/projects\/([^/]+)\/attachments\/([^/]+)$/);
    if (attachmentMatch && (method === 'GET' || method === 'DELETE')) {
      const auth = requireAuth(req);
      const projectId = decodeURIComponent(attachmentMatch[1]);
      const attachmentId = decodeURIComponent(attachmentMatch[2]);
      const project = getProject(projectId);
      if (!project) throw httpError(404, 'Проект не найден');
      const row = statements.getProjectAttachmentById.get(attachmentId, projectId);
      if (!row) throw httpError(404, 'Вложение не найдено');
      if (method === 'DELETE') {
        if (
          row.uploaded_by !== auth.user.id &&
          !isAdmin(auth.user) &&
          !hasCapability(auth.user, 'manageAnyProject')
        ) {
          throw httpError(403, 'Удалить вложение может его автор или администратор');
        }
        if (row.comment_id && !isAdmin(auth.user)) {
          throw httpError(403, 'Вложение прикреплено к комментарию');
        }
        statements.deleteProjectAttachmentById.run(attachmentId, projectId);
        sendJson(res, 200, { ok: true });
        return;
      }
      const fallbackName = row.file_name.replace(/[^\x20-\x7e]/g, '_').replaceAll('"', "'");
      res.statusCode = 200;
      res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
      res.setHeader('Content-Length', String(row.size));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      );
      res.end(row.data);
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
      withTransaction(() => {
        statements.deleteAttachmentsByComment.run(commentId, projectId);
        statements.deleteProjectComment.run(commentId, projectId);
      });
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
