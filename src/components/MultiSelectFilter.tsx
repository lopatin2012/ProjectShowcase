import { useEffect, useId, useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon } from './icons';

export interface MultiSelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface MultiSelectFilterProps {
  id: string;
  label: string;
  /** Подпись, когда ничего не выбрано: «Все направления». */
  allLabel: string;
  /** Существительное для счётчика: «Направления: 2». */
  selectedNoun: string;
  options: readonly MultiSelectOption[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export function MultiSelectFilter({
  id,
  label,
  allLabel,
  selectedNoun,
  options,
  selected,
  onChange,
  disabled = false,
}: MultiSelectFilterProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target;
      if (target instanceof Node && !wrapperRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const selectedOptions = options.filter((option) => selected.includes(option.value));
  let summary = allLabel;
  if (selectedOptions.length === 1) {
    summary = selectedOptions[0].label;
  } else if (selectedOptions.length > 1) {
    summary = `${selectedNoun}: ${selectedOptions.length}`;
  }

  const toggleOption = (value: string) => {
    if (selected.includes(value)) {
      onChange(selected.filter((item) => item !== value));
    } else {
      onChange([...selected, value]);
    }
  };

  return (
    <div className="multi-select" ref={wrapperRef}>
      <label className="board-controls__label" htmlFor={id}>
        {label}
      </label>
      <button
        ref={triggerRef}
        id={id}
        name={id}
        type="button"
        className={`form-input board-select multi-select__trigger${open ? ' is-open' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={popoverId}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="multi-select__summary" title={summary}>
          {summary}
        </span>
        {selectedOptions.length > 0 ? (
          <span className="multi-select__badge" aria-hidden="true">
            {selectedOptions.length}
          </span>
        ) : null}
        <ChevronDownIcon className="multi-select__chevron" />
      </button>

      {open ? (
        <div id={popoverId} className="multi-select__popover" role="group" aria-label={label}>
          <button
            type="button"
            className={`multi-select__all${selectedOptions.length === 0 ? ' is-active' : ''}`}
            onClick={() => onChange([])}
          >
            <span className="multi-select__checkbox" aria-hidden="true">
              {selectedOptions.length === 0 ? <CheckIcon /> : null}
            </span>
            <span>{allLabel}</span>
          </button>
          <div className="multi-select__options">
            {options.length === 0 ? (
              <p className="multi-select__empty">Нет доступных вариантов</p>
            ) : (
              options.map((option) => {
                const checked = selected.includes(option.value);
                return (
                  <label
                    key={option.value}
                    className={`multi-select__option${checked ? ' is-selected' : ''}`}
                    data-value={option.value}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOption(option.value)}
                    />
                    <span className="multi-select__checkbox" aria-hidden="true">
                      {checked ? <CheckIcon /> : null}
                    </span>
                    <span className="multi-select__option-text">
                      <span className="multi-select__option-label">{option.label}</span>
                      {option.hint ? (
                        <span className="multi-select__option-hint">{option.hint}</span>
                      ) : null}
                    </span>
                  </label>
                );
              })
            )}
          </div>
          <div className="multi-select__footer">
            <span className="multi-select__footer-info">
              {selectedOptions.length === 0
                ? 'Выбраны все'
                : `Выбрано: ${selectedOptions.length} из ${options.length}`}
            </span>
            <button
              type="button"
              className="btn btn--primary btn--sm multi-select__done"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              Готово
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
