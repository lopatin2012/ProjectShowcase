import { type ChangeEvent, useRef, useState } from 'react';
import type { UserRole } from '../lib/auth';
import { AVATAR_ACCEPT, fileToAvatarDataUrl } from '../lib/avatar';
import { AlertIcon } from './icons';
import { UserAvatar } from './UserAvatar';

interface AvatarEditorProps {
  value: string | null;
  onChange: (value: string | null) => void;
  login: string;
  role: UserRole;
  lastName: string;
  firstName: string;
  inputId: string;
}

export function AvatarEditor({
  value,
  onChange,
  login,
  role,
  lastName,
  firstName,
  inputId,
}: AvatarEditorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError('');
    setProcessing(true);
    const result = await fileToAvatarDataUrl(file);
    setProcessing(false);

    if (!result.ok || !result.dataUrl) {
      setError(result.error ?? 'Не удалось загрузить изображение');
      return;
    }
    onChange(result.dataUrl);
  };

  return (
    <div className="avatar-editor">
      <span className="avatar-editor__preview">
        <UserAvatar
          account={{
            login: login.trim() || 'user',
            role,
            lastName,
            firstName,
            middleName: '',
            avatar: value,
          }}
          size="lg"
        />
      </span>

      <div className="avatar-editor__controls">
        <span className="form-label">Аватар пользователя</span>
        <div className="avatar-editor__buttons">
          <input
            ref={inputRef}
            id={inputId}
            name={inputId}
            type="file"
            className="avatar-editor__input"
            aria-label="Загрузить аватар пользователя"
            accept={AVATAR_ACCEPT}
            onChange={handleFileChange}
            tabIndex={-1}
          />
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => inputRef.current?.click()}
            disabled={processing}
          >
            {processing ? 'Обработка…' : value ? 'Изменить фото' : 'Загрузить фото'}
          </button>
          {value ? (
            <button
              type="button"
              className="btn btn--danger-ghost btn--sm"
              onClick={() => {
                setError('');
                onChange(null);
              }}
              disabled={processing}
            >
              Удалить
            </button>
          ) : null}
        </div>
        <p className="form-hint">PNG, JPG, WebP или GIF до 8 МБ. Фото обрежется до квадрата.</p>
        {error ? (
          <p className="form-error" role="alert">
            <AlertIcon />
            <span>{error}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
