import { AlertIcon } from './icons';

export interface PersonNameValues {
  lastName: string;
  firstName: string;
  middleName: string;
}

export interface PersonNameErrors {
  lastName?: string;
  firstName?: string;
  middleName?: string;
}

interface PersonNameFieldsProps {
  idPrefix: string;
  values: PersonNameValues;
  errors?: PersonNameErrors;
  onChange: (field: keyof PersonNameValues, value: string) => void;
}

export function PersonNameFields({
  idPrefix,
  values,
  errors = {},
  onChange,
}: PersonNameFieldsProps) {
  return (
    <div className="form-row person-name-row">
      <div className="form-field">
        <label className="form-label" htmlFor={`${idPrefix}-last-name`}>
          Фамилия
        </label>
        <input
          id={`${idPrefix}-last-name`}
          name={`${idPrefix}-last-name`}
          type="text"
          className={`form-input${errors.lastName ? ' is-invalid' : ''}`}
          placeholder="Иванов"
          value={values.lastName}
          maxLength={60}
          autoComplete="family-name"
          onChange={(event) => onChange('lastName', event.target.value)}
          aria-invalid={Boolean(errors.lastName)}
          aria-describedby={errors.lastName ? `${idPrefix}-last-name-error` : undefined}
        />
        {errors.lastName ? (
          <p className="form-error" id={`${idPrefix}-last-name-error`} role="alert">
            <AlertIcon />
            <span>{errors.lastName}</span>
          </p>
        ) : null}
      </div>

      <div className="form-field">
        <label className="form-label" htmlFor={`${idPrefix}-first-name`}>
          Имя
        </label>
        <input
          id={`${idPrefix}-first-name`}
          name={`${idPrefix}-first-name`}
          type="text"
          className={`form-input${errors.firstName ? ' is-invalid' : ''}`}
          placeholder="Иван"
          value={values.firstName}
          maxLength={60}
          autoComplete="given-name"
          onChange={(event) => onChange('firstName', event.target.value)}
          aria-invalid={Boolean(errors.firstName)}
          aria-describedby={errors.firstName ? `${idPrefix}-first-name-error` : undefined}
        />
        {errors.firstName ? (
          <p className="form-error" id={`${idPrefix}-first-name-error`} role="alert">
            <AlertIcon />
            <span>{errors.firstName}</span>
          </p>
        ) : null}
      </div>

      <div className="form-field">
        <label className="form-label" htmlFor={`${idPrefix}-middle-name`}>
          Отчество <span className="form-optional">необязательно</span>
        </label>
        <input
          id={`${idPrefix}-middle-name`}
          name={`${idPrefix}-middle-name`}
          type="text"
          className={`form-input${errors.middleName ? ' is-invalid' : ''}`}
          placeholder="Иванович"
          value={values.middleName}
          maxLength={60}
          autoComplete="additional-name"
          onChange={(event) => onChange('middleName', event.target.value)}
          aria-invalid={Boolean(errors.middleName)}
          aria-describedby={errors.middleName ? `${idPrefix}-middle-name-error` : undefined}
        />
        {errors.middleName ? (
          <p className="form-error" id={`${idPrefix}-middle-name-error`} role="alert">
            <AlertIcon />
            <span>{errors.middleName}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
