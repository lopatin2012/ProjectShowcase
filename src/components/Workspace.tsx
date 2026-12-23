import {
  type Dispatch,
  lazy,
  type SetStateAction,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatInteger, getTodayAnchor } from '../data/projects';
import { type AccountOption, getAccountDisplayName, ROLE_LABELS, type Session } from '../lib/auth';
import {
  ApiError,
  type AppNotification,
  type BulkTaskAction,
  bulkUpdateTasks,
  completeProject,
  createFilterPreset,
  createProject,
  createTask,
  deleteFilterPreset,
  deleteProject,
  deleteTask,
  fetchFilterPresets,
  type FilterPreset,
  reopenProject,
  transferProjectOwner,
  updateProject,
  updateTask,
  type WorkspaceFilterPayload,
} from '../lib/dataApi';
import type { DirectionRecord } from '../lib/directionsStore';
import {
  countTasks,
  filterProjects,
  filterProjectsByPeriod,
  findTask,
  getPeriodYears,
  getProjectCalculatedSum,
  type ProjectDateSort,
  type ProjectInput,
  type ProjectPeriod,
  type ProjectRecord,
  type TaskInput,
  type TaskRecord,
  toLocalIsoDate,
  type WorkStatus,
} from '../lib/projectsStore';
import { buildProjectsCsv } from '../lib/csvExport';
import { getRoleCapabilities } from '../lib/permissions';
import { DASHBOARD_PATH, navigate, projectPath } from '../lib/routing';
import { showSyncNotice } from '../lib/sync';
import { parseWorkspaceFilters, serializeWorkspaceFilters } from '../lib/workspaceFilters';
import { AppHeader } from './AppHeader';
import { FilterPresetModal } from './FilterPresetModal';
import { DownloadIcon, PlusIcon, PrintIcon, UserIcon } from './icons';
import { ConfirmDialog } from './Modal';
import { MultiSelectFilter, type MultiSelectOption } from './MultiSelectFilter';
import { MyDashboard } from './MyDashboard';
import { ProjectDetail } from './ProjectDetail';
import { ProjectFormModal } from './ProjectFormModal';
import { ProjectShowcase } from './ProjectShowcase';
import { TaskFormModal } from './TaskFormModal';
import { TransferOwnerModal } from './TransferOwnerModal';

const PrintReport = lazy(() =>
  import('./PrintReport').then((module) => ({ default: module.PrintReport })),
);

const PROJECT_STATUS_OPTIONS: readonly MultiSelectOption[] = [
  { value: 'active', label: 'В работе' },
  { value: 'completed', label: 'Завершено' },
  { value: 'overdue', label: 'Просрочено' },
];

interface WorkspaceProps {
  session: Session;
  accounts: AccountOption[];
  currentAccount: AccountOption;
  onOpenProfile: () => void;
  projects: ProjectRecord[];
  setProjects: Dispatch<SetStateAction<ProjectRecord[]>>;
  directions: DirectionRecord[];
  onCreateDirection: (name: string, colorId: string) => Promise<DirectionRecord>;
  onOpenAdmin: () => void;
  onLogout: () => void;
  notifications: AppNotification[];
  notificationsTotal: number;
  notificationsLoadingMore: boolean;
  onMarkNotificationRead: (notificationId: string) => void | Promise<void>;
  onMarkAllNotificationsRead: () => void | Promise<void>;
  onDeleteNotification: (notificationId: string) => void | Promise<void>;
  onClearReadNotifications: () => void | Promise<void>;
  onLoadMoreNotifications: () => void | Promise<void>;
  onOpenNotification: (notification: AppNotification) => void | Promise<void>;
  focusProjectId: string | null;
  routeProjectId: string | null;
  routeDashboard: boolean;
  routeSearch: string;
  onFocusProjectConsumed: () => void;
}

type ProjectModalState = { mode: 'create' } | { mode: 'edit' } | null;

type TaskModalState =
  { mode: 'create'; parentTask: TaskRecord | null } | { mode: 'edit'; task: TaskRecord } | null;

type ConfirmState =
  | { kind: 'project'; project: ProjectRecord }
  | { kind: 'task'; projectId: string; task: TaskRecord }
  | null;

