import { useState } from 'react';
import { formatDate, formatDurationLabel } from '../data/projects';
import {
  getAccountDisplayName,
  ROLE_LABELS,
  type AccountOption,
} from '../lib/auth';
import {
  countTasks,
  getTaskOverdueDays,
  toLocalIsoDate,
  type TaskRecord,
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
import { AvatarStack } from './UserAvatar';

interface TaskTreeProps {
  tasks: readonly TaskRecord[];
  accounts: AccountOption[];
  onAddSubtask: (parentTaskId: string) => void;
  onEditTask: (task: TaskRecord) => void;
  onDeleteTask: (task: TaskRecord) => void;
  onToggleTask: (taskId: string) => void;
}

export function TaskTree({
  tasks,
  accounts,
  onAddSubtask,
  onEditTask,
  onDeleteTask,
  onToggleTask,
}: TaskTreeProps) {
  const todayIso = toLocalIsoDate();

  return (
    <ul className="task-tree">
      {tasks.map((task) => (
        <TaskNode
          key={task.id}
          task={task}
          accounts={accounts}
          todayIso={todayIso}
          onAddSubtask={onAddSubtask}
          onEditTask={onEditTask}
          onDeleteTask={onDeleteTask}
          onToggleTask={onToggleTask}
        />
      ))}
    </ul>
  );
}

interface TaskNodeProps {
  task: TaskRecord;
  accounts: AccountOption[];
  todayIso: string;
  onAddSubtask: (parentTaskId: string) => void;
  onEditTask: (task: TaskRecord) => void;
  onDeleteTask: (task: TaskRecord) => void;
  onToggleTask: (taskId: string) => void;
}

function TaskNode({
  task,
  accounts,
  todayIso,
  onAddSubtask,
  onEditTask,
  onDeleteTask,
  onToggleTask,
}: TaskNodeProps) {
  const [collapsed, setCollapsed] = useState(false);
  const hasChildren = task.children.length > 0;
  const nestedCount = hasChildren ? countTasks(task.children) : 0;
  const overdueDays = getTaskOverdueDays(task, todayIso);
  const assigneeIds = task.assigneeIds ?? (task.assigneeId ? [task.assigneeId] : []);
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
          overdueDays > 0 ? ' task-card--overdue' : ''
        }`}
      >
        <div className="task-card__main">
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
              {task.completed ? (
                <span className="task-tag task-tag--done">Выполнено</span>
              ) : overdueDays > 0 ? (
                <span className="task-tag task-tag--overdue">
                  Просрочка: {formatDurationLabel(overdueDays)}
                </span>
              ) : (
                <span className="task-tag task-tag--active">В работе</span>
              )}
              {assignees.length > 0 ? (
                <span
                  className="task-tag task-tag--assignee"
                  title={`${assigneeLabel}`}
                >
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
          <button
            type="button"
            className={`task-action task-action--complete${task.completed ? ' is-done' : ''}`}
            onClick={() => onToggleTask(task.id)}
            aria-pressed={task.completed}
            aria-label={
              task.completed
                ? `Отметить задачу «${task.title}» невыполненной`
                : `Отметить задачу «${task.title}» выполненной`
            }
          >
            <CheckIcon />
            <span>{task.completed ? 'Выполнено' : 'Выполнить'}</span>
          </button>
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
          <button
            type="button"
            className="icon-action"
            onClick={() => onEditTask(task)}
            aria-label={`Изменить задачу «${task.title}»`}
            title="Изменить"
          >
            <PencilIcon />
          </button>
          <button
            type="button"
            className="icon-action icon-action--danger"
            onClick={() => onDeleteTask(task)}
            aria-label={`Удалить задачу «${task.title}»`}
            title="Удалить"
          >
            <TrashIcon />
          </button>
        </div>
      </article>

      {hasChildren && !collapsed ? (
        <ul className="task-tree__children">
          {task.children.map((child) => (
            <TaskNode
              key={child.id}
              task={child}
              accounts={accounts}
              todayIso={todayIso}
              onAddSubtask={onAddSubtask}
              onEditTask={onEditTask}
              onDeleteTask={onDeleteTask}
              onToggleTask={onToggleTask}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
