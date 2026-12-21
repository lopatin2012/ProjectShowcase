import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BrandMark } from './components/BrandMark';
import { LoginCard } from './components/LoginCard';
import { ProfileModal } from './components/ProfileModal';
import { Workspace } from './components/Workspace';
import {
  type AccountOption,
  ADMIN_ACCOUNT_ID,
  authenticate,
  changePassword,
  deleteUser,
  fetchAccounts,
  fetchCurrentAuth,
  logoutRequest,
  type ProfileInput,
  type Session,
  updateAccountProfile,
} from './lib/auth';
import {
  getBootstrapAccounts,
  getBootstrapDefaultAdminPassword,
  getBootstrapDirections,
  getBootstrapNotifications,
  getBootstrapNotificationsTotal,
  getBootstrapProjects,
  getBootstrapSession,
} from './lib/bootstrap';
import {
  ApiError,
  type AppNotification,
  type BootstrapData,
  clearReadNotifications,
  createDirection,
  deleteDirection,
  deleteNotification,
  deleteProject,
  fetchBootstrap,
  fetchNotifications,
  fetchRevision,
  getKnownRevision,
  markAllNotificationsRead,
  markNotificationRead,
  restoreDatabaseBackup,
  updateDirection,
} from './lib/dataApi';
import type { DirectionRecord } from './lib/directionsStore';
import type { ProjectRecord } from './lib/projectsStore';
import {
  getLocation,
  isAdminPath,
  isDashboardPath,
  navigate,
  parseProjectIdFromPath,
  subscribeLocation,
} from './lib/routing';
import {
  clearSyncNotice,
  getSyncNotice,
  type SyncNotice,
  showSyncNotice,
  subscribeSyncNotice,
} from './lib/sync';

const AdminPanel = lazy(() =>
  import('./components/AdminPanel').then((module) => ({ default: module.AdminPanel })),
);

type AppView = 'workspace' | 'admin';

interface LoginScreenProps {
  onLogin: (login: string, password: string, remember: boolean) => Promise<string | null>;
}

// The splash plays on every page load/refresh, but not again when returning
// to the login screen after logout within the same SPA session.
let introShownOnPage = false;

function shouldShowIntro(): boolean {
  return !introShownOnPage;
}

function LoginIntro({ leaving }: { leaving: boolean }) {
  return (
    <div
      className={`login-intro${leaving ? ' is-leaving' : ''}`}
      role="status"
      aria-label="Открываем Витрину проектов"
    >
      <div className="login-intro__stage">
        <span className="login-intro__mark">
          <BrandMark />
        </span>
        <span className="login-intro__title">Витрина проектов</span>
        <span className="login-intro__tagline">Портфель инициатив отдела</span>
        <span className="login-intro__bar" aria-hidden="true">
          <span />
        </span>
      </div>
    </div>
  );
}

