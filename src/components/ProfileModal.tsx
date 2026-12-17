import { useState, type FormEvent } from 'react';
import {
  normalizePersonName,
  ROLE_LABELS,
  type AccountOption,
  type ProfileInput,
} from '../lib/auth';
import { AlertIcon } from './icons';
import { AvatarEditor } from './AvatarEditor';
import { Modal } from './Modal';
import {
  PersonNameFields,
  type PersonNameErrors,
  type PersonNameValues,
} from './PersonNameFields';

interface ProfileModalProps {
  account: AccountOption;
  onSave: (profile: ProfileInput) => Promise<string | null>;
  onClose: () => void;
}

export function ProfileModal({ account, onSave, onClose }: ProfileModalProps) {
  const [avatar, setAvatar] = useState<string | null>(account.avatar);
  const [names, setNames] = useState<PersonNameValues>({
    lastName: account.lastName,
    firstName: account.firstName,
    middleName: account.middleName,
  });
  const [errors, setErrors] = useState<PersonNameErrors>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleNameChange = (field: keyof PersonNameValues, value: string) => {
    setNames((current) => ({ ...current, [field]: value }));
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
    if (formError) setFormError('');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const lastName = normalizePersonName(names.lastName);
    const firstName = normalizePersonName(names.firstName);
    const middleName = normalizePersonName(names.middleName);

    const nextErrors: PersonNameErrors = {};
    if (!lastName) nextErrors.lastName = 'Введите фамилию';
    if (!firstName) nextErrors.firstName = 'Введите имя';
    setErrors(nextErrors);

    if (nextErrors.lastName) {
      document.getElementById('profile-last-name')?.focus();
      return;
    }
    if (nextErrors.firstName) {
      document.getElementById('profile-first-name')?.focus();
      return;
    }

    setSaving(true);
    const error = await onSave({ lastName, firstName, middleName, avatar });
    setSaving(false);
    if (error) setFormError(error);
  };

  return (
    <Modal
      title="Профиль пользователя"
      subtitle={`Логин: ${account.login} · ${ROLE_LABELS[account.role]}`}
      onClose={onClose}
    >
      <form className="entity-form" onSubmit={handleSubmit} noValidate>
        <AvatarEditor
          value={avatar}
          onChange={(nextAvatar) => {
            setAvatar(nextAvatar);
            if (formError) setFormError('');
          }}
          login={account.login}
          role={account.role}
          lastName={names.lastName}
          firstName={names.firstName}
          inputId="profile-avatar"
        />

        <PersonNameFields
          idPrefix="profile"
          values={names}
          errors={errors}
          onChange={handleNameChange}
        />

        {formError ? (
          <p className="form-error-banner" role="alert">
            <AlertIcon />
            <span>{formError}</span>
          </p>
        ) : null}

        <p className="form-hint">
          Имя, фамилия и аватар видны в команде проекта, на карточках задач и в списке пользователей.
        </p>

        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? 'Сохранение…' : 'Сохранить профиль'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
