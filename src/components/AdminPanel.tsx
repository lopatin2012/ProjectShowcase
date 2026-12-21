import { type CSSProperties, type FormEvent, useEffect, useMemo, useState } from 'react';
import { formatDate, formatInteger, getTodayAnchor } from '../data/projects';
import {
  type AccountOption,
  ADMIN_LOGIN,
  type AdminInfo,
  ASSIGNABLE_ROLES,
  type AssignableRole,
  changePassword,
  createUser,
  fetchUsers,
  getAccountDisplayName,
  normalizeEmail,
  ROLE_LABELS,
  type UserRecord,
  validateEmail,
} from '../lib/auth';
import {
  AUDIT_ACTION_LABELS,
  type AppNotification,
  type AuditEntry,
  type AuditFilterParams,
  downloadAuditExport,
  downloadDatabaseBackup,
  fetchAuditLog,
  fetchMailStatus,
  fetchTrash,
  type MailDiagnostics,
  restoreTrashProject,
  restoreTrashTask,
  retryMailOutbox,
  runSqliteMaintenance,
  sendTestMail,
  type TrashData,
} from '../lib/dataApi';
import { ROLE_MATRIX } from '../lib/permissions';
import {
  type DirectionRecord,
  getDirectionAccent,
  isDirectionNameTaken,
  MAX_DIRECTION_NAME_LENGTH,
  normalizeDirectionName,
  pickNextDirectionColorId,
} from '../lib/directionsStore';
import {
  countTasks,
  getMaxTaskDepth,
  getProjectCalculatedSum,
  type ProjectRecord,
  toLocalIsoDate,
} from '../lib/projectsStore';
import { AppHeader } from './AppHeader';
import { AvatarEditor } from './AvatarEditor';
import { DirectionColorPicker } from './DirectionColorPicker';
import {
  AlertIcon,
  DownloadIcon,
  FolderIcon,
  HistoryIcon,
  KeyIcon,
  MailIcon,
  PencilIcon,
  PlusIcon,
  ShieldIcon,
  TagIcon,
  TrashIcon,
  UserIcon,
} from './icons';
import { ConfirmDialog } from './Modal';
import { type PersonNameErrors, PersonNameFields } from './PersonNameFields';
import { UserAvatar } from './UserAvatar';
import { UserEditModal } from './UserEditModal';

interface AdminPanelProps {
  currentAccount: AccountOption;
  onOpenProfile: () => void;
  onAccountsChanged: () => void | Promise<void>;
  projects: ProjectRecord[];
  directions: DirectionRecord[];
  onAddDirection: (name: string, colorId: string) => Promise<DirectionRecord>;
  onUpdateDirection: (id: string, patch: { name: string; colorId: string }) => Promise<void>;
  onDeleteDirection: (id: string) => Promise<void>;
  onDeleteUser: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onBack: () => void;
  onLogout: () => void;
  onClearProjects: () => Promise<void>;
  onAdminPasswordChanged: () => void;
  onRestoreBackup: (file: File) => Promise<{ ok: boolean; error?: string }>;
  onTrashRestored: () => Promise<void>;
  notifications: AppNotification[];
  notificationsTotal: number;
  notificationsLoadingMore: boolean;
  onMarkNotificationRead: (notificationId: string) => void | Promise<void>;
  onMarkAllNotificationsRead: () => void | Promise<void>;
  onDeleteNotification: (notificationId: string) => void | Promise<void>;
  onClearReadNotifications: () => void | Promise<void>;
  onLoadMoreNotifications: () => void | Promise<void>;
  onOpenNotification: (notification: AppNotification) => void | Promise<void>;
}

function pluralizeProjects(count: number): string {
  const lastTwo = count % 100;
  const lastOne = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'проектов';
  if (lastOne === 1) return 'проект';
  if (lastOne >= 2 && lastOne <= 4) return 'проекта';
  return 'проектов';
}

