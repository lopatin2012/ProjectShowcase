import { useState, type CSSProperties, type FormEvent } from 'react';
import {
  getAccountDisplayName,
  ROLE_LABELS,
  type AccountOption,
} from '../lib/auth';
import { toLocalIsoDate, type TaskInput, type TaskRecord } from '../lib/projectsStore';
import { DatePicker } from './DatePicker';
import { AlertIcon, CheckIcon, XIcon } from './icons';
import { Modal } from './Modal';
import { UserAvatar } from './UserAvatar';

interface TaskFormModalProps {
  mode: 'create' | 'edit';
  title: string;
  subtitle?: string;
  submitLabel: string;
  initial?: TaskRecord;
  /** Task owner (creator); null for legacy tasks saved before creator tracking. */
  owner: AccountOption | null;
  /** Users linked to the project; only they can be assigned to the task. */
  assignees: AccountOption[];
  defaultStartDate?: string;
  defaultEndDate?: string;
  onSave: (data: TaskInput) => void;
  onClose: () => void;
}

interface TaskFormErrors {
  title?: string;
  startDate?: string;
  endDate?: string;
}

export function TaskFormModal({
  mode,
  title,
  subtitle,
  submitLabel,
  initial,
  owner,
  assignees,
  defaultStartDate,
  defaultEndDate,
  onSave,
  onClose,
}: TaskFormModalProps) {
  const todayIso = toLocalIsoDate();
  const fallbackStart = defaultStartDate || todayIso;
  const fallbackEnd = defaultEndDate && defaultEndDate >= fallbackStart ? defaultEndDate : fallbackStart;

  const [taskTitle, setTaskTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [baseCost, setBaseCost] = useState(initial?.baseCost ?? 5);
  const [startDate, setStartDate] = useState(initial?.startDate ?? fallbackStart);
  const [endDate, setEndDate] = useState(initial?.endDate ?? fallbackEnd);
  const [completed, setCompleted] = useState(initial?.completed ?? false);
  const [assigneeIds, setAssigneeIds] = useState<string[]>(() => {
    const initialIds =
      initial?.assigneeIds ?? (initial?.assigneeId ? [initial.assigneeId] : []);
    const allowedIds = new Set(assignees.map((account) => account.id));
    return [...new Set(initialIds.filter((id) => allowedIds.has(id)))];
  });
  const [errors, setErrors] = useState<TaskFormErrors>({});

  const selectedAssignees = assignees.filter((account) => assigneeIds.includes(account.id));

  const addAssignee = (accountId: string) => {
    if (!accountId) return;
    setAssigneeIds((current) => (current.includes(accountId) ? current : [...current, accountId]));
  };

  const removeAssignee = (accountId: string) => {
    setAssigneeIds((current) => current.filter((id) => id !== accountId));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedTitle = taskTitle.trim();

    const nextErrors: TaskFormErrors = {};
    if (!trimmedTitle) {
      nextErrors.title = 'Введите название задачи';
    }
    if (!startDate) {
      nextErrors.startDate = 'Укажите дату начала';
    }
    if (!endDate) {
      nextErrors.endDate = 'Укажите дату окончания';
    } else if (startDate && endDate < startDate) {
      nextErrors.endDate = 'Дата окончания не может быть раньше даты начала';
    }

    setErrors(nextErrors);

    if (nextErrors.title) {
      document.getElementById('task-title')?.focus();
      return;
    }
    if (nextErrors.startDate) {
      document.getElementById('task-start')?.focus();
      return;
    }
    if (nextErrors.endDate) {
      document.getElementById('task-end')?.focus();
      return;
    }

    onSave({
      title: trimmedTitle,
      description: description.trim(),
      baseCost: Math.round(baseCost),
      startDate,
      endDate,
      completed,
      assigneeIds,
    });
  };

  return (
    <Modal title={title} subtitle={subtitle} onClose={onClose} size="sm">
      <form className="entity-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label className="form-label" htmlFor="task-title">
            Название задачи
          </label>
          <input
            id="task-title"
            name="task-title"
            type="text"
            className={`form-input${errors.title ? ' is-invalid' : ''}`}
            placeholder="Например, Согласовать требования"
            value={taskTitle}
            maxLength={160}
            onChange={(event) => {
              setTaskTitle(event.target.value);
              if (errors.title) setErrors((current) => ({ ...current, title: undefined }));
            }}
            data-autofocus
            aria-invalid={Boolean(errors.title)}
            aria-describedby={errors.title ? 'task-title-error' : undefined}
          />
          {errors.title && (
            <p className="form-error" id="task-title-error" role="alert">
              <AlertIcon />
              <span>{errors.title}</span>
            </p>
          )}
        </div>

        <div className="form-field">
          <label className="form-label" htmlFor="task-description">
            Описание <span className="form-optional">необязательно</span>
          </label>
          <textarea
            id="task-description"
            name="task-description"
            className="form-textarea"
            rows={3}
            maxLength={600}
            placeholder={
              mode === 'create'
                ? 'Что нужно сделать и какой результат ожидается'
                : 'Уточните детали задачи'
            }
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        <div className="form-row form-row--dates">
          <div className="form-field">
            <label className="form-label" htmlFor="task-start">
              Дата начала
            </label>
            <DatePicker
              id="task-start"
              value={startDate}
              onChange={(iso) => {
                setStartDate(iso);
                if (iso && endDate && endDate < iso) setEndDate(iso);
                if (errors.startDate || errors.endDate) {
                  setErrors((current) => ({
                    ...current,
                    startDate: undefined,
                    endDate: undefined,
                  }));
                }
              }}
              placeholder="Выберите дату"
              invalid={Boolean(errors.startDate)}
              describedBy={errors.startDate ? 'task-start-error' : undefined}
              dialogLabel="Календарь даты начала задачи"
            />
            {errors.startDate && (
              <p className="form-error" id="task-start-error" role="alert">
                <AlertIcon />
                <span>{errors.startDate}</span>
              </p>
            )}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="task-end">
              Дата окончания
            </label>
            <DatePicker
              id="task-end"
              value={endDate}
              onChange={(iso) => {
                setEndDate(iso);
                if (errors.endDate) setErrors((current) => ({ ...current, endDate: undefined }));
              }}
              placeholder="Выберите дату"
              minDate={startDate || undefined}
              invalid={Boolean(errors.endDate)}
              describedBy={errors.endDate ? 'task-end-error' : undefined}
              dialogLabel="Календарь даты окончания задачи"
            />
            {errors.endDate && (
              <p className="form-error" id="task-end-error" role="alert">
                <AlertIcon />
                <span>{errors.endDate}</span>
              </p>
            )}
          </div>
        </div>

        <div className="form-field">
          <label className="form-label" htmlFor="task-assignee" id="task-assignees-label">
            Исполнители <span className="form-optional">необязательно, можно несколько</span>
          </label>
          {owner ? (
            <div className="task-owner-info" title="Создатель задачи может завершить её">
              <span className="task-owner-info__label">Владелец задачи:</span>
              <span className="task-owner-info__person">
                <UserAvatar account={owner} size="xs" />
                <span>{getAccountDisplayName(owner)}</span>
              </span>
              <span className="task-owner-info__role">{ROLE_LABELS[owner.role]}</span>
            </div>
          ) : null}
          {selectedAssignees.length > 0 ? (
            <div className="task-assignees" id="task-assignees">
              {selectedAssignees.map((account) => (
                <span
                  key={account.id}
                  className="member-pill task-assignee-chip"
                  data-role={account.role}
                  title={`${account.login} — ${ROLE_LABELS[account.role]}`}
                >
                  <UserAvatar account={account} size="xs" />
                  <span className="member-pill__login">{getAccountDisplayName(account)}</span>
                  <span className="member-pill__role">{ROLE_LABELS[account.role]}</span>
                  <button
                    type="button"
                    className="task-assignee-chip__remove"
                    onClick={() => removeAssignee(account.id)}
                    aria-label={`Убрать исполнителя ${getAccountDisplayName(account)}`}
                    title="Убрать исполнителя"
                  >
                    <XIcon />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <select
            id="task-assignee"
            name="task-assignee"
            className="form-input form-select"
            value=""
            disabled={assignees.length === 0}
            onChange={(event) => addAssignee(event.target.value)}
            aria-describedby="task-assignee-hint"
          >
            <option value="">
              {assignees.length === 0
                ? 'Нет участников проекта'
                : selectedAssignees.length > 0
                  ? 'Добавить ещё исполнителя…'
                  : 'Не назначен'}
            </option>
            {assignees.map((account) => (
              <option
                key={account.id}
                value={account.id}
                disabled={assigneeIds.includes(account.id)}
              >
                {getAccountDisplayName(account)} — {ROLE_LABELS[account.role]}
              </option>
            ))}
          </select>
          {assignees.length === 0 ? (
            <p className="form-hint" id="task-assignee-hint">
              В проекте нет привязанных пользователей. Добавьте их в окне «Изменить» проекта —
              после этого их можно будет назначить на задачу.
            </p>
          ) : (
            <p className="form-hint" id="task-assignee-hint">
              На задачу можно назначить только пользователей, привязанных к проекту. Выберите
              участника в списке — можно добавить нескольких.
            </p>
          )}
        </div>

        <label className="checkbox task-completed">
          <input
            id="task-completed"
            name="task-completed"
            type="checkbox"
            checked={completed}
            onChange={(event) => setCompleted(event.target.checked)}
          />
          <span className="checkbox__box" aria-hidden="true">
            <CheckIcon />
          </span>
          <span className="checkbox__label">Задача завершена</span>
        </label>

        <div className="range-field">
          <div className="range-field__head">
            <label className="form-label" htmlFor="task-base-cost">
              Базовая стоимость
            </label>
            <output className="range-value range-value--orange" htmlFor="task-base-cost">
              {baseCost} из 10
            </output>
          </div>
          <input
            id="task-base-cost"
            name="task-base-cost"
            type="range"
            className="range-input range-input--orange"
            min={1}
            max={10}
            step={1}
            value={baseCost}
            onChange={(event) => setBaseCost(Number(event.target.value))}
            aria-valuetext={`${baseCost} из 10`}
            style={{ '--range-progress': `${((baseCost - 1) / 9) * 100}%` } as CSSProperties}
          />
          <div className="range-scale" aria-hidden="true">
            <span>1</span>
            <span>10</span>
          </div>
        </div>

        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary">
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
