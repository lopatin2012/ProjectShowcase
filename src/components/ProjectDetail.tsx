import { useEffect, useMemo, useState } from 'react';
import {
  formatDurationLabel,
  formatInteger,
  getDurationDays,
  getPeriodLabel,
} from '../data/projects';
import { type AccountOption, getAccountDisplayName, ROLE_LABELS } from '../lib/auth';
import { type DirectionRecord, getDirectionAccent } from '../lib/directionsStore';
import {
  countTasks,
  filterTaskTree,
  getProjectCalculatedSum,
  getProjectStatus,
  type ProjectRecord,
  STATUS_LABELS,
  type TaskRecord,
  toLocalIsoDate,
  type WorkStatus,
} from '../lib/projectsStore';
import { ArrowLeftIcon, CheckIcon, PencilIcon, PlusIcon, TaskIcon, TrashIcon } from './icons';
import { TaskTree } from './TaskTree';
import { UserAvatar } from './UserAvatar';

interface ProjectDetailProps {
  project: ProjectRecord;
  directions: DirectionRecord[];
  accounts: AccountOption[];
  todayAnchor: number;
  viewerId: string;
  viewerIsAdmin: boolean;
  canManageAnyProject: boolean;
  canReopenCompletedProject: boolean;
  canDeleteProject: boolean;
  canDeleteTasks: boolean;
  onBack: () => void;
  onEditProject: () => void;
  onCompleteProject: () => void;
  onReopenProject: () => void;
  onDeleteProject: () => void;
  onAddTask: (parentTaskId: string | null) => void;
  onEditTask: (task: TaskRecord) => void;
  onDeleteTask: (task: TaskRecord) => void;
  onToggleTask: (taskId: string) => void;
}

