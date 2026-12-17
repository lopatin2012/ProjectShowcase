import { type FormEvent, useState } from 'react';
import {
  ASSIGNABLE_ROLES,
  type AssignableRole,
  normalizeEmail,
  normalizePersonName,
  ROLE_LABELS,
  type UserRecord,
  updateUserByAdmin,
  validateEmail,
} from '../lib/auth';
import { AvatarEditor } from './AvatarEditor';
import { AlertIcon } from './icons';
import { Modal } from './Modal';
import { type PersonNameErrors, PersonNameFields, type PersonNameValues } from './PersonNameFields';

interface UserEditModalProps {
  user: UserRecord;
  onSaved: (info?: { passwordChanged: boolean }) => void | Promise<void>;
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
  const [email, setEmail] = useState(user.email ?? '');
  const [newPassword, setNewPassword] = useState('');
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

    const normalizedEmail = normalizeEmail(email);
    const emailError = validateEmail(normalizedEmail);
    if (emailError) {
      setFormError(emailError);
      document.getElementById('user-edit-email')?.focus();
      return;
    }

    if (newPassword && newPassword.length < 8) {
      setFormError('Пароль должен содержать минимум 8 символов');
      document.getElementById('user-edit-password')?.focus();
      return;
    }

    setSaving(true);
    const result = await updateUserByAdmin(user.id, {
      lastName,
      firstName,
      middleName,
      email: normalizedEmail,
      avatar,
      role,
      ...(newPassword ? { password: newPassword } : {}),
    });
    setSaving(false);
    if (!result.ok) {
      setFormError(result.error ?? 'Не удалось сохранить пользователя');
      return;
    }
    await onSaved({ passwordChanged: Boolean(newPassword) });
  };

  return (
    <Modal
      title="Редактирование пользователя"
      subtitle={`Логин: ${user.login}. Здесь можно изменить ФИО, роль, аватар и сбросить пароль.`}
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
          <label className="form-label" htmlFor="user-edit-email">
            Email <span className="form-optional">для уведомлений, необязательно</span>
          </label>
          <input
            id="user-edit-email"
            name="user-edit-email"
            type="email"
            className="form-input"
            placeholder="name@example.com"
            value={email}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => {
              setEmail(event.target.value);
              if (formError) setFormError('');
            }}
          />
        </div>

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

        <div className="form-field">
          <label className="form-label" htmlFor="user-edit-password">
            Сброс пароля <span className="form-optional">необязательно</span>
          </label>
          <input
            id="user-edit-password"
            name="user-edit-password"
            type="password"
            className={`form-input${formError && /парол/i.test(formError) ? ' is-invalid' : ''}`}
            placeholder="Новый пароль, минимум 8 символов"
            value={newPassword}
            autoComplete="new-password"
            onChange={(event) => {
              setNewPassword(event.target.value);
              if (formError) setFormError('');
            }}
          />
          <p className="form-hint">
            Оставьте поле пустым, чтобы не менять пароль. После сброса пользователь выйдет из всех
            сессий и сможет войти с новым паролем.
          </p>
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
