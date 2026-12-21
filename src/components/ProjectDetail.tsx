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
import {
  ArrowLeftIcon,
  CheckIcon,
  PencilIcon,
  PlusIcon,
  TaskIcon,
  TransferIcon,
  TrashIcon,
} from './icons';
import { MultiSelectFilter, type MultiSelectOption } from './MultiSelectFilter';
import { ProjectHistory } from './ProjectHistory';
import { TaskTree } from './TaskTree';
import { UserAvatar } from './UserAvatar';

const TASK_STATUS_OPTIONS: readonly MultiSelectOption[] = [
  { value: 'active', label: 'В работе' },
  { value: 'completed', label: 'Завершено' },
  { value: 'overdue', label: 'Просрочено' },
];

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
  onTransferOwnership: () => void;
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
  onTransferOwnership,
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
  const [taskStatusFilters, setTaskStatusFilters] = useState<WorkStatus[]>([]);
  const [taskAssigneeFilters, setTaskAssigneeFilters] = useState<string[]>([]);
  const hasTaskFilters =
    Boolean(taskQuery.trim()) || taskStatusFilters.length > 0 || taskAssigneeFilters.length > 0;
  const taskAssigneeOptions = useMemo<MultiSelectOption[]>(
    () =>
      accounts.map((account) => ({
        value: account.id,
        label: getAccountDisplayName(account),
        hint: `${account.login} · ${ROLE_LABELS[account.role]}`,
      })),
    [accounts],
  );
  const filteredTasks = useMemo(
    () =>
      filterTaskTree(
        project.tasks,
        {
          query: taskQuery,
          statuses: taskStatusFilters,
          assigneeIds: taskAssigneeFilters,
        },
        todayIso,
      ),
    [project.tasks, taskQuery, taskStatusFilters, taskAssigneeFilters, todayIso],
  );
  const filteredTaskCount = countTasks(filteredTasks);
  const resetTaskFilters = () => {
    setTaskQuery('');
    setTaskStatusFilters([]);
    setTaskAssigneeFilters([]);
  };
  useEffect(() => {
    resetTaskFilters();
  }, [project.id]);
  const owner = accounts.find((account) => account.id === project.ownerId) ?? null;
  const members = accounts.filter(
    (account) => project.memberIds.includes(account.id) && account.id !== project.ownerId,
  );
  const isProjectAuthor = viewerId === project.ownerId;
  const canManageProject = viewerIsAdmin || canManageAnyProject || isProjectAuthor;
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
                {isProjectAuthor ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm project-transfer-button"
                    onClick={onTransferOwnership}
                    title="Передать права владения проектом другому пользователю"
                  >
                    <TransferIcon />
                    <span>Передать права</span>
                  </button>
                ) : null}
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
          <span className="project-members__label">Автор</span>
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
            <span className="project-members__empty">не назначен — укажите в окне «Изменить»</span>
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
            <MultiSelectFilter
              id="task-status-filter"
              label="Статус"
              allLabel="Все статусы"
              selectedNoun="Статусы"
              options={TASK_STATUS_OPTIONS}
              selected={taskStatusFilters}
              onChange={(next) => setTaskStatusFilters(next as WorkStatus[])}
            />
            <MultiSelectFilter
              id="task-assignee-filter"
              label="Исполнитель"
              allLabel="Все исполнители"
              selectedNoun="Исполнители"
              options={taskAssigneeOptions}
              selected={taskAssigneeFilters}
              onChange={setTaskAssigneeFilters}
            />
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

      <ProjectHistory key={project.id} projectId={project.id} />
    </div>
  );
}
