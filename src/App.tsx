import { useEffect, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { BrandMark } from './components/BrandMark';
import { LoginCard } from './components/LoginCard';
import { ProfileModal } from './components/ProfileModal';
import { Workspace } from './components/Workspace';
import {
  ADMIN_ACCOUNT_ID,
  authenticate,
  clearSession,
  deleteUser,
  getAccounts,
  readSession,
  saveSession,
  updateAccountProfile,
  type AccountOption,
  type ProfileInput,
  type Session,
} from './lib/auth';
import {
  DEFAULT_DIRECTION_COLOR_ID,
  isValidDirectionColorId,
  loadDirections,
  normalizeDirectionName,
  reconcileDirections,
  saveDirections,
  type DirectionRecord,
} from './lib/directionsStore';
import {
  createId,
  loadProjects,
  removeUserFromProjects,
  saveProjects,
  type ProjectRecord,
} from './lib/projectsStore';
import {
  getPersistenceStatus,
  subscribePersistenceStatus,
} from './lib/persistence';

type AppView = 'workspace' | 'admin';

interface LoginScreenProps {
  onLogin: (login: string, password: string, remember: boolean) => boolean;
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
  const [session, setSession] = useState<Session | null>(() => readSession());
  const [view, setView] = useState<AppView>('workspace');
  const [initialData] = useState(() => {
    const initialProjects = loadProjects();
    const reconciled = reconcileDirections(loadDirections(), initialProjects);
    if (reconciled.changed) saveDirections(reconciled.directions);
    return { projects: initialProjects, directions: reconciled.directions };
  });
  const [projects, setProjects] = useState<ProjectRecord[]>(initialData.projects);
  const [directions, setDirections] = useState<DirectionRecord[]>(initialData.directions);
  const [accounts, setAccounts] = useState<AccountOption[]>(() => getAccounts());
  const [profileOpen, setProfileOpen] = useState(false);
  const [persistenceStatus, setPersistenceStatus] = useState(getPersistenceStatus);

  useEffect(() => subscribePersistenceStatus(setPersistenceStatus), []);

  const refreshAccounts = () => {
    setAccounts(getAccounts());
  };

  useEffect(() => {
    saveProjects(projects);
  }, [projects]);

  useEffect(() => {
    saveDirections(directions);
  }, [directions]);

  const handleAddDirection = (name: string, colorId: string): DirectionRecord => {
    const record: DirectionRecord = {
      id: createId('direction'),
      name: normalizeDirectionName(name),
      colorId: isValidDirectionColorId(colorId) ? colorId : DEFAULT_DIRECTION_COLOR_ID,
      createdAt: new Date().toISOString(),
    };
    setDirections((current) => [...current, record]);
    return record;
  };

  const handleUpdateDirection = (id: string, patch: { name: string; colorId: string }) => {
    setDirections((current) =>
      current.map((direction) =>
        direction.id === id
          ? {
              ...direction,
              name: normalizeDirectionName(patch.name) || direction.name,
              colorId: isValidDirectionColorId(patch.colorId)
                ? patch.colorId
                : direction.colorId,
            }
          : direction,
      ),
    );
  };

  const handleDeleteDirection = (id: string) => {
    // Защита от удаления направления, на которое ещё ссылаются проекты.
    if (projects.some((project) => project.categoryId === id)) return;
    setDirections((current) => current.filter((direction) => direction.id !== id));
  };

  const handleDeleteUser = (userId: string) => {
    deleteUser(userId);
    // Убираем удалённого пользователя из команд проектов и с назначенных задач.
    setProjects((current) => removeUserFromProjects(current, userId));
    refreshAccounts();
  };

  const handleSaveProfile = (profile: ProfileInput): string | null => {
    if (!session) return 'Пользователь не найден';
    const accountId =
      session.role === 'admin' ? ADMIN_ACCOUNT_ID : (session.userId ?? session.login);
    const result = updateAccountProfile(accountId, profile);
    if (!result.ok) return result.error ?? 'Не удалось сохранить профиль';
    refreshAccounts();
    setProfileOpen(false);
    return null;
  };

  const handleLogin = (login: string, password: string, remember: boolean): boolean => {
    const nextSession = authenticate(login, password);
    if (!nextSession) return false;

    saveSession(nextSession, remember);
    setSession(nextSession);
    setView('workspace');
    return true;
  };

  const handleLogout = () => {
    clearSession();
    setSession(null);
    setView('workspace');
  };

  const dbBanner =
    persistenceStatus === 'offline' ? (
      <div className="db-banner" role="status">
        Нет связи с базой данных — изменения сохраняются только в этом браузере.
      </div>
    ) : persistenceStatus === 'error' ? (
      <div className="db-banner" role="status">
        Не удалось сохранить изменения в базу данных. Повторяем попытку…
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
        onClearProjects={() => setProjects([])}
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
          onClose={() => setProfileOpen(false)}
        />
      ) : null}
    </>
  );
}
