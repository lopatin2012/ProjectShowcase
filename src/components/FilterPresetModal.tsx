import { type FormEvent, useState } from 'react';
import { AlertIcon } from './icons';
import { Modal } from './Modal';

interface FilterPresetModalProps {
  onSave: (name: string) => Promise<string | null>;
  onClose: () => void;
}

export function FilterPresetModal({ onSave, onClose }: FilterPresetModalProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleClose = () => {
    if (saving) return;
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Введите название фильтра');
      return;
    }
    setSaving(true);
    setError('');
    const result = await onSave(trimmed);
    if (result) {
      setError(result);
      setSaving(false);
    }
  };

  return (
    <Modal title="Сохранить фильтр" size="sm" onClose={handleClose}>
      <form className="entity-form filter-preset-form" onSubmit={handleSubmit}>
        <p className="transfer-owner-note">
          Сохраните текущие период, поиск, направления, статусы и исполнителей, чтобы быстро
          вернуться к этой выборке.
        </p>
        <div className="form-field">
          <label className="form-label" htmlFor="filter-preset-name">
            Название фильтра
          </label>
          <input
            id="filter-preset-name"
            name="filter-preset-name"
            type="text"
            className={`form-input${error ? ' is-invalid' : ''}`}
            value={name}
            maxLength={80}
            placeholder="Например, Просроченные проекты"
            data-autofocus
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError('');
            }}
            aria-invalid={Boolean(error)}
          />
        </div>
        {error ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={handleClose} disabled={saving}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? 'Сохранение…' : 'Сохранить фильтр'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
