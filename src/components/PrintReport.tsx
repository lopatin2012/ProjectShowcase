import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  formatDate,
  formatDurationLabel,
  formatInteger,
  getDurationDays,
  getPeriodLabel,
} from '../data/projects';
import { type AccountOption, getAccountDisplayName, ROLE_LABELS } from '../lib/auth';
import { type DirectionRecord, directionToCategory } from '../lib/directionsStore';
import {
  countTasks,
  filterTaskTree,
  getPeriodYear,
  getProjectCalculatedSum,
  getProjectStatus,
  getTaskOverdueDays,
  getTaskStatus,
  type ProjectDateSort,
  type ProjectPeriod,
  type ProjectRecord,
  sortProjectsByDate,
  STATUS_LABELS,
  sumTaskBaseCosts,
  type TaskRecord,
  type WorkStatus,
} from '../lib/projectsStore';

interface PrintReportProps {
  projects: readonly ProjectRecord[];
  directions: readonly DirectionRecord[];
  accounts: readonly AccountOption[];
  period: ProjectPeriod;
  sort: ProjectDateSort;
  query: string;
  directionIds: readonly string[];
  statuses: readonly WorkStatus[];
  assigneeIds: readonly string[];
  generatedBy: string;
  todayAnchor: number;
  todayIso: string;
  generatedAt: Date;
}

function getPeriodFilterLabel(period: ProjectPeriod): string {
  switch (period) {
    case 'month':
      return 'За месяц (30 дней)';
    case 'quarter':
      return 'За квартал (91 день)';
    case 'year':
      return 'За год (365 дней)';
    case 'all':
      return 'За всё время';
    default: {
      const year = getPeriodYear(period);
      return year ? `${year} год` : period;
    }
  }
}

function pluralizeProjects(count: number): string {
  const lastTwo = count % 100;
  const lastOne = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'проектов';
  if (lastOne === 1) return 'проект';
  if (lastOne >= 2 && lastOne <= 4) return 'проекта';
  return 'проектов';
}

function formatTaskCount(count: number): string {
  const lastTwo = count % 100;
  const lastOne = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'задач';
  if (lastOne === 1) return 'задача';
  if (lastOne >= 2 && lastOne <= 4) return 'задачи';
  return 'задач';
}

