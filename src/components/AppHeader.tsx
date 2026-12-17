import {
  getAccountDisplayName,
  ROLE_LABELS,
  type AccountOption,
} from '../lib/auth';
import { BrandMark } from './BrandMark';
import { ArrowLeftIcon, LogoutIcon, SettingsIcon } from './icons';
import { UserAvatar } from './UserAvatar';

interface AppHeaderProps {
  currentAccount: AccountOption;
  onOpenProfile: () => void;
  adminMode?: boolean;
  onBrandClick: () => void;
  onLogout: () => void;
  onOpenAdmin?: () => void;
  onBackToProjects?: () => void;
}

export function AppHeader({
  currentAccount,
  onOpenProfile,
  adminMode = false,
  onBrandClick,
  onLogout,
  onOpenAdmin,
  onBackToProjects,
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