function pluralizeProjects(count: number): string {
  const lastTwo = count % 100;
  const lastOne = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'проектов';
  if (lastOne === 1) return 'проект';
  if (lastOne >= 2 && lastOne <= 4) return 'проекта';
  return 'проектов';
}

export function Workspace({
  session,
  accounts,
  currentAccount,
  onOpenProfile,
  projects,
  setProjects,
  directions,
  onCreateDirection,
  onOpenAdmin,
  onLogout,
  notifications,
  notificationsTotal,
  notificationsLoadingMore,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onDeleteNotification,
  onClearReadNotifications,
  onLoadMoreNotifications,
  onOpenNotification,
  focusProjectId,
  routeProjectId,
  routeDashboard,
  routeSearch,
  onFocusProjectConsumed,
}: WorkspaceProps) {
  const isAdmin = session.role === 'admin';
  const capabilities = getRoleCapabilities(session.role);
  const initialFilters = useMemo(() => parseWorkspaceFilters(routeSearch), []);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(routeProjectId);
  const [projectModal, setProjectModal] = useState<ProjectModalState>(null);
  const [taskModal, setTaskModal] = useState<TaskModalState>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [period, setPeriod] = useState<ProjectPeriod>(initialFilters.period);
  const [sort, setSort] = useState<ProjectDateSort>(initialFilters.sort);
  const [projectQuery, setProjectQuery] = useState(initialFilters.query);
  const [projectDirectionFilters, setProjectDirectionFilters] = useState<string[]>(
    initialFilters.directionIds,
  );
  const [projectStatusFilters, setProjectStatusFilters] = useState<WorkStatus[]>(
    initialFilters.statuses,
  );
  const [projectAssigneeFilters, setProjectAssigneeFilters] = useState<string[]>(
    initialFilters.assigneeIds,
  );
  const [filterPresets, setFilterPresets] = useState<FilterPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [presetError, setPresetError] = useState('');
  const lastWrittenSearchRef = useRef(routeSearch);

  const todayAnchor = useMemo(() => getTodayAnchor(), []);
  const todayIso = useMemo(() => toLocalIsoDate(), []);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const projectAssignees = selectedProject
    ? accounts.filter((account) => selectedProject.memberIds.includes(account.id))
    : [];

  const filterState = useMemo<WorkspaceFilterPayload>(
    () => ({
      period,
      sort,
      query: projectQuery,
      directionIds: projectDirectionFilters,
      statuses: projectStatusFilters,
      assigneeIds: projectAssigneeFilters,
    }),
    [
      period,
      sort,
      projectQuery,
      projectDirectionFilters,
      projectStatusFilters,
      projectAssigneeFilters,
    ],
  );
  const filterSearch = useMemo(() => serializeWorkspaceFilters(filterState), [filterState]);

  const openProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    navigate(`${projectPath(projectId)}${filterSearch}`);
  };

  const markFiltersChanged = () => {
    setSelectedPresetId('');
    setPresetError('');
  };

  useEffect(() => {
    setSelectedProjectId(routeProjectId);
  }, [routeProjectId]);

  useEffect(() => {
    if (routeDashboard) return;
    lastWrittenSearchRef.current = filterSearch;
    const targetPath = routeProjectId ? projectPath(routeProjectId) : '/';
    navigate(`${targetPath}${filterSearch}`, { replace: true });
  }, [filterSearch, routeProjectId, routeDashboard]);

  useEffect(() => {
    if (routeSearch === lastWrittenSearchRef.current) return;
    // Ignore a stale location update while the URL already reflects newer filters.
    if (window.location.search === lastWrittenSearchRef.current) return;
    const parsed = parseWorkspaceFilters(routeSearch);
    setPeriod(parsed.period);
    setSort(parsed.sort);
    setProjectQuery(parsed.query);
    setProjectDirectionFilters(parsed.directionIds);
    setProjectStatusFilters(parsed.statuses);
    setProjectAssigneeFilters(parsed.assigneeIds);
    setSelectedPresetId('');
  }, [routeSearch]);

  useEffect(() => {
    let active = true;
    fetchFilterPresets()
      .then((presets) => {
        if (active) setFilterPresets(presets);
      })
      .catch(() => {
        // Сохранённые фильтры не критичны для работы витрины.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedProjectId && !selectedProject) {
      setSelectedProjectId(null);
      if (routeProjectId) navigate('/', { replace: true });
    }
  }, [selectedProjectId, selectedProject, routeProjectId]);

  useEffect(() => {
    setTransferOpen(false);
  }, [selectedProjectId]);

  useEffect(() => {
    if (!focusProjectId) return;
    if (projects.some((project) => project.id === focusProjectId)) {
      openProject(focusProjectId);
    }
    onFocusProjectConsumed();
  }, [focusProjectId, projects, onFocusProjectConsumed]);

  const hasProjectFilters =
    Boolean(projectQuery.trim()) ||
    projectDirectionFilters.length > 0 ||
    projectStatusFilters.length > 0 ||
    projectAssigneeFilters.length > 0;
  const directionOptions = useMemo<MultiSelectOption[]>(
    () => directions.map((direction) => ({ value: direction.id, label: direction.name })),
    [directions],
  );
  const assigneeOptions = useMemo<MultiSelectOption[]>(
    () =>
      accounts.map((account) => ({
        value: account.id,
        label: getAccountDisplayName(account),
        hint: `${account.login} · ${ROLE_LABELS[account.role]}`,
      })),
    [accounts],
  );
  const periodYears = useMemo(() => getPeriodYears(projects), [projects]);
  const periodProjects = useMemo(
    () => filterProjectsByPeriod(projects, period, todayAnchor),
    [projects, period, todayAnchor],
  );
  const visibleProjects = useMemo(
    () =>
      filterProjects(
        periodProjects,
        {
          query: projectQuery,
          directionIds: projectDirectionFilters,
          statuses: projectStatusFilters,
          assigneeIds: projectAssigneeFilters,
        },
        todayIso,
      ),
    [
      periodProjects,
      projectQuery,
      projectDirectionFilters,
      projectStatusFilters,
      projectAssigneeFilters,
      todayIso,
    ],
  );
  const resetProjectFilters = () => {
    markFiltersChanged();
    setProjectQuery('');
    setProjectDirectionFilters([]);
    setProjectStatusFilters([]);
    setProjectAssigneeFilters([]);
  };
  const applyPreset = (presetId: string) => {
    const preset = filterPresets.find((item) => item.id === presetId);
    if (!preset) return;
    const filters = preset.filters;
    setPeriod(filters.period);
    setSort(filters.sort);
    setProjectQuery(filters.query);
    setProjectDirectionFilters([...filters.directionIds]);
    setProjectStatusFilters([...filters.statuses]);
    setProjectAssigneeFilters([...filters.assigneeIds]);
    setSelectedPresetId(presetId);
    setPresetError('');
  };
  const handleSavePreset = async (name: string): Promise<string | null> => {
    try {
      const preset = await createFilterPreset(name, filterState);
      setFilterPresets((current) => [...current, preset]);
      setSelectedPresetId(preset.id);
      setPresetModalOpen(false);
      showSyncNotice(`Фильтр «${preset.name}» сохранён.`, 'info');
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Не удалось сохранить фильтр';
    }
  };
  const handleDeletePreset = async () => {
    if (!selectedPresetId) return;
    setPresetError('');
    try {
      await deleteFilterPreset(selectedPresetId);
      setFilterPresets((current) => current.filter((item) => item.id !== selectedPresetId));
      setSelectedPresetId('');
      showSyncNotice('Сохранённый фильтр удалён.', 'info');
    } catch (error) {
      setPresetError(error instanceof Error ? error.message : 'Не удалось удалить фильтр');
    }
  };
  const handleExportCsv = () => {
    if (visibleProjects.length === 0) return;
    const csv = buildProjectsCsv(visibleProjects, directions, accounts, todayAnchor, todayIso);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `showcase-projects-${todayIso}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };
  const handlePrintReport = () => {
    if (visibleProjects.length === 0) return;
    const previousTitle = document.title;
    document.title = `Витрина проектов — портфель проектов`;
    try {
      window.print();
    } finally {
      document.title = previousTitle;
    }
  };
  const visibleCalculatedSum = useMemo(
    () =>
      visibleProjects.reduce(
        (total, project) => total + getProjectCalculatedSum(project, todayAnchor),
        0,
      ),
    [visibleProjects, todayAnchor],
  );

  const replaceProject = (updated: ProjectRecord) => {
    setProjects((current) =>
      current.map((project) => (project.id === updated.id ? updated : project)),
    );
  };

  const handleMutationError = (
    error: unknown,
    options: { close?: () => void; conflictMessage?: string } = {},
  ) => {
    if (error instanceof ApiError && error.status === 409 && error.currentProject) {
      replaceProject(error.currentProject);
      options.close?.();
      showSyncNotice(
        options.conflictMessage ??
          'Проект изменён другим пользователем. Данные обновлены — повторите действие.',
        'info',
      );
      return;
    }
    if (error instanceof ApiError && error.status === 401) {
      showSyncNotice('Сессия истекла. Войдите снова.', 'error');
      return;
    }
    showSyncNotice(error instanceof Error ? error.message : 'Не удалось сохранить изменения');
  };

  const handleSaveProject = async (data: ProjectInput) => {
    if (projectModal?.mode === 'edit' && selectedProject) {
      try {
        const updated = await updateProject(selectedProject.id, selectedProject.version, data);
        replaceProject(updated);
        setProjectModal(null);
      } catch (error) {
        handleMutationError(error, {
          close: () => setProjectModal(null),
          conflictMessage:
            'Проект изменён другим пользователем. Данные обновлены — откройте форму заново.',
        });
      }
      return;
    }

    try {
      const created = await createProject(data);
      setProjects((current) => [created, ...current]);
      setProjectModal(null);
      openProject(created.id);
    } catch (error) {
      handleMutationError(error);
    }
  };

  const handleCompleteProject = async () => {
    if (!selectedProject || selectedProject.completed) return;
    if (
      !isAdmin &&
      !capabilities.manageAnyProject &&
      selectedProject.ownerId !== currentAccount.id
    ) {
      return;
    }
    try {
      const updated = await completeProject(selectedProject.id, selectedProject.version);
      replaceProject(updated);
    } catch (error) {
      handleMutationError(error);
    }
  };

  const handleReopenProject = async () => {
    if (!selectedProject?.completed || (!isAdmin && !capabilities.reopenProject)) {
      return;
    }
    try {
      const updated = await reopenProject(selectedProject.id, selectedProject.version);
      replaceProject(updated);
    } catch (error) {
      handleMutationError(error);
    }
  };

  const handleTransferProject = async (newOwnerId: string): Promise<string | null> => {
    if (!selectedProject) return 'Проект не выбран';
    if (selectedProject.ownerId !== currentAccount.id) {
      return 'Передать права владения может только автор проекта';
    }
    try {
      const updated = await transferProjectOwner(
        selectedProject.id,
        selectedProject.version,
        newOwnerId,
      );
      replaceProject(updated);
      setTransferOpen(false);
      const nextAuthor = accounts.find((account) => account.id === newOwnerId);
      showSyncNotice(
        nextAuthor
          ? `Права автора проекта переданы: ${getAccountDisplayName(nextAuthor)}.`
          : 'Права автора проекта переданы.',
        'info',
      );
      return null;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.currentProject) {
        replaceProject(error.currentProject);
        setTransferOpen(false);
        showSyncNotice(
          'Проект изменён другим пользователем. Данные обновлены — откройте окно передачи прав заново.',
          'info',
        );
        return null;
      }
      if (error instanceof ApiError && error.status === 401) {
        showSyncNotice('Сессия истекла. Войдите снова.', 'error');
        return 'Сессия истекла. Войдите снова.';
      }
      return error instanceof Error ? error.message : 'Не удалось передать права владения';
    }
  };

  const handleBulkTasks = async (payload: {
    action: BulkTaskAction;
    taskIds: string[];
    endDate?: string;
    assigneeIds?: string[];
  }): Promise<boolean> => {
    if (!selectedProject) return false;
    try {
      const updated = await bulkUpdateTasks(selectedProject.id, selectedProject.version, payload);
      replaceProject(updated);
      return true;
    } catch (error) {
      handleMutationError(error);
      return false;
    }
  };

  const handleSaveTask = async (data: TaskInput) => {
    if (!selectedProject || !taskModal) return;
    try {
      const updated =
        taskModal.mode === 'create'
          ? await createTask(
              selectedProject.id,
              selectedProject.version,
              taskModal.parentTask?.id ?? null,
              data,
            )
          : await updateTask(selectedProject.id, taskModal.task.id, selectedProject.version, data);
      replaceProject(updated);
      setTaskModal(null);
    } catch (error) {
      handleMutationError(error, {
        close: () => setTaskModal(null),
        conflictMessage:
          'Проект изменён другим пользователем. Данные обновлены — откройте форму заново.',
      });
    }
  };

  const handleToggleTask = async (taskId: string) => {
    if (!selectedProject) return;
    const task = findTask(selectedProject.tasks, taskId);
    if (!task) return;
    const canToggle =
      isAdmin ||
      capabilities.manageAnyProject ||
      selectedProject.ownerId === currentAccount.id ||
      (task.creatorId !== null && task.creatorId === currentAccount.id) ||
      task.assigneeIds.includes(currentAccount.id);
    if (!canToggle) return;
    try {
      const updated = await updateTask(selectedProject.id, taskId, selectedProject.version, {
        title: task.title,
        description: task.description,
        baseCost: task.baseCost,
        startDate: task.startDate,
        endDate: task.endDate,
        completed: !task.completed,
        assigneeIds: task.assigneeIds,
      });
      replaceProject(updated);
    } catch (error) {
      handleMutationError(error);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirm) return;

    if (confirm.kind === 'project') {
      try {
        await deleteProject(confirm.project.id, confirm.project.version);
        setProjects((current) => current.filter((project) => project.id !== confirm.project.id));
        if (selectedProjectId === confirm.project.id) {
          setSelectedProjectId(null);
          navigate(`/${filterSearch}`);
        }
        setConfirm(null);
      } catch (error) {
        handleMutationError(error, { close: () => setConfirm(null) });
      }
      return;
    }

    const project = projects.find((item) => item.id === confirm.projectId);
    if (!project) {
      setConfirm(null);
      return;
    }
    try {
      const updated = await deleteTask(confirm.projectId, confirm.task.id, project.version);
      replaceProject(updated);
      setTaskModal(null);
      setConfirm(null);
    } catch (error) {
      handleMutationError(error, { close: () => setConfirm(null) });
    }
  };

  const isEmpty = !selectedProject && !routeDashboard && projects.length === 0;

  return (
    <div className="app-shell workspace-shell">
      <AppHeader
        currentAccount={currentAccount}
        onOpenProfile={onOpenProfile}
        onBrandClick={() => {
          if (selectedProjectId) navigate(`/${filterSearch}`);
          else if (routeDashboard) navigate(`/${filterSearch}`);
          setSelectedProjectId(null);
        }}
        onOpenAdmin={isAdmin ? onOpenAdmin : undefined}
        onLogout={onLogout}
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

      <main className={`workspace-main${isEmpty ? ' workspace-main--empty' : ''}`}>
        {selectedProject ? (
          <ProjectDetail
            key={selectedProject.id}
            project={selectedProject}
            directions={directions}
            accounts={accounts}
            todayAnchor={todayAnchor}
            viewerId={currentAccount.id}
            viewerIsAdmin={isAdmin}
            canManageAnyProject={capabilities.manageAnyProject}
            canReopenCompletedProject={capabilities.reopenProject}
            canDeleteProject={capabilities.deleteProject}
            canDeleteTasks={capabilities.deleteTask}
            onBack={() => {
              setSelectedProjectId(null);
              navigate(`/${filterSearch}`);
            }}
            onEditProject={() => setProjectModal({ mode: 'edit' })}
            onTransferOwnership={() => setTransferOpen(true)}
            onCompleteProject={handleCompleteProject}
            onReopenProject={handleReopenProject}
            onDeleteProject={() => setConfirm({ kind: 'project', project: selectedProject })}
            onAddTask={(parentTaskId) =>
              setTaskModal({
                mode: 'create',
                parentTask: parentTaskId ? findTask(selectedProject.tasks, parentTaskId) : null,
              })
            }
            onEditTask={(task) => setTaskModal({ mode: 'edit', task })}
            onDeleteTask={(task) =>
              setConfirm({ kind: 'task', projectId: selectedProject.id, task })
            }
            onToggleTask={handleToggleTask}
            onBulkTasks={handleBulkTasks}
          />
        ) : routeDashboard ? (
          <MyDashboard
            projects={projects}
            directions={directions}
            currentAccount={currentAccount}
            todayAnchor={todayAnchor}
            todayIso={todayIso}
            onOpenProject={openProject}
            onBack={() => navigate(`/${filterSearch}`)}
          />
        ) : isEmpty ? (
          <div className="workspace-empty">
            {capabilities.createProject ? (
              <button
                type="button"
                className="hero-add-button"
                onClick={() => setProjectModal({ mode: 'create' })}
              >
                <span className="hero-add-button__icon" aria-hidden="true">
                  <PlusIcon />
                </span>
                <span>Добавить проект</span>
              </button>
            ) : (
              <p className="workspace-empty__hint">
                Проектов пока нет. Создавать проекты могут администратор, разработчик и инженер.
              </p>
            )}
          </div>
        ) : (
          <div className="project-board">
            <div className="board-head">
              <div>
                <span className="board-head__eyebrow">Портфель проектов</span>
                <h1 className="page-title">Проекты</h1>
                <p className="page-subtitle">
                  {period === 'all' || visibleProjects.length === projects.length
                    ? `${projects.length} ${pluralizeProjects(projects.length)}`
                    : `${visibleProjects.length} из ${projects.length} ${pluralizeProjects(projects.length)}`}{' '}
                  · суммарная расчётная сумма{' '}
                  <strong>
                    <span aria-hidden="true">∑</span> {formatInteger(visibleCalculatedSum)}
                  </strong>
                </p>
              </div>
              <div className="board-head__actions">
                <button
                  type="button"
                  className="btn btn--ghost dashboard-link-button"
                  onClick={() => navigate(DASHBOARD_PATH)}
                >
                  <UserIcon />
                  <span>Мои проекты и задачи</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost board-export-button"
                  onClick={handleExportCsv}
                  disabled={visibleProjects.length === 0}
                  title="Скачать выбранные проекты и задачи в CSV для Excel"
                >
                  <DownloadIcon />
                  <span>Экспорт CSV</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost board-print-button"
                  onClick={handlePrintReport}
                  disabled={visibleProjects.length === 0}
                  title="Открыть окно печати и сохранить отчёт в PDF"
                >
                  <PrintIcon />
                  <span>Печать в PDF</span>
                </button>
                {capabilities.createProject ? (
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => setProjectModal({ mode: 'create' })}
                  >
                    <PlusIcon />
                    <span>Добавить проект</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div className="board-filters" role="search" aria-label="Поиск и фильтры проектов">
              <div className="board-filters__group board-filters__group--search">
                <label className="board-controls__label" htmlFor="board-search">
                  Поиск по проектам
                </label>
                <input
                  id="board-search"
                  name="board-search"
                  type="search"
                  className="form-input board-filter-input"
                  placeholder="Название, описание, заказчик..."
                  value={projectQuery}
                  maxLength={120}
                  onChange={(event) => {
                    markFiltersChanged();
                    setProjectQuery(event.target.value);
                  }}
                />
              </div>
              <MultiSelectFilter
                id="board-direction"
                label="Направление"
                allLabel="Все направления"
                selectedNoun="Направления"
                options={directionOptions}
                selected={projectDirectionFilters}
                onChange={(next) => {
                  markFiltersChanged();
                  setProjectDirectionFilters(next);
                }}
              />
              <MultiSelectFilter
                id="board-status"
                label="Статус"
                allLabel="Все статусы"
                selectedNoun="Статусы"
                options={PROJECT_STATUS_OPTIONS}
                selected={projectStatusFilters}
                onChange={(next) => {
                  markFiltersChanged();
                  setProjectStatusFilters(next as WorkStatus[]);
                }}
              />
              <MultiSelectFilter
                id="board-assignee"
                label="Исполнитель задач"
                allLabel="Все исполнители"
                selectedNoun="Исполнители"
                options={assigneeOptions}
                selected={projectAssigneeFilters}
                onChange={(next) => {
                  markFiltersChanged();
                  setProjectAssigneeFilters(next);
                }}
              />
              <button
                type="button"
                className="btn btn--ghost btn--sm board-filters__reset"
                onClick={resetProjectFilters}
                disabled={!hasProjectFilters}
              >
                Сбросить фильтры
              </button>
            </div>

            <div className="board-controls" role="group" aria-label="Период и сортировка проектов">
              <div className="board-controls__group">
                <label className="board-controls__label" htmlFor="board-period">
                  Период
                </label>
                <select
                  id="board-period"
                  name="board-period"
                  className="form-input form-select board-select"
                  value={period}
                  onChange={(event) => {
                    markFiltersChanged();
                    setPeriod(event.target.value as ProjectPeriod);
                  }}
                >
                  <option value="month">За месяц</option>
                  <option value="quarter">За квартал</option>
                  <option value="year">За год</option>
                  <option value="all">За всё время</option>
                  <optgroup label="Конкретный год">
                    {periodYears.map((year) => (
                      <option key={year} value={`year:${year}`}>
                        {year} год
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div className="board-controls__group">
                <label className="board-controls__label" htmlFor="board-sort">
                  Сортировка по дате
                </label>
                <select
                  id="board-sort"
                  name="board-sort"
                  className="form-input form-select board-select"
                  value={sort}
                  onChange={(event) => {
                    markFiltersChanged();
                    setSort(event.target.value as ProjectDateSort);
                  }}
                >
                  <option value="date-desc">Сначала новые</option>
                  <option value="date-asc">Сначала старые</option>
                </select>
              </div>

              <div className="board-controls__group board-presets">
                <label className="board-controls__label" htmlFor="board-filter-presets">
                  Сохранённые фильтры
                </label>
                <div className="board-presets__row">
                  <select
                    id="board-filter-presets"
                    name="board-filter-presets"
                    className="form-input form-select board-select"
                    value={selectedPresetId}
                    onChange={(event) => applyPreset(event.target.value)}
                    aria-label="Сохранённые фильтры проектов"
                  >
                    <option value="">Выберите сохранённый фильтр…</option>
                    {filterPresets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setPresetError('');
                      setPresetModalOpen(true);
                    }}
                  >
                    Сохранить фильтр
                  </button>
                  {selectedPresetId ? (
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      onClick={() => void handleDeletePreset()}
                      aria-label="Удалить выбранный сохранённый фильтр"
                    >
                      Удалить
                    </button>
                  ) : null}
                </div>
                {presetError ? (
                  <span className="board-presets__error" role="alert">
                    {presetError}
                  </span>
                ) : null}
              </div>

              <span className="board-controls__summary">
                Показано: {visibleProjects.length} из {projects.length}
              </span>
            </div>

            {visibleProjects.length > 0 ? (
              <>
                <ProjectShowcase
                  projects={visibleProjects}
                  directions={directions}
                  accounts={accounts}
                  sort={sort}
                  todayAnchor={todayAnchor}
                  onOpenProject={openProject}
                />
                <Suspense fallback={null}>
                  <PrintReport
                    projects={visibleProjects}
                    directions={directions}
                    accounts={accounts}
                    period={period}
                    sort={sort}
                    query={projectQuery}
                    directionIds={projectDirectionFilters}
                    statuses={projectStatusFilters}
                    assigneeIds={projectAssigneeFilters}
                    generatedBy={getAccountDisplayName(currentAccount)}
                    todayAnchor={todayAnchor}
                    todayIso={todayIso}
                    generatedAt={new Date()}
                  />
                </Suspense>
              </>
            ) : (
              <div className="showcase-empty">
                <h2 className="showcase-empty__title">
                  {hasProjectFilters
                    ? 'По выбранным фильтрам проектов нет'
                    : 'За выбранный период проектов нет'}
                </h2>
                <p className="showcase-empty__text">
                  {hasProjectFilters
                    ? 'Измените запрос или сбросьте фильтры, чтобы увидеть остальные проекты.'
                    : 'Проекты есть, но они завершились раньше выбранного периода. Увеличьте период или покажите все проекты.'}
                </p>
                <div className="showcase-empty__actions">
                  {hasProjectFilters ? (
                    <button type="button" className="btn btn--ghost" onClick={resetProjectFilters}>
                      Сбросить фильтры
                    </button>
                  ) : null}
                  {period !== 'all' ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        markFiltersChanged();
                        setPeriod('all');
                      }}
                    >
                      Показать за всё время
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {projectModal ? (
        <ProjectFormModal
          mode={projectModal.mode}
          initial={projectModal.mode === 'edit' ? (selectedProject ?? undefined) : undefined}
          directions={directions}
          accounts={accounts}
          currentAccountId={currentAccount.id}
          viewerIsAdmin={isAdmin}
          canCreateDirection={capabilities.createDirection}
          onCreateDirection={onCreateDirection}
          onSave={handleSaveProject}
          onClose={() => setProjectModal(null)}
        />
      ) : null}

      {presetModalOpen ? (
        <FilterPresetModal onSave={handleSavePreset} onClose={() => setPresetModalOpen(false)} />
      ) : null}

      {transferOpen && selectedProject ? (
        <TransferOwnerModal
          projectName={selectedProject.name}
          currentOwnerId={selectedProject.ownerId}
          accounts={accounts}
          onConfirm={handleTransferProject}
          onClose={() => setTransferOpen(false)}
        />
      ) : null}

      {taskModal && selectedProject ? (
        <TaskFormModal
          mode={taskModal.mode}
          title={
            taskModal.mode === 'edit'
              ? 'Редактирование задачи'
              : taskModal.parentTask
                ? 'Новая подзадача'
                : 'Новая задача'
          }
          subtitle={
            taskModal.mode === 'edit'
              ? `Проект: «${selectedProject.name}»`
              : taskModal.parentTask
                ? `Родительская задача: «${taskModal.parentTask.title}»`
                : `Проект: «${selectedProject.name}»`
          }
          submitLabel={
            taskModal.mode === 'edit'
              ? 'Сохранить изменения'
              : taskModal.parentTask
                ? 'Добавить подзадачу'
                : 'Добавить задачу'
          }
          initial={taskModal.mode === 'edit' ? taskModal.task : undefined}
          owner={
            taskModal.mode === 'edit'
              ? taskModal.task.creatorId
                ? (accounts.find((account) => account.id === taskModal.task.creatorId) ?? null)
                : null
              : currentAccount
          }
          assignees={projectAssignees}
          defaultStartDate={
            taskModal.mode === 'create' ? (taskModal.parentTask?.startDate ?? undefined) : undefined
          }
          defaultEndDate={
            taskModal.mode === 'create' ? (taskModal.parentTask?.endDate ?? undefined) : undefined
          }
          onSave={handleSaveTask}
          onClose={() => setTaskModal(null)}
        />
      ) : null}

      {confirm?.kind === 'project' ? (
        <ConfirmDialog
          title="Удалить проект?"
          message={
            <>
              Проект «<strong>{confirm.project.name}</strong>»
              {countTasks(confirm.project.tasks) > 0
                ? ` и все его задачи (${countTasks(confirm.project.tasks)})`
                : ''}{' '}
              будут перемещены в корзину. Восстановить проект можно в разделе «Админка» → «Корзина».
            </>
          }
          confirmLabel="Удалить проект"
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirm(null)}
        />
      ) : null}

      {confirm?.kind === 'task' ? (
        <ConfirmDialog
          title="Удалить задачу?"
          message={
            <>
              Задача «<strong>{confirm.task.title}</strong>»
              {confirm.task.children.length > 0
                ? ` и все её подзадачи (${countTasks(confirm.task.children)})`
                : ''}{' '}
              будут перемещены в корзину. Восстановить задачу можно в разделе «Админка» → «Корзина».
            </>
          }
          confirmLabel="Удалить задачу"
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}
