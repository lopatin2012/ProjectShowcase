import { type FormEvent, useEffect, useRef, useState } from 'react';
import { MAX_ATTACHMENT_BYTES } from '../../shared/api-contracts.ts';
import {
  createProjectComment,
  deleteProjectAttachment,
  deleteProjectComment,
  fetchProjectComments,
  type ProjectComment,
  uploadProjectAttachment,
} from '../lib/dataApi';
import { AlertIcon, MailIcon, PaperclipIcon, TrashIcon } from './icons';

interface ProjectCommentsProps {
  projectId: string;
  viewerId: string;
  viewerIsAdmin: boolean;
  viewerCanManageAnyProject: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function formatCommentTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ProjectComments({
  projectId,
  viewerId,
  viewerIsAdmin,
  viewerCanManageAnyProject,
}: ProjectCommentsProps) {
  const [comments, setComments] = useState<ProjectComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchProjectComments(projectId)
      .then((list) => {
        if (active) setComments(list);
      })
      .catch((loadError) => {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : 'Не удалось загрузить комментарии',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (!text.trim()) {
      setError('Введите текст комментария');
      return;
    }
    if (attachmentFile && attachmentFile.size > MAX_ATTACHMENT_BYTES) {
      setError(`Файл слишком большой: максимум ${formatFileSize(MAX_ATTACHMENT_BYTES)}`);
      return;
    }
    setSubmitting(true);
    setError('');
    let uploadedAttachmentId = '';
    try {
      if (attachmentFile) {
        const uploaded = await uploadProjectAttachment(projectId, attachmentFile);
        uploadedAttachmentId = uploaded.id;
      }
      let comment: ProjectComment;
      try {
        comment = await createProjectComment(projectId, {
          text,
          attachmentUrl,
          attachmentName,
          attachmentId: uploadedAttachmentId || undefined,
        });
      } catch (commentError) {
        if (uploadedAttachmentId) {
          await deleteProjectAttachment(projectId, uploadedAttachmentId).catch(() => undefined);
        }
        throw commentError;
      }
      setComments((current) => [...current, comment]);
      setText('');
      setAttachmentUrl('');
      setAttachmentName('');
      setAttachmentFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : 'Не удалось добавить комментарий',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (commentId: string) => {
    setError('');
    try {
      await deleteProjectComment(projectId, commentId);
      setComments((current) => current.filter((item) => item.id !== commentId));
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : 'Не удалось удалить комментарий',
      );
    }
  };

  return (
    <section className="project-comments" aria-labelledby="project-comments-title">
      <div className="project-comments__head">
        <span className="dashboard-panel__icon" aria-hidden="true">
          <MailIcon />
        </span>
        <div>
          <h2 id="project-comments-title">Комментарии и вложения</h2>
          <p>Обсуждение проекта, файлы с компьютера и ссылки на документы.</p>
        </div>
      </div>

      {loading ? (
        <p className="project-history__empty">Загрузка комментариев…</p>
      ) : comments.length === 0 ? (
        <p className="project-history__empty">Комментариев пока нет.</p>
      ) : (
        <ul className="project-comments__list">
          {comments.map((comment) => {
            const canDelete =
              comment.authorId === viewerId || viewerIsAdmin || viewerCanManageAnyProject;
            return (
              <li key={comment.id} className="project-comment">
                <div className="project-comment__head">
                  <strong className="project-comment__author">
                    {comment.authorName}
                    {comment.authorLogin ? ` (@${comment.authorLogin})` : ''}
                  </strong>
                  <time className="project-comment__time" dateTime={comment.createdAt}>
                    {formatCommentTime(comment.createdAt)}
                  </time>
                </div>
                <p className="project-comment__text">{comment.text}</p>
                {comment.attachment ? (
                  <a
                    className="project-comment__attachment"
                    href={comment.attachment.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Скачать файл: ${comment.attachment.fileName}`}
                  >
                    <PaperclipIcon aria-hidden="true" />
                    <span>{comment.attachment.fileName}</span>
                    <span className="project-comment__attachment-size">
                      {formatFileSize(comment.attachment.size)}
                    </span>
                  </a>
                ) : null}
                {comment.attachmentUrl ? (
                  <a
                    className="project-comment__attachment"
                    href={comment.attachmentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <PaperclipIcon aria-hidden="true" />
                    <span>{comment.attachmentName || comment.attachmentUrl}</span>
                  </a>
                ) : null}
                {canDelete ? (
                  <button
                    type="button"
                    className="icon-action icon-action--danger project-comment__delete"
                    onClick={() => void handleDelete(comment.id)}
                    aria-label={`Удалить комментарий ${comment.authorName}`}
                    title="Удалить комментарий"
                  >
                    <TrashIcon />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <form className="project-comments__form" onSubmit={handleSubmit}>
        <div className="form-field">
          <label className="form-label" htmlFor="project-comment-text">
            Новый комментарий
          </label>
          <textarea
            id="project-comment-text"
            name="project-comment-text"
            className="form-textarea"
            rows={3}
            maxLength={2000}
            placeholder="Напишите сообщение по проекту…"
            value={text}
            disabled={submitting}
            onChange={(event) => {
              setText(event.target.value);
              if (error) setError('');
            }}
          />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="project-comment-file">
            Файл с компьютера <span className="form-optional">необязательно</span>
          </label>
          <div className="project-comments__file-row">
            <input
              ref={fileInputRef}
              id="project-comment-file"
              name="project-comment-file"
              type="file"
              className="project-comments__file-input"
              disabled={submitting}
              onChange={(event) => {
                setAttachmentFile(event.target.files?.[0] ?? null);
                if (error) setError('');
              }}
            />
            {attachmentFile ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  setAttachmentFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                disabled={submitting}
              >
                Убрать файл
              </button>
            ) : null}
          </div>
          <p className="form-hint">
            До {formatFileSize(MAX_ATTACHMENT_BYTES)}. Файл сохранится в базе и будет доступен для
            скачивания участникам проекта.
          </p>
        </div>
        <div className="project-comments__attach-row">
          <div className="form-field">
            <label className="form-label" htmlFor="project-comment-url">
              Ссылка на внешний файл <span className="form-optional">необязательно</span>
            </label>
            <input
              id="project-comment-url"
              name="project-comment-url"
              type="url"
              className="form-input"
              placeholder="https://…"
              maxLength={500}
              value={attachmentUrl}
              disabled={submitting}
              onChange={(event) => {
                setAttachmentUrl(event.target.value);
                if (error) setError('');
              }}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="project-comment-attachment-name">
              Название вложения <span className="form-optional">необязательно</span>
            </label>
            <input
              id="project-comment-attachment-name"
              name="project-comment-attachment-name"
              type="text"
              className="form-input"
              placeholder="Например, Техзадание.pdf"
              maxLength={120}
              value={attachmentName}
              disabled={submitting || !attachmentUrl.trim()}
              onChange={(event) => setAttachmentName(event.target.value)}
            />
          </div>
        </div>
        {error ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}
        <div className="project-comments__actions">
          <button type="submit" className="btn btn--primary" disabled={submitting}>
            {submitting ? 'Отправка…' : 'Добавить комментарий'}
          </button>
        </div>
      </form>
    </section>
  );
}
