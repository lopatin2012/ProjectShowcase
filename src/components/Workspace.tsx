import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { formatDate, formatInteger, getTodayAnchor } from '../data/projects';
import { getAccountDisplayName, type AccountOption, type Session } from '../lib/auth';
import type { DirectionRecord } from '../lib/directionsStore';
import {
  clearTaskAssignees,
  countTasks,
  createId,
  filterProjectsByPeriod,
  findTask,
  getProjectCalculatedSum,
  getProjectStatus,
  getTaskStatus,
  insertTask,
  removeTask,
  setTaskCompleted,
  toLocalIsoDate,
  updateTask,
  type ProjectDateSort,
  type ProjectInput,
  type ProjectPeriod,
  type ProjectRecord,
  type TaskInput,
  type TaskRecord,
} from '../lib/projectsStore';
import { AppHeader } from './AppHeader';
import { PlusIcon } from './icons';
import { ConfirmDialog } from './Modal';
import { ProjectDetail } from './ProjectDetail';
import { ProjectFormModal } from './ProjectFormModal';
import { ProjectShowcase } from './ProjectShowcase';
import { TaskFormModal } from './TaskFormModal';

interface WorkspaceProps {
  session: Session;
  accounts: AccountOption[];
  currentAccount: AccountOption;
  onOpenProfile: () => void;
  projects: ProjectRecord[];
  setProjects: Dispatch<SetStateAction<ProjectRecord[]>>;
  directions: DirectionRecord[];
  onCreateDirection: (name: string, colorId: string) => DirectionRecord;
  onOpenAdmin: () => void;
  onLogout: () => void;
}

type ProjectModalState = { mode: 'create' } | { mode: 'edit' } | null;

