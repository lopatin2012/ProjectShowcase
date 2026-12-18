import { type AccountOption, getAccountDisplayName, ROLE_LABELS } from '../lib/auth';
import type { AppNotification } from '../lib/dataApi';
import { BrandMark } from './BrandMark';
import { ArrowLeftIcon, LogoutIcon, SettingsIcon } from './icons';
import { NotificationsMenu } from './NotificationsMenu';
import { UserAvatar } from './UserAvatar';

interface AppHeaderProps {
  currentAccount: AccountOption;
  onOpenProfile: () => void;
  adminMode?: boolean;
  onBrandClick: () => void;
  onLogout: () => void;
  onOpenAdmin?: () => void;
  onBackToProjects?: () => void;
  notifications?: AppNotification[];
  notificationsTotal?: number;
  notificationsLoadingMore?: boolean;
  onMarkNotificationRead?: (notificationId: string) => void | Promise<void>;
  onMarkAllNotificationsRead?: () => void | Promise<void>;
  onDeleteNotification?: (notificationId: string) => void | Promise<void>;
  onClearReadNotifications?: () => void | Promise<void>;
  onLoadMoreNotifications?: () => void | Promise<void>;
  onOpenNotification?: (notification: AppNotification) => void | Promise<void>;
}

export function AppHeader({
  currentAccount,
  onOpenProfile,
  adminMode = false,
  onBrandClick,
  onLogout,
  onOpenAdmin,
  onBackToProjects,
  notifications = [],
  notificationsTotal = notifications.length,
  notificationsLoadingMore = false,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onDeleteNotification,
  onClearReadNotifications,
  onLoadMoreNotifications,
  onOpenNotification,
}: AppHeaderProps) {
  const displayName = getAccountDisplayName(currentAccount);

  return (
    <header className="app-header">
      <button
        type="button"
        className="brand brand--button"
        onClick={onBrandClick}
        aria-label="Витрина проектов — к проектам"
      >
        <BrandMark />
        <span className="brand__text">
          <span className="brand__name">Витрина проектов</span>
          <span className="brand__tagline">Портфель инициатив отдела</span>
        </span>
      </button>

      <div className="app-header__actions">
        <NotificationsMenu
          notifications={notifications}
          total={notificationsTotal}
          loadingMore={notificationsLoadingMore}
          onMarkRead={onMarkNotificationRead ?? (() => undefined)}
          onMarkAllRead={onMarkAllNotificationsRead ?? (() => undefined)}
          onDelete={onDeleteNotification ?? (() => undefined)}
          onClearRead={onClearReadNotifications ?? (() => undefined)}
          onLoadMore={onLoadMoreNotifications ?? (() => undefined)}
          onOpenNotification={onOpenNotification ?? (() => undefined)}
        />

        <button
          type="button"
          className="app-header__user"
          onClick={onOpenProfile}
          aria-label={`Профиль пользователя: ${displayName}`}
          title={`${displayName} — ${ROLE_LABELS[currentAccount.role]}. Открыть профиль`}
        >
          <UserAvatar account={currentAccount} size="sm" />
          <span className="app-header__role">{ROLE_LABELS[currentAccount.role]}</span>
          <span className="app-header__login">{displayName}</span>
        </button>

        <button type="button" className="btn btn--ghost btn--sm" onClick={onLogout}>
          <LogoutIcon />
          <span>Выйти</span>
        </button>

        {adminMode ? (
          <>
            <span className="app-header__mode">
              <SettingsIcon />
              <span>Админка</span>
            </span>
            <button type="button" className="btn btn--primary btn--sm" onClick={onBackToProjects}>
              <ArrowLeftIcon />
              <span>К проектам</span>
            </button>
          </>
        ) : onOpenAdmin ? (
          <button type="button" className="btn btn--admin btn--sm" onClick={onOpenAdmin}>
            <SettingsIcon />
            <span>Админка</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
