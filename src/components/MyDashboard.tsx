import { useMemo } from 'react';
import {
  formatDate,
  formatDurationLabel,
  formatInteger,
  getDurationDays,
  getPeriodLabel,
} from '../data/projects';
import { type AccountOption, getAccountDisplayName } from '../lib/auth';

import type { DirectionRecord } from '../lib/directionsStore';
import {
  countTasks,
  getProjectCalculatedSum,
  getProjectStatus,
  getTaskOverdueDays,
  getTaskStatus,
  type ProjectRecord,
  STATUS_LABELS,
  type TaskRecord,
} from '../lib/projectsStore';
import { ArrowLeftIcon, CalendarIcon, TaskIcon } from './icons';
import { DeadlinesCalendar } from './DeadlinesCalendar';

interface MyDashboardProps {
  projects: readonly ProjectRecord[];
  directions: readonly DirectionRecord[];
  currentAccount: AccountOption;
  todayAnchor: number;
  todayIso: string;
  onOpenProject: (projectId: string) => void;
  onBack: () => void;
}

interface TaskWithProject {
  task: TaskRecord;
  project: ProjectRecord;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return iso;
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function flattenAssignedTasks(
  tasks: readonly TaskRecord[],
  project: ProjectRecord,
  userId: string,
  result: TaskWithProject[],
) {
  for (const task of tasks) {
    const assignees = task.assigneeIds ?? [];
    if (assignees.includes(userId)) result.push({ task, project });
    flattenAssignedTasks(task.children, project, userId, result);
  }
}

function flattenUnassignedTasks(
  tasks: readonly TaskRecord[],
  project: ProjectRecord,
  result: TaskWithProject[],
) {
  for (const task of tasks) {
    if (!task.completed && (task.assigneeIds ?? []).length === 0) {
      result.push({ task, project });
    }
    flattenUnassignedTasks(task.children, project, result);
  }
}

function pluralizeTasks(count: number): string {
  const lastTwo = count % 100;
  const lastOne = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'задач';
  if (lastOne === 1) return 'задача';
  if (lastOne >= 2 && lastOne <= 4) return 'задачи';
  return 'задач';
}

export function MyDashboard({
  projects,
  directions,
  currentAccount,
  todayAnchor,
  todayIso,
  onOpenProject,
  onBack,
}: MyDashboardProps) {
  const myProjects = useMemo(
    () =>
      projects
        .filter((project) => project.ownerId === currentAccount.id)
        .sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [projects, currentAccount.id],
  );
  const myProjectIds = useMemo(
    () => new Set(myProjects.map((project) => project.id)),
    [myProjects],
  );

  const myTasks = useMemo(() => {
    const result: TaskWithProject[] = [];
    for (const project of projects) {
      flattenAssignedTasks(project.tasks, project, currentAccount.id, result);
    }
    return result;
  }, [projects, currentAccount.id]);

  const weekEnd = useMemo(() => addIsoDays(todayIso, 7), [todayIso]);
  const overdueTasks = useMemo(
    () =>
      myTasks
        .filter(({ task }) => !task.completed && task.endDate < todayIso)
        .sort((a, b) => a.task.endDate.localeCompare(b.task.endDate)),
    [myTasks, todayIso],
  );
  const dueSoonTasks = useMemo(
    () =>
      myTasks
        .filter(
          ({ task }) => !task.completed && task.endDate >= todayIso && task.endDate <= weekEnd,
        )
        .sort((a, b) => a.task.endDate.localeCompare(b.task.endDate)),
    [myTasks, todayIso, weekEnd],
  );
  const otherActiveTasks = useMemo(
    () =>
      myTasks
        .filter(({ task }) => !task.completed && task.endDate > weekEnd)
        .sort((a, b) => a.task.endDate.localeCompare(b.task.endDate)),
    [myTasks, weekEnd],
  );
  const completedTasks = useMemo(
    () =>
      myTasks
        .filter(({ task }) => task.completed)
        .sort((a, b) => b.task.endDate.localeCompare(a.task.endDate))
        .slice(0, 10),
    [myTasks],
  );
  const unassignedTasks = useMemo(() => {
    const result: TaskWithProject[] = [];
    for (const project of projects) {
      if (!myProjectIds.has(project.id)) continue;
      flattenUnassignedTasks(project.tasks, project, result);
    }
    return result.sort((a, b) => a.task.endDate.localeCompare(b.task.endDate));
  }, [projects, myProjectIds]);

  const unreadCount = overdueTasks.length;
  const directionName = (categoryId: string) =>
    directions.find((direction) => direction.id === categoryId)?.name ?? 'Без направления';

  const renderTaskList = (items: TaskWithProject[], emptyText?: string) => {
    if (items.length === 0) {
      return emptyText ? <p className="dashboard-empty">{emptyText}</p> : null;
    }
    return (
      <ul className="dashboard-task-list">
        {items.map(({ task, project }) => {
          const status = getTaskStatus(task, todayIso);
          const overdueDays = getTaskOverdueDays(task, todayIso);
          return (
            <li key={task.id}>
              <button
                type="button"
                className={`dashboard-task dashboard-task--${status}`}
                onClick={() => onOpenProject(project.id)}
              >
                <span className="dashboard-task__main">
                  <span className="dashboard-task__title">{task.title}</span>
                  <span className="dashboard-task__project">{project.name}</span>
                </span>
                <span className="dashboard-task__meta">
                  <span className="dashboard-task__date">до {formatDate(task.endDate)}</span>
                  <span
                    className={`task-tag task-tag--${status === 'completed' ? 'done' : status}`}
                  >
                    {status === 'overdue'
                      ? `Просрочено: ${formatDurationLabel(overdueDays)}`
                      : STATUS_LABELS[status]}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="dashboard">
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeftIcon />
        <span>Все проекты</span>
      </button>

      <header className="dashboard-head">
        <span className="board-head__eyebrow">Личный кабинет</span>
        <h1 className="page-title">Мои проекты и задачи</h1>
        <p className="page-subtitle">
          {getAccountDisplayName(currentAccount)} · проекты, где вы автор, и задачи, где вы
          исполнитель.
        </p>
      </header>

      <section className="dashboard-stats" aria-label="Сводка">
        <div className="stat-card">
          <span className="stat-card__label">Мои проекты</span>
          <span className="stat-card__value">{myProjects.length}</span>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">Активные задачи</span>
          <span className="stat-card__value">
            {overdueTasks.length + dueSoonTasks.length + otherActiveTasks.length}
          </span>
        </div>
        <div className={`stat-card${unreadCount > 0 ? ' dashboard-stat--overdue' : ''}`}>
          <span className="stat-card__label">Просрочено задач</span>
          <span className="stat-card__value">{unreadCount}</span>
        </div>
        <div className={`stat-card${unassignedTasks.length > 0 ? ' dashboard-stat--warning' : ''}`}>
          <span className="stat-card__label">Без исполнителя в моих проектах</span>
          <span className="stat-card__value">{unassignedTasks.length}</span>
        </div>
      </section>

      <div className="dashboard-layout">
        <div className="dashboard-main">
          <section className="dashboard-panel" aria-labelledby="dashboard-projects-title">
            <div className="dashboard-panel__head">
              <span className="dashboard-panel__icon" aria-hidden="true">
                <TaskIcon />
              </span>
              <div>
                <h2 id="dashboard-projects-title">Мои проекты</h2>
                <p>Проекты, в которых вы автор.</p>
              </div>
            </div>
            {myProjects.length === 0 ? (
              <p className="dashboard-empty">
                Вы пока не являетесь автором ни одного проекта. Проекты, где вы автор, появятся
                здесь.
              </p>
            ) : (
              <ul className="dashboard-project-list">
                {myProjects.map((project) => {
                  const status = getProjectStatus(project, todayIso);
                  const tasksCount = countTasks(project.tasks);
                  return (
                    <li key={project.id}>
                      <button
                        type="button"
                        className="dashboard-project"
                        onClick={() => onOpenProject(project.id)}
                      >
                        <span className="dashboard-project__top">
                          <span className="dashboard-project__name">{project.name}</span>
                          <span className={`project-status project-status--${status}`}>
                            {STATUS_LABELS[status]}
                          </span>
                        </span>
                        <span className="dashboard-project__meta">
                          <span>{directionName(project.categoryId)}</span>
                          <span>{getPeriodLabel(project)}</span>
                          <span>{formatDurationLabel(getDurationDays(project, todayAnchor))}</span>
                        </span>
                        <span className="dashboard-project__stats">
                          <span>
                            {tasksCount} {pluralizeTasks(tasksCount)}
                          </span>
                          <strong>
                            ∑ {formatInteger(getProjectCalculatedSum(project, todayAnchor))}
                          </strong>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="dashboard-panel" aria-labelledby="dashboard-tasks-title">
            <div className="dashboard-panel__head">
              <span
                className="dashboard-panel__icon dashboard-panel__icon--orange"
                aria-hidden="true"
              >
                <CalendarIcon />
              </span>
              <div>
                <h2 id="dashboard-tasks-title">Мои задачи</h2>
                <p>Задачи, где вы указаны исполнителем.</p>
              </div>
            </div>

            {overdueTasks.length > 0 ? (
              <div className="dashboard-task-group">
                <h3 className="dashboard-task-group__title dashboard-task-group__title--overdue">
                  Просроченные <span>{overdueTasks.length}</span>
                </h3>
                {renderTaskList(overdueTasks)}
              </div>
            ) : null}

            <div className="dashboard-task-group">
              <h3 className="dashboard-task-group__title">
                Ближайшие 7 дней <span>{dueSoonTasks.length}</span>
              </h3>
              {renderTaskList(dueSoonTasks, 'Задач со сроком в ближайшие 7 дней нет.')}
            </div>

            <div className="dashboard-task-group">
              <h3 className="dashboard-task-group__title">
                Остальные активные <span>{otherActiveTasks.length}</span>
              </h3>
              {renderTaskList(otherActiveTasks, 'Других активных задач нет.')}
            </div>

            {completedTasks.length > 0 ? (
              <div className="dashboard-task-group">
                <h3 className="dashboard-task-group__title">
                  Завершённые <span>{completedTasks.length}</span>
                </h3>
                {renderTaskList(completedTasks)}
              </div>
            ) : null}
          </section>
        </div>

        <aside className="dashboard-side">
          <DeadlinesCalendar
            projects={projects}
            todayIso={todayIso}
            onOpenProject={onOpenProject}
          />

          <section className="dashboard-panel" aria-labelledby="dashboard-unassigned-title">
            <div className="dashboard-panel__head">
              <span
                className="dashboard-panel__icon dashboard-panel__icon--orange"
                aria-hidden="true"
              >
                <TaskIcon />
              </span>
              <div>
                <h2 id="dashboard-unassigned-title">Без исполнителя</h2>
                <p>Активные задачи в ваших проектах без назначенных исполнителей.</p>
              </div>
            </div>
            {unassignedTasks.length === 0 ? (
              <p className="dashboard-empty">
                В ваших проектах нет активных задач без исполнителя.
              </p>
            ) : (
              <ul className="dashboard-task-list">
                {unassignedTasks.map(({ task, project }) => (
                  <li key={task.id}>
                    <button
                      type="button"
                      className="dashboard-task dashboard-task--unassigned"
                      onClick={() => onOpenProject(project.id)}
                    >
                      <span className="dashboard-task__main">
                        <span className="dashboard-task__title">{task.title}</span>
                        <span className="dashboard-task__project">{project.name}</span>
                      </span>
                      <span className="dashboard-task__meta">
                        <span className="dashboard-task__date">до {formatDate(task.endDate)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
