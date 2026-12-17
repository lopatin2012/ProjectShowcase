import { useEffect, useRef, useState } from 'react';
import type { AppNotification } from '../lib/dataApi';
import { BellIcon, CheckIcon } from './icons';

interface NotificationsMenuProps {
  notifications: AppNotification[];
  onMarkRead: (notificationId: string) => void | Promise<void>;
  onMarkAllRead: () => void | Promise<void>;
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
  onMarkRead,
  onMarkAllRead,
  onOpenNotification,
}: NotificationsMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const unreadCount = notifications.filter((item) => !item.readAt).length;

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
              <span>{unreadCount > 0 ? `Непрочитанных: ${unreadCount}` : 'Все прочитаны'}</span>
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm notifications-panel__read-all"
              onClick={() => void onMarkAllRead()}
              disabled={unreadCount === 0}
            >
              <CheckIcon />
              <span>Прочитать все</span>
            </button>
          </div>

          {notifications.length === 0 ? (
            <p className="notifications-panel__empty">
              Пока нет уведомлений о проектах, задачах и изменениях учётной записи.
            </p>
          ) : (
            <ul className="notifications-list">
              {notifications.map((item) => (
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
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
