import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { formatDurationLabel, getDurationDays, getTodayAnchor } from '../data/projects';
import { type AccountOption, getAccountDisplayName, ROLE_LABELS } from '../lib/auth';
import {
  type DirectionRecord,
  getDirectionAccent,
  isDirectionNameTaken,
  MAX_DIRECTION_NAME_LENGTH,
  normalizeDirectionName,
  pickNextDirectionColorId,
} from '../lib/directionsStore';
import { type ProjectInput, type ProjectRecord, toLocalIsoDate } from '../lib/projectsStore';
import { DatePicker } from './DatePicker';
import { DirectionColorPicker } from './DirectionColorPicker';
import { AlertIcon, CheckIcon, PlusIcon } from './icons';
import { Modal } from './Modal';
import { UserAvatar } from './UserAvatar';

interface ProjectFormModalProps {
  mode: 'create' | 'edit';
  initial?: ProjectRecord;
  directions: DirectionRecord[];
  accounts: AccountOption[];
  /** The account that creates the project — linked to it automatically. */
  currentAccountId: string;
  /** Only administrator can assign another owner. */
  viewerIsAdmin: boolean;
  canCreateDirection: boolean;
  onCreateDirection: (name: string, colorId: string) => Promise<DirectionRecord>;
  onSave: (data: ProjectInput) => void | Promise<void>;
  onClose: () => void;
}

interface FormErrors {
  name?: string;
  categoryId?: string;
  startDate?: string;
  endDate?: string;
  importance?: string;
}

function formatCoefficient(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}