type TaskModalState =
  | { mode: 'create'; parentTask: TaskRecord | null }
  | { mode: 'edit'; task: TaskRecord }
  | null;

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
}: WorkspaceProps) {
  const isAdmin = session.role === 'admin';
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectModal, setProjectModal] = useState<ProjectModalState>(null);
  const [taskModal, setTaskModal] = useState<TaskModalState>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [period, setPeriod] = useState<ProjectPeriod>('year');
  const [sort, setSort] = useState<ProjectDateSort>('date-desc');

  const todayAnchor = useMemo(() => getTodayAnchor(), []);
  const todayIso = useMemo(() => toLocalIsoDate(), []);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const projectAssignees = selectedProject
    ? accounts.filter((account) => selectedProject.memberIds.includes(account.id))
    : [];

  useEffect(() => {
    if (selectedProjectId && !selectedProject) {
      setSelectedProjectId(null);
    }
  }, [selectedProjectId, selectedProject]);

  const visibleProjects = useMemo(
    () => filterProjectsByPeriod(projects, period, todayAnchor),
    [projects, period, todayAnchor],
  );
  const visibleCalculatedSum = useMemo(
    () =>
      visibleProjects.reduce(
        (total, project) => total + getProjectCalculatedSum(project, todayAnchor),
        0,
      ),
    [visibleProjects, todayAnchor],
  );

  const createRescheduleTask = (
    description: string,
    newEndDate: string,
    memberIds: string[],
    ownerId: string,
  ): TaskRecord => {
    const assigneeId = memberIds.includes(ownerId)
      ? ownerId
      : memberIds.includes(currentAccount.id)
        ? currentAccount.id
        : null;
    return {
      id: createId('task'),
      title: 'Перенос даты завершения',
      description,
      baseCost: 5,
      startDate: todayIso,
      endDate: newEndDate >= todayIso ? newEndDate : todayIso,
      completed: false,
      creatorId: currentAccount.id,
      assigneeIds: assigneeId ? [assigneeId] : [],
      assigneeId,
      createdAt: new Date().toISOString(),
      children: [],
    };
  };

  const handleSaveProject = (data: ProjectInput) => {
    if (projectModal?.mode === 'edit' && selectedProject) {
      const nextOwnerId = data.ownerId || currentAccount.id;
      const nextMemberIds = data.memberIds.includes(nextOwnerId)
        ? data.memberIds
        : [nextOwnerId, ...data.memberIds];
      const removedMemberIds = selectedProject.memberIds.filter(
        (memberId) => !nextMemberIds.includes(memberId),
      );
      const wasOverdue = getProjectStatus(selectedProject, todayIso) === 'overdue';
      const endDateChanged = selectedProject.endDate !== data.endDate;

      setProjects((current) =>
        current.map((project) => {
          if (project.id !== selectedProject.id) return project;
          let tasks =
            removedMemberIds.length > 0
              ? clearTaskAssignees(project.tasks, removedMemberIds)
              : project.tasks;
          if (wasOverdue && endDateChanged && data.endDate && selectedProject.endDate) {
            const rescheduleTask = createRescheduleTask(
              `Проект «${project.name}»: дата завершения перенесена с ${formatDate(selectedProject.endDate)} на ${formatDate(data.endDate)}.`,
              data.endDate,
              nextMemberIds,
              nextOwnerId,
            );
            tasks = insertTask(tasks, null, rescheduleTask);
          }
          return {
            ...project,
            ...data,
            ownerId: nextOwnerId,
            memberIds: nextMemberIds,
            tasks,
          };
        }),
      );
      setProjectModal(null);
      return;
    }

    const nextOwnerId = data.ownerId || currentAccount.id;
    const creatorLinked = data.memberIds.includes(currentAccount.id)
      ? data.memberIds
      : [currentAccount.id, ...data.memberIds];
    // The creator and the owner are always linked to the project right away.
    const nextMemberIds = creatorLinked.includes(nextOwnerId)
      ? creatorLinked
      : [nextOwnerId, ...creatorLinked];
    const newProject: ProjectRecord = {
      id: createId('project'),
      ...data,
      ownerId: nextOwnerId,
      completed: false,
      memberIds: nextMemberIds,
      createdAt: new Date().toISOString(),
      tasks: [],
    };
    setProjects((current) => [newProject, ...current]);
    setProjectModal(null);
    setSelectedProjectId(newProject.id);
  };

  const handleCompleteProject = () => {
    if (!selectedProject || selectedProject.completed) return;
    if (!isAdmin && selectedProject.ownerId !== currentAccount.id) return;
    const projectId = selectedProject.id;
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? { ...project, completed: true, endDate: todayIso }
          : project,
      ),
    );
  };

  const handleReopenProject = () => {
    if (!selectedProject || !isAdmin || !selectedProject.completed) return;
    const projectId = selectedProject.id;
    const now = new Date().toISOString();
    setProjects((current) =>
      current.map((project) => {
        if (project.id !== projectId) return project;
        const nextEndDate =
          project.endDate && project.endDate > todayIso ? project.endDate : todayIso;
        const assigneeId = project.memberIds.includes(project.ownerId)
          ? project.ownerId
          : project.memberIds.includes(currentAccount.id)
            ? currentAccount.id
            : null;
        const reopenTask: TaskRecord = {
          id: createId('task'),
          title: 'Возврат проекта в работу',
          description: `Проект «${project.name}» возвращён в работу администратором ${getAccountDisplayName(currentAccount)} ${formatDate(todayIso)}.`,
          baseCost: 5,
          startDate: todayIso,
          endDate: nextEndDate,
          completed: false,
          creatorId: currentAccount.id,
          assigneeIds: assigneeId ? [assigneeId] : [],
          assigneeId,
          createdAt: now,
          children: [],
        };
        return {
          ...project,
          completed: false,
          endDate: nextEndDate,
          tasks: insertTask(project.tasks, null, reopenTask),
        };
      }),
    );
  };

  const handleSaveTask = (data: TaskInput) => {
    if (!selectedProject || !taskModal) return;

    if (taskModal.mode === 'create') {
      const newTask: TaskRecord = {
        id: createId('task'),
        ...data,
        creatorId: currentAccount.id,
        assigneeId: data.assigneeIds[0] ?? null,
        createdAt: new Date().toISOString(),
        children: [],
      };
      const parentTaskId = taskModal.parentTask?.id ?? null;

      setProjects((current) =>
        current.map((project) =>
          project.id === selectedProject.id
            ? { ...project, tasks: insertTask(project.tasks, parentTaskId, newTask) }
            : project,
        ),
      );
    } else {
      const existingTask = findTask(selectedProject.tasks, taskModal.task.id);
      setProjects((current) =>
        current.map((project) => {
          if (project.id !== selectedProject.id) return project;
          let tasks = updateTask(project.tasks, taskModal.task.id, data);
          if (
            existingTask &&
            getTaskStatus(existingTask, todayIso) === 'overdue' &&
            data.endDate !== existingTask.endDate
          ) {
            const rescheduleTask = createRescheduleTask(
              `Задача «${existingTask.title}» в проекте «${project.name}»: срок перенесён с ${formatDate(existingTask.endDate)} на ${formatDate(data.endDate)}.`,
              data.endDate,
              project.memberIds,
              project.ownerId,
            );
            tasks = insertTask(tasks, null, rescheduleTask);
          }
          return { ...project, tasks };
        }),
      );
    }

    setTaskModal(null);
  };

  const handleToggleTask = (taskId: string) => {
    if (!selectedProject) return;
    const task = findTask(selectedProject.tasks, taskId);
    if (!task) return;
    const canToggle =
      isAdmin ||
      selectedProject.ownerId === currentAccount.id ||
      (task.creatorId !== null && task.creatorId === currentAccount.id);
    if (!canToggle) return;
    const nextCompleted = !task.completed;
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProject.id
          ? { ...project, tasks: setTaskCompleted(project.tasks, taskId, nextCompleted) }
          : project,
      ),
    );
  };

  const handleConfirmDelete = () => {
    if (!confirm) return;

    if (confirm.kind === 'project') {
      setProjects((current) => current.filter((project) => project.id !== confirm.project.id));
      if (selectedProjectId === confirm.project.id) {
        setSelectedProjectId(null);
      }
      setConfirm(null);
      return;
    }

    setProjects((current) =>
      current.map((project) =>
        project.id === confirm.projectId
          ? { ...project, tasks: removeTask(project.tasks, confirm.task.id) }
          : project,
      ),
    );
    setTaskModal(null);
    setConfirm(null);
  };

  const isEmpty = !selectedProject && projects.length === 0;

  return (
    <div className="app-shell workspace-shell">
      <AppHeader
        currentAccount={currentAccount}
        onOpenProfile={onOpenProfile}
        onBrandClick={() => setSelectedProjectId(null)}
        onOpenAdmin={isAdmin ? onOpenAdmin : undefined}
        onLogout={onLogout}
      />

      <main className={`workspace-main${isEmpty ? ' workspace-main--empty' : ''}`}>
        {selectedProject ? (
          <ProjectDetail
            project={selectedProject}
            directions={directions}
            accounts={accounts}
            todayAnchor={todayAnchor}
            viewerId={currentAccount.id}
            viewerIsAdmin={isAdmin}
            onBack={() => setSelectedProjectId(null)}
            onEditProject={() => setProjectModal({ mode: 'edit' })}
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
          />
        ) : isEmpty ? (
          <div className="workspace-empty">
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
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setProjectModal({ mode: 'create' })}
              >
                <PlusIcon />
                <span>Добавить проект</span>
              </button>
            </div>

            <div
              className="board-controls"
              role="group"
              aria-label="Период и сортировка проектов"
            >
              <div className="board-controls__group">
                <label className="board-controls__label" htmlFor="board-period">
                  Период
                </label>
                <select
                  id="board-period"
                  name="board-period"
                  className="form-input form-select board-select"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value as ProjectPeriod)}
                >
                  <option value="month">За месяц</option>
                  <option value="quarter">За квартал</option>
                  <option value="year">За год</option>
                  <option value="all">За всё время</option>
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
                  onChange={(event) => setSort(event.target.value as ProjectDateSort)}
                >
                  <option value="date-desc">Сначала новые</option>
                  <option value="date-asc">Сначала старые</option>
                </select>
              </div>

              <span className="board-controls__summary">
                Показано: {visibleProjects.length} из {projects.length}
              </span>
            </div>

            {visibleProjects.length > 0 ? (
              <ProjectShowcase
                projects={visibleProjects}
                directions={directions}
                accounts={accounts}
                sort={sort}
                todayAnchor={todayAnchor}
                onOpenProject={setSelectedProjectId}
              />
            ) : (
              <div className="showcase-empty">
                <h2 className="showcase-empty__title">За выбранный период проектов нет</h2>
                <p className="showcase-empty__text">
                  Проекты есть, но они завершились раньше выбранного периода. Увеличьте период
                  или покажите все проекты.
                </p>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setPeriod('all')}
                >
                  Показать за всё время
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {projectModal ? (
        <ProjectFormModal
          mode={projectModal.mode}
          initial={projectModal.mode === 'edit' ? selectedProject ?? undefined : undefined}
          directions={directions}
          accounts={accounts}
          currentAccountId={currentAccount.id}
          viewerIsAdmin={isAdmin}
          onCreateDirection={onCreateDirection}
          onSave={handleSaveProject}
          onClose={() => setProjectModal(null)}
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
              ? (taskModal.task.creatorId
                  ? (accounts.find((account) => account.id === taskModal.task.creatorId) ?? null)
                  : null)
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
              будут удалены без возможности восстановления.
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
              будут удалены.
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
