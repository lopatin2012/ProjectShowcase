import type { CSSProperties } from 'react';
import { DIRECTION_COLORS, getDirectionAccent } from '../lib/directionsStore';
import { CheckIcon } from './icons';

interface DirectionColorPickerProps {
  value: string;
  onChange: (colorId: string) => void;
  label?: string;
}

export function DirectionColorPicker({
  value,
  onChange,
  label = 'Цвет направления',
}: DirectionColorPickerProps) {
  return (
    <div className="color-picker" role="radiogroup" aria-label={label}>
      {DIRECTION_COLORS.map((color) => {
        const selected = color.id === value;
        return (
          <button
            key={color.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={color.label}
            title={color.label}
            data-ink={color.ink}
            className={`color-swatch${selected ? ' is-selected' : ''}`}
            style={{ '--swatch-color': getDirectionAccent(color.id) } as CSSProperties}
            onClick={() => onChange(color.id)}
          >
            {selected ? <CheckIcon /> : null}
          </button>
        );
      })}
    </div>
  );
}
