import { type FormEvent, useState } from 'react';
import { type AccountOption, getAccountDisplayName, ROLE_LABELS } from '../lib/auth';
import { AlertIcon, TransferIcon } from './icons';
import { Modal } from './Modal';

interface TransferOwnerModalProps {
  projectName: string;
  currentOwnerId: string;
  accounts: readonly AccountOption[];
  onConfirm: (newOwnerId: string) => Promise<string | null>;
  onClose: () => void;
}

export function TransferOwnerModal({
  projectName,
  currentOwnerId,
  accounts,
  onConfirm,
  onClose,
}: TransferOwnerModalProps) {
  const candidates = accounts.filter((account) => account.id !== currentOwnerId);
  const [newOwnerId, setNewOwnerId] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const selectedAccount = candidates.find((account) => account.id === newOwnerId) ?? null;
  const canSubmit = Boolean(newOwnerId) && !submitting;

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newOwnerId) {
      setError('Выберите пользователя, которому нужно передать права');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const errorMessage = await onConfirm(newOwnerId);
      if (errorMessage) {
        setError(errorMessage);
        setSubmitting(false);
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : 'Не удалось передать права владения',
      );
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Передать права владения" size="sm" onClose={handleClose}>
      <form className="entity-form transfer-owner-form" onSubmit={handleSubmit}>
        <p className="transfer-owner-note">
          Проект «<strong>{projectName}</strong>». Выберите пользователя, который станет новым
          автором проекта.
        </p>
        <p className="transfer-owner-hint">
          Новый автор сможет редактировать и завершать проект, а также передать права дальше. Вы
          останетесь участником проекта.
        </p>

        {candidates.length === 0 ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>Нет других пользователей, которым можно передать права.</span>
          </p>
        ) : (
          <div className="form-field">
            <label className="form-label" htmlFor="transfer-owner">
              Новый автор проекта
            </label>
            <select
              id="transfer-owner"
              name="transfer-owner"
              className="form-input form-select"
              value={newOwnerId}
              disabled={submitting}
              data-autofocus
              onChange={(event) => {
                setNewOwnerId(event.target.value);
                if (error) setError('');
              }}
            >
              <option value="">Выберите пользователя…</option>
              {candidates.map((account) => (
                <option key={account.id} value={account.id}>
                  {getAccountDisplayName(account)} — {ROLE_LABELS[account.role]} ({account.login})
                </option>
              ))}
            </select>
          </div>
        )}

        {selectedAccount ? (
          <div className="transfer-owner-selected">
            <span className="transfer-owner-selected__icon" aria-hidden="true">
              <TransferIcon />
            </span>
            <span>
              Новый автор:{' '}
              <strong>
                {getAccountDisplayName(selectedAccount)} · {ROLE_LABELS[selectedAccount.role]}
              </strong>
            </span>
          </div>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}

        <div className="modal__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={handleClose}
            disabled={submitting}
          >
            Отмена
          </button>
          <button
            type="submit"
            className="btn btn--primary transfer-owner-submit"
            disabled={!canSubmit}
          >
            {submitting ? 'Передача…' : 'Передать права'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
