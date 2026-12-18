import { useEffect, useRef, useState } from 'react';
import {
  type AppNotification,
  fetchNotificationPreferences,
  NOTIFICATION_TYPE_LABELS,
  type NotificationPreferences,
  updateNotificationPreferences,
} from '../lib/dataApi';
import { BellIcon, CheckIcon, SettingsIcon, TrashIcon, XIcon } from './icons';

interface NotificationsMenuProps {
  notifications: AppNotification[];
  total: number;
  loadingMore: boolean;
  onMarkRead: (notificationId: string) => void | Promise<void>;
  onMarkAllRead: () => void | Promise<void>;
  onDelete: (notificationId: string) => void | Promise<void>;
  onClearRead: () => void | Promise<void>;
  onLoadMore: () => void | Promise<void>;
  onOpenNotification: (notification: AppNotification) => void | Promise<void>;
}

function formatNotificationTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function NotificationsMenu({
  notifications,
  total,
  loadingMore,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearRead,
  onLoadMore,
  onOpenNotification,
}: NotificationsMenuProps) {
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [availableTypes, setAvailableTypes] = useState<string[]>(
    Object.keys(NOTIFICATION_TYPE_LABELS),
  );
  const [preferencesLoading, setPreferencesLoading] = useState(false);
  const [preferencesSaving, setPreferencesSaving] = useState(false);
  const [preferencesError, setPreferencesError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const unreadCount = notifications.filter((item) => !item.readAt).length;
  const readCount = notifications.filter((item) => item.readAt).length;
  const visibleNotifications = unreadOnly
    ? notifications.filter((item) => !item.readAt)
    : notifications;

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open || preferences || preferencesLoading) return;
    setPreferencesLoading(true);
    setPreferencesError('');
    fetchNotificationPreferences()
      .then((data) => {
        setPreferences(data.preferences);
        if (Array.isArray(data.availableTypes) && data.availableTypes.length > 0) {
          setAvailableTypes(data.availableTypes);
        }
      })
      .catch((error) => {
        setPreferencesError(
          error instanceof Error ? error.message : 'Не удалось загрузить настройки уведомлений',
        );
      })
      .finally(() => setPreferencesLoading(false));
  }, [open, preferences, preferencesLoading]);

  const savePreferences = async (patch: Partial<NotificationPreferences>) => {
    if (preferencesSaving) return;
    setPreferencesError('');
    setPreferencesSaving(true);
    try {
      const data = await updateNotificationPreferences(patch);
      setPreferences(data.preferences);
      if (Array.isArray(data.availableTypes) && data.availableTypes.length > 0) {
        setAvailableTypes(data.availableTypes);
      }
    } catch (error) {
      setPreferencesError(
        error instanceof Error ? error.message : 'Не удалось сохранить настройки уведомлений',
      );
    } finally {
      setPreferencesSaving(false);
    }
  };

  const toggleMutedType = (type: string) => {
    if (!preferences) return;
    const muted = preferences.mutedTypes.includes(type)
      ? preferences.mutedTypes.filter((item) => item !== type)
      : [...preferences.mutedTypes, type];
    void savePreferences({ mutedTypes: muted });
  };

  return (
    <div className="notifications-menu" ref={rootRef}>
      <button
        type="button"
        className={`notifications-menu__trigger${open ? ' is-open' : ''}`}
        onClick={() => setOpen((current) => !current)}
        aria-label={unreadCount > 0 ? `Уведомления, непрочитанных: ${unreadCount}` : 'Уведомления'}
        aria-expanded={open}
        aria-haspopup="true"
        title="Уведомления"
      >
        <BellIcon />
        {unreadCount > 0 ? (
          <span className="notifications-menu__badge" aria-hidden="true">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="notifications-panel" role="dialog" aria-label="Уведомления">
          <div className="notifications-panel__head">
            <div>
              <strong>Уведомления</strong>
              <span>
                {unreadCount > 0 ? `Непрочитанных: ${unreadCount}` : 'Все прочитаны'}
                {total > notifications.length ? ` · всего: ${total}` : ''}
              </span>
            </div>
            <div className="notifications-panel__head-actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm notifications-panel__read-all"
                onClick={() => void onMarkAllRead()}
                disabled={unreadCount === 0}
              >
                <CheckIcon />
                <span>Прочитать все</span>
              </button>
              <button
                type="button"
                className={`notifications-menu__icon-button${showSettings ? ' is-active' : ''}`}
                onClick={() => setShowSettings((current) => !current)}
                aria-label="Настройки уведомлений"
                aria-pressed={showSettings}
                title="Настройки уведомлений"
              >
                {showSettings ? <XIcon /> : <SettingsIcon />}
              </button>
            </div>
          </div>

          {showSettings ? (
            <div className="notifications-settings">
              {preferencesLoading && !preferences ? (
                <p className="notifications-panel__empty">Загрузка настроек…</p>
              ) : preferences ? (
                <>
                  <label className="notifications-settings__row">
                    <input
                      type="checkbox"
                      checked={preferences.inApp}
                      disabled={preferencesSaving}
                      onChange={(event) => void savePreferences({ inApp: event.target.checked })}
                    />
                    <span>Показывать в интерфейсе</span>
                  </label>
                  <label className="notifications-settings__row">
                    <input
                      type="checkbox"
                      checked={preferences.email}
                      disabled={preferencesSaving}
                      onChange={(event) => void savePreferences({ email: event.target.checked })}
                    />
                    <span>Дублировать на email (если указан в профиле)</span>
                  </label>
                  <label className="notifications-settings__row">
                    <input
                      type="checkbox"
                      checked={preferences.digest}
                      disabled={preferencesSaving || !preferences.email}
                      onChange={(event) => void savePreferences({ digest: event.target.checked })}
                    />
                    <span>Собирать письма в дайджест одним письмом</span>
                  </label>
                  <p className="notifications-settings__title">События</p>
                  <div className="notifications-settings__types">
                    {availableTypes.map((type) => (
                      <label key={type} className="notifications-settings__row">
                        <input
                          type="checkbox"
                          checked={!preferences.mutedTypes.includes(type)}
                          disabled={preferencesSaving}
                          onChange={() => toggleMutedType(type)}
                        />
                        <span>{NOTIFICATION_TYPE_LABELS[type] ?? type}</span>
                      </label>
                    ))}
                  </div>
                  {preferencesError ? (
                    <p className="form-error" role="alert">
                      {preferencesError}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="form-error" role="alert">
                  {preferencesError || 'Настройки недоступны'}
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="notifications-panel__filters">
                <button
                  type="button"
                  className={`notifications-filter${unreadOnly ? ' is-active' : ''}`}
                  onClick={() => setUnreadOnly((current) => !current)}
                  aria-pressed={unreadOnly}
                >
                  Только непрочитанные
                </button>
                <button
                  type="button"
                  className="notifications-filter"
                  onClick={() => void onClearRead()}
                  disabled={readCount === 0}
                >
                  Очистить прочитанные
                </button>
              </div>

              {visibleNotifications.length === 0 ? (
                <p className="notifications-panel__empty">
                  {unreadOnly
                    ? 'Непрочитанных уведомлений нет.'
                    : 'Пока нет уведомлений о проектах, задачах и изменениях учётной записи.'}
                </p>
              ) : (
                <ul className="notifications-list">
                  {visibleNotifications.map((item) => (
                    <li key={item.id}>
                      <div className={`notification-item${item.readAt ? '' : ' is-unread'}`}>
                        <button
                          type="button"
                          className="notification-item__open"
                          onClick={() => {
                            setOpen(false);
                            void onOpenNotification(item);
                          }}
                        >
                          <span className="notification-item__title">{item.title}</span>
                          <span className="notification-item__message">{item.message}</span>
                          <span className="notification-item__time">
                            {formatNotificationTime(item.createdAt)}
                          </span>
                        </button>
                        <div className="notification-item__actions">
                          {!item.readAt ? (
                            <button
                              type="button"
                              className="notification-item__mark"
                              onClick={() => void onMarkRead(item.id)}
                              aria-label={`Отметить прочитанным: ${item.title}`}
                              title="Отметить прочитанным"
                            >
                              <CheckIcon />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="notification-item__delete"
                            onClick={() => void onDelete(item.id)}
                            aria-label={`Удалить уведомление: ${item.title}`}
                            title="Удалить"
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {notifications.length < total ? (
                <div className="notifications-panel__footer">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => void onLoadMore()}
                    disabled={loadingMore}
                  >
                    {loadingMore ? 'Загрузка…' : 'Показать ещё'}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
