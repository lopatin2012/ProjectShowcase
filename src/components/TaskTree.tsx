import { useState } from 'react';
import { formatDate, formatDurationLabel } from '../data/projects';
import { type AccountOption, getAccountDisplayName, ROLE_LABELS } from '../lib/auth';
import {
  countTasks,
  getTaskOverdueDays,
  getTaskStatus,
  STATUS_LABELS,
  type TaskRecord,
  toLocalIsoDate,
} from '../lib/projectsStore';
import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  TaskIcon,
  TrashIcon,
} from './icons';
import { AvatarStack, UserAvatar } from './UserAvatar';

interface TaskTreeProps {
  tasks: readonly TaskRecord[];
  accounts: AccountOption[];
  viewerId: string;
  viewerIsAdmin: boolean;
  viewerCanManageAnyProject: boolean;
  projectOwnerId: string;
  canCreateTasks: boolean;
  canDeleteTasks: boolean;
  onAddSubtask: (parentTaskId: string) => void;
  onEditTask: (task: TaskRecord) => void;
  onDeleteTask: (task: TaskRecord) => void;
  onToggleTask: (taskId: string) => void;
  selectedTaskIds?: ReadonlySet<string>;
  onToggleTaskSelection?: (taskId: string) => void;
}

export function TaskTree({
  tasks,
  accounts,
  viewerId,
  viewerIsAdmin,
  viewerCanManageAnyProject,
  projectOwnerId,
  canCreateTasks,
  canDeleteTasks,
  onAddSubtask,
  onEditTask,
  onDeleteTask,
  onToggleTask,
  selectedTaskIds,
  onToggleTaskSelection,
}: TaskTreeProps) {
  const todayIso = toLocalIsoDate();

  return (
    <ul className="task-tree">
      {tasks.map((task) => (
        <TaskNode
          key={task.id}
          task={task}
          accounts={accounts}
          viewerId={viewerId}
          viewerIsAdmin={viewerIsAdmin}
          viewerCanManageAnyProject={viewerCanManageAnyProject}
          projectOwnerId={projectOwnerId}
          canCreateTasks={canCreateTasks}
          canDeleteTasks={canDeleteTasks}
          todayIso={todayIso}
          onAddSubtask={onAddSubtask}
          onEditTask={onEditTask}
          onDeleteTask={onDeleteTask}
          onToggleTask={onToggleTask}
          selectedTaskIds={selectedTaskIds}
          onToggleTaskSelection={onToggleTaskSelection}
        />
      ))}
    </ul>
  );
}

interface TaskNodeProps {
  task: TaskRecord;
  accounts: AccountOption[];
  viewerId: string;
  viewerIsAdmin: boolean;
  viewerCanManageAnyProject: boolean;
  projectOwnerId: string;
  canCreateTasks: boolean;
  canDeleteTasks: boolean;
  todayIso: string;
  onAddSubtask: (parentTaskId: string) => void;
  onEditTask: (task: TaskRecord) => void;
  onDeleteTask: (task: TaskRecord) => void;
  onToggleTask: (taskId: string) => void;
  selectedTaskIds?: ReadonlySet<string>;
  onToggleTaskSelection?: (taskId: string) => void;
}

