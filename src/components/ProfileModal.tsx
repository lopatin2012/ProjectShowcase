import { type FormEvent, useState } from 'react';
import {
  type AccountOption,
  normalizeEmail,
  normalizePersonName,
  type ProfileInput,
  ROLE_LABELS,
  validateEmail,
} from '../lib/auth';
import { AvatarEditor } from './AvatarEditor';
import { AlertIcon } from './icons';
import { Modal } from './Modal';
import { type PersonNameErrors, PersonNameFields, type PersonNameValues } from './PersonNameFields';

interface ProfileModalProps {
  account: AccountOption;
  onSave: (profile: ProfileInput) => Promise<string | null>;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<string | null>;
  onClose: () => void;
}

export function ProfileModal({ account, onSave, onChangePassword, onClose }: ProfileModalProps) {
  const [avatar, setAvatar] = useState<string | null>(account.avatar);
  const [names, setNames] = useState<PersonNameValues>({
    lastName: account.lastName,
    firstName: account.firstName,
    middleName: account.middleName,
  });
  const [email, setEmail] = useState(account.email ?? '');
  const [errors, setErrors] = useState<PersonNameErrors>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);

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
    const normalizedEmail = normalizeEmail(email);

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
    const emailError = validateEmail(normalizedEmail);
    if (emailError) {
      setFormError(emailError);
      document.getElementById('profile-email')?.focus();
      return;
    }

    setSaving(true);
    const error = await onSave({
      lastName,
      firstName,
      middleName,
      email: normalizedEmail,
      avatar,
    });
    setSaving(false);
    if (error) setFormError(error);
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (passwordSaving) return;
    setPasswordError('');
    setPasswordSuccess('');

    if (!currentPassword) {
      setPasswordError('Введите текущий пароль');
      document.getElementById('profile-current-password')?.focus();
      return;
    }
    if (!newPassword) {
      setPasswordError('Введите новый пароль');
      document.getElementById('profile-new-password')?.focus();
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('Новый пароль должен содержать минимум 8 символов');
      document.getElementById('profile-new-password')?.focus();
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Пароли не совпадают');
      document.getElementById('profile-confirm-password')?.focus();
      return;
    }

    setPasswordSaving(true);
    const error = await onChangePassword(currentPassword, newPassword);
    setPasswordSaving(false);
    if (error) {
      setPasswordError(error);
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordSuccess('Пароль изменён. Остальные сессии завершены.');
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

        <div className="form-field">
          <label className="form-label" htmlFor="profile-email">
            Email <span className="form-optional">для уведомлений, необязательно</span>
          </label>
          <input
            id="profile-email"
            name="profile-email"
            type="email"
            className="form-input"
            placeholder="name@example.com"
            value={email}
            maxLength={120}
            autoComplete="email"
            onChange={(event) => {
              setEmail(event.target.value);
              if (formError) setFormError('');
            }}
          />
        </div>

        {formError ? (
          <p className="form-error-banner" role="alert">
            <AlertIcon />
            <span>{formError}</span>
          </p>
        ) : null}

        <p className="form-hint">
          Имя, фамилия и аватар видны в команде проекта, на карточках задач и в списке
          пользователей.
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

      <form
        className="entity-form profile-password-form"
        onSubmit={handlePasswordSubmit}
        noValidate
      >
        <div className="profile-password-form__head">
          <h3 className="profile-password-form__title">Смена пароля</h3>
          <p className="profile-password-form__subtitle">
            Минимум 8 символов. После смены пароля остальные сессии завершаются.
          </p>
        </div>

        <div className="form-field">
          <label className="form-label" htmlFor="profile-current-password">
            Текущий пароль
          </label>
          <input
            id="profile-current-password"
            name="profile-current-password"
            type="password"
            className="form-input"
            placeholder="Введите текущий пароль"
            value={currentPassword}
            autoComplete="current-password"
            onChange={(event) => {
              setCurrentPassword(event.target.value);
              if (passwordError) setPasswordError('');
              if (passwordSuccess) setPasswordSuccess('');
            }}
          />
        </div>

        <div className="form-row">
          <div className="form-field">
            <label className="form-label" htmlFor="profile-new-password">
              Новый пароль
            </label>
            <input
              id="profile-new-password"
              name="profile-new-password"
              type="password"
              className="form-input"
              placeholder="Минимум 8 символов"
              value={newPassword}
              autoComplete="new-password"
              onChange={(event) => {
                setNewPassword(event.target.value);
                if (passwordError) setPasswordError('');
                if (passwordSuccess) setPasswordSuccess('');
              }}
            />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="profile-confirm-password">
              Повторите новый пароль
            </label>
            <input
              id="profile-confirm-password"
              name="profile-confirm-password"
              type="password"
              className="form-input"
              placeholder="Ещё раз"
              value={confirmPassword}
              autoComplete="new-password"
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                if (passwordError) setPasswordError('');
                if (passwordSuccess) setPasswordSuccess('');
              }}
            />
          </div>
        </div>

        {passwordError ? (
          <p className="form-error-banner" role="alert">
            <AlertIcon />
            <span>{passwordError}</span>
          </p>
        ) : null}

        {passwordSuccess ? (
          <p className="form-success-banner" role="status">
            <span>{passwordSuccess}</span>
          </p>
        ) : null}

        <div className="modal__actions">
          <button type="submit" className="btn btn--primary" disabled={passwordSaving}>
            {passwordSaving ? 'Сохранение…' : 'Изменить пароль'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