export function ProjectFormModal({
  mode,
  initial,
  directions,
  accounts,
  currentAccountId,
  viewerIsAdmin,
  canCreateDirection,
  onCreateDirection,
  onSave,
  onClose,
}: ProjectFormModalProps) {
  const initialCategoryId =
    initial?.categoryId && directions.some((direction) => direction.id === initial.categoryId)
      ? initial.categoryId
      : (directions[0]?.id ?? '');

  const [name, setName] = useState(initial?.name ?? '');
  const [customer, setCustomer] = useState(initial?.customer ?? '');
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [startDate, setStartDate] = useState(initial?.startDate ?? toLocalIsoDate());
  const [endDate, setEndDate] = useState(initial?.endDate ?? '');
  const [importance, setImportance] = useState(initial?.importance ?? 5);
  const [memberIds, setMemberIds] = useState<string[]>(() => {
    const knownIds = new Set(accounts.map((account) => account.id));
    const initialIds = (initial?.memberIds ?? []).filter((id) => knownIds.has(id));
    if (mode === 'create' && !initialIds.includes(currentAccountId)) {
      return [currentAccountId, ...initialIds];
    }
    return initialIds;
  });
  const [ownerId, setOwnerId] = useState(() => {
    if (!viewerIsAdmin) {
      if (mode === 'edit' && initial?.ownerId) return initial.ownerId;
      return currentAccountId;
    }
    if (initial?.ownerId && accounts.some((account) => account.id === initial.ownerId)) {
      return initial.ownerId;
    }
    if (accounts.some((account) => account.id === currentAccountId)) return currentAccountId;
    return accounts[0]?.id ?? currentAccountId;
  });
  const [errors, setErrors] = useState<FormErrors>({});

  const toggleMember = (accountId: string) => {
    if (mode === 'create' && accountId === currentAccountId) return;
    setMemberIds((current) =>
      current.includes(accountId)
        ? current.filter((id) => id !== accountId)
        : [...current, accountId],
    );
  };

  const handleOwnerChange = (accountId: string) => {
    if (!viewerIsAdmin) return;
    setOwnerId(accountId);
    setMemberIds((current) => (current.includes(accountId) ? current : [...current, accountId]));
  };

  const [addingDirection, setAddingDirection] = useState(
    directions.length === 0 && canCreateDirection,
  );
  const [addingDirectionBusy, setAddingDirectionBusy] = useState(false);
  const [newDirectionName, setNewDirectionName] = useState('');
  const [newDirectionColorId, setNewDirectionColorId] = useState(() =>
    pickNextDirectionColorId(directions),
  );
  const [newDirectionError, setNewDirectionError] = useState('');

  useEffect(() => {
    if (!addingDirection) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById('new-direction-name')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [addingDirection]);

  const preview = useMemo(() => {
    if (!startDate) return null;
    if (endDate && endDate < startDate) return null;
    const todayAnchor = getTodayAnchor();
    return {
      days: getDurationDays({ startDate, endDate: endDate || null }, todayAnchor),
    };
  }, [startDate, endDate]);

  const openDirectionCreator = () => {
    if (!canCreateDirection) return;
    setNewDirectionName('');
    setNewDirectionError('');
    setNewDirectionColorId(pickNextDirectionColorId(directions));
    setAddingDirection(true);
  };

  const closeDirectionCreator = () => {
    setAddingDirection(false);
    setNewDirectionError('');
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.category-chip--add')?.focus();
    });
  };

  const handleAddDirection = async () => {
    if (addingDirectionBusy) return;
    const trimmed = normalizeDirectionName(newDirectionName);

    if (!trimmed) {
      setNewDirectionError('Введите название направления');
      document.getElementById('new-direction-name')?.focus();
      return;
    }
    if (isDirectionNameTaken(directions, trimmed)) {
      setNewDirectionError('Такое направление уже есть');
      document.getElementById('new-direction-name')?.focus();
      return;
    }

    setAddingDirectionBusy(true);
    try {
      const direction = await onCreateDirection(trimmed, newDirectionColorId);
      setCategoryId(direction.id);
      setAddingDirection(false);
      setNewDirectionName('');
      setNewDirectionError('');
      if (errors.categoryId) {
        setErrors((current) => ({ ...current, categoryId: undefined }));
      }
    } catch (error) {
      setNewDirectionError(
        error instanceof Error ? error.message : 'Не удалось добавить направление',
      );
    } finally {
      setAddingDirectionBusy(false);
    }
  };

  const handleDirectionKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void handleAddDirection();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDirectionCreator();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const nextErrors: FormErrors = {};
    const trimmedName = name.trim();

    if (!trimmedName) {
      nextErrors.name = 'Введите название проекта';
    }
    if (!categoryId || !directions.some((direction) => direction.id === categoryId)) {
      nextErrors.categoryId =
        directions.length === 0
          ? 'Сначала добавьте хотя бы одно направление'
          : 'Выберите направление проекта';
    }
    if (!startDate) {
      nextErrors.startDate = 'Укажите дату начала';
    }
    if (endDate && startDate && endDate < startDate) {
      nextErrors.endDate = 'Дата завершения не может быть раньше даты начала';
    }
    if (!Number.isFinite(importance) || importance < 1 || importance > 10) {
      nextErrors.importance = 'Значение должно быть от 1 до 10';
    }

    setErrors(nextErrors);

    if (nextErrors.name) {
      document.getElementById('project-name')?.focus();
      return;
    }
    if (nextErrors.categoryId) {
      if (addingDirection) {
        document.getElementById('new-direction-name')?.focus();
      } else {
        document.querySelector<HTMLElement>('.category-picker .category-chip')?.focus();
      }
      return;
    }
    if (nextErrors.startDate) {
      document.getElementById('project-start')?.focus();
      return;
    }
    if (nextErrors.endDate) {
      document.getElementById('project-end')?.focus();
      return;
    }
    if (nextErrors.importance) {
      document.getElementById('project-importance')?.focus();
      return;
    }

    const nextOwnerId = accounts.some((account) => account.id === ownerId)
      ? ownerId
      : (accounts[0]?.id ?? currentAccountId);
    const nextMemberIds = accounts
      .filter((account) => memberIds.includes(account.id))
      .map((account) => account.id);
    if (nextOwnerId && !nextMemberIds.includes(nextOwnerId)) {
      nextMemberIds.unshift(nextOwnerId);
    }
    if (mode === 'create' && !nextMemberIds.includes(currentAccountId)) {
      nextMemberIds.unshift(currentAccountId);
    }

    onSave({
      name: trimmedName,
      categoryId,
      description: description.trim(),
      startDate,
      endDate: endDate || null,
      importance: Math.round(importance * 10) / 10,
      ownerId: nextOwnerId,
      customer: customer.trim(),
      memberIds: nextMemberIds,
    });
  };

  return (
    <Modal
      title={mode === 'create' ? 'Новый проект' : 'Редактирование проекта'}
      subtitle="Проект попадёт в блок направления. Сумма считается по задачам."
      className="modal--project"
      onClose={onClose}
    >
      <form className="entity-form project-form" onSubmit={handleSubmit} noValidate>
        <div className="form-row form-row--name-customer">
          <div className="form-field">
            <label className="form-label" htmlFor="project-name">
              Название проекта
            </label>
            <input
              id="project-name"
              name="project-name"
              type="text"
              className={`form-input${errors.name ? ' is-invalid' : ''}`}
              placeholder="Например, Единый портал самообслуживания"
              value={name}
              maxLength={120}
              onChange={(event) => {
                setName(event.target.value);
                if (errors.name) setErrors((current) => ({ ...current, name: undefined }));
              }}
              data-autofocus={!addingDirection ? true : undefined}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'project-name-error' : undefined}
            />
            {errors.name && (
              <p className="form-error" id="project-name-error" role="alert">
                <AlertIcon />
                <span>{errors.name}</span>
              </p>
            )}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="project-customer">
              Заказчик <span className="form-optional">необязательно</span>
            </label>
            <input
              id="project-customer"
              name="project-customer"
              type="text"
              className="form-input"
              placeholder="Например, Департамент продаж"
              value={customer}
              maxLength={120}
              onChange={(event) => setCustomer(event.target.value)}
            />
          </div>
        </div>

        <div className="form-field">
          <span className="form-label" id="project-category-label">
            Направление
          </span>

          {directions.length > 0 ? (
            <div
              className="category-picker"
              role="radiogroup"
              aria-labelledby="project-category-label"
            >
              {directions.map((direction) => {
                const selected = direction.id === categoryId;
                const color = getDirectionAccent(direction.colorId);
                return (
                  <button
                    key={direction.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`category-chip${selected ? ' is-selected' : ''}`}
                    style={{ '--cat-color': color } as CSSProperties}
                    onClick={() => {
                      setCategoryId(direction.id);
                      if (errors.categoryId) {
                        setErrors((current) => ({ ...current, categoryId: undefined }));
                      }
                    }}
                  >
                    <span className="category-chip__dot" aria-hidden="true" />
                    <span>{direction.name}</span>
                  </button>
                );
              })}

              {!addingDirection && canCreateDirection ? (
                <button
                  type="button"
                  className="category-chip category-chip--add"
                  onClick={openDirectionCreator}
                >
                  <PlusIcon />
                  <span>Своё направление</span>
                </button>
              ) : null}
            </div>
          ) : !addingDirection && canCreateDirection ? (
            <div className="category-empty">
              <span>Направлений пока нет — добавьте первое.</span>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={openDirectionCreator}
              >
                <PlusIcon />
                <span>Добавить направление</span>
              </button>
            </div>
          ) : !addingDirection ? (
            <div className="category-empty">
              <span>
                Направлений пока нет — попросите администратора или разработчика создать
                направление.
              </span>
            </div>
          ) : null}

          {addingDirection && canCreateDirection ? (
            <div className="direction-creator" role="group" aria-label="Новое направление">
              {directions.length === 0 ? (
                <p className="direction-creator__hint">
                  Укажите своё первое направление — проект попадёт в его блок на витрине.
                </p>
              ) : null}

              <div className="direction-creator__row">
                <input
                  id="new-direction-name"
                  name="new-direction-name"
                  type="text"
                  className={`form-input${newDirectionError ? ' is-invalid' : ''}`}
                  placeholder="Например, Маркетинг"
                  value={newDirectionName}
                  maxLength={MAX_DIRECTION_NAME_LENGTH}
                  onChange={(event) => {
                    setNewDirectionName(event.target.value);
                    if (newDirectionError) setNewDirectionError('');
                  }}
                  onKeyDown={handleDirectionKeyDown}
                  data-autofocus={addingDirection ? true : undefined}
                  aria-label="Название нового направления"
                  aria-invalid={Boolean(newDirectionError)}
                  aria-describedby={newDirectionError ? 'new-direction-error' : undefined}
                />
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => void handleAddDirection()}
                  disabled={addingDirectionBusy}
                >
                  Добавить
                </button>
                {directions.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={closeDirectionCreator}
                  >
                    Отмена
                  </button>
                ) : null}
              </div>

              <div className="direction-creator__palette">
                <span className="form-hint">Цвет блока на витрине</span>
                <DirectionColorPicker
                  value={newDirectionColorId}
                  onChange={setNewDirectionColorId}
                  label="Цвет нового направления"
                />
              </div>

              {newDirectionError ? (
                <p className="form-error" id="new-direction-error" role="alert">
                  <AlertIcon />
                  <span>{newDirectionError}</span>
                </p>
              ) : null}
            </div>
          ) : null}

          {errors.categoryId ? (
            <p className="form-error" role="alert">
              <AlertIcon />
              <span>{errors.categoryId}</span>
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <div className="project-members-head">
            <span className="form-label" id="project-members-label">
              Пользователи проекта <span className="form-optional">необязательно</span>
            </span>
            {accounts.length > 0 ? (
              <label
                className="project-owner-inline"
                htmlFor="project-owner"
                title={
                  viewerIsAdmin
                    ? 'Автор может завершать проект, переносить сроки и передавать права'
                    : 'Сменить автора в форме может только администратор; автор может передать права на странице проекта'
                }
              >
                <span className="project-owner-inline__label">Автор:</span>
                <select
                  id="project-owner"
                  name="project-owner"
                  className="form-input form-select project-owner-select"
                  value={ownerId}
                  disabled={!viewerIsAdmin}
                  onChange={(event) => handleOwnerChange(event.target.value)}
                >
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {getAccountDisplayName(account)} — {ROLE_LABELS[account.role]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          {accounts.length > 0 ? (
            <div className="member-picker" role="group" aria-labelledby="project-members-label">
              {accounts.map((account) => {
                const selected = memberIds.includes(account.id);
                const lockedCreator = mode === 'create' && account.id === currentAccountId;
                return (
                  <button
                    key={account.id}
                    type="button"
                    className={`member-chip${selected ? ' is-selected' : ''}${lockedCreator ? ' is-locked' : ''}`}
                    aria-pressed={selected}
                    data-role={account.role}
                    title={
                      lockedCreator
                        ? 'Вы автоматически привязаны к создаваемому проекту'
                        : undefined
                    }
                    onClick={() => toggleMember(account.id)}
                  >
                    <span className="member-chip__avatar">
                      <UserAvatar account={account} size="sm" />
                      {selected ? (
                        <span className="member-chip__check" aria-hidden="true">
                          <CheckIcon />
                        </span>
                      ) : null}
                    </span>
                    <span className="member-chip__login">{getAccountDisplayName(account)}</span>
                    <span className="member-chip__role">{ROLE_LABELS[account.role]}</span>
                    {lockedCreator ? <span className="member-chip__you">вы</span> : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="form-hint">Пользователей пока нет — создайте их в «Админке».</p>
          )}
          <p className="form-hint">
            {mode === 'create'
              ? 'Вы автоматически привязаны к проекту. Владелец может завершить его.'
              : 'Владелец может завершить проект, отмеченные — исполнители задач.'}
          </p>
        </div>

        <div className="form-field">
          <label className="form-label" htmlFor="project-description">
            Описание <span className="form-optional">необязательно</span>
          </label>
          <textarea
            id="project-description"
            name="project-description"
            className="form-textarea"
            rows={2}
            maxLength={600}
            placeholder="Кратко о цели и результате проекта"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        <div className="form-row form-row--dates">
          <div className="form-field">
            <label className="form-label" htmlFor="project-start">
              Дата начала
            </label>
            <DatePicker
              id="project-start"
              value={startDate}
              onChange={(iso) => {
                setStartDate(iso);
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
              describedBy={errors.startDate ? 'project-start-error' : undefined}
              dialogLabel="Календарь даты начала"
            />
            {errors.startDate && (
              <p className="form-error" id="project-start-error" role="alert">
                <AlertIcon />
                <span>{errors.startDate}</span>
              </p>
            )}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="project-end">
              Дата завершения <span className="form-optional">необязательно</span>
            </label>
            <DatePicker
              id="project-end"
              value={endDate}
              onChange={(iso) => {
                setEndDate(iso);
                if (errors.endDate) setErrors((current) => ({ ...current, endDate: undefined }));
              }}
              placeholder="Проект идёт"
              minDate={startDate || undefined}
              clearable
              invalid={Boolean(errors.endDate)}
              describedBy={errors.endDate ? 'project-end-error' : 'project-end-hint'}
              dialogLabel="Календарь даты завершения"
            />
            {errors.endDate ? (
              <p className="form-error" id="project-end-error" role="alert">
                <AlertIcon />
                <span>{errors.endDate}</span>
              </p>
            ) : (
              <p className="form-hint" id="project-end-hint">
                Пусто — проект идёт, будет «по н.в.»
              </p>
            )}
          </div>
        </div>

        <div className="range-field">
          <div className="range-field__head">
            <label className="form-label" htmlFor="project-importance">
              Коэффициент важности
            </label>
            <output className="range-value" htmlFor="project-importance">
              {formatCoefficient(importance)} из 10
            </output>
          </div>
          <input
            id="project-importance"
            name="project-importance"
            type="range"
            className="range-input"
            min={1}
            max={10}
            step={0.1}
            value={importance}
            onChange={(event) => {
              setImportance(Number(event.target.value));
              if (errors.importance) {
                setErrors((current) => ({ ...current, importance: undefined }));
              }
            }}
            aria-valuetext={`${formatCoefficient(importance)} из 10`}
            style={{ '--range-progress': `${((importance - 1) / 9) * 100}%` } as CSSProperties}
          />
          <div className="range-scale" aria-hidden="true">
            <span>1</span>
            <span>10</span>
          </div>
          {errors.importance && (
            <p className="form-error" role="alert">
              <AlertIcon />
              <span>{errors.importance}</span>
            </p>
          )}
        </div>

        {preview && (
          <div className="form-preview form-preview--stacked" aria-live="polite">
            <span>
              Длительность: <strong>{formatDurationLabel(preview.days)}</strong>
            </span>
            <span>
              Расчётная сумма: <strong>по задачам</strong>
            </span>
          </div>
        )}

        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary">
            {mode === 'create' ? 'Создать проект' : 'Сохранить изменения'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