function LoginScreen({ onLogin }: LoginScreenProps) {
  const [introPhase, setIntroPhase] = useState<'playing' | 'leaving' | 'done'>(() =>
    shouldShowIntro() ? 'playing' : 'done',
  );

  useEffect(() => {
    if (introPhase === 'done') return;
    introShownOnPage = true;
    const timer = window.setTimeout(
      () => setIntroPhase(introPhase === 'playing' ? 'leaving' : 'done'),
      introPhase === 'playing' ? 1400 : 420,
    );
    return () => window.clearTimeout(timer);
  }, [introPhase]);

  return (
    <div className="login-page">
      <div className="login-page__backdrop" aria-hidden="true">
        <div className="login-ambient">
          <span className="login-ambient__orb login-ambient__orb--blue" />
          <span className="login-ambient__orb login-ambient__orb--lime" />
          <span className="login-ambient__orb login-ambient__orb--orange" />
          <span className="login-ambient__tile login-ambient__tile--1" />
          <span className="login-ambient__tile login-ambient__tile--2" />
          <span className="login-ambient__tile login-ambient__tile--3" />
          <span className="login-ambient__tile login-ambient__tile--4" />
          <span className="login-ambient__tile login-ambient__tile--5" />
        </div>
        <div className="login-page__scrim" />
      </div>

      <header className="topbar">
        <a className="brand" href="/" aria-label="Витрина проектов — стартовая страница">
          <BrandMark />
          <span className="brand__text">
            <span className="brand__name">Витрина проектов</span>
            <span className="brand__tagline">Портфель инициатив отдела</span>
          </span>
        </a>
      </header>

      <main className="login-page__main">
        <LoginCard onLogin={onLogin} />
      </main>

      <footer className="page-footer">
        <span className="page-footer__copy">© 2026 Витрина проектов</span>
      </footer>

      {introPhase !== 'done' ? <LoginIntro leaving={introPhase === 'leaving'} /> : null}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(() => getBootstrapSession());
  const [location, setLocation] = useState(() => getLocation());
  const [projects, setProjects] = useState<ProjectRecord[]>(() => getBootstrapProjects());
  const [directions, setDirections] = useState<DirectionRecord[]>(() => getBootstrapDirections());
  const [accounts, setAccounts] = useState<AccountOption[]>(() => getBootstrapAccounts());
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    getBootstrapNotifications(),
  );
  const [notificationsTotal, setNotificationsTotal] = useState(() =>
    getBootstrapNotificationsTotal(),
  );
  const [notificationsLoadingMore, setNotificationsLoadingMore] = useState(false);
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notice, setNotice] = useState<SyncNotice | null>(() => getSyncNotice());
  const [adminDefaultPassword, setAdminDefaultPassword] = useState(() =>
    getBootstrapDefaultAdminPassword(),
  );
  const pollBusyRef = useRef(false);
  const routeProjectId = parseProjectIdFromPath(location.pathname);
  const onAdminRoute = isAdminPath(location.pathname);
  const onDashboardRoute = isDashboardPath(location.pathname);
  const view: AppView = onAdminRoute && session?.role === 'admin' ? 'admin' : 'workspace';

  useEffect(() => subscribeSyncNotice(setNotice), []);
  useEffect(() => subscribeLocation(() => setLocation(getLocation())), []);

  useEffect(() => {
    if (onAdminRoute && session && session.role !== 'admin') {
      navigate('/', { replace: true });
      return;
    }
    const knownPath =
      location.pathname === '/' || onAdminRoute || onDashboardRoute || routeProjectId !== null;
    if (!knownPath) navigate('/', { replace: true });
  }, [location.pathname, onAdminRoute, onDashboardRoute, routeProjectId, session]);

  useEffect(() => {
    const unread = notifications.filter((item) => !item.readAt).length;
    document.title = unread > 0 ? `(${unread}) Витрина проектов` : 'Витрина проектов';
  }, [notifications]);

  useEffect(() => {
    if (notice?.kind !== 'info') return;
    const timer = window.setTimeout(() => clearSyncNotice(), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const refreshAccounts = async () => {
    const nextAccounts = await fetchAccounts();
    if (nextAccounts.length > 0) setAccounts(nextAccounts);
  };

  const expireSession = () => {
    setSession(null);
    setAccounts([]);
    setProjects([]);
    setDirections([]);
    setNotifications([]);
    setNotificationsTotal(0);
    setFocusProjectId(null);
    setProfileOpen(false);
    setAdminDefaultPassword(false);
    navigate('/', { replace: true });
    showSyncNotice('Сессия истекла. Войдите снова.', 'error');
  };

  const syncFromServer = useCallback(
    async (announce = false): Promise<void> => {
      if (!session || pollBusyRef.current) return;
      pollBusyRef.current = true;
      try {
        const revision = await fetchRevision();
        const known = getKnownRevision();
        const dataChanged =
          revision.projects !== known.projects || revision.directions !== known.directions;
        const notificationsChanged = revision.notifications !== known.notifications;
        if (dataChanged || notificationsChanged) {
          const data = await fetchBootstrap();
          setProjects(data.projects);
          setDirections(data.directions);
          setNotifications(data.notifications ?? []);
          setNotificationsTotal(data.notificationsTotal ?? (data.notifications ?? []).length);
          if (announce && dataChanged) showSyncNotice('Данные обновлены с сервера.', 'info');
        } else if (getSyncNotice()?.kind === 'offline') {
          clearSyncNotice();
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) expireSession();
      } finally {
        pollBusyRef.current = false;
      }
    },
    [session],
  );

  useEffect(() => {
    if (!session) return undefined;
    const interval = window.setInterval(() => {
      // Не опрашиваем сервер в фоновой вкладке; при возврате сработает visibilitychange.
      if (!document.hidden) void syncFromServer(true);
    }, 7000);
    const handleFocus = () => void syncFromServer(true);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void syncFromServer(true);
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [session, syncFromServer]);

  const handleAddDirection = async (name: string, colorId: string): Promise<DirectionRecord> => {
    try {
      const record = await createDirection(name, colorId);
      setDirections((current) => [...current, record]);
      return record;
    } catch (error) {
      showSyncNotice(error instanceof Error ? error.message : 'Не удалось добавить направление');
      throw error;
    }
  };

  const handleUpdateDirection = async (
    id: string,
    patch: { name: string; colorId: string },
  ): Promise<void> => {
    const existing = directions.find((direction) => direction.id === id);
    if (!existing) return;
    try {
      const updated = await updateDirection(id, existing.version, patch);
      setDirections((current) =>
        current.map((direction) => (direction.id === id ? updated : direction)),
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.currentDirection) {
        setDirections((current) =>
          current.map((direction) => (direction.id === id ? error.currentDirection! : direction)),
        );
        showSyncNotice('Направление изменено другим пользователем. Данные обновлены.', 'info');
      } else {
        showSyncNotice(error instanceof Error ? error.message : 'Не удалось сохранить направление');
      }
      throw error;
    }
  };

  const handleDeleteDirection = async (id: string): Promise<void> => {
    const existing = directions.find((direction) => direction.id === id);
    if (!existing) return;
    try {
      await deleteDirection(id, existing.version);
      setDirections((current) => current.filter((direction) => direction.id !== id));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.currentDirection) {
        setDirections((current) =>
          current.map((direction) => (direction.id === id ? error.currentDirection! : direction)),
        );
      }
      showSyncNotice(error instanceof Error ? error.message : 'Не удалось удалить направление');
      throw error;
    }
  };

  const handleTrashRestored = async (): Promise<void> => {
    const data = await fetchBootstrap();
    setProjects(data.projects);
    setDirections(data.directions);
    setNotifications(data.notifications ?? []);
    setNotificationsTotal(data.notificationsTotal ?? (data.notifications ?? []).length);
  };

  const handleClearProjects = async (): Promise<void> => {
    try {
      for (const project of projects) {
        await deleteProject(project.id, project.version);
      }
      setProjects([]);
    } catch (error) {
      showSyncNotice(error instanceof Error ? error.message : 'Не удалось очистить проекты');
      await syncFromServer(false);
      throw error;
    }
  };

  const handleDeleteUser = async (userId: string): Promise<{ ok: boolean; error?: string }> => {
    const result = await deleteUser(userId);
    if (!result.ok) return { ok: false, error: result.error };
    if (Array.isArray(result.projects)) {
      setProjects(result.projects as ProjectRecord[]);
    }
    await refreshAccounts();
    return { ok: true };
  };

  const handleSaveProfile = async (profile: ProfileInput): Promise<string | null> => {
    if (!session) return 'Пользователь не найден';
    const result = await updateAccountProfile(profile);
    if (!result.ok) return result.error ?? 'Не удалось сохранить профиль';
    await refreshAccounts();
    setProfileOpen(false);
    return null;
  };

  const handleChangePassword = async (
    currentPassword: string,
    newPassword: string,
  ): Promise<string | null> => {
    const result = await changePassword(currentPassword, newPassword);
    if (!result.ok) return result.error ?? 'Не удалось изменить пароль';
    if (session?.role === 'admin') setAdminDefaultPassword(false);
    return null;
  };

  const handleRestoreBackup = async (file: File): Promise<{ ok: boolean; error?: string }> => {
    const result = await restoreDatabaseBackup(file);
    if (!result.ok) return result;
    try {
      const data = await fetchBootstrap();
      setProjects(data.projects);
      setDirections(data.directions);
      setNotifications(data.notifications ?? []);
      setNotificationsTotal(data.notificationsTotal ?? (data.notifications ?? []).length);
      await refreshAccounts();
      const current = await fetchCurrentAuth();
      if (current) {
        setAdminDefaultPassword(current.isDefaultAdminPassword);
      } else {
        expireSession();
        return { ok: false, error: 'Сессия истекла после восстановления. Войдите снова.' };
      }
      showSyncNotice('База данных восстановлена из резервной копии.', 'info');
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Не удалось обновить данные после восстановления',
      };
    }
  };

  const handleLogin = async (
    login: string,
    password: string,
    remember: boolean,
  ): Promise<string | null> => {
    const result = await authenticate(login, password, remember);
    if (!result.ok) return result.error;
    let data: BootstrapData;
    try {
      data = await fetchBootstrap();
    } catch {
      await logoutRequest();
      return 'Не удалось загрузить данные. Попробуйте ещё раз.';
    }
    setProjects(data.projects);
    setDirections(data.directions);
    setNotifications(data.notifications ?? []);
    setNotificationsTotal(data.notificationsTotal ?? (data.notifications ?? []).length);
    setFocusProjectId(null);
    const nextAccounts = await fetchAccounts();
    setAccounts(
      nextAccounts.some((account) => account.id === result.account.id)
        ? nextAccounts
        : [result.account, ...nextAccounts],
    );
    clearSyncNotice();
    setAdminDefaultPassword(result.isDefaultAdminPassword);
    setSession(result.session);
    if (onAdminRoute && result.session.role !== 'admin') {
      navigate('/', { replace: true });
    }
    return null;
  };

  const handleLogout = async () => {
    await logoutRequest();
    clearSyncNotice();
    setSession(null);
    setAccounts([]);
    setProjects([]);
    setDirections([]);
    setNotifications([]);
    setNotificationsTotal(0);
    setFocusProjectId(null);
    setProfileOpen(false);
    setAdminDefaultPassword(false);
    navigate('/', { replace: true });
  };

  const handleNotificationError = (error: unknown, fallback: string): boolean => {
    if (error instanceof ApiError && error.status === 401) {
      expireSession();
      return true;
    }
    showSyncNotice(error instanceof Error ? error.message : fallback);
    return false;
  };

  const handleMarkNotificationRead = async (notificationId: string): Promise<void> => {
    try {
      const result = await markNotificationRead(notificationId);
      setNotifications((current) =>
        current.map((item) => (item.id === notificationId ? result.notification : item)),
      );
      if (typeof result.total === 'number') setNotificationsTotal(result.total);
    } catch (error) {
      handleNotificationError(error, 'Не удалось отметить уведомление прочитанным');
    }
  };

  const handleMarkAllNotificationsRead = async (): Promise<void> => {
    try {
      const result = await markAllNotificationsRead();
      const now = new Date().toISOString();
      setNotifications((current) =>
        current.map((item) => (item.readAt ? item : { ...item, readAt: now })),
      );
      if (typeof result.total === 'number') setNotificationsTotal(result.total);
    } catch (error) {
      handleNotificationError(error, 'Не удалось отметить уведомления прочитанными');
    }
  };

  const handleDeleteNotification = async (notificationId: string): Promise<void> => {
    try {
      const result = await deleteNotification(notificationId);
      setNotifications((current) => current.filter((item) => item.id !== notificationId));
      if (typeof result.total === 'number') setNotificationsTotal(result.total);
    } catch (error) {
      handleNotificationError(error, 'Не удалось удалить уведомление');
    }
  };

  const handleClearReadNotifications = async (): Promise<void> => {
    try {
      const result = await clearReadNotifications();
      setNotifications((current) => current.filter((item) => !item.readAt));
      if (typeof result.total === 'number') setNotificationsTotal(result.total);
    } catch (error) {
      handleNotificationError(error, 'Не удалось очистить прочитанные уведомления');
    }
  };

  const handleLoadMoreNotifications = async (): Promise<void> => {
    if (notificationsLoadingMore) return;
    setNotificationsLoadingMore(true);
    try {
      const result = await fetchNotifications(50, notifications.length);
      setNotifications((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...result.notifications.filter((item) => !seen.has(item.id))];
      });
      setNotificationsTotal(result.total);
    } catch (error) {
      handleNotificationError(error, 'Не удалось загрузить уведомления');
    } finally {
      setNotificationsLoadingMore(false);
    }
  };

  const handleOpenNotification = async (notification: AppNotification): Promise<void> => {
    if (!notification.readAt) await handleMarkNotificationRead(notification.id);
    if (notification.projectId) {
      if (onAdminRoute) navigate('/');
      setFocusProjectId(notification.projectId);
    }
  };

  const dbBanner = notice ? (
    <div className={`db-banner${notice.kind === 'info' ? ' db-banner--info' : ''}`} role="status">
      {notice.message}
    </div>
  ) : session?.role === 'admin' && adminDefaultPassword && view !== 'admin' ? (
    <div className="db-banner db-banner--warning" role="alert">
      Используется пароль администратора по умолчанию. Смените его в разделе «Админка».
    </div>
  ) : null;

  if (!session) {
    return (
      <>
        <LoginScreen onLogin={handleLogin} />
        {dbBanner}
      </>
    );
  }

  const currentAccount: AccountOption = accounts.find((account) =>
    session.role === 'admin' ? account.id === ADMIN_ACCOUNT_ID : account.id === session.userId,
  ) ?? {
    id: session.role === 'admin' ? ADMIN_ACCOUNT_ID : (session.userId ?? session.login),
    login: session.login,
    role: session.role,
    lastName: '',
    firstName: '',
    middleName: '',
    email: '',
    avatar: null,
  };

  const content =
    view === 'admin' && session.role === 'admin' ? (
      <Suspense
        fallback={
          <div className="app-shell">
            <div className="workspace-loading" role="status">
              Загрузка раздела…
            </div>
          </div>
        }
      >
        <AdminPanel
          currentAccount={currentAccount}
          onOpenProfile={() => setProfileOpen(true)}
          onAccountsChanged={refreshAccounts}
          projects={projects}
          directions={directions}
          onAddDirection={handleAddDirection}
          onUpdateDirection={handleUpdateDirection}
          onDeleteDirection={handleDeleteDirection}
          onDeleteUser={handleDeleteUser}
          onBack={() => navigate('/')}
          onLogout={handleLogout}
          onClearProjects={handleClearProjects}
          onAdminPasswordChanged={() => setAdminDefaultPassword(false)}
          onRestoreBackup={handleRestoreBackup}
          onTrashRestored={handleTrashRestored}
          notifications={notifications}
          notificationsTotal={notificationsTotal}
          notificationsLoadingMore={notificationsLoadingMore}
          onMarkNotificationRead={handleMarkNotificationRead}
          onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
          onDeleteNotification={handleDeleteNotification}
          onClearReadNotifications={handleClearReadNotifications}
          onLoadMoreNotifications={handleLoadMoreNotifications}
          onOpenNotification={handleOpenNotification}
        />
      </Suspense>
    ) : (
      <Workspace
        session={session}
        accounts={accounts}
        currentAccount={currentAccount}
        onOpenProfile={() => setProfileOpen(true)}
        projects={projects}
        setProjects={setProjects}
        directions={directions}
        onCreateDirection={handleAddDirection}
        onOpenAdmin={() => {
          if (session.role === 'admin') navigate('/admin');
        }}
        onLogout={handleLogout}
        notifications={notifications}
        notificationsTotal={notificationsTotal}
        notificationsLoadingMore={notificationsLoadingMore}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onDeleteNotification={handleDeleteNotification}
        onClearReadNotifications={handleClearReadNotifications}
        onLoadMoreNotifications={handleLoadMoreNotifications}
        onOpenNotification={handleOpenNotification}
        focusProjectId={focusProjectId}
        onFocusProjectConsumed={() => setFocusProjectId(null)}
        routeProjectId={routeProjectId}
        routeDashboard={onDashboardRoute}
        routeSearch={location.search}
      />
    );

  return (
    <>
      {content}
      {dbBanner}
      {profileOpen ? (
        <ProfileModal
          account={currentAccount}
          onSave={handleSaveProfile}
          onChangePassword={handleChangePassword}
          onClose={() => setProfileOpen(false)}
        />
      ) : null}
    </>
  );
}