function TaskNode({
  task,
  accounts,
  viewerId,
  viewerIsAdmin,
  viewerCanManageAnyProject,
  projectOwnerId,
  canCreateTasks,
  canDeleteTasks,
  todayIso,
  onAddSubtask,
  onEditTask,
  onDeleteTask,
  onToggleTask,
  selectedTaskIds,
  onToggleTaskSelection,
}: TaskNodeProps) {
  const [collapsed, setCollapsed] = useState(false);
  const hasChildren = task.children.length > 0;
  const nestedCount = hasChildren ? countTasks(task.children) : 0;
  const overdueDays = getTaskOverdueDays(task, todayIso);
  const status = getTaskStatus(task, todayIso);
  const assigneeIds = task.assigneeIds ?? (task.assigneeId ? [task.assigneeId] : []);
  const canToggle =
    !task.locked &&
    (viewerIsAdmin ||
      viewerCanManageAnyProject ||
      viewerId === projectOwnerId ||
      (task.creatorId !== null && viewerId === task.creatorId) ||
      assigneeIds.includes(viewerId));
  const canDelete =
    canDeleteTasks &&
    (viewerIsAdmin ||
      viewerCanManageAnyProject ||
      viewerId === projectOwnerId ||
      (task.creatorId !== null && viewerId === task.creatorId));
  const creator = task.creatorId
    ? (accounts.find((account) => account.id === task.creatorId) ?? null)
    : null;
  const assignees = assigneeIds
    .map((assigneeId) => accounts.find((account) => account.id === assigneeId))
    .filter((account): account is AccountOption => Boolean(account));
  const assigneeLabel =
    assignees.length === 0
      ? ''
      : assignees.length === 1
        ? `Исполнитель: ${getAccountDisplayName(assignees[0])} · ${ROLE_LABELS[assignees[0].role]}`
        : `Исполнители: ${assignees
            .map((account) => `${getAccountDisplayName(account)} · ${ROLE_LABELS[account.role]}`)
            .join(', ')}`;

  return (
    <li className="task-node">
      <article
        className={`task-card${task.completed ? ' task-card--done' : ''}${
          task.locked ? ' task-card--locked' : ''
        }${overdueDays > 0 ? ' task-card--overdue' : ''}`}
      >
        <div className="task-card__main">
          {onToggleTaskSelection && !task.locked ? (
            <label className="task-select" title="Выбрать задачу">
              <input
                type="checkbox"
                checked={selectedTaskIds?.has(task.id) ?? false}
                onChange={() => onToggleTaskSelection(task.id)}
                aria-label={`Выбрать задачу «${task.title}»`}
              />
              <span className="task-select__box" aria-hidden="true">
                <CheckIcon />
              </span>
            </label>
          ) : null}
          {hasChildren ? (
            <button
              type="button"
              className={`task-card__toggle${collapsed ? ' is-collapsed' : ''}`}
              onClick={() => setCollapsed((current) => !current)}
              aria-expanded={!collapsed}
              aria-label={
                collapsed
                  ? `Развернуть подзадачи задачи «${task.title}»`
                  : `Свернуть подзадачи задачи «${task.title}»`
              }
            >
              <ChevronDownIcon />
            </button>
          ) : (
            <span className="task-card__marker" aria-hidden="true">
              <TaskIcon />
            </span>
          )}

          <div className="task-card__content">
            <h3 className="task-card__title">{task.title}</h3>
            {task.description ? <p className="task-card__desc">{task.description}</p> : null}
            <p className="task-card__period">
              <CalendarIcon aria-hidden="true" />
              <span>
                {formatDate(task.startDate)} — {formatDate(task.endDate)}
              </span>
            </p>
            <span className="task-card__tags">
              <span className="task-tag task-tag--cost">Базовая стоимость: {task.baseCost}</span>
              <span
                className={`task-tag task-tag--status task-tag--${
                  status === 'completed' ? 'done' : status
                }`}
                data-status={status}
              >
                {status === 'overdue'
                  ? `${STATUS_LABELS[status]}: ${formatDurationLabel(overdueDays)}`
                  : STATUS_LABELS[status]}
              </span>
              {creator ? (
                <span
                  className="task-tag task-tag--owner"
                  title={`Создатель задачи: ${getAccountDisplayName(creator)} — ${ROLE_LABELS[creator.role]}`}
                >
                  <UserAvatar account={creator} size="xs" />
                  <span>Владелец: {getAccountDisplayName(creator)}</span>
                </span>
              ) : null}
              {assignees.length > 0 ? (
                <span className="task-tag task-tag--assignee" title={`${assigneeLabel}`}>
                  <span className="task-tag__label" aria-hidden="true">
                    {assignees.length === 1 ? 'Исполнитель:' : 'Исполнители:'}
                  </span>
                  <AvatarStack accounts={assignees} max={3} size="xs" />
                  <span className="sr-only">{assigneeLabel}</span>
                </span>
              ) : null}
              {hasChildren ? (
                <span className="task-card__count">Подзадач: {nestedCount}</span>
              ) : null}
            </span>
          </div>
        </div>

        <div className="task-card__actions">
          {canToggle ? (
            <button
              type="button"
              className={`task-action task-action--complete${task.completed ? ' is-done' : ''}`}
              onClick={() => onToggleTask(task.id)}
              aria-pressed={task.completed}
              aria-label={
                task.completed
                  ? `Возобновить задачу «${task.title}»`
                  : `Завершить задачу «${task.title}»`
              }
            >
              <CheckIcon />
              <span>{task.completed ? 'Завершено' : 'Завершить'}</span>
            </button>
          ) : null}
          {canCreateTasks && !task.locked ? (
            <button
              type="button"
              className="task-action task-action--add"
              onClick={() => {
                setCollapsed(false);
                onAddSubtask(task.id);
              }}
              aria-label={`Добавить подзадачу к «${task.title}»`}
            >
              <PlusIcon />
              <span>Подзадача</span>
            </button>
          ) : null}
          {canToggle ? (
            <>
              <button
                type="button"
                className="icon-action"
                onClick={() => onEditTask(task)}
                aria-label={`Изменить задачу «${task.title}»`}
                title="Изменить"
              >
                <PencilIcon />
              </button>
              {canDelete ? (
                <button
                  type="button"
                  className="icon-action icon-action--danger"
                  onClick={() => onDeleteTask(task)}
                  aria-label={`Удалить задачу «${task.title}»`}
                  title="Удалить"
                >
                  <TrashIcon />
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </article>

      {hasChildren && !collapsed ? (
        <ul className="task-tree__children">
          {task.children.map((child) => (
            <TaskNode
              key={child.id}
              task={child}
              accounts={accounts}
              viewerId={viewerId}
              viewerIsAdmin={viewerIsAdmin}
              viewerCanManageAnyProject={viewerCanManageAnyProject}
              projectOwnerId={projectOwnerId}
              canCreateTasks={canCreateTasks}
              canDeleteTasks={canDeleteTasks}
              todayIso={todayIso}
              onAddSubtask={onAddSubtask}
              onEditTask={onEditTask}
              onDeleteTask={onDeleteTask}
              onToggleTask={onToggleTask}
              selectedTaskIds={selectedTaskIds}
              onToggleTaskSelection={onToggleTaskSelection}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