function formatGeneratedAt(date: Date): string {
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface ReportTaskListProps {
  tasks: readonly TaskRecord[];
  accounts: readonly AccountOption[];
  todayIso: string;
  nested?: boolean;
}

function ReportTaskList({ tasks, accounts, todayIso, nested = false }: ReportTaskListProps) {
  return (
    <ul className={`print-tasks${nested ? ' print-tasks--nested' : ''}`}>
      {tasks.map((task) => {
        const status = getTaskStatus(task, todayIso);
        const overdueDays = getTaskOverdueDays(task, todayIso);
        const assigneeIds = task.assigneeIds ?? (task.assigneeId ? [task.assigneeId] : []);
        const assignees = assigneeIds
          .map((id) => accounts.find((account) => account.id === id))
          .filter((account): account is AccountOption => Boolean(account));
        const creator = task.creatorId
          ? (accounts.find((account) => account.id === task.creatorId) ?? null)
          : null;
        return (
          <li key={task.id} className="print-task">
            <div className="print-task__head">
              <span className="print-task__title">{task.title}</span>
              <span className={`print-status print-status--${status}`}>
                {status === 'overdue'
                  ? `${STATUS_LABELS[status]}: ${formatDurationLabel(overdueDays)}`
                  : STATUS_LABELS[status]}
              </span>
            </div>
            <div className="print-task__meta">
              <span>
                Срок: {formatDate(task.startDate)} — {formatDate(task.endDate)}
              </span>
              <span>Базовая стоимость: {task.baseCost}</span>
              {creator ? (
                <span>
                  Владелец: {getAccountDisplayName(creator)} ({ROLE_LABELS[creator.role]})
                </span>
              ) : null}
              <span>
                {assignees.length === 1 ? 'Исполнитель' : 'Исполнители'}:{' '}
                {assignees.length > 0
                  ? assignees
                      .map(
                        (account) =>
                          `${getAccountDisplayName(account)} (${ROLE_LABELS[account.role]})`,
                      )
                      .join(', ')
                  : 'не назначены'}
              </span>
            </div>
            {task.description ? <p className="print-task__desc">{task.description}</p> : null}
            {task.children.length > 0 ? (
              <ReportTaskList
                tasks={task.children}
                accounts={accounts}
                todayIso={todayIso}
                nested
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function PrintReport({
  projects,
  directions,
  accounts,
  period,
  sort,
  query,
  directionIds,
  statuses,
  assigneeIds,
  generatedBy,
  todayAnchor,
  todayIso,
  generatedAt,
}: PrintReportProps) {
  const totalSum = projects.reduce(
    (total, project) => total + getProjectCalculatedSum(project, todayAnchor),
    0,
  );
  const statusCounts: Record<WorkStatus, number> = { active: 0, completed: 0, overdue: 0 };
  let totalTasks = 0;
  let totalBaseCost = 0;
  for (const project of projects) {
    statusCounts[getProjectStatus(project, todayIso)] += 1;
    totalTasks += countTasks(project.tasks);
    totalBaseCost += sumTaskBaseCosts(project.tasks);
  }

  const directionNames = directions
    .filter((direction) => directionIds.includes(direction.id))
    .map((direction) => direction.name);
  const directionSummary =
    directionNames.length > 0 ? directionNames.join(', ') : 'Все направления';
  const statusSummary =
    statuses.length > 0
      ? statuses.map((status) => STATUS_LABELS[status]).join(', ')
      : 'Все статусы';
  const assigneeSummary =
    assigneeIds.length > 0
      ? assigneeIds
          .map((id) => accounts.find((account) => account.id === id))
          .filter((account): account is AccountOption => Boolean(account))
          .map((account) => getAccountDisplayName(account))
          .join(', ')
      : 'Все исполнители';
  const periodSummary = getPeriodFilterLabel(period);
  const sortSummary = sort === 'date-asc' ? 'Сначала старые' : 'Сначала новые';

  const knownDirectionIds = new Set(directions.map((direction) => direction.id));
  const groups = [
    ...directions.map((direction) => ({
      id: direction.id,
      name: direction.name,
      category: directionToCategory(direction),
      items: sortProjectsByDate(
        projects.filter((project) => project.categoryId === direction.id),
        sort,
      ),
    })),
    {
      id: 'unassigned',
      name: 'Без направления',
      category: null,
      items: sortProjectsByDate(
        projects.filter((project) => !knownDirectionIds.has(project.categoryId)),
        sort,
      ),
    },
  ].filter((group) => group.items.length > 0);

  const report = (
    <article className="print-report" aria-label="Отчёт для печати">
      <header className="print-report__header">
        <div>
          <p className="print-report__eyebrow">Витрина проектов · Портфель инициатив отдела</p>
          <h1 className="print-report__title">Отчёт по портфелю проектов</h1>
          <p className="print-report__meta">
            Сформирован: {formatGeneratedAt(generatedAt)} · Пользователь: {generatedBy}
          </p>
        </div>
        <div className="print-report__total">
          <span>Расчётная сумма</span>
          <strong>∑ {formatInteger(totalSum)}</strong>
        </div>
      </header>

      <section className="print-report__summary" aria-label="Сводка">
        <div className="print-summary-card">
          <span className="print-summary-card__label">Проектов в отчёте</span>
          <strong className="print-summary-card__value">{projects.length}</strong>
        </div>
        <div className="print-summary-card">
          <span className="print-summary-card__label">В работе</span>
          <strong className="print-summary-card__value">{statusCounts.active}</strong>
        </div>
        <div className="print-summary-card">
          <span className="print-summary-card__label">Завершено</span>
          <strong className="print-summary-card__value">{statusCounts.completed}</strong>
        </div>
        <div className="print-summary-card">
          <span className="print-summary-card__label">Просрочено</span>
          <strong className="print-summary-card__value">{statusCounts.overdue}</strong>
        </div>
        <div className="print-summary-card">
          <span className="print-summary-card__label">Задач / база задач</span>
          <strong className="print-summary-card__value">
            {totalTasks} / {formatInteger(totalBaseCost)}
          </strong>
        </div>
      </section>

      <section className="print-report__filters" aria-label="Параметры фильтрации">
        <h2 className="print-report__section-title">Параметры отчёта</h2>
        <dl className="print-filters">
          <div className="print-filters__row">
            <dt>Период</dt>
            <dd>{periodSummary}</dd>
          </div>
          <div className="print-filters__row">
            <dt>Сортировка</dt>
            <dd>{sortSummary}</dd>
          </div>
          <div className="print-filters__row">
            <dt>Поиск</dt>
            <dd>{query.trim() ? `«${query.trim()}»` : 'не задан'}</dd>
          </div>
          <div className="print-filters__row">
            <dt>Направления</dt>
            <dd>{directionSummary}</dd>
          </div>
          <div className="print-filters__row">
            <dt>Статусы</dt>
            <dd>{statusSummary}</dd>
          </div>
          <div className="print-filters__row">
            <dt>Исполнители задач</dt>
            <dd>{assigneeSummary}</dd>
          </div>
        </dl>
      </section>

      {groups.length === 0 ? (
        <p className="print-report__empty">По выбранным параметрам проектов нет.</p>
      ) : (
        groups.map((group) => {
          const groupStyle = group.category
            ? ({
                '--print-group-h': group.category.hue.toFixed(1),
                '--print-group-s': `${group.category.saturation.toFixed(1)}%`,
              } as CSSProperties)
            : undefined;
          return (
            <section
              key={group.id}
              className="print-direction"
              style={groupStyle}
              aria-label={group.name}
            >
              <h2 className="print-direction__title">
                <span className="print-direction__dot" aria-hidden="true" />
                <span>{group.name}</span>
                <span className="print-direction__count">
                  {group.items.length} {pluralizeProjects(group.items.length)}
                </span>
              </h2>

              {group.items.map((project) => {
                const status = getProjectStatus(project, todayIso);
                const owner = accounts.find((account) => account.id === project.ownerId) ?? null;
                const members = project.memberIds
                  .map((id) => accounts.find((account) => account.id === id))
                  .filter((account): account is AccountOption => Boolean(account));
                const reportTasks =
                  assigneeIds.length > 0
                    ? filterTaskTree(project.tasks, { assigneeIds }, todayIso)
                    : project.tasks;
                const reportTasksCount = countTasks(reportTasks);
                const projectTasksCount = countTasks(project.tasks);
                const tasksFiltered = assigneeIds.length > 0;
                return (
                  <article key={project.id} className="print-project">
                    <header className="print-project__head">
                      <div className="print-project__title-wrap">
                        <h3 className="print-project__title">{project.name}</h3>
                        <span className={`print-status print-status--${status}`}>
                          {STATUS_LABELS[status]}
                        </span>
                      </div>
                      <span className="print-project__sum">
                        ∑ {formatInteger(getProjectCalculatedSum(project, todayAnchor))}
                      </span>
                    </header>

                    <dl className="print-project__facts">
                      <div>
                        <dt>Период</dt>
                        <dd>{getPeriodLabel(project)}</dd>
                      </div>
                      <div>
                        <dt>Длительность</dt>
                        <dd>{formatDurationLabel(getDurationDays(project, todayAnchor))}</dd>
                      </div>
                      <div>
                        <dt>Важность</dt>
                        <dd>
                          {project.importance.toLocaleString('ru-RU', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          из 10
                        </dd>
                      </div>
                      <div>
                        <dt>Задачи</dt>
                        <dd>
                          {projectTasksCount} {formatTaskCount(projectTasksCount)} · база{' '}
                          {formatInteger(sumTaskBaseCosts(project.tasks))}
                        </dd>
                      </div>
                      <div>
                        <dt>Владелец проекта</dt>
                        <dd>
                          {owner
                            ? `${getAccountDisplayName(owner)} (${ROLE_LABELS[owner.role]})`
                            : 'не назначен'}
                        </dd>
                      </div>
                      <div>
                        <dt>Заказчик</dt>
                        <dd>{project.customer || 'не указан'}</dd>
                      </div>
                      <div className="print-project__fact-wide">
                        <dt>Участники проекта</dt>
                        <dd>
                          {members.length > 0
                            ? members
                                .map(
                                  (account) =>
                                    `${getAccountDisplayName(account)} (${ROLE_LABELS[account.role]})`,
                                )
                                .join(', ')
                            : 'не указаны'}
                        </dd>
                      </div>
                    </dl>

                    {project.description ? (
                      <p className="print-project__desc">{project.description}</p>
                    ) : null}

                    <div className="print-project__tasks">
                      <div className="print-project__tasks-head">
                        <h4>
                          {tasksFiltered
                            ? `Задачи выбранных исполнителей (${assigneeSummary})`
                            : 'Задачи проекта'}
                        </h4>
                        {tasksFiltered ? (
                          <span>
                            Показано {reportTasksCount} из {projectTasksCount}{' '}
                            {formatTaskCount(projectTasksCount)}
                          </span>
                        ) : null}
                      </div>
                      {reportTasksCount > 0 ? (
                        <ReportTaskList
                          tasks={reportTasks}
                          accounts={accounts}
                          todayIso={todayIso}
                        />
                      ) : (
                        <p className="print-project__no-tasks">
                          {tasksFiltered
                            ? 'У выбранных исполнителей задач в этом проекте нет.'
                            : 'Задач в проекте нет.'}
                        </p>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          );
        })
      )}

      <footer className="print-report__footer">
        Витрина проектов · отчёт сформирован автоматически по текущим данным и параметрам
        фильтрации.
      </footer>
    </article>
  );

  return createPortal(report, document.body);
}
