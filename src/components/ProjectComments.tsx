import { type FormEvent, useEffect, useState } from 'react';
import {
  createProjectComment,
  deleteProjectComment,
  fetchProjectComments,
  type ProjectComment,
} from '../lib/dataApi';
import { AlertIcon, MailIcon, PaperclipIcon, TrashIcon } from './icons';

interface ProjectCommentsProps {
  projectId: string;
  viewerId: string;
  viewerIsAdmin: boolean;
  viewerCanManageAnyProject: boolean;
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
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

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
    setSubmitting(true);
    setError('');
    try {
      const comment = await createProjectComment(projectId, {
        text,
        attachmentUrl,
        attachmentName,
      });
      setComments((current) => [...current, comment]);
      setText('');
      setAttachmentUrl('');
      setAttachmentName('');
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
          <p>Обсуждение проекта и ссылки на документы или файлы.</p>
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
        <div className="project-comments__attach-row">
          <div className="form-field">
            <label className="form-label" htmlFor="project-comment-url">
              Ссылка на вложение <span className="form-optional">необязательно</span>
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