export function AdminPanel({
  currentAccount,
  onOpenProfile,
  onAccountsChanged,
  projects,
  directions,
  onAddDirection,
  onUpdateDirection,
  onDeleteDirection,
  onDeleteUser,
  onBack,
  onLogout,
  onClearProjects,
  onAdminPasswordChanged,
  onRestoreBackup,
  onTrashRestored,
  notifications,
  notificationsTotal,
  notificationsLoadingMore,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onDeleteNotification,
  onClearReadNotifications,
  onLoadMoreNotifications,
  onOpenNotification,
}: AdminPanelProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [dataMessage, setDataMessage] = useState('');
  const [dataError, setDataError] = useState('');
  const [dataBusy, setDataBusy] = useState(false);
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [trash, setTrash] = useState<TrashData | null>(null);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashBusyId, setTrashBusyId] = useState('');
  const [trashError, setTrashError] = useState('');
  const [trashMessage, setTrashMessage] = useState('');

  const [newDirectionName, setNewDirectionName] = useState('');
  const [newDirectionColorId, setNewDirectionColorId] = useState(() =>
    pickNextDirectionColorId(directions),
  );
  const [directionError, setDirectionError] = useState('');
  const [directionSuccess, setDirectionSuccess] = useState('');
  const [editingDirectionId, setEditingDirectionId] = useState<string | null>(null);
  const [editDirectionName, setEditDirectionName] = useState('');
  const [editDirectionColorId, setEditDirectionColorId] = useState('');
  const [editDirectionError, setEditDirectionError] = useState('');
  const [confirmDeleteDirection, setConfirmDeleteDirection] = useState<DirectionRecord | null>(
    null,
  );

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [adminInfo, setAdminInfo] = useState<AdminInfo>({
    login: ADMIN_LOGIN,
    isDefaultPassword: false,
  });
  const [newUserLogin, setNewUserLogin] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<AssignableRole>('developer');
  const [newUserLastName, setNewUserLastName] = useState('');
  const [newUserFirstName, setNewUserFirstName] = useState('');
  const [newUserMiddleName, setNewUserMiddleName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserAvatar, setNewUserAvatar] = useState<string | null>(null);
  const [userNameErrors, setUserNameErrors] = useState<PersonNameErrors>({});
  const [userError, setUserError] = useState('');
  const [userSuccess, setUserSuccess] = useState('');
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserRecord | null>(null);
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);

  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditActor, setAuditActor] = useState('');
  const [auditPeriod, setAuditPeriod] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditMessage, setAuditMessage] = useState('');
  const [auditExportBusy, setAuditExportBusy] = useState<'csv' | 'json' | ''>('');
  const [expandedAuditIds, setExpandedAuditIds] = useState<Set<number>>(() => new Set());
  const AUDIT_PAGE_SIZE = 50;

  const [mailStatus, setMailStatus] = useState<MailDiagnostics | null>(null);
  const [mailLoading, setMailLoading] = useState(false);
  const [mailError, setMailError] = useState('');
  const [mailSuccess, setMailSuccess] = useState('');
  const [mailTestTo, setMailTestTo] = useState('');
  const [mailTestBusy, setMailTestBusy] = useState(false);
  const [mailRetryBusy, setMailRetryBusy] = useState(false);

  const loadUsers = async () => {
    try {
      const data = await fetchUsers();
      setUsers(data.users);
      setAdminInfo(data.admin);
    } catch (error) {
      setUserError(error instanceof Error ? error.message : 'Не удалось загрузить пользователей');
    }
  };

  const getAuditFilterParams = (): AuditFilterParams => {
    const hoursByPeriod: Record<string, number> = {
      '24h': 24,
      '7d': 24 * 7,
      '30d': 24 * 30,
      '90d': 24 * 90,
    };
    const hours = hoursByPeriod[auditPeriod];
    return {
      action: auditAction,
      query: auditQuery,
      actor: auditActor,
      ...(hours ? { from: new Date(Date.now() - hours * 60 * 60 * 1000).toISOString() } : {}),
    };
  };

  const loadAudit = async (offset = 0, append = false) => {
    setAuditLoading(true);
    setAuditError('');
    setAuditMessage('');
    try {
      const data = await fetchAuditLog({
        limit: AUDIT_PAGE_SIZE,
        offset,
        ...getAuditFilterParams(),
      });
      setAuditEntries((current) => (append ? [...current, ...data.entries] : data.entries));
      setAuditTotal(data.total);
    } catch (error) {
      setAuditError(error instanceof Error ? error.message : 'Не удалось загрузить журнал аудита');
    } finally {
      setAuditLoading(false);
    }
  };

  const handleAuditExport = async (format: 'csv' | 'json') => {
    if (auditExportBusy) return;
    setAuditError('');
    setAuditMessage('');
    setAuditExportBusy(format);
    try {
      const blob = await downloadAuditExport(format, getAuditFilterParams());
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `showcase-audit-${toLocalIsoDate()}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setAuditMessage(`Журнал аудита экспортирован в ${format.toUpperCase()}.`);
      void loadAudit(0, false);
    } catch (error) {
      setAuditError(
        error instanceof Error ? error.message : 'Не удалось экспортировать журнал аудита',
      );
    } finally {
      setAuditExportBusy('');
    }
  };

  const toggleAuditDetails = (id: number) => {
    setExpandedAuditIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const loadTrash = async () => {
    setTrashLoading(true);
    setTrashError('');
    try {
      setTrash(await fetchTrash());
    } catch (error) {
      setTrashError(error instanceof Error ? error.message : 'Не удалось загрузить корзину');
    } finally {
      setTrashLoading(false);
    }
  };

  const handleRestoreTrashItem = async (kind: 'project' | 'task', id: string) => {
    if (trashBusyId) return;
    setTrashBusyId(`${kind}:${id}`);
    setTrashError('');
    setTrashMessage('');
    try {
      if (kind === 'project') await restoreTrashProject(id);
      else await restoreTrashTask(id);
      await onTrashRestored();
      await loadTrash();
      void loadAudit(0, false);
      setTrashMessage(
        kind === 'project' ? 'Проект восстановлен из корзины.' : 'Задача восстановлена из корзины.',
      );
    } catch (error) {
      setTrashError(error instanceof Error ? error.message : 'Не удалось восстановить элемент');
    } finally {
      setTrashBusyId('');
    }
  };

  const loadMailStatus = async () => {
    setMailLoading(true);
    setMailError('');
    try {
      const status = await fetchMailStatus();
      setMailStatus(status);
      setMailTestTo((current) => current || status.alertRecipients[0] || '');
    } catch (error) {
      setMailError(error instanceof Error ? error.message : 'Не удалось загрузить статус почты');
    } finally {
      setMailLoading(false);
    }
  };

  const handleTestMail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mailTestBusy) return;
    setMailError('');
    setMailSuccess('');
    setMailTestBusy(true);
    try {
      const result = await sendTestMail(mailTestTo);
      setMailSuccess(`Тестовое письмо отправлено: ${result.recipients.join(', ')}.`);
      await loadMailStatus();
      void loadAudit(0, false);
    } catch (error) {
      setMailError(error instanceof Error ? error.message : 'Не удалось отправить письмо');
    } finally {
      setMailTestBusy(false);
    }
  };

  const handleRetryOutbox = async () => {
    if (mailRetryBusy) return;
    setMailError('');
    setMailSuccess('');
    setMailRetryBusy(true);
    try {
      const result = await retryMailOutbox();
      setMailStatus(result.mail);
      setMailSuccess(
        result.reset > 0
          ? `Очередь сброшена для повторной отправки (${result.reset}). Письма уйдут в течение ${result.mail.outboxIntervalSeconds} с.`
          : 'В очереди нет писем для повторной отправки.',
      );
      void loadAudit(0, false);
    } catch (error) {
      setMailError(error instanceof Error ? error.message : 'Не удалось перезапустить очередь');
    } finally {
      setMailRetryBusy(false);
    }
  };

  useEffect(() => {
    void loadUsers();
    void loadAudit(0, false);
    void loadMailStatus();
    void loadTrash();
  }, []);

  const todayAnchor = useMemo(() => getTodayAnchor(), []);
  const defaultPassword = adminInfo.isDefaultPassword;

  const tasksCount = projects.reduce((total, project) => total + countTasks(project.tasks), 0);
  const maxDepth = projects.reduce(
    (max, project) => Math.max(max, getMaxTaskDepth(project.tasks)),
    0,
  );
  const totalCalculatedSum = projects.reduce(
    (total, project) => total + getProjectCalculatedSum(project, todayAnchor),
    0,
  );

  const directionUsage = useMemo(() => {
    const usage = new Map<string, number>();
    for (const project of projects) {
      usage.set(project.categoryId, (usage.get(project.categoryId) ?? 0) + 1);
    }
    return usage;
  }, [projects]);

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    if (!currentPassword) {
      setPasswordError('Введите текущий пароль');
      document.getElementById('admin-current-password')?.focus();
      return;
    }

    if (!newPassword) {
      setPasswordError('Введите новый пароль');
      document.getElementById('admin-new-password')?.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError('Пароли не совпадают');
      document.getElementById('admin-confirm-password')?.focus();
      return;
    }

    const result = await changePassword(currentPassword, newPassword);
    if (!result.ok) {
      setPasswordError(result.error ?? 'Не удалось изменить пароль');
      return;
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordSuccess('Пароль изменён. При следующем входе используйте новый пароль.');
    onAdminPasswordChanged();
  };

  const handleExport = () => {
    const payload = {
      app: 'project-showcase',
      exportedAt: new Date().toISOString(),
      directions,
      projects,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `project-showcase-backup-${toLocalIsoDate()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setDataError('');
    setDataMessage('Проекты и направления сохранены в JSON.');
  };

  const handleDownloadBackup = async () => {
    if (dataBusy) return;
    setDataError('');
    setDataMessage('');
    setDataBusy(true);
    try {
      const blob = await downloadDatabaseBackup();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `project-showcase-backup-${toLocalIsoDate()}.sqlite`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setDataMessage('Резервная копия базы данных сохранена в загрузки.');
    } catch (error) {
      setDataError(
        error instanceof Error ? error.message : 'Не удалось скачать резервную копию базы',
      );
    } finally {
      setDataBusy(false);
    }
  };

  const handleRestoreConfirm = async () => {
    if (!restoreFile || dataBusy) return;
    setConfirmRestore(false);
    setDataError('');
    setDataMessage('');
    setDataBusy(true);
    try {
      const result = await onRestoreBackup(restoreFile);
      if (!result.ok) {
        setDataError(result.error ?? 'Не удалось восстановить базу');
        return;
      }
      setRestoreFile(null);
      setDataMessage('База данных восстановлена из резервной копии.');
      await loadUsers();
      await onAccountsChanged();
      await loadAudit(0, false);
    } finally {
      setDataBusy(false);
    }
  };

  const handleSqliteMaintenance = async () => {
    if (maintenanceBusy) return;
    setDataError('');
    setDataMessage('');
    setMaintenanceBusy(true);
    try {
      const { result } = await runSqliteMaintenance(true);
      const saved = Math.max(0, result.beforeBytes - result.afterBytes);
      setDataMessage(
        `Обслуживание SQLite выполнено: PRAGMA optimize — ${result.optimized ? 'да' : 'нет'}, VACUUM — ${result.vacuumed ? 'да' : 'нет'}${saved > 0 ? `, освобождено ${Math.round(saved / 1024)} КБ` : ''}.`,
      );
      void loadAudit(0, false);
    } catch (error) {
      setDataError(
        error instanceof Error ? error.message : 'Не удалось выполнить обслуживание SQLite',
      );
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const handleClearProjects = async () => {
    try {
      await onClearProjects();
      setConfirmClear(false);
      setDataError('');
      setDataMessage('Все проекты и задачи перемещены в корзину.');
      void loadTrash();
    } catch (error) {
      setConfirmClear(false);
      setDataError(error instanceof Error ? error.message : 'Не удалось очистить проекты.');
    }
  };

  const handleDirectionCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDirectionSuccess('');

    const trimmed = normalizeDirectionName(newDirectionName);
    if (!trimmed) {
      setDirectionError('Введите название направления');
      document.getElementById('admin-direction-name')?.focus();
      return;
    }
    if (isDirectionNameTaken(directions, trimmed)) {
      setDirectionError('Такое направление уже есть');
      document.getElementById('admin-direction-name')?.focus();
      return;
    }

    try {
      const created = await onAddDirection(trimmed, newDirectionColorId);
      setNewDirectionName('');
      setDirectionError('');
      setNewDirectionColorId(pickNextDirectionColorId([...directions, created]));
      setDirectionSuccess(`Направление «${trimmed}» добавлено.`);
    } catch (error) {
      setDirectionError(error instanceof Error ? error.message : 'Не удалось добавить направление');
    }
  };

  const startEditDirection = (direction: DirectionRecord) => {
    setEditingDirectionId(direction.id);
    setEditDirectionName(direction.name);
    setEditDirectionColorId(direction.colorId);
    setEditDirectionError('');
    setDirectionError('');
    setDirectionSuccess('');
    requestAnimationFrame(() => {
      document.getElementById(`direction-edit-${direction.id}`)?.focus();
    });
  };

  const cancelEditDirection = () => {
    setEditingDirectionId(null);
    setEditDirectionError('');
  };

  const handleDirectionEditSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingDirectionId) return;

    const trimmed = normalizeDirectionName(editDirectionName);
    if (!trimmed) {
      setEditDirectionError('Введите название направления');
      return;
    }
    if (isDirectionNameTaken(directions, trimmed, editingDirectionId)) {
      setEditDirectionError('Такое направление уже есть');
      return;
    }

    try {
      await onUpdateDirection(editingDirectionId, {
        name: trimmed,
        colorId: editDirectionColorId,
      });
      setEditingDirectionId(null);
      setEditDirectionError('');
      setDirectionSuccess(`Направление «${trimmed}» сохранено.`);
    } catch (error) {
      setEditDirectionError(
        error instanceof Error ? error.message : 'Не удалось сохранить направление',
      );
    }
  };

  const handleConfirmDeleteDirection = async () => {
    if (!confirmDeleteDirection) return;
    try {
      await onDeleteDirection(confirmDeleteDirection.id);
      setDirectionSuccess(`Направление «${confirmDeleteDirection.name}» удалено.`);
      if (editingDirectionId === confirmDeleteDirection.id) setEditingDirectionId(null);
      setConfirmDeleteDirection(null);
    } catch {
      setConfirmDeleteDirection(null);
    }
  };

  const handleUserNameChange = (field: 'lastName' | 'firstName' | 'middleName', value: string) => {
    if (field === 'lastName') setNewUserLastName(value);
    else if (field === 'firstName') setNewUserFirstName(value);
    else setNewUserMiddleName(value);
    if (userNameErrors[field]) {
      setUserNameErrors((current) => ({ ...current, [field]: undefined }));
    }
    if (userError) setUserError('');
    if (userSuccess) setUserSuccess('');
  };

  const handleUserCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setUserSuccess('');

    const normalizedEmail = normalizeEmail(newUserEmail);
    const emailError = validateEmail(normalizedEmail);
    if (emailError) {
      setUserError(emailError);
      document.getElementById('admin-user-email')?.focus();
      return;
    }

    const result = await createUser({
      login: newUserLogin,
      password: newUserPassword,
      role: newUserRole,
      lastName: newUserLastName,
      firstName: newUserFirstName,
      middleName: newUserMiddleName,
      email: normalizedEmail,
      avatar: newUserAvatar,
    });

    if (!result.ok || !result.user) {
      const message = result.error ?? 'Не удалось создать пользователя';
      setUserError(message);
      setUserNameErrors({
        lastName: /фамил/i.test(message) ? message : undefined,
        firstName: /введите имя/i.test(message) ? message : undefined,
      });
      const fieldId = /фамил/i.test(message)
        ? 'admin-user-last-name'
        : /введите имя/i.test(message)
          ? 'admin-user-first-name'
          : /email/i.test(message)
            ? 'admin-user-email'
            : /парол/i.test(message)
              ? 'admin-user-password'
              : /роль/i.test(message)
                ? 'admin-user-role'
                : 'admin-user-login';
      document.getElementById(fieldId)?.focus();
      return;
    }

    await loadUsers();
    await onAccountsChanged();
    void loadAudit(0, false);
    setNewUserLogin('');
    setNewUserPassword('');
    setNewUserLastName('');
    setNewUserFirstName('');
    setNewUserMiddleName('');
    setNewUserEmail('');
    setNewUserAvatar(null);
    setUserNameErrors({});
    setUserError('');
    setUserSuccess(
      `Пользователь «${result.user.login}» создан. Роль: ${ROLE_LABELS[result.user.role]}.`,
    );
  };

  const handleConfirmDeleteUser = async () => {
    if (!confirmDeleteUser) return;
    const removed = confirmDeleteUser;
    const result = await onDeleteUser(removed.id);
    if (!result.ok) {
      setUserError(result.error ?? 'Не удалось удалить пользователя');
      setConfirmDeleteUser(null);
      return;
    }
    await loadUsers();
    void loadAudit(0, false);
    setConfirmDeleteUser(null);
    setUserError('');
    setUserSuccess(`Пользователь «${removed.login}» удалён.`);
  };

  const handleUserSaved = async (info?: { passwordChanged?: boolean }) => {
    await loadUsers();
    await onAccountsChanged();
    void loadAudit(0, false);
    setEditingUser(null);
    setUserError('');
    setUserSuccess(
      info?.passwordChanged ? 'Пользователь обновлён, пароль сброшен.' : 'Пользователь обновлён.',
    );
  };

  return (
    <div className="app-shell admin-shell">
      <AppHeader
        currentAccount={currentAccount}
        onOpenProfile={onOpenProfile}
        adminMode
        onBrandClick={onBack}
        onLogout={onLogout}
        onBackToProjects={onBack}
        notifications={notifications}
        notificationsTotal={notificationsTotal}
        notificationsLoadingMore={notificationsLoadingMore}
        onMarkNotificationRead={onMarkNotificationRead}
        onMarkAllNotificationsRead={onMarkAllNotificationsRead}
        onDeleteNotification={onDeleteNotification}
        onClearReadNotifications={onClearReadNotifications}
        onLoadMoreNotifications={onLoadMoreNotifications}
        onOpenNotification={onOpenNotification}
      />

      <main className="workspace-main admin-main">
        <div className="admin-head">
          <span className="board-head__eyebrow">Управление системой</span>
          <h1 className="page-title">Админка</h1>
          <p className="page-subtitle">
            Учётная запись администратора, направления, сводка портфеля и управление данными.
          </p>
        </div>

        <div className="admin-grid">
          <section className="panel-card" aria-labelledby="admin-account-title">
            <div className="panel-card__head">
              <span className="panel-card__icon" aria-hidden="true">
                <ShieldIcon />
              </span>
              <div>
                <h2 id="admin-account-title">Учётная запись</h2>
                <p>Доступ администратора к витрине проектов.</p>
              </div>
            </div>

            <dl className="account-facts">
              <div>
                <dt>Логин</dt>
                <dd>{adminInfo.login}</dd>
              </div>
              <div>
                <dt>Пароль</dt>
                <dd>{defaultPassword ? 'admin (по умолчанию)' : 'изменён'}</dd>
              </div>
              <div>
                <dt>Роль</dt>
                <dd>Администратор</dd>
              </div>
            </dl>

            {defaultPassword ? (
              <p className="form-error-banner form-error-banner--compact" role="alert">
                <AlertIcon />
                <span>Используется пароль по умолчанию. Смените его в блоке «Смена пароля».</span>
              </p>
            ) : null}

            <p className="panel-note">
              Авторизация и пароли проверяются на сервере; пароли хранятся в виде scrypt-хешей.
            </p>
          </section>

          <section className="panel-card" aria-labelledby="admin-security-title">
            <div className="panel-card__head">
              <span className="panel-card__icon panel-card__icon--orange" aria-hidden="true">
                <KeyIcon />
              </span>
              <div>
                <h2 id="admin-security-title">Смена пароля</h2>
                <p>Новый пароль понадобится при следующем входе в систему.</p>
              </div>
            </div>

            <form
              className="entity-form entity-form--compact"
              onSubmit={handlePasswordSubmit}
              noValidate
            >
              <div className="form-field">
                <label className="form-label" htmlFor="admin-current-password">
                  Текущий пароль
                </label>
                <input
                  id="admin-current-password"
                  name="admin-current-password"
                  type="password"
                  className="form-input"
                  placeholder="Введите текущий пароль"
                  value={currentPassword}
                  autoComplete="current-password"
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    setPasswordError('');
                    setPasswordSuccess('');
                  }}
                />
              </div>

              <div className="form-row">
                <div className="form-field">
                  <label className="form-label" htmlFor="admin-new-password">
                    Новый пароль
                  </label>
                  <input
                    id="admin-new-password"
                    name="admin-new-password"
                    type="password"
                    className="form-input"
                    placeholder="Минимум 8 символов"
                    value={newPassword}
                    autoComplete="new-password"
                    onChange={(event) => {
                      setNewPassword(event.target.value);
                      setPasswordError('');
                      setPasswordSuccess('');
                    }}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label" htmlFor="admin-confirm-password">
                    Повторите новый пароль
                  </label>
                  <input
                    id="admin-confirm-password"
                    name="admin-confirm-password"
                    type="password"
                    className="form-input"
                    placeholder="Ещё раз"
                    value={confirmPassword}
                    autoComplete="new-password"
                    onChange={(event) => {
                      setConfirmPassword(event.target.value);
                      setPasswordError('');
                      setPasswordSuccess('');
                    }}
                  />
                </div>
              </div>

              {passwordError ? (
                <p className="form-error-banner" role="alert">
                  <AlertIcon />
                  <span>{passwordError}</span>
                </p>
              ) : null}

              {passwordSuccess ? (
                <p className="form-success-banner" role="status">
                  <ShieldIcon />
                  <span>{passwordSuccess}</span>
                </p>
              ) : null}

              <div className="panel-card__actions">
                <button type="submit" className="btn btn--primary">
                  Изменить пароль
                </button>
              </div>
            </form>
          </section>

          <section className="panel-card" aria-labelledby="admin-portfolio-title">
            <div className="panel-card__head">
              <span className="panel-card__icon" aria-hidden="true">
                <FolderIcon />
              </span>
              <div>
                <h2 id="admin-portfolio-title">Портфель проектов</h2>
                <p>Сводка по проектам, задачам и вложениям.</p>
              </div>
            </div>

            <div className="admin-stats__grid">
              <div className="admin-stat">
                <span>Проектов</span>
                <strong>{projects.length}</strong>
              </div>
              <div className="admin-stat">
                <span>Задач и подзадач</span>
                <strong>{tasksCount}</strong>
              </div>
              <div className="admin-stat">
                <span>Макс. вложенность</span>
                <strong>{maxDepth}</strong>
              </div>
              <div className="admin-stat admin-stat--sum">
                <span>Расчётная сумма</span>
                <strong>
                  <span aria-hidden="true">∑</span> {formatInteger(totalCalculatedSum)}
                </strong>
              </div>
            </div>
          </section>

          <section className="panel-card" aria-labelledby="admin-data-title">
            <div className="panel-card__head">
              <span className="panel-card__icon panel-card__icon--orange" aria-hidden="true">
                <DownloadIcon />
              </span>
              <div>
                <h2 id="admin-data-title">Данные и резервные копии</h2>
                <p>Полная резервная копия базы SQLite, экспорт проектов и восстановление.</p>
              </div>
            </div>

            <div className="admin-data__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleDownloadBackup()}
                disabled={dataBusy}
              >
                <DownloadIcon />
                <span>{dataBusy ? 'Подготовка копии…' : 'Скачать резервную копию базы'}</span>
              </button>
              <button type="button" className="btn btn--ghost" onClick={handleExport}>
                <DownloadIcon />
                <span>Скачать проекты (JSON)</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => void handleSqliteMaintenance()}
                disabled={maintenanceBusy || dataBusy}
              >
                <ShieldIcon />
                <span>{maintenanceBusy ? 'Обслуживание…' : 'Обслуживание SQLite (VACUUM)'}</span>
              </button>
              <button
                type="button"
                className="btn btn--danger-ghost"
                onClick={() => setConfirmClear(true)}
                disabled={projects.length === 0}
              >
                <TrashIcon />
                <span>Очистить все проекты</span>
              </button>
            </div>

            <div className="admin-restore">
              <label className="btn btn--ghost admin-restore__pick">
                <input
                  id="admin-restore-file"
                  className="admin-restore__input"
                  type="file"
                  accept=".sqlite,.db,application/vnd.sqlite3,application/octet-stream"
                  disabled={dataBusy}
                  onChange={(event) => {
                    setRestoreFile(event.target.files?.[0] ?? null);
                    setDataError('');
                    setDataMessage('');
                  }}
                />
                <span>
                  {restoreFile ? `Файл: ${restoreFile.name}` : 'Выбрать файл копии (.sqlite)'}
                </span>
              </label>
              <button
                type="button"
                className="btn btn--danger-ghost"
                onClick={() => setConfirmRestore(true)}
                disabled={!restoreFile || dataBusy}
              >
                <ShieldIcon />
                <span>Восстановить из копии</span>
              </button>
            </div>

            {dataError ? (
              <p className="form-error-banner form-error-banner--compact" role="alert">
                <AlertIcon />
                <span>{dataError}</span>
              </p>
            ) : null}

            {dataMessage ? (
              <p className="form-success-banner form-success-banner--compact" role="status">
                <ShieldIcon />
                <span>{dataMessage}</span>
              </p>
            ) : null}

            <p className="panel-note">
              Полная копия базы SQLite включает пользователей, хеши паролей, проекты, задачи и
              направления. Восстановление заменяет всю базу; сессии остальных пользователей
              завершаются. JSON-экспорт содержит только проекты и направления.
            </p>
          </section>

          <section className="panel-card panel-card--wide" aria-labelledby="admin-mail-title">
            <div className="panel-card__head">
              <span className="panel-card__icon panel-card__icon--orange" aria-hidden="true">
                <MailIcon />
              </span>
              <div>
                <h2 id="admin-mail-title">Диагностика почты</h2>
                <p>
                  SMTP для писем-уведомлений и алертов, очередь отправки, тестовое письмо и ошибки
                  доставки.
                </p>
              </div>
            </div>

            {mailError ? (
              <p className="form-error-banner form-error-banner--compact" role="alert">
                <AlertIcon />
                <span>{mailError}</span>
              </p>
            ) : null}

            {mailSuccess ? (
              <p className="form-success-banner form-success-banner--compact" role="status">
                <ShieldIcon />
                <span>{mailSuccess}</span>
              </p>
            ) : null}

            {mailStatus ? (
              <>
                <dl className="account-facts mail-facts">
                  <div>
                    <dt>SMTP</dt>
                    <dd>
                      {mailStatus.configured
                        ? `Настроен: ${mailStatus.host}:${mailStatus.port} (${mailStatus.secure ? 'TLS' : 'STARTTLS'})`
                        : 'Не настроен'}
                    </dd>
                  </div>
                  <div>
                    <dt>Отправитель</dt>
                    <dd>{mailStatus.from || '—'}</dd>
                  </div>
                  <div>
                    <dt>Пользователь SMTP</dt>
                    <dd>{mailStatus.user || 'без авторизации'}</dd>
                  </div>
                  <div>
                    <dt>Алерты по почте</dt>
                    <dd>
                      {mailStatus.alertRecipients.length > 0
                        ? mailStatus.alertRecipients.join(', ')
                        : 'ALERT_EMAIL_TO не задан'}
                    </dd>
                  </div>
                  <div>
                    <dt>Очередь писем</dt>
                    <dd>
                      ожидают: {mailStatus.outbox.pending} · ошибок: {mailStatus.outbox.failed} ·
                      отправлено: {mailStatus.outbox.sent} · в дайджесте:{' '}
                      {mailStatus.outbox.digestQueued}
                    </dd>
                  </div>
                  <div>
                    <dt>Проверка TLS</dt>
                    <dd>
                      {mailStatus.rejectUnauthorized
                        ? 'сертификат проверяется'
                        : 'проверка отключена'}
                      {mailStatus.requireTls ? ' · TLS обязателен' : ' · TLS не обязателен'}
                    </dd>
                  </div>
                </dl>

                <div className="admin-data__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => void loadMailStatus()}
                    disabled={mailLoading}
                  >
                    {mailLoading ? 'Обновление…' : 'Обновить статус'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => void handleRetryOutbox()}
                    disabled={
                      mailRetryBusy ||
                      (mailStatus.outbox.pending === 0 && mailStatus.outbox.failed === 0)
                    }
                  >
                    {mailRetryBusy ? 'Перезапуск…' : 'Повторить очередь'}
                  </button>
                </div>

                <form className="mail-test-form" onSubmit={handleTestMail} noValidate>
                  <div className="form-field">
                    <label className="form-label" htmlFor="admin-mail-test-to">
                      Тестовое письмо — кому
                    </label>
                    <input
                      id="admin-mail-test-to"
                      name="admin-mail-test-to"
                      type="text"
                      className="form-input"
                      placeholder="name@example.com (можно несколько через запятую)"
                      value={mailTestTo}
                      onChange={(event) => {
                        setMailTestTo(event.target.value);
                        if (mailError) setMailError('');
                        if (mailSuccess) setMailSuccess('');
                      }}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn--primary btn--sm"
                    disabled={mailTestBusy || !mailStatus.configured}
                  >
                    {mailTestBusy ? 'Отправка…' : 'Отправить тестовое письмо'}
                  </button>
                </form>

                {!mailStatus.configured ? (
                  <p className="panel-note panel-note--tight">
                    Укажите SMTP_HOST, SMTP_PORT, SMTP_FROM (и при необходимости
                    SMTP_USER/SMTP_PASS) в .env и перезапустите приложение — после этого станут
                    доступны тестовая отправка и письма-уведомления.
                  </p>
                ) : null}

                <h3 className="mail-outbox__title">Последние письма и ошибки</h3>
                {mailStatus.outbox.items.length === 0 ? (
                  <p className="directions-empty">Очередь писем пуста.</p>
                ) : (
                  <ul className="mail-outbox-list">
                    {mailStatus.outbox.items.map((item) => (
                      <li key={item.id} className={`mail-outbox-row is-${item.status}`}>
                        <span className="mail-outbox-row__head">
                          <span className="mail-outbox-row__status">
                            {item.status === 'sent'
                              ? 'Отправлено'
                              : item.status === 'failed'
                                ? 'Ошибка'
                                : 'В очереди'}
                          </span>
                          <span className="mail-outbox-row__to">{item.to}</span>
                          <span className="mail-outbox-row__time">
                            {new Date(item.createdAt).toLocaleString('ru-RU', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {` · попыток: ${item.attempts}`}
                          </span>
                        </span>
                        <span className="mail-outbox-row__subject">{item.subject}</span>
                        {item.status === 'pending' && item.nextAttemptAt ? (
                          <span className="mail-outbox-row__meta">
                            Следующая попытка:{' '}
                            {new Date(item.nextAttemptAt).toLocaleString('ru-RU', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        ) : null}
                        {item.lastError ? (
                          <span className="mail-outbox-row__error">{item.lastError}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="panel-note">
                {mailLoading ? 'Загрузка статуса почты…' : 'Статус почты недоступен.'}
              </p>
            )}
          </section>

          <section className="panel-card panel-card--wide" aria-labelledby="admin-users-title">
            <div className="panel-card__head">
              <span className="panel-card__icon" aria-hidden="true">
                <UserIcon />
              </span>
              <div>
                <h2 id="admin-users-title">Пользователи</h2>
                <p>
                  Создание учётных записей сотрудников. Доступные роли: разработчик, инженер,
                  сменный.
                </p>
              </div>
            </div>

            <details className="role-matrix">
              <summary>Права ролей</summary>
              <div className="role-matrix__scroll">
                <table className="role-matrix__table">
                  <thead>
                    <tr>
                      <th>Действие</th>
                      {ROLE_MATRIX.roles.map((role) => (
                        <th key={role.id}>{role.shortLabel}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ROLE_MATRIX.matrix.map((row) => (
                      <tr key={row.label}>
                        <td>{row.label}</td>
                        {ROLE_MATRIX.roles.map((role) => (
                          <td key={role.id}>{row.values[role.id] ?? '—'}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="panel-note panel-note--tight">
                Email пользователя используется только для дублирования уведомлений письмом (если на
                сервере настроен SMTP).
              </p>
            </details>

            <div className="users-admin">
              <div className="users-admin__list-wrap">
                <ul className="users-list">
                  <li className="user-row">
                    <UserAvatar account={currentAccount} size="md" />
                    <span className="user-row__info">
                      <span className="user-row__login">
                        {getAccountDisplayName(currentAccount)}
                      </span>
                      <span className="user-row__meta">
                        @{currentAccount.login} · Учётная запись администратора · полный доступ
                      </span>
                    </span>
                    <span className="role-badge role-badge--admin">Администратор</span>
                  </li>

                  {users.map((user) => {
                    const displayName = getAccountDisplayName(user);
                    return (
                      <li key={user.id} className="user-row">
                        <UserAvatar account={user} size="md" />
                        <span className="user-row__info">
                          <span className="user-row__login">{displayName}</span>
                          <span className="user-row__meta">
                            {displayName !== user.login ? `@${user.login} · ` : ''}
                            {user.email ? `${user.email} · ` : ''}
                            создан {formatDate(user.createdAt.slice(0, 10))}
                          </span>
                        </span>
                        <span className={`role-badge role-badge--${user.role}`}>
                          {ROLE_LABELS[user.role]}
                        </span>
                        <button
                          type="button"
                          className="icon-action"
                          aria-label={`Изменить пользователя «${user.login}»`}
                          title="Изменить пользователя"
                          onClick={() => {
                            setUserError('');
                            setUserSuccess('');
                            setEditingUser(user);
                          }}
                        >
                          <PencilIcon />
                        </button>
                        <button
                          type="button"
                          className="icon-action icon-action--danger"
                          aria-label={`Удалить пользователя «${user.login}»`}
                          title="Удалить пользователя"
                          onClick={() => setConfirmDeleteUser(user)}
                        >
                          <TrashIcon />
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {users.length === 0 ? (
                  <p className="directions-empty users-empty">
                    Других пользователей пока нет. Создайте первую учётную запись в форме справа.
                  </p>
                ) : null}
              </div>

              <form className="user-create" onSubmit={handleUserCreate} noValidate>
                <AvatarEditor
                  value={newUserAvatar}
                  onChange={(nextAvatar) => {
                    setNewUserAvatar(nextAvatar);
                    if (userError) setUserError('');
                    if (userSuccess) setUserSuccess('');
                  }}
                  login={newUserLogin}
                  role={newUserRole}
                  lastName={newUserLastName}
                  firstName={newUserFirstName}
                  inputId="admin-user-avatar"
                />

                <PersonNameFields
                  idPrefix="admin-user"
                  values={{
                    lastName: newUserLastName,
                    firstName: newUserFirstName,
                    middleName: newUserMiddleName,
                  }}
                  errors={userNameErrors}
                  onChange={handleUserNameChange}
                />

                <div className="form-field">
                  <label className="form-label" htmlFor="admin-user-email">
                    Email <span className="form-optional">для уведомлений, необязательно</span>
                  </label>
                  <input
                    id="admin-user-email"
                    name="admin-user-email"
                    type="email"
                    className={`form-input${userError && /email/i.test(userError) ? ' is-invalid' : ''}`}
                    placeholder="name@example.com"
                    value={newUserEmail}
                    maxLength={120}
                    autoComplete="off"
                    onChange={(event) => {
                      setNewUserEmail(event.target.value);
                      if (userError) setUserError('');
                      if (userSuccess) setUserSuccess('');
                    }}
                  />
                </div>

                <div className="form-row">
                  <div className="form-field">
                    <label className="form-label" htmlFor="admin-user-login">
                      Логин
                    </label>
                    <input
                      id="admin-user-login"
                      name="admin-user-login"
                      type="text"
                      className={`form-input${userError && /логин/i.test(userError) ? ' is-invalid' : ''}`}
                      placeholder="Например, ivan"
                      value={newUserLogin}
                      maxLength={32}
                      autoComplete="off"
                      onChange={(event) => {
                        setNewUserLogin(event.target.value);
                        if (userError) setUserError('');
                        if (userSuccess) setUserSuccess('');
                      }}
                      aria-invalid={Boolean(userError && /логин/i.test(userError))}
                    />
                  </div>

                  <div className="form-field">
                    <label className="form-label" htmlFor="admin-user-password">
                      Пароль
                    </label>
                    <input
                      id="admin-user-password"
                      name="admin-user-password"
                      type="password"
                      className={`form-input${userError && /парол/i.test(userError) ? ' is-invalid' : ''}`}
                      placeholder="Минимум 8 символов"
                      value={newUserPassword}
                      maxLength={100}
                      autoComplete="new-password"
                      onChange={(event) => {
                        setNewUserPassword(event.target.value);
                        if (userError) setUserError('');
                        if (userSuccess) setUserSuccess('');
                      }}
                      aria-invalid={Boolean(userError && /парол/i.test(userError))}
                    />
                  </div>
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="admin-user-role">
                    Роль
                  </label>
                  <select
                    id="admin-user-role"
                    name="admin-user-role"
                    className="form-input form-select"
                    value={newUserRole}
                    onChange={(event) => {
                      setNewUserRole(event.target.value as AssignableRole);
                      if (userError) setUserError('');
                      if (userSuccess) setUserSuccess('');
                    }}
                  >
                    {ASSIGNABLE_ROLES.map((roleOption) => (
                      <option key={roleOption} value={roleOption}>
                        {ROLE_LABELS[roleOption]}
                      </option>
                    ))}
                  </select>
                </div>

                {userError ? (
                  <p className="form-error-banner" role="alert">
                    <AlertIcon />
                    <span>{userError}</span>
                  </p>
                ) : null}

                {userSuccess ? (
                  <p className="form-success-banner" role="status">
                    <ShieldIcon />
                    <span>{userSuccess}</span>
                  </p>
                ) : null}

                <button type="submit" className="btn btn--primary">
                  <PlusIcon />
                  <span>Создать пользователя</span>
                </button>

                <p className="panel-note panel-note--tight">
                  Созданные пользователи входят в систему под своим логином и паролем, могут сами
                  сменить ФИО, email и аватар в профиле. Раздел «Админка» доступен только
                  администратору.
                </p>
              </form>

              {editingUser ? (
                <UserEditModal
                  user={editingUser}
                  onSaved={handleUserSaved}
                  onClose={() => setEditingUser(null)}
                />
              ) : null}
            </div>
          </section>

          <section className="panel-card panel-card--wide" aria-labelledby="admin-audit-title">
            <div className="panel-card__head">
              <span className="panel-card__icon panel-card__icon--orange" aria-hidden="true">
                <HistoryIcon />
              </span>
              <div>
                <h2 id="admin-audit-title">Журнал аудита</h2>
                <p>
                  Входы, изменения пользователей, проектов, задач, направлений и резервных копий.
                </p>
              </div>
            </div>

            <form
              className="audit-filters"
              onSubmit={(event) => {
                event.preventDefault();
                void loadAudit(0, false);
              }}
            >
              <div className="form-field">
                <label className="form-label" htmlFor="audit-search">
                  Поиск
                </label>
                <input
                  id="audit-search"
                  name="audit-search"
                  type="search"
                  className="form-input"
                  placeholder="Пользователь, проект, задача..."
                  value={auditQuery}
                  maxLength={120}
                  onChange={(event) => setAuditQuery(event.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="audit-action">
                  Действие
                </label>
                <select
                  id="audit-action"
                  name="audit-action"
                  className="form-input form-select"
                  value={auditAction}
                  onChange={(event) => setAuditAction(event.target.value)}
                >
                  <option value="">Все действия</option>
                  {Object.entries(AUDIT_ACTION_LABELS).map(([action, label]) => (
                    <option key={action} value={action}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="audit-actor">
                  Автор
                </label>
                <input
                  id="audit-actor"
                  name="audit-actor"
                  type="text"
                  className="form-input"
                  placeholder="Логин или ФИО"
                  value={auditActor}
                  maxLength={120}
                  onChange={(event) => setAuditActor(event.target.value)}
                />
              </div>
              <div className="form-field form-field--audit-period">
                <label className="form-label" htmlFor="audit-period">
                  Период
                </label>
                <select
                  id="audit-period"
                  name="audit-period"
                  className="form-input form-select"
                  value={auditPeriod}
                  onChange={(event) => setAuditPeriod(event.target.value)}
                >
                  <option value="">За всё время</option>
                  <option value="24h">За 24 часа</option>
                  <option value="7d">За 7 дней</option>
                  <option value="30d">За 30 дней</option>
                  <option value="90d">За 90 дней</option>
                </select>
              </div>
              <button type="submit" className="btn btn--primary btn--sm" disabled={auditLoading}>
                {auditLoading ? 'Загрузка…' : 'Применить'}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void handleAuditExport('csv')}
                disabled={Boolean(auditExportBusy)}
              >
                <DownloadIcon />
                <span>{auditExportBusy === 'csv' ? 'Экспорт…' : 'Экспорт CSV'}</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void handleAuditExport('json')}
                disabled={Boolean(auditExportBusy)}
              >
                <DownloadIcon />
                <span>{auditExportBusy === 'json' ? 'Экспорт…' : 'Экспорт JSON'}</span>
              </button>
            </form>

            {auditError ? (
              <p className="form-error-banner form-error-banner--compact" role="alert">
                <AlertIcon />
                <span>{auditError}</span>
              </p>
            ) : null}

            {auditMessage ? (
              <p className="form-success-banner form-success-banner--compact" role="status">
                <ShieldIcon />
                <span>{auditMessage}</span>
              </p>
            ) : null}

            <p className="audit-summary">
              Показано {auditEntries.length} из {auditTotal} записей
            </p>

            {auditEntries.length === 0 ? (
              <p className="directions-empty">Записей аудита пока нет.</p>
            ) : (
              <ul className="audit-list">
                {auditEntries.map((entry) => (
                  <li key={entry.id} className="audit-row">
                    <span className="audit-row__time">
                      {new Date(entry.createdAt).toLocaleString('ru-RU', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <span className="audit-row__main">
                      <span className="audit-row__head">
                        <span className="audit-row__action">
                          {AUDIT_ACTION_LABELS[entry.action] ?? entry.action}
                        </span>
                        <span className="audit-row__actor">
                          {entry.actorName || entry.actorLogin || 'Система'}
                          {entry.actorLogin && entry.actorName !== entry.actorLogin
                            ? ` (@${entry.actorLogin})`
                            : ''}
                        </span>
                      </span>
                      <span className="audit-row__summary">{entry.summary}</span>
                      {entry.entityName || entry.ip ? (
                        <span className="audit-row__meta">
                          {entry.entityName ? `Объект: ${entry.entityName}` : ''}
                          {entry.entityName && entry.ip ? ' · ' : ''}
                          {entry.ip ? `IP: ${entry.ip}` : ''}
                        </span>
                      ) : null}
                      {entry.details && Object.keys(entry.details).length > 0 ? (
                        <>
                          <button
                            type="button"
                            className="audit-row__details-toggle"
                            onClick={() => toggleAuditDetails(entry.id)}
                            aria-expanded={expandedAuditIds.has(entry.id)}
                          >
                            {expandedAuditIds.has(entry.id) ? 'Скрыть детали' : 'Показать детали'}
                          </button>
                          {expandedAuditIds.has(entry.id) ? (
                            <pre className="audit-row__details">
                              {JSON.stringify(entry.details, null, 2)}
                            </pre>
                          ) : null}
                        </>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {auditEntries.length < auditTotal ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void loadAudit(auditEntries.length, true)}
                disabled={auditLoading}
              >
                {auditLoading ? 'Загрузка…' : 'Показать ещё'}
              </button>
            ) : null}
          </section>

          <section className="panel-card panel-card--wide" aria-labelledby="admin-trash-title">
            <div className="panel-card__head">
              <span className="panel-card__icon panel-card__icon--orange" aria-hidden="true">
                <TrashIcon />
              </span>
              <div>
                <h2 id="admin-trash-title">Корзина</h2>
                <p>
                  Удалённые проекты и задачи можно восстановить в течение{' '}
                  {trash?.retentionDays ?? 30} дней.
                </p>
              </div>
            </div>

            {trashError ? (
              <p className="form-error-banner form-error-banner--compact" role="alert">
                <AlertIcon />
                <span>{trashError}</span>
              </p>
            ) : null}
            {trashMessage ? (
              <p className="form-success-banner form-success-banner--compact" role="status">
                <ShieldIcon />
                <span>{trashMessage}</span>
              </p>
            ) : null}

            {trashLoading && !trash ? (
              <p className="panel-note">Загрузка корзины…</p>
            ) : !trash || (trash.projects.length === 0 && trash.tasks.length === 0) ? (
              <p className="directions-empty">Корзина пуста.</p>
            ) : (
              <div className="trash-lists">
                {trash.projects.length > 0 ? (
                  <div className="trash-group">
                    <h3 className="trash-group__title">
                      Проекты <span>{trash.projects.length}</span>
                    </h3>
                    <ul className="trash-list">
                      {trash.projects.map((item) => (
                        <li key={item.id} className="trash-item">
                          <span className="trash-item__info">
                            <span className="trash-item__name">{item.name}</span>
                            <span className="trash-item__meta">
                              Удалён{' '}
                              {item.deletedAt
                                ? new Date(item.deletedAt).toLocaleString('ru-RU', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : '—'}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm trash-restore-button"
                            onClick={() => void handleRestoreTrashItem('project', item.id)}
                            disabled={Boolean(trashBusyId)}
                            aria-label={`Восстановить проект «${item.name}»`}
                          >
                            {trashBusyId === `project:${item.id}`
                              ? 'Восстановление…'
                              : 'Восстановить'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {trash.tasks.length > 0 ? (
                  <div className="trash-group">
                    <h3 className="trash-group__title">
                      Задачи <span>{trash.tasks.length}</span>
                    </h3>
                    <ul className="trash-list">
                      {trash.tasks.map((item) => (
                        <li key={item.id} className="trash-item">
                          <span className="trash-item__info">
                            <span className="trash-item__name">{item.title}</span>
                            <span className="trash-item__meta">
                              Проект «{item.projectName}» · удалена{' '}
                              {item.deletedAt
                                ? new Date(item.deletedAt).toLocaleString('ru-RU', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : '—'}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm trash-restore-button"
                            onClick={() => void handleRestoreTrashItem('task', item.id)}
                            disabled={Boolean(trashBusyId)}
                            aria-label={`Восстановить задачу «${item.title}»`}
                          >
                            {trashBusyId === `task:${item.id}` ? 'Восстановление…' : 'Восстановить'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </section>

          <section className="panel-card panel-card--wide" aria-labelledby="admin-directions-title">
            <div className="panel-card__head">
              <span className="panel-card__icon" aria-hidden="true">
                <TagIcon />
              </span>
              <div>
                <h2 id="admin-directions-title">Направления</h2>
                <p>Собственные направления проектов: название и цвет будущего блока на витрине.</p>
              </div>
            </div>

            <div className="directions-admin">
              <div className="directions-admin__list-wrap">
                {directions.length === 0 ? (
                  <p className="directions-empty">
                    Направлений пока нет. Добавьте первое — оно сразу появится в форме проекта.
                  </p>
                ) : (
                  <ul className="directions-admin__list">
                    {directions.map((direction) => {
                      const usage = directionUsage.get(direction.id) ?? 0;
                      const editing = editingDirectionId === direction.id;

                      return (
                        <li
                          key={direction.id}
                          className={`direction-row${editing ? ' direction-row--editing' : ''}`}
                        >
                          {editing ? (
                            <form
                              className="direction-edit"
                              onSubmit={handleDirectionEditSubmit}
                              noValidate
                            >
                              <div className="direction-edit__top">
                                <span
                                  className="direction-dot"
                                  aria-hidden="true"
                                  style={
                                    {
                                      '--direction-color': getDirectionAccent(editDirectionColorId),
                                    } as CSSProperties
                                  }
                                />
                                <input
                                  id={`direction-edit-${direction.id}`}
                                  name={`direction-edit-${direction.id}`}
                                  type="text"
                                  className={`form-input${editDirectionError ? ' is-invalid' : ''}`}
                                  value={editDirectionName}
                                  maxLength={MAX_DIRECTION_NAME_LENGTH}
                                  onChange={(event) => {
                                    setEditDirectionName(event.target.value);
                                    if (editDirectionError) setEditDirectionError('');
                                  }}
                                  aria-label={`Название направления «${direction.name}»`}
                                  aria-invalid={Boolean(editDirectionError)}
                                />
                              </div>
                              <DirectionColorPicker
                                value={editDirectionColorId}
                                onChange={setEditDirectionColorId}
                                label={`Цвет направления «${direction.name}»`}
                              />
                              {editDirectionError ? (
                                <p className="form-error" role="alert">
                                  <AlertIcon />
                                  <span>{editDirectionError}</span>
                                </p>
                              ) : null}
                              <div className="direction-edit__actions">
                                <button type="submit" className="btn btn--primary btn--sm">
                                  Сохранить
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  onClick={cancelEditDirection}
                                >
                                  Отмена
                                </button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <span
                                className="direction-dot"
                                aria-hidden="true"
                                style={
                                  {
                                    '--direction-color': getDirectionAccent(direction.colorId),
                                  } as CSSProperties
                                }
                              />
                              <span className="direction-row__info">
                                <span className="direction-row__name">{direction.name}</span>
                                <span className="direction-row__usage">
                                  {usage === 0
                                    ? 'не используется'
                                    : `${usage} ${pluralizeProjects(usage)}`}
                                </span>
                              </span>
                              <span className="direction-row__actions">
                                <button
                                  type="button"
                                  className="icon-action"
                                  aria-label={`Изменить направление «${direction.name}»`}
                                  title="Изменить"
                                  onClick={() => startEditDirection(direction)}
                                >
                                  <PencilIcon />
                                </button>
                                <button
                                  type="button"
                                  className="icon-action icon-action--danger"
                                  aria-label={`Удалить направление «${direction.name}»`}
                                  title={
                                    usage > 0
                                      ? 'Сначала перенесите проекты в другое направление'
                                      : 'Удалить'
                                  }
                                  disabled={usage > 0}
                                  onClick={() => setConfirmDeleteDirection(direction)}
                                >
                                  <TrashIcon />
                                </button>
                              </span>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <form className="direction-create" onSubmit={handleDirectionCreate} noValidate>
                <label className="form-label" htmlFor="admin-direction-name">
                  Новое направление
                </label>
                <div className="direction-create__row">
                  <input
                    id="admin-direction-name"
                    name="admin-direction-name"
                    type="text"
                    className={`form-input${directionError ? ' is-invalid' : ''}`}
                    placeholder="Например, Маркетинг"
                    value={newDirectionName}
                    maxLength={MAX_DIRECTION_NAME_LENGTH}
                    onChange={(event) => {
                      setNewDirectionName(event.target.value);
                      if (directionError) setDirectionError('');
                      if (directionSuccess) setDirectionSuccess('');
                    }}
                    aria-invalid={Boolean(directionError)}
                    aria-describedby={directionError ? 'admin-direction-error' : undefined}
                  />
                  <button type="submit" className="btn btn--primary">
                    <PlusIcon />
                    <span>Добавить</span>
                  </button>
                </div>

                <div className="direction-create__palette">
                  <span className="form-hint">Цвет блока на витрине</span>
                  <DirectionColorPicker
                    value={newDirectionColorId}
                    onChange={setNewDirectionColorId}
                    label="Цвет нового направления"
                  />
                </div>

                {directionError ? (
                  <p className="form-error" id="admin-direction-error" role="alert">
                    <AlertIcon />
                    <span>{directionError}</span>
                  </p>
                ) : null}

                {directionSuccess ? (
                  <p className="form-success-banner form-success-banner--compact" role="status">
                    <ShieldIcon />
                    <span>{directionSuccess}</span>
                  </p>
                ) : null}

                <p className="panel-note panel-note--tight">
                  Направление с проектами удалить нельзя — сначала перенесите проекты в другое
                  направление. Список направлений также доступен в форме проекта.
                </p>
              </form>
            </div>
          </section>
        </div>
      </main>

      {confirmRestore && restoreFile ? (
        <ConfirmDialog
          title="Восстановить базу из копии?"
          message={
            <>
              Вся текущая база (проекты, задачи, направления, пользователи и пароли) будет заменена
              содержимым файла «<strong>{restoreFile.name}</strong>». Сессии остальных пользователей
              будут завершены. Это действие нельзя отменить.
            </>
          }
          confirmLabel="Восстановить базу"
          onConfirm={handleRestoreConfirm}
          onCancel={() => setConfirmRestore(false)}
        />
      ) : null}

      {confirmClear ? (
        <ConfirmDialog
          title="Переместить все проекты в корзину?"
          message={
            <>
              Все проекты ({projects.length}) и их задачи будут перемещены в корзину. Восстановить
              их можно в разделе «Корзина» в течение {trash?.retentionDays ?? 30} дней.
            </>
          }
          confirmLabel="Переместить в корзину"
          onConfirm={handleClearProjects}
          onCancel={() => setConfirmClear(false)}
        />
      ) : null}

      {confirmDeleteUser ? (
        <ConfirmDialog
          title="Удалить пользователя?"
          message={
            <>
              Пользователь «<strong>{confirmDeleteUser.login}</strong>» (
              {ROLE_LABELS[confirmDeleteUser.role]}) больше не сможет войти в систему. Он также
              будет исключён из команд проектов и снят с назначенных задач. Это действие нельзя
              отменить.
            </>
          }
          confirmLabel="Удалить пользователя"
          onConfirm={handleConfirmDeleteUser}
          onCancel={() => setConfirmDeleteUser(null)}
        />
      ) : null}

      {confirmDeleteDirection ? (
        <ConfirmDialog
          title="Удалить направление?"
          message={
            <>
              Направление «<strong>{confirmDeleteDirection.name}</strong>» будет удалено. Проектов в
              нём нет, поэтому витрина не изменится.
            </>
          }
          confirmLabel="Удалить направление"
          onConfirm={handleConfirmDeleteDirection}
          onCancel={() => setConfirmDeleteDirection(null)}
        />
      ) : null}
    </div>
  );
}