export function ProjectDetail({
  project,
  directions,
  accounts,
  todayAnchor,
  viewerId,
  viewerIsAdmin,
  canManageAnyProject,
  canReopenCompletedProject,
  canDeleteProject,
  canDeleteTasks,
  onBack,
  onEditProject,
  onCompleteProject,
  onReopenProject,
  onDeleteProject,
  onAddTask,
  onEditTask,
  onDeleteTask,
  onToggleTask,
}: ProjectDetailProps) {
  const period = getPeriodLabel(project);
  const duration = formatDurationLabel(getDurationDays(project, todayAnchor));
  const calculatedSum = formatInteger(getProjectCalculatedSum(project, todayAnchor));
  const importance = project.importance.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  const totalTasks = countTasks(project.tasks);
  const direction = directions.find((item) => item.id === project.categoryId) ?? null;
  const categoryName = direction?.name ?? 'Без направления';
  const dotColor = direction ? getDirectionAccent(direction.colorId) : undefined;
  const todayIso = toLocalIsoDate();
  const projectStatus = getProjectStatus(project, todayIso);
  const [taskQuery, setTaskQuery] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState<WorkStatus | ''>('');
  const [taskAssigneeFilter, setTaskAssigneeFilter] = useState('');
  const hasTaskFilters = Boolean(taskQuery.trim() || taskStatusFilter || taskAssigneeFilter);
  const filteredTasks = useMemo(
    () =>
      filterTaskTree(
        project.tasks,
        {
          query: taskQuery,
          status: taskStatusFilter,
          assigneeId: taskAssigneeFilter,
        },
        todayIso,
      ),
    [project.tasks, taskQuery, taskStatusFilter, taskAssigneeFilter, todayIso],
  );
  const filteredTaskCount = countTasks(filteredTasks);
  const resetTaskFilters = () => {
    setTaskQuery('');
    setTaskStatusFilter('');
    setTaskAssigneeFilter('');
  };
  useEffect(() => {
    resetTaskFilters();
  }, [project.id]);
  const owner = accounts.find((account) => account.id === project.ownerId) ?? null;
  const members = accounts.filter(
    (account) => project.memberIds.includes(account.id) && account.id !== project.ownerId,
  );
  const canManageProject = viewerIsAdmin || canManageAnyProject || viewerId === project.ownerId;
  const canCompleteProject = !project.completed && canManageProject;
  const canReopenProject = project.completed && (viewerIsAdmin || canReopenCompletedProject);
  const canCreateTasks = canManageProject || project.memberIds.includes(viewerId);

  return (
    <div className="project-detail">
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeftIcon />
        <span>Все проекты</span>
      </button>

      <section className="project-hero" aria-labelledby="project-title">
        <div className="project-hero__top">
          <div className="project-hero__info">
            <span className="project-hero__eyebrow">
              <span
                className="project-hero__dot"
                aria-hidden="true"
                style={
                  dotColor ? { background: dotColor, boxShadow: `0 0 10px ${dotColor}` } : undefined
                }
              />
              Проект · {categoryName}
              <span
                className={`project-status project-status--${projectStatus}`}
                data-status={projectStatus}
              >
                {STATUS_LABELS[projectStatus]}
              </span>
            </span>
            <h1 id="project-title" className="project-hero__title">
              {project.name}
            </h1>
            {project.description ? (
              <p className="project-hero__desc">{project.description}</p>
            ) : null}
            {project.customer ? (
              <p className="project-hero__customer">
                <span className="project-hero__customer-label">Заказчик:</span>{' '}
                <span className="project-hero__customer-value">{project.customer}</span>
              </p>
            ) : null}
          </div>

          <div className="project-hero__actions">
            {canCompleteProject ? (
              <button
                type="button"
                className="btn btn--primary btn--sm project-complete-button"
                onClick={onCompleteProject}
              >
                <CheckIcon />
                <span>Завершить</span>
              </button>
            ) : null}
            {canReopenProject ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm project-reopen-button"
                onClick={onReopenProject}
              >
                <ArrowLeftIcon />
                <span>Вернуть в работу</span>
              </button>
            ) : null}
            {canManageProject ? (
              <>
                <button type="button" className="btn btn--ghost btn--sm" onClick={onEditProject}>
                  <PencilIcon />
                  <span>Изменить</span>
                </button>
                {canDeleteProject ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm project-delete-button"
                    onClick={onDeleteProject}
                  >
                    <TrashIcon />
                    <span>Удалить</span>
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        <div className="project-hero__period">
          <span>{period}</span>
          <strong>{duration}</strong>
        </div>

        <div className="project-members project-owner">
          <span className="project-members__label">Владелец проекта</span>
          {owner ? (
            <span
              className="member-pill member-pill--owner"
              data-role={owner.role}
              title={`${owner.login} — ${ROLE_LABELS[owner.role]}`}
            >
              <UserAvatar account={owner} size="xs" />
              <span className="member-pill__login">{getAccountDisplayName(owner)}</span>
              <span className="member-pill__role">{ROLE_LABELS[owner.role]}</span>
            </span>
          ) : (
            <span className="project-members__empty">не назначен — выберите в окне «Изменить»</span>
          )}
        </div>

        <div className="project-members">
          <span className="project-members__label">Участники проекта</span>
          {members.length > 0 ? (
            <span className="project-members__list">
              {members.map((account) => (
                <span
                  key={account.id}
                  className="member-pill"
                  data-role={account.role}
                  title={`${account.login} — ${ROLE_LABELS[account.role]}`}
                >
                  <UserAvatar account={account} size="xs" />
                  <span className="member-pill__login">{getAccountDisplayName(account)}</span>
                  <span className="member-pill__role">{ROLE_LABELS[account.role]}</span>
                </span>
              ))}
            </span>
          ) : (
            <span className="project-members__empty">
              {owner
                ? 'других участников нет — добавьте в окне «Изменить»'
                : 'не привязаны — добавьте в окне «Изменить»'}
            </span>
          )}
        </div>

        <div className="project-stats project-stats--detail">
          <div className="stat-card stat-card--sum">
            <span className="stat-card__label">Расчётная сумма</span>
            <span className="stat-card__value">
              <span className="stat-card__sign" aria-hidden="true">
                ∑
              </span>
              {calculatedSum}
            </span>
          </div>

          <div className="stat-card">
            <span className="stat-card__label">Коэффициент важности</span>
            <span className="stat-card__value">
              {importance} <small>из 10</small>
            </span>
          </div>

          <div className="stat-card">
            <span className="stat-card__label">Задач в проекте</span>
            <span className="stat-card__value">{totalTasks}</span>
          </div>
        </div>
      </section>

      <section className="tasks-section" aria-labelledby="tasks-title">
        <div className="tasks-head">
          <div>
            <h2 className="tasks-title" id="tasks-title">
              Задачи проекта
            </h2>
            <p className="tasks-subtitle">
              У каждой задачи сроки и базовая стоимость; просроченные задачи подсвечиваются.
            </p>
          </div>
          {canCreateTasks ? (
            <button type="button" className="btn btn--primary" onClick={() => onAddTask(null)}>
              <PlusIcon />
              <span>Добавить задачу</span>
            </button>
          ) : null}
        </div>

        {totalTasks > 0 ? (
          <div className="task-filters" role="search" aria-label="Поиск и фильтры задач">
            <div className="task-filters__group task-filters__group--search">
              <label className="board-controls__label" htmlFor="task-search">
                Поиск по задачам
              </label>
              <input
                id="task-search"
                name="task-search"
                type="search"
                className="form-input board-filter-input"
                placeholder="Название или описание..."
                value={taskQuery}
                maxLength={120}
                onChange={(event) => setTaskQuery(event.target.value)}
              />
            </div>
            <div className="task-filters__group">
              <label className="board-controls__label" htmlFor="task-status-filter">
                Статус
              </label>
              <select
                id="task-status-filter"
                name="task-status-filter"
                className="form-input form-select board-select"
                value={taskStatusFilter}
                onChange={(event) => setTaskStatusFilter(event.target.value as WorkStatus | '')}
              >
                <option value="">Все статусы</option>
                <option value="active">В работе</option>
                <option value="completed">Завершено</option>
                <option value="overdue">Просрочено</option>
              </select>
            </div>
            <div className="task-filters__group">
              <label className="board-controls__label" htmlFor="task-assignee-filter">
                Исполнитель
              </label>
              <select
                id="task-assignee-filter"
                name="task-assignee-filter"
                className="form-input form-select board-select"
                value={taskAssigneeFilter}
                onChange={(event) => setTaskAssigneeFilter(event.target.value)}
              >
                <option value="">Все исполнители</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {getAccountDisplayName(account)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={resetTaskFilters}
              disabled={!hasTaskFilters}
            >
              Сбросить фильтры
            </button>
            {hasTaskFilters ? (
              <span className="task-filters__summary">
                Показано: {filteredTaskCount} из {totalTasks}
              </span>
            ) : null}
          </div>
        ) : null}

        {totalTasks === 0 ? (
          <div className="tasks-empty">
            <span className="tasks-empty__icon" aria-hidden="true">
              <TaskIcon />
            </span>
            <h3 className="tasks-empty__title">Задач пока нет</h3>
            <p className="tasks-empty__text">
              Нажмите «Добавить задачу», чтобы создать первую задачу и указать её базовую стоимость.
              Внутри неё можно будет добавлять подзадачи, а внутри них — ещё задачи.
            </p>
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="tasks-empty">
            <h3 className="tasks-empty__title">Задачи по фильтру не найдены</h3>
            <p className="tasks-empty__text">
              Измените запрос или сбросьте фильтры, чтобы увидеть все задачи проекта.
            </p>
            <button type="button" className="btn btn--ghost" onClick={resetTaskFilters}>
              Сбросить фильтры
            </button>
          </div>
        ) : (
          <TaskTree
            tasks={filteredTasks}
            accounts={accounts}
            viewerId={viewerId}
            viewerIsAdmin={viewerIsAdmin}
            viewerCanManageAnyProject={canManageAnyProject}
            projectOwnerId={project.ownerId}
            canCreateTasks={canCreateTasks}
            canDeleteTasks={canDeleteTasks}
            onAddSubtask={(parentTaskId) => onAddTask(parentTaskId)}
            onEditTask={onEditTask}
            onDeleteTask={onDeleteTask}
            onToggleTask={onToggleTask}
          />
        )}
      </section>
    </div>
  );
}
