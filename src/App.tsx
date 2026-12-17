import { useEffect, useRef, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { BrandMark } from './components/BrandMark';
import { LoginCard } from './components/LoginCard';
import { ProfileModal } from './components/ProfileModal';
import { Workspace } from './components/Workspace';
import {
  ADMIN_ACCOUNT_ID,
  authenticate,
  changePassword,
  deleteUser,
  fetchAccounts,
  fetchCurrentAuth,
  logoutRequest,
  updateAccountProfile,
  type AccountOption,
  type ProfileInput,
  type Session,
} from './lib/auth';
import {
  getBootstrapAccounts,
  getBootstrapDefaultAdminPassword,
  getBootstrapDirections,
  getBootstrapProjects,
  getBootstrapSession,
} from './lib/bootstrap';
import type { DirectionRecord } from './lib/directionsStore';
import type { ProjectRecord } from './lib/projectsStore';
import {
  ApiError,
  createDirection,
  deleteDirection,
  deleteProject,
  fetchBootstrap,
  fetchRevision,
  getKnownRevision,
  restoreDatabaseBackup,
  updateDirection,
} from './lib/dataApi';
import {
  clearSyncNotice,
  getSyncNotice,
  showSyncNotice,
  subscribeSyncNotice,
  type SyncNotice,
} from './lib/sync';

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
  const [view, setView] = useState<AppView>('workspace');
  const [projects, setProjects] = useState<ProjectRecord[]>(() => getBootstrapProjects());
  const [directions, setDirections] = useState<DirectionRecord[]>(() => getBootstrapDirections());
  const [accounts, setAccounts] = useState<AccountOption[]>(() => getBootstrapAccounts());
  const [profileOpen, setProfileOpen] = useState(false);
  const [notice, setNotice] = useState<SyncNotice | null>(() => getSyncNotice());
  const [adminDefaultPassword, setAdminDefaultPassword] = useState(() =>
    getBootstrapDefaultAdminPassword(),
  );
  const pollBusyRef = useRef(false);

  useEffect(() => subscribeSyncNotice(setNotice), []);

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
    setProfileOpen(false);
    setAdminDefaultPassword(false);
    setView('workspace');
    showSyncNotice('Сессия истекла. Войдите снова.', 'error');
  };

  const syncFromServer = async (announce = false): Promise<void> => {
    if (!session || pollBusyRef.current) return;
    pollBusyRef.current = true;
    try {
      const revision = await fetchRevision();
      const known = getKnownRevision();
      if (revision.projects !== known.projects || revision.directions !== known.directions) {
        const data = await fetchBootstrap();
        setProjects(data.projects);
        setDirections(data.directions);
        if (announce) showSyncNotice('Данные обновлены с сервера.', 'info');
      } else if (getSyncNotice()?.kind === 'offline') {
        clearSyncNotice();
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expireSession();
    } finally {
      pollBusyRef.current = false;
    }
  };

  useEffect(() => {
    if (!session) return undefined;
    const interval = window.setInterval(() => void syncFromServer(true), 7000);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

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
          current.map((direction) =>
            direction.id === id ? error.currentDirection! : direction,
          ),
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
          current.map((direction) =>
            direction.id === id ? error.currentDirection! : direction,
          ),
        );
      }
      showSyncNotice(error instanceof Error ? error.message : 'Не удалось удалить направление');
      throw error;
    }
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

  const handleDeleteUser = async (
    userId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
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

  const handleRestoreBackup = async (
    file: File,
  ): Promise<{ ok: boolean; error?: string }> => {
    const result = await restoreDatabaseBackup(file);
    if (!result.ok) return result;
    try {
      const data = await fetchBootstrap();
      setProjects(data.projects);
      setDirections(data.directions);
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
        error: error instanceof Error ? error.message : 'Не удалось обновить данные после восстановления',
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
    let data;
    try {
      data = await fetchBootstrap();
    } catch {
      await logoutRequest();
      return 'Не удалось загрузить данные. Попробуйте ещё раз.';
    }
    setProjects(data.projects);
    setDirections(data.directions);
    const nextAccounts = await fetchAccounts();
    setAccounts(
      nextAccounts.some((account) => account.id === result.account.id)
        ? nextAccounts
        : [result.account, ...nextAccounts],
    );
    clearSyncNotice();
    setAdminDefaultPassword(result.isDefaultAdminPassword);
    setSession(result.session);
    setView('workspace');
    return null;
  };

  const handleLogout = async () => {
    await logoutRequest();
    clearSyncNotice();
    setSession(null);
    setAccounts([]);
    setProjects([]);
    setDirections([]);
    setProfileOpen(false);
    setAdminDefaultPassword(false);
    setView('workspace');
  };

  const dbBanner = notice ? (
    <div
      className={`db-banner${notice.kind === 'info' ? ' db-banner--info' : ''}`}
      role="status"
    >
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
    avatar: null,
  };

  const content =
    view === 'admin' && session.role === 'admin' ? (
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
        onBack={() => setView('workspace')}
        onLogout={handleLogout}
        onClearProjects={handleClearProjects}
        onAdminPasswordChanged={() => setAdminDefaultPassword(false)}
        onRestoreBackup={handleRestoreBackup}
      />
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
          if (session.role === 'admin') setView('admin');
        }}
        onLogout={handleLogout}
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
