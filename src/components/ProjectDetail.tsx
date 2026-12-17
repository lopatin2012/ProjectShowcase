import {
  formatDurationLabel,
  formatInteger,
  getDurationDays,
  getPeriodLabel,
} from '../data/projects';
import {
  getAccountDisplayName,
  ROLE_LABELS,
  type AccountOption,
} from '../lib/auth';
import {
  getDirectionAccent,
  type DirectionRecord,
} from '../lib/directionsStore';
import {
  countTasks,
  getProjectCalculatedSum,
  type ProjectRecord,
  type TaskRecord,
} from '../lib/projectsStore';
import {
  ArrowLeftIcon,
  PencilIcon,
  PlusIcon,
  TaskIcon,
  TrashIcon,
} from './icons';
import { TaskTree } from './TaskTree';
import { UserAvatar } from './UserAvatar';

interface ProjectDetailProps {
  project: ProjectRecord;
  directions: DirectionRecord[];
  accounts: AccountOption[];
  todayAnchor: number;
  onBack: () => void;
  onEditProject: () => void;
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
  onBack,
  onEditProject,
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
  const members = accounts.filter((account) => project.memberIds.includes(account.id));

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
                  dotColor
                    ? { background: dotColor, boxShadow: `0 0 10px ${dotColor}` }
                    : undefined
                }
              />
              Проект · {categoryName}
            </span>
            <h1 id="project-title" className="project-hero__title">
              {project.name}
            </h1>
            {project.description ? (
              <p className="project-hero__desc">{project.description}</p>
            ) : null}
          </div>

          <div className="project-hero__actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={onEditProject}>
              <PencilIcon />
              <span>Изменить</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm project-delete-button"
              onClick={onDeleteProject}
            >
              <TrashIcon />
              <span>Удалить</span>
            </button>
          </div>
        </div>

        <div className="project-hero__period">
          <span>{period}</span>
          <strong>{duration}</strong>
        </div>

        <div className="project-members">
          <span className="project-members__label">Пользователи проекта</span>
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
              не привязаны — добавьте в окне «Изменить»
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
          <button type="button" className="btn btn--primary" onClick={() => onAddTask(null)}>
            <PlusIcon />
            <span>Добавить задачу</span>
          </button>
        </div>

        {project.tasks.length === 0 ? (
          <div className="tasks-empty">
            <span className="tasks-empty__icon" aria-hidden="true">
              <TaskIcon />
            </span>
            <h3 className="tasks-empty__title">Задач пока нет</h3>
            <p className="tasks-empty__text">
              Нажмите «Добавить задачу», чтобы создать первую задачу и указать её базовую
              стоимость. Внутри неё можно будет добавлять подзадачи, а внутри них — ещё задачи.
            </p>
          </div>
        ) : (
          <TaskTree
            tasks={project.tasks}
            accounts={accounts}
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
