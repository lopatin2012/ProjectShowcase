import { useState } from 'react';
import { AUDIT_ACTION_LABELS, type AuditEntry, fetchProjectHistory } from '../lib/dataApi';
import { AlertIcon, ChevronDownIcon, HistoryIcon } from './icons';

interface ProjectHistoryProps {
  projectId: string;
}

function formatHistoryTime(value: string): string {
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

export function ProjectHistory({ projectId }: ProjectHistoryProps) {
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadEntries = async (offset: number, append: boolean) => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchProjectHistory(projectId, 50, offset);
      setEntries((current) => (append ? [...current, ...data.entries] : data.entries));
      setTotal(data.total);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Не удалось загрузить историю проекта',
      );
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (entries.length === 0) void loadEntries(0, false);
  };

  return (
    <section className="project-history" aria-labelledby="project-history-title">
      <button
        type="button"
        className="project-history__toggle"
        onClick={toggle}
        aria-expanded={expanded}
        aria-controls="project-history-panel"
      >
        <span className="project-history__toggle-icon" aria-hidden="true">
          <HistoryIcon />
        </span>
        <span className="project-history__toggle-text">
          <span className="project-history__title" id="project-history-title">
            История проекта
          </span>
          <span className="project-history__subtitle">
            Изменения проекта и его задач: кто, что и когда менял
          </span>
        </span>
        <ChevronDownIcon
          className={`project-history__chevron${expanded ? ' is-open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {expanded ? (
        <div id="project-history-panel" className="project-history__panel">
          {loading && entries.length === 0 ? (
            <p className="project-history__empty">Загрузка истории…</p>
          ) : error && entries.length === 0 ? (
            <p className="form-error" role="alert">
              <AlertIcon />
              <span>{error}</span>
            </p>
          ) : entries.length === 0 ? (
            <p className="project-history__empty">Событий пока нет.</p>
          ) : (
            <>
              <ol className="project-history__list">
                {entries.map((entry) => {
                  const hasDetails = entry.details && Object.keys(entry.details).length > 0;
                  return (
                    <li key={entry.id} className="project-history__item">
                      <span className="project-history__marker" aria-hidden="true" />
                      <div className="project-history__body">
                        <div className="project-history__head">
                          <span className="project-history__action">
                            {AUDIT_ACTION_LABELS[entry.action] ?? entry.action}
                          </span>
                          <time className="project-history__time" dateTime={entry.createdAt}>
                            {formatHistoryTime(entry.createdAt)}
                          </time>
                        </div>
                        <p className="project-history__summary">{entry.summary}</p>
                        <p className="project-history__actor">
                          {entry.actorName || entry.actorLogin || 'Система'}
                          {entry.actorName &&
                          entry.actorLogin &&
                          entry.actorName !== entry.actorLogin
                            ? ` (@${entry.actorLogin})`
                            : ''}
                        </p>
                        {hasDetails ? (
                          <details className="project-history__details">
                            <summary>Подробности</summary>
                            <pre>{JSON.stringify(entry.details, null, 2)}</pre>
                          </details>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {error ? (
                <p className="form-error" role="alert">
                  <AlertIcon />
                  <span>{error}</span>
                </p>
              ) : null}
              {entries.length < total ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm project-history__more"
                  onClick={() => void loadEntries(entries.length, true)}
                  disabled={loading}
                >
                  {loading ? 'Загрузка…' : 'Показать ещё'}
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
