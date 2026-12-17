import { useState, type FormEvent } from 'react';
import {
  ASSIGNABLE_ROLES,
  normalizePersonName,
  ROLE_LABELS,
  updateUserByAdmin,
  type AssignableRole,
  type UserRecord,
} from '../lib/auth';
import { AlertIcon } from './icons';
import { AvatarEditor } from './AvatarEditor';
import { Modal } from './Modal';
import {
  PersonNameFields,
  type PersonNameErrors,
  type PersonNameValues,
} from './PersonNameFields';

interface UserEditModalProps {
  user: UserRecord;
  onSaved: () => void | Promise<void>;
  onClose: () => void;
}

export function UserEditModal({ user, onSaved, onClose }: UserEditModalProps) {
  const [avatar, setAvatar] = useState<string | null>(user.avatar);
  const [role, setRole] = useState<AssignableRole>(user.role);
  const [names, setNames] = useState<PersonNameValues>({
    lastName: user.lastName,
    firstName: user.firstName,
    middleName: user.middleName,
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
      document.getElementById('user-edit-last-name')?.focus();
      return;
    }
    if (nextErrors.firstName) {
      document.getElementById('user-edit-first-name')?.focus();
      return;
    }

    setSaving(true);
    const result = await updateUserByAdmin(user.id, { lastName, firstName, middleName, avatar, role });
    setSaving(false);
    if (!result.ok) {
      setFormError(result.error ?? 'Не удалось сохранить пользователя');
      return;
    }
    await onSaved();
  };

  return (
    <Modal
      title="Редактирование пользователя"
      subtitle={`Логин: ${user.login}. Здесь можно изменить ФИО, роль и аватар.`}
      onClose={onClose}
    >
      <form className="entity-form" onSubmit={handleSubmit} noValidate>
        <AvatarEditor
          value={avatar}
          onChange={(nextAvatar) => {
            setAvatar(nextAvatar);
            if (formError) setFormError('');
          }}
          login={user.login}
          role={role}
          lastName={names.lastName}
          firstName={names.firstName}
          inputId="user-edit-avatar"
        />

        <PersonNameFields
          idPrefix="user-edit"
          values={names}
          errors={errors}
          onChange={handleNameChange}
        />

        <div className="form-field">
          <label className="form-label" htmlFor="user-edit-role">
            Роль
          </label>
          <select
            id="user-edit-role"
            name="user-edit-role"
            className="form-input form-select"
            value={role}
            onChange={(event) => setRole(event.target.value as AssignableRole)}
          >
            {ASSIGNABLE_ROLES.map((roleOption) => (
              <option key={roleOption} value={roleOption}>
                {ROLE_LABELS[roleOption]}
              </option>
            ))}
          </select>
        </div>

        {formError ? (
          <p className="form-error-banner" role="alert">
            <AlertIcon />
            <span>{formError}</span>
          </p>
        ) : null}

        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? 'Сохранение…' : 'Сохранить изменения'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
