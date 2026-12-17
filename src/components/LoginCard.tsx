import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  clearRememberedLogin,
  readRememberedLogin,
  writeRememberedLogin,
} from '../lib/auth';
import {
  AlertIcon,
  ArrowRightIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  ShieldIcon,
  UserIcon,
} from './icons';

type View = 'login' | 'recovery';

interface LoginErrors {
  login?: string;
  password?: string;
  form?: string;
}

interface LoginCardProps {
  onLogin: (login: string, password: string, remember: boolean) => Promise<string | null>;
}

export function LoginCard({ onLogin }: LoginCardProps) {
  const [view, setView] = useState<View>('login');

  const [rememberedLogin] = useState(readRememberedLogin);
  const [login, setLogin] = useState(rememberedLogin);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(rememberedLogin.length > 0);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockActive, setCapsLockActive] = useState(false);
  const [errors, setErrors] = useState<LoginErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const loginInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const loginTimerRef = useRef<number | null>(null);
  const focusLoginOnReturnRef = useRef(false);

  useEffect(() => {
    return () => {
      if (loginTimerRef.current !== null) clearTimeout(loginTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (view === 'login' && focusLoginOnReturnRef.current) {
      focusLoginOnReturnRef.current = false;
      loginInputRef.current?.focus();
    }
  }, [view]);

  const handleLoginChange = (event: ChangeEvent<HTMLInputElement>) => {
    setLogin(event.target.value);
    if (errors.login || errors.form) {
      setErrors((current) => ({ ...current, login: undefined, form: undefined }));
    }
  };

  const handlePasswordChange = (event: ChangeEvent<HTMLInputElement>) => {
    setPassword(event.target.value);
    if (errors.password || errors.form) {
      setErrors((current) => ({ ...current, password: undefined, form: undefined }));
    }
  };

  const syncCapsLock = (event: KeyboardEvent<HTMLInputElement>) => {
    setCapsLockActive(event.getModifierState('CapsLock'));
  };

  const handleLoginSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const trimmedLogin = login.trim();
    const nextErrors: LoginErrors = {};

    if (!trimmedLogin) {
      nextErrors.login = 'Введите логин';
    }

    if (!password) {
      nextErrors.password = 'Введите пароль';
    }

    setErrors(nextErrors);

    if (nextErrors.login) {
      loginInputRef.current?.focus();
      return;
    }
    if (nextErrors.password) {
      passwordInputRef.current?.focus();
      return;
    }

    setSubmitting(true);

    const attemptedPassword = password;

    loginTimerRef.current = window.setTimeout(() => {
      loginTimerRef.current = null;
      void (async () => {
        const error = await onLogin(trimmedLogin, attemptedPassword, remember);

        if (error) {
          setSubmitting(false);
          setErrors({ form: error });
          setPassword('');
          setShowPassword(false);
          setCapsLockActive(false);
          window.requestAnimationFrame(() => passwordInputRef.current?.focus());
          return;
        }

        if (remember) writeRememberedLogin(trimmedLogin);
        else clearRememberedLogin();
      })();
    }, 650);
  };

  const openRecovery = () => {
    setErrors({});
    setCapsLockActive(false);
    setView('recovery');
  };

  const returnToLogin = () => {
    focusLoginOnReturnRef.current = true;
    setView('login');
  };

  const passwordInvalid = Boolean(errors.password || errors.form);
  const loginDescribedBy = errors.login ? 'login-error' : undefined;
  const passwordDescribedBy = errors.password
    ? 'password-error'
    : capsLockActive
      ? 'password-caps'
      : errors.form
        ? 'login-form-error'
        : undefined;

  return (
    <section className="login-card" aria-labelledby="login-title">
      <div className="login-card__aura" aria-hidden="true" />

      <div className="login-card__content" key={view}>
        {view === 'login' && (
          <form className="login-form" onSubmit={handleLoginSubmit} noValidate>
            <header className="login-card__header">
              <h1 id="login-title" className="login-card__title">
                Вход в систему
              </h1>
              <p className="login-card__lead">
                Авторизуйтесь, чтобы управлять проектами и задачами отдела.
              </p>
            </header>

            {errors.form ? (
              <p className="form-error-banner login-form__error" id="login-form-error" role="alert">
                <AlertIcon />
                <span>{errors.form}</span>
              </p>
            ) : null}

            <div className="login-form__fields">
              <div className="field">
                <label className="field__label" htmlFor="login">
                  Логин
                </label>
                <div className={`field__control${errors.login ? ' is-invalid' : ''}`}>
                  <UserIcon className="field__icon" />
                  <input
                    ref={loginInputRef}
                    id="login"
                    name="login"
                    type="text"
                    className="field__input"
                    placeholder="Введите логин"
                    value={login}
                    onChange={handleLoginChange}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={submitting}
                    aria-invalid={Boolean(errors.login)}
                    aria-describedby={loginDescribedBy}
                  />
                </div>
                {errors.login && (
                  <p className="field__error" id="login-error" role="alert">
                    <AlertIcon />
                    <span>{errors.login}</span>
                  </p>
                )}
              </div>

              <div className="field">
                <label className="field__label" htmlFor="password">
                  Пароль
                </label>
                <div
                  className={`field__control field__control--password${passwordInvalid ? ' is-invalid' : ''}`}
                >
                  <LockIcon className="field__icon" />
                  <input
                    ref={passwordInputRef}
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    className="field__input"
                    placeholder="Введите пароль"
                    value={password}
                    onChange={handlePasswordChange}
                    onKeyDown={syncCapsLock}
                    onKeyUp={syncCapsLock}
                    onBlur={() => setCapsLockActive(false)}
                    autoComplete="current-password"
                    disabled={submitting}
                    aria-invalid={passwordInvalid}
                    aria-describedby={passwordDescribedBy}
                  />
                  <button
                    type="button"
                    className="field__toggle"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                    aria-pressed={showPassword}
                    disabled={submitting}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
                {errors.password ? (
                  <p className="field__error" id="password-error" role="alert">
                    <AlertIcon />
                    <span>{errors.password}</span>
                  </p>
                ) : capsLockActive ? (
                  <p className="field__hint" id="password-caps">
                    <AlertIcon />
                    <span>Caps Lock включён</span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="login-form__options">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  disabled={submitting}
                />
                <span className="checkbox__box" aria-hidden="true">
                  <CheckIcon />
                </span>
                <span className="checkbox__label">Запомнить меня</span>
              </label>

              <button type="button" className="text-link" onClick={openRecovery}>
                Забыли пароль?
              </button>
            </div>

            <button
              type="submit"
              className="primary-button"
              disabled={submitting}
              aria-busy={submitting}
            >
              <span className="primary-button__label">
                {submitting ? 'Проверяем данные…' : 'Войти'}
              </span>
              {submitting ? (
                <span className="spinner" aria-hidden="true" />
              ) : (
                <ArrowRightIcon className="primary-button__icon" />
              )}
            </button>
          </form>
        )}

        {view === 'recovery' && (
          <div className="login-card__status">
            <span className="status-mark" aria-hidden="true">
              <ShieldIcon />
            </span>
            <span className="eyebrow eyebrow--plain">Восстановление доступа</span>
            <h1 id="login-title" className="login-card__title">
              Забыли пароль?
            </h1>
            <p className="login-card__lead">
              Если доступ утерян, обратитесь к администратору: он может сбросить пароль
              пользователя в разделе «Админка» → «Пользователи» → «Изменить пользователя».
              Собственный пароль можно сменить в профиле в шапке приложения. Восстановление по
              почте пока не подключено.
            </p>
            <button
              type="button"
              className="primary-button primary-button--spaced"
              onClick={returnToLogin}
            >
              <span className="primary-button__label">Вернуться ко входу</span>
              <ArrowRightIcon className="primary-button__icon" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
